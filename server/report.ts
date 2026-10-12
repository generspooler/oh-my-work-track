import type { LogType, ReportContent, ReportResponse, TrackStatus } from '../shared/types.ts';
import { LOG_TYPE_LABEL } from '../shared/types.ts';
import { db, now } from './db.ts';
import { HttpError } from './repo.ts';

const ITEM_MAX = 80;

function parseMonth(month: string): { y: number; m: number } {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  const y = Number(match?.[1]);
  const m = Number(match?.[2]);
  if (!match || m < 1 || m > 12) throw new HttpError(400, '月份格式应为 YYYY-MM');
  return { y, m };
}

/** 本地时间的月初，monthOffset 为相对 month 的偏移 */
function monthStart(month: string, monthOffset = 0): string {
  const { y, m } = parseMonth(month);
  return new Date(y, m - 1 + monthOffset, 1).toISOString();
}

/** Markdown → 单行纯文本，用于月报条目 */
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

function loadTracks(): Map<number, TrackRow> {
  const rows = db
    .prepare(
      `SELECT t.id, t.section_id, t.parent_id, t.title, t.status, t.next_step, t.pinned, t.sort, s.sort AS section_sort
       FROM tracks t JOIN sections s ON s.id = t.section_id`,
    )
    .all() as unknown as TrackRow[];
  return new Map(rows.map((r) => [r.id, r]));
}

function loadLogs(from: string, to: string, types?: LogType[]): LogRow[] {
  const typeFilter = types ? `AND l.type IN (${types.map(() => '?').join(', ')})` : '';
  return db
    .prepare(
      `SELECT l.id, l.time, l.type, l.content,
              (SELECT GROUP_CONCAT(track_id) FROM log_tracks WHERE log_id = l.id) AS track_ids
       FROM logs l WHERE l.time >= ? AND l.time < ? ${typeFilter}
       ORDER BY l.time, l.id`,
    )
    .all(from, to, ...(types ?? []))
    .map((r) => ({
      id: Number(r.id),
      time: String(r.time),
      type: r.type as LogType,
      content: String(r.content),
      track_ids: r.track_ids ? String(r.track_ids).split(',').map(Number) : [],
    }));
}

const trackOrder = (a: TrackRow, b: TrackRow) =>
  a.section_sort - b.section_sort || b.pinned - a.pinned || a.sort - b.sort || a.id - b.id;

/** 顶层事项（子事项归到父事项） */
function rootOf(id: number, tracks: Map<number, TrackRow>): TrackRow | undefined {
  const t = tracks.get(id);
  return t?.parent_id ? tracks.get(t.parent_id) : t;
}

function describeLog(log: LogRow): string {
  const text = plain(log.content);
  const label = LOG_TYPE_LABEL[log.type];
  // "完成：xxx" 这类自动记录本身已带类型字样
  const withLabel = log.type === 'progress' || text.startsWith(label) ? text : `${label}：${text}`;
  return `${shortDate(log.time)} ${withLabel}`;
}

const numbered = (lines: string[]) => lines.map((l, i) => `${i + 1}. ${l}`).join('\n');

function draftProgress(month: string, tracks: Map<number, TrackRow>): string {
  const from = monthStart(month, -1);
  const to = monthStart(month);
  const logs = loadLogs(from, to).filter((l) => l.type !== 'risk' && l.type !== 'support');

  const byRoot = new Map<number, string[]>();
  const loose: string[] = [];
  for (const log of logs) {
    const roots = [...new Set(log.track_ids.map((id) => rootOf(id, tracks)).filter(Boolean))] as TrackRow[];
    if (!roots.length) loose.push(describeLog(log));
    for (const root of roots) byRoot.set(root.id, [...(byRoot.get(root.id) ?? []), describeLog(log)]);
  }

  const lines = [...byRoot.keys()]
    .map((id) => tracks.get(id)!)
    .sort(trackOrder)
    .map((t) => `${t.title}：${byRoot.get(t.id)!.join('；')}。`);
  if (loose.length) lines.push(`其他：${loose.join('；')}。`);

  // 风险卡点：风险类记录（上月至今）+ 当前搁置的事项
  const risks = loadLogs(from, monthStart(month, 1), ['risk']).map((log) => {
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

function draftPlan(tracks: Map<number, TrackRow>): string {
  const all = [...tracks.values()];
  const open = (t: TrackRow) => t.status === 'active' || t.status === 'todo';
  const lines = all
    .filter((t) => !t.parent_id && open(t))
    .sort(trackOrder)
    .map((t) => {
      const kids = all
        .filter((c) => c.parent_id === t.id && open(c))
        .sort(trackOrder)
        .map((c) => (c.next_step ? `${c.title}：${c.next_step}` : c.title));
      let line = t.title;
      if (t.next_step) line += `：${t.next_step}`;
      if (kids.length) line += `（${kids.join('；')}）`;
      if (t.status === 'todo') line += '【待启动】';
      return line;
    });

  const todos = db
    .prepare('SELECT content FROM todos WHERE done = 0 AND archived = 0 ORDER BY sort, id')
    .all()
    .map((r) => plain(String(r.content)));
  if (todos.length) lines.push(`其他：${todos.join('、')}`);

  return lines.length ? numbered(lines) : '（暂无进行中的事项）';
}

function draftSupport(month: string, tracks: Map<number, TrackRow>): string {
  const lines = loadLogs(monthStart(month, -1), monthStart(month, 1), ['support']).map((log) => {
    const root = log.track_ids.map((id) => rootOf(id, tracks)).find(Boolean);
    return `${plain(log.content)}${root ? `（${root.title}）` : ''}`;
  });
  return lines.length ? numbered(lines) : '（暂无）';
}

export function draftReport(month: string): ReportContent {
  parseMonth(month);
  const tracks = loadTracks();
  return {
    progress: draftProgress(month, tracks),
    plan: draftPlan(tracks),
    support: draftSupport(month, tracks),
  };
}

export function getReport(month: string): ReportResponse {
  const draft = draftReport(month);
  const row = db.prepare('SELECT * FROM reports WHERE month = ?').get(month);
  return {
    month,
    draft,
    saved: row
      ? {
          progress: String(row.progress),
          plan: String(row.plan),
          support: String(row.support),
          updated_at: String(row.updated_at),
        }
      : null,
  };
}

export function saveReport(month: string, body: any): ReportResponse {
  parseMonth(month);
  const field = (k: string) => {
    const v = body?.[k];
    if (typeof v !== 'string') throw new HttpError(400, `缺少字段：${k}`);
    if (v.length > 20000) throw new HttpError(400, `${k} 过长`);
    return v;
  };
  db.prepare(
    `INSERT INTO reports (month, progress, plan, support, updated_at) VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(month) DO UPDATE SET progress = excluded.progress, plan = excluded.plan,
       support = excluded.support, updated_at = excluded.updated_at`,
  ).run(month, field('progress'), field('plan'), field('support'), now());
  return getReport(month);
}
