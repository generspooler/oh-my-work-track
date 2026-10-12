import DOMPurify from 'dompurify';
import { marked } from 'marked';
import type { Track } from '../../shared/types.ts';

// ---------- 时间 ----------

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const pad = (n: number) => String(n).padStart(2, '0');

function startOfDay(d: Date): number {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

export function daysAgo(iso: string): number {
  return Math.round((startOfDay(new Date()) - startOfDay(new Date(iso))) / 86_400_000);
}

export function relTime(iso: string): string {
  const d = new Date(iso);
  const minutes = (Date.now() - d.getTime()) / 60_000;
  if (minutes < 1) return '刚刚';
  if (minutes < 60) return `${Math.floor(minutes)} 分钟前`;
  const days = daysAgo(iso);
  if (days <= 0) return `${Math.floor(minutes / 60)} 小时前`;
  if (days === 1) return '昨天';
  if (days <= 60) return `${days} 天前`;
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

export function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function dayParts(iso: string) {
  const d = new Date(iso);
  const days = daysAgo(iso);
  return {
    day: pad(d.getDate()),
    month: `${d.getMonth() + 1}月`,
    weekday: WEEKDAYS[d.getDay()],
    year: d.getFullYear(),
    relative: days === 0 ? '今天' : days === 1 ? '昨天' : '',
  };
}

export function clock(iso: string): string {
  const d = new Date(iso);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** ISO → <input type="datetime-local"> 的值 */
export function toLocalInput(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function isoWeek(d: Date): number {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(t.getUTCFullYear(), 0, 1));
  return Math.ceil(((t.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

export function todayLabel(): string {
  const d = new Date();
  return `${d.getFullYear()}.${pad(d.getMonth() + 1)}.${pad(d.getDate())} ${WEEKDAYS[d.getDay()]} · 第 ${isoWeek(d)} 周`;
}

// ---------- 链接 ----------

export type LinkKind = 'feishu' | 'github' | 'web';

export function linkKind(url: string): LinkKind {
  try {
    const host = new URL(url).hostname;
    if (/(feishu\.cn|larksuite\.com|larkoffice\.com)$/.test(host)) return 'feishu';
    if (/github\.com$/.test(host)) return 'github';
  } catch {
    /* 非法 URL 按普通网页处理 */
  }
  return 'web';
}

const FEISHU_KINDS: Record<string, string> = {
  wiki: '飞书知识库',
  docx: '飞书文档',
  docs: '飞书文档',
  sheets: '飞书表格',
  base: '飞书多维表格',
  slides: '飞书幻灯片',
  minutes: '飞书妙记',
  file: '飞书文件',
};

export function guessLinkName(url: string): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    switch (linkKind(url)) {
      case 'github':
        return parts.length >= 2 ? `${parts[0]}/${parts[1]}` : 'GitHub';
      case 'feishu':
        return FEISHU_KINDS[parts[0]] ?? '飞书';
      default:
        return u.hostname.replace(/^www\./, '');
    }
  } catch {
    return url;
  }
}

export function isUrl(text: string): boolean {
  return /^https?:\/\/\S+$/i.test(text.trim());
}

// ---------- Markdown ----------

DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  if (node.tagName === 'A') {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

export function renderMarkdown(text: string): string {
  return DOMPurify.sanitize(marked.parse(text, { breaks: true, gfm: true, async: false }));
}

// ---------- 事项 ----------

export function trackLabel(track: Track, byId: Map<number, Track>): string {
  const parent = track.parent_id ? byId.get(track.parent_id) : undefined;
  return parent ? `${parent.title} / ${track.title}` : track.title;
}

export function matchesText(haystack: (string | undefined)[], q: string): boolean {
  const needle = q.toLowerCase();
  return haystack.some((s) => s?.toLowerCase().includes(needle));
}

// ---------- 提示 ----------

type ToastListener = (msg: string) => void;
const toastListeners = new Set<ToastListener>();

export function onToast(fn: ToastListener): () => void {
  toastListeners.add(fn);
  return () => toastListeners.delete(fn);
}

export function toast(msg: string): void {
  toastListeners.forEach((fn) => fn(msg));
}

export function toastError(err: unknown): void {
  toast(err instanceof Error ? err.message : String(err));
}

export function isTypingTarget(el: EventTarget | null): boolean {
  if (!(el instanceof HTMLElement)) return false;
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName);
}
