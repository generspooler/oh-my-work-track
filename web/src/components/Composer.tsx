import { useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react';
import type { Link, LogType, Track } from '../../../shared/types.ts';
import { LOG_TYPE_LABEL, LOG_TYPES } from '../../../shared/types.ts';
import type { LogInput } from '../api.ts';
import { guessLinkName, isUrl, toLocalInput, toastError, trackLabel } from '../util.ts';
import { LinkChips } from './Links.tsx';

export interface ComposerHandle {
  focus: () => void;
  addTrack: (id: number) => void;
}

interface Props {
  tracks: Track[];
  initial?: Partial<LogInput>;
  /** 编辑模式：显示时间输入框并带上取消按钮 */
  editing?: boolean;
  submitLabel?: string;
  placeholder?: string;
  onSubmit: (data: LogInput) => Promise<unknown>;
  onCancel?: () => void;
  ref?: Ref<ComposerHandle>;
}

const MAX_SUGGESTIONS = 8;

export function Composer({ tracks, initial, editing, submitLabel = '记录', placeholder, onSubmit, onCancel, ref }: Props) {
  const [content, setContent] = useState(initial?.content ?? '');
  const [type, setType] = useState<LogType>(initial?.type ?? 'progress');
  const [links, setLinks] = useState<Link[]>(initial?.links ?? []);
  const [trackIds, setTrackIds] = useState<number[]>(initial?.track_ids ?? []);
  const [time, setTime] = useState<string | null>(initial?.time ? toLocalInput(initial.time) : null);
  const [mention, setMention] = useState<{ query: string; start: number } | null>(null);
  const [active, setActive] = useState(0);
  const [busy, setBusy] = useState(false);
  const textRef = useRef<HTMLTextAreaElement>(null);

  const byId = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);

  const addTrack = (id: number) => setTrackIds((ids) => (ids.includes(id) ? ids : [...ids, id]));

  useImperativeHandle(ref, () => ({
    focus: () => textRef.current?.focus(),
    addTrack: (id) => {
      addTrack(id);
      textRef.current?.focus();
    },
  }));

  const suggestions = useMemo(() => {
    if (!mention) return [];
    const q = mention.query.toLowerCase();
    return tracks
      .filter((t) => !trackIds.includes(t.id))
      .map((t) => ({ track: t, label: trackLabel(t, byId) }))
      .filter(({ label }) => label.toLowerCase().includes(q))
      .sort((a, b) => Number(a.track.status === 'done') - Number(b.track.status === 'done'))
      .slice(0, MAX_SUGGESTIONS);
  }, [mention, tracks, trackIds, byId]);

  const detectMention = (value: string, caret: number) => {
    const m = value.slice(0, caret).match(/(^|\s)#([^\s#]*)$/);
    if (m) {
      setMention({ query: m[2], start: caret - m[2].length - 1 });
      setActive(0);
    } else {
      setMention(null);
    }
  };

  const pickSuggestion = (id: number) => {
    if (!mention) return;
    const el = textRef.current;
    const caret = el?.selectionStart ?? content.length;
    // 连同 # 前的分隔空格一起去掉
    const start = mention.start > 0 && content[mention.start - 1] === ' ' ? mention.start - 1 : mention.start;
    setContent(content.slice(0, start) + content.slice(caret));
    addTrack(id);
    setMention(null);
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start, start);
    });
  };

  const reset = () => {
    setContent('');
    setLinks([]);
    setTrackIds(initial?.track_ids ?? []);
    setType('progress');
    setTime(null);
    setMention(null);
  };

  const submit = async () => {
    if (busy) return;
    if (!content.trim() && !links.length) {
      textRef.current?.focus();
      return;
    }
    setBusy(true);
    try {
      await onSubmit({
        content: content.trim(),
        type,
        links,
        track_ids: trackIds,
        time: time ? new Date(time).toISOString() : editing ? initial?.time : undefined,
      });
      if (!editing) reset();
    } catch (err) {
      toastError(err);
    } finally {
      setBusy(false);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    if (mention && suggestions.length) {
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActive((a) => (a + 1) % suggestions.length);
        return;
      }
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActive((a) => (a - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pickSuggestion(suggestions[active].track.id);
        return;
      }
    }
    if (e.key === 'Escape') {
      if (mention) {
        e.stopPropagation();
        setMention(null);
      } else if (onCancel) {
        e.stopPropagation();
        onCancel();
      } else {
        textRef.current?.blur();
      }
      return;
    }
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      submit();
    }
  };

  const onPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const text = e.clipboardData.getData('text/plain').trim();
    if (!isUrl(text)) return;
    e.preventDefault();
    if (!links.some((l) => l.url === text)) setLinks([...links, { url: text, name: guessLinkName(text) }]);
  };

  return (
    <div className={`composer${editing ? ' composer--editing' : ''}`}>
      <div className="composer__body">
        <textarea
          ref={textRef}
          className="composer__text"
          rows={editing ? 3 : 2}
          value={content}
          placeholder={placeholder ?? '做了什么、完成了什么…   输入 # 关联事项，粘贴链接自动附上'}
          autoFocus={editing}
          onChange={(e) => {
            setContent(e.target.value);
            detectMention(e.target.value, e.target.selectionStart);
          }}
          onClick={(e) => detectMention(e.currentTarget.value, e.currentTarget.selectionStart)}
          onBlur={() => setTimeout(() => setMention(null), 150)}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
        />
        {mention && (
          <ul className="mention-menu" role="listbox">
            {suggestions.length ? (
              suggestions.map(({ track, label }, i) => (
                <li
                  key={track.id}
                  role="option"
                  aria-selected={i === active}
                  className={i === active ? 'is-active' : ''}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pickSuggestion(track.id);
                  }}
                  onMouseEnter={() => setActive(i)}
                >
                  <span className={`dot dot--${track.status}`} />
                  {label}
                </li>
              ))
            ) : (
              <li className="mention-menu__empty">没有匹配的事项</li>
            )}
          </ul>
        )}
      </div>

      {(trackIds.length > 0 || links.length > 0) && (
        <div className="composer__attachments">
          {trackIds.map((id) => {
            const t = byId.get(id);
            if (!t) return null;
            return (
              <span className="track-chip" key={id}>
                <span className="track-chip__hash">#</span>
                {trackLabel(t, byId)}
                <button
                  type="button"
                  className="chip-x"
                  aria-label="取消关联"
                  onClick={() => setTrackIds(trackIds.filter((x) => x !== id))}
                >
                  ×
                </button>
              </span>
            );
          })}
          <LinkChips links={links} onChange={setLinks} />
        </div>
      )}

      <div className="composer__bar">
        <div className="type-picker" role="radiogroup" aria-label="记录类型">
          {LOG_TYPES.map((t) => (
            <button
              key={t}
              type="button"
              role="radio"
              aria-checked={type === t}
              className={`type-picker__opt type--${t}${type === t ? ' is-on' : ''}`}
              onClick={() => setType(t)}
            >
              {LOG_TYPE_LABEL[t]}
            </button>
          ))}
        </div>
        <div className="composer__right">
          {time === null ? (
            <button
              type="button"
              className="btn btn--ghost composer__time"
              title="修改记录时间"
              onClick={() => setTime(toLocalInput(initial?.time ?? new Date().toISOString()))}
            >
              现在
            </button>
          ) : (
            <input
              type="datetime-local"
              className="input composer__time-input"
              value={time}
              onChange={(e) => setTime(e.target.value || null)}
            />
          )}
          {onCancel && (
            <button type="button" className="btn btn--ghost" onClick={onCancel}>
              取消
            </button>
          )}
          <button type="button" className="btn btn--primary" disabled={busy} onClick={submit}>
            {submitLabel}
            <kbd>⌘↵</kbd>
          </button>
        </div>
      </div>
    </div>
  );
}
