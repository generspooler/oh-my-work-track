import path from 'node:path';

export const PORT = Number(process.env.TRACK_PORT ?? 4321);
export const HOST = '127.0.0.1';
export const ROOT_DIR = path.resolve(import.meta.dirname, '..');
export const DATA_DIR = process.env.TRACK_DATA_DIR ?? path.join(ROOT_DIR, 'data');
export const DIST_DIR = path.join(ROOT_DIR, 'dist');
export const BACKUP_KEEP = 30;
