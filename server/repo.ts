import type { Board, Link, Log, LogPage, LogType, Section, Todo, Track, TrackStatus } from '../shared/types.ts';
import { LOG_TYPES, TRACK_STATUSES } from '../shared/types.ts';
import { all, get, isSqlite, now, run, sql, transaction } from './db.ts';

export class HttpError extends Error {
  statusCode: number;
  constructor(statusCode: number, message: string) {
    super(message);
    this.statusCode = statusCode;
  }
}

// 输入校验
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

async function updateRow(table: string, id: number, uid: string, fields: Record<string, unknown>): Promise<void> {
  const keys = Object.keys(fields).filter((k) => fields[k] !== undefined);
  if (!keys.length) return;
  await run(
    `UPDATE ${table} SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ? AND user_id = ?`,
    ...keys.map((k) => fields[k]),
    id,
    uid,
  );
}

async function nextSort(table: string, uid: string, where = 'user_id = ?', ...params: unknown[]): Promise<number> {
  const row = await get<{ s: number }>(`SELECT COALESCE(MAX(sort), 0) + 1 AS s FROM ${table} WHERE ${where}`, uid, ...params);
  return row?.s ?? 1;
}

async function reorder(table: string, uid: string, ids: number[]): Promise<void> {
  await transaction(async () => {
    for (let i = 0; i < ids.length; i++) {
      await run(`UPDATE ${table} SET sort = ? WHERE id = ? AND user_id = ?`, i + 1, ids[i], uid);
    }
  });
}

// 映射
type Row = Record<string, unknown>;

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

// 看板
const TRACK_SELECT = `
  SELECT t.*,
    ${sql.greatest('t.updated_at', `COALESCE(
      (SELECT MAX(l.time) FROM logs l JOIN log_tracks lt ON lt.log_id = l.id WHERE lt.track_id = t.id), ''
    )`)} AS last_activity,
    (SELECT COUNT(*) FROM log_tracks lt WHERE lt.track_id = t.id) AS log_count
  FROM tracks t`;

export async function getBoard(uid: string): Promise<Board> {
  const sections = (await all<Row>('SELECT id, name, description, sort FROM sections WHERE user_id = ? ORDER BY sort, id', uid)).map(toSection);
  const tracks = (await all<Row>(`${TRACK_SELECT} WHERE t.user_id = ? ORDER BY t.sort, t.id`, uid)).map(toTrack);
  const todos = (await all<Row>('SELECT * FROM todos WHERE user_id = ? AND archived = 0 ORDER BY done, sort, id', uid)).map(toTodo);
  return { sections, tracks, todos, links_note: await getSetting(uid, LINKS_NOTE_KEY) };
}

// 常用链接
const LINKS_NOTE_KEY = 'links_note';

async function getSetting(uid: string, key: string): Promise<string> {
  const row = await get<{ value: string }>('SELECT value FROM settings WHERE user_id = ? AND `key` = ?', uid, key);
  return row ? String(row.value) : '';
}

export async function setSetting(uid: string, key: string, value: string): Promise<void> {
  const t = now();
  const onConflict = isSqlite
    ? 'ON CONFLICT(user_id, `key`) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at'
    : 'ON DUPLICATE KEY UPDATE value = VALUES(value), updated_at = VALUES(updated_at)';
  await run(
    `INSERT INTO settings (user_id, \`key\`, value, updated_at) VALUES (?, ?, ?, ?) ${onConflict}`,
    uid, key, value, t,
  );
}

export async function saveLinksNote(uid: string, body: unknown): Promise<{ links_note: string }> {
  const content = str(body && typeof body === 'object' && 'content' in body ? body.content : undefined, '链接内容') ?? '';
  await setSetting(uid, LINKS_NOTE_KEY, content);
  return { links_note: content };
}

// 板块
export async function createSection(uid: string, body: unknown): Promise<Section> {
  const name = str(body && typeof body === 'object' && 'name' in body ? body.name : undefined, '板块名称', { required: true, max: 100 })!;
  const description = str(body && typeof body === 'object' && 'description' in body ? body.description : undefined, '描述') ?? '';
  const res = await run(
    'INSERT INTO sections (user_id, name, description, sort, created_at) VALUES (?, ?, ?, ?, ?)',
    uid, name, description, await nextSort('sections', uid), now(),
  );
  return getSection(uid, res.insertId);
}

async function getSection(uid: string, id: number): Promise<Section> {
  const row = await get<Row>('SELECT * FROM sections WHERE id = ? AND user_id = ?', id, uid);
  if (!row) throw new HttpError(404, '板块不存在');
  return toSection(row);
}

export async function updateSection(uid: string, id: number, body: unknown): Promise<Section> {
  await getSection(uid, id);
  const obj = body && typeof body === 'object' ? body : {};
  await updateRow('sections', id, uid, {
    name: 'name' in obj ? str(obj.name, '板块名称', { required: true, max: 100 }) : undefined,
    description: 'description' in obj ? str(obj.description, '描述') : undefined,
  });
  return getSection(uid, id);
}

export async function deleteSection(uid: string, id: number): Promise<void> {
  await getSection(uid, id);
  await run('DELETE FROM sections WHERE id = ? AND user_id = ?', id, uid);
}

export async function reorderSections(uid: string, body: unknown): Promise<void> {
  const obj = body && typeof body === 'object' ? body : {};
  await reorder('sections', uid, 'ids' in obj ? idList(obj.ids) ?? [] : []);
}

// 事项
export async function getTrack(uid: string, id: number): Promise<Track> {
  const row = await get<Row>(`${TRACK_SELECT} WHERE t.id = ? AND t.user_id = ?`, id, uid);
  if (!row) throw new HttpError(404, '事项不存在');
  return toTrack(row);
}

async function resolveParent(uid: string, parentId: number, selfId?: number): Promise<Track> {
  const parent = await getTrack(uid, parentId);
  if (parent.id === selfId) throw new HttpError(400, '不能把事项设为自己的子事项');
  if (parent.parent_id !== null) throw new HttpError(400, '只支持一级子事项');
  return parent;
}

export async function createTrack(uid: string, body: unknown): Promise<Track> {
  const obj = body && typeof body === 'object' ? body : {};
  const title = str('title' in obj ? obj.title : undefined, '标题', { required: true, max: 300 })!;
  let sectionId = 'section_id' in obj ? Number(obj.section_id) : 0;
  let parentId: number | null = null;
  if ('parent_id' in obj && obj.parent_id) {
    const parent = await resolveParent(uid, Number(obj.parent_id));
    parentId = parent.id;
    sectionId = parent.section_id;
  }
  await getSection(uid, sectionId);
  const t = now();
  const res = await run(
    `INSERT INTO tracks (user_id, section_id, parent_id, title, status, next_step, people, links, pinned, sort, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    uid, sectionId, parentId, title,
    oneOf('status' in obj ? obj.status : undefined, TRACK_STATUSES, '状态') ?? 'active',
    str('next_step' in obj ? obj.next_step : undefined, '下一步') ?? '',
    JSON.stringify('people' in obj ? people(obj.people) ?? [] : []),
    JSON.stringify('links' in obj ? links(obj.links) ?? [] : []),
    'pinned' in obj && bool(obj.pinned) ? 1 : 0,
    await nextSort('tracks', uid, 'user_id = ? AND section_id = ?', sectionId),
    t, t,
  );
  return getTrack(uid, res.insertId);
}

export async function updateTrack(uid: string, id: number, body: unknown): Promise<Track> {
  return transaction(async () => {
    const before = await getTrack(uid, id);
    const obj = body && typeof body === 'object' ? body : {};
    const status = 'status' in obj ? oneOf(obj.status, TRACK_STATUSES, '状态') : undefined;
    let sectionId = 'section_id' in obj && obj.section_id !== undefined ? Number(obj.section_id) : undefined;
    let parentId: number | null | undefined;

    if ('parent_id' in obj) {
      if (obj.parent_id === null || obj.parent_id === 0) {
        parentId = null;
      } else {
        const hasChildren = await get<Row>('SELECT 1 FROM tracks WHERE parent_id = ? AND user_id = ?', id, uid);
        if (hasChildren) throw new HttpError(400, '该事项下已有子事项，不能再设为子事项');
        const parent = await resolveParent(uid, Number(obj.parent_id), id);
        parentId = parent.id;
        sectionId = parent.section_id;
      }
    }
    if (sectionId !== undefined) await getSection(uid, sectionId);

    const sectionChanged = sectionId !== undefined && sectionId !== before.section_id;
    await updateRow('tracks', id, uid, {
      title: 'title' in obj ? str(obj.title, '标题', { required: true, max: 300 }) : undefined,
      status,
      next_step: 'next_step' in obj ? str(obj.next_step, '下一步') : undefined,
      people: 'people' in obj ? JSON.stringify(people(obj.people)) : undefined,
      links: 'links' in obj ? JSON.stringify(links(obj.links)) : undefined,
      pinned: 'pinned' in obj ? (bool(obj.pinned) ? 1 : 0) : undefined,
      section_id: sectionId,
      parent_id: parentId,
      sort: 'sort' in obj ? Number(obj.sort) : sectionChanged ? await nextSort('tracks', uid, 'user_id = ? AND section_id = ?', sectionId!) : undefined,
      updated_at: now(),
    });

    if (sectionChanged) {
      await run('UPDATE tracks SET section_id = ? WHERE parent_id = ? AND user_id = ?', sectionId!, id, uid);
    }

    if (status === 'done' && before.status !== 'done') {
      const updatedTitle = 'title' in obj ? str(obj.title, '标题') : undefined;
      await insertLog(uid, { type: 'done', content: `完成：${updatedTitle || before.title}`, links: [], track_ids: [id], time: now() });
    }
    return getTrack(uid, id);
  });
}

export async function deleteTrack(uid: string, id: number): Promise<void> {
  await getTrack(uid, id);
  await run('DELETE FROM tracks WHERE id = ? AND user_id = ?', id, uid);
}

export async function reorderTracks(uid: string, body: unknown): Promise<void> {
  const obj = body && typeof body === 'object' ? body : {};
  await reorder('tracks', uid, 'ids' in obj ? idList(obj.ids) ?? [] : []);
}

// 待办
async function getTodo(uid: string, id: number): Promise<Todo> {
  const row = await get<Row>('SELECT * FROM todos WHERE id = ? AND user_id = ?', id, uid);
  if (!row) throw new HttpError(404, '待办不存在');
  return toTodo(row);
}

export async function createTodo(uid: string, body: unknown): Promise<Todo> {
  const obj = body && typeof body === 'object' ? body : {};
  const content = str('content' in obj ? obj.content : undefined, '待办内容', { required: true, max: 1000 })!;
  const res = await run('INSERT INTO todos (user_id, content, sort, created_at) VALUES (?, ?, ?, ?)', uid, content, await nextSort('todos', uid), now());
  return getTodo(uid, res.insertId);
}

export async function updateTodo(uid: string, id: number, body: unknown): Promise<Todo> {
  const before = await getTodo(uid, id);
  const obj = body && typeof body === 'object' ? body : {};
  const done = 'done' in obj ? bool(obj.done) : undefined;
  await updateRow('todos', id, uid, {
    content: 'content' in obj ? str(obj.content, '待办内容', { required: true, max: 1000 }) : undefined,
    done: done === undefined ? undefined : done ? 1 : 0,
    done_at: done === undefined || done === before.done ? undefined : done ? now() : null,
  });
  return getTodo(uid, id);
}

export async function deleteTodo(uid: string, id: number): Promise<void> {
  await getTodo(uid, id);
  await run('DELETE FROM todos WHERE id = ? AND user_id = ?', id, uid);
}

export async function reorderTodos(uid: string, body: unknown): Promise<void> {
  const obj = body && typeof body === 'object' ? body : {};
  await reorder('todos', uid, 'ids' in obj ? idList(obj.ids) ?? [] : []);
}

export async function archiveDoneTodos(uid: string): Promise<void> {
  await run('UPDATE todos SET archived = 1 WHERE done = 1 AND user_id = ?', uid);
}

// 时间流
const LOG_SELECT = `
  SELECT l.*, (SELECT GROUP_CONCAT(track_id) FROM log_tracks WHERE log_id = l.id) AS track_ids
  FROM logs l`;

async function getLog(uid: string, id: number): Promise<Log> {
  const row = await get<Row>(`${LOG_SELECT} WHERE l.id = ? AND l.user_id = ?`, id, uid);
  if (!row) throw new HttpError(404, '记录不存在');
  return toLog(row);
}

export async function listLogs(uid: string, query: Record<string, unknown>): Promise<LogPage> {
  const limit = Math.min(Math.max(Number(query.limit) || 50, 1), 200);
  const offset = Math.max(Number(query.offset) || 0, 0);
  const where: string[] = ['l.user_id = ?'];
  const params: unknown[] = [uid];

  if (query.track) {
    const trackId = Number(query.track);
    where.push(
      `EXISTS (SELECT 1 FROM log_tracks lt JOIN tracks t ON t.id = lt.track_id
               WHERE lt.log_id = l.id AND t.user_id = ? AND (t.id = ? OR t.parent_id = ?))`,
    );
    params.push(uid, trackId, trackId);
  }
  if (query.type && LOG_TYPES.includes(query.type as LogType)) {
    where.push('l.type = ?');
    params.push(query.type);
  }
  if (query.section) {
    where.push(
      `EXISTS (SELECT 1 FROM log_tracks lt JOIN tracks t ON t.id = lt.track_id
               WHERE lt.log_id = l.id AND t.user_id = ? AND t.section_id = ?)`,
    );
    params.push(uid, Number(query.section));
  }
  if (query.person) {
    where.push(
      `EXISTS (SELECT 1 FROM log_tracks lt JOIN tracks t ON t.id = lt.track_id
               WHERE lt.log_id = l.id AND t.user_id = ? AND ${sql.jsonArrayContains('t.people')})`,
    );
    params.push(uid, String(query.person));
  }
  const q = typeof query.q === 'string' ? query.q.trim() : '';
  if (q) {
    const like = `%${q.replace(/[\\%_!]/g, '!$&')}%`;
    where.push(
      `(l.content LIKE ? ESCAPE '!' OR l.links LIKE ? ESCAPE '!' OR EXISTS (
          SELECT 1 FROM log_tracks lt JOIN tracks t ON t.id = lt.track_id
          WHERE lt.log_id = l.id AND t.user_id = ? AND t.title LIKE ? ESCAPE '!'))`,
    );
    params.push(like, like, uid, like);
  }

  const rows = await all<Row>(
    `${LOG_SELECT} WHERE ${where.join(' AND ')}
     ORDER BY l.time DESC, l.id DESC LIMIT ? OFFSET ?`,
    ...params, limit + 1, offset,
  );
  return { logs: rows.slice(0, limit).map(toLog), hasMore: rows.length > limit };
}

async function setLogTracks(uid: string, logId: number, trackIds: number[]): Promise<void> {
  await run('DELETE FROM log_tracks WHERE log_id = ?', logId);
  for (const tid of trackIds) {
    await run(`${sql.insertIgnore()} INTO log_tracks (log_id, track_id) SELECT ?, id FROM tracks WHERE id = ? AND user_id = ?`, logId, tid, uid);
  }
}

async function insertLog(uid: string, data: { time: string; type: LogType; content: string; links: Link[]; track_ids: number[] }): Promise<number> {
  const t = now();
  const res = await run('INSERT INTO logs (user_id, time, type, content, links, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', uid, data.time, data.type, data.content, JSON.stringify(data.links), t, t);
  const id = res.insertId;
  await setLogTracks(uid, id, data.track_ids);
  return id;
}

export async function createLog(uid: string, body: unknown): Promise<Log> {
  const obj = body && typeof body === 'object' ? body : {};
  const content = str('content' in obj ? obj.content : undefined, '内容') ?? '';
  const logLinks = 'links' in obj ? links(obj.links) ?? [] : [];
  if (!content && !logLinks.length) throw new HttpError(400, '写点内容或附一个链接再记录');
  const id = await transaction(async () =>
    insertLog(uid, {
      time: isoTime('time' in obj ? obj.time : undefined) ?? now(),
      type: oneOf('type' in obj ? obj.type : undefined, LOG_TYPES, '类型') ?? 'progress',
      content,
      links: logLinks,
      track_ids: 'track_ids' in obj ? idList(obj.track_ids) ?? [] : [],
    }),
  );
  return getLog(uid, id);
}

export async function updateLog(uid: string, id: number, body: unknown): Promise<Log> {
  await getLog(uid, id);
  const obj = body && typeof body === 'object' ? body : {};
  await transaction(async () => {
    await updateRow('logs', id, uid, {
      time: 'time' in obj ? isoTime(obj.time) : undefined,
      type: 'type' in obj ? oneOf(obj.type, LOG_TYPES, '类型') : undefined,
      content: 'content' in obj ? str(obj.content, '内容') : undefined,
      links: 'links' in obj ? JSON.stringify(links(obj.links)) : undefined,
      updated_at: now(),
    });
    const trackIds = 'track_ids' in obj ? idList(obj.track_ids) : undefined;
    if (trackIds) await setLogTracks(uid, id, trackIds);
  });
  return getLog(uid, id);
}

export async function deleteLog(uid: string, id: number): Promise<void> {
  await getLog(uid, id);
  await run('DELETE FROM logs WHERE id = ? AND user_id = ?', id, uid);
}
