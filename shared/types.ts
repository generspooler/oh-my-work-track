export type TrackStatus = 'active' | 'todo' | 'paused' | 'done';
export type LogType = 'progress' | 'done' | 'visit' | 'meeting' | 'output' | 'idea' | 'risk' | 'support';

export const TRACK_STATUSES: TrackStatus[] = ['active', 'todo', 'paused', 'done'];
export const LOG_TYPES: LogType[] = ['progress', 'done', 'visit', 'meeting', 'output', 'idea', 'risk', 'support'];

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
  risk: '风险',
  support: '求助',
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
  /** 常用链接卡片的原文（Markdown） */
  links_note: string;
}

export interface LogPage {
  logs: Log[];
  hasMore: boolean;
}

/** 月报三个板块 */
export type ReportPart = 'progress' | 'plan' | 'support';

export const REPORT_PARTS: ReportPart[] = ['progress', 'plan', 'support'];

export const REPORT_PART_TITLE: Record<ReportPart, string> = {
  progress: '上月重点工作进展与风险卡点',
  plan: '本月重点工作计划',
  support: '需要的协调与支持',
};

/** 每个板块的字数软上限 */
export const REPORT_SOFT_LIMIT = 700;

export type ReportContent = Record<ReportPart, string>;

export interface ReportResponse {
  /** YYYY-MM，月报所属月份（"本月"） */
  month: string;
  saved: (ReportContent & { updated_at: string }) | null;
  draft: ReportContent;
}
