import { useCallback, useEffect, useRef, useState } from 'react';
import type { ReportContent, ReportPart } from '../../../shared/types.ts';
import { REPORT_PART_TITLE, REPORT_PARTS, REPORT_SOFT_LIMIT } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { clock, toast, toastError } from '../util.ts';

const NUMERALS = ['一', '二', '三'];
const SAVE_DELAY = 800;

type Status = 'loading' | 'draft' | 'dirty' | 'saving' | 'saved';

function currentMonth(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
}

function monthLabel(month: string, offset = 0): string {
  const [y, m] = month.split('-').map(Number);
  const d = new Date(y, m - 1 + offset, 1);
  return `${d.getFullYear()}年${d.getMonth() + 1}月`;
}

/** 月报字数：不计空白 */
export function countChars(text: string): number {
  return [...text.replace(/\s/g, '')].length;
}

function fullText(content: ReportContent): string {
  return REPORT_PARTS.map((p, i) => `${NUMERALS[i]}、${REPORT_PART_TITLE[p]}\n${content[p].trim()}`).join('\n\n');
}

async function copy(text: string, what: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast(`已复制${what}`);
  } catch {
    toast('复制失败，请手动选中文字复制');
  }
}

export function ReportDialog({ onClose }: { onClose: () => void }) {
  const [month, setMonth] = useState(currentMonth);
  const [content, setContent] = useState<ReportContent | null>(null);
  const [status, setStatus] = useState<Status>('loading');
  const [savedAt, setSavedAt] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const pending = useRef<{ month: string; content: ReportContent } | null>(null);

  const flush = useCallback(async () => {
    clearTimeout(timer.current);
    const job = pending.current;
    if (!job) return;
    pending.current = null;
    setStatus('saving');
    try {
      const res = await api.saveReport(job.month, job.content);
      setSavedAt(res.saved?.updated_at ?? null);
      setStatus((s) => (s === 'saving' ? 'saved' : s));
    } catch (err) {
      setStatus('dirty');
      toastError(err);
    }
  }, []);

  const scheduleSave = (next: ReportContent) => {
    pending.current = { month, content: next };
    setStatus('dirty');
    clearTimeout(timer.current);
    timer.current = setTimeout(flush, SAVE_DELAY);
  };

  useEffect(() => {
    let cancelled = false;
    setStatus('loading');
    api
      .report(month)
      .then((res) => {
        if (cancelled) return;
        setContent(res.saved ?? res.draft);
        setSavedAt(res.saved?.updated_at ?? null);
        setStatus(res.saved ? 'saved' : 'draft');
      })
      .catch(toastError);
    return () => {
      cancelled = true;
    };
  }, [month]);

  const close = useCallback(async () => {
    await flush();
    onClose();
  }, [flush, onClose]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        close();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [close]);

  const changeMonth = async (next: string) => {
    if (!next || next === month) return;
    await flush();
    setMonth(next);
  };

  const regenerate = async (part?: ReportPart) => {
    if (!content) return;
    const scope = part ? `「${REPORT_PART_TITLE[part]}」` : '全部板块';
    if (status !== 'draft' && !confirm(`用最新记录重新生成${scope}？当前内容会被覆盖。`)) return;
    try {
      const { draft } = await api.report(month);
      const next = part ? { ...content, [part]: draft[part] } : draft;
      setContent(next);
      scheduleSave(next);
    } catch (err) {
      toastError(err);
    }
  };

  const statusText =
    status === 'loading'
      ? '加载中…'
      : status === 'draft'
        ? '自动生成的草稿，修改后自动保存'
        : status === 'dirty'
          ? '有未保存的修改'
          : status === 'saving'
            ? '保存中…'
            : `已保存${savedAt ? ` ${new Date(savedAt).toLocaleDateString()} ${clock(savedAt)}` : ''}`;

  return (
    <>
      <div className="scrim" onClick={close} />
      <div className="report" role="dialog" aria-modal="true" aria-label="月报">
        <header className="report__head">
          <div>
            <h2 className="report__title">月报</h2>
            <p className="report__sub">
              进展取自 {monthLabel(month, -1)} 的记录 · 计划取自当前进行中的事项和待办
            </p>
          </div>
          <div className="report__tools">
            <input
              type="month"
              className="input report__month"
              value={month}
              aria-label="月报月份"
              onChange={(e) => changeMonth(e.target.value)}
            />
            <button type="button" className="icon-btn" aria-label="关闭" onClick={close}>
              ✕
            </button>
          </div>
        </header>

        {content && (
          <div className="report__body">
            {REPORT_PARTS.map((part, i) => {
              const n = countChars(content[part]);
              const over = n > REPORT_SOFT_LIMIT;
              return (
                <section className="report-part" key={part}>
                  <div className="report-part__head">
                    <h3 className="report-part__title">
                      {NUMERALS[i]}、{REPORT_PART_TITLE[part]}
                    </h3>
                    <span
                      className={`report-part__count${over ? ' is-over' : ''}`}
                      title={over ? `超出建议字数 ${n - REPORT_SOFT_LIMIT} 字` : '不计空格和换行'}
                    >
                      {n} / {REPORT_SOFT_LIMIT}
                    </span>
                    <button type="button" className="icon-btn" onClick={() => regenerate(part)}>
                      重新生成
                    </button>
                    <button type="button" className="icon-btn" onClick={() => copy(content[part], '本板块')}>
                      复制
                    </button>
                  </div>
                  <textarea
                    className={`input report-part__text${over ? ' is-over' : ''}`}
                    value={content[part]}
                    rows={Math.min(16, Math.max(5, content[part].split('\n').length + 1))}
                    onChange={(e) => {
                      const next = { ...content, [part]: e.target.value };
                      setContent(next);
                      scheduleSave(next);
                    }}
                  />
                </section>
              );
            })}
          </div>
        )}

        <footer className="report__foot">
          <span className="muted">{statusText}</span>
          <span className="spacer" />
          <button type="button" className="btn btn--ghost" disabled={!content} onClick={() => regenerate()}>
            全部重新生成
          </button>
          <button
            type="button"
            className="btn btn--primary"
            disabled={!content}
            onClick={() => content && copy(fullText(content), '全文')}
          >
            复制全文
          </button>
        </footer>
      </div>
    </>
  );
}
