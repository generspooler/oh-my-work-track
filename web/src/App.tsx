import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Board as BoardData, TrackStatus } from '../../shared/types.ts';
import { STATUS_LABEL, TRACK_STATUSES } from '../../shared/types.ts';
import { api } from './api.ts';
import { Board, hasBoardFilter, type BoardFilters } from './components/Board.tsx';
import { Composer, type ComposerHandle } from './components/Composer.tsx';
import { LinksPanel } from './components/LinksPanel.tsx';
import { ReportDialog } from './components/ReportDialog.tsx';
import { Timeline } from './components/Timeline.tsx';
import { TodoPanel } from './components/TodoPanel.tsx';
import { TrackDrawer } from './components/TrackDrawer.tsx';
import { isTypingTarget, onToast, todayLabel } from './util.ts';

const EMPTY_FILTERS: BoardFilters = { q: '', sectionId: null, status: '', person: '' };

export function App() {
  const [board, setBoard] = useState<BoardData | null>(null);
  const [me, setMe] = useState<{ name: string; canLogout: boolean } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [version, setVersion] = useState(0);
  const [filters, setFilters] = useState<BoardFilters>(EMPTY_FILTERS);
  const [qInput, setQInput] = useState('');
  const [openTrackId, setOpenTrackId] = useState<number | null>(null);
  const [boardCollapsed, setBoardCollapsed] = useState(() => localStorage.getItem('boardCollapsed') === '1');
  const [toastMsg, setToastMsg] = useState('');
  const [reportOpen, setReportOpen] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const composerRef = useRef<ComposerHandle>(null);

  const reload = useCallback(() => {
    Promise.all([api.me(), api.board()])
      .then(([meData, boardData]) => {
        setMe(meData);
        setBoard(boardData);
        setLoadError('');
      })
      .catch((err) => setLoadError(err.message));
    setVersion((v) => v + 1);
  }, []);

  useEffect(reload, [reload]);

  // 搜索输入防抖
  useEffect(() => {
    const id = setTimeout(() => setFilters((f) => (f.q === qInput.trim() ? f : { ...f, q: qInput.trim() })), 200);
    return () => clearTimeout(id);
  }, [qInput]);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    return onToast((msg) => {
      setToastMsg(msg);
      clearTimeout(timer);
      timer = setTimeout(() => setToastMsg(''), 3500);
    });
  }, []);

  useEffect(() => {
    localStorage.setItem('boardCollapsed', boardCollapsed ? '1' : '0');
  }, [boardCollapsed]);

  const closeDrawer = useCallback(() => setOpenTrackId(null), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (openTrackId !== null) closeDrawer();
        else if (document.activeElement === searchRef.current) searchRef.current?.blur();
        return;
      }
      if (reportOpen || isTypingTarget(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '/') {
        e.preventDefault();
        searchRef.current?.focus();
      } else if (e.key === 'n' && openTrackId === null) {
        e.preventDefault();
        composerRef.current?.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [openTrackId, closeDrawer, reportOpen]);

  const people = useMemo(
    () => [...new Set(board?.tracks.flatMap((t) => t.people) ?? [])].sort((a, b) => a.localeCompare(b, 'zh')),
    [board],
  );

  const recordFor = (trackId: number) => {
    composerRef.current?.addTrack(trackId);
    document.querySelector('.feed')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const filtering = hasBoardFilter(filters);

  if (!board) {
    return (
      <div className="boot">
        {loadError ? (
          <>
            <p>加载失败：{loadError}</p>
            <p className="muted">请稍后刷新重试。</p>
          </>
        ) : (
          <p className="muted">加载中…</p>
        )}
      </div>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <span className="brand__name">Track</span>
          <span className="brand__date">{todayLabel()}</span>
        </div>
        <div className="filters">
          <label className="search">
            <span className="search__icon" aria-hidden>
              ⌕
            </span>
            <input
              ref={searchRef}
              className="search__input"
              placeholder="搜索事项、记录、链接"
              value={qInput}
              onChange={(e) => setQInput(e.target.value)}
            />
            <kbd>/</kbd>
          </label>
          <select
            className="input filter"
            aria-label="按板块筛选"
            value={filters.sectionId ?? ''}
            onChange={(e) => setFilters({ ...filters, sectionId: Number(e.target.value) || null })}
          >
            <option value="">全部板块</option>
            {board.sections.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            className="input filter"
            aria-label="按状态筛选"
            value={filters.status}
            onChange={(e) => setFilters({ ...filters, status: e.target.value as TrackStatus | '' })}
          >
            <option value="">全部状态</option>
            {TRACK_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
          {people.length > 0 && (
            <select
              className="input filter"
              aria-label="按相关人筛选"
              value={filters.person}
              onChange={(e) => setFilters({ ...filters, person: e.target.value })}
            >
              <option value="">全部相关人</option>
              {people.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </select>
          )}
          {(filtering || qInput) && (
            <button
              type="button"
              className="btn btn--ghost"
              onClick={() => {
                setFilters(EMPTY_FILTERS);
                setQInput('');
              }}
            >
              清除筛选
            </button>
          )}
          <button type="button" className="btn" onClick={() => setReportOpen(true)}>
            月报
          </button>
          {me && (
            <>
              <a
                href="https://auth.ea.modelbest.co/account/"
                target="_blank"
                rel="noopener noreferrer"
                className="btn btn--ghost"
                title={me.name}
              >
                {me.name}
              </a>
              {me.canLogout && (
                <a href="/auth/logout" className="btn btn--ghost">
                  退出
                </a>
              )}
            </>
          )}
        </div>
      </header>

      <div className="layout">
        <main className="main">
          <section className="panel">
            <div className="panel__head">
              <h1 className="panel__title">关键 Track</h1>
              <button type="button" className="btn btn--ghost" onClick={() => setBoardCollapsed(!boardCollapsed)}>
                {boardCollapsed ? '展开' : '收起'}
              </button>
            </div>
            {!boardCollapsed && (
              <Board
                board={board}
                filters={filters}
                onOpenTrack={setOpenTrackId}
                onRecord={recordFor}
                onChanged={reload}
              />
            )}
          </section>

          <section className="panel feed">
            <div className="panel__head">
              <h1 className="panel__title">时间流</h1>
              {filtering && <span className="muted">已按筛选条件过滤</span>}
            </div>
            <Composer
              ref={composerRef}
              tracks={board.tracks}
              onSubmit={async (data) => {
                await api.createLog(data);
                reload();
              }}
            />
            <Timeline
              query={{ q: filters.q, section: filters.sectionId ?? undefined, person: filters.person || undefined }}
              tracks={board.tracks}
              version={version}
              emptyText={filtering ? '没有符合筛选条件的记录。' : undefined}
              onOpenTrack={setOpenTrackId}
              onChanged={reload}
            />
          </section>
        </main>

        <aside className="side">
          <TodoPanel todos={board.todos} q={filters.q} onChanged={reload} />
          <LinksPanel note={board.links_note} q={filters.q} onChanged={reload} />
        </aside>
      </div>

      {openTrackId !== null && (
        <TrackDrawer
          trackId={openTrackId}
          board={board}
          people={people}
          version={version}
          onClose={closeDrawer}
          onOpenTrack={setOpenTrackId}
          onChanged={reload}
        />
      )}

      {reportOpen && <ReportDialog onClose={() => setReportOpen(false)} />}

      <div className={`toast${toastMsg ? ' is-on' : ''}`} role="status" aria-live="polite">
        {toastMsg}
      </div>
    </div>
  );
}
