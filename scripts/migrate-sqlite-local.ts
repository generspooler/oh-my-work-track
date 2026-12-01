/**
 * 把旧版单用户 SQLite（data/track.db）的数据导入新的本地多用户 SQLite 库。
 *
 * 用法：
 *   npm run migrate:local -- [--from data/track.db] [--user local] [--replace] [--dry-run]
 *
 * 说明：
 *   - 目标库由 SQLITE_PATH 决定（默认 data/personal-track.db）
 *   - 旧库没有 user_id，导入后统一归到指定用户（默认 local）
 *   - --replace 先清空该用户已有数据；--dry-run 在事务里跑完再回滚
 */
import { DatabaseSync } from 'node:sqlite';
import { dialect, get, initSchema, run, transaction } from '../server/db.ts';

type Row = Record<string, any>;

const args = process.argv.slice(2);
const argValue = (name: string) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

const from = argValue('--from') ?? 'data/track.db';
const user = argValue('--user') ?? 'local';
const replace = args.includes('--replace');
const dryRun = args.includes('--dry-run');

if (dialect !== 'sqlite') {
  console.error('当前环境检测到 DB_URL，会连到 MySQL。导入本地库请先 unset DB_URL。');
  process.exit(1);
}

await initSchema();

const legacy = new DatabaseSync(from, { readOnly: true });
const read = (sqlText: string): Row[] => legacy.prepare(sqlText).all() as Row[];

const owner = await get<{ sub: string }>('SELECT sub FROM users WHERE username = ?', user);
if (!owner) throw new Error(`用户 ${user} 不存在`);

class DryRunRollback extends Error {}

try {
  await transaction(async () => {
    const existing = await get<{ n: number }>('SELECT COUNT(*) AS n FROM sections WHERE user_id = ?', owner.sub);
    const count = Number(existing?.n ?? 0);
    if (count > 0) {
      if (!replace) throw new Error(`用户 ${user} 已有 ${count} 个板块；确认覆盖请加 --replace`);
      for (const table of ['sections', 'todos', 'logs', 'reports', 'settings']) {
        await run(`DELETE FROM ${table} WHERE user_id = ?`, owner.sub);
      }
      console.log(`已清空原有数据（${count} 个板块及其下属内容）`);
    }

    const sectionIds = new Map<number, number>();
    const sections = read('SELECT * FROM sections ORDER BY id');
    for (const s of sections) {
      const res = await run(
        'INSERT INTO sections (user_id, name, description, sort, created_at) VALUES (?, ?, ?, ?, ?)',
        owner.sub, s.name, s.description ?? '', s.sort, s.created_at,
      );
      sectionIds.set(s.id, res.insertId);
    }
    console.log(`已迁移 ${sections.length} 个板块`);

    // 先不带 parent_id 插入，拿到新 id 后再回填父子关系
    const trackIds = new Map<number, number>();
    const tracks = read('SELECT * FROM tracks ORDER BY id');
    for (const t of tracks) {
      const sectionId = sectionIds.get(t.section_id);
      if (sectionId === undefined) throw new Error(`事项 ${t.id} 的板块 ${t.section_id} 不存在`);
      const res = await run(
        `INSERT INTO tracks (user_id, section_id, parent_id, title, status, next_step, people, links, pinned, sort, created_at, updated_at)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        owner.sub, sectionId, t.title, t.status, t.next_step ?? '', t.people ?? '[]', t.links ?? '[]',
        t.pinned ?? 0, t.sort, t.created_at, t.updated_at,
      );
      trackIds.set(t.id, res.insertId);
    }
    for (const t of tracks) {
      if (t.parent_id == null) continue;
      const parentId = trackIds.get(t.parent_id);
      if (parentId === undefined) throw new Error(`事项 ${t.id} 的父事项 ${t.parent_id} 不存在`);
      await run('UPDATE tracks SET parent_id = ? WHERE id = ?', parentId, trackIds.get(t.id));
    }
    console.log(`已迁移 ${tracks.length} 个事项`);

    const todos = read('SELECT * FROM todos ORDER BY id');
    for (const todo of todos) {
      await run(
        'INSERT INTO todos (user_id, content, done, done_at, archived, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        owner.sub, todo.content, todo.done, todo.done_at ?? null, todo.archived ?? 0, todo.sort, todo.created_at,
      );
    }
    console.log(`已迁移 ${todos.length} 个待办`);

    const logIds = new Map<number, number>();
    const logs = read('SELECT * FROM logs ORDER BY id');
    for (const log of logs) {
      const res = await run(
        'INSERT INTO logs (user_id, time, type, content, links, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        owner.sub, log.time, log.type, log.content, log.links ?? '[]', log.created_at, log.updated_at,
      );
      logIds.set(log.id, res.insertId);
    }
    console.log(`已迁移 ${logs.length} 条记录`);

    let linked = 0;
    for (const lt of read('SELECT * FROM log_tracks')) {
      const logId = logIds.get(lt.log_id);
      const trackId = trackIds.get(lt.track_id);
      if (logId === undefined || trackId === undefined) continue;
      await run('INSERT OR IGNORE INTO log_tracks (log_id, track_id) VALUES (?, ?)', logId, trackId);
      linked++;
    }
    console.log(`已迁移 ${linked} 条记录关联`);

    const reports = read('SELECT * FROM reports');
    for (const r of reports) {
      await run(
        'INSERT INTO reports (user_id, month, progress, plan, support, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        owner.sub, r.month, r.progress, r.plan, r.support, r.updated_at,
      );
    }
    console.log(`已迁移 ${reports.length} 份月报`);

    const settings = read('SELECT * FROM settings');
    for (const s of settings) {
      await run(
        'INSERT INTO settings (user_id, `key`, value, updated_at) VALUES (?, ?, ?, ?)',
        owner.sub, s.key, s.value, s.updated_at,
      );
    }
    console.log(`已迁移 ${settings.length} 项设置`);

    if (dryRun) {
      throw new DryRunRollback();
    }
  });
  console.log('迁移完成！');
} catch (err) {
  if (err instanceof DryRunRollback) {
    console.log('dry-run：已回滚，数据库未改动');
  } else {
    throw err;
  }
} finally {
  legacy.close();
}
