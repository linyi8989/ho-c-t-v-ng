import assert from 'node:assert/strict';
import test from 'node:test';
import { parseGrammarImage, safeGrammarImage } from '../../lib/grammarImages';
import { grammarImageInUse, resolveGrammarQuestionImages } from './images';
import { createGrammarLibraryService } from './service';
import { normalizeMixedExercise } from './mixedExercises';
import { cloneGrammarBlock, convertLegacyGrammarToBlocks, grammarMixedPreview } from '../../lib/grammarBlocks';
import { projectGrammarAttempt } from '../learning-history/learningAttemptProjector';
import { normalizeStoredDetail } from '../learning-history/learningDetailNormalizer';

const url = `/listening-media/${'a'.repeat(64)}.png`;
const image = { assetId: 'grammar-picture', url, alt: 'A classroom' };
const teacher = { id: 'teacher', role: 'teacher', name: 'Teacher', email: 'teacher@example.test' };
const question = () => ({ id: 'q1', questionType: 'multiple_choice' as const, questionText: 'She ___ a teacher.', image: { ...image }, options: [{ id: 'a', text: 'is', originalPosition: 1 }, { id: 'b', text: 'are', originalPosition: 2 }], correctOptionId: 'a', explanation: 'She đi với is.', score: 1, position: 1 });
function database() {
  const collections: Record<string, Map<string, any>> = { listening_assets: new Map([[image.assetId, { id: image.assetId, ownerId: teacher.id, kind: 'image', status: 'active', url }]]), grammar_sets: new Map(), grammar_attempts: new Map() };
  return { collections, collection: (name: string) => ({
    get: async () => ({ forEach: (callback: (doc: any) => void) => [...collections[name].values()].forEach(value => callback({ data: () => value })) }),
    doc: (id: string) => ({ get: async () => ({ exists: collections[name].has(id), data: () => collections[name].get(id) }) }),
  }) };
}

test('managed grammar image input rejects malformed data and strips nested private fields', () => {
  assert.equal(parseGrammarImage(undefined), undefined);
  assert.deepEqual(parseGrammarImage({ ...image, correctAnswer: 'secret', ownerId: 'private' }), image);
  for (const value of [null, [], 'https://example.test/x.png', {}, { ...image, assetId: '../image' }, { ...image, url: 'javascript:alert(1)' }, { ...image, url: 'https://example.test/x.png' }, { ...image, alt: 'a'.repeat(301) }, { ...image, alt: '\u0000' }]) {
    assert.throws(() => parseGrammarImage(value), { status: 400 });
    assert.equal(safeGrammarImage(value), undefined);
  }
});

test('resolver uses server media metadata, deduplicates asset reads and rejects inaccessible assets', async () => {
  const db = database(), set = { questions: [question(), { ...question(), id: 'q2' }] };
  assert.deepEqual((await resolveGrammarQuestionImages(db, { questions: [{ id: 'reference-only', image: { assetId: image.assetId } }] }, teacher)).questions[0].image, { assetId: image.assetId, url });
  set.questions[0].image.url = `/listening-media/${'b'.repeat(64)}.png`;
  const resolved = await resolveGrammarQuestionImages(db, set, teacher);
  assert.equal(resolved.questions[0].image.url, url);
  assert.notEqual(resolved.questions[0].image, set.questions[0].image);
  await assert.rejects(() => resolveGrammarQuestionImages(db, set, { ...teacher, id: 'other' }), { status: 403 });
  for (const patch of [{ status: 'archived' }, { kind: 'audio' }, { url: 'https://external.test/x.png' }]) {
    db.collections.listening_assets.set(image.assetId, { ownerId: teacher.id, status: 'active', kind: 'image', url, ...patch });
    await assert.rejects(() => resolveGrammarQuestionImages(db, set, teacher), { status: 400 });
  }
  db.collections.listening_assets.clear();
  await assert.rejects(() => resolveGrammarQuestionImages(db, set, teacher), { status: 400 });
});

test('library save/reopen/clone retain images, failed authorization never writes, and removal only detaches', async () => {
  const db = database(), sets = db.collections.grammar_sets;
  let sequence = 0;
  const service = createGrammarLibraryService({
    repository: { getSet: async id => sets.get(id), saveSet: async value => { sets.set(value.id, value); }, listActiveSets: async () => [...sets.values()] } as any,
    canViewSet: (actor, set) => set.visibility === 'public' || set.createdBy === actor.id,
    canManageSet: (actor, set) => set.createdBy === actor.id,
    getVisibility: set => set.visibility,
    sanitizeForStudent: set => set,
    normalizeForSave: (value, existing, actor) => ({ ...existing, ...value, createdBy: actor.id }),
    resolveImages: (value, actor, source) => resolveGrammarQuestionImages(db, value, actor, source),
    makeId: prefix => `${prefix}-${++sequence}`, enrichStudentNames: async value => value, logAudit: async () => {},
  });
  const saved = await service.createSet(teacher, { title: 'Question images', visibility: 'public', questions: [question()] });
  assert.deepEqual((await service.getSet(teacher, saved.id)).questions[0].image, image);
  const clone = await service.cloneSet({ ...teacher, id: 'reader' }, saved.id);
  assert.deepEqual(clone.questions[0].image, image, 'an authorized public-set clone can retain its source illustration');
  await service.updateSet({ ...teacher, id: 'reader' }, clone.id, { ...clone, title: 'Edited clone' });
  const count = sets.size;
  await assert.rejects(() => service.createSet({ ...teacher, id: 'stranger' }, { questions: [question()] }), { status: 403 });
  assert.equal(sets.size, count);
  const detached = await service.updateSet(teacher, saved.id, { ...saved, questions: [{ ...question(), image: undefined }] });
  assert.equal(detached.questions[0].image, undefined);
  assert.equal(db.collections.listening_assets.get(image.assetId).status, 'active');
});

test('mixed normalization, conversion, preview and copies preserve the image by question ID', () => {
  const converted = convertLegacyGrammarToBlocks({ questions: [question()] });
  const normalized = normalizeMixedExercise({ ...converted, displayMode: 'mixed', contentVersion: 2 }, prefix => prefix)!;
  assert.deepEqual(normalized.questions[0].image, image);
  assert.deepEqual(grammarMixedPreview(normalized.blocks, normalized.questions).questions[0].imageSnapshot, image);
  const copied = cloneGrammarBlock(normalized.blocks[0], normalized.questions);
  assert.notEqual(copied.questions[0].id, normalized.questions[0].id);
  assert.deepEqual(copied.questions[0].image, image);
});

test('drafts, archived sets and old attempt snapshots protect media after the current question changes', async () => {
  const db = database();
  assert.equal(await grammarImageInUse(db, image.assetId), false);
  db.collections.grammar_sets.set('set', { lifecycleStatus: 'archived', questions: [question()] });
  assert.equal(await grammarImageInUse(db, image.assetId), true);
  db.collections.grammar_sets.clear();
  db.collections.grammar_attempts.set('old', { questions: [{ questionId: 'q1', imageSnapshot: image }] });
  assert.equal(await grammarImageInUse(db, image.assetId), true);
});

test('History freezes image metadata without private fields and retains review-policy redaction', () => {
  const snapshot = { id: 'aq1', questionId: 'q1', questionSnapshot: 'Question', imageSnapshot: { ...image, answerKey: 'private' }, questionType: 'multiple_choice', optionsSnapshot: question().options, correctOptionId: 'a', explanationSnapshot: 'Explanation', scoreSnapshot: 1, displayPosition: 1 };
  const attempt = { id: 'attempt-images', grammarSetId: 'set-images', status: 'completed', userId: 'student', studentName: 'Learner', questions: [snapshot], answers: [{ attemptQuestionId: 'aq1', selectedOptionId: 'a', isCorrect: true }], score: 1, maxScore: 1, startedAt: '2026-11-21T01:00:00Z', completedAt: '2026-11-21T01:01:00Z', reviewPolicySnapshot: { showReviewAfterSubmit: false } };
  const projection = projectGrammarAttempt(attempt, { id: 'set-images', title: 'Image set' });
  assert.ok(projection.detail);
  assert.deepEqual((projection.detail.questionSnapshots[0] as any).imageSnapshot, image);
  snapshot.imageSnapshot.url = `/listening-media/${'b'.repeat(64)}.png`;
  assert.equal((projection.detail.questionSnapshots[0] as any).imageSnapshot.url, url);
  const detail = normalizeStoredDetail({ id: 'student', ownerKey: 'user:student', role: 'student', kind: 'user' } as any, { status: 'completed', sourceType: 'grammar' } as any, projection.detail as any);
  assert.deepEqual((detail.questionSnapshots[0] as any).imageSnapshot, image);
  assert.equal((detail.questionSnapshots[0] as any).explanation, undefined);
  assert.equal(JSON.stringify(detail).includes('"answerKey"'), false);
});
