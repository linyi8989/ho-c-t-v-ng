import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createDefaultExamContent, getExamPaperDefinition } from './definitions';
import { FLYER_READING_PART5_PASSAGE_MAX_LENGTH, normalizeFixedFlyerReadingWritingContent, parseFlyerReadingPart5Passage } from './flyerReadingWritingMigration';
import { importUniversalExamBundle, importUniversalExamPart } from './universalImport';
import { buildUniversalExamImportPrompt, buildUniversalExamPartImportPrompt } from './universalImportPrompt';
import { normalizeExamSmartImportPart, sanitizeExamContentForStudent, validateExamPaperContent } from '../../server/exam-platform/examValidation';
import { gradeExamAttempt } from '../../server/exam-platform/examGrader';
import FlyerReadingWritingPartView from './student/FlyerReadingWritingViews';

type Row = Record<string, any>;
const draft = () => createDefaultExamContent(getExamPaperDefinition('flyer', 'reading-writing')!);
const story = 'THE BEACH\n\nHarry and Robert played on the beach. They made a castle with some sand.\n\nLater they walked to a cave near the rocks.';

function sample(prompt: string): Row {
  const start = prompt.indexOf('{\n  "format": "exam-bundle-import-v2"');
  assert.ok(start >= 0);
  let depth = 0, quoted = false, escaped = false;
  for (let index = start; index < prompt.length; index++) {
    const char = prompt[index];
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return JSON.parse(prompt.slice(start, index + 1));
  }
  throw new Error('Incomplete copied prompt sample');
}
function bundle() {
  const value = sample(buildUniversalExamImportPrompt(draft()));
  value.papers[0].parts[4].blocks[0].content.passage = story;
  return value;
}
function complete() {
  const content = importUniversalExamBundle(draft(), JSON.stringify(bundle())).content;
  content.parts.forEach(part => {
    if (part.part < 7) part.imageAssetId = 'teacher-image';
    part.readingScenes?.forEach(scene => { scene.imageAssetId = 'teacher-image'; });
  });
  return content;
}

test('Flyers copied whole/focused prompts request the complete source story below the image and separate questions', () => {
  for (const prompt of [buildUniversalExamImportPrompt(draft()), buildUniversalExamPartImportPrompt(draft(), 4)]) {
    assert.match(prompt, /blocks\[0\]\.content\.passage phải chứa nguyên văn/);
    assert.match(prompt, /không tóm tắt, dịch, viết lại/);
    assert.match(prompt, /bên dưới ảnh ở cột trái/);
    assert.match(prompt, /ĐỊNH DẠNG PHẢN HỒI CÓ NÚT COPY/);
    assert.doesNotMatch(prompt, /Part 5: không trả content\.passage/);
    const part = sample(prompt).papers[0].parts.find((item: Row) => item.partNumber === 5);
    assert.ok(part.blocks[0].content.passage);
    assert.equal(part.blocks[0].content.examples.length, 2);
    assert.ok(part.blocks[0].content.questions.every((question: Row) => question.type === 'short-answer' && question.maxWords === 4));
  }
});

test('Flyers full/focused imports retain source, image, sibling Parts, flexible rows and grading', () => {
  const current = complete(), before = structuredClone(current), value = bundle();
  value.papers[0].parts[4].blocks[0].content.questions.splice(3);
  for (const part of [importUniversalExamBundle(current, JSON.stringify(value)).content.parts[4], importUniversalExamPart(current, 4, JSON.stringify(value.papers[0].parts[4])).part]) {
    assert.equal(part.passage, story);
    assert.equal(part.imageAssetId, 'teacher-image');
    assert.equal(part.questions.length, 3);
  }
  const content = complete();
  assert.deepEqual(validateExamPaperContent(content), []);
  const safe = sanitizeExamContentForStudent(content);
  assert.equal(safe.parts[4].passage, story);
  assert.ok(safe.parts[4].questions.every(question => !Object.hasOwn(question, 'acceptedAnswers')));
  const answers = Object.fromEntries(content.parts.flatMap(part => part.questions.map(question => [question.id, question.correctOptionIds[0] || question.acceptedAnswers[0]])));
  assert.equal(gradeExamAttempt(content, answers).score, 100);
  assert.deepEqual(current, before);
});

test('Flyers normalization lifts block stories, retains newlines and explicit clearing, and keeps invalid saved values visible to validation', () => {
  const content = complete(), part = content.parts[4];
  delete part.passage;
  part.blocks = [{ id: 'story-block', block: 1, title: part.title, instruction: part.instruction, passage: story, interaction: part.interaction!, questionIds: part.questions.map(question => question.id) }];
  assert.equal(normalizeFixedFlyerReadingWritingContent(content).parts[4].passage, story);
  part.passage = '';
  assert.equal(normalizeFixedFlyerReadingWritingContent(content).parts[4].passage, '');
  delete part.blocks;
  part.passage = `${story}\n\n`;
  const normalized = normalizeFixedFlyerReadingWritingContent(content);
  assert.equal(normalized.parts[4].passage, `${story}\n\n`);
  assert.equal(normalizeFixedFlyerReadingWritingContent(normalized), normalized);
  Object.assign(part, { passage: null });
  assert.equal(normalizeFixedFlyerReadingWritingContent(content).parts[4].passage, null);
  assert.ok(validateExamPaperContent(content).some(error => /Part 5: passage/.test(error)));
});

test('Flyers legacy image-only imports do not retain a stale story, and unreadable-source warnings reach import reports', () => {
  const current = complete(), value = bundle(), fifth = value.papers[0].parts[4];
  delete fifth.blocks[0].content.passage;
  fifth.warnings = ['Không đọc rõ truyện; giáo viên cần kiểm tra.', null, 123];
  const whole = importUniversalExamBundle(current, JSON.stringify(value));
  const focused = importUniversalExamPart(current, 4, JSON.stringify(fifth));
  for (const part of [whole.content.parts[4], focused.part]) {
    assert.equal(part.passage, undefined);
    assert.equal(part.imageAssetId, 'teacher-image');
  }
  assert.ok(whole.reports[4].warnings.includes(fifth.warnings[0]));
  assert.ok(focused.report.warnings.includes(fifth.warnings[0]));
});

test('Flyers rejects malformed story text before import truncation and leaves the draft unchanged', () => {
  const current = complete(), before = structuredClone(current);
  for (const invalid of [null, 12, {}, ['story'], 'x'.repeat(20_001), 'bad\u0000story']) {
    for (const location of ['part', 'block', 'content']) {
      const value = bundle(), fifth = value.papers[0].parts[4];
      const target = location === 'part' ? fifth : location === 'block' ? fifth.blocks[0] : fifth.blocks[0].content;
      target.passage = invalid;
      assert.throws(() => importUniversalExamBundle(current, JSON.stringify(value)), /Part 5: passage/);
      assert.throws(() => importUniversalExamPart(current, 4, JSON.stringify(fifth)), /Part 5: passage/);
      assert.deepEqual(current, before);
    }
  }
  assert.equal(parseFlyerReadingPart5Passage('x'.repeat(FLYER_READING_PART5_PASSAGE_MAX_LENGTH))?.length, 20_000);
});

test('Flyers publication accepts image, text or both, rejects missing source and still validates text with an image', () => {
  const content = complete();
  delete content.parts[4].imageAssetId;
  assert.deepEqual(validateExamPaperContent(content), []);
  delete content.parts[4].passage;
  assert.ok(validateExamPaperContent(content).some(error => /Part 5: cần văn bản hoặc ảnh/.test(error)));
  content.parts[4].imageAssetId = 'teacher-image';
  assert.deepEqual(validateExamPaperContent(content), []);
  Object.assign(content.parts[4], { passage: 'bad\u0000story' });
  assert.ok(validateExamPaperContent(content).some(error => /Part 5: passage/.test(error)));
});

test('Flyers Smart Import retains a valid story and rejects malformed text atomically', () => {
  const content = complete(), current = content.parts[4], definition = getExamPaperDefinition('flyer', 'reading-writing')!.parts[4];
  const candidate = { passage: story, questions: current.questions.map(question => ({ prompt: question.prompt, type: question.type, acceptedAnswers: question.acceptedAnswers })) };
  const imported = normalizeExamSmartImportPart(current, candidate, definition, content);
  assert.deepEqual(imported.errors, []);
  assert.equal(imported.part.passage, story);
  for (const passage of [null, {}, 'x'.repeat(20_001), 'bad\u0000story']) {
    const rejected = normalizeExamSmartImportPart(current, { ...candidate, passage }, definition, content);
    assert.equal(rejected.part, current);
    assert.ok(rejected.errors.some(error => /Part 5: passage/.test(error)));
  }
});

test('Flyers learner markup shows image then escaped story in the source column with answer inputs in the other column', () => {
  const part = complete().parts[4];
  part.imageUrl = '/picture.png';
  part.passage = `${story}\n\n<script>untrusted</script>`;
  const html = renderToStaticMarkup(createElement(FlyerReadingWritingPartView, { part, answers: {}, onAnswer: () => {} }));
  const image = html.indexOf('src="/picture.png"'), passage = html.indexOf('data-flyer-reading-part5-passage'), answers = html.indexOf('data-exam-layout-region="task"');
  assert.ok(image >= 0 && image < passage && passage < answers);
  assert.ok(html.includes('&lt;script&gt;untrusted&lt;/script&gt;'));
  assert.ok(html.slice(answers).includes('Trả lời câu'));
  delete part.passage;
  assert.ok(!renderToStaticMarkup(createElement(FlyerReadingWritingPartView, { part, answers: {}, onAnswer: () => {} })).includes('data-flyer-reading-part5-passage'));
});
