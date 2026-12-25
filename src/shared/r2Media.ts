export const mediaGroups = {
  audio: 'Audio từ vựng và mẫu Speaking',
  'vocab-images': 'Ảnh từ vựng',
  'listening-media': 'Ảnh và audio bài tập, đề thi',
} as const;
export type MediaGroup = keyof typeof mediaGroups;
export const mediaActions = {
  copy: 'Sao chép và xác minh',
  activate: 'Chuyển nguồn đọc sang R2',
  restore: 'Khôi phục về hosting',
  release: 'Gỡ bản trùng trên hosting',
} as const;
export type MediaAction = keyof typeof mediaActions;
export const mediaLimit = 9_500_000_000;
export interface MediaJob {
  id: string;
  action: MediaAction;
  groups: MediaGroup[];
  created: number;
  total: number;
  bytes: number;
  skipped: number;
  done: number;
  failed: number;
  errors: {key: string; message: string}[];
}
export interface MediaStatus {
  used: number | null;
  measured: number | null;
  destination: 'local' | 'r2';
  bucket: string | null;
  managed: {group: MediaGroup; active: number; staged: number; bytes: number}[];
  job: MediaJob | null;
}
export const releasePhrase = (job: MediaJob) => 'GỠ ' + job.total + ' BẢN TRÙNG';
