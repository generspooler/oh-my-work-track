#!/usr/bin/env tsx
/**
 * 把本地 SQLite data/track.db 的数据迁移到 MySQL（适用于首次部署后，owner 第一次登录生成 user 记录后运行）
 * 
 * 用法：
 *   1. 部署后，owner 在浏览器登录一次（自动创建 user 记录）
 *   2. export DB_URL=mysql://user:pass@host:3306/db
 *   3. tsx scripts/migrate-sqlite-to-mysql.ts --username luoyuanhao --sqlite-path data/track.db
 * 
 * 会把 SQLite 中的所有 sections/tracks/todos/logs/reports/settings 导入到指定 username 的账号下。
 */
import { DatabaseSync } from 'node:sqlite';
import mysql from 'mysql2/promise';

const args = process.argv.slice(2);
const usernameIdx = args.indexOf('--username');
const sqliteIdx = args.indexOf('--sqlite-path');

if (usernameIdx === -1 || sqliteIdx === -1) {
  console.error('用法: tsx scripts/migrate-sqlite-to-mysql.ts --username <username> --sqlite-path <sqlite-db-path>');
  process.exit(1);
}

const username = args[usernameIdx + 1];
const sqlitePath = args[sqliteIdx + 1];
const mysqlUrl = process.env.DB_URL;

if (!mysqlUrl) {
  console.error('请设置 DB_URL 环境变量');
  process.exit(1);
}

const url = new URL(mysqlUrl);
const pool = mysql.createPool({
  host: url.hostname,
  port: Number(url.port) || 3306,
  user: url.username,
  password: url.password,
  database: url.pathname.slice(1),
  connectionLimit: 1,
  timezone: '+08:00',
});

const sqlite = new DatabaseSync(sqlitePath, { readOnly: true });

async function migrate() {
  const [userRow] = await pool.execute('SELECT sub FROM users WHERE username = ?', [username]);
  if (!Array.isArray(userRow) || userRow.length === 0) {
    throw new Error(`用户 ${username} 不存在，请先在浏览器登录一次`);
  }
  const userId = (userRow[0] as { sub: string }).sub;
  console.log(`找到用户：${username} (sub=${userId})`);

  const [existing] = await pool.execute('SELECT COUNT(*) AS n FROM sections WHERE user_id = ?', [userId]);
  const count = Array.isArray(existing) && existing.length > 0 ? (existing[0] as { n: number }).n : 0;
  if (count > 0) {
    console.error(`用户 ${username} 已有 ${count} 个板块，跳过迁移（如需覆盖请手动清理）`);
    process.exit(1);
  }

  console.log('开始迁移...');

  const sections = sqlite.prepare('SELECT * FROM sections ORDER BY id').all();
  const sectionIdMap = new Map<number, number>();
  for (const s of sections) {
    const [result] = await pool.execute(
      'INSERT INTO sections (user_id, name, description, sort, created_at) VALUES (?, ?, ?, ?, ?)',
      [userId, (s as any).name, (s as any).description, (s as any).sort, (s as any).created_at],
    );
    sectionIdMap.set((s as any).id, Number((result as mysql.ResultSetHeader).insertId));
  }
  console.log(`已迁移 ${sections.length} 个板块`);

  const tracks = sqlite.prepare('SELECT * FROM tracks ORDER BY id').all();
  const trackIdMap = new Map<number, number>();
  for (const t of tracks) {
    const oldId = (t as any).id;
    const newSectionId = sectionIdMap.get((t as any).section_id);
    const newParentId = (t as any).parent_id ? trackIdMap.get((t as any).parent_id) : null;
    const [result] = await pool.execute(
      `INSERT INTO tracks (user_id, section_id, parent_id, title, status, next_step, people, links, pinned, sort, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        userId, newSectionId, newParentId, (t as any).title, (t as any).status, (t as any).next_step,
        (t as any).people, (t as any).links, (t as any).pinned, (t as any).sort, (t as any).created_at, (t as any).updated_at,
      ],
    );
    trackIdMap.set(oldId, Number((result as mysql.ResultSetHeader).insertId));
  }
  console.log(`已迁移 ${tracks.length} 个事项`);

  const todos = sqlite.prepare('SELECT * FROM todos ORDER BY id').all();
  for (const todo of todos) {
    await pool.execute(
      'INSERT INTO todos (user_id, content, done, done_at, archived, sort, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [(userId), (todo as any).content, (todo as any).done, (todo as any).done_at, (todo as any).archived, (todo as any).sort, (todo as any).created_at],
    );
  }
  console.log(`已迁移 ${todos.length} 个待办`);

  const logs = sqlite.prepare('SELECT * FROM logs ORDER BY id').all();
  const logIdMap = new Map<number, number>();
  for (const log of logs) {
    const [result] = await pool.execute(
      'INSERT INTO logs (user_id, time, type, content, links, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [userId, (log as any).time, (log as any).type, (log as any).content, (log as any).links, (log as any).created_at, (log as any).updated_at],
    );
    logIdMap.set((log as any).id, Number((result as mysql.ResultSetHeader).insertId));
  }
  console.log(`已迁移 ${logs.length} 条记录`);

  const logTracks = sqlite.prepare('SELECT * FROM log_tracks').all();
  for (const lt of logTracks) {
    const newLogId = logIdMap.get((lt as any).log_id);
    const newTrackId = trackIdMap.get((lt as any).track_id);
    if (newLogId && newTrackId) {
      await pool.execute('INSERT IGNORE INTO log_tracks (log_id, track_id) VALUES (?, ?)', [newLogId, newTrackId]);
    }
  }
  console.log(`已迁移 ${logTracks.length} 条记录关联`);

  const reports = sqlite.prepare('SELECT * FROM reports').all();
  for (const r of reports) {
    await pool.execute(
      'INSERT INTO reports (user_id, month, progress, plan, support, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
      [userId, (r as any).month, (r as any).progress, (r as any).plan, (r as any).support, (r as any).updated_at],
    );
  }
  console.log(`已迁移 ${reports.length} 份月报`);

  const settings = sqlite.prepare('SELECT * FROM settings').all();
  for (const s of settings) {
    await pool.execute(
      'INSERT INTO settings (user_id, `key`, value, updated_at) VALUES (?, ?, ?, ?)',
      [userId, (s as any).key, (s as any).value, (s as any).updated_at],
    );
  }
  console.log(`已迁移 ${settings.length} 项设置`);

  console.log('迁移完成！');
}

migrate()
  .catch((err) => {
    console.error('迁移失败:', err);
    process.exit(1);
  })
  .finally(() => pool.end());
