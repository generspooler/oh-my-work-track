import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Log, Track } from '../../../shared/types.ts';
import { LOG_TYPE_LABEL } from '../../../shared/types.ts';
import { api, type LogQuery } from '../api.ts';
import { clock, dayKey, dayParts, renderMarkdown, toastError, trackLabel } from '../util.ts';
import { Composer } from './Composer.tsx';
import { LinkBadge } from './Links.tsx';

const PAGE = 50;

interface Props {
  query: LogQuery;
  tracks: Track[];
  version: number;
  compact?: boolean;
  emptyText?: string;
  onOpenTrack: (id: number) => void;
  onChanged: () => void;
}

export function Timeline({ query, tracks, version, compact, emptyText, onOpenTrack, onChanged }: Props) {
  const [logs, setLogs] = useState<Log[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [editingId, setEditingId] = useState<number | null>(null);
  const byId = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);
  const queryKey = JSON.stringify(query);

  const load = useCallback(
    async (offset: number, limit = PAGE) => {
      const page = await api.logs({ ...query, offset, limit });
      setLogs((prev) => (offset === 0 ? page.logs : [...prev, ...page.logs]));
      setHasMore(page.hasMore);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [queryKey],
  );

  // 数据变化后重新拉取当前已加载的条数，保持滚动位置
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .logs({ ...query, offset: 0, limit: Math.max(PAGE, logs.length) })
      .then((page) => {
        if (cancelled) return;
        setLogs(page.logs);
        setHasMore(page.hasMore);
      })
      .catch(toastError)
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [queryKey, version]);

  const groups = useMemo(() => {
    const map = new Map<string, Log[]>();
    for (const log of logs) {
      const key = dayKey(log.time);
      map.set(key, [...(map.get(key) ?? []), log]);
    }
    return [...map.entries()];
  }, [logs]);

  const remove = async (log: Log) => {
    if (!confirm('删除这条记录？')) return;
    try {
      await api.deleteLog(log.id);
      onChanged();
    } catch (err) {
      toastError(err);
    }
  };

  if (!loading && !logs.length) {
    return <p className="empty">{emptyText ?? '还没有记录。在上方写下今天做了什么。'}</p>;
  }

  return (
    <div className={`timeline${compact ? ' timeline--compact' : ''}`}>
      {groups.map(([key, items]) => {
        const p = dayParts(items[0].time);
        return (
          <section className="day" key={key}>
            <header className="day__head">
              <span className="day__num">{p.day}</span>
              <span className="day__meta">
                <span>{p.month}</span>
                <span>{p.weekday}</span>
                {p.relative ? (
                  <span className="day__rel">{p.relative}</span>
                ) : p.year !== new Date().getFullYear() ? (
                  <span className="day__rel">{p.year}</span>
                ) : null}
              </span>
            </header>
            <ol className="day__items">
              {items.map((log) =>
                editingId === log.id ? (
                  <li className="entry entry--editing" key={log.id}>
                    <Composer
                      tracks={tracks}
                      editing
                      initial={log}
                      submitLabel="保存"
                      onCancel={() => setEditingId(null)}
                      onSubmit={async (data) => {
                        await api.updateLog(log.id, data);
                        setEditingId(null);
                        onChanged();
                      }}
                    />
                  </li>
                ) : (
                  <li className="entry" key={log.id}>
                    <time className="entry__time" dateTime={log.time}>
                      {clock(log.time)}
                    </time>
                    <span className={`stamp type--${log.type}`}>{LOG_TYPE_LABEL[log.type]}</span>
                    <div className="entry__main">
                      {log.content && (
                        <div className="entry__content md" dangerouslySetInnerHTML={{ __html: renderMarkdown(log.content) }} />
                      )}
                      {(log.track_ids.length > 0 || log.links.length > 0) && (
                        <div className="entry__refs">
                          {log.track_ids.map((id) => {
                            const t = byId.get(id);
                            if (!t) return null;
                            return (
                              <button type="button" className="track-ref" key={id} onClick={() => onOpenTrack(id)}>
                                <span className="track-chip__hash">#</span>
                                {trackLabel(t, byId)}
                              </button>
                            );
                          })}
                          {log.links.map((l, i) => (
                            <LinkBadge link={l} key={i} />
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="entry__actions">
                      <button type="button" className="icon-btn" onClick={() => setEditingId(log.id)}>
                        编辑
                      </button>
                      <button type="button" className="icon-btn icon-btn--danger" onClick={() => remove(log)}>
                        删除
                      </button>
                    </div>
                  </li>
                ),
              )}
            </ol>
          </section>
        );
      })}
      {hasMore && (
        <button type="button" className="btn btn--ghost timeline__more" onClick={() => load(logs.length).catch(toastError)}>
          加载更早的记录
        </button>
      )}
    </div>
  );
}
