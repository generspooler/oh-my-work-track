import { useMemo, useState } from 'react';
import type { Board as BoardData, Section, Track, TrackStatus } from '../../../shared/types.ts';
import { STATUS_LABEL } from '../../../shared/types.ts';
import { api } from '../api.ts';
import { daysAgo, matchesText, relTime, toastError } from '../util.ts';
import { LinkBadge, LinkMark } from './Links.tsx';

export interface BoardFilters {
  q: string;
  sectionId: number | null;
  status: TrackStatus | '';
  person: string;
}

export function hasBoardFilter(f: BoardFilters): boolean {
  return Boolean(f.q || f.sectionId || f.status || f.person);
}

const STALE_DAYS = 14;

interface Props {
  board: BoardData;
  filters: BoardFilters;
  onOpenTrack: (id: number) => void;
  onRecord: (id: number) => void;
  onChanged: () => void;
}

interface Item {
  track: Track;
  children: Track[];
  lastActivity: string;
}

function trackMatches(t: Track, f: BoardFilters): boolean {
  if (f.status && t.status !== f.status) return false;
  if (f.person && !t.people.includes(f.person)) return false;
  if (f.q && !matchesText([t.title, t.next_step, ...t.people, ...t.links.map((l) => l.name)], f.q)) return false;
  return true;
}

const bySort = (a: Track, b: Track) => Number(b.pinned) - Number(a.pinned) || a.sort - b.sort || a.id - b.id;

export function Board({ board, filters, onOpenTrack, onRecord, onChanged }: Props) {
  const [dragId, setDragId] = useState<number | null>(null);
  const [drop, setDrop] = useState<{ sectionId: number; beforeId: number | null } | null>(null);
  const filtering = hasBoardFilter(filters);

  const itemsBySection = useMemo(() => {
    const children = new Map<number, Track[]>();
    for (const t of board.tracks) {
      if (t.parent_id) children.set(t.parent_id, [...(children.get(t.parent_id) ?? []), t]);
    }
    const result = new Map<number, Item[]>();
    for (const t of board.tracks.filter((t) => !t.parent_id).sort(bySort)) {
      const kids = (children.get(t.id) ?? []).sort(bySort);
      const selfMatch = trackMatches(t, filters);
      const matchedKids = kids.filter((k) => trackMatches(k, filters));
      if (filtering && !selfMatch && !matchedKids.length) continue;
      const lastActivity = [t, ...kids].map((x) => x.last_activity).sort().at(-1)!;
      const item = { track: t, children: selfMatch ? kids : matchedKids, lastActivity };
      result.set(t.section_id, [...(result.get(t.section_id) ?? []), item]);
    }
    return result;
  }, [board.tracks, filters, filtering]);

  const sections = board.sections.filter((s) => {
    if (filters.sectionId) return s.id === filters.sectionId;
    return !filtering || itemsBySection.has(s.id);
  });

  const moveTrack = async (id: number, sectionId: number, beforeId: number | null) => {
    const dragged = board.tracks.find((t) => t.id === id);
    if (!dragged || id === beforeId) return;
    const siblings = board.tracks
      .filter((t) => t.section_id === sectionId && !t.parent_id && t.id !== id)
      .sort(bySort);
    const idx = beforeId ? siblings.findIndex((t) => t.id === beforeId) : -1;
    siblings.splice(idx < 0 ? siblings.length : idx, 0, dragged);
    try {
      if (dragged.section_id !== sectionId) await api.updateTrack(id, { section_id: sectionId });
      await api.reorderTracks(siblings.map((t) => t.id));
      onChanged();
    } catch (err) {
      toastError(err);
    }
  };

  const moveSection = async (section: Section, delta: number) => {
    const ids = board.sections.map((s) => s.id);
    const i = ids.indexOf(section.id);
    const j = i + delta;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    try {
      await api.reorderSections(ids);
      onChanged();
    } catch (err) {
      toastError(err);
    }
  };

  const dnd = {
    dragId,
    drop,
    start: (id: number) => setDragId(id),
    over: (sectionId: number, beforeId: number | null) => {
      if (dragId === null) return;
      if (drop?.sectionId !== sectionId || drop.beforeId !== beforeId) setDrop({ sectionId, beforeId });
    },
    end: () => {
      setDragId(null);
      setDrop(null);
    },
    commit: () => {
      if (dragId !== null && drop) moveTrack(dragId, drop.sectionId, drop.beforeId);
      setDragId(null);
      setDrop(null);
    },
  };

  if (filtering && !sections.length) {
    return <p className="empty">没有符合筛选条件的事项。</p>;
  }

  return (
    <div className={`board${dragId !== null ? ' is-dragging' : ''}`}>
      {sections.map((section) => (
        <SectionColumn
          key={section.id}
          section={section}
          index={board.sections.indexOf(section)}
          total={board.sections.length}
          items={itemsBySection.get(section.id) ?? []}
          filters={filters}
          dnd={dnd}
          onMove={(delta) => moveSection(section, delta)}
          onOpenTrack={onOpenTrack}
          onRecord={onRecord}
          onChanged={onChanged}
        />
      ))}
      {!filtering && <NewSection onChanged={onChanged} />}
    </div>
  );
}

interface Dnd {
  dragId: number | null;
  drop: { sectionId: number; beforeId: number | null } | null;
  start: (id: number) => void;
  over: (sectionId: number, beforeId: number | null) => void;
  end: () => void;
  commit: () => void;
}

function SectionColumn({
  section,
  index,
  total,
  items,
  filters,
  dnd,
  onMove,
  onOpenTrack,
  onRecord,
  onChanged,
}: {
  section: Section;
  index: number;
  total: number;
  items: Item[];
  filters: BoardFilters;
  dnd: Dnd;
  onMove: (delta: number) => void;
  onOpenTrack: (id: number) => void;
  onRecord: (id: number) => void;
  onChanged: () => void;
}) {
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);
  const [showDone, setShowDone] = useState(false);
  const foldDone = !filters.status;
  const open = foldDone ? items.filter((i) => i.track.status !== 'done') : items;
  const done = foldDone ? items.filter((i) => i.track.status === 'done') : [];
  const isDropEnd = dnd.drop?.sectionId === section.id && dnd.drop.beforeId === null;

  return (
    <section
      className={`column${isDropEnd ? ' is-drop-end' : ''}`}
      onDragOver={(e) => {
        if (dnd.dragId === null) return;
        e.preventDefault();
        if (e.target === e.currentTarget || (e.target as HTMLElement).closest('.column__tail')) {
          dnd.over(section.id, null);
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        dnd.commit();
      }}
    >
      {editing ? (
        <SectionEditor
          section={section}
          canLeft={index > 0}
          canRight={index < total - 1}
          trackCount={items.reduce((n, i) => n + 1 + i.children.length, 0)}
          onMove={onMove}
          onClose={() => setEditing(false)}
          onChanged={onChanged}
        />
      ) : (
        <header className="column__head">
          <h2 className="column__title">{section.name}</h2>
          <span className="column__count">{open.length}</span>
          <div className="column__tools">
            <button type="button" className="icon-btn" title="添加事项" onClick={() => setAdding(true)}>
              ＋
            </button>
            <button type="button" className="icon-btn" title="编辑板块" onClick={() => setEditing(true)}>
              ⋯
            </button>
          </div>
        </header>
      )}
      {section.description && !editing && <p className="column__desc">{section.description}</p>}

      <div className="column__cards">
        {open.map((item) => (
          <TrackCard
            key={item.track.id}
            item={item}
            foldDone={foldDone}
            dnd={dnd}
            onOpenTrack={onOpenTrack}
            onRecord={onRecord}
          />
        ))}
      </div>

      <div className="column__tail">
        {adding ? (
          <NewTrackInput sectionId={section.id} onClose={() => setAdding(false)} onChanged={onChanged} />
        ) : (
          !section.description || open.length || done.length ? (
            <button type="button" className="add-link" onClick={() => setAdding(true)}>
              ＋ 添加事项
            </button>
          ) : null
        )}
        {done.length > 0 && (
          <>
            <button type="button" className="fold-toggle" onClick={() => setShowDone(!showDone)}>
              {showDone ? '▾' : '▸'} 已完成 {done.length}
            </button>
            {showDone && (
              <div className="column__cards column__cards--done">
                {done.map((item) => (
                  <TrackCard key={item.track.id} item={item} foldDone={foldDone} dnd={dnd} onOpenTrack={onOpenTrack} onRecord={onRecord} />
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </section>
  );
}

function TrackCard({
  item,
  foldDone,
  dnd,
  onOpenTrack,
  onRecord,
}: {
  item: Item;
  foldDone: boolean;
  dnd: Dnd;
  onOpenTrack: (id: number) => void;
  onRecord: (id: number) => void;
}) {
  const { track: t, children, lastActivity } = item;
  const [showDone, setShowDone] = useState(false);
  const openKids = foldDone ? children.filter((c) => c.status !== 'done') : children;
  const doneKids = foldDone ? children.filter((c) => c.status === 'done') : [];
  const stale = t.status !== 'done' && daysAgo(lastActivity) > STALE_DAYS;
  const isDropBefore = dnd.drop?.beforeId === t.id;

  return (
    <article
      className={`card status--${t.status}${dnd.dragId === t.id ? ' is-dragged' : ''}${isDropBefore ? ' is-drop-before' : ''}`}
      tabIndex={0}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', String(t.id));
        dnd.start(t.id);
      }}
      onDragEnd={dnd.end}
      onDragOver={(e) => {
        if (dnd.dragId === null) return;
        e.preventDefault();
        e.stopPropagation();
        dnd.over(t.section_id, t.id);
      }}
      onDrop={(e) => {
        e.preventDefault();
        e.stopPropagation();
        dnd.commit();
      }}
      onClick={() => onOpenTrack(t.id)}
      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && onOpenTrack(t.id)}
    >
      <div className="card__head">
        <span className={`dot dot--${t.status}`} title={STATUS_LABEL[t.status]} />
        <h3 className="card__title">{t.title}</h3>
        {t.pinned && <span className="card__pin" title="置顶">置顶</span>}
      </div>
      {t.next_step && <p className="card__next">{t.next_step}</p>}

      {openKids.length > 0 && <ChildList items={openKids} onOpenTrack={onOpenTrack} />}

      {(t.people.length > 0 || t.links.length > 0) && (
        <div className="card__foot">
          {t.people.map((p) => (
            <span className="person" key={p}>
              {p}
            </span>
          ))}
          {t.links.map((l, i) => (
            <LinkBadge link={l} key={i} />
          ))}
        </div>
      )}

      <div className="card__meta">
        <span className={`card__age${stale ? ' is-stale' : ''}`} title={`最近更新：${new Date(lastActivity).toLocaleString()}`}>
          {relTime(lastActivity)}
        </span>
        <button
          type="button"
          className="card__record"
          onClick={(e) => {
            e.stopPropagation();
            onRecord(t.id);
          }}
        >
          ＋ 记录
        </button>
      </div>

      {doneKids.length > 0 && (
        <div className="card__done">
          <button
            type="button"
            className="fold-toggle"
            onClick={(e) => {
              e.stopPropagation();
              setShowDone(!showDone);
            }}
          >
            {showDone ? '▾' : '▸'} 已完成 {doneKids.length}
          </button>
          {showDone && <ChildList items={doneKids} onOpenTrack={onOpenTrack} />}
        </div>
      )}
    </article>
  );
}

function ChildList({ items, onOpenTrack }: { items: Track[]; onOpenTrack: (id: number) => void }) {
  return (
    <ul className="card__children">
      {items.map((c) => (
        <li
          key={c.id}
          className={`child status--${c.status}`}
          onClick={(e) => {
            e.stopPropagation();
            onOpenTrack(c.id);
          }}
        >
          <span className={`dot dot--${c.status}`} title={STATUS_LABEL[c.status]} />
          <span className="child__title">{c.title}</span>
          {c.next_step && <span className="child__next">{c.next_step}</span>}
          {c.links.map((l, i) => (
            <a
              key={i}
              className="child__link"
              href={l.url}
              target="_blank"
              rel="noopener noreferrer"
              title={l.name}
              onClick={(e) => e.stopPropagation()}
            >
              <LinkMark url={l.url} />
            </a>
          ))}
        </li>
      ))}
    </ul>
  );
}

function NewTrackInput({ sectionId, onClose, onChanged }: { sectionId: number; onClose: () => void; onChanged: () => void }) {
  const [title, setTitle] = useState('');
  const submit = async () => {
    if (!title.trim()) return onClose();
    try {
      await api.createTrack({ section_id: sectionId, title });
      setTitle('');
      onChanged();
    } catch (err) {
      toastError(err);
    }
  };
  return (
    <input
      className="input new-track"
      autoFocus
      placeholder="事项标题，回车添加"
      value={title}
      onChange={(e) => setTitle(e.target.value)}
      onBlur={() => !title.trim() && onClose()}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Enter') submit();
        if (e.key === 'Escape') {
          e.stopPropagation();
          onClose();
        }
      }}
    />
  );
}

function SectionEditor({
  section,
  canLeft,
  canRight,
  trackCount,
  onMove,
  onClose,
  onChanged,
}: {
  section: Section;
  canLeft: boolean;
  canRight: boolean;
  trackCount: number;
  onMove: (delta: number) => void;
  onClose: () => void;
  onChanged: () => void;
}) {
  const [name, setName] = useState(section.name);
  const [description, setDescription] = useState(section.description);

  const save = async () => {
    try {
      await api.updateSection(section.id, { name, description });
      onClose();
      onChanged();
    } catch (err) {
      toastError(err);
    }
  };

  const remove = async () => {
    const msg = trackCount
      ? `删除板块「${section.name}」及其中 ${trackCount} 个事项？相关时间流记录会保留。`
      : `删除板块「${section.name}」？`;
    if (!confirm(msg)) return;
    try {
      await api.deleteSection(section.id);
      onChanged();
    } catch (err) {
      toastError(err);
    }
  };

  return (
    <div className="section-editor">
      <input className="input" value={name} placeholder="板块名称" onChange={(e) => setName(e.target.value)} autoFocus />
      <textarea
        className="input"
        rows={3}
        value={description}
        placeholder="描述（可选）"
        onChange={(e) => setDescription(e.target.value)}
      />
      <div className="section-editor__bar">
        <button type="button" className="btn btn--ghost" disabled={!canLeft} onClick={() => onMove(-1)} title="前移">
          ←
        </button>
        <button type="button" className="btn btn--ghost" disabled={!canRight} onClick={() => onMove(1)} title="后移">
          →
        </button>
        <button type="button" className="btn btn--ghost btn--danger" onClick={remove}>
          删除
        </button>
        <span className="spacer" />
        <button type="button" className="btn btn--ghost" onClick={onClose}>
          取消
        </button>
        <button type="button" className="btn btn--primary" onClick={save}>
          保存
        </button>
      </div>
    </div>
  );
}

function NewSection({ onChanged }: { onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const submit = async () => {
    if (!name.trim()) return setOpen(false);
    try {
      await api.createSection({ name });
      setName('');
      setOpen(false);
      onChanged();
    } catch (err) {
      toastError(err);
    }
  };
  return open ? (
    <div className="column column--new">
      <input
        className="input"
        autoFocus
        placeholder="板块名称，回车创建"
        value={name}
        onChange={(e) => setName(e.target.value)}
        onBlur={() => !name.trim() && setOpen(false)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === 'Enter') submit();
          if (e.key === 'Escape') {
            e.stopPropagation();
            setOpen(false);
          }
        }}
      />
    </div>
  ) : (
    <button type="button" className="column column--add" onClick={() => setOpen(true)}>
      ＋ 新板块
    </button>
  );
}
