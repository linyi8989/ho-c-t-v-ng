import assert from 'node:assert/strict';
import test from 'node:test';
import { createDefaultExamContent, getExamPaperDefinition } from './definitions';
import {
  PET_READING_PART3_PASSAGE_MAX_LENGTH,
  normalizeFixedPetReadingContent,
  parsePetReadingPart3Passage,
} from './petReadingMigration';
import { importUniversalExamBundle, importUniversalExamPart } from './universalImport';
import { buildUniversalExamImportPrompt, buildUniversalExamPartImportPrompt } from './universalImportPrompt';
import type { ExamAnswers } from './types';
import { normalizeExamSmartImportPart, sanitizeExamContentForStudent, validateExamPaperContent } from '../../server/exam-platform/examValidation';
import { gradeExamAttempt } from '../../server/exam-platform/examGrader';

type JsonRow = Record<string, unknown>;
const draft = () => createDefaultExamContent(getExamPaperDefinition('pet', 'reading')!);
const sourceText = 'A FAMILY TRIP\n\nLast Saturday our family visited the coast. We travelled by train and arrived before lunch.\n\nWe saw dolphins from a boat. Later we walked along the beach before going home.';

function row(value: unknown): JsonRow {
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  return value as JsonRow;
}

/** Parse the real JSON contract included in the teacher copy-prompt action. */
function sampleBundle(prompt: string): JsonRow {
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
    else if (char === '}' && --depth === 0) return row(JSON.parse(prompt.slice(start, index + 1)));
  }
  throw new Error('Incomplete prompt JSON sample');
}

function parts(bundle: JsonRow): JsonRow[] {
  assert.ok(Array.isArray(bundle.papers));
  const value = row(bundle.papers[0]).parts;
  assert.ok(Array.isArray(value));
  return value.map(row);
}

function blockContent(part: JsonRow): JsonRow {
  assert.ok(Array.isArray(part.blocks));
  return row(row(part.blocks[0]).content);
}

function completeBundle(): JsonRow {
  const bundle = sampleBundle(buildUniversalExamImportPrompt(draft()));
  blockContent(parts(bundle)[2]).passage = sourceText;
  return bundle;
}

test('PET whole/focused copied JSON includes the Part 3 source passage and separate Yes/No questions', () => {
  for (const prompt of [buildUniversalExamImportPrompt(draft()), buildUniversalExamPartImportPrompt(draft(), 2)]) {
    assert.match(prompt, /blocks\[0\]\.content\.passage/);
    assert.match(prompt, /không tóm tắt, dịch, viết lại/i);
    assert.match(prompt, /ảnh\/PDF là nguồn để chép chữ vào JSON/i);
    assert.match(prompt, /ĐỊNH DẠNG PHẢN HỒI CÓ NÚT COPY/);
    const third = parts(sampleBundle(prompt)).find(part => part.partNumber === 3);
    assert.ok(third);
    const content = blockContent(third);
    assert.equal(typeof content.passage, 'string');
    assert.ok(String(content.passage).trim());
    assert.ok(Array.isArray(content.questions));
    for (const value of content.questions) {
      const question = row(value);
      assert.equal(question.type, 'true-false');
      assert.ok(Object.hasOwn(question, 'explanation'));
      assert.ok(Array.isArray(question.options));
      assert.deepEqual(question.options.map(option => row(option).text), ['Yes', 'No']);
    }
  }
});

test('PET Part 3 text survives whole/focused imports, normalization, validation and private-data sanitization', () => {
  const current = draft(), before = structuredClone(current), bundle = completeBundle();
  const whole = importUniversalExamBundle(current, JSON.stringify(bundle)).content;
  const focused = importUniversalExamPart(current, 2, JSON.stringify(parts(bundle)[2]));
  assert.equal(whole.parts[2].passage, sourceText);
  assert.equal(focused.part.passage, sourceText);
  assert.equal(whole.parts[2].imageAssetId, undefined);
  assert.equal(whole.parts[2].interaction?.importReadiness, 'content-ready');
  assert.deepEqual(whole.parts.map(part => part.questions.length), [1, 1, 1, 1, 1], 'source row counts remain flexible');
  assert.deepEqual(validateExamPaperContent(whole), []);
  assert.equal(normalizeFixedPetReadingContent(whole), whole);
  assert.deepEqual(current, before);
  const safe = sanitizeExamContentForStudent(whole);
  assert.equal(safe.parts[2].passage, sourceText);
  for (const question of safe.parts[2].questions) {
    assert.equal(Object.hasOwn(question, 'correctOptionIds'), false);
    assert.equal(Object.hasOwn(question, 'explanation'), false);
  }
  const answers: ExamAnswers = Object.fromEntries(whole.parts.flatMap(part => part.questions.map(question => [question.id, question.correctOptionIds[0]])));
  assert.equal(gradeExamAttempt(whole, answers).correctCount, 5);
});

test('PET normalizer lifts block text, retains typing newlines and leaves old six-Part papers untouched', () => {
  const current = draft(), third = current.parts[2];
  third.blocks = [{ id: 'source-block', block: 1, title: 'Article', instruction: '', passage: sourceText, interaction: third.interaction!, questionIds: third.questions.map(question => question.id) }];
  const normalized = normalizeFixedPetReadingContent(current);
  assert.equal(normalized.parts[2].passage, sourceText);
  assert.equal(normalized.parts[2].blocks, undefined);
  normalized.parts[2].passage = `${sourceText}\n\n`;
  assert.equal(normalizeFixedPetReadingContent(normalized).parts[2].passage, `${sourceText}\n\n`);
  const legacy = { ...draft(), templateVersion: undefined };
  legacy.parts.push(structuredClone(legacy.parts[0]));
  legacy.parts[2].passage = 'An older six-Part source';
  assert.equal(normalizeFixedPetReadingContent(legacy), legacy);
});

test('PET imports retain selected teacher images and accept old image-only JSON without stale text', () => {
  const current = draft(), bundle = completeBundle();
  current.parts[2].imageAssetId = 'teacher-picture';
  current.parts[2].imageUrl = '/media/teacher-picture.png';
  current.parts[2].passage = 'An older source';
  for (const third of [importUniversalExamBundle(current, JSON.stringify(bundle)).content.parts[2], importUniversalExamPart(current, 2, JSON.stringify(parts(bundle)[2])).part]) {
    assert.equal(third.passage, sourceText);
    assert.equal(third.imageAssetId, 'teacher-picture');
    assert.equal(third.imageUrl, '/media/teacher-picture.png');
  }
  delete blockContent(parts(bundle)[2]).passage;
  const imageOnly = importUniversalExamBundle(current, JSON.stringify(bundle)).content;
  assert.equal(imageOnly.parts[2].passage, undefined);
  assert.equal(imageOnly.parts[2].imageAssetId, 'teacher-picture');
  assert.deepEqual(validateExamPaperContent(imageOnly), []);
});

test('PET unreadable-source warnings reach both whole-paper and focused-Part import reports', () => {
  const current = draft(), bundle = completeBundle(), third = parts(bundle)[2];
  const warning = 'Một đoạn trong ảnh nguồn không đọc rõ, cần giáo viên kiểm tra.';
  blockContent(third).passage = '';
  third.warnings = [warning, null, 12];
  const whole = importUniversalExamBundle(current, JSON.stringify(bundle));
  const focused = importUniversalExamPart(current, 2, JSON.stringify(third));
  assert.ok(whole.reports[2].warnings.includes(warning));
  assert.ok(focused.report.warnings.includes(warning));
  assert.equal(focused.part.passage, undefined);
  assert.ok(focused.report.warnings.every(value => typeof value === 'string'));
});

test('PET malformed Part 3 passages fail atomically before coercion or truncation at every import level', () => {
  const current = draft(), before = structuredClone(current);
  for (const value of [null, 123, {}, ['text'], 'x'.repeat(PET_READING_PART3_PASSAGE_MAX_LENGTH + 1), 'bad\u0000source']) {
    const bundle = completeBundle(), third = parts(bundle)[2];
    blockContent(third).passage = value;
    assert.throws(() => importUniversalExamBundle(current, JSON.stringify(bundle)), /PET Reading Part 3: passage/);
    assert.throws(() => importUniversalExamPart(current, 2, JSON.stringify(third)), /PET Reading Part 3: passage/);
    assert.deepEqual(current, before);
  }
  for (const location of ['part', 'block'] as const) {
    const bundle = completeBundle(), third = parts(bundle)[2];
    if (location === 'part') third.passage = null;
    else { assert.ok(Array.isArray(third.blocks)); row(third.blocks[0]).passage = null; }
    assert.throws(() => importUniversalExamPart(current, 2, JSON.stringify(third)), /passage phải là văn bản/);
  }
  assert.equal(parsePetReadingPart3Passage('x'.repeat(PET_READING_PART3_PASSAGE_MAX_LENGTH))?.length, PET_READING_PART3_PASSAGE_MAX_LENGTH);
  assert.equal(parsePetReadingPart3Passage(undefined), undefined);
  assert.equal(parsePetReadingPart3Passage(' \n '), undefined);
});

test('PET publication accepts text, image or both and rejects empty or malformed source text', () => {
  const content = importUniversalExamBundle(draft(), JSON.stringify(completeBundle())).content;
  assert.deepEqual(validateExamPaperContent(content), []);
  const withImage = structuredClone(content);
  withImage.parts[2].imageAssetId = 'teacher-picture';
  assert.deepEqual(validateExamPaperContent(withImage), []);
  delete withImage.parts[2].passage;
  assert.deepEqual(validateExamPaperContent(withImage), []);
  const empty = structuredClone(content);
  delete empty.parts[2].passage;
  assert.ok(validateExamPaperContent(empty).some(error => /Part 3: cần văn bản hoặc ảnh/.test(error)));
  for (const value of [null, 5, {}, 'x'.repeat(PET_READING_PART3_PASSAGE_MAX_LENGTH + 1), 'bad\u0000source']) {
    const malformed = structuredClone(withImage);
    Object.assign(malformed.parts[2], { passage: value });
    assert.ok(validateExamPaperContent(malformed).some(error => /Part 3: passage/.test(error)));
  }
});

test('PET Smart Import preserves a valid source and rejects malformed passage before replacing the Part', () => {
  const current = draft(), third = current.parts[2], definition = getExamPaperDefinition('pet', 'reading')!.parts[2];
  const candidate = {
    passage: sourceText,
    questions: third.questions.map(question => ({
      type: question.type, prompt: question.prompt,
      options: question.options.map(option => ({ label: option.label, text: option.text })),
      correctOptionLabels: ['YES'], explanation: 'Giải thích chỉ hiện khi xem kết quả.',
    })),
  };
  const result = normalizeExamSmartImportPart(third, candidate, definition, current);
  assert.deepEqual(result.errors, []);
  assert.equal(normalizeFixedPetReadingContent({ ...current, parts: current.parts.map(part => part.part === 3 ? result.part : part) }).parts[2].passage, sourceText);
  for (const value of [null, {}, 'x'.repeat(PET_READING_PART3_PASSAGE_MAX_LENGTH + 1), 'bad\u0000source']) {
    const rejected = normalizeExamSmartImportPart(third, { ...candidate, passage: value }, definition, current);
    assert.equal(rejected.part, third);
    assert.ok(rejected.errors.some(error => /Part 3: passage/.test(error)));
  }
});
