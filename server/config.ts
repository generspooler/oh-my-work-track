import path from 'node:path';

export const ROOT_DIR = path.resolve(import.meta.dirname, '..');
export const DIST_DIR = path.join(ROOT_DIR, 'dist');
export const PORT = Number(process.env.PORT) || 5009;
export const HOST = process.env.HOST || '127.0.0.1';

// 数据库
// 云端：设置 DB_URL 即使用 MySQL；本地：不设置 DB_URL 时使用 SQLite 文件
export const DB_URL = process.env.DB_URL || '';
export const SQLITE_PATH = path.resolve(ROOT_DIR, process.env.SQLITE_PATH || 'data/personal-track.db');

// EA 账户中心（https://auth-docs.ea.modelbest.co）
export const PUBLIC_URL = process.env.PUBLIC_URL || `http://localhost:${PORT}`;
export const EA_AUTH_URL = process.env.EA_AUTH_URL || 'https://auth.ea.modelbest.co';
export const EA_CLIENT_ID = process.env.EA_CLIENT_ID || '';
export const EA_CLIENT_SECRET = process.env.EA_CLIENT_SECRET || '';
export const EA_CLIENT_SLUG = process.env.EA_CLIENT_SLUG || 'personal-track-dev';
export const SESSION_SECRET = process.env.SESSION_SECRET || (process.env.NODE_ENV === 'production' ? '' : 'dev-local-secret-change-in-production');
