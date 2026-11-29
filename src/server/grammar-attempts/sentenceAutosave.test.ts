import assert from 'node:assert/strict';
import test from 'node:test';
import { createGrammarAttemptService } from './service';
import { isGrammarTextAnswerCorrect, normalizeGrammarTextAnswer } from '../../lib/grammarAnswers';

function fixture() {
  const set = { id: 'sentence-set', title: 'Any title', questionType: 'rewrite', maxAttempts: 10, showExplanationImmediately: true, showReviewAfterSubmit: true };
  const prepared = { id: 'sentence-run', grammarSetId: set.id, status: 'prepared', userId: 'learner', startedAt: '2026-11-28T01:00:00Z', answers: [], questions: [1, 2].map(n => ({ id: 'aq' + n, questionType: 'rewrite', rewriteInput: 'rearrange', questionId: 'q' + n, correctAnswerSnapshot: 'I am ready.', acceptedAnswersSnapshot: [], scoreSnapshot: 1 })) };
  let stored: any = null, writes = 0, allow = true;
  const callbacks = { beforeSave: async () => {}, feedbackModes: [] as boolean[] };
  const clean = (attempt: any) => ({ ...structuredClone(attempt), questions: attempt.questions.map(({ correctAnswerSnapshot: _key, acceptedAnswersSnapshot: _accepted, ...q }: any) => q), answers: attempt.answers.map(({ correctAnswer: _key, isCorrect: _correct, scoreAwarded: _score, ...a }: any) => a) });
  const service = createGrammarAttemptService({
    repository: { getSet: async () => set, getAttempt: async () => stored && structuredClone(stored), countCompletedAttempts: async () => 0,
      saveAttempt: async (attempt: any) => { await callbacks.beforeSave(); stored = structuredClone(attempt); writes++; }, saveCompletedAttempt: async (attempt: any) => { stored = structuredClone(attempt); writes++; } } as any,
    lazySessionEnabled: true, gradingVersion: 2,
    getClientRunCredentials: () => ({ clientRunId: 'sentence-client', runSecret: 'fixture-run-secret' }),
    getActor: async () => ({ id: 'learner', name: 'Learner', role: 'student', isGuest: false }), canOpenSet: () => allow, canAccessAttempt: () => allow, canManageSet: () => false,
    buildPreparedAttempt: () => structuredClone(prepared),
    buildAttemptAnswer: (attempt, policy, body) => { callbacks.feedbackModes.push(Boolean(policy.showExplanationImmediately)); const question = attempt.questions.find((q: any) => q.id === body.attemptQuestionId); const answer = { id: 'answer-' + question.id, attemptQuestionId: question.id, textAnswer: body.textAnswer, isCorrect: isGrammarTextAnswerCorrect(body.textAnswer, question.correctAnswerSnapshot), correctAnswer: question.correctAnswerSnapshot, scoreAwarded: 1 }; return { answer, feedback: policy.showExplanationImmediately ? { correctAnswer: question.correctAnswerSnapshot } : null }; },
    buildAnswerFeedback: (attempt, policy, answer) => policy.showExplanationImmediately ? { isCorrect: answer.isCorrect, correctAnswer: attempt.questions.find((q: any) => q.id === answer.attemptQuestionId).correctAnswerSnapshot, explanation: 'Explanation ' + answer.attemptQuestionId, scoreAwarded: answer.scoreAwarded } : null, sanitizeAttempt: clean, sanitizeAnswer: answer => answer,
    deterministicRunDocumentId: () => prepared.id, getSetVersion: () => 'v1', safeText: value => String(value || '').trim(), makeId: prefix => prefix + '-fixture', fisherYates: list => list,
    getQuestionType: (value, fallback = 'multiple_choice') => value || fallback, getLessonGradeClass: () => ({ classId: '', className: '' }), createSessionToken: () => '', hashSessionToken: value => value,
    normalizeTextAnswer: normalizeGrammarTextAnswer, isTextAnswerCorrect: isGrammarTextAnswerCorrect, grammarAttemptToLeaderboardEvent: () => ({}), clearLeaderboardCache: () => {}, now: () => new Date('2026-11-28T01:01:00Z'),
  });
  const request = (textAnswer: unknown, extra = {}) => ({ params: { id: set.id, attemptId: prepared.id }, body: { sentenceDraft: true, grammarSetVersion: 'v1', attemptQuestionId: 'aq1', textAnswer, ...extra } });
  return { service, request, prepared, set, callbacks, get stored() { return stored; }, get writes() { return writes; }, put(value: any) { stored = structuredClone(value); }, deny() { allow = false; } };
}

test('sentence feedback is revealed only by an explicit check, including an already autosaved answer', async () => {
  const f = fixture(); f.set.showReviewAfterSubmit = false;
  const saved = await f.service.activateAttempt(f.request('I am ready.'));
  assert.equal(saved.body.feedback, null);
  const writes = f.writes;
  const checked = await f.service.saveAnswer(f.request('I am ready.', { revealSentenceFeedback: true }));
  assert.equal(checked.body.feedback?.isCorrect, true);
  assert.equal(checked.body.feedback?.correctAnswer, 'I am ready.');
  assert.equal(checked.body.feedback?.explanation, 'Explanation aq1');
  assert.equal(f.writes, writes, 'Checking an unchanged answer must not write another answer.');
  assert('attempt' in checked.body);
  assert.doesNotMatch(JSON.stringify(checked.body.attempt), /correctAnswer|isCorrect|scoreAwarded/);
  const changed = await f.service.saveAnswer(f.request('ready I am.'));
  assert.equal(changed.body.feedback, null);
  const rechecked = await f.service.saveAnswer(f.request('ready I am.', { revealSentenceFeedback: true }));
  assert.equal(rechecked.body.feedback?.isCorrect, false);
  assert.equal(f.stored.answers[0].textAnswer, 'ready I am.');
});

test('explicit sentence feedback supports lazy activation and rejects disabled policy or empty frames before writing', async () => {
  const f = fixture();
  await assert.rejects(f.service.activateAttempt(f.request('', { revealSentenceFeedback: true })), (error: any) => error.status === 400);
  assert.equal(f.writes, 0);
  f.set.showExplanationImmediately = false;
  await assert.rejects(f.service.activateAttempt(f.request('I am ready.', { revealSentenceFeedback: true })), (error: any) => error.status === 403);
  assert.equal(f.writes, 0);
  f.set.showExplanationImmediately = true;
  const checked = await f.service.activateAttempt(f.request('I am ready.', { revealSentenceFeedback: true }));
  assert('status' in checked); assert.equal(checked.status, 201); assert.equal(checked.body.feedback?.isCorrect, true);
  f.set.showExplanationImmediately = false;
  await assert.rejects(f.service.saveAnswer(f.request('I am ready.', { revealSentenceFeedback: true })), (error: any) => error.status === 403);
  const ordinary = await f.service.saveAnswer(f.request('latest draft'));
  assert.equal(ordinary.body.feedback, null); assert.equal(f.stored.answers[0].textAnswer, 'latest draft');
});

test('first tile activates lazily; activation retries apply the final text and never reveal immediate answer feedback', async () => {
  const f = fixture(); const first = await f.service.activateAttempt(f.request('I'));
  assert('status' in first); assert.equal(first.status, 201); assert.equal(f.stored.answers[0].textAnswer, 'I'); assert.equal(first.body.feedback, null);
  const latest = await f.service.activateAttempt(f.request('I am ready.'));
  assert.equal(f.stored.answers.length, 1); assert.equal(f.stored.answers[0].textAnswer, 'I am ready.'); assert.equal(latest.body.feedback, null);
  assert.deepEqual(f.callbacks.feedbackModes, [false, false]);
  assert.doesNotMatch(JSON.stringify(latest.body), /correctAnswer|isCorrect|scoreAwarded/);
});

test('clearing the final tile removes the old answer and submit counts the empty frame as unanswered', async () => {
  const f = fixture(); await f.service.activateAttempt(f.request('I am ready.'));
  const clear = await f.service.saveAnswer(f.request(''));
  assert('attempt' in clear.body); assert.equal(clear.body.attempt.answers.length, 0); assert.equal(f.stored.answers.length, 0);
  const before = f.writes; await f.service.saveAnswer(f.request('')); assert.equal(f.writes, before, 'Repeated clear is idempotent.');
  const result = await f.service.submitAttempt(f.request(''));
  assert.equal(result.body.unansweredCount, 2); assert.equal(result.body.score, 0);
  await assert.rejects(f.service.saveAnswer(f.request('I')), /đã nộp/);
});

test('a blank prepared frame never creates an attempt; forged modes, malformed text and unauthorized writes are rejected', async () => {
  const f = fixture(); const blank = await f.service.activateAttempt(f.request(''));
  assert.equal(blank.body.attempt.status, 'prepared'); assert.equal(f.writes, 0);
  await assert.rejects(f.service.activateAttempt(f.request('x'.repeat(4001))), /4.000/);
  await assert.rejects(f.service.activateAttempt(f.request(null)), /văn bản/);
  await assert.rejects(f.service.activateAttempt(f.request('I', { attemptQuestionId: 'other' })), /không dùng/);
  f.prepared.questions[0].rewriteInput = 'text'; await assert.rejects(f.service.activateAttempt(f.request('I')), /không dùng/);
  f.prepared.questions[0].rewriteInput = 'rearrange'; f.deny(); await assert.rejects(f.service.activateAttempt(f.request('I')), (error: any) => error.status === 403); assert.equal(f.writes, 0);
});

test('a lost activation response can be retried as clear without restoring the first answer', async () => {
  const f = fixture(); await f.service.activateAttempt(f.request('first version'));
  const retry = await f.service.activateAttempt(f.request(''));
  assert.equal(retry.body.attempt.status, 'in_progress'); assert.equal(f.stored.answers.length, 0);
  await f.service.activateAttempt(f.request('final version')); assert.equal(f.stored.answers[0].textAnswer, 'final version');
});

test('the real attempt lock serializes sentence edits across questions and submit uses their last values', async () => {
  const f = fixture(); await f.service.activateAttempt(f.request('old'));
  let release!: () => void, started = false;
  f.callbacks.beforeSave = async () => { if (!started) { started = true; await new Promise<void>(resolve => { release = resolve; }); } };
  const first = f.service.saveAnswer(f.request('I am ready.')); while (!started) await new Promise(resolve => setTimeout(resolve, 0));
  const second = f.service.saveAnswer(f.request('I am ready.', { attemptQuestionId: 'aq2' })); release(); await Promise.all([first, second]);
  assert.equal(f.stored.answers.length, 2); const result = await f.service.submitAttempt(f.request(''));
  assert.equal(result.body.correctCount, 2); assert.equal(result.body.score, 2); assert.equal(result.body.unansweredCount, 0);
});
