import crypto from 'node:crypto';
import { CompetitionError } from '../../shared/competition/import';
import { defaultCount, type Blueprint, type Question, type Scope } from '../../shared/competition/types';

export function blueprint(scope: Scope): Blueprint {
  return { ...scope, total: defaultCount(scope.subject, scope.grade), durationMinutes: 30, domains: {}, difficulties: {} };
}
export function fingerprint(q: Question): string {
  const normalize = (v: string) => v.normalize('NFKC').toLocaleLowerCase('vi').replace(/\s+/g, ' ').trim();
  return crypto.createHash('sha256').update(JSON.stringify([q.subject, q.grade, q.level, normalize(q.prompt), normalize(q.passage),
    q.options.map(o => [normalize(o.text), o.media.map(m => m.url)]).sort(), q.media.map(m => m.url), q.pairs?.left.map(o => o.text), q.pairs?.right.map(o => o.text)])).digest('hex');
}
export function shuffle<T>(items: readonly T[]): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [result[i], result[j]] = [result[j], result[i]]; }
  return result;
}
export function selectQuestions(input: Question[], b: Blueprint) {
  const seen = new Set<string>();
  const pool = shuffle(input.filter(q => !q.archived && q.subject === b.subject && q.grade === b.grade && q.level === b.level))
    .filter(q => { const key = fingerprint(q); if (seen.has(key)) return false; seen.add(key); return true; });
  if (pool.length < b.total) throw new CompetitionError(409, 'BANK_INSUFFICIENT', `Kho có ${pool.length} câu hợp lệ không trùng; cần ${b.total}, còn thiếu ${b.total - pool.length} câu.`);
  return { questions: pool.slice(0, b.total), relaxed: false, warnings: [] as string[] };
}
