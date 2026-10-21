import type {
  Board,
  Link,
  Log,
  LogPage,
  LogType,
  ReportContent,
  ReportResponse,
  Section,
  Todo,
  Track,
} from '../../shared/types.ts';

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: body === undefined ? undefined : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (res.status === 401) {
    const json = await res.json().catch(() => ({}));
    if (json.needAuth) {
      const returnTo = encodeURIComponent(window.location.pathname + window.location.search);
      window.location.href = `/auth/login?returnTo=${returnTo}`;
      return new Promise(() => {});
    }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `请求失败（${res.status}）`);
  return data as T;
}

export interface LogInput {
  time?: string;
  type: LogType;
  content: string;
  links: Link[];
  track_ids: number[];
}

export interface LogQuery {
  q?: string;
  track?: number;
  section?: number;
  person?: string;
  type?: LogType;
  limit?: number;
  offset?: number;
}

function qs(params: object): string {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v !== undefined && v !== '' && v !== null) s.set(k, String(v));
  }
  const str = s.toString();
  return str ? `?${str}` : '';
}

export const api = {
  me: () => request<{ sub: string; username: string; name: string; email: string; canLogout: boolean }>('GET', '/api/me'),
  board: () => request<Board>('GET', '/api/board'),

  createSection: (data: Partial<Section>) => request<Section>('POST', '/api/sections', data),
  updateSection: (id: number, data: Partial<Section>) => request<Section>('PATCH', `/api/sections/${id}`, data),
  deleteSection: (id: number) => request('DELETE', `/api/sections/${id}`),
  reorderSections: (ids: number[]) => request('POST', '/api/sections/reorder', { ids }),

  createTrack: (data: Partial<Track>) => request<Track>('POST', '/api/tracks', data),
  updateTrack: (id: number, data: Partial<Track>) => request<Track>('PATCH', `/api/tracks/${id}`, data),
  deleteTrack: (id: number) => request('DELETE', `/api/tracks/${id}`),
  reorderTracks: (ids: number[]) => request('POST', '/api/tracks/reorder', { ids }),

  createTodo: (content: string) => request<Todo>('POST', '/api/todos', { content }),
  updateTodo: (id: number, data: Partial<Todo>) => request<Todo>('PATCH', `/api/todos/${id}`, data),
  deleteTodo: (id: number) => request('DELETE', `/api/todos/${id}`),
  reorderTodos: (ids: number[]) => request('POST', '/api/todos/reorder', { ids }),
  archiveDoneTodos: () => request('POST', '/api/todos/archive-done', {}),

  saveLinksNote: (content: string) => request<{ links_note: string }>('PUT', '/api/links-note', { content }),

  logs: (query: LogQuery) => request<LogPage>('GET', `/api/logs${qs(query)}`),
  createLog: (data: LogInput) => request<Log>('POST', '/api/logs', data),
  updateLog: (id: number, data: Partial<LogInput>) => request<Log>('PATCH', `/api/logs/${id}`, data),
  deleteLog: (id: number) => request('DELETE', `/api/logs/${id}`),

  report: (month: string) => request<ReportResponse>('GET', `/api/reports/${month}`),
  saveReport: (month: string, data: ReportContent) => request<ReportResponse>('PUT', `/api/reports/${month}`, data),
};
