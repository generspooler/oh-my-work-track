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

// ---------- 常用链接 ----------

const LINE_RE = /^(\s*(?:[-*+]|\d+[.)])\s+)?(?:\[[ xX]\]\s+)?(.*)$/;
const URL_RE = /https?:\/\/[^\s<>()（）]+/g;
const KIND_MARK: Record<LinkKind, string> = { feishu: '飞', github: 'GH', web: '↗' };

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function linkHtml(url: string, label: string): string {
  const kind = linkKind(url);
  return `<a class="qlink" href="${escapeHtml(url)}" title="${escapeHtml(url)}"><span class="link-mark link-mark--${kind}">${KIND_MARK[kind]}</span>${escapeHtml(label)}</a>`;
}

/** 「说明：URL」→ 以说明为文字的链接；去掉误粘的 [ ] 复选框 */
function linkifyLine(line: string): string {
  const [, bullet = '', body] = line.match(LINE_RE)!;
  if (body.includes('](')) return bullet + body;
  let out = '';
  let last = 0;
  for (const m of body.matchAll(URL_RE)) {
    const url = m[0].replace(/[。，,.;；、！!？?]+$/, '');
    const before = body.slice(last, m.index);
    const label = before.replace(/[\s:：]+$/, '').trim();
    out += label ? linkHtml(url, label) : `${escapeHtml(before)}${linkHtml(url, guessLinkName(url))}`;
    last = m.index + url.length;
  }
  return bullet + (last ? out + escapeHtml(body.slice(last)) : body);
}

/** 搜索时只保留匹配的行及其上级行 */
function filterLines(lines: string[], q: string): string[] {
  const indent = (s: string) => s.match(/^\s*/)![0].replace(/\t/g, '    ').length;
  const isHeading = (s: string) => indent(s) === 0 && !LINE_RE.exec(s)![1];
  const keep = new Set<number>();
  lines.forEach((line, i) => {
    if (!line.trim() || !matchesText([line], q)) return;
    keep.add(i);
    // 匹配到分组时，组内的内容一并显示
    for (let j = i + 1; j < lines.length; j++) {
      if (!lines[j].trim()) continue;
      if (isHeading(line) ? isHeading(lines[j]) : indent(lines[j]) <= indent(line)) break;
      keep.add(j);
    }
    if (isHeading(line)) return;
    let level = indent(line);
    for (let j = i - 1; j >= 0 && level > 0; j--) {
      if (lines[j].trim() && indent(lines[j]) < level) {
        keep.add(j);
        level = indent(lines[j]);
      }
    }
    // 顶层的标题行（非列表项）也一并保留
    for (let j = i - 1; j >= 0; j--) {
      if (lines[j].trim() && isHeading(lines[j])) {
        keep.add(j);
        break;
      }
    }
  });
  return lines.filter((_, i) => keep.has(i));
}

export function renderLinksNote(text: string, q = ''): string {
  let lines = text.split('\n');
  if (q) lines = filterLines(lines, q);
  return lines.length ? renderMarkdown(lines.map(linkifyLine).join('\n')) : '';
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
