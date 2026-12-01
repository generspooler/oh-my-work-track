import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import mysql from 'mysql2/promise';
import { DB_URL, SQLITE_PATH } from './config.ts';

/**
 * 双驱动：云端用 MySQL（设置 DB_URL），本地用 SQLite（默认）。
 * 业务层只依赖 all/get/run/transaction，方言差异收在 sql 辅助函数里。
 */
export type Dialect = 'mysql' | 'sqlite';

export const dialect: Dialect = DB_URL ? 'mysql' : 'sqlite';
export const isSqlite = dialect === 'sqlite';

// 方言差异：GREATEST / JSON 数组包含 / INSERT IGNORE
export const sql = {
  greatest: (a: string, b: string) => (isSqlite ? `MAX(${a}, ${b})` : `GREATEST(${a}, ${b})`),
  jsonArrayContains: (col: string, placeholder = '?') =>
    isSqlite
      ? `EXISTS (SELECT 1 FROM json_each(${col}) WHERE json_each.value = ${placeholder})`
      : `JSON_CONTAINS(${col}, JSON_QUOTE(${placeholder}))`,
  insertIgnore: () => (isSqlite ? 'INSERT OR IGNORE' : 'INSERT IGNORE'),
};

export function now(): string {
  return new Date().toISOString();
}

type Tx = mysql.PoolConnection;
const txContext = new AsyncLocalStorage<Tx>();

let mysqlPool: mysql.Pool | null = null;
function pool(): mysql.Pool {
  if (!mysqlPool) {
    const url = new URL(DB_URL);
    mysqlPool = mysql.createPool({
      host: url.hostname,
      port: Number(url.port) || 3306,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database: url.pathname.slice(1),
      connectionLimit: 10,
      charset: 'utf8mb4',
    });
  }
  return mysqlPool;
}

let sqliteDb: DatabaseSync | null = null;
function sqlite(): DatabaseSync {
  if (!sqliteDb) {
    fs.mkdirSync(path.dirname(SQLITE_PATH), { recursive: true });
    sqliteDb = new DatabaseSync(SQLITE_PATH);
    sqliteDb.exec('PRAGMA journal_mode = WAL');
    sqliteDb.exec('PRAGMA foreign_keys = ON');
    sqliteDb.exec('PRAGMA busy_timeout = 5000');
  }
  return sqliteDb;
}

// SQLite 是同步单连接：事务期间独占，避免其他请求的写入混进同一个事务
const inSqliteTx = new AsyncLocalStorage<boolean>();
let sqliteQueue: Promise<unknown> = Promise.resolve();

function serialize<T>(fn: () => T | Promise<T>): Promise<T> {
  const next = sqliteQueue.then(fn, fn);
  sqliteQueue = next.catch(() => {});
  return next;
}

function normalize(params: unknown[]): SQLInputValue[] {
  return params.map((p) => {
    if (p === undefined) return null;
    if (typeof p === 'boolean') return p ? 1 : 0;
    return p as SQLInputValue;
  });
}

export async function transaction<T>(fn: () => Promise<T>): Promise<T> {
  if (isSqlite) {
    if (inSqliteTx.getStore()) return fn();
    return serialize(async () => {
      const db = sqlite();
      db.exec('BEGIN IMMEDIATE');
      try {
        const result = await inSqliteTx.run(true, fn);
        db.exec('COMMIT');
        return result;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    });
  }

  if (txContext.getStore()) return fn();
  const conn = await pool().getConnection();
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

async function query<T>(sqlText: string, params: unknown[]): Promise<T> {
  if (isSqlite) {
    const exec = () => sqlite().prepare(sqlText).all(...normalize(params)) as T;
    return inSqliteTx.getStore() ? exec() : serialize(exec);
  }
  const conn = txContext.getStore() || pool();
  const [rows] = await conn.query(sqlText, params);
  return rows as T;
}

export async function all<T>(sqlText: string, ...params: unknown[]): Promise<T[]> {
  return query<T[]>(sqlText, params) as Promise<T[]>;
}

export async function get<T>(sqlText: string, ...params: unknown[]): Promise<T | undefined> {
  const rows = await query<T[]>(sqlText, params);
  return rows[0];
}

export async function run(
  sqlText: string,
  ...params: unknown[]
): Promise<{ insertId: number; affectedRows: number }> {
  if (isSqlite) {
    const exec = () => {
      const res = sqlite().prepare(sqlText).run(...normalize(params));
      return { insertId: Number(res.lastInsertRowid), affectedRows: Number(res.changes) };
    };
    return inSqliteTx.getStore() ? exec() : serialize(exec);
  }
  const conn = txContext.getStore() || pool();
  const [result] = await conn.query(sqlText, params);
  const res = result as mysql.ResultSetHeader;
  return { insertId: Number(res.insertId), affectedRows: res.affectedRows };
}

const SQLITE_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    sub        TEXT PRIMARY KEY,
    username   TEXT NOT NULL UNIQUE,
    name       TEXT NOT NULL DEFAULT '',
    email      TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sections (
    id          INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id     TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    sort        REAL NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS sections_user ON sections(user_id, sort, id)`,
  `CREATE TABLE IF NOT EXISTS tracks (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
    section_id INTEGER NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
    parent_id  INTEGER REFERENCES tracks(id) ON DELETE CASCADE,
    title      TEXT NOT NULL,
    status     TEXT NOT NULL DEFAULT 'active',
    next_step  TEXT NOT NULL DEFAULT '',
    people     TEXT NOT NULL DEFAULT '[]',
    links      TEXT NOT NULL DEFAULT '[]',
    pinned     INTEGER NOT NULL DEFAULT 0,
    sort       REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS tracks_user_section ON tracks(user_id, section_id, sort, id)`,
  `CREATE INDEX IF NOT EXISTS tracks_parent ON tracks(parent_id)`,
  `CREATE TABLE IF NOT EXISTS todos (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
    content    TEXT NOT NULL,
    done       INTEGER NOT NULL DEFAULT 0,
    done_at    TEXT,
    archived   INTEGER NOT NULL DEFAULT 0,
    sort       REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS todos_user ON todos(user_id, archived, done, sort, id)`,
  `CREATE TABLE IF NOT EXISTS logs (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id    TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
    time       TEXT NOT NULL,
    type       TEXT NOT NULL DEFAULT 'progress',
    content    TEXT NOT NULL DEFAULT '',
    links      TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS logs_user_time ON logs(user_id, time DESC, id DESC)`,
  `CREATE TABLE IF NOT EXISTS log_tracks (
    log_id   INTEGER NOT NULL REFERENCES logs(id) ON DELETE CASCADE,
    track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    PRIMARY KEY (log_id, track_id)
  )`,
  `CREATE INDEX IF NOT EXISTS log_tracks_track ON log_tracks(track_id)`,
  `CREATE TABLE IF NOT EXISTS reports (
    user_id    TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
    month      TEXT NOT NULL,
    progress   TEXT NOT NULL DEFAULT '',
    plan       TEXT NOT NULL DEFAULT '',
    support    TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, month)
  )`,
  `CREATE TABLE IF NOT EXISTS settings (
    user_id    TEXT NOT NULL REFERENCES users(sub) ON DELETE CASCADE,
    \`key\`     TEXT NOT NULL,
    value      TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, \`key\`)
  )`,
];

const MYSQL_SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
    sub         VARCHAR(255) PRIMARY KEY,
    username    VARCHAR(100) NOT NULL,
    name        VARCHAR(200) NOT NULL DEFAULT '',
    email       VARCHAR(200) NOT NULL DEFAULT '',
    created_at  VARCHAR(32) NOT NULL,
    updated_at  VARCHAR(32) NOT NULL,
    UNIQUE KEY users_username (username)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS sections (
    id          BIGINT AUTO_INCREMENT PRIMARY KEY,
    user_id     VARCHAR(255) NOT NULL,
    name        VARCHAR(200) NOT NULL,
    description MEDIUMTEXT NOT NULL,
    sort        DOUBLE NOT NULL DEFAULT 0,
    created_at  VARCHAR(32) NOT NULL,
    KEY sections_user (user_id, sort, id),
    FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS tracks (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS todos (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS logs (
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
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS log_tracks (
    log_id   BIGINT NOT NULL,
    track_id BIGINT NOT NULL,
    PRIMARY KEY (log_id, track_id),
    KEY log_tracks_track (track_id),
    FOREIGN KEY (log_id) REFERENCES logs(id) ON DELETE CASCADE,
    FOREIGN KEY (track_id) REFERENCES tracks(id) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS reports (
    user_id    VARCHAR(255) NOT NULL,
    month      VARCHAR(7) NOT NULL,
    progress   MEDIUMTEXT NOT NULL,
    plan       MEDIUMTEXT NOT NULL,
    support    MEDIUMTEXT NOT NULL,
    updated_at VARCHAR(32) NOT NULL,
    PRIMARY KEY (user_id, month),
    FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
  `CREATE TABLE IF NOT EXISTS settings (
    user_id    VARCHAR(255) NOT NULL,
    \`key\`     VARCHAR(100) NOT NULL,
    value      MEDIUMTEXT NOT NULL,
    updated_at VARCHAR(32) NOT NULL,
    PRIMARY KEY (user_id, \`key\`),
    FOREIGN KEY (user_id) REFERENCES users(sub) ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`,
];

export async function initSchema(): Promise<void> {
  if (isSqlite) {
    const db = sqlite();
    for (const ddl of SQLITE_SCHEMA) db.exec(ddl);
  } else {
    for (const ddl of MYSQL_SCHEMA) await pool().query(ddl);
  }

  // 确保本地开发用户存在
  const t = now();
  const upsert = isSqlite
    ? `INSERT INTO users (sub, username, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(sub) DO UPDATE SET updated_at = excluded.updated_at`
    : `INSERT INTO users (sub, username, name, email, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE updated_at = updated_at`;
  await run(upsert, 'local', 'local', '本地开发', '', t, t);
}

export async function closeDb(): Promise<void> {
  if (isSqlite) {
    sqliteDb?.close();
    sqliteDb = null;
    return;
  }
  await mysqlPool?.end();
  mysqlPool = null;
}
