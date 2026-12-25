import crypto from 'node:crypto';
import { CompetitionError, normalizeQuestion, parseScope, record, text } from '../../shared/competition/import';
import type { Paper, PaperSaveResult, Question } from '../../shared/competition/types';
import type { SQLiteSynchronousGateway } from '../../lib/storage/storageTypes';
import { bankPool, decode, insertBankQuestion, registerMedia, requireOwned, transaction, validateMediaOwnership, type Staff } from './repository';
import { blueprint, fingerprint, selectQuestions } from './selection';

function ioeScope(value: unknown) {
  const scope = parseScope(value);
  if (scope.subject !== 'english') throw new CompetitionError(400, 'IOE_ONLY', 'Chỉ hỗ trợ bộ đề IOE Tiếng Anh.');
  return scope;
}

function ownedPaper(db: SQLiteSynchronousGateway, actor: Staff, id: string) {
  const row = db.one<{ data_json: string }>("SELECT data_json FROM competition_papers WHERE id=? AND subject='english' AND status<>'archived'", [id]);
  const paper = requireOwned(row ? decode<Paper>(row) : undefined, actor);
  if (paper.source) throw new CompetitionError(400, 'INVALID_PAPER', 'Chỉ có thể sửa bộ đề cố định.');
  return paper;
}

function versionQuestions(db: SQLiteSynchronousGateway, paper: Paper) {
  const row = db.one<{ data_json: string }>('SELECT data_json FROM competition_paper_versions WHERE paper_id=? AND id=?', [paper.id, paper.versionId]);
  if (!row) throw new CompetitionError(404, 'VERSION_NOT_FOUND', 'Không tìm thấy phiên bản đề.');
  return decode<{ questions: Question[] }>(row).questions;
}

export function readIoePaper(actor: Staff, id: string) {
  return transaction(db => {
    const paper = ownedPaper(db, actor, id);
    return { paper, questions: versionQuestions(db, paper) };
  });
}

export function sampleIoeQuestions(actor: Staff, input: unknown) {
  const scope = ioeScope(input), count = record(input).count;
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 1 || count > 200)
    throw new CompetitionError(400, 'INVALID_COUNT', 'Chọn từ 1 đến 200 câu.');
  const omit = record(input).omit ?? [];
  if (!Array.isArray(omit) || omit.length > 200) throw new CompetitionError(400, 'INVALID_COUNT', 'Danh sách câu đã chọn không hợp lệ.');
  const excluded = new Set(omit.map(q => fingerprint(normalizeQuestion(q, scope))));
  return transaction(db => {
    const pool = bankPool(db, actor, scope).filter(q => !excluded.has(fingerprint(q)));
    return selectQuestions(pool, { ...blueprint(scope), total: count }).questions;
  });
}

function answerKey(q: Question) {
  const spec = q.answerSpec;
  const option = (id: string) => {
    const o = q.options.find(item => item.id === id);
    return [o?.text, o?.media.map(m => m.url)];
  };
  if (spec.kind === 'single-choice') return JSON.stringify(option(spec.correctOptionId));
  if (spec.kind === 'ordering') return JSON.stringify(spec.orderedTokenIds.map(option));
  if (spec.kind === 'text') return JSON.stringify([...spec.acceptedAnswers].sort());
  return JSON.stringify(spec);
}

// A paper and its optional bank imports commit together. No existing bank row is edited.
function contribute(db: SQLiteSynchronousGateway, actor: Staff, questions: Question[], now: string) {
  const conflicts: number[] = [];
  let added = 0;
  questions.forEach((q, index) => {
    const existing = db.all<{ data_json: string }>('SELECT data_json FROM competition_questions WHERE fingerprint=? AND archived=0', [fingerprint(q)]);
    if (existing.length) {
      if (existing.some(row => answerKey(decode<Question>(row)) !== answerKey(q))) conflicts.push(index + 1);
    } else {
      insertBankQuestion(db, actor, q, now);
      added++;
    }
  });
  return { added, skipped: questions.length - added, conflicts };
}

export async function saveIoePaper(actor: Staff, input: unknown): Promise<PaperSaveResult> {
  const body = record(input), scope = ioeScope(body);
  const title = text(body.title, 300, true, 'Tên bộ đề'), description = text(body.description, 2000);
  const { durationMinutes, status, visibility } = body;
  if (typeof durationMinutes !== 'number' || !Number.isInteger(durationMinutes) || durationMinutes < 1 || durationMinutes > 180)
    throw new CompetitionError(400, 'INVALID_DURATION', 'Thời gian từ 1 đến 180 phút.');
  if ((status !== 'draft' && status !== 'published') || (visibility !== 'public' && visibility !== 'assignment'))
    throw new CompetitionError(400, 'INVALID_STATE', 'Chọn trạng thái và phạm vi đăng đề.');
  if (!Array.isArray(body.questions) || body.questions.length < 1 || body.questions.length > 200)
    throw new CompetitionError(400, 'INVALID_COUNT', 'Bộ đề cần từ 1 đến 200 câu.');
  const requestId = text(body.requestId, 128, true);
  const importId = 'ioe-paper:' + crypto.createHash('sha256').update(JSON.stringify([actor.id, requestId])).digest('hex');
  const hash = crypto.createHash('sha256').update(JSON.stringify(body)).digest('hex');
  const seen = new Map<string, number>();
  const normalized = body.questions.map((row, i) => {
    let q: Question;
    try { q = normalizeQuestion(row, scope); }
    catch (e) { throw new CompetitionError(422, 'INVALID_QUESTION', 'Câu ' + (i + 1) + ' — ' + (e instanceof Error ? e.message : 'Không hợp lệ.')); }
    const key = fingerprint(q);
    if (seen.has(key)) throw new CompetitionError(422, 'DUPLICATE', 'Câu ' + (i + 1) + ' trùng câu ' + seen.get(key) + '. Vui lòng kiểm tra lại.');
    seen.set(key, i + 1);
    return q;
  });
  await validateMediaOwnership(actor, normalized);
  return transaction(db => {
    const prior = db.one<{ payload_hash: string; data_json: string }>('SELECT payload_hash,data_json FROM competition_imports WHERE id=?', [importId]);
    if (prior) {
      if (prior.payload_hash !== hash) throw new CompetitionError(409, 'REQUEST_CONFLICT', 'Mã lưu đã sử dụng.');
      return decode<PaperSaveResult>(prior);
    }
    const old = body.id ? ownedPaper(db, actor, text(body.id, 160, true)) : undefined;
    if (old && (old.versionId !== body.versionId || old.grade !== scope.grade || old.level !== scope.level))
      throw new CompetitionError(409, 'VERSION_CONFLICT', 'Bộ đề đã thay đổi. Hãy mở lại phiên bản mới nhất.');
    const ids = new Map(old ? versionQuestions(db, old).map(q => [fingerprint(q), q.id]) : []);
    const now = new Date().toISOString(), ownerId = old?.ownerId || actor.id;
    const questions = normalized.map(q => ({ ...q, id: ids.get(fingerprint(q)) || crypto.randomUUID(), ownerId, revision: 1 }));
    const paper: Paper = {
      ...scope, id: old?.id || crypto.randomUUID(), versionId: crypto.randomUUID(), ownerId,
      title, description, status, visibility, createdAt: old?.createdAt || now, durationMinutes, total: questions.length,
      shuffleQuestions: body.shuffleQuestions !== false, shuffleOptions: body.shuffleOptions !== false,
      allowRetry: body.allowRetry !== false, showExplanation: body.showExplanation !== false,
      contributeOnPublish: status === 'draft' && body.addToBank === true,
      blueprint: { ...blueprint(scope), total: questions.length, durationMinutes }, relaxed: false, warnings: [],
    };
    db.run(`INSERT INTO competition_papers(id,owner_id,subject,grade,level,status,visibility,created_at,updated_at,data_json)
      VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET status=excluded.status,visibility=excluded.visibility,
      updated_at=excluded.updated_at,data_json=excluded.data_json`,
      [paper.id, ownerId, scope.subject, scope.grade, scope.level, status, visibility, paper.createdAt, now, JSON.stringify(paper)]);
    db.run('INSERT INTO competition_paper_versions(id,paper_id,created_at,data_json) VALUES (?,?,?,?)',
      [paper.versionId, paper.id, now, JSON.stringify({ paper, questions })]);
    registerMedia(db, paper.versionId, 'paper-version', questions, now);
    const result = { paper, ...(body.addToBank === true && status === 'published'
      ? contribute(db, actor, questions, now) : { added: 0, skipped: 0, conflicts: [] }) };
    db.run('INSERT INTO competition_imports(id,owner_id,payload_hash,created_at,data_json) VALUES (?,?,?,?,?)',
      [importId, actor.id, hash, now, JSON.stringify(result)]);
    return result;
  });
}

