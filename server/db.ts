import mysql from 'mysql2/promise';
import { AsyncLocalStorage } from 'node:async_hooks';
import { DB_URL } from './config.ts';

if (!DB_URL) throw new Error('DB_URL is required');

const url = new URL(DB_URL);
export const pool = mysql.createPool({
  host: url.hostname,
  port: Number(url.port) || 3306,
  user: decodeURIComponent(url.username),
  password: decodeURIComponent(url.password),
  database: url.pathname.slice(1),
  connectionLimit: 10,
  charset: 'utf8mb4',
});

const txContext = new AsyncLocalStorage<mysql.PoolConnection>();

export function now(): string {
  return new Date().toISOString();
}

export async function transaction<T>(fn: () => Promise<T>): Promise<T> {
  if (txContext.getStore()) return fn();
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await txContext.run(conn, fn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function query<T>(sql: string, params: unknown[]): Promise<T> {
  const conn = txContext.getStore() || pool;
  const [rows] = await conn.query(sql, params);
  return rows as T;
}

export async function all<T>(sql: string, ...params: unknown[]): Promise<T[]> {
  return query<T[]>(sql, params);
}

export async function get<T>(sql: string, ...params: unknown[]): Promise<T | undefined> {
  const rows = await query<T[]>(sql, params);
  return rows[0];
}

export async function run(sql: string, ...params: unknown[]): Promise<{ insertId: number; affectedRows: number }> {
  const conn = txContext.getStore() || pool;
  const [result] = await conn.query(sql, params);
  const res = result as mysql.ResultSetHeader;
  return { insertId: Number(res.insertId), affectedRows: res.affectedRows };
}

export async function initSchema(): Promise<void> {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      sub         VARCHAR(255) PRIMARY KEY,
      username    VARCHAR(100) NOT NULL,
      name        VARCHAR(200) NOT NULL DEFAULT '',
      email       VARCHAR(200) NOT NULL DEFAULT '',
      created_at  VARCHAR(32) NOT NULL,
      updated_at  VARCHAR(32) NOT NULL,
      UNIQUE KEY users_username (username)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS sections (
      id          BIGINT AUTO_INCREMENT PRIMARY KEY,
      user_id     VARCHAR(255) NOT NULL,
      name        VARCHAR(200) NOT NULL,
      description MEDIUMTEXT NOT NULL,
      sort        DOUBLE NOT NULL DEFAULT 0,
      created_at  VARCHAR(32) NOT NULL,
      KEY sections_user (user_id, sort, id),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS tracks (
      id         BIGINT AUTO_INCREMENT PRIMARY KEY,
      user_id    VARCHAR(255) NOT NULL,
      section_id BIGINT NOT NULL,
      parent_id  BIGINT,
      title      VARCHAR(500) NOT NULL,
      status     VARCHAR(20) NOT NULL DEFAULT 'active',
      next_step  MEDIUMTEXT NOT NULL,
      people     MEDIUMTEXT NOT NULL,
      links      MEDIUMTEXT NOT NULL,
      pinned     TINYINT NOT NULL DEFAULT 0,
      sort       DOUBLE NOT NULL DEFAULT 0,
      created_at VARCHAR(32) NOT NULL,
      updated_at VARCHAR(32) NOT NULL,
      KEY tracks_user_section (user_id, section_id, sort, id),
      KEY tracks_parent (parent_id),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE,
      FOREIGN KEY (section_id) REFERENCES sections(id) ON DELETE CASCADE,
      FOREIGN KEY (parent_id) REFERENCES tracks(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS todos (
      id         BIGINT AUTO_INCREMENT PRIMARY KEY,
      user_id    VARCHAR(255) NOT NULL,
      content    VARCHAR(2000) NOT NULL,
      done       TINYINT NOT NULL DEFAULT 0,
      done_at    VARCHAR(32),
      archived   TINYINT NOT NULL DEFAULT 0,
      sort       DOUBLE NOT NULL DEFAULT 0,
      created_at VARCHAR(32) NOT NULL,
      KEY todos_user (user_id, archived, done, sort, id),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS logs (
      id         BIGINT AUTO_INCREMENT PRIMARY KEY,
      user_id    VARCHAR(255) NOT NULL,
      time       VARCHAR(32) NOT NULL,
      type       VARCHAR(20) NOT NULL DEFAULT 'progress',
      content    MEDIUMTEXT NOT NULL,
      links      MEDIUMTEXT NOT NULL,
      created_at VARCHAR(32) NOT NULL,
      updated_at VARCHAR(32) NOT NULL,
      KEY logs_user_time (user_id, time DESC, id DESC),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS log_tracks (
      log_id   BIGINT NOT NULL,
      track_id BIGINT NOT NULL,
      PRIMARY KEY (log_id, track_id),
      KEY log_tracks_track (track_id),
      FOREIGN KEY (log_id) REFERENCES logs(id) ON DELETE CASCADE,
      FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS reports (
      user_id    VARCHAR(255) NOT NULL,
      month      VARCHAR(7) NOT NULL,
      progress   MEDIUMTEXT NOT NULL,
      plan       MEDIUMTEXT NOT NULL,
      support    MEDIUMTEXT NOT NULL,
      updated_at VARCHAR(32) NOT NULL,
      PRIMARY KEY (user_id, month),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS settings (
      user_id    VARCHAR(255) NOT NULL,
      \`key\`     VARCHAR(100) NOT NULL,
      value      MEDIUMTEXT NOT NULL,
      updated_at VARCHAR(32) NOT NULL,
      PRIMARY KEY (user_id, \`key\`),
      FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `);

  // 确保本地开发用户存在
  const t = now();
  await run(
    `INSERT INTO users (sub, username, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE updated_at = updated_at`,
    'local', 'local', '本地开发', '', t, t,
  );
}
