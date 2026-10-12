export type TrackStatus = 'active' | 'todo' | 'paused' | 'done';
export type LogType = 'progress' | 'done' | 'visit' | 'meeting' | 'output' | 'idea';

export const TRACK_STATUSES: TrackStatus[] = ['active', 'todo', 'paused', 'done'];
export const LOG_TYPES: LogType[] = ['progress', 'done', 'visit', 'meeting', 'output', 'idea'];

export const STATUS_LABEL: Record<TrackStatus, string> = {
  active: '进行中',
  todo: '待开始',
  paused: '搁置',
  done: '已完成',
};

export const LOG_TYPE_LABEL: Record<LogType, string> = {
  progress: '进展',
  done: '完成',
  visit: '拜访',
  meeting: '会议',
  output: '产出',
  idea: '想法',
};

export interface Link {
  name: string;
  url: string;
}

export interface Section {
  id: number;
  name: string;
  description: string;
  sort: number;
}

export interface Track {
  id: number;
  section_id: number;
  parent_id: number | null;
  title: string;
  status: TrackStatus;
  next_step: string;
  people: string[];
  links: Link[];
  pinned: boolean;
  sort: number;
  created_at: string;
  updated_at: string;
  /** 事项编辑或最后一条关联记录的时间 */
  last_activity: string;
  log_count: number;
}

export interface Todo {
  id: number;
  content: string;
  done: boolean;
  done_at: string | null;
  sort: number;
  created_at: string;
}

export interface Log {
  id: number;
  time: string;
  type: LogType;
  content: string;
  links: Link[];
  track_ids: number[];
  created_at: string;
  updated_at: string;
}

export interface Board {
  sections: Section[];
  tracks: Track[];
  todos: Todo[];
}

export interface LogPage {
  logs: Log[];
  hasMore: boolean;
}
