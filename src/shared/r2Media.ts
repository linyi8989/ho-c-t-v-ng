export const mediaGroups = {
  audio: 'Audio từ vựng và mẫu Speaking',
  'vocab-images': 'Ảnh từ vựng',
  'listening-media': 'Ảnh và audio bài tập, đề thi',
} as const;
export type MediaGroup = keyof typeof mediaGroups;
export const mediaActions = {
  direct: 'Tải lên và dùng ngay',
  restore: 'Khôi phục về hosting',
  release: 'Gỡ bản trùng trên hosting',
} as const;
export type MediaAction = keyof typeof mediaActions;
export const mediaLimit = 9_500_000_000;
export const transferParallelism = 6;
export function nextStepDelay(job:MediaJob) {
  if(job.action!=='direct') return 750;
  return job.backoff===2 ? 2000 : job.backoff===1 ? 500 : 50;
}
// Count only this run. Paused time and files completed before resume do not contribute.
export function transferRate(start:MediaJob,current:MediaJob,elapsedMs:number) {
  const files=current.done-start.done, bytes=current.doneBytes-start.doneBytes;
  if(current.id!==start.id || files<=0 || !(bytes>0) || elapsedMs<=0) return null;
  const seconds=elapsedMs/1000;
  return {
    megabytes:bytes/1e6/seconds,
    files:files/seconds,
    remaining:Math.ceil(Math.max(0,current.bytes-current.doneBytes)*seconds/bytes),
  };
}
export interface MediaJob {
  id: string;
  // Old installations may still have a completed or interrupted two-step job.
  action: MediaAction | 'copy' | 'activate';
  groups: MediaGroup[];
  created: number;
  total: number;
  bytes: number;
  skipped: number;
  done: number;
  doneBytes: number;
  parallelism?: number;
  backoff?: number;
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
