import fs from 'node:fs';
import path from 'node:path';
import type { Link, LogType, TrackStatus } from '../shared/types.ts';
import { LOG_TYPES, TRACK_STATUSES } from '../shared/types.ts';
import { ROOT_DIR } from './config.ts';
import { get, now, run, transaction } from './db.ts';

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
  logs?: { date: string; type?: LogType; content: string; tracks?: string[] }[];
  links_note?: string;
}

const SEED_FILE = process.env.TRACK_SEED_FILE || path.join(ROOT_DIR, 'seed', 'seed.example.json');

function loadSeed(): SeedFile | null {
  if (!fs.existsSync(SEED_FILE)) return null;
  return JSON.parse(fs.readFileSync(SEED_FILE, 'utf8'));
}

export async function seedUser(uid: string): Promise<void> {
  const hasData = await get<{ n: number }>('SELECT COUNT(*) AS n FROM sections WHERE user_id = ?', uid);
  if (Number(hasData?.n) > 0) return;

  const seed = loadSeed();
  if (!seed) return;
  const { sections = [], todos = [], logs = [], links_note } = seed;

  await transaction(async () => {
    const t = now();
    const trackIdByTitle = new Map<string, number>();

    const addTrack = async (sectionId: number, parentId: number | null, track: SeedTrack, sort: number): Promise<void> => {
      const res = await run(
        `INSERT INTO tracks (user_id, section_id, parent_id, title, status, next_step, people, links, sort, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        uid, sectionId, parentId, track.title,
        TRACK_STATUSES.includes(track.status!) ? track.status! : 'active',
        track.next_step ?? '',
        JSON.stringify(track.people ?? []),
        JSON.stringify(track.links ?? []),
        sort, t, t,
      );
      const id = res.insertId;
      trackIdByTitle.set(track.title, id);
      if (parentId === null && track.children) {
        for (let i = 0; i < track.children.length; i++) {
          await addTrack(sectionId, id, track.children[i], i + 1);
        }
      }
    };

    for (let i = 0; i < sections.length; i++) {
      const section = sections[i];
      const res = await run(
        'INSERT INTO sections (user_id, name, description, sort, created_at) VALUES (?, ?, ?, ?, ?)',
        uid, section.name, section.description ?? '', i + 1, t,
      );
      const sectionId = res.insertId;
      if (section.tracks) {
        for (let j = 0; j < section.tracks.length; j++) {
          await addTrack(sectionId, null, section.tracks[j], j + 1);
        }
      }
    }

    for (let i = 0; i < todos.length; i++) {
      const todo = todos[i];
      await run(
        'INSERT INTO todos (user_id, content, done, done_at, sort, created_at) VALUES (?, ?, ?, ?, ?, ?)',
        uid, todo.content, todo.done ? 1 : 0, todo.done ? t : null, i + 1, t,
      );
    }

    for (const log of logs) {
      const [y, m, d] = log.date.split('-').map(Number);
      const time = new Date(y, m - 1, d, 10, 0).toISOString();
      const type = LOG_TYPES.includes(log.type!) ? log.type! : 'progress';
      const res = await run(
        'INSERT INTO logs (user_id, time, type, content, links, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        uid, time, type, log.content, '[]', t, t,
      );
      if (log.tracks) {
        for (const title of log.tracks) {
          const trackId = trackIdByTitle.get(title);
          if (trackId) {
            await run('INSERT IGNORE INTO log_tracks (log_id, track_id) VALUES (?, ?)', res.insertId, trackId);
          }
        }
      }
    }

    if (links_note) {
      await run(
        'INSERT INTO settings (user_id, `key`, value, updated_at) VALUES (?, ?, ?, ?) ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = VALUES(updated_at)',
        uid, 'links_note', links_note, t,
      );
    }
  });
}
