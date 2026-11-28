import { normalizeGrammarTextAnswer } from './grammarAnswers';

export type GrammarRewriteInput = 'text' | 'rearrange';
export interface GrammarSentenceToken { id: string; text: string }
interface RewriteSource { questionText?: unknown; rewriteInput?: unknown; correctAnswer?: unknown; acceptedAnswers?: unknown }
interface RewriteContext { title?: unknown; description?: unknown; topic?: unknown; instruction?: unknown }

export function parseGrammarRewriteInput(value: unknown): GrammarRewriteInput | undefined {
  if (value === undefined) return undefined;
  if (value === 'text' || value === 'rearrange') return value;
  throw Object.assign(new Error('Cách làm tự luận phải là gõ câu trả lời hoặc sắp xếp câu.'), { status: 400 });
}

/** Chunks come only from the public prompt, never from the answer key. */
export function grammarSentenceTokens(source: unknown): GrammarSentenceToken[] | null {
  if (typeof source !== 'string' || source.length > 4000 || !source.includes('/') || /:\/\/|www\.|\\|\[\[|_{2,}/i.test(source)) return null;
  const chunks = source.split('/').map(text => text.trim().replace(/\s+/g, ' '));
  if (chunks.length < 2 || chunks.length > 80 || !/\p{L}/u.test(source) || chunks.some(text => !text || !/[\p{L}\p{N}.,;:!?]/u.test(text))) return null;
  return chunks.map((text, index) => ({ id: `piece-${index + 1}`, text }));
}

export function grammarSentenceText(tokens: GrammarSentenceToken[], order: string[]): string {
  const labels = new Map(tokens.map(token => [token.id, token.text]));
  return order.map(id => labels.get(id) || '').join(' ').replace(/\s+([.,;:!?])/g, '$1').trim();
}

/** Restore the student's saved text, including repeated/overlapping chunks. Bounded search. */
export function grammarSentenceOrder(tokens: GrammarSentenceToken[], value: string): string[] | null {
  if (value.length > 4000) return null;
  const target = normalizeGrammarTextAnswer(value);
  if (!target) return [];
  const groups = new Map<string, string[]>();
  for (const token of tokens) {
    const label = normalizeGrammarTextAnswer(token.text);
    if (!label) return null;
    groups.set(label, [...(groups.get(label) || []), token.id]);
  }
  const choices = [...groups], used = choices.map(() => 0), failed = new Set<string>();
  let budget = 2048;
  const visit = (position: number): string[] | null => {
    if (position === target.length) return [];
    if (--budget < 0) return null;
    const key = `${position}:${used.join(',')}`;
    if (failed.has(key)) return null;
    for (let i = 0; i < choices.length; i++) {
      const [label, ids] = choices[i];
      if (used[i] === ids.length) continue;
      const space = position === 0 || /[.,;:!?]/.test(target[position - 1]) || /^[.,;:!?]/.test(label) ? '' : ' ';
      const next = space + label;
      if (!target.startsWith(next, position)) continue;
      const id = ids[used[i]++], suffix = visit(position + next.length);
      used[i]--;
      if (suffix) return [id, ...suffix];
    }
    failed.add(key); return null;
  };
  return visit(0);
}

export function grammarRewriteInput(source: RewriteSource, _context: RewriteContext = {}): GrammarRewriteInput {
  if (source.rewriteInput === 'text') return 'text';
  const tokens = grammarSentenceTokens(source.questionText);
  if (!tokens) return 'text';
  // A teacher may name the lesson anything. Full answer compatibility distinguishes
  // rearrangement from alternatives such as "is / are" or verb transformations.
  return answerFits(source, tokens) ? 'rearrange' : 'text';
}

function answerFits(source: RewriteSource, tokens: GrammarSentenceToken[]): boolean {
  return [source.correctAnswer, ...(Array.isArray(source.acceptedAnswers) ? source.acceptedAnswers : [])]
    .some(answer => typeof answer === 'string' && grammarSentenceOrder(tokens, answer)?.length === tokens.length);
}

export function validateGrammarRearrange(source: RewriteSource): string | null {
  if (source.rewriteInput !== 'rearrange') return null;
  const tokens = grammarSentenceTokens(source.questionText);
  if (!tokens) return 'Sắp xếp câu cần 2–80 từ/cụm từ ngăn bằng dấu /; giữ hướng dẫn ở mô tả bài.';
  if (!answerFits(source, tokens)) return 'Các thẻ chưa ghép được thành đáp án đúng hoặc đáp án chấp nhận. Kiểm tra lại từ, dấu câu; bài cần biến đổi từ hãy chọn gõ câu trả lời.';
  return null;
}

/** Freeze the input style for new attempts; old snapshots without this field stay typed. */
export function grammarRewriteSnapshot(source: RewriteSource, context: RewriteContext = {}) {
  return { rewriteInput: grammarRewriteInput(source, context) };
}

export function moveGrammarSentenceToken(order: string[], id: string, index: number): string[] {
  const next = order.filter(value => value !== id);
  next.splice(Math.max(0, Math.min(index, next.length)), 0, id);
  return next;
}
