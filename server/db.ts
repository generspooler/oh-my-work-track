import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { BACKUP_KEEP, DATA_DIR } from './config.ts';

const BACKUP_DIR = path.join(DATA_DIR, 'backup');
fs.mkdirSync(BACKUP_DIR, { recursive: true });

export const DB_PATH = path.join(DATA_DIR, 'track.db');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;

  CREATE TABLE IF NOT EXISTS sections (
    id          INTEGER PRIMARY KEY,
    name        TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    sort        REAL NOT NULL DEFAULT 0,
    created_at  TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS tracks (
    id         INTEGER PRIMARY KEY,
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
  );
  CREATE INDEX IF NOT EXISTS tracks_section ON tracks(section_id);
  CREATE INDEX IF NOT EXISTS tracks_parent ON tracks(parent_id);

  CREATE TABLE IF NOT EXISTS todos (
    id         INTEGER PRIMARY KEY,
    content    TEXT NOT NULL,
    done       INTEGER NOT NULL DEFAULT 0,
    done_at    TEXT,
    archived   INTEGER NOT NULL DEFAULT 0,
    sort       REAL NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS logs (
    id         INTEGER PRIMARY KEY,
    time       TEXT NOT NULL,
    type       TEXT NOT NULL DEFAULT 'progress',
    content    TEXT NOT NULL DEFAULT '',
    links      TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS logs_time ON logs(time DESC, id DESC);

  CREATE TABLE IF NOT EXISTS log_tracks (
    log_id   INTEGER NOT NULL REFERENCES logs(id) ON DELETE CASCADE,
    track_id INTEGER NOT NULL REFERENCES tracks(id) ON DELETE CASCADE,
    PRIMARY KEY (log_id, track_id)
  );
  CREATE INDEX IF NOT EXISTS log_tracks_track ON log_tracks(track_id);

  CREATE TABLE IF NOT EXISTS reports (
    month      TEXT PRIMARY KEY,
    progress   TEXT NOT NULL DEFAULT '',
    plan       TEXT NOT NULL DEFAULT '',
    support    TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS settings (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );
`);

export function now(): string {
  return new Date().toISOString();
}

export function transaction<T>(fn: () => T): T {
  db.exec('BEGIN');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function localDay(d = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}`;
}

let lastBackupDay = '';

/** 每天首次调用时把数据库复制一份到 data/backup，保留最近 BACKUP_KEEP 份 */
export function maybeBackup(): void {
  const day = localDay();
  if (day === lastBackupDay) return;
  lastBackupDay = day;

  const file = path.join(BACKUP_DIR, `track-${day}.db`);
  if (!fs.existsSync(file)) {
    db.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`);
  }

  const backups = fs
    .readdirSync(BACKUP_DIR)
    .filter((f) => /^track-\d{8}\.db$/.test(f))
    .sort()
    .reverse();
  for (const old of backups.slice(BACKUP_KEEP)) {
    fs.rmSync(path.join(BACKUP_DIR, old));
  }
}
