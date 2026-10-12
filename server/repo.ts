import type { SQLInputValue } from 'node:sqlite';
import type { Board, Link, Log, LogPage, LogType, Section, Todo, Track, TrackStatus } from '../shared/types.ts';
import { LOG_TYPES, TRACK_STATUSES } from '../shared/types.ts';
import { db, now, transaction } from './db.ts';

export class HttpError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

type Row = Record<string, SQLInputValue>;

// ---------- 输入校验 ----------

function str(v: unknown, field: string, { required = false, max = 20000 } = {}): string | undefined {
  if (v === undefined) {
    if (required) throw new HttpError(400, `缺少字段：${field}`);
    return undefined;
  }
  if (typeof v !== 'string') throw new HttpError(400, `${field} 必须是文本`);
  const s = v.trim();
  if (required && !s) throw new HttpError(400, `${field} 不能为空`);
  if (s.length > max) throw new HttpError(400, `${field} 过长`);
  return s;
}

function links(v: unknown): Link[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) throw new HttpError(400, 'links 必须是数组');
  return v
    .map((l) => ({ name: String(l?.name ?? '').trim(), url: String(l?.url ?? '').trim() }))
    .filter((l) => l.url)
    .map((l) => ({ name: l.name || l.url, url: l.url }));
}

function people(v: unknown): string[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) throw new HttpError(400, 'people 必须是数组');
  return [...new Set(v.map((p) => String(p).trim()).filter(Boolean))];
}

function idList(v: unknown): number[] | undefined {
  if (v === undefined) return undefined;
  if (!Array.isArray(v)) throw new HttpError(400, 'ID 列表必须是数组');
  return [...new Set(v.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
}

function isoTime(v: unknown): string | undefined {
  if (v === undefined) return undefined;
  const d = new Date(String(v));
  if (Number.isNaN(d.getTime())) throw new HttpError(400, '时间格式不正确');
  return d.toISOString();
}

function oneOf<T extends string>(v: unknown, allowed: readonly T[], field: string): T | undefined {
  if (v === undefined) return undefined;
  if (!allowed.includes(v as T)) throw new HttpError(400, `${field} 取值不正确`);
  return v as T;
}

function bool(v: unknown): boolean | undefined {
  return v === undefined ? undefined : Boolean(v);
}

function updateRow(table: string, id: number, fields: Record<string, SQLInputValue | undefined>): void {
  const keys = Object.keys(fields).filter((k) => fields[k] !== undefined);
  if (!keys.length) return;
  db.prepare(`UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(
    ...keys.map((k) => fields[k] as SQLInputValue),
    id,
  );
}

function nextSort(table: string, where = '1 = 1', ...params: SQLInputValue[]): number {
  const row = db.prepare(`SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM ${table} WHERE ${where}`).get(...params);
  return Number(row?.s ?? 1);
}

function reorder(table: string, ids: number[]): void {
  transaction(() => {
    const stmt = db.prepare(`UPDATE ${table} SET sort = ? WHERE id = ?`);
    ids.forEach((id, i) => stmt.run(i + 1, id));
  });
}

// ---------- 映射 ----------

function toSection(r: Row): Section {
  return { id: Number(r.id), name: String(r.name), description: String(r.description), sort: Number(r.sort) };
}

function toTrack(r: Row): Track {
  return {
    id: Number(r.id),
    section_id: Number(r.section_id),
    parent_id: r.parent_id == null ? null : Number(r.parent_id),
    title: String(r.title),
    status: r.status as TrackStatus,
    next_step: String(r.next_step),
    people: JSON.parse(String(r.people)),
    links: JSON.parse(String(r.links)),
    pinned: Boolean(r.pinned),
    sort: Number(r.sort),
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
    last_activity: String(r.last_activity ?? r.updated_at),
    log_count: Number(r.log_count ?? 0),
  };
}

function toTodo(r: Row): Todo {
  return {
    id: Number(r.id),
    content: String(r.content),
    done: Boolean(r.done),
    done_at: r.done_at == null ? null : String(r.done_at),
    sort: Number(r.sort),
    created_at: String(r.created_at),
  };
}

function toLog(r: Row): Log {
  return {
    id: Number(r.id),
    time: String(r.time),
    type: r.type as LogType,
    content: String(r.content),
    links: JSON.parse(String(r.links)),
    track_ids: r.track_ids ? String(r.track_ids).split(',').map(Number) : [],
    created_at: String(r.created_at),
    updated_at: String(r.updated_at),
  };
}

// ---------- 看板 ----------

const TRACK_SELECT = `
  SELECT t.*,
    MAX(t.updated_at, COALESCE(
      (SELECT MAX(l.time) FROM logs l JOIN log_tracks lt ON lt.log_id = l.id WHERE lt.track_id = t.id), ''
    )) AS last_activity,
    (SELECT COUNT(*) FROM log_tracks lt WHERE lt.track_id = t.id) AS log_count
  FROM tracks t`;

export function getBoard(): Board {
  const sections = db.prepare('SELECT * FROM sections ORDER BY sort, id').all().map(toSection);
  const tracks = db.prepare(`${TRACK_SELECT} ORDER BY t.sort, t.id`).all().map(toTrack);
  const todos = db
    .prepare('SELECT * FROM todos WHERE archived = 0 ORDER BY done, sort, id')
    .all()
    .map(toTodo);
  return { sections, tracks, todos, links_note: getSetting(LINKS_NOTE_KEY) };
}

// ---------- 常用链接 ----------

const LINKS_NOTE_KEY = 'links_note';

function getSetting(key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? String(row.value) : '';
}

export function setSetting(key: string, value: string): void {
  db.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).run(key, value, now());
}

export function saveLinksNote(body: any): { links_note: string } {
  const content = str(body.content, '链接内容') ?? '';
  setSetting(LINKS_NOTE_KEY, content);
  return { links_note: content };
}

// ---------- 板块 ----------

export function createSection(body: any): Section {
  const name = str(body.name, '板块名称', { required: true, max: 100 })!;
  const description = str(body.description, '描述') ?? '';
  const res = db
    .prepare('INSERT INTO sections (name, description, sort, created_at) VALUES (?, ?, ?, ?)')
    .run(name, description, nextSort('sections'), now());
  return getSection(Number(res.lastInsertRowid));
}

function getSection(id: number): Section {
  const row = db.prepare('SELECT * FROM sections WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, '板块不存在');
  return toSection(row);
}

export function updateSection(id: number, body: any): Section {
  getSection(id);
  updateRow('sections', id, {
    name: str(body.name, '板块名称', { required: body.name !== undefined, max: 100 }),
    description: str(body.description, '描述'),
  });
  return getSection(id);
}

export function deleteSection(id: number): void {
  getSection(id);
  db.prepare('DELETE FROM sections WHERE id = ?').run(id);
}

export function reorderSections(body: any): void {
  reorder('sections', idList(body.ids) ?? []);
}

// ---------- 事项 ----------

export function getTrack(id: number): Track {
  const row = db.prepare(`${TRACK_SELECT} WHERE t.id = ?`).get(id);
  if (!row) throw new HttpError(404, '事项不存在');
  return toTrack(row);
}

/** 校验父事项：只允许一级嵌套，父事项必须是顶层事项 */
function resolveParent(parentId: number, selfId?: number): Track {
  const parent = getTrack(parentId);
  if (parent.id === selfId) throw new HttpError(400, '不能把事项设为自己的子事项');
  if (parent.parent_id !== null) throw new HttpError(400, '只支持一级子事项');
  return parent;
}

export function createTrack(body: any): Track {
  const title = str(body.title, '标题', { required: true, max: 300 })!;
  let sectionId = Number(body.section_id);
  let parentId: number | null = null;
  if (body.parent_id) {
    const parent = resolveParent(Number(body.parent_id));
    parentId = parent.id;
    sectionId = parent.section_id;
  }
  getSection(sectionId);
  const t = now();
  const res = db
    .prepare(
      `INSERT INTO tracks (section_id, parent_id, title, status, next_step, people, links, pinned, sort, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      sectionId,
      parentId,
      title,
      oneOf(body.status, TRACK_STATUSES, '状态') ?? 'active',
      str(body.next_step, '下一步') ?? '',
      JSON.stringify(people(body.people) ?? []),
      JSON.stringify(links(body.links) ?? []),
      bool(body.pinned) ? 1 : 0,
      nextSort('tracks', 'section_id = ?', sectionId),
      t,
      t,
    );
  return getTrack(Number(res.lastInsertRowid));
}

export function updateTrack(id: number, body: any): Track {
  return transaction(() => {
    const before = getTrack(id);
    const status = oneOf(body.status, TRACK_STATUSES, '状态');
    let sectionId = body.section_id === undefined ? undefined : Number(body.section_id);
    let parentId: number | null | undefined;

    if (body.parent_id !== undefined) {
      if (body.parent_id === null || body.parent_id === 0) {
        parentId = null;
      } else {
        const hasChildren = db.prepare('SELECT 1 FROM tracks WHERE parent_id = ?').get(id);
        if (hasChildren) throw new HttpError(400, '该事项下已有子事项，不能再设为子事项');
        const parent = resolveParent(Number(body.parent_id), id);
        parentId = parent.id;
        sectionId = parent.section_id;
      }
    }
    if (sectionId !== undefined) getSection(sectionId);

    const sectionChanged = sectionId !== undefined && sectionId !== before.section_id;
    updateRow('tracks', id, {
      title: str(body.title, '标题', { required: body.title !== undefined, max: 300 }),
      status,
      next_step: str(body.next_step, '下一步'),
      people: body.people === undefined ? undefined : JSON.stringify(people(body.people)),
      links: body.links === undefined ? undefined : JSON.stringify(links(body.links)),
      pinned: body.pinned === undefined ? undefined : bool(body.pinned) ? 1 : 0,
      section_id: sectionId,
      parent_id: parentId,
      sort:
        body.sort !== undefined
          ? Number(body.sort)
          : sectionChanged
            ? nextSort('tracks', 'section_id = ?', sectionId!)
            : undefined,
      updated_at: now(),
    });

    // 子事项跟随父事项所在板块
    if (sectionChanged) {
      db.prepare('UPDATE tracks SET section_id = ? WHERE parent_id = ?').run(sectionId!, id);
    }

    // 完成即记录
    if (status === 'done' && before.status !== 'done') {
      const title = str(body.title, '标题') || before.title;
      insertLog({ type: 'done', content: `完成：${title}`, links: [], track_ids: [id], time: now() });
    }
    return getTrack(id);
  });
}

export function deleteTrack(id: number): void {
  getTrack(id);
  db.prepare('DELETE FROM tracks WHERE id = ?').run(id);
}

export function reorderTracks(body: any): void {
  reorder('tracks', idList(body.ids) ?? []);
}

// ---------- 待办 ----------

function getTodo(id: number): Todo {
  const row = db.prepare('SELECT * FROM todos WHERE id = ?').get(id);
  if (!row) throw new HttpError(404, '待办不存在');
  return toTodo(row);
}

export function createTodo(body: any): Todo {
  const content = str(body.content, '待办内容', { required: true, max: 1000 })!;
  const res = db
    .prepare('INSERT INTO todos (content, sort, created_at) VALUES (?, ?, ?)')
    .run(content, nextSort('todos'), now());
  return getTodo(Number(res.lastInsertRowid));
}

export function updateTodo(id: number, body: any): Todo {
  const before = getTodo(id);
  const done = bool(body.done);
  updateRow('todos', id, {
    content: str(body.content, '待办内容', { required: body.content !== undefined, max: 1000 }),
    done: done === undefined ? undefined : done ? 1 : 0,
    done_at: done === undefined || done === before.done ? undefined : done ? now() : null,
  });
  return getTodo(id);
}

export function deleteTodo(id: number): void {
  getTodo(id);
  db.prepare('DELETE FROM todos WHERE id = ?').run(id);
}

export function reorderTodos(body: any): void {
  reorder('todos', idList(body.ids) ?? []);
}

export function archiveDoneTodos(): void {
  db.prepare('UPDATE todos SET archived = 1 WHERE done = 1').run();
}

// ---------- 时间流 ----------

const LOG_SELECT = `
  SELECT l.*, (SELECT GROUP_CONCAT(track_id) FROM log_tracks WHERE log_id = l.id) AS track_ids
  FROM logs l`;

function getLog(id: number): Log {
  const row = db.prepare(`${LOG_SELECT} WHERE l.id = ?`).get(id);
  if (!row) throw new HttpError(404, '记录不存在');
  return toLog(row);
}

export function listLogs(query: any): LogPage {
  const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
  const offset = Math.max(Number(query.offset) || 0, 0);
  const where: string[] = [];
  const params: SQLInputValue[] = [];

  if (query.track) {
    const trackId = Number(query.track);
    where.push(
      `EXISTS (SELECT 1 FROM log_tracks lt JOIN tracks t ON t.id = lt.track_id
               WHERE lt.log_id = l.id AND (t.id = ? OR t.parent_id = ?))`,
    );
    params.push(trackId, trackId);
  }
  if (query.type && LOG_TYPES.includes(query.type)) {
    where.push('l.type = ?');
    params.push(query.type);
  }
  if (query.section) {
    where.push(
      `EXISTS (SELECT 1 FROM log_tracks lt JOIN tracks t ON t.id = lt.track_id
               WHERE lt.log_id = l.id AND t.section_id = ?)`,
    );
    params.push(Number(query.section));
  }
  if (query.person) {
    where.push(
      `EXISTS (SELECT 1 FROM log_tracks lt JOIN tracks t ON t.id = lt.track_id
               WHERE lt.log_id = l.id AND EXISTS (SELECT 1 FROM json_each(t.people) WHERE value = ?))`,
    );
    params.push(String(query.person));
  }
  const q = typeof query.q === 'string' ? query.q.trim() : '';
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c: string) => `\\${c}`)}%`;
    where.push(
      `(l.content LIKE ? ESCAPE '\\' OR l.links LIKE ? ESCAPE '\\' OR EXISTS (
          SELECT 1 FROM log_tracks lt JOIN tracks t ON t.id = lt.track_id
          WHERE lt.log_id = l.id AND t.title LIKE ? ESCAPE '\\'))`,
    );
    params.push(like, like, like);
  }

  const rows = db
    .prepare(
      `${LOG_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY l.time DESC, l.id DESC LIMIT ? OFFSET ?`,
    )
    .all(...params, limit + 1, offset);
  return { logs: rows.slice(0, limit).map(toLog), hasMore: rows.length > limit };
}

function setLogTracks(logId: number, trackIds: number[]): void {
  db.prepare('DELETE FROM log_tracks WHERE log_id = ?').run(logId);
  const stmt = db.prepare('INSERT OR IGNORE INTO log_tracks (log_id, track_id) SELECT ?, id FROM tracks WHERE id = ?');
  for (const tid of trackIds) stmt.run(logId, tid);
}

function insertLog(data: { time: string; type: LogType; content: string; links: Link[]; track_ids: number[] }): number {
  const t = now();
  const res = db
    .prepare('INSERT INTO logs (time, type, content, links, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(data.time, data.type, data.content, JSON.stringify(data.links), t, t);
  const id = Number(res.lastInsertRowid);
  setLogTracks(id, data.track_ids);
  return id;
}

export function createLog(body: any): Log {
  const content = str(body.content, '内容') ?? '';
  const logLinks = links(body.links) ?? [];
  if (!content && !logLinks.length) throw new HttpError(400, '写点内容或附一个链接再记录');
  const id = transaction(() =>
    insertLog({
      time: isoTime(body.time) ?? now(),
      type: oneOf(body.type, LOG_TYPES, '类型') ?? 'progress',
      content,
      links: logLinks,
      track_ids: idList(body.track_ids) ?? [],
    }),
  );
  return getLog(id);
}

export function updateLog(id: number, body: any): Log {
  getLog(id);
  transaction(() => {
    updateRow('logs', id, {
      time: isoTime(body.time),
      type: oneOf(body.type, LOG_TYPES, '类型'),
      content: str(body.content, '内容'),
      links: body.links === undefined ? undefined : JSON.stringify(links(body.links)),
      updated_at: now(),
    });
    const trackIds = idList(body.track_ids);
    if (trackIds) setLogTracks(id, trackIds);
  });
  return getLog(id);
}

export function deleteLog(id: number): void {
  getLog(id);
  db.prepare('DELETE FROM logs WHERE id = ?').run(id);
}
