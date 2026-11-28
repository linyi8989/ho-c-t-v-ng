import assert from 'node:assert/strict';
import test from 'node:test';
import { createSentenceAutosave, type SentenceAutosaveState } from './grammarSentenceAutosave';
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('rapid edits coalesce to the last frame and returning to a known empty frame makes no write', async () => {
  const calls: string[] = [], saver = createSentenceAutosave(async (id, text) => { calls.push(id + ':' + text); }, () => {}, { q1: '' }, 100000);
  for (let n = 1; n <= 100; n++) saver.change('q1', 'text ' + n);
  await saver.flush(); assert.deepEqual(calls, ['q1:text 100']); assert.equal(saver.hasPending(), false);
  saver.change('q1', 'other'); saver.change('q1', 'text 100'); await saver.flush(); assert.equal(calls.length, 1); saver.dispose();
});

test('edits during a delayed save serialize across questions and flush waits for the final version', async () => {
  const calls: string[] = []; let release!: () => void, concurrent = 0, maxConcurrent = 0;
  const saver = createSentenceAutosave(async (id, text) => { calls.push(id + ':' + text); maxConcurrent = Math.max(maxConcurrent, ++concurrent); if (calls.length === 1) await new Promise<void>(resolve => { release = resolve; }); concurrent--; }, () => {}, {}, 100000);
  saver.change('q1', 'old'); const flushing = saver.flush(); await tick();
  saver.change('q1', 'middle'); saver.change('q2', 'second'); saver.change('q1', 'latest');
  let done = false; const next = saver.flush().then(() => { done = true; }); await tick(); assert.equal(done, false);
  release(); await Promise.all([flushing, next]);
  assert.deepEqual(calls, ['q1:old', 'q1:latest', 'q2:second']); assert.equal(maxConcurrent, 1); assert.equal(saver.hasPending(), false); saver.dispose();
});

test('returning to the initial answer while another version is in flight must restore that answer', async () => {
  const calls: string[] = []; let release!: () => void;
  const saver = createSentenceAutosave(async (_id, text) => { calls.push(text); if (calls.length === 1) await new Promise<void>(resolve => { release = resolve; }); }, () => {}, { q1: 'initial' }, 100000);
  saver.change('q1', 'changed'); const saving = saver.flush(); await tick(); saver.change('q1', 'initial'); release(); await saving;
  assert.deepEqual(calls, ['changed', 'initial']); saver.dispose();
});

test('lost response retains the latest clear and retry cannot leave an older server answer', async () => {
  let serverValue = '', fail = true; const states: SentenceAutosaveState[] = [], calls: string[] = [];
  const saver = createSentenceAutosave(async (_id, text) => { serverValue = text; calls.push(text); if (fail) throw Error('Lost response'); }, value => states.push(value), { q1: '' }, 100000);
  saver.change('q1', 'possibly written'); await assert.rejects(saver.flush(), /Lost response/); assert.equal(saver.hasPending(), true); assert.match(states.at(-1)!.error, /Lost response/);
  fail = false; saver.change('q1', ''); await saver.flush(); assert.deepEqual(calls, ['possibly written', '']); assert.equal(serverValue, ''); assert.equal(states.at(-1)!.error, ''); saver.dispose();
});

test('a failed save blocks flush until retry succeeds; dispose cancels queued work and notifications', async () => {
  let fail = true, calls = 0, updates = 0;
  const saver = createSentenceAutosave(async () => { calls++; if (fail) throw Error('Offline'); }, () => updates++, {}, 100000);
  saver.change('q1', 'final'); await assert.rejects(saver.flush(), /Offline/); fail = false; await saver.flush(); assert.equal(calls, 2);
  saver.change('q1', 'discarded after unmount'); const before = updates; saver.dispose(); saver.change('q1', 'ignored'); await saver.flush(); assert.equal(calls, 2); assert.equal(updates, before);
});
