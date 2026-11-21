import type {
  ExamAnswers,
  ExamPaperContent,
  ExamPartContent,
  ExamPartDefinition,
  ExamQuestion,
  ExamQuestionType,
} from '../../features/exam-platform/types.js';
import { EXAM_CONTENT_SCHEMA_VERSION, EXAM_SUPPORTED_CONTENT_SCHEMA_VERSIONS } from '../../features/exam-platform/types.js';
import { getExamPaperDefinition } from '../../features/exam-platform/definitions.js';
import { examPartUnits } from '../../features/exam-platform/examStructure.js';
import { FLYER_NAME_REGION_HEIGHT, FLYER_NAME_REGION_WIDTH, normalizeFixedFlyerListeningContent } from '../../features/exam-platform/flyerListeningMigration.js';
import {
  FLYER_READING_WRITING_VARIANTS,
  normalizeFixedFlyerReadingWritingContent,
  parseFlyerReadingPart5Passage,
} from '../../features/exam-platform/flyerReadingWritingMigration.js';
import {
  isFixedKetReadingWritingContent,
  KET_READING_WRITING_VARIANTS,
  normalizeFixedKetReadingWritingContent,
} from '../../features/exam-platform/ketReadingWritingMigration.js';
import {
  isFixedKetListeningContent,
  getKetListeningImageLayout,
  KET_LISTENING_VARIANTS,
  normalizeFixedKetListeningContent,
} from '../../features/exam-platform/ketListeningMigration.js';
import {
  isFixedPetReadingContent,
  PET_READING_VARIANTS,
  normalizeFixedPetReadingContent,
  parsePetReadingPart3Passage,
} from '../../features/exam-platform/petReadingMigration.js';
import {
  isFixedPetListeningContent,
  PET_LISTENING_VARIANTS,
  normalizeFixedPetListeningContent,
} from '../../features/exam-platform/petListeningMigration.js';
import {
  isFixedPetWritingContent,
  PET_WRITING_VARIANTS,
  normalizeFixedPetWritingContent,
} from '../../features/exam-platform/petWritingMigration.js';
import {
  FCE_READING_DEFAULT_COUNTS,
  FCE_READING_VARIANTS,
  isFixedFceReadingContent,
  normalizeFixedFceReadingContent,
  parseFceReadingPart3Passage,
} from '../../features/exam-platform/fceReadingMigration.js';
import {
  isExamMatchingConnection,
  starterMatchingModel,
  starterMatchingResponseKey,
} from '../../features/exam-platform/starterMatching.js';
import { splitStarterPart2ExampleLines } from '../../features/exam-platform/starterListeningPart2.js';
import { isYoungListeningPart2, parseYoungListeningAffixes } from '../../features/exam-platform/youngListeningPart2.js';
import { parseListeningPart2InputVariants } from '../../features/listening/part2AnswerVariants.js';
import { STANDALONE_WRITING_TEMPLATE_VERSION } from '../../features/writing-library/writingWordPolicy.js';
import { isReadingExplanationQuestion, parseReadingExplanation, supportsReadingExplanations } from '../../features/exam-platform/readingExplanations.js';

const text = (value: unknown, max = 20_000) => String(value ?? '').trim().slice(0, max);
const objectiveTypes = new Set<ExamQuestionType>([
  'single-choice',
  'multiple-choice',
  'short-answer',
  'true-false',
  'true-false-not-given',
  'yes-no-not-given',
  'matching',
]);

const choiceQuestionTypes = new Set<ExamQuestionType>([
  'single-choice',
  'multiple-choice',
  'true-false',
  'true-false-not-given',
  'yes-no-not-given',
  'matching',
]);

const starterBasicColours = ['red', 'blue', 'green', 'yellow', 'orange', 'purple', 'pink', 'brown', 'black', 'white'];

function starterStudentColourPalette(part: ExamPartContent) {
  const correctColours = examPartUnits(part).flatMap(unit => (
    unit.interactionLayout?.kind === 'starter-scene-colour-v1'
      ? unit.questions.flatMap(question => {
          const correctId = question.correctOptionIds[0];
          const option = question.options.find(item => item.id === correctId);
          const colour = text(option?.text || option?.label, 40).toLocaleLowerCase('en');
          return colour ? [colour] : [];
        })
      : []
  ));
  const uniqueCorrect = [...new Set(correctColours)];
  const distractor = starterBasicColours.find(colour => !uniqueCorrect.includes(colour));
  return [...uniqueCorrect, ...(distractor ? [distractor] : [])];
}

const smartImportTechnicalFields = new Set([
  'id',
  'imageAssetId',
  'imageUrl',
  'secondaryImageAssetId',
  'secondaryImageUrl',
  'audioAssetId',
  'audioUrl',
  'correctOptionIds',
]);

const record = (value: unknown): Record<string, any> => (
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, any> : {}
);

function validInteractionRegion(value: unknown) {
  const region = record(value);
  if (!['rect', 'ellipse', 'polygon'].includes(region.shape)) return false;
  const values = [region.x, region.y, region.width, region.height].map(Number);
  if (values.some(number => !Number.isFinite(number))) return false;
  const [x, y, width, height] = values;
  if (x < 0 || y < 0 || width <= 0 || height <= 0 || x + width > 1.00001 || y + height > 1.00001) return false;
  if (region.shape === 'polygon') {
    return Array.isArray(region.points)
      && region.points.length >= 3
      && region.points.every((point: unknown) => {
        const row = record(point);
        return Number.isFinite(Number(row.x)) && Number.isFinite(Number(row.y))
          && Number(row.x) >= 0 && Number(row.x) <= 1 && Number(row.y) >= 0 && Number(row.y) <= 1;
      });
  }
  return true;
}

function validMatchingAnchor(value: unknown, regionValue: unknown) {
  const anchor = record(value);
  const region = record(regionValue);
  const x = Number(anchor.x);
  const y = Number(anchor.y);
  return Number.isFinite(x) && Number.isFinite(y)
    && x >= 0 && x <= 1 && y >= 0 && y <= 1
    && x >= Number(region.x) && x <= Number(region.x) + Number(region.width)
    && y >= Number(region.y) && y <= Number(region.y) + Number(region.height);
}

function findTechnicalSmartImportField(value: unknown): string | null {
  if (Array.isArray(value)) {
    for (const item of value) {
      const found = findTechnicalSmartImportField(item);
      if (found) return found;
    }
    return null;
  }
  if (!value || typeof value !== 'object') return null;
  for (const [key, child] of Object.entries(value as Record<string, unknown>)) {
    if (smartImportTechnicalFields.has(key)) return key;
    const found = findTechnicalSmartImportField(child);
    if (found) return found;
  }
  return null;
}

function defaultSmartImportOptions(type: ExamQuestionType) {
  if (type === 'true-false') return ['True', 'False'];
  if (type === 'true-false-not-given') return ['True', 'False', 'Not Given'];
  if (type === 'yes-no-not-given') return ['Yes', 'No', 'Not Given'];
  if (type === 'single-choice' || type === 'matching' || type === 'multiple-choice') return ['A', 'B', 'C'];
  return [];
}

export interface ExamSmartImportResult {
  part: ExamPartContent;
  errors: string[];
  warnings: string[];
}

/**
 * Converts AI/external JSON into application-owned content. Technical identifiers,
 * asset references and internal answer IDs are never accepted from the importer.
 */
export function normalizeExamSmartImportPart(
  currentPart: ExamPartContent,
  candidateValue: unknown,
  definition: ExamPartDefinition,
  paperIdentity?: Pick<ExamPaperContent, 'moduleId' | 'paperId'>,
): ExamSmartImportResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const technicalField = findTechnicalSmartImportField(candidateValue);
  if (technicalField) {
    return {
      part: currentPart,
      errors: [`Smart Import không được chứa trường kỹ thuật "${technicalField}".`],
      warnings,
    };
  }

  const candidate = record(candidateValue);
  let readingPart3Passage: string | undefined;
  const fceReadingPart3 = paperIdentity?.moduleId === 'fce' && paperIdentity.paperId === 'reading' && currentPart.part === 3;
  const petReadingPart3 = paperIdentity?.moduleId === 'pet' && paperIdentity.paperId === 'reading'
    && currentPart.part === 3 && currentPart.interaction?.variant === PET_READING_VARIANTS[2];
  const flyerReadingPart5 = paperIdentity?.moduleId === 'flyer' && paperIdentity.paperId === 'reading-writing' && currentPart.part === 5;
  if (fceReadingPart3 || petReadingPart3 || flyerReadingPart5) {
    const parsePassage = flyerReadingPart5 ? parseFlyerReadingPart5Passage : petReadingPart3 ? parsePetReadingPart3Passage : parseFceReadingPart3Passage;
    try { readingPart3Passage = parsePassage(candidate.passage); }
    catch (error) { return { part: currentPart, errors: [error instanceof Error ? error.message : 'Reading Part 3: passage không hợp lệ.'], warnings }; }
  }
  const rawQuestions = Array.isArray(candidate.questions) ? candidate.questions : null;
  if (!rawQuestions) errors.push('Smart Import phải có mảng questions.');
  if (rawQuestions && !definition.questionCountFlexible && rawQuestions.length !== definition.questionCount) {
    errors.push(`${definition.displayName} phải có đúng ${definition.questionCount} câu.`);
  }
  if (rawQuestions && definition.questionCountFlexible && rawQuestions.length > 40) {
    errors.push(`${definition.displayName} không được vượt quá 40 câu.`);
  }
  if (errors.length || !rawQuestions) return { part: currentPart, errors, warnings };

  const questions: ExamQuestion[] = rawQuestions.map((rawValue, questionIndex) => {
    const raw = record(rawValue);
    const currentQuestion = currentPart.questions[questionIndex];
    const proposedType = text(raw.type, 80) as ExamQuestionType;
    const type = definition.allowedQuestionTypes.includes(proposedType)
      ? proposedType
      : currentQuestion?.type && definition.allowedQuestionTypes.includes(currentQuestion.type)
        ? currentQuestion.type
        : definition.defaultQuestionType;
    if (proposedType && proposedType !== type) {
      errors.push(`Câu ${questionIndex + 1}: dạng câu "${proposedType}" không phù hợp ${definition.displayName}.`);
    }

    const rawOptions = Array.isArray(raw.options) ? raw.options : [];
    const optionValues = rawOptions.length
      ? rawOptions
      : choiceQuestionTypes.has(type)
        ? defaultSmartImportOptions(type)
        : [];
    const options = optionValues.map((optionValue: unknown, optionIndex: number) => {
      const option = typeof optionValue === 'string' ? { text: optionValue } : record(optionValue);
      const currentOption = currentQuestion?.type === type ? currentQuestion.options[optionIndex] : undefined;
      return {
        id: currentOption?.id || `option-${crypto.randomUUID()}`,
        label: text(option.label || String.fromCharCode(65 + optionIndex), 8),
        text: text(option.text, 4_000),
      };
    });
    if (choiceQuestionTypes.has(type) && options.length < 2) {
      errors.push(`Câu ${questionIndex + 1}: cần ít nhất hai lựa chọn.`);
    }

    const refs = [
      ...(Array.isArray(raw.correctOptionLabels) ? raw.correctOptionLabels : []),
      ...(Array.isArray(raw.correctOptions) ? raw.correctOptions : []),
    ].map(value => normalizeExamText(value)).filter(Boolean);
    const indexes = Array.isArray(raw.correctOptionIndexes)
      ? raw.correctOptionIndexes.map((value: unknown) => Number(value) - 1).filter((value: number) => Number.isInteger(value) && value >= 0)
      : [];
    const correctOptionIds = choiceQuestionTypes.has(type)
      ? options.filter((option, optionIndex) => (
          refs.includes(normalizeExamText(option.label))
          || refs.includes(normalizeExamText(option.text))
          || indexes.includes(optionIndex)
        )).map(option => option.id)
      : [];
    const acceptedAnswers = type === 'short-answer' && Array.isArray(raw.acceptedAnswers)
      ? raw.acceptedAnswers.map((value: unknown) => text(value, 4_000)).filter(Boolean).slice(0, 30)
      : [];
    if (choiceQuestionTypes.has(type) && !correctOptionIds.length) {
      warnings.push(`Câu ${questionIndex + 1}: chưa có đáp án đúng; giáo viên phải chọn trong editor.`);
    }
    if (choiceQuestionTypes.has(type) && type !== 'multiple-choice' && correctOptionIds.length > 1) {
      errors.push(`Câu ${questionIndex + 1}: chỉ được có một đáp án đúng.`);
    }
    if (type === 'short-answer' && !acceptedAnswers.length) {
      warnings.push(`Câu ${questionIndex + 1}: chưa có đáp án chấp nhận; giáo viên phải nhập trong editor.`);
    }

    let explanation: string | undefined;
    let printedHints: ReturnType<typeof parseYoungListeningAffixes> = {};
    let inputAnswerVariants: string[] | undefined;
    if (isYoungListeningPart2(paperIdentity, currentPart.part)) {
      try { printedHints = parseYoungListeningAffixes(raw); }
      catch (error) { errors.push(`Câu ${questionIndex + 1}: ${error instanceof Error ? error.message : 'Chữ in sẵn không hợp lệ.'}`); }
      if (type === 'short-answer') {
        try {
          inputAnswerVariants = parseListeningPart2InputVariants(raw.inputAnswerVariants);
          if (inputAnswerVariants?.length && !acceptedAnswers.length) errors.push(`Câu ${questionIndex + 1}: inputAnswerVariants cần đáp án gốc đã được xác minh.`);
        } catch (error) { errors.push(`Câu ${questionIndex + 1}: ${error instanceof Error ? error.message : 'Cách nhập tương đương không hợp lệ.'}`); }
      }
    }
    if (paperIdentity && isReadingExplanationQuestion(paperIdentity, { type })) {
      try { explanation = parseReadingExplanation(raw.explanation); }
      catch (error) { errors.push(`Câu ${questionIndex + 1}: ${error instanceof Error ? error.message : 'Giải thích đáp án không hợp lệ.'}`); }
    }
    const points = Number(raw.points);
    return {
      id: currentQuestion?.id || `question-${crypto.randomUUID()}`,
      number: currentQuestion?.number || questionIndex + 1,
      type,
      prompt: text(raw.prompt, 8_000),
      ...(text(raw.context, 8_000) ? { context: text(raw.context, 8_000) } : {}),
      ...(currentQuestion?.imageAssetId ? { imageAssetId: currentQuestion.imageAssetId } : {}),
      ...(currentQuestion?.imageUrl ? { imageUrl: currentQuestion.imageUrl } : {}),
      options,
      correctOptionIds,
      acceptedAnswers,
      ...(inputAnswerVariants?.length ? { inputAnswerVariants } : {}),
      ...printedHints,
      ...(explanation ? { explanation } : {}),
      points: Number.isFinite(points) && points > 0 && points <= 100
        ? points
        : currentQuestion?.points || definition.pointsPerQuestion || 1,
      ...(Number(raw.maxSelections) > 0 ? { maxSelections: Number(raw.maxSelections) } : {}),
      ...(Number(raw.maxWords) > 0 ? { maxWords: Number(raw.maxWords) } : {}),
      ...(Number(raw.minWords) > 0
        ? { minWords: Number(raw.minWords) }
        : currentQuestion?.minWords
          ? { minWords: currentQuestion.minWords }
          : definition.minWords
            ? { minWords: definition.minWords }
            : {}),
      ...(type === 'long-writing' ? {
        rubric: text(raw.rubric, 8_000) || currentQuestion?.rubric || 'Giáo viên chấm theo rubric của bài thi.',
        ...(text(raw.modelAnswer, 20_000) ? { modelAnswer: text(raw.modelAnswer, 20_000) } : {}),
      } : {}),
    };
  });

  return {
    part: {
      id: currentPart.id,
      part: currentPart.part,
      title: text(candidate.title, 240) || currentPart.title,
      instruction: text(candidate.instruction, 4_000) || currentPart.instruction,
      ...(fceReadingPart3 || petReadingPart3 || flyerReadingPart5
        ? readingPart3Passage ? { passage: readingPart3Passage } : {}
        : text(candidate.passage, 20_000) ? { passage: text(candidate.passage, 20_000) } : {}),
      ...(currentPart.imageAssetId ? { imageAssetId: currentPart.imageAssetId } : {}),
      ...(currentPart.imageUrl ? { imageUrl: currentPart.imageUrl } : {}),
      ...(currentPart.audioAssetId ? { audioAssetId: currentPart.audioAssetId } : {}),
      ...(currentPart.audioUrl ? { audioUrl: currentPart.audioUrl } : {}),
      questions,
    },
    errors,
    warnings,
  };
}

export function normalizeExamText(value: unknown) {
  return text(value, 4_000)
    .normalize('NFKC')
    .replace(/[’‘`´]/g, "'")
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('en');
}

function validateDynamicQuestion(question: ExamQuestion, label: string, allIds: Set<string>, errors: string[]) {
  if (!question?.id || allIds.has(question.id)) errors.push(`${label}: ID câu hỏi bị thiếu hoặc trùng.`);
  else allIds.add(question.id);
  if (!text(question.prompt, 8_000)) errors.push(`${label}: thiếu nội dung câu hỏi.`);
  if (!Number.isFinite(question.points) || question.points <= 0 || question.points > 100) errors.push(`${label}: điểm tối đa không hợp lệ.`);
  if (question.type === 'long-writing') {
    if (!text(question.rubric, 8_000)) errors.push(`${label}: thiếu rubric để giáo viên chấm.`);
    return;
  }
  if (!objectiveTypes.has(question.type)) return;
  if (choiceQuestionTypes.has(question.type)) {
    if (question.options.length < 2) errors.push(`${label}: cần ít nhất hai lựa chọn.`);
    const optionIds = new Set(question.options.map(option => option.id));
    if (optionIds.size !== question.options.length || optionIds.has('')) errors.push(`${label}: ID lựa chọn bị thiếu hoặc trùng.`);
    if (!question.correctOptionIds.length) errors.push(`${label}: giáo viên chưa xác nhận đáp án đúng.`);
    if (question.correctOptionIds.some(id => !optionIds.has(id))) errors.push(`${label}: đáp án đúng không thuộc danh sách lựa chọn.`);
    if (question.type !== 'multiple-choice' && question.correctOptionIds.length !== 1) errors.push(`${label}: phải có đúng một đáp án đúng.`);
  } else if (!question.acceptedAnswers.some(answer => normalizeExamText(answer))) {
    errors.push(`${label}: giáo viên chưa nhập đáp án được chấp nhận.`);
  }
}

function validateDynamicUnit(unit: ExamPartContent, partIndex: number, blockIndex: number, allIds: Set<string>, errors: string[]) {
  const label = `Part ${partIndex + 1}, dạng ${blockIndex + 1}`;
  if (!unit.interaction || !text(unit.interaction.family, 40) || !text(unit.interaction.subtype, 80) || !text(unit.interaction.variant, 80)) errors.push(`${label}: thiếu mô tả interaction family/subtype/variant.`);
  if (!unit.questions.length) errors.push(`${label}: phải có ít nhất một câu.`);
  if (unit.interaction?.family === 'matching' && unit.interaction.subtype === 'image-image' && unit.interactionLayout?.kind !== 'starter-image-matching-v2') errors.push(`${label}: matching image-image phải có layout node để giáo viên xác nhận.`);
  if (unit.interactionLayout?.kind === 'starter-image-matching-v2') {
    if (!text(unit.imageAssetId, 180)) errors.push(`${label}: phải chọn ảnh nguồn cho matching.`);
    const sourceNodes = unit.interactionLayout.sourceNodes || [];
    const targetNodes = unit.interactionLayout.targetNodes || [];
    const nodes = [...sourceNodes, ...targetNodes];
    const sourceIds = new Set(sourceNodes.map(node => node.id));
    const targetIds = new Set(targetNodes.map(node => node.id));
    if (sourceNodes.length < unit.questions.length || targetNodes.length < unit.questions.length) errors.push(`${label}: số source/target node ít hơn số câu được chấm.`);
    if (new Set(nodes.map(node => node.id)).size !== nodes.length || nodes.some(node => !text(node.id, 180) || !text(node.label, 240))) errors.push(`${label}: node matching bị thiếu hoặc trùng ID.`);
    const scoredSources = unit.questions.map(question => question.interactionSourceNodeId).filter(Boolean) as string[];
    const scoredTargets = unit.questions.flatMap(question => question.correctOptionIds || []);
    if (scoredSources.length !== unit.questions.length || new Set(scoredSources).size !== unit.questions.length || scoredSources.some(id => !sourceIds.has(id))) errors.push(`${label}: source node chưa ánh xạ một-một với câu.`);
    if (scoredTargets.length !== unit.questions.length || new Set(scoredTargets).size !== unit.questions.length || scoredTargets.some(id => !targetIds.has(id))) errors.push(`${label}: target node/đáp án chưa ánh xạ một-một.`);
    if (unit.interactionLayout.maxConnections !== unit.questions.length) errors.push(`${label}: maxConnections phải bằng số câu.`);
    if (nodes.some(node => node.geometryConfirmedByTeacher !== true || !validInteractionRegion(node.hitRegion) || !validMatchingAnchor(node.anchor, node.hitRegion))) errors.push(`${label}: giáo viên chưa xác nhận đầy đủ hitbox/điểm neo.`);
  }
  if (unit.interactionLayout?.kind === 'starter-scene-colour-v1') {
    if (!text(unit.imageAssetId, 180)) errors.push(`${label}: phải chọn ảnh scene.`);
    if (unit.interactionLayout.targets.length !== unit.questions.length || unit.interactionLayout.targets.some(target => target.geometryConfirmedByTeacher !== true || !validInteractionRegion(target.region))) errors.push(`${label}: giáo viên chưa xác nhận đủ vùng tô màu.`);
  }
  if (unit.interactionLayout?.kind === 'scene-draw-v1') {
    if (!text(unit.imageAssetId, 180)) errors.push(`${label}: phải chọn ảnh scene cho thao tác vẽ.`);
    const questionIds = new Set(unit.questions.map(question => question.id));
    const targets = unit.interactionLayout.targets;
    if (targets.length !== unit.questions.length
      || new Set(targets.map(target => target.questionId)).size !== unit.questions.length
      || targets.some(target => !questionIds.has(target.questionId)
        || !text(target.object, 120)
        || !text(target.label, 500)
        || target.geometryConfirmedByTeacher !== true
        || !validInteractionRegion(target.targetRegion))) {
      errors.push(`${label}: giáo viên chưa xác nhận đúng một vật và vùng đích cho mỗi yêu cầu vẽ.`);
    }
    if (targets.some(target => !text(target.tokenAssetId, 180))) {
      errors.push(`${label}: phải tải ảnh PNG kéo thả cho mỗi vật Draw.`);
    }
  }
  if (unit.interactionLayout?.kind === 'image-text-entry-v1') {
    if (!text(unit.imageAssetId, 180)) errors.push(`${label}: phải chọn ảnh chứa vùng điền đáp án.`);
    const questionIds = new Set(unit.questions.map(question => question.id));
    const targets = unit.interactionLayout.targets;
    if (targets.length !== unit.questions.length || new Set(targets.map(target => target.questionId)).size !== unit.questions.length || targets.some(target => !questionIds.has(target.questionId) || target.geometryConfirmedByTeacher !== true || !validInteractionRegion(target.region))) errors.push(`${label}: giáo viên chưa xác nhận đúng một vùng điền cho mỗi câu.`);
  }
  if (unit.interaction?.variant === 'image-options' && unit.questions.some(question => question.options.some(option => !text(option.imageAssetId, 180)))) errors.push(`${label}: phải gắn/crop ảnh cho mọi lựa chọn.`);
  unit.questions.forEach((question, questionIndex) => validateDynamicQuestion(question, `${label}, câu ${questionIndex + 1}`, allIds, errors));
}

function validateStarterReadingWritingPart(part: ExamPartContent, partIndex: number, errors: string[]) {
  const units = examPartUnits(part);
  const unit = units[0];
  const partNumber = partIndex + 1;
  const expectedVariants = ['yes-no', 'yes-no', 'image-spelling', 'story-gaps', 'scene-story'];
  if (units.length !== 1) {
    errors.push(`Starters Reading & Writing Part ${partNumber}: phải có đúng một dạng bài.`);
    return;
  }
  if (!unit || unit.questions.length !== 5) {
    errors.push(`Starters Reading & Writing Part ${partNumber}: phải có đúng 5 câu.`);
    return;
  }
  if (unit.interaction?.variant !== expectedVariants[partIndex]) {
    errors.push(`Starters Reading & Writing Part ${partNumber}: dạng bài không đúng cấu trúc đã thiết kế.`);
  }

  if (partNumber <= 2) {
    if (partNumber === 2 && !text(unit.imageAssetId, 180)) errors.push('Starters Reading & Writing Part 2: phải tải ảnh bài làm cho học sinh.');
    if (unit.questions.some(question => question.type !== 'true-false' || question.options.length !== 2)) {
      errors.push(`Starters Reading & Writing Part ${partNumber}: mỗi câu phải có đúng hai lựa chọn Yes/No.`);
    }
    if (partNumber === 1) {
      const examples = unit.examples || [];
      const croppedLayout = examples.length === 2;
      if (croppedLayout) {
        if (examples.some(example => !text(example.imageAssetId, 180)) || unit.questions.some(question => !text(question.imageAssetId, 180))) {
          errors.push('Starters Reading & Writing Part 1: cần đủ 2 ảnh example và 5 ảnh câu hỏi đã crop.');
        }
      } else if (examples.length !== 1 || !text(examples[0]?.imageAssetId, 180) || !text(unit.imageAssetId, 180)) {
        errors.push('Starters Reading & Writing Part 1: đề cũ cần một ảnh example và một ảnh bài; đề mới cần đủ 7 ảnh crop.');
      }
    } else if ((unit.examples || []).length !== 2) {
      errors.push('Starters Reading & Writing Part 2: phải có đúng 2 example không chấm điểm.');
    }
  }

  if (partNumber === 3) {
    if (unit.questions.some(question => question.type !== 'short-answer')) errors.push('Starters Reading & Writing Part 3: cả 5 câu phải là dạng điền từ.');
    const pairedLayout = Boolean(unit.examples?.length) || unit.questions.some(question => text(question.imageAssetId, 180) || text(question.secondaryImageAssetId, 180));
    if (pairedLayout) {
      if (unit.questions.some(question => !Number.isInteger(question.answerLength) || Number(question.answerLength) < 1 || Number(question.answerLength) > 30)) {
        errors.push('Starters Reading & Writing Part 3: mỗi câu phải có số chữ cái từ 1 đến 30 để dựng đúng số gạch chân.');
      }
      if (unit.questions.some(question => question.acceptedAnswers.some(answer => Array.from(answer.replace(/\s+/g, '')).length !== question.answerLength))) {
        errors.push('Starters Reading & Writing Part 3: số chữ cái phải khớp với đáp án chính thức.');
      }
      const example = unit.examples?.[0];
      if ((unit.examples || []).length !== 1 || !text(example?.imageAssetId, 180) || !text(example?.secondaryImageAssetId, 180)
        || unit.questions.some(question => !text(question.imageAssetId, 180) || !text(question.secondaryImageAssetId, 180))) {
        errors.push('Starters Reading & Writing Part 3: cần đủ 12 ảnh crop (2 ảnh example và 2 ảnh cho mỗi câu).');
      }
    } else if (!text(unit.imageAssetId, 180)) {
      errors.push('Starters Reading & Writing Part 3: đề cũ cần ảnh nguyên trang; đề mới cần đủ 12 ảnh crop.');
    }
  }

  if (partNumber === 4) {
    if (!text(unit.imageAssetId, 180)) errors.push('Starters Reading & Writing Part 4: phải tải ảnh ngân hàng từ/hình.');
    const passage = unit.passage || '';
    for (let number = 1; number <= 5; number += 1) {
      const marker = `[[${number}]]`;
      if (passage.split(marker).length - 1 !== 1) errors.push(`Starters Reading & Writing Part 4: nội dung truyện phải có đúng một marker ${marker}.`);
    }
    if ((unit.examples || []).length !== 1) errors.push('Starters Reading & Writing Part 4: phải có đúng 1 example không chấm điểm.');
  }

  if (partNumber === 5) {
    const scenes = unit.readingScenes || [];
    const expectedCounts = [1, 2, 2];
    if (scenes.length !== 3) errors.push('Starters Reading & Writing Part 5: phải có đúng 3 tranh/cảnh.');
    if ((unit.examples || []).length !== 2) errors.push('Starters Reading & Writing Part 5: cảnh 1 phải có đúng 2 example không chấm điểm.');
    scenes.forEach((scene, sceneIndex) => {
      if (!text(scene.imageAssetId, 180)) errors.push(`Starters Reading & Writing Part 5: phải tải ảnh cho cảnh ${sceneIndex + 1}.`);
      const expectedCount = expectedCounts[sceneIndex];
      if (expectedCount !== undefined && scene.questionIds.length !== expectedCount) {
        errors.push(`Starters Reading & Writing Part 5: cảnh ${sceneIndex + 1} phải có đúng ${expectedCount} câu chấm điểm.`);
      }
    });
    const referencedIds = scenes.flatMap(scene => scene.questionIds);
    const questionIds = unit.questions.map(question => question.id);
    if (referencedIds.length !== 5 || new Set(referencedIds).size !== 5 || questionIds.some(id => !referencedIds.includes(id))) {
      errors.push('Starters Reading & Writing Part 5: ba cảnh phải phủ đúng 5 câu, mỗi câu một lần.');
    }
  }
}

function validateFlyerReadingWritingPart(part: ExamPartContent, partIndex: number, errors: string[]) {
  const unit = examPartUnits(part)[0];
  const partNumber = partIndex + 1;
  if (examPartUnits(part).length !== 1 || !unit) {
    errors.push(`Flyers Reading & Writing Part ${partNumber}: phải có đúng một dạng bài.`);
    return;
  }
  if (unit.questions.length < 1) errors.push(`Flyers Reading & Writing Part ${partNumber}: phải có ít nhất một câu chấm điểm theo đề gốc.`);
  if (unit.interaction?.variant !== FLYER_READING_WRITING_VARIANTS[partIndex]) errors.push(`Flyers Reading & Writing Part ${partNumber}: dạng bài không đúng cấu trúc đã thiết kế.`);

  const requireMarkers = (count: number) => {
    const passage = unit.passage || '';
    for (let number = 1; number <= count; number += 1) {
      const marker = `[[${number}]]`;
      if (passage.split(marker).length - 1 !== 1) errors.push(`Flyers Reading & Writing Part ${partNumber}: bài đọc phải có đúng một marker ${marker}.`);
    }
    const markerNumbers = [...passage.matchAll(/\[\[(\d+)\]\]/g)].map(match => Number(match[1]));
    if (markerNumbers.some(number => number < 1 || number > count)) errors.push(`Flyers Reading & Writing Part ${partNumber}: bài đọc có marker không ánh xạ tới câu chấm điểm.`);
  };

  if (partNumber === 1) {
    if (!text(unit.imageAssetId, 180)) errors.push('Flyers Reading & Writing Part 1: phải tải ảnh ngân hàng từ/hình hiển thị.');
    if ((unit.examples || []).length !== 1) errors.push('Flyers Reading & Writing Part 1: phải có đúng một example không chấm điểm.');
    if (unit.questions.some(question => question.type !== 'short-answer')) errors.push('Flyers Reading & Writing Part 1: tất cả câu phải là dạng điền từ.');
  }
  if (partNumber === 2) {
    if (!text(unit.imageAssetId, 180)) errors.push('Flyers Reading & Writing Part 2: phải tải ảnh tình huống hiển thị bên trái.');
    if ((unit.examples || []).length !== 2) errors.push('Flyers Reading & Writing Part 2: phải có đúng hai example không chấm điểm.');
    if (unit.questions.some(question => question.type !== 'true-false' || question.options.length !== 2)) errors.push('Flyers Reading & Writing Part 2: mỗi câu phải có đúng hai lựa chọn Yes/No.');
  }
  if (partNumber === 3) {
    if (!text(unit.imageAssetId, 180)) errors.push('Flyers Reading & Writing Part 3: phải tải ảnh lựa chọn A-H bên trái.');
    if (!text(unit.readingScenes?.[0]?.imageAssetId, 180)) errors.push('Flyers Reading & Writing Part 3: phải tải ảnh danh sách ở giữa.');
    if ((unit.examples || []).length !== 1) errors.push('Flyers Reading & Writing Part 3: phải có đúng một example không chấm điểm.');
    if (unit.questions.some(question => question.type !== 'short-answer' || question.acceptedAnswers.some(answer => !/^[A-H]$/i.test(answer)))) errors.push('Flyers Reading & Writing Part 3: mỗi đáp án phải là đúng một chữ A-H.');
  }
  if (partNumber === 4) {
    if (!text(unit.imageAssetId, 180)) errors.push('Flyers Reading & Writing Part 4: phải tải ảnh ngân hàng từ/hình.');
    if ((unit.examples || []).length !== 1) errors.push('Flyers Reading & Writing Part 4: phải có đúng một example không chấm điểm.');
    if (unit.questions.length < 2) errors.push('Flyers Reading & Writing Part 4: phải có ít nhất một ô điền và một câu chọn tiêu đề.');
    const gapCount = Math.max(0, unit.questions.length - 1);
    requireMarkers(gapCount);
    if (unit.questions.slice(0, gapCount).some(question => question.type !== 'short-answer')) errors.push('Flyers Reading & Writing Part 4: các câu trước câu cuối phải là ô điền từ.');
    const titleQuestion = unit.questions.at(-1);
    if (!titleQuestion || titleQuestion.type !== 'single-choice' || titleQuestion.options.length !== 3) errors.push('Flyers Reading & Writing Part 4: câu cuối phải chọn đúng một trong ba tiêu đề A/B/C.');
  }
  if (partNumber === 5) {
    let passage: string | undefined;
    try { passage = parseFlyerReadingPart5Passage(unit.passage); }
    catch (error) { errors.push(error instanceof Error ? error.message : 'Flyers Reading & Writing Part 5: passage không hợp lệ.'); }
    if (!text(unit.imageAssetId, 180) && !passage) errors.push('Flyers Reading & Writing Part 5: cần văn bản hoặc ảnh truyện hiển thị cho học sinh.');
    if ((unit.examples || []).length !== 2) errors.push('Flyers Reading & Writing Part 5: phải có đúng hai example không chấm điểm.');
    if (unit.questions.some(question => question.type !== 'short-answer' || (question.maxWords || 4) > 4)) errors.push('Flyers Reading & Writing Part 5: mỗi câu phải là dạng hoàn thành câu với tối đa bốn từ.');
  }
  if (partNumber === 6) {
    if (!text(unit.imageAssetId, 180)) errors.push('Flyers Reading & Writing Part 6: phải tải ảnh minh họa hiển thị cho học sinh.');
    if ((unit.examples || []).length !== 1) errors.push('Flyers Reading & Writing Part 6: phải có đúng một example không chấm điểm.');
    if (unit.questions.some(question => question.type !== 'single-choice' || question.options.length !== 3)) errors.push('Flyers Reading & Writing Part 6: mỗi ô phải có đúng ba lựa chọn từ A/B/C.');
  }
  if (partNumber === 7) {
    if (!text(unit.passage)) errors.push('Flyers Reading & Writing Part 7: thiếu nội dung bài đọc.');
    if ((unit.examples || []).length !== 1) errors.push('Flyers Reading & Writing Part 7: phải có đúng một example không chấm điểm.');
    requireMarkers(unit.questions.length);
    if (unit.questions.some(question => question.type !== 'short-answer' || question.maxWords !== 1)) errors.push('Flyers Reading & Writing Part 7: mỗi câu phải là ô điền đúng một từ.');
  }
}

function validateKetReadingWritingPart(part: ExamPartContent, partIndex: number, errors: string[]) {
  const partNumber = partIndex + 1;
  const units = examPartUnits(part);
  const label = `KET Reading & Writing Part ${partNumber}`;
  if (!part.questions.length) errors.push(`${label}: phải có ít nhất một câu chấm điểm.`);
  if (part.interaction?.variant !== KET_READING_WRITING_VARIANTS[partIndex]) errors.push(`${label}: dạng bài không đúng cấu trúc KET 9 Part đã thiết kế.`);

  const requireImage = (unit: ExamPartContent, role: string) => {
    if (!text(unit.imageAssetId, 180)) errors.push(`${label}: phải chọn ${role}.`);
  };
  const requireThreeChoices = (questions: ExamQuestion[]) => {
    if (questions.some(question => question.type !== 'single-choice' || question.options.length !== 3 || question.correctOptionIds.length !== 1)) {
      errors.push(`${label}: mỗi câu phải có đúng ba lựa chọn A/B/C và một đáp án đúng.`);
    }
  };

  if (partNumber === 1) {
    if (units.length !== 1) errors.push(`${label}: phải có đúng một dạng bài một ảnh và cột chữ cái.`);
    requireImage(part, 'ảnh đề hiển thị bên trái');
    if (part.questions.some(question => question.type !== 'short-answer' || question.acceptedAnswers.some(answer => !/^[A-H]$/i.test(answer)))) errors.push(`${label}: mỗi đáp án phải là đúng một chữ A–H.`);
  }
  if (partNumber === 2) {
    if (units.length !== 1) errors.push(`${label}: phải có đúng một dạng bài chọn A/B/C.`);
    requireThreeChoices(part.questions);
    if ((part.examples || []).length !== 1 || (part.examples || []).some(example => !text(example.prompt, 8_000) || !text(example.answer, 500))) errors.push(`${label}: phải có đúng một example dạng chữ, không chấm điểm.`);
    if (part.questions.some(question => !text(question.prompt, 8_000))) errors.push(`${label}: mỗi câu phải có nội dung câu hỏi hiển thị phía trên ba đáp án A/B/C.`);
  }
  if (partNumber === 5) {
    if (units.length !== 1) errors.push(`${label}: phải có đúng một dạng bài chọn A/B/C.`);
    requireImage(part, 'ảnh đề hiển thị phía trên');
    requireThreeChoices(part.questions);
    const example = part.examples?.[0];
    const exampleOptions = example?.options || [];
    const optionLabels = exampleOptions.map(option => text(option.label, 20).toUpperCase());
    if ((part.examples || []).length !== 1 || !text(example?.prompt, 20) || exampleOptions.length !== 3
      || exampleOptions.some(option => !text(option.text, 1_000)) || optionLabels.join('|') !== 'A|B|C'
      || !optionLabels.includes(text(example?.answer, 20).toUpperCase())) {
      errors.push(`${label}: example phải có số in trên đề, đúng ba lựa chọn A/B/C và một đáp án đúng từ official key.`);
    }
  }
  if (partNumber === 3) {
    if (part.blocks?.length !== 2 || units.length !== 2) {
      errors.push(`${label}: phải có đúng hai phần 3A và 3B.`);
      return;
    }
    const [choiceUnit, letterUnit] = units;
    const referenced = part.blocks.flatMap(block => block.questionIds);
    if (referenced.length !== part.questions.length || new Set(referenced).size !== part.questions.length || part.questions.some(question => !referenced.includes(question.id))) errors.push(`${label}: hai phần phải phủ đúng mỗi câu một lần.`);
    if (!choiceUnit.questions.length || choiceUnit.interaction?.variant !== 'multiple-choice-cloze') errors.push(`${label}A: phải dùng dạng ảnh và hàng đáp án A/B/C.`);
    if (!letterUnit.questions.length || letterUnit.interaction?.variant !== 'two-image-letter-input') errors.push(`${label}B: phải dùng dạng một ảnh và cột nhập chữ cái.`);
    requireImage(choiceUnit, 'ảnh đề Part 3A');
    requireThreeChoices(choiceUnit.questions);
    if (choiceUnit.questions.some(question => !text(question.prompt, 8_000))) errors.push(`${label}A: mỗi câu phải có nội dung câu hỏi hiển thị phía trên ba đáp án A/B/C.`);
    requireImage(letterUnit, 'ảnh đề Part 3B hiển thị bên trái');
    if (letterUnit.questions.some(question => question.type !== 'short-answer' || question.acceptedAnswers.some(answer => !/^[A-H]$/i.test(answer)))) errors.push(`${label}B: mỗi đáp án phải là đúng một chữ A–H.`);
  }
  if (partNumber === 4) {
    requireImage(part, 'ảnh đề hiển thị phía trên');
    requireThreeChoices(part.questions);
    if (part.questions.some(question => !text(question.prompt, 8_000))) errors.push(`${label}: mỗi hàng phải có nội dung câu hỏi sau số thứ tự.`);
  }
  if (partNumber === 6) {
    if (!text(part.passage, 20_000)) errors.push(`${label}: thiếu nội dung hướng dẫn và example dạng chữ hiển thị phía trên.`);
    part.questions.forEach((question, index) => {
      const prefix = Array.from(text(question.answerPrefix, 20));
      const length = Number(question.answerLength);
      if (question.type !== 'short-answer' || prefix.length !== 1 || !Number.isInteger(length) || length <= 1 || length > 40) errors.push(`${label}, câu ${index + 1}: cần đúng một chữ cái đầu và độ dài đáp án từ 2 đến 40 ký tự.`);
      if (question.acceptedAnswers.some(answer => Array.from(answer).length !== length - prefix.length)) errors.push(`${label}, câu ${index + 1}: đáp án chỉ chứa phần học sinh phải nhập và phải có đúng ${Math.max(1, length - prefix.length)} ký tự, không gồm chữ cái đầu đã cho.`);
    });
  }
  if (partNumber === 7) {
    if (!text(part.passage, 40_000)) errors.push(`${label}: thiếu nội dung bài đọc, hướng dẫn và example dạng chữ.`);
    if (part.questions.some(question => question.type !== 'short-answer' || question.maxWords !== 1 || !Number.isInteger(question.displayNumber))) errors.push(`${label}: mỗi hàng phải có số in trên ảnh và ô điền đúng một từ.`);
  }
  if (partNumber === 8) {
    requireImage(part, 'ảnh đề hiển thị bên trái khu vực làm bài');
    if (part.questions.some(question => question.type !== 'short-answer' || !text(question.prompt, 500) || !Number.isInteger(question.displayNumber))) errors.push(`${label}: mỗi hàng phải có số, nhãn biểu mẫu và đáp án điền.`);
    if (part.questions.some(question => text(question.answerSuffix, 80))) errors.push(`${label}: chỉ dùng một vùng nhập với ký tự có sẵn ở đầu; không dùng ký tự phía sau.`);
  }
  if (partNumber === 9) {
    if (!text(part.passage, 20_000)) errors.push(`${label}: thiếu nội dung câu hỏi và gợi ý dạng chữ.`);
    const question = part.questions[0];
    if (part.questions.length !== 1 || question?.type !== 'long-writing') errors.push(`${label}: phải có đúng một bài viết.`);
    if (question) {
      if (question.points !== 10) errors.push(`${label}: bài viết phải có đúng 10 điểm.`);
      if (!Number.isInteger(question.minWords) || !Number.isInteger(question.maxWords) || Number(question.minWords) < 1 || Number(question.maxWords) < Number(question.minWords)) errors.push(`${label}: giáo viên phải cấu hình giới hạn từ tối thiểu và tối đa hợp lệ.`);
      const config = question.writingGrading;
      if (!config?.enabled || !['stali:gpt-5.6-sol', 'devquota:gpt-5.6-sol'].includes(config.providerId) || config.scoreScale !== 10 || !text(config.taskContext, 8_000) || !text(config.gradingInstructions, 8_000)) errors.push(`${label}: thiếu cấu hình chấm AI hợp lệ, ngữ cảnh đề hoặc hướng dẫn chấm.`);
    }
  }
}

function validateKetListeningPart(part: ExamPartContent, partIndex: number, errors: string[]) {
  const number = partIndex + 1;
  const label = `KET Listening Part ${number}`;
  const unit = examPartUnits(part)[0] || part;
  if (!part.questions.length) errors.push(`${label}: phải có ít nhất một câu chấm điểm.`);
  if (examPartUnits(part).length !== 1 || unit.interaction?.variant !== KET_LISTENING_VARIANTS[partIndex]) errors.push(`${label}: dạng bài không đúng cấu trúc KET Listening 5 Part.`);
  if (number === 1 || number === 3) {
    const example = unit.examples?.[0];
    if (example?.options !== undefined && (!Array.isArray(example.options) || example.options.length !== 3
      || example.options.map(option => text(option?.label, 20).toUpperCase()).sort().join('|') !== 'A|B|C'
      || example.options.some(option => !text(option?.text, 1_000) && !text(option?.imageAssetId, 180))
      || !/^[ABC]$/i.test(text(example.answer, 10)))) {
      errors.push(`${label}: example có lựa chọn phải đủ nội dung A/B/C và một nhãn đáp án đúng.`);
    }
  }
  if (number === 1) {
    if ((unit.examples || []).length !== 1) errors.push(`${label}: phải có đúng một example không chấm điểm.`);
    if (unit.questions.some(question => question.type !== 'single-choice' || question.options.length !== 3 || question.correctOptionIds.length !== 1)) errors.push(`${label}: mỗi câu phải có đúng ba lựa chọn A/B/C và một đáp án đúng.`);
    unit.questions.forEach((question, index) => {
      const questionLabel = `${label}, câu ${question.displayNumber || index + 1}`;
      if (question.imageLayout !== undefined) {
        const layout = record(question.imageLayout);
        const labels = layout.optionLabels;
        const valid = Object.keys(layout).every(key => key === 'kind' || key === 'optionLabels')
          && (layout.kind === 'shared' ? labels === undefined : layout.kind === 'options'
            && (labels === undefined || Array.isArray(labels) && labels.length >= 1 && labels.length <= 3
              && labels.every(value => typeof value === 'string' && /^[ABC]$/.test(value))
              && new Set(labels).size === labels.length));
        if (!valid) {
          errors.push(`${questionLabel}: bố cục ảnh không hợp lệ; chọn ảnh chung hoặc các nhãn ảnh A/B/C riêng.`);
          return;
        }
      }
      const layout = getKetListeningImageLayout(question);
      if (layout.kind === 'shared') {
        if (!text(question.imageAssetId, 180)) errors.push(`${questionLabel}: chưa có ảnh chung.`);
      } else if (layout.optionLabels?.some(optionLabel => !question.options.some(option => option.label === optionLabel && text(option.imageAssetId, 180)))) {
        errors.push(`${questionLabel}: chưa có đủ ảnh cho các lựa chọn ${layout.optionLabels.join('/')}.`);
      }
    });
  }
  if (number === 2) {
    if (!text(unit.imageAssetId, 180)) errors.push(`${label}: phải tải một ảnh đề hiển thị bên trái.`);
    if ((unit.examples || []).length !== 1) errors.push(`${label}: phải có đúng một example không chấm điểm.`);
    if (unit.questions.some(question => question.type !== 'short-answer' || question.acceptedAnswers.length < 1 || question.acceptedAnswers.some(answer => !/^[A-H]$/i.test(answer)))) errors.push(`${label}: mỗi đáp án phải là đúng một chữ A–H.`);
  }
  if (number === 3) {
    if ((unit.examples || []).length !== 1 || (unit.examples || []).some(example => !text(example.prompt, 2_000) || !text(example.answer, 1_000))) errors.push(`${label}: phải có đúng một example dạng text, không chấm điểm.`);
    if (unit.questions.some(question => !text(question.prompt, 8_000) || question.type !== 'single-choice' || question.options.length !== 3 || question.correctOptionIds.length !== 1)) errors.push(`${label}: mỗi câu phải có nội dung thoại, đúng ba lựa chọn A/B/C và một đáp án đúng.`);
  }
  if (number === 4 || number === 5) {
    if (!text(unit.passage, 20_000)) errors.push(`${label}: thiếu nội dung biểu mẫu và example dạng text hiển thị dưới tiêu đề chính.`);
    if (unit.questions.some(question => question.type !== 'short-answer' || !text(question.prompt, 500) || !Number.isInteger(question.displayNumber))) errors.push(`${label}: mỗi hàng phải có số in trên đề, nhãn và ô nhập đáp án.`);
    if (unit.questions.some(question => String(question.answerPrefix || '').length > 20 || String(question.answerSuffix || '').length > 80)) errors.push(`${label}: chữ/ký hiệu trước hoặc sau ô nhập vượt quá giới hạn cho phép.`);
  }
}

function validatePetListeningPart(part: ExamPartContent, partIndex: number, errors: string[]) {
  const number = partIndex + 1;
  const label = `PET Listening Part ${number}`;
  const unit = examPartUnits(part)[0] || part;
  if (!text(part.title, 240) || !text(part.instruction, 4_000)) errors.push(`${label}: thiếu tiêu đề hoặc hướng dẫn được chép từ đề nguồn.`);
  if (!part.questions.length) errors.push(`${label}: phải có ít nhất một câu chấm điểm.`);
  if (examPartUnits(part).length !== 1 || unit.interaction?.variant !== PET_LISTENING_VARIANTS[partIndex]) errors.push(`${label}: dạng bài không đúng cấu trúc PET Listening 4 Part.`);
  if (number === 1) {
    const example = unit.examples?.[0];
    const exampleOptions = example?.options || [];
    const croppedExample = exampleOptions.length === 3
      && exampleOptions.map(option => text(option.label, 20).toUpperCase()).join('|') === 'A|B|C'
      && exampleOptions.every(option => text(option.imageAssetId, 180));
    const legacyCombinedExample = text(example?.imageAssetId, 180);
    if ((unit.examples || []).length !== 1 || !text(example?.prompt, 2_000) || !/^[ABC]$/i.test(text(example?.answer, 10)) || (!croppedExample && !legacyCombinedExample)) {
      errors.push(`${label}: phải có đúng một example gồm câu hỏi, ba ảnh A/B/C đã crop (hoặc ảnh gộp của đề cũ) và đáp án A/B/C; example không chấm điểm.`);
    }
    if (unit.questions.some(question => question.type !== 'single-choice' || question.options.length !== 3 || question.correctOptionIds.length !== 1)) errors.push(`${label}: mỗi câu phải có đúng ba lựa chọn A/B/C và một đáp án đúng.`);
    if (unit.questions.some(question => question.options.some(option => !text(option.imageAssetId, 180)))) errors.push(`${label}: mỗi câu phải có đủ ba ảnh A/B/C đã crop hoặc tải lên.`);
  }
  if (number === 2) {
    if ((unit.examples || []).length) errors.push(`${label}: Part này không được có example.`);
    if (unit.questions.some(question => !text(question.prompt, 8_000) || question.type !== 'single-choice' || question.options.length !== 3 || question.correctOptionIds.length !== 1)) errors.push(`${label}: mỗi câu phải có nội dung, đúng ba lựa chọn A/B/C và một đáp án đúng.`);
  }
  if (number === 3) {
    if (!text(unit.passage, 20_000)) errors.push(`${label}: thiếu nội dung biểu mẫu/ghi chú và example in sẵn.`);
    if (unit.questions.some(question => question.type !== 'short-answer' || !text(question.prompt, 500) || !Number.isInteger(question.displayNumber))) errors.push(`${label}: mỗi hàng phải có số in trên đề, nhãn và ô nhập đáp án.`);
    if (unit.questions.some(question => String(question.answerPrefix || '').length > 20 || String(question.answerSuffix || '').length > 80)) errors.push(`${label}: chữ trước hoặc sau ô nhập vượt quá giới hạn cho phép.`);
  }
  if (number === 4) {
    if (unit.questions.some(question => question.type !== 'single-choice' || question.options.length !== 2 || question.correctOptionIds.length !== 1 || normalizeExamText(question.options[0]?.text) !== 'yes' || normalizeExamText(question.options[1]?.text) !== 'no')) {
      errors.push(`${label}: mỗi nhận định phải có đúng hai lựa chọn Yes/No và một đáp án đúng.`);
    }
  }
}

function validatePetReadingPart(part: ExamPartContent, partIndex: number, errors: string[]) {
  const partNumber = partIndex + 1;
  const label = `PET Reading Part ${partNumber}`;
  if (!part.questions.length) errors.push(`${label}: phải có ít nhất một câu chấm điểm.`);
  if (examPartUnits(part).length !== 1 || part.interaction?.variant !== PET_READING_VARIANTS[partIndex]) {
    errors.push(`${label}: dạng bài không đúng cấu trúc PET Reading 5 Part.`);
  }
  const requireChoices = (count: number, type: 'single-choice' | 'true-false' = 'single-choice') => {
    if (part.questions.some(question => question.type !== type || question.options.length !== count || question.correctOptionIds.length !== 1)) {
      errors.push(`${label}: mỗi câu phải có đúng ${count} lựa chọn và một đáp án đúng.`);
    }
  };
  const requireExample = (count: number) => {
    const example = part.examples?.[0];
    const options = example?.options || [];
    const expectedLabels = Array.from({ length: count }, (_, index) => String.fromCharCode(65 + index));
    const answer = normalizeExamText(example?.answer);
    if ((part.examples || []).length !== 1
      || !text(example?.prompt, 8_000)
      || options.length !== count
      || options.some((option, index) => normalizeExamText(option.label) !== normalizeExamText(expectedLabels[index]) || !text(option.text, 4_000))
      || !options.some(option => normalizeExamText(option.label) === answer)) {
      errors.push(`${label}: phải có đúng một example không chấm điểm, đủ ${count} lựa chọn và đáp án mẫu hợp lệ.`);
    }
  };
  if (partNumber === 1) {
    requireChoices(3);
    requireExample(3);
    if (part.questions.some(question => !text(question.context, 8_000) && !text(question.imageAssetId, 180))) {
      errors.push(`${label}: mỗi câu phải có nội dung notice/message để hiển thị trong khung mặc định.`);
    }
  }
  if (partNumber === 2) {
    requireChoices(8);
    const signatures = part.questions.map(question => question.options.map(option => `${text(option.label, 20).toUpperCase()}\u0000${text(option.text, 4_000)}`).join('\u0001'));
    if (new Set(signatures).size !== 1) errors.push(`${label}: mọi câu phải dùng chung đúng một ngân hàng lựa chọn A–H.`);
    const selectedIndexes = part.questions.map(question => question.options.findIndex(option => question.correctOptionIds.includes(option.id)));
    if (selectedIndexes.some(index => index < 0) || new Set(selectedIndexes).size !== selectedIndexes.length) errors.push(`${label}: mỗi người phải ánh xạ tới một lựa chọn A–H khác nhau.`);
  }
  if (partNumber === 3) {
    let passage: string | undefined;
    try { passage = parsePetReadingPart3Passage(part.passage); }
    catch (error) { errors.push(error instanceof Error ? error.message : `${label}: passage không hợp lệ.`); }
    if (!text(part.imageAssetId, 180) && !passage) errors.push(`${label}: cần văn bản hoặc ảnh bài đọc hiển thị bên trái.`);
    requireChoices(2, 'true-false');
    if (part.questions.some(question => question.options.map(option => text(option.text, 20).toLowerCase()).join('|') !== 'yes|no')) errors.push(`${label}: mỗi câu phải dùng đúng hai lựa chọn Yes/No.`);
  }
  if (partNumber === 4) {
    if (!text(part.passage, 40_000)) errors.push(`${label}: thiếu bài đọc hiển thị phía trên.`);
    requireChoices(4);
  }
  if (partNumber === 5) {
    if (!text(part.passage, 40_000)) errors.push(`${label}: thiếu bài đọc có các ô trống được đánh số.`);
    requireChoices(4);
    requireExample(4);
    const passage = part.passage || '';
    const expected = new Set(part.questions.map(question => question.displayNumber || question.number));
    const markers = [...passage.matchAll(/\[\[(\d+)\]\]/g)].map(match => Number(match[1]));
    if (markers.length !== expected.size || new Set(markers).size !== markers.length || markers.some(number => !expected.has(number)) || [...expected].some(number => !markers.includes(number))) {
      errors.push(`${label}: bài đọc phải có đúng một marker [[số câu]] cho mỗi câu và không có marker thừa.`);
    }
  }
}

function validateFceReadingPart(part: ExamPartContent, partIndex: number, errors: string[]) {
  const partNumber = partIndex + 1;
  const label = `FCE Reading Part ${partNumber}`;
  const expectedCount = FCE_READING_DEFAULT_COUNTS[partIndex];
  if (part.questions.length !== expectedCount) errors.push(`${label}: phải có đúng ${expectedCount} câu.`);
  if (examPartUnits(part).length !== 1 || part.interaction?.variant !== FCE_READING_VARIANTS[partIndex]) {
    errors.push(`${label}: dạng bài không đúng cấu trúc FCE Reading 3 Part.`);
  }
  if (!text(part.title, 240) || !text(part.instruction, 4_000)) errors.push(`${label}: thiếu tiêu đề hoặc hướng dẫn hiển thị.`);
  const optionCount = partNumber === 2 ? 8 : 4;
  if (part.questions.some(question => question.type !== 'single-choice' || question.options.length !== optionCount || question.correctOptionIds.length !== 1 || !text(question.prompt, 8_000))) {
    errors.push(`${label}: mỗi câu phải có nội dung, đúng ${optionCount} lựa chọn và một đáp án chính thức.`);
  }
  const expectedNumbers = Array.from({ length: expectedCount }, (_, index) => (partNumber === 1 ? 1 : partNumber === 2 ? 9 : 16) + index);
  if (part.questions.some((question, index) => (question.displayNumber || question.number) !== expectedNumbers[index])) {
    errors.push(`${label}: số câu phải đúng dải ${expectedNumbers[0]}–${expectedNumbers.at(-1)}.`);
  }
  if (partNumber === 1 && !text(part.passage, 40_000)) errors.push(`${label}: thiếu toàn bộ bài đọc.`);
  if (partNumber === 2) {
    if (!text(part.passage, 40_000)) errors.push(`${label}: thiếu bài đọc có bảy ô trống.`);
    const signatures = part.questions.map(question => question.options.map(option => `${text(option.label, 20).toUpperCase()}\u0000${text(option.text, 8_000)}`).join('\u0001'));
    if (new Set(signatures).size !== 1) errors.push(`${label}: mọi câu phải dùng chung đúng một ngân hàng đoạn A–H.`);
    const selectedIndexes = part.questions.map(question => question.options.findIndex(option => question.correctOptionIds.includes(option.id)));
    if (selectedIndexes.some(index => index < 0) || new Set(selectedIndexes).size !== selectedIndexes.length) errors.push(`${label}: bảy ô trống phải dùng bảy đáp án A–H khác nhau.`);
    const markers = [...(part.passage || '').matchAll(/\[\[(\d+)\]\]/g)].map(match => Number(match[1]));
    if (markers.length !== expectedNumbers.length || new Set(markers).size !== expectedNumbers.length || markers.some(number => !expectedNumbers.includes(number))) {
      errors.push(`${label}: bài đọc phải có đúng một marker [[9]] đến [[15]] cho từng ô trống và không có marker thừa.`);
    }
  }
  if (partNumber === 3) {
    let passage: string | undefined;
    try { passage = parseFceReadingPart3Passage(part.passage); }
    catch (error) { errors.push(error instanceof Error ? error.message : `${label}: passage không hợp lệ.`); }
    if (!text(part.imageAssetId, 180) && !passage) errors.push(`${label}: cần văn bản hoặc ảnh chứa bốn đoạn/người A–D hiển thị bên trái.`);
    const signatures = part.questions.map(question => question.options.map(option => `${text(option.label, 20).toUpperCase()}\u0000${text(option.text, 1_000)}`).join('\u0001'));
    if (new Set(signatures).size !== 1) errors.push(`${label}: mọi câu phải dùng chung đúng bốn nhãn A–D.`);
  }
}

function validateStandaloneWriting(content: ExamPaperContent, errors: string[]) {
  const part = content.parts?.[0];
  const question = part?.questions?.[0];
  if (content.templateVersion !== STANDALONE_WRITING_TEMPLATE_VERSION) {
    errors.push('Kho đề Writing phải dùng đúng cấu trúc Writing độc lập hiện hành.');
  }
  if (content.parts.length !== 1 || part?.part !== 1 || part?.questions?.length !== 1) {
    errors.push('Mỗi bộ đề Writing phải có đúng một bài viết.');
    return;
  }
  if (!text(content.topic, 240)) errors.push('Kho đề Writing: thiếu chủ đề.');
  if (!text(content.level, 120)) errors.push('Kho đề Writing: thiếu lớp.');
  if (!text(part.passage, 20_000)) errors.push('Kho đề Writing: thiếu nội dung đề/gợi ý hiển thị cho học sinh.');
  if (part.interaction?.family !== 'writing' || part.interaction?.variant !== 'standalone-ai-writing') {
    errors.push('Kho đề Writing: dạng bài phải là Writing có AI chấm.');
  }
  if (question?.type !== 'long-writing' || question?.points !== 10 || !text(question?.prompt, 8_000)) {
    errors.push('Kho đề Writing: bài viết phải có yêu cầu rõ ràng và đúng 10 điểm.');
    return;
  }
  if (!Number.isInteger(question.minWords) || !Number.isInteger(question.maxWords)
    || Number(question.minWords) < 1 || Number(question.maxWords) < Number(question.minWords)) {
    errors.push('Kho đề Writing: khoảng từ mục tiêu phải là hai số nguyên hợp lệ.');
  }
  const config = question.writingGrading;
  if (!config?.enabled
    || !['stali:gpt-5.6-sol', 'devquota:gpt-5.6-sol'].includes(config.providerId)
    || config.scoreScale !== 10
    || !text(config.taskContext, 8_000)
    || !text(config.gradingInstructions, 8_000)) {
    errors.push('Kho đề Writing: thiếu cấu hình AI, ngữ cảnh hoặc quy tắc chấm hợp lệ.');
  }
}

function validatePetWriting(content: ExamPaperContent, errors: string[]) {
  if (content.parts.length !== 3 || content.parts.some((part, index) => part.part !== index + 1 || part.questions.length !== [5, 1, 1][index])) {
    errors.push('PET Writing mới phải có đúng 3 Part theo thứ tự với số câu/task 5–1–1.');
    return;
  }
  content.parts.forEach((part, index) => {
    const label = `PET Writing Part ${index + 1}`;
    if (part.interaction?.variant !== PET_WRITING_VARIANTS[index]) errors.push(`${label}: dạng bài không đúng template PET Writing.`);
  });
  const first = content.parts[0];
  const workedExample = first.examples?.[0];
  if (first.examples?.length !== 1 || !text(workedExample?.prompt, 2_000) || !text(workedExample?.answer, 1_000) || !/_{2,}/.test(workedExample?.prompt || '')) {
    errors.push('PET Writing Part 1: cần đúng một example không chấm điểm, gồm câu viết lại có ____ và đáp án hiển thị.');
  }
  first.questions.forEach((question, index) => {
    const label = `PET Writing Part 1, câu ${index + 1}`;
    if (question.type !== 'short-answer' || question.points !== 1 || question.options.length || question.correctOptionIds.length) errors.push(`${label}: phải là câu điền đáp án 1 điểm.`);
    if (!text(question.context, 8_000) || !text(question.prompt, 8_000)) errors.push(`${label}: thiếu câu gốc hoặc câu viết lại.`);
    if (!question.acceptedAnswers.some(answer => normalizeExamText(answer))) errors.push(`${label}: chưa có đáp án được chấp nhận.`);
  });
  [content.parts[1], content.parts[2]].forEach((part, offset) => {
    const partNumber = offset + 2;
    const question = part.questions[0];
    const label = `PET Writing Part ${partNumber}`;
    if (question.type !== 'long-writing' || question.points !== 10 || !text(question.prompt, 8_000)) errors.push(`${label}: phải có đúng một bài viết 10 điểm và yêu cầu rõ ràng.`);
    if (!Number.isInteger(question.minWords) || !Number.isInteger(question.maxWords) || Number(question.minWords) < 1 || Number(question.maxWords) < Number(question.minWords)) errors.push(`${label}: khoảng từ mục tiêu không hợp lệ.`);
    const config = question.writingGrading;
    if (!config?.enabled || !['stali:gpt-5.6-sol', 'devquota:gpt-5.6-sol'].includes(config.providerId) || config.scoreScale !== 10 || !text(config.taskContext, 8_000) || !text(config.gradingInstructions, 8_000)) errors.push(`${label}: thiếu cấu hình AI, khung nội dung hoặc quy tắc chấm hợp lệ.`);
    if (partNumber === 2 && !text(part.passage, 20_000)) errors.push(`${label}: thiếu đề email hiển thị cho học sinh.`);
    if (partNumber === 3) {
      if (question.options.length !== 2 || question.options.some((option, optionIndex) => option.label !== String(optionIndex + 7) || !text(option.text, 8_000)) || new Set(question.options.map(option => option.id)).size !== 2) errors.push(`${label}: phải có đúng hai đề lựa chọn 7 và 8.`);
    } else if (question.options.length) errors.push(`${label}: email hướng dẫn không dùng lựa chọn đề.`);
  });
}

const LEGACY_PET_READING_PARTS: ExamPartDefinition[] = [5, 5, 5, 5, 6, 6].map((questionCount, index) => ({
  id: `part-${index + 1}`,
  displayName: `Part ${index + 1}`,
  title: `Legacy PET Reading Part ${index + 1}`,
  instruction: '',
  questionCount,
  defaultQuestionType: index === 1 || index === 3 ? 'matching' : index === 5 ? 'short-answer' : 'single-choice',
  allowedQuestionTypes: ['single-choice', 'multiple-choice', 'short-answer', 'true-false', 'true-false-not-given', 'yes-no-not-given', 'matching'],
}));

const LEGACY_PET_WRITING_PARTS: ExamPartDefinition[] = [1, 1].map((questionCount, index) => ({
  id: `part-${index + 1}`,
  displayName: `Part ${index + 1}`,
  title: `Legacy PET Writing Part ${index + 1}`,
  instruction: '',
  questionCount,
  defaultQuestionType: 'long-writing',
  allowedQuestionTypes: ['long-writing'],
  longWriting: true,
  minWords: 100,
  pointsPerQuestion: 20,
}));

export function validateExamPaperContent(content: ExamPaperContent) {
  content = normalizeFixedFceReadingContent(normalizeFixedPetListeningContent(normalizeFixedPetWritingContent(normalizeFixedPetReadingContent(normalizeFixedKetListeningContent(normalizeFixedKetReadingWritingContent(normalizeFixedFlyerReadingWritingContent(normalizeFixedFlyerListeningContent(content))))))));
  const errors: string[] = [];
  if (!content || typeof content !== 'object') return ['Nội dung đề không hợp lệ.'];
  if (!(EXAM_SUPPORTED_CONTENT_SCHEMA_VERSIONS as readonly number[]).includes(content.schemaVersion)) errors.push('Schema đề thi không được hỗ trợ.');
  const definition = getExamPaperDefinition(content.moduleId, content.paperId);
  if (!definition) return ['Module hoặc loại bài thi không được hỗ trợ.'];
  if (!text(content.title, 240)) errors.push('Thiếu tên bộ đề.');
  const dynamic = content.schemaVersion >= 2 && content.structureMode === 'dynamic';
  if (!Array.isArray(content.parts) || content.parts.length < 1 || content.parts.length > 20) return [...errors, 'Đề thi phải có từ 1 đến 20 Part/Section.'];
  if (content.moduleId === 'writing' && content.paperId === 'writing') {
    validateStandaloneWriting(content, errors);
  }
  if (isFixedPetWritingContent(content)) validatePetWriting(content, errors);
  if (content.moduleId === 'starter' && content.paperId === 'listening' && (content.parts.length !== 4 || content.parts.some((part, index) => part.part !== index + 1 || part.questions.length !== 5))) {
    errors.push('Starters Listening phải có đúng 4 Part theo thứ tự và mỗi Part đúng 5 câu.');
  }
  if (content.moduleId === 'starter' && content.paperId === 'reading-writing' && (content.parts.length !== 5 || content.parts.some((part, index) => part.part !== index + 1 || part.questions.length !== 5))) {
    errors.push('Starters Reading & Writing phải có đúng 5 Part theo thứ tự và mỗi Part đúng 5 câu.');
  }
  if (content.moduleId === 'flyer' && content.paperId === 'listening' && (content.parts.length !== 5 || content.parts.some((part, index) => part.part !== index + 1 || part.questions.length !== 5))) {
    errors.push('Flyers Listening phải có đúng 5 Part theo thứ tự và mỗi Part đúng 5 câu.');
  }
  if (content.moduleId === 'flyer' && content.paperId === 'reading-writing' && (content.parts.length !== 7 || content.parts.some((part, index) => part.part !== index + 1 || part.questions.length < 1))) {
    errors.push('Flyers Reading & Writing phải có đúng 7 Part theo thứ tự; mỗi Part lấy số câu chấm điểm từ đề gốc và phải có ít nhất một câu.');
  }
  if (isFixedKetReadingWritingContent(content) && (content.parts.length !== 9 || content.parts.some((part, index) => part.part !== index + 1 || part.questions.length < 1))) {
    errors.push('KET Reading & Writing mới phải có đúng 9 Part theo thứ tự và mỗi Part có ít nhất một câu; riêng Part 9 có đúng một bài viết 10 điểm.');
  }
  if (isFixedKetListeningContent(content) && (content.parts.length !== 5 || content.parts.some((part, index) => part.part !== index + 1 || part.questions.length < 1))) {
    errors.push('KET Listening mới phải có đúng 5 Part theo thứ tự và mỗi Part có ít nhất một câu chấm điểm.');
  }
  if (isFixedPetReadingContent(content) && (content.parts.length !== 5 || content.parts.some((part, index) => part.part !== index + 1 || part.questions.length < 1))) {
    errors.push('PET Reading mới phải có đúng 5 Part theo thứ tự và mỗi Part có ít nhất một câu chấm điểm.');
  }
  if (isFixedPetListeningContent(content) && (content.parts.length !== 4 || content.parts.some((part, index) => part.part !== index + 1 || part.questions.length < 1))) {
    errors.push('PET Listening mới phải có đúng 4 Part theo thứ tự và mỗi Part có ít nhất một câu chấm điểm.');
  }
  if (isFixedFceReadingContent(content) && (content.parts.length !== 3 || content.parts.some((part, index) => part.part !== index + 1 || part.questions.length !== FCE_READING_DEFAULT_COUNTS[index]))) {
    errors.push('FCE Reading phải có đúng 3 Part theo thứ tự với số câu 8–7–15.');
  }
  const legacyPetReading = content.moduleId === 'pet' && content.paperId === 'reading' && !isFixedPetReadingContent(content);
  const legacyPetWriting = content.moduleId === 'pet' && content.paperId === 'writing' && !isFixedPetWritingContent(content);
  if (!dynamic && !legacyPetReading && !legacyPetWriting && content.parts?.length !== definition.parts.length) {
    errors.push(`${definition.displayName} phải có đúng ${definition.parts.length} Part/Section.`);
    return errors;
  }

  const allIds = new Set<string>();
  let totalQuestions = 0;
  content.parts.forEach((part, partIndex) => {
    const partDefinition = (legacyPetReading ? LEGACY_PET_READING_PARTS[partIndex] : legacyPetWriting ? LEGACY_PET_WRITING_PARTS[partIndex] : definition.parts[partIndex]) || {
      id: `part-${partIndex + 1}`,
      displayName: `Part ${partIndex + 1}`,
      title: part?.title || `Part ${partIndex + 1}`,
      instruction: '',
      questionCount: part?.questions?.length || 0,
      questionCountFlexible: true,
      defaultQuestionType: part?.questions?.[0]?.type || 'short-answer',
      allowedQuestionTypes: ['single-choice', 'multiple-choice', 'short-answer', 'true-false', 'true-false-not-given', 'yes-no-not-given', 'matching'],
    } satisfies ExamPartDefinition;
    if (!part || part.part !== partIndex + 1) errors.push(`Part ${partIndex + 1} không đúng thứ tự.`);
    if (!text(part?.title, 240)) errors.push(`Part ${partIndex + 1}: thiếu tiêu đề.`);
    if (supportsReadingExplanations(content) && Array.isArray(part?.questions)) {
      part.questions.forEach((question, index) => {
        if (!question || !isReadingExplanationQuestion(content, question)) return;
        try { parseReadingExplanation(question.explanation); }
        catch (error) { errors.push(`Part ${partIndex + 1}, câu ${index + 1}: ${error instanceof Error ? error.message : 'Giải thích đáp án không hợp lệ.'}`); }
      });
    }
    if (content.moduleId === 'starter' && content.paperId === 'listening' && partIndex === 2 && !text(part?.imageAssetId, 180)) {
      errors.push('Part 3: phải tải ảnh hiển thị chung cho học sinh, tách biệt với ảnh nguồn crop đáp án.');
    }
    if (content.moduleId === 'starter' && content.paperId === 'listening' && partIndex === 1) {
      const unit = examPartUnits(part)[0] || part;
      if (splitStarterPart2ExampleLines(unit.passage).length !== 2) {
        errors.push('Starters Listening Part 2: phải nhập đủ đúng 2 example không chấm điểm, mỗi example một dòng.');
      }
    }
    if (isYoungListeningPart2(content, part?.part) && Array.isArray(part?.questions)) {
      part.questions.forEach((question, index) => {
        try { parseYoungListeningAffixes(question, { allowLegacyEmptyHints: true }); }
        catch (error) { errors.push(`Part 2, câu ${index + 1}: ${error instanceof Error ? error.message : 'Chữ in sẵn không hợp lệ.'}`); }
        if (question.type === 'short-answer') {
          try {
            const variants = parseListeningPart2InputVariants(question.inputAnswerVariants);
            if (variants?.length && !question.acceptedAnswers?.some(answer => normalizeExamText(answer))) errors.push(`Part 2, câu ${index + 1}: inputAnswerVariants cần đáp án gốc.`);
          } catch (error) { errors.push(`Part 2, câu ${index + 1}: ${error instanceof Error ? error.message : 'Cách nhập tương đương không hợp lệ.'}`); }
        }
      });
    }
    if (content.moduleId === 'starter' && content.paperId === 'reading-writing') {
      validateStarterReadingWritingPart(part, partIndex, errors);
    }
    if (content.moduleId === 'flyer' && content.paperId === 'reading-writing') {
      validateFlyerReadingWritingPart(part, partIndex, errors);
    }
    if (isFixedKetReadingWritingContent(content)) {
      validateKetReadingWritingPart(part, partIndex, errors);
    }
    if (isFixedKetListeningContent(content)) {
      validateKetListeningPart(part, partIndex, errors);
    }
    if (isFixedPetReadingContent(content)) {
      validatePetReadingPart(part, partIndex, errors);
    }
    if (isFixedPetListeningContent(content)) {
      validatePetListeningPart(part, partIndex, errors);
    }
    if (isFixedFceReadingContent(content)) {
      validateFceReadingPart(part, partIndex, errors);
    }
    if (content.moduleId === 'flyer' && content.paperId === 'listening') {
      const units = examPartUnits(part);
      if (partIndex === 0) {
        const unit = units[0] || part;
        const layout = unit.interactionLayout?.kind === 'flyer-name-placement-v1' ? unit.interactionLayout : undefined;
        if (!text(part.imageAssetId, 180)) errors.push('Flyers Listening Part 1: phải tải ảnh scene.');
        if (!layout || layout.targets.length !== 5 || layout.targets.some(target => target.geometryConfirmedByTeacher !== true || !validInteractionRegion(target.region) || target.region.shape !== 'rect' || Math.abs(target.region.width - FLYER_NAME_REGION_WIDTH) > .001 || Math.abs(target.region.height - FLYER_NAME_REGION_HEIGHT) > .001)) errors.push('Flyers Listening Part 1: cần đúng năm vùng chữ nhật cố định 1–5 từ JSON hoặc đã được giáo viên di chuyển vào vị trí đúng.');
        if (!layout || new Set(layout.targets.map(target => target.questionId)).size !== 5 || layout.targets.some(target => !unit.questions.some(question => question.id === target.questionId))) errors.push('Flyers Listening Part 1: năm vùng chưa ánh xạ đúng năm câu.');
        const optionSignatures = unit.questions.map(question => question.options.map(option => option.id).join('|'));
        if (unit.questions.length !== 5 || unit.questions.some(question => question.options.length !== 6) || new Set(optionSignatures).size !== 1) errors.push('Flyers Listening Part 1: cần đúng sáu thẻ tên dùng chung cho năm câu.');
        const officialNames = unit.questions.flatMap(question => question.correctOptionIds || []);
        if (officialNames.length !== 5 || new Set(officialNames).size !== 5) errors.push('Flyers Listening Part 1: năm đáp án tên phải là ánh xạ một-một và chừa đúng một tên nhiễu.');
        if ((unit.examples || part.examples || []).length !== 1) errors.push('Flyers Listening Part 1: phải có đúng một example không chấm điểm.');
      }
      if (partIndex === 1) {
        const unit = units[0] || part;
        if (units.length !== 1 || unit.interaction?.family !== 'text-entry' || unit.interaction.variant !== 'single-input') errors.push('Flyers Listening Part 2: phải dùng đúng một dạng Movers Listening Part 2 (short-answer/single-input).');
        if (unit.questions.some(question => question.type !== 'short-answer' || question.options.length > 0 || question.correctOptionIds.length > 0)) errors.push('Flyers Listening Part 2: năm câu chỉ được là điền từ/số, không có lựa chọn.');
      }
      if (partIndex === 2) {
        const unit = units[0] || part;
        const middleImage = unit.readingScenes?.[0]?.imageAssetId || part.readingScenes?.[0]?.imageAssetId;
        if (!text(part.imageAssetId, 180)) errors.push('Flyers Listening Part 3: phải tải ảnh lựa chọn A-H bên trái.');
        if (!text(middleImage, 180)) errors.push('Flyers Listening Part 3: phải tải ảnh người/tên ở giữa.');
        if ((unit.examples || part.examples || []).length !== 1) errors.push('Flyers Listening Part 3: phải có đúng một example không chấm điểm.');
        if (unit.questions.some(question => question.type !== 'short-answer' || question.acceptedAnswers.some(answer => !/^[A-H]$/i.test(answer)))) errors.push('Flyers Listening Part 3: mỗi đáp án phải là đúng một chữ A-H.');
      }
      if (partIndex === 3) {
        const unit = units.find(item => item.interaction?.variant === 'image-options') || units[0] || part;
        const displayImage = unit.readingScenes?.[0]?.imageAssetId || part.readingScenes?.[0]?.imageAssetId;
        if (!text(displayImage, 180)) errors.push('Flyers Listening Part 4: phải tải ảnh hiển thị chung cho học sinh, tách biệt với ảnh nguồn crop đáp án.');
        if (unit.questions.some(question => question.options.length !== 3 || question.options.some(option => !text(option.imageAssetId, 180)))) errors.push('Flyers Listening Part 4: mỗi câu cần đúng ba ảnh lựa chọn A/B/C.');
      }
      if (partIndex === 4) {
        const colourUnits = units.filter(unit => unit.interactionLayout?.kind === 'starter-scene-colour-v1');
        const drawUnits = units.filter(unit => unit.interactionLayout?.kind === 'scene-draw-v1');
        const represented = [...colourUnits.flatMap(unit => unit.interactionLayout?.kind === 'starter-scene-colour-v1' ? unit.interactionLayout.targets.map(target => target.questionId) : []), ...drawUnits.flatMap(unit => unit.interactionLayout?.kind === 'scene-draw-v1' ? unit.interactionLayout.targets.map(target => target.questionId) : [])];
        if (!text(part.imageAssetId, 180)) errors.push('Flyers Listening Part 5: phải tải ảnh scene Colour + Draw.');
        if (represented.length !== 5 || new Set(represented).size !== 5) errors.push('Flyers Listening Part 5: năm câu phải được ánh xạ đúng một lần vào Colour hoặc Draw.');
        if (colourUnits.some(unit => unit.interactionLayout?.kind === 'starter-scene-colour-v1' && unit.interactionLayout.targets.some(target => target.geometryConfirmedByTeacher !== true || !validInteractionRegion(target.region)))) errors.push('Flyers Listening Part 5: giáo viên chưa xác nhận đủ vùng tô màu.');
        if (drawUnits.some(unit => unit.interactionLayout?.kind === 'scene-draw-v1' && unit.interactionLayout.targets.some(target => target.geometryConfirmedByTeacher !== true || !validInteractionRegion(target.targetRegion) || !text(target.tokenAssetId, 180)))) errors.push('Flyers Listening Part 5: mỗi câu Draw cần ảnh PNG và vùng đặt đã xác nhận.');
      }
    }
    if (dynamic) {
      totalQuestions += part?.questions?.length || 0;
      const blocks = part?.blocks || [];
      if (!blocks.length) errors.push(`Part ${partIndex + 1}: schema động phải có ít nhất một block.`);
      const referencedIds = blocks.flatMap(block => block.questionIds || []);
      const canonicalIds = (part?.questions || []).map(question => question.id);
      if (new Set(blocks.map(block => block.id)).size !== blocks.length || blocks.some((block, index) => !block.id || block.block !== index + 1)) errors.push(`Part ${partIndex + 1}: block bị thiếu/trùng ID hoặc sai thứ tự.`);
      if (referencedIds.length !== canonicalIds.length || new Set(referencedIds).size !== canonicalIds.length || canonicalIds.some(id => !referencedIds.includes(id))) errors.push(`Part ${partIndex + 1}: questionIds của blocks phải phủ đúng mỗi câu một lần.`);
      if (content.paperId === 'listening' && !text(part.audioAssetId, 180) && !blocks.some(block => text(block.audioAssetId, 180))) errors.push(`Part ${partIndex + 1}: phải gắn audio ở Part hoặc ít nhất một dạng bài.`);
      examPartUnits(part).forEach((unit, blockIndex) => validateDynamicUnit(unit, partIndex, blockIndex, allIds, errors));
      return;
    }
    if (partDefinition.requiresAudio && !text(part?.audioAssetId, 180)) {
      errors.push(`Part ${partIndex + 1}: phải chọn audio từ thư viện media.`);
    }
    if (!partDefinition.questionCountFlexible && part?.questions?.length !== partDefinition.questionCount) {
      errors.push(`Part ${partIndex + 1}: phải có đúng ${partDefinition.questionCount} câu.`);
    }
    totalQuestions += part?.questions?.length || 0;

    if (content.moduleId === 'starter' && content.paperId === 'listening') {
      if (part?.interactionLayout?.kind === 'starter-image-matching-v1') {
        if (!text(part.imageAssetId, 180)) errors.push(`Part ${partIndex + 1}: phải chọn ảnh scene để nối hình.`);
        const leftItems = part.interactionLayout.leftItems || [];
        const rightItems = part.interactionLayout.rightItems || [];
        const items = [...leftItems, ...rightItems];
        if (leftItems.length !== partDefinition.questionCount + 2 || rightItems.length !== partDefinition.questionCount + 2) errors.push(`Part ${partIndex + 1}: cần đúng 7 hình mỗi nhóm cho 5 câu, example và distractor.`);
        const scoredQuestionIds = leftItems.map(item => item.questionId).filter(Boolean);
        if (scoredQuestionIds.length !== partDefinition.questionCount || new Set(scoredQuestionIds).size !== partDefinition.questionCount) errors.push(`Part ${partIndex + 1}: năm hình được chấm chưa ánh xạ đúng năm câu.`);
        const example = part.interactionLayout.exampleMapping;
        if (!example || !leftItems.some(item => item.id === example.leftItemId && !item.questionId) || !rightItems.some(item => item.id === example.rightItemId)) errors.push(`Part ${partIndex + 1}: example matching không hợp lệ.`);
        const officialRightIds = (part.questions || []).flatMap(question => question.correctOptionIds || []);
        if (officialRightIds.length !== partDefinition.questionCount || new Set(officialRightIds).size !== partDefinition.questionCount || (example && officialRightIds.includes(example.rightItemId))) {
          errors.push(`Part ${partIndex + 1}: năm đáp án matching phải là ánh xạ một-một, không dùng lại hình example.`);
        }
        if (items.some(item => item.geometryConfirmedByTeacher !== true || !validInteractionRegion(item.region))) {
          errors.push(`Part ${partIndex + 1}: giáo viên chưa xác nhận đầy đủ vùng/điểm neo matching trên ảnh.`);
        }
      }
      if (part?.interactionLayout?.kind === 'starter-image-matching-v2') {
        if (!text(part.imageAssetId, 180)) errors.push(`Part ${partIndex + 1}: phải chọn ảnh scene để nối hình.`);
        const sourceNodes = part.interactionLayout.sourceNodes || [];
        const targetNodes = part.interactionLayout.targetNodes || [];
        const nodes = [...sourceNodes, ...targetNodes];
        const sourceIds = new Set(sourceNodes.map(node => node.id));
        const targetIds = new Set(targetNodes.map(node => node.id));
        const sourceLabels = new Set(sourceNodes.map(node => normalizeExamText(node.label)));
        const targetLabels = new Set(targetNodes.map(node => normalizeExamText(node.label)));
        if (sourceNodes.length !== partDefinition.questionCount + 2 || targetNodes.length !== partDefinition.questionCount + 2) errors.push(`Part ${partIndex + 1}: cần đúng 7 node mỗi nhóm cho 5 câu, example và distractor.`);
        if (sourceIds.size !== sourceNodes.length || targetIds.size !== targetNodes.length || new Set(nodes.map(node => node.id)).size !== nodes.length || sourceLabels.size !== sourceNodes.length || targetLabels.size !== targetNodes.length || nodes.some(node => !text(node.id, 180) || !text(node.label, 240))) errors.push(`Part ${partIndex + 1}: node matching bị thiếu hoặc trùng ID/label.`);
        const scoredSourceIds = (part.questions || []).map(question => question.interactionSourceNodeId).filter(Boolean) as string[];
        if (scoredSourceIds.length !== partDefinition.questionCount || new Set(scoredSourceIds).size !== partDefinition.questionCount || scoredSourceIds.some(id => !sourceIds.has(id))) errors.push(`Part ${partIndex + 1}: năm node nguồn được chấm chưa ánh xạ đúng năm câu.`);
        const example = part.interactionLayout.exampleConnection;
        if (!example || !sourceIds.has(example.sourceNodeId) || !targetIds.has(example.targetNodeId) || scoredSourceIds.includes(example.sourceNodeId)) errors.push(`Part ${partIndex + 1}: example matching không hợp lệ.`);
        const officialTargetIds = (part.questions || []).flatMap(question => question.correctOptionIds || []);
        if (officialTargetIds.length !== partDefinition.questionCount || new Set(officialTargetIds).size !== partDefinition.questionCount || officialTargetIds.some(id => !targetIds.has(id)) || (example && officialTargetIds.includes(example.targetNodeId))) {
          errors.push(`Part ${partIndex + 1}: năm đáp án matching phải là ánh xạ một-một, không dùng lại node example.`);
        }
        if (part.interactionLayout.maxConnections !== partDefinition.questionCount) errors.push(`Part ${partIndex + 1}: số đường nối tối đa phải là ${partDefinition.questionCount}.`);
        if (nodes.some(node => node.geometryConfirmedByTeacher !== true || !validInteractionRegion(node.hitRegion) || !validMatchingAnchor(node.anchor, node.hitRegion))) {
          errors.push(`Part ${partIndex + 1}: giáo viên chưa xác nhận đầy đủ hitbox/điểm neo matching trên ảnh.`);
        }
      }
      if (part?.interaction?.variant === 'image-options') {
        if ((part.questions || []).some(question => question.options.length !== 3)) errors.push(`Part ${partIndex + 1}: mỗi câu chọn hình phải có đúng ba lựa chọn A/B/C.`);
        const missingImages = (part.questions || []).some(question => question.options.some(option => !text(option.imageAssetId, 180)));
        if (missingImages) errors.push(`Part ${partIndex + 1}: phải gắn hoặc crop ảnh cho mọi lựa chọn A/B/C.`);
      }
      if (part?.interactionLayout?.kind === 'starter-scene-colour-v1') {
        if (!text(part.imageAssetId, 180)) errors.push(`Part ${partIndex + 1}: phải chọn ảnh scene để tô màu.`);
        if (part.interactionLayout.targets.length !== partDefinition.questionCount) errors.push(`Part ${partIndex + 1}: thiếu đối tượng tô màu.`);
        if (part.interactionLayout.targets.some(target => target.geometryConfirmedByTeacher !== true || !validInteractionRegion(target.region))) {
          errors.push(`Part ${partIndex + 1}: giáo viên chưa khoanh và xác nhận đầy đủ mask tô màu.`);
        }
      }
    }

    (part?.questions || []).forEach((question, questionIndex) => {
      const label = `Part ${partIndex + 1}, câu ${questionIndex + 1}`;
      if (!question?.id || allIds.has(question.id)) errors.push(`${label}: ID câu hỏi bị thiếu hoặc trùng.`);
      else allIds.add(question.id);
      if (!partDefinition.allowedQuestionTypes.includes(question.type)) errors.push(`${label}: dạng câu hỏi không phù hợp Part này.`);
      if (!text(question.prompt, 8_000) && !(isFixedKetReadingWritingContent(content) && part.part === 7)) errors.push(`${label}: thiếu nội dung câu hỏi.`);
      if (!Number.isFinite(question.points) || question.points <= 0 || question.points > 100) errors.push(`${label}: điểm tối đa không hợp lệ.`);
      if (question.type === 'long-writing') {
        if (!text(question.rubric, 8_000)) errors.push(`${label}: thiếu rubric để giáo viên chấm.`);
        return;
      }
      if (!objectiveTypes.has(question.type)) return;
      if (['single-choice', 'multiple-choice', 'true-false', 'true-false-not-given', 'yes-no-not-given', 'matching'].includes(question.type)) {
        if (question.options.length < 2) errors.push(`${label}: cần ít nhất hai lựa chọn.`);
        const optionIds = new Set(question.options.map(option => option.id));
        if (optionIds.size !== question.options.length || optionIds.has('')) errors.push(`${label}: ID lựa chọn bị thiếu hoặc trùng.`);
        if (!question.correctOptionIds.length) errors.push(`${label}: giáo viên chưa xác nhận đáp án đúng.`);
        if (question.correctOptionIds.some(id => !optionIds.has(id))) errors.push(`${label}: đáp án đúng không thuộc danh sách lựa chọn.`);
        if (question.type !== 'multiple-choice' && question.correctOptionIds.length !== 1) errors.push(`${label}: phải có đúng một đáp án đúng.`);
      } else if (!question.acceptedAnswers.some(answer => normalizeExamText(answer))) {
        errors.push(`${label}: giáo viên chưa nhập đáp án được chấp nhận.`);
      }
    });
  });

  if (!dynamic && definition.flexiblePartDistribution && totalQuestions !== definition.totalQuestionCount) {
    errors.push(`${definition.displayName} phải có đúng ${definition.totalQuestionCount} câu trên toàn bài.`);
  }
  return errors;
}

export function sanitizeExamContentForStudent(content: ExamPaperContent): ExamPaperContent {
  return {
    ...structuredClone(content),
    parts: content.parts.map(part => {
      const studentColourPalette = starterStudentColourPalette(part);
      const sourceUnit = examPartUnits(part)[0] || part;
      const completeStarterReadingPart1Crops = content.moduleId === 'starter' && content.paperId === 'reading-writing' && part.part === 1
        && (sourceUnit.examples || []).length === 2
        && (sourceUnit.examples || []).every(example => text(example.imageAssetId, 180))
        && sourceUnit.questions.every(question => text(question.imageAssetId, 180));
      const completeStarterReadingPart3Crops = content.moduleId === 'starter' && content.paperId === 'reading-writing' && part.part === 3
        && (sourceUnit.examples || []).length === 1
        && (sourceUnit.examples || []).every(example => text(example.imageAssetId, 180) && text(example.secondaryImageAssetId, 180))
        && sourceUnit.questions.every(question => text(question.imageAssetId, 180) && text(question.secondaryImageAssetId, 180));
      const matchingQuestionIds = new Set([
        ...((part.interactionLayout?.kind === 'starter-image-matching-v1' || part.interactionLayout?.kind === 'starter-image-matching-v2') ? part.questions.map(question => question.id) : []),
        ...(part.blocks || []).flatMap(block => block.interactionLayout?.kind === 'starter-image-matching-v1' || block.interactionLayout?.kind === 'starter-image-matching-v2' ? block.questionIds : []),
      ]);
      const safePart: any = {
        ...structuredClone(part),
        questions: part.questions.map((question, questionIndex) => {
        const safe: any = structuredClone(question);
        delete safe.correctOptionIds;
        delete safe.acceptedAnswers;
        delete safe.inputAnswerVariants;
        delete safe.explanation;
        delete safe.modelAnswer;
        delete safe.writingGrading;
        delete safe.interactionSourceNodeId;
        if (isFixedKetListeningContent(content) && part.part === 1) {
          const layout = getKetListeningImageLayout(question);
          if (layout.kind === 'options') {
            delete safe.imageAssetId;
            delete safe.imageUrl;
          }
          safe.options = safe.options.map((option: ExamQuestion['options'][number]) => {
            if (layout.kind === 'options' && layout.optionLabels?.includes(option.label)) return option;
            const { imageAssetId: _asset, imageUrl: _url, ...publicOption } = option;
            return publicOption;
          });
          // Keep the inferred layout explicit after removing dormant media.
          safe.imageLayout = layout;
        }
        if (matchingQuestionIds.has(question.id)) safe.prompt = `Đường nối ${questionIndex + 1}`;
        if (question.type !== 'long-writing') delete safe.rubric;
        return safe;
      }),
      };
      // The transcript is review-only content. Never expose it in the playable
      // payload, even when the paper allows answers to be reviewed later.
      delete safePart.audioTranscript;
      if (completeStarterReadingPart1Crops || completeStarterReadingPart3Crops) {
        delete safePart.imageAssetId;
        delete safePart.imageUrl;
      }
      if (content.moduleId === 'flyer' && content.paperId === 'listening' && part.part === 4) {
        delete safePart.imageAssetId;
        delete safePart.imageUrl;
      }
      if (isFixedKetListeningContent(content) && part.part === 1) {
        // Part 1's page image is authoring-only crop material. Students receive
        // only the active shared/option assets selected for each question.
        delete safePart.imageAssetId;
        delete safePart.imageUrl;
      }
      if (isFixedPetListeningContent(content) && part.part === 1) {
        // The full scanned page is teacher-only crop material. Students receive
        // only the worked-example image and derived A/B/C option assets.
        delete safePart.imageAssetId;
        delete safePart.imageUrl;
      }
      if (content.moduleId === 'flyer' && content.paperId === 'reading-writing' && part.part === 6) {
        delete safePart.readingScenes;
      }
      if (safePart.interactionLayout?.kind === 'starter-image-matching-v1') {
        safePart.interactionLayout.leftItems = safePart.interactionLayout.leftItems.map((item: Record<string, unknown>) => {
          const safeItem = { ...item };
          delete safeItem.questionId;
          return safeItem;
        });
      }
      if (safePart.interactionLayout?.kind === 'starter-scene-colour-v1') {
        safePart.interactionLayout.studentPalette = studentColourPalette;
      }
      if (safePart.interactionLayout?.kind === 'scene-draw-v1') {
        safePart.interactionLayout.targets = safePart.interactionLayout.targets.map((target: Record<string, unknown>) => {
          const safeTarget = { ...target };
          delete safeTarget.targetRegion;
          delete safeTarget.geometryConfirmedByTeacher;
          return safeTarget;
        });
      }
      if (Array.isArray(safePart.blocks)) {
        safePart.blocks = safePart.blocks.map((block: Record<string, any>, blockIndex: number) => {
          const safeBlock = { ...block };
          delete safeBlock.geometryHints;
          if (blockIndex === 0 && (completeStarterReadingPart1Crops || completeStarterReadingPart3Crops)) {
            delete safeBlock.imageAssetId;
            delete safeBlock.imageUrl;
          }
          if (content.moduleId === 'starter' && content.paperId === 'listening' && part.part === 3 && safeBlock.interaction?.variant === 'image-options') {
            delete safeBlock.imageAssetId;
            delete safeBlock.imageUrl;
          }
          if (content.moduleId === 'flyer' && content.paperId === 'listening' && part.part === 4 && safeBlock.interaction?.variant === 'image-options') {
            delete safeBlock.imageAssetId;
            delete safeBlock.imageUrl;
          }
          if (safeBlock.interactionLayout?.kind === 'starter-image-matching-v1') {
            safeBlock.interactionLayout = {
              ...safeBlock.interactionLayout,
              leftItems: safeBlock.interactionLayout.leftItems.map((item: Record<string, unknown>) => {
                const safeItem = { ...item };
                delete safeItem.questionId;
                return safeItem;
              }),
            };
          }
          if (safeBlock.interactionLayout?.kind === 'starter-scene-colour-v1') {
            safeBlock.interactionLayout = {
              ...safeBlock.interactionLayout,
              studentPalette: studentColourPalette,
            };
          }
          if (safeBlock.interactionLayout?.kind === 'scene-draw-v1') {
            safeBlock.interactionLayout = {
              ...safeBlock.interactionLayout,
              targets: safeBlock.interactionLayout.targets.map((target: Record<string, unknown>) => {
                const safeTarget = { ...target };
                delete safeTarget.targetRegion;
                delete safeTarget.geometryConfirmedByTeacher;
                return safeTarget;
              }),
            };
          }
          return safeBlock;
        });
      }
      return safePart;
    }),
  } as ExamPaperContent;
}

export function sanitizeExamAnswers(raw: unknown, content: ExamPaperContent): ExamAnswers {
  const input = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  const v2MatchingQuestionIds = new Set(content.parts.flatMap(part => examPartUnits(part).flatMap(unit => unit.interactionLayout?.kind === 'starter-image-matching-v2' ? unit.questions.map(question => question.id) : [])));
  const drawTargets = new Map(content.parts.flatMap(part => examPartUnits(part).flatMap(unit => unit.interactionLayout?.kind === 'scene-draw-v1'
    ? unit.interactionLayout.targets.map(target => [target.questionId, target] as const)
    : [])));
  const allowed = new Map(content.parts.flatMap(part => part.questions.map(question => [question.id, question])));
  const answers: ExamAnswers = {};
  for (const [questionId, question] of allowed) {
    if (v2MatchingQuestionIds.has(questionId) || drawTargets.has(questionId)) continue;
    const value = input[questionId];
    if (question.type === 'long-writing' && question.options.length === 2 && value && typeof value === 'object' && !Array.isArray(value)) {
      const submitted = record(value);
      const optionId = text(submitted.optionId, 180);
      const selected = question.options.find(option => option.id === optionId);
      if (selected) answers[questionId] = { optionId: selected.id, text: text(submitted.text, 20_000) };
      continue;
    }
    if (Array.isArray(value)) {
      answers[questionId] = [...new Set(value.filter(item => typeof item === 'string' || typeof item === 'number').map(item => text(item, 500)).filter(Boolean))].slice(0, 20);
    } else {
      answers[questionId] = text(value, question.type === 'long-writing' ? 20_000 : 4_000);
    }
  }
  for (const part of content.parts) {
    for (const unit of examPartUnits(part)) {
      const rawLayout = unit.interactionLayout;
      if (!rawLayout || (rawLayout.kind !== 'starter-image-matching-v1' && rawLayout.kind !== 'starter-image-matching-v2')) continue;
      const layout = starterMatchingModel(rawLayout);
      const responseKey = starterMatchingResponseKey(unit.id);
      const sourceIds = new Set(layout.sourceNodes.map(node => node.id));
      const targetIds = new Set(layout.targetNodes.map(node => node.id));
      const usedSources = new Set<string>();
      const usedTargets = new Set<string>();
      const connections = (Array.isArray(input[responseKey]) ? input[responseKey] : []).flatMap(value => {
        if (!isExamMatchingConnection(value)) return [];
        const sourceNodeId = text(value.sourceNodeId, 180);
        const targetNodeId = text(value.targetNodeId, 180);
        if (!sourceIds.has(sourceNodeId) || !targetIds.has(targetNodeId)
          || sourceNodeId === layout.exampleConnection?.sourceNodeId
          || targetNodeId === layout.exampleConnection?.targetNodeId
          || usedSources.has(sourceNodeId) || usedTargets.has(targetNodeId)) return [];
        usedSources.add(sourceNodeId);
        usedTargets.add(targetNodeId);
        return [{ sourceNodeId, targetNodeId }];
      }).slice(0, layout.maxConnections);
      answers[responseKey] = connections;
    }
  }
  for (const [questionId, target] of drawTargets) {
    const value = record(input[questionId]);
    const actionId = text(value.actionId, 180);
    const object = text(value.object, 120);
    const x = Number(value.x);
    const y = Number(value.y);
    if (actionId !== target.id
      || normalizeExamText(object) !== normalizeExamText(target.object)
      || !Number.isFinite(x) || !Number.isFinite(y)
      || x < 0 || x > 1 || y < 0 || y > 1) continue;
    answers[questionId] = { actionId: target.id, object: target.object, x, y };
  }
  return answers;
}

export function displayCorrectAnswer(question: ExamQuestion) {
  if (question.correctOptionIds.length) {
    const byId = new Map(question.options.map(option => [option.id, option.text]));
    return question.correctOptionIds.map(id => byId.get(id) || '').filter(Boolean);
  }
  return question.acceptedAnswers;
}
