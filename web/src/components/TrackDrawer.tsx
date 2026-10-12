import { useEffect, useMemo, useState } from 'react';
import type { Board, Track } from '../../../shared/types.ts';
import { STATUS_LABEL, TRACK_STATUSES } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { relTime, toastError } from '../util.ts';
import { Composer } from './Composer.tsx';
import { LinksEditor, PeopleInput } from './Links.tsx';
import { Timeline } from './Timeline.tsx';

interface Props {
  trackId: number;
  board: Board;
  people: string[];
  version: number;
  onClose: () => void;
  onOpenTrack: (id: number) => void;
  onChanged: () => void;
}

export function TrackDrawer({ trackId, board, people, version, onClose, onOpenTrack, onChanged }: Props) {
  const track = board.tracks.find((t) => t.id === trackId);

  useEffect(() => {
    if (!track) onClose();
  }, [track, onClose]);

  if (!track) return null;
  return (
    <>
      <div className="scrim" onClick={onClose} />
      <aside className="drawer" role="dialog" aria-label={`事项：${track.title}`}>
        <DrawerBody
          key={track.id}
          track={track}
          board={board}
          people={people}
          version={version}
          onClose={onClose}
          onOpenTrack={onOpenTrack}
          onChanged={onChanged}
        />
      </aside>
    </>
  );
}

function DrawerBody({ track, board, people, version, onClose, onOpenTrack, onChanged }: Omit<Props, 'trackId'> & { track: Track }) {
  const [title, setTitle] = useState(track.title);
  const [nextStep, setNextStep] = useState(track.next_step);
  const [childDraft, setChildDraft] = useState('');
  const [showLogs, setShowLogs] = useState(false);
  const [showDoneKids, setShowDoneKids] = useState(false);

  useEffect(() => setTitle(track.title), [track.title]);
  useEffect(() => setNextStep(track.next_step), [track.next_step]);

  const children = useMemo(
    () => board.tracks.filter((t) => t.parent_id === track.id).sort((a, b) => a.sort - b.sort),
    [board.tracks, track.id],
  );
  const openKids = children.filter((c) => c.status !== 'done');
  const doneKids = children.filter((c) => c.status === 'done');
  const childRow = (c: Track) => (
    <li key={c.id}>
      <button type="button" className="drawer__child" onClick={() => onOpenTrack(c.id)}>
        <span className={`dot dot--${c.status}`} />
        <span className={c.status === 'done' ? 'is-done' : ''}>{c.title}</span>
        {c.next_step && <span className="muted">{c.next_step}</span>}
      </button>
    </li>
  );
  const parent = track.parent_id ? board.tracks.find((t) => t.id === track.parent_id) : undefined;
  const parentOptions = board.tracks.filter((t) => !t.parent_id && t.id !== track.id);

  const save = async (patch: Partial<Track>) => {
    try {
      await api.updateTrack(track.id, patch);
      onChanged();
    } catch (err) {
      toastError(err);
    }
  };

  const addChild = async () => {
    const t = childDraft.trim();
    if (!t) return;
    try {
      await api.createTrack({ section_id: track.section_id, parent_id: track.id, title: t });
      setChildDraft('');
      onChanged();
    } catch (err) {
      toastError(err);
    }
  };

  const remove = async () => {
    const extra = children.length ? `及其 ${children.length} 个子事项` : '';
    if (!confirm(`删除事项「${track.title}」${extra}？相关时间流记录会保留，但不再关联。`)) return;
    try {
      await api.deleteTrack(track.id);
      onClose();
      onChanged();
    } catch (err) {
      toastError(err);
    }
  };

  return (
    <div className="drawer__inner">
      <header className="drawer__head">
        {parent ? (
          <button type="button" className="crumb" onClick={() => onOpenTrack(parent.id)}>
            ← {parent.title}
          </button>
        ) : (
          <span className="crumb crumb--static">{board.sections.find((s) => s.id === track.section_id)?.name}</span>
        )}
        <button type="button" className="icon-btn" aria-label="关闭" onClick={onClose}>
          ✕
        </button>
      </header>

      <input
        className="drawer__title"
        value={title}
        aria-label="标题"
        onChange={(e) => setTitle(e.target.value)}
        onBlur={() => title.trim() && title.trim() !== track.title && save({ title })}
        onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()}
      />

      <div className="status-picker" role="radiogroup" aria-label="状态">
        {TRACK_STATUSES.map((s) => (
          <button
            key={s}
            type="button"
            role="radio"
            aria-checked={track.status === s}
            className={`status-picker__opt${track.status === s ? ' is-on' : ''}`}
            onClick={() => track.status !== s && save({ status: s })}
          >
            <span className={`dot dot--${s}`} />
            {STATUS_LABEL[s]}
          </button>
        ))}
      </div>

      <dl className="fields">
        <dt>下一步</dt>
        <dd>
          <input
            className="input"
            value={nextStep}
            placeholder="当前进展或下一步要做的事"
            onChange={(e) => setNextStep(e.target.value)}
            onBlur={() => nextStep !== track.next_step && save({ next_step: nextStep })}
            onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && e.currentTarget.blur()}
          />
        </dd>

        <dt>相关人</dt>
        <dd>
          <PeopleInput people={track.people} suggestions={people} onChange={(p) => save({ people: p })} />
        </dd>

        <dt>关键链接</dt>
        <dd>
          <LinksEditor links={track.links} onChange={(links) => save({ links })} />
        </dd>

        <dt>位置</dt>
        <dd className="fields__row">
          <select
            className="input"
            aria-label="所属板块"
            value={track.section_id}
            disabled={Boolean(track.parent_id)}
            title={track.parent_id ? '子事项跟随父事项所在板块' : undefined}
            onChange={(e) => save({ section_id: Number(e.target.value) })}
          >
            {board.sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            className="input"
            aria-label="父事项"
            value={track.parent_id ?? 0}
            disabled={children.length > 0}
            title={children.length ? '已有子事项的事项不能再设为子事项' : undefined}
            onChange={(e) => save({ parent_id: Number(e.target.value) || null })}
          >
            <option value={0}>（顶层事项）</option>
            {parentOptions.map((t) => (
              <option key={t.id} value={t.id}>
                {t.title}
              </option>
            ))}
          </select>
          <label className="check">
            <input type="checkbox" checked={track.pinned} onChange={(e) => save({ pinned: e.target.checked })} />
            置顶
          </label>
        </dd>

        {!track.parent_id && (
          <>
            <dt>子事项</dt>
            <dd>
              {openKids.length > 0 && <ul className="drawer__children">{openKids.map(childRow)}</ul>}
              <input
                className="input"
                placeholder="添加子事项，回车保存"
                value={childDraft}
                onChange={(e) => setChildDraft(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !e.nativeEvent.isComposing && addChild()}
              />
            </dd>
          </>
        )}
      </dl>

      <section className="drawer__history">
        <h3 className="drawer__subhead">
          <button type="button" className="drawer__toggle" aria-expanded={showLogs} onClick={() => setShowLogs(!showLogs)}>
            {showLogs ? '▾' : '▸'} 记录
            <span className="column__count">{track.log_count + children.reduce((n, c) => n + c.log_count, 0)}</span>
          </button>
        </h3>
        <Composer
          tracks={board.tracks}
          initial={{ track_ids: [track.id] }}
          placeholder={`记录「${track.title}」的进展…`}
          onSubmit={async (data) => {
            await api.createLog(data);
            onChanged();
          }}
        />
        {showLogs && (
          <Timeline
            compact
            query={{ track: track.id }}
            tracks={board.tracks}
            version={version}
            emptyText="这个事项还没有记录。"
            onOpenTrack={onOpenTrack}
            onChanged={onChanged}
          />
        )}
      </section>

      {doneKids.length > 0 && (
        <section className="drawer__done">
          <button type="button" className="fold-toggle" aria-expanded={showDoneKids} onClick={() => setShowDoneKids(!showDoneKids)}>
            {showDoneKids ? '▾' : '▸'} 已完成 {doneKids.length}
          </button>
          {showDoneKids && <ul className="drawer__children">{doneKids.map(childRow)}</ul>}
        </section>
      )}

      <footer className="drawer__foot">
        <span className="muted">
          创建于 {new Date(track.created_at).toLocaleDateString()} · 最近更新 {relTime(track.last_activity)}
        </span>
        <button type="button" className="btn btn--ghost btn--danger" onClick={remove}>
          删除事项
        </button>
      </footer>
    </div>
  );
}
