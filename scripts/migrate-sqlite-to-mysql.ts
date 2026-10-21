/**
 * 把本地 SQLite data/track.db 的数据迁移到 MySQL 中某个 EA 账号下。
 *
 * 用法：
 *   1. 部署后，owner 在浏览器登录一次（自动创建 user 记录）
 *   2. export DB_URL=mysql://user:pass@host:3306/db
 *   3. node scripts/migrate-sqlite-to-mysql.ts --username luoyuanhao --sqlite-path data/track.db [--replace] [--dry-run]
 *
 * --replace  先清空该账号已有的全部数据再导入
 * --dry-run  在事务里完整跑一遍后回滚，用来预检
 */
import { DatabaseSync } from 'node:sqlite';
import mysql from 'mysql2/promise';

type Row = Record<string, any>;

const args = process.argv.slice(2);
const argValue = (name: string) => {
  const i = args.indexOf(name);
  return i === -1 ? undefined : args[i + 1];
};

const username = argValue('--username');
const sqlitePath = argValue('--sqlite-path');
const replace = args.includes('--replace');
const dryRun = args.includes('--dry-run');
const mysqlUrl = process.env.DB_URL;

if (!username || !sqlitePath) {
  console.error('用法: node scripts/migrate-sqlite-to-mysql.ts --username <username> --sqlite-path <sqlite-db-path> [--replace] [--dry-run]');
  process.exit(1);
}
if (!mysqlUrl) {
  console.error('请设置 DB_URL 环境变量');
  process.exit(1);
}

const url = new URL(mysqlUrl);
const conn = await mysql.createConnection({
  host: url.hostname,
  port: Number(url.port) || 3306,
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  database: url.pathname.slice(1),
  charset: 'utf8mb4',
});

const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });
const all = (sql: string) => sqlite.prepare(sql).all() as Row[];

async function insert(sql: string, params: unknown[]): Promise<number> {
  const [result] = await conn.query(sql, params);
  return Number((result as mysql.ResultSetHeader).insertId);
}

async function migrate(): Promise<void> {
  const [users] = await conn.query('SELECT sub FROM users WHERE username = ?', [username]);
  const userId = (users as Row[])[0]?.sub as string | undefined;
  if (!userId) throw new Error(`用户 ${username} 不存在，请先在浏览器登录一次`);
  console.log(`找到用户：${username} (sub=${userId})`);

  await conn.beginTransaction();
  try {
    const [existing] = await conn.query('SELECT COUNT(*) AS n FROM sections WHERE user_id = ?', [userId]);
    const count = Number((existing as Row[])[0].n);
    if (count > 0) {
      if (!replace) throw new Error(`用户 ${username} 已有 ${count} 个板块；确认要覆盖请加 --replace`);
      // sections 级联删除 tracks（及其 log_tracks），logs 级联删除剩余 log_tracks
      for (const table of ['sections', 'todos', 'logs', 'reports', 'settings']) {
        await conn.query(`DELETE FROM ${table} WHERE user_id = ?`, [userId]);
      }
      console.log(`已清空原有数据（${count} 个板块及其下属内容）`);
    }

    const sectionIds = new Map<number, number>();
    const sections = all('SELECT * FROM sections ORDER BY id');
    for (const s of sections) {
      sectionIds.set(s.id, await insert(
        'INSERT INTO sections (user_id, name, description, sort, created_at) VALUES (?, ?, ?, ?, ?)',
        [userId, s.name, s.description ?? '', s.sort, s.created_at],
      ));
    }
    console.log(`已迁移 ${sections.length} 个板块`);

    // 先不带 parent_id 插入，全部拿到新 id 后再回填父子关系
    const trackIds = new Map<number, number>();
    const tracks = all('SELECT * FROM tracks ORDER BY id');
    for (const t of tracks) {
      const sectionId = sectionIds.get(t.section_id);
      if (sectionId === undefined) throw new Error(`事项 ${t.id} 的板块 ${t.section_id} 不存在`);
      trackIds.set(t.id, await insert(
        `INSERT INTO tracks (user_id, section_id, parent_id, title, status, next_step, people, links, pinned, sort, created_at, updated_at)
         VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [userId, sectionId, t.title, t.status, t.next_step ?? '', t.people ?? '[]', t.links ?? '[]', t.pinned ?? 0, t.sort, t.created_at, t.updated_at],
      ));
    }
    for (const t of tracks) {
      if (t.parent_id == null) continue;
      const parentId = trackIds.get(t.parent_id);
      if (parentId === undefined) throw new Error(`事项 ${t.id} 的父事项 ${t.parent_id} 不存在`);
      await conn.query('UPDATE tracks SET parent_id = ? WHERE id = ?', [parentId, trackIds.get(t.id)]);
    }
    console.log(`已迁移 ${tracks.length} 个事项`);

    const todos = all('SELECT * FROM todos ORDER BY id');
    for (const todo of todos) {
      await insert(
        'INSERT INTO todos (user_id, content, done, done_at, archived, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [userId, todo.content, todo.done, todo.done_at, todo.archived ?? 0, todo.sort, todo.created_at],
      );
    }
    console.log(`已迁移 ${todos.length} 个待办`);

    const logIds = new Map<number, number>();
    const logs = all('SELECT * FROM logs ORDER BY id');
    for (const log of logs) {
      logIds.set(log.id, await insert(
        'INSERT INTO logs (user_id, time, type, content, links, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [userId, log.time, log.type, log.content, log.links ?? '[]', log.created_at, log.updated_at],
      ));
    }
    console.log(`已迁移 ${logs.length} 条记录`);

    let linked = 0;
    for (const lt of all('SELECT * FROM log_tracks')) {
      const logId = logIds.get(lt.log_id);
      const trackId = trackIds.get(lt.track_id);
      if (logId === undefined || trackId === undefined) continue;
      await conn.query('INSERT IGNORE INTO log_tracks (log_id, track_id) VALUES (?, ?)', [logId, trackId]);
      linked++;
    }
    console.log(`已迁移 ${linked} 条记录关联`);

    const reports = all('SELECT * FROM reports');
    for (const r of reports) {
      await conn.query(
        'INSERT INTO reports (user_id, month, progress, plan, support, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
        [userId, r.month, r.progress, r.plan, r.support, r.updated_at],
      );
    }
    console.log(`已迁移 ${reports.length} 份月报`);

    const settings = all('SELECT * FROM settings');
    for (const s of settings) {
      await conn.query(
        'INSERT INTO settings (user_id, `key`, value, updated_at) VALUES (?, ?, ?, ?)',
        [userId, s.key, s.value, s.updated_at],
      );
    }
    console.log(`已迁移 ${settings.length} 项设置`);

    if (dryRun) {
      await conn.rollback();
      console.log('dry-run：已回滚，数据库未改动');
    } else {
      await conn.commit();
      console.log('迁移完成！');
    }
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}

try {
  await migrate();
} catch (err) {
  console.error('迁移失败:', err instanceof Error ? err.message : err);
  process.exitCode = 1;
} finally {
  await conn.end();
  sqlite.close();
}
