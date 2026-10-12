import fs from 'node:fs';
import path from 'node:path';
import type { Link, LogType, TrackStatus } from '../shared/types.ts';
import { LOG_TYPES, TRACK_STATUSES } from '../shared/types.ts';
import { ROOT_DIR } from './config.ts';
import { db, now, transaction } from './db.ts';

interface SeedTrack {
  title: string;
  status?: TrackStatus;
  next_step?: string;
  people?: string[];
  links?: Link[];
  children?: SeedTrack[];
}

interface SeedFile {
  sections?: { name: string; description?: string; tracks?: SeedTrack[] }[];
  todos?: { content: string; done?: boolean }[];
  /** date: YYYY-MM-DD；tracks 填事项标题用于关联 */
  logs?: { date: string; type?: LogType; content: string; tracks?: string[] }[];
  /** 常用链接卡片的原文（Markdown） */
  links_note?: string;
}

/** 优先使用本地私有数据（不进仓库），否则用示例数据 */
const SEED_FILES = [
  process.env.TRACK_SEED_FILE,
  path.join(ROOT_DIR, 'seed', 'seed.local.json'),
  path.join(ROOT_DIR, 'seed', 'seed.example.json'),
].filter((f): f is string => Boolean(f));

function loadSeed(): { file: string; data: SeedFile } | null {
  const file = SEED_FILES.find((f) => fs.existsSync(f));
  if (!file) return null;
  return { file, data: JSON.parse(fs.readFileSync(file, 'utf8')) };
}

/** 数据库为空时写入初始数据，返回所用的种子文件路径 */
export function seedIfEmpty(): string | null {
  const row = db.prepare('SELECT COUNT(*) AS n FROM sections').get();
  if (Number(row?.n) > 0) return null;
  const seed = loadSeed();
  if (!seed) return null;
  const { sections = [], todos = [], logs = [], links_note } = seed.data;

  transaction(() => {
    const t = now();
    const insertSection = db.prepare(
      'INSERT INTO sections (name, description, sort, created_at) VALUES (?, ?, ?, ?)',
    );
    const insertTrack = db.prepare(
      `INSERT INTO tracks (section_id, parent_id, title, status, next_step, people, links, sort, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    );
    const trackIdByTitle = new Map<string, number>();

    const addTrack = (sectionId: number, parentId: number | null, track: SeedTrack, sort: number) => {
      const res = insertTrack.run(
        sectionId,
        parentId,
        track.title,
        TRACK_STATUSES.includes(track.status!) ? track.status! : 'active',
        track.next_step ?? '',
        JSON.stringify(track.people ?? []),
        JSON.stringify(track.links ?? []),
        sort,
        t,
        t,
      );
      const id = Number(res.lastInsertRowid);
      trackIdByTitle.set(track.title, id);
      // 只支持一级子事项，更深的层级忽略
      if (parentId === null) track.children?.forEach((child, i) => addTrack(sectionId, id, child, i + 1));
    };

    sections.forEach((section, i) => {
      const res = insertSection.run(section.name, section.description ?? '', i + 1, t);
      const sectionId = Number(res.lastInsertRowid);
      section.tracks?.forEach((track, j) => addTrack(sectionId, null, track, j + 1));
    });

    const insertTodo = db.prepare('INSERT INTO todos (content, done, done_at, sort, created_at) VALUES (?, ?, ?, ?, ?)');
    todos.forEach((todo, i) => insertTodo.run(todo.content, todo.done ? 1 : 0, todo.done ? t : null, i + 1, t));

    const insertLog = db.prepare(
      'INSERT INTO logs (time, type, content, links, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
    );
    const linkLog = db.prepare('INSERT INTO log_tracks (log_id, track_id) VALUES (?, ?)');
    for (const log of logs) {
      const [y, m, d] = log.date.split('-').map(Number);
      const time = new Date(y, m - 1, d, 10, 0).toISOString();
      const type = LOG_TYPES.includes(log.type!) ? log.type! : 'progress';
      const res = insertLog.run(time, type, log.content, '[]', t, t);
      for (const title of log.tracks ?? []) {
        const trackId = trackIdByTitle.get(title);
        if (trackId) linkLog.run(Number(res.lastInsertRowid), trackId);
      }
    }

    if (links_note) {
      db.prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)').run('links_note', links_note, t);
    }
  });
  return seed.file;
}
