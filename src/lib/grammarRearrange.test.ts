import assert from 'node:assert/strict';
import test from 'node:test';
import { grammarRewriteInput, grammarRewriteSnapshot, grammarSentenceOrder, grammarSentenceText, grammarSentenceTokens, moveGrammarSentenceToken, parseGrammarRewriteInput, validateGrammarRearrange } from './grammarRearrange';
import { isGrammarTextAnswerCorrect } from './grammarAnswers';

const prompt = 'fast food / Avoid eating / and sugar. / too much';
const answer = 'Avoid eating too much fast food and sugar.';
const source = { questionText: prompt, correctAnswer: answer };

test('legacy Rearrange lessons become phrase tiles without rewriting their prompts or grading answers', () => {
  const before = structuredClone(source), tokens = grammarSentenceTokens(prompt)!;
  assert.deepEqual(tokens.map(t => t.text), ['fast food', 'Avoid eating', 'and sugar.', 'too much']);
  assert.deepEqual(grammarRewriteSnapshot(source, { title: 'English 7 - Term I - Rearrange' }), { rewriteInput: 'rearrange' });
  const order = grammarSentenceOrder(tokens, answer)!;
  assert.deepEqual(order, ['piece-2', 'piece-4', 'piece-1', 'piece-3']);
  assert(isGrammarTextAnswerCorrect(grammarSentenceText(tokens, order), answer));
  assert.deepEqual(source, before);
});

test('slashes alone, ordinary rewriting, blanks, URLs and transformations stay typed', () => {
  for (const questionText of ['is / are', 'He is tall.', 'She ___ / be a teacher.', 'https://example.com/file', '3 / 4', '/ one / two', 'a // b']) {
    assert.equal(grammarRewriteSnapshot({ questionText, correctAnswer: 'is' }).rewriteInput, 'text');
  }
  assert.equal(grammarRewriteSnapshot({ questionText: 'we / be / happy', correctAnswer: 'We are happy' }, { title: 'Rearrange' }).rewriteInput, 'text');
  assert.equal(grammarRewriteSnapshot({ ...source, rewriteInput: 'text' }, { title: 'Rearrange' }).rewriteInput, 'text');
  assert.equal(grammarSentenceTokens(Array.from({ length: 81 }, () => 'word').join(' / ')), null);
});

test('new rewrite lessons with arbitrary names detect answerable slash chunks without a naming convention (tesssst regression)', () => {
  for (const context of [{}, { title: 'tesssst', topic: '', description: '' }, { title: 'Bài tự luận mới' }]) {
    assert.equal(grammarRewriteInput(source, context), 'rearrange');
    assert.deepEqual(grammarRewriteSnapshot(source, context), { rewriteInput: 'rearrange' });
    assert.deepEqual(grammarRewriteSnapshot({ ...source, rewriteInput: 'text' }, context), { rewriteInput: 'text' });
    assert.deepEqual(grammarRewriteSnapshot({ questionText: 'we / be / happy', correctAnswer: 'We are happy' }, context), { rewriteInput: 'text' });
    assert.deepEqual(grammarRewriteSnapshot({ questionText: 'is / are', correctAnswer: 'is' }, context), { rewriteInput: 'text' });
  }
});

test('teacher opt-in is validated and alternate answers keep the original normalization', () => {
  assert.equal(grammarRewriteInput({ ...source, rewriteInput: 'rearrange' }), 'rearrange');
  assert.equal(validateGrammarRearrange({ ...source, rewriteInput: 'rearrange' }), null);
  assert.match(validateGrammarRearrange({ questionText: 'one word', rewriteInput: 'rearrange' })!, /2–80/);
  assert.match(validateGrammarRearrange({ ...source, correctAnswer: 'Unrelated', rewriteInput: 'rearrange' })!, /đáp án/);
  assert.equal(validateGrammarRearrange({ ...source, correctAnswer: 'Unrelated', acceptedAnswers: [answer], rewriteInput: 'rearrange' }), null);
  assert.throws(() => parseGrammarRewriteInput('guess'));
  assert.throws(() => parseGrammarRewriteInput(null));
  assert.equal(parseGrammarRewriteInput(undefined), undefined);
  assert.equal(grammarRewriteSnapshot(source, { description: 'Sắp xếp các cụm từ thành câu.' }).rewriteInput, 'rearrange');
});

test('repeated and overlapping phrases restore deterministically, including partial/incorrect sentences', () => {
  const tokens = grammarSentenceTokens('a / a b / b c / c / a')!;
  for (const order of [['piece-2', 'piece-3', 'piece-1', 'piece-4', 'piece-5'], ['piece-1', 'piece-5'], []]) {
    const text = grammarSentenceText(tokens, order), restored = grammarSentenceOrder(tokens, text)!;
    assert(restored); assert.equal(grammarSentenceText(tokens, restored), text);
    assert.equal(restored.length, order.length); assert.equal(new Set(restored).size, restored.length);
  }
  assert.equal(grammarSentenceOrder(tokens, 'a a a a a a a a impossible'), null);
  const contractions = grammarSentenceTokens("don't / I / , / either / .")!;
  const order = grammarSentenceOrder(contractions, 'I DON’T,either.')!;
  assert.equal(order.length, 5);
  assert(isGrammarTextAnswerCorrect(grammarSentenceText(contractions, order), 'I don’t, either.'));
  assert.equal(grammarSentenceOrder(contractions, 'I do not, either.'), null);
});

test('moves preserve a single copy of every token and respect insertion position', () => {
  assert.deepEqual(moveGrammarSentenceToken(['a', 'b', 'c'], 'a', 2), ['b', 'c', 'a']);
  assert.deepEqual(moveGrammarSentenceToken(['a', 'b'], 'c', 1), ['a', 'c', 'b']);
  assert.deepEqual(moveGrammarSentenceToken(['a', 'b'], 'b', -1), ['b', 'a']);
});
