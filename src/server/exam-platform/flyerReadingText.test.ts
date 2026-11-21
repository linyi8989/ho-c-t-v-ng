import assert from 'node:assert/strict';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import test from 'node:test';
import express from 'express';
import { createDefaultExamContent, getExamPaperDefinition } from '../../features/exam-platform/definitions';
import { getLearningHistoryDetail } from '../learning-history/learningHistoryService';
import { createExamRouter } from './examRouter';

const story = 'THE BEACH\n\nHarry and Robert played on the beach. They made a sandcastle.\n\nThey walked to a cave near the rocks.\n\n';
const imageId = 'flyer-story-owned-image';
function complete() {
  const content = createDefaultExamContent(getExamPaperDefinition('flyer', 'reading-writing')!);
  content.title = 'Flyers story API fixture';
  content.timeLimitMinutes = 0;
  content.showReviewAfterSubmit = true;
  content.parts.forEach(part => {
    if (part.part < 7) part.imageAssetId = imageId;
    part.readingScenes?.forEach(scene => { scene.imageAssetId = imageId; });
    part.questions.forEach(question => {
      question.prompt = `Complete sentence ${question.number}: ____`;
      if (question.options.length) question.correctOptionIds = [question.options[0].id];
      else question.acceptedAnswers = part.part === 3 ? ['A'] : ['answer'];
    });
  });
  content.parts[4].passage = story;
  return content;
}
function noKeys(value: unknown) {
  const json = JSON.stringify(value);
  for (const field of ['correctOptionIds', 'acceptedAnswers', 'explanation']) assert.ok(!json.includes(`"${field}":`));
}

test('Flyers story survives save/autosave/publish and stays attached to its immutable attempted version', async t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'flyer-reading-text-api-'));
  const databasePath = path.join(directory, 'app.sqlite');
  if (process.env.FLYER_READING_TEXT_TEST_DB_SOURCE) fs.copyFileSync(process.env.FLYER_READING_TEXT_TEST_DB_SOURCE, databasePath);
  Object.assign(process.env, { NODE_ENV: 'test', STORAGE_MODE: 'sqlite', SQLITE_DRIVER: process.env.FLYER_READING_TEXT_TEST_SQLITE_DRIVER || 'sqljs', SQLITE_DB_PATH: databasePath, SQLITE_ALLOW_CREATE: 'true', SQLITE_ALLOW_JSON_IMPORT: 'false' });
  const storage = await import('../../lib/sqliteStorage');
  await storage.initializeSQLiteStorage();
  const db = new storage.SQLiteFirestore();
  const teacher = { id: 'flyer-story-teacher', name: 'Teacher', email: 'flyer-story@example.test', role: 'teacher' as const, status: 'active' as const, createdAt: '2026-11-21T00:00:00Z' };
  await db.collection('listening_assets').doc(imageId).set({ id: imageId, ownerId: teacher.id, kind: 'image', status: 'active', name: 'Illustration', mimeType: 'image/png', size: 128, storageKey: imageId, url: '/fixture/flyer-story.png', createdAt: teacher.createdAt });
  const auth: express.RequestHandler = (req, _res, next) => { req.user = { ...teacher, ...(req.headers['x-test-owner'] === 'other' ? { id: 'other-teacher' } : {}) }; next(); };
  const app = express();
  app.use(express.json({ limit: '2mb' }));
  app.use('/exam', createExamRouter({ db, authenticateUser: auth, authenticateOptionalUser: (_req, _res, next) => next(), requireStaff: (_req, _res, next) => next(), ticketSecret: 'flyer-story-api-test-secret', resolveGuestProfile: async (guestId, name) => ({ id: String(guestId), displayName: String(name), status: 'active' }) }));
  const server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => { server.close(); await once(server, 'close'); await storage.closeSQLiteStorage(); fs.rmSync(directory, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/exam`;
  const request = async (route: string, method = 'GET', body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(base + route, { method, signal: AbortSignal.timeout(10_000), headers: { 'Content-Type': 'application/json', ...headers }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
    return { status: response.status, data: await response.json() };
  };
  const admin = '/admin/modules/flyer/papers/reading-writing/sets';

  await t.test('dual-source save, revision conflict, republish, old-version grading, review and History', async () => {
    const content = complete(), created = await request(admin, 'POST', { content });
    assert.equal(created.status, 201, JSON.stringify(created.data));
    assert.deepEqual(created.data.validationErrors, []);
    assert.equal(created.data.draftContent.parts[4].passage, story);
    const route = `${admin}/${created.data.id}`;
    const saved = await request(route, 'PUT', { content, visibility: 'public', baseRevision: created.data.draftRevision });
    assert.equal(saved.status, 200);
    const autosaved = await request(`${route}/draft/autosave`, 'POST', { content, baseRevision: saved.data.draftRevision });
    assert.equal(autosaved.status, 200);
    assert.equal((await request(route)).data.draftContent.parts[4].passage, story);
    assert.equal((await request(`${route}/draft/autosave`, 'POST', { content, baseRevision: saved.data.draftRevision })).status, 409);
    const published = await request(`${route}/publish`, 'POST');
    assert.equal(published.status, 200, JSON.stringify(published.data));
    const student = `/modules/flyer/papers/reading-writing/sets/${created.data.id}`;
    const playable = await request(student);
    assert.equal(playable.data.content.parts[4].passage, story);
    assert.equal(playable.data.content.parts[4].imageUrl, '/fixture/flyer-story.png');
    noKeys(playable.data);
    const guest = { guestId: 'flyer-story-guest', studentName: 'Story Learner' }, runSecret = 'flyer-story-run-secret-1234567890';
    const prepared = await request(`${student}/attempts/prepare`, 'POST', { ...guest, clientRunId: 'flyer-story-first-version', runSecret });
    assert.equal(prepared.status, 200);
    noKeys(prepared.data);
    const changed = structuredClone(content);
    changed.parts[4].passage = 'A NEW STORY\n\nOnly new attempts should see this.';
    changed.parts[4].questions[0].acceptedAnswers = ['different'];
    assert.equal((await request(route, 'PUT', { content: changed, visibility: 'public', baseRevision: autosaved.data.draftRevision })).status, 200);
    assert.equal((await request(`${route}/publish`, 'POST')).status, 200);
    assert.equal((await request(student)).data.content.parts[4].passage, changed.parts[4].passage);
    assert.equal((await db.collection('exam_set_versions').doc(published.data.version.id).get()).data().content.parts[4].passage, story);
    const answers = Object.fromEntries(content.parts.flatMap(part => part.questions.map(question => [question.id, question.correctOptionIds[0] || question.acceptedAnswers[0]])));
    const submitted = await request(`${student}/attempts/submit`, 'POST', { ...guest, ticket: prepared.data.ticket, runSecret, answers });
    assert.equal(submitted.status, 201, JSON.stringify(submitted.data));
    assert.equal(submitted.data.score, 100);
    noKeys(submitted.data);
    const reviewPath = `${student}/attempts/${submitted.data.id}/review?${new URLSearchParams(guest)}`;
    assert.equal((await request(reviewPath, 'GET', undefined, { 'X-Exam-Run-Secret': runSecret })).status, 200);
    assert.equal((await request(reviewPath)).status, 404);
    assert.equal((await request(route, 'GET', undefined, { 'X-Test-Owner': 'other' })).status, 404);
    const actor = { id: guest.guestId, ownerKey: `guest:${guest.guestId}`, kind: 'guest' as const, role: 'student' as const };
    const history = await getLearningHistoryDetail(actor, submitted.data.id);
    assert.equal(history.detail?.answerDetails.length, content.parts.reduce((count, part) => count + part.questions.length, 0));
  });

  await t.test('legacy image-only and new text-only publication keep their sources', async () => {
    for (const imageOnly of [true, false]) {
      const content = complete();
      if (imageOnly) delete content.parts[4].passage;
      else delete content.parts[4].imageAssetId;
      const created = await request(admin, 'POST', { content });
      assert.equal(created.status, 201);
      assert.deepEqual(created.data.validationErrors, []);
      assert.equal((await request(`${admin}/${created.data.id}/publish`, 'POST')).status, 200);
      assert.equal(created.data.draftContent.parts[4].passage, imageOnly ? undefined : story);
    }
  });

  await t.test('malformed text stays available for correction, blocks publish, and cannot bypass attached-image ownership', async () => {
    for (const passage of [null, 'bad\u0000story', 'x'.repeat(20_001)]) {
      const content = complete();
      Object.assign(content.parts[4], { passage });
      const created = await request(admin, 'POST', { content });
      assert.equal(created.status, 201);
      assert.equal(created.data.draftContent.parts[4].passage, passage);
      assert.ok(created.data.validationErrors.some((error: string) => /Part 5: passage/.test(error)));
      assert.equal((await request(`${admin}/${created.data.id}/publish`, 'POST')).status, 400);
    }
    assert.equal((await request(admin, 'POST', { content: complete() }, { 'X-Test-Owner': 'other' })).status, 403);
  });
});
