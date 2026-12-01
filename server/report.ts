import type { LogType, ReportContent, ReportResponse, TrackStatus } from '../shared/types.ts';
import { LOG_TYPE_LABEL } from '../shared/types.ts';
import { all, get, isSqlite, now, run } from './db.ts';
import { HttpError } from './repo.ts';

const ITEM_MAX = 80;

function parseMonth(month: string): { y: number; m: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  const y = Number(match?.[1]);
  const m = Number(match?.[2]);
  if (!match || m < 1 || m > 12) throw new HttpError(400, '月份格式应为 YYYY-MM');
  return { y, m };
}

function monthStart(month: string, monthOffset = 0): string {
  const { y, m } = parseMonth(month);
  return new Date(y, m - 1 + monthOffset, 1).toISOString();
}

function plain(md: string): string {
  const text = md
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/(\*\*|__|~~|`)/g, '')
    .split('\n')
    .map((line) => line.replace(/^\s*(#{1,6}\s+|[-*+]\s+(\[[ xX]\]\s*)?|\d+[.)]\s+|>\s*)/, '').trim())
    .filter(Boolean)
    .join('，')
    .replace(/\s+/g, ' ')
    .replace(/[，。；、,.;\s]+$/, '')
    .trim();
  return text.length > ITEM_MAX ? `${text.slice(0, ITEM_MAX)}…` : text;
}

function shortDate(iso: string): string {
  const d = new Date(iso);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

interface TrackRow {
  id: number;
  section_id: number;
  parent_id: number | null;
  title: string;
  status: TrackStatus;
  next_step: string;
  pinned: number;
  sort: number;
  section_sort: number;
}

interface LogRow {
  id: number;
  time: string;
  type: LogType;
  content: string;
  track_ids: number[];
}

async function loadTracks(uid: string): Promise<Map<number, TrackRow>> {
  const rows = await all<TrackRow>(
    `SELECT t.id, t.section_id, t.parent_id, t.title, t.status, t.next_step, t.pinned, t.sort, s.sort AS section_sort
     FROM tracks t JOIN sections s ON s.id = t.section_id WHERE t.user_id = ?`,
    uid,
  );
  return new Map(rows.map((r) => [r.id, r]));
}

async function loadLogs(uid: string, from: string, to: string, types?: LogType[]): Promise<LogRow[]> {
  const typeFilter = types ? `AND l.type IN (${types.map(() => '?').join(', ')})` : '';
  const params: unknown[] = [uid, from, to, ...(types ?? [])];
  return (
    await all<LogRow & { track_ids: string | null }>(
      `SELECT l.id, l.time, l.type, l.content,
              (SELECT GROUP_CONCAT(track_id) FROM log_tracks WHERE log_id = l.id) AS track_ids
       FROM logs l WHERE l.user_id = ? AND l.time >= ? AND l.time < ? ${typeFilter}
       ORDER BY l.time, l.id`,
      ...params,
    )
  ).map((r) => ({
    id: r.id,
    time: r.time,
    type: r.type,
    content: r.content,
    track_ids: r.track_ids ? String(r.track_ids).split(',').map(Number) : [],
  }));
}

const trackOrder = (a: TrackRow, b: TrackRow) =>
  a.section_sort - b.section_sort || b.pinned - a.pinned || a.sort - b.sort || a.id - b.id;

function rootOf(id: number, tracks: Map<number, TrackRow>): TrackRow | undefined {
  const t = tracks.get(id);
  return t?.parent_id ? tracks.get(t.parent_id) : t;
}

function describeLog(log: LogRow): string {
  const text = plain(log.content);
  const label = LOG_TYPE_LABEL[log.type];
  const withLabel = log.type === 'progress' || text.startsWith(label) ? text : `${label}：${text}`;
  return `${shortDate(log.time)} ${withLabel}`;
}

const numbered = (lines: string[]) => lines.map((l, i) => `${i + 1}. ${l}`).join('\n');

async function draftProgress(uid: string, month: string, tracks: Map<number, TrackRow>): Promise<string> {
  const from = monthStart(month, -1);
  const to = monthStart(month);
  const logs = await loadLogs(uid, from, to);
  const filtered = logs.filter((l) => l.type !== 'risk' && l.type !== 'support');

  const byRoot = new Map<number, string[]>();
  const loose: string[] = [];
  for (const log of filtered) {
    const roots = [...new Set(log.track_ids.map((id) => rootOf(id, tracks)).filter(Boolean))] as TrackRow[];
    if (!roots.length) loose.push(describeLog(log));
    for (const root of roots) byRoot.set(root.id, [...(byRoot.get(root.id) ?? []), describeLog(log)]);
  }

  const lines = [...byRoot.keys()]
    .map((id) => tracks.get(id)!)
    .sort(trackOrder)
    .map((t) => `${t.title}：${byRoot.get(t.id)!.join('；')}。`);
  if (loose.length) lines.push(`其他：${loose.join('；')}。`);

  const risks = (await loadLogs(uid, from, monthStart(month, 1), ['risk'])).map((log) => {
    const root = log.track_ids.map((id) => rootOf(id, tracks)).find(Boolean);
    return `${root ? `${root.title}：` : ''}${plain(log.content)}（${shortDate(log.time)}）`;
  });
  const paused = [...tracks.values()]
    .filter((t) => t.status === 'paused')
    .sort(trackOrder)
    .map((t) => `${t.title}：已搁置${t.next_step ? `，${t.next_step}` : ''}`);

  const parts = [lines.length ? numbered(lines) : '（上月暂无记录）'];
  if (risks.length || paused.length) parts.push(`风险卡点：\n${numbered([...risks, ...paused])}`);
  return parts.join('\n\n');
}

async function draftPlan(uid: string, tracks: Map<number, TrackRow>): Promise<string> {
  const allTracks = [...tracks.values()];
  const open = (t: TrackRow) => t.status === 'active' || t.status === 'todo';
  const lines = allTracks
    .filter((t) => !t.parent_id && open(t))
    .sort(trackOrder)
    .map((t) => {
      const kids = allTracks
        .filter((c) => c.parent_id === t.id && open(c))
        .sort(trackOrder)
        .map((c) => (c.next_step ? `${c.title}：${c.next_step}` : c.title));
      let line = t.title;
      if (t.next_step) line += `：${t.next_step}`;
      if (kids.length) line += `（${kids.join('；')}）`;
      if (t.status === 'todo') line += '【待启动】';
      return line;
    });

  const todos = await all<{ content: string }>('SELECT content FROM todos WHERE user_id = ? AND done = 0 AND archived = 0 ORDER BY sort, id', uid);
  if (todos.length) lines.push(`其他：${todos.map((r: { content: string }) => plain(String(r.content))).join('、')}`);

  return lines.length ? numbered(lines) : '（暂无进行中的事项）';
}

async function draftSupport(uid: string, month: string, tracks: Map<number, TrackRow>): Promise<string> {
  const lines = (await loadLogs(uid, monthStart(month, -1), monthStart(month, 1), ['support'])).map((log) => {
    const root = log.track_ids.map((id) => rootOf(id, tracks)).find(Boolean);
    return `${plain(log.content)}${root ? `（${root.title}）` : ''}`;
  });
  return lines.length ? numbered(lines) : '（暂无）';
}

export async function draftReport(uid: string, month: string): Promise<ReportContent> {
  parseMonth(month);
  const tracks = await loadTracks(uid);
  return {
    progress: await draftProgress(uid, month, tracks),
    plan: await draftPlan(uid, tracks),
    support: await draftSupport(uid, month, tracks),
  };
}

export async function getReport(uid: string, month: string): Promise<ReportResponse> {
  const draft = await draftReport(uid, month);
  const row = await get<{ progress: string; plan: string; support: string; updated_at: string }>(
    'SELECT progress, plan, support, updated_at FROM reports WHERE user_id = ? AND month = ?',
    uid, month,
  );
  return {
    month,
    draft,
    saved: row
      ? {
          progress: row.progress,
          plan: row.plan,
          support: row.support,
          updated_at: row.updated_at,
        }
      : null,
  };
}

export async function saveReport(uid: string, month: string, body: unknown): Promise<ReportResponse> {
  parseMonth(month);
  const obj = body && typeof body === 'object' ? body : {};
  const field = (k: string) => {
    const v = k in obj ? (obj as Record<string, unknown>)[k] : undefined;
    if (typeof v !== 'string') throw new HttpError(400, `缺少字段：${k}`);
    if (v.length > 20000) throw new HttpError(400, `${k} 过长`);
    return v;
  };
  const t = now();
  const onConflict = isSqlite
    ? 'ON CONFLICT(user_id, month) DO UPDATE SET progress = excluded.progress, plan = excluded.plan, support = excluded.support, updated_at = excluded.updated_at'
    : 'ON DUPLICATE KEY UPDATE progress = VALUES(progress), plan = VALUES(plan), support = VALUES(support), updated_at = VALUES(updated_at)';
  await run(
    `INSERT INTO reports (user_id, month, progress, plan, support, updated_at) VALUES (?, ?, ?, ?, ?, ?) ${onConflict}`,
    uid, month, field('progress'), field('plan'), field('support'), t,
  );
  return getReport(uid, month);
}
