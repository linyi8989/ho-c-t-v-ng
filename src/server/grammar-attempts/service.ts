import { grammarDisplayMode } from '../../lib/grammarPassages';
import { safeGrammarImage } from '../../lib/grammarImages';
import { grammarRewriteSnapshot } from '../../lib/grammarRearrange';
import { grammarReviewEnabled, passageAttemptSnapshot, updateBankAnswers } from '../grammar/passageExercises';
import { mixedAttemptSnapshot, updateMixedAnswers } from '../grammar/mixedExercises';

interface GrammarAttemptServiceOptions {
  repository: ReturnType<typeof import('./repository.js').createGrammarAttemptRepository>;
  lazySessionEnabled: boolean;
  gradingVersion: string | number;
  getClientRunCredentials: (payload: any) => { clientRunId: string; runSecret: string };
  getActor: (request: any) => Promise<any>;
  canOpenSet: (set: any, actor: any, request: any) => boolean;
  canAccessAttempt: (attempt: any, actor: any, set: any, request: any, review?: boolean) => boolean;
  canManageSet: (actor: any, set: any) => boolean;
  buildPreparedAttempt: (set: any, actor: any, payload: any, clientRunId: string, runSecret: string) => any;
  buildAttemptAnswer: (attempt: any, set: any, payload: any) => { answer: any; feedback: any };
  buildAnswerFeedback: (attempt: any, set: any, answer: any) => any;
  sanitizeAttempt: (attempt: any, includeReview: boolean, token?: string) => any;
  sanitizeAnswer: (answer: any, includeCorrect: boolean) => any;
  deterministicRunDocumentId: (namespace: string, parts: string[]) => string;
  getSetVersion: (set: any) => string;
  safeText: (value: any, maxLength: number) => string;
  makeId: (prefix: string) => string;
  fisherYates: (items: any[]) => any[];
  getQuestionType: (value: any, fallback?: any) => any;
  getLessonGradeClass: (set: any) => { classId: string; className: string };
  createSessionToken: () => string;
  hashSessionToken: (token: string) => string;
  normalizeTextAnswer: (value: any) => string;
  isTextAnswerCorrect: (answer: string, correct: string, accepted: string[]) => boolean;
  grammarAttemptToLeaderboardEvent: (attempt: any, set: any) => any;
  clearLeaderboardCache: () => void;
  now?: () => Date;
}

interface TimingLike { mark(label: string): void }

function grammarAttemptHttpError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

export function createGrammarAttemptService(options: GrammarAttemptServiceOptions) {
  const now = options.now || (() => new Date());
  const feedbackSet = (attempt: any, set: any) => grammarDisplayMode(attempt.displayMode) === 'standard'
    ? set : { ...set, showExplanationImmediately: attempt.reviewPolicySnapshot?.showExplanationImmediately === true };
  // Serialize read/modify/write for a run, including activation retries and submit.
  const answerQueues = new Map<string, Promise<unknown>>();
  const withAttemptLock = async <T>(id: string, action: () => Promise<T>): Promise<T> => {
    const previous = answerQueues.get(id) || Promise.resolve();
    const current = previous.catch(() => undefined).then(action);
    answerQueues.set(id, current);
    try { return await current; }
    finally { if (answerQueues.get(id) === current) answerQueues.delete(id); }
  };
  const saveBank = async (attempt: any, set: any, payload: any, token = '') => {
    const updated = updateBankAnswers(attempt, payload, now().toISOString());
    if (updated !== attempt) {
      const timestamp = now().toISOString();
      Object.assign(updated, { lastSavedAt: timestamp, updatedAt: timestamp });
      if (attempt.status === 'prepared') Object.assign(updated, { activatedAt: timestamp });
      await options.repository.saveAttempt(updated, set, false);
    }
    return { body: { attempt: options.sanitizeAttempt(updated, false, token), feedback: null } };
  };
  const saveMixed = async (attempt: any, set: any, payload: any, token = '') => {
    const result = updateMixedAnswers(attempt, payload, now().toISOString(), answerPayload => {
      const locked = attempt.reviewPolicySnapshot?.showExplanationImmediately
        ? (attempt.answers || []).find((answer: any) => answer.attemptQuestionId === answerPayload.attemptQuestionId)
        : null;
      if (locked) return { answer: locked, feedback: options.buildAnswerFeedback(attempt, feedbackSet(attempt, set), locked) };
      return options.buildAttemptAnswer(attempt, feedbackSet(attempt, set), answerPayload);
    });
    if (result.attempt !== attempt) {
      const timestamp = now().toISOString();
      Object.assign(result.attempt, { lastSavedAt: timestamp, updatedAt: timestamp });
      if (attempt.status === 'prepared') Object.assign(result.attempt, { activatedAt: timestamp });
      await options.repository.saveAttempt(result.attempt, set, false);
    }
    const feedback = result.answer
      ? options.buildAnswerFeedback(result.attempt, feedbackSet(result.attempt, set), result.answer)
      : null;
    return { body: {
      attempt: options.sanitizeAttempt(result.attempt, false, token),
      ...(result.answer ? { answer: options.sanitizeAnswer(result.answer, Boolean(feedback)) } : {}),
      feedback,
    } };
  };
  const sentenceDraftQuestion = (attempt: any, payload: any) => {
    if (payload.sentenceDraft !== true) return null;
    const question = (attempt.questions || []).find((item: any) => item.id === payload.attemptQuestionId);
    if (question?.questionType !== 'rewrite' || question.rewriteInput !== 'rearrange') throw grammarAttemptHttpError(400, 'Câu này không dùng tự lưu thẻ sắp xếp.');
    if (typeof payload.textAnswer !== 'string' || payload.textAnswer.length > 4000) throw grammarAttemptHttpError(400, 'Câu trả lời phải là văn bản tối đa 4.000 ký tự.');
    return question;
  };
  const saveSentenceDraft = async (attempt: any, set: any, payload: any, token = '') => {
    const question = sentenceDraftQuestion(attempt, payload);
    if (!question) throw grammarAttemptHttpError(400, 'Thiếu yêu cầu tự lưu câu sắp xếp.');
    if (attempt.status === 'completed') throw grammarAttemptHttpError(400, 'Bài đã nộp, không thể thay đổi đáp án.');
    const textAnswer = options.safeText(payload.textAnswer, 4000);
    const reveal = payload.revealSentenceFeedback === true, policy = feedbackSet(attempt, set);
    if (reveal && !policy.showExplanationImmediately) throw grammarAttemptHttpError(403, 'Bài này chưa bật giải thích sau từng câu.');
    if (reveal && !textAnswer) throw grammarAttemptHttpError(400, 'Vui lòng xếp câu trả lời trước khi xem đáp án.');
    const response = (updated: any) => ({
      attempt: options.sanitizeAttempt(updated, false, token),
      feedback: reveal ? options.buildAnswerFeedback(updated, policy, (updated.answers || []).find((item: any) => item.attemptQuestionId === question.id)) : null,
    });
    const previous = (attempt.answers || []).find((item: any) => item.attemptQuestionId === question.id);
    // Empty means unanswered. A blank frame must also clear a previously saved
    // answer, but must never activate an untouched prepared run.
    if ((!textAnswer && !previous) || previous?.textAnswer === textAnswer) return { body: response(attempt) };
    const answer = textAnswer ? options.buildAttemptAnswer(attempt, { ...set, showExplanationImmediately: false }, { ...payload, textAnswer }).answer : null;
    const answers = (attempt.answers || []).filter((item: any) => item.attemptQuestionId !== question.id);
    if (answer) answers.push(answer);
    const timestamp = now().toISOString(), prepared = attempt.status === 'prepared';
    const updated = { ...attempt, status: 'in_progress', answers, lastSavedAt: timestamp, updatedAt: timestamp, ...(prepared ? { activatedAt: timestamp } : {}) };
    await options.repository.saveAttempt(updated, set, false);
    return { ...(prepared ? { status: 201 } : {}), body: response(updated) };
  };
  const actorOrThrow = async (request: any, message: string, timing?: TimingLike) => {
    const actor = await options.getActor(request);
    timing?.mark('identity');
    if (!actor) throw grammarAttemptHttpError(401, message);
    return actor;
  };
  const setOrThrow = async (id: string, message: string, timing?: TimingLike) => {
    const set = await options.repository.getSet(id);
    timing?.mark('set_read');
    if (!set) throw grammarAttemptHttpError(404, message);
    return set;
  };
  const attemptOrThrow = async (id: string, timing?: TimingLike) => {
    const attempt = await options.repository.getAttempt(id);
    timing?.mark('attempt_read');
    if (!attempt) throw grammarAttemptHttpError(404, 'Lượt làm bài không tồn tại.');
    return attempt;
  };
  const assertAttemptLimit = async (set: any, actor: any, timing?: TimingLike, ascii = false) => {
    const maxAttempts = Math.max(1, Number(set.maxAttempts || 1));
    const actorField = actor.isGuest ? 'guestId' : 'userId';
    const count = await options.repository.countCompletedAttempts(set.id, actorField, actor.id, maxAttempts);
    timing?.mark('attempt_limit');
    if (count >= maxAttempts) {
      throw grammarAttemptHttpError(403, ascii
        ? 'Ban da het so lan lam bai duoc phep.'
        : 'Bạn đã hết số lần làm bài được phép.');
    }
  };

  const prepareAttempt = async (request: any, timing?: TimingLike) => {
    if (!options.lazySessionEnabled) throw grammarAttemptHttpError(404, 'Lazy session v3 is disabled.');
    const credentials = options.getClientRunCredentials(request.body || {});
    const actor = await actorOrThrow(request, 'Vui long nhap ten hoc sinh de luyen ngu phap.', timing);
    const set = await setOrThrow(request.params.id, 'Bai ngu phap khong ton tai.', timing);
    if (!options.canOpenSet(set, actor, request)) {
      throw grammarAttemptHttpError(403, 'Ban khong co quyen lam bai nay.');
    }
    if (request.body?.resume === true) {
      const id = options.deterministicRunDocumentId('grammar-attempt-v2', [actor.id, set.id, credentials.clientRunId]);
      const existing = await options.repository.getAttempt(id);
      if (existing && grammarDisplayMode(existing.displayMode) !== 'standard') {
        if (!options.canAccessAttempt(existing, actor, set, request)) throw grammarAttemptHttpError(403, 'Bạn không có quyền tiếp tục lượt làm này.');
        const body = options.sanitizeAttempt(existing, existing.status === 'completed' && grammarReviewEnabled(existing, set), credentials.runSecret);
        if ((existing.displayMode === 'reading_comprehension' || existing.displayMode === 'mixed') && existing.status !== 'completed' && existing.reviewPolicySnapshot?.showExplanationImmediately) {
          body.answerFeedback = Object.fromEntries((existing.answers || []).map((answer: any) => [answer.attemptQuestionId, options.buildAnswerFeedback(existing, { ...set, showExplanationImmediately: true }, answer)]));
        }
        return { body };
      }
      if (!existing && grammarDisplayMode(set.displayMode) !== 'standard' && request.body?.grammarSetVersion && request.body.grammarSetVersion !== options.getSetVersion(set)) throw grammarAttemptHttpError(409, 'Bài đã cập nhật. Hãy bắt đầu lượt mới.');
    }
    await assertAttemptLimit(set, actor, timing, true);
    const prepared = options.buildPreparedAttempt(
      set, actor, request.body || {}, credentials.clientRunId, credentials.runSecret,
    );
    return { body: options.sanitizeAttempt(prepared, false, credentials.runSecret) };
  };

  const activateAttempt = async (request: any, timing?: TimingLike) => {
    if (!options.lazySessionEnabled) throw grammarAttemptHttpError(404, 'Lazy session v3 is disabled.');
    const payload = request.body || {};
    const credentials = options.getClientRunCredentials(payload);
    const actor = await actorOrThrow(request, 'Vui long nhap ten hoc sinh de luyen ngu phap.', timing);
    const set = await setOrThrow(request.params.id, 'Bai ngu phap khong ton tai.', timing);
    if (!options.canOpenSet(set, actor, request)) {
      throw grammarAttemptHttpError(403, 'Ban khong co quyen lam bai nay.');
    }
    const attemptId = options.deterministicRunDocumentId('grammar-attempt-v2', [actor.id, set.id, credentials.clientRunId]);
    return withAttemptLock(attemptId, async () => {
      const existingAttempt = await options.repository.getAttempt(attemptId);
      timing?.mark('idempotency_lookup');
      if (existingAttempt) {
        if (!options.canAccessAttempt(existingAttempt, actor, set, request)) {
          throw grammarAttemptHttpError(403, 'Ban khong co quyen tiep tuc luot lam bai nay.');
        }
        if (payload.sentenceDraft === true) return saveSentenceDraft(existingAttempt, set, payload, credentials.runSecret);
        if (existingAttempt.displayMode === 'mixed') {
          if (existingAttempt.status === 'completed') return { body: { attempt: options.sanitizeAttempt(existingAttempt, grammarReviewEnabled(existingAttempt, set), credentials.runSecret), alreadyCompleted: true } };
          return saveMixed(existingAttempt, set, payload, credentials.runSecret);
        }
        if (existingAttempt.displayMode === 'passage_drag_drop') {
          if (existingAttempt.status === 'completed') return { body: { attempt: options.sanitizeAttempt(existingAttempt, grammarReviewEnabled(existingAttempt, set), credentials.runSecret), alreadyCompleted: true } };
          return saveBank(existingAttempt, set, payload, credentials.runSecret);
        }
      if (existingAttempt.displayMode === 'reading_comprehension' && existingAttempt.status === 'completed') {
        return { body: { attempt: options.sanitizeAttempt(existingAttempt, grammarReviewEnabled(existingAttempt, set), credentials.runSecret), alreadyCompleted: true } };
      }
        const existingAnswer = (existingAttempt.answers || []).find((item: any) => item.attemptQuestionId === payload.attemptQuestionId);
        if (existingAnswer) {
          const feedback = options.buildAnswerFeedback(existingAttempt, feedbackSet(existingAttempt, set), existingAnswer);
          return { body: {
            attempt: options.sanitizeAttempt(existingAttempt, false, credentials.runSecret),
            answer: options.sanitizeAnswer(existingAnswer, Boolean(feedback)),
            feedback,
            alreadyActivated: true,
          } };
        }
        if (existingAttempt.status === 'completed') {
          return { body: {
            attempt: options.sanitizeAttempt(existingAttempt, grammarReviewEnabled(existingAttempt, set), credentials.runSecret),
            alreadyCompleted: true,
          } };
        }
        const { answer, feedback } = options.buildAttemptAnswer(existingAttempt, feedbackSet(existingAttempt, set), payload);
        const answers = [...(existingAttempt.answers || []).filter((item: any) => item.attemptQuestionId !== answer.attemptQuestionId), answer];
        const updatedAt = now().toISOString();
        const updatedAttempt = { ...existingAttempt, status: 'in_progress', answers, lastSavedAt: updatedAt, updatedAt };
        await options.repository.saveAttempt(updatedAttempt, set, false);
        timing?.mark('persist');
        return { body: {
          attempt: options.sanitizeAttempt(updatedAttempt, false, credentials.runSecret),
          answer: options.sanitizeAnswer(answer, Boolean(feedback)),
          feedback,
          alreadyActivated: true,
        } };
      }
      if (options.safeText(payload.grammarSetVersion, 160) !== options.getSetVersion(set)) {
        throw grammarAttemptHttpError(409, 'Bai da duoc cap nhat. Hay bat dau lai de nhan noi dung moi.');
      }
      await assertAttemptLimit(set, actor, timing, true);
      const prepared = options.buildPreparedAttempt(set, actor, payload, credentials.clientRunId, credentials.runSecret);
      if (payload.sentenceDraft === true) return saveSentenceDraft(prepared, set, payload, credentials.runSecret);
      if (prepared.displayMode === 'mixed') return saveMixed(prepared, set, payload, credentials.runSecret);
      if (prepared.displayMode === 'passage_drag_drop') return saveBank(prepared, set, payload, credentials.runSecret);
      const { answer, feedback } = options.buildAttemptAnswer(prepared, set, payload);
      const timestamp = now().toISOString();
      const activated = {
        ...prepared, status: 'in_progress', activatedAt: timestamp,
        lastSavedAt: timestamp, updatedAt: timestamp, answers: [answer],
      };
      await options.repository.saveAttempt(activated, set, false);
      timing?.mark('persist');
      return { status: 201, body: {
        attempt: options.sanitizeAttempt(activated, false, credentials.runSecret),
        answer: options.sanitizeAnswer(answer, Boolean(feedback)),
        feedback,
      } };
    });
  };

  const createAttempt = async (request: any, timing?: TimingLike) => {
    const actor = await actorOrThrow(request, 'Vui lòng nhập tên học sinh để luyện ngữ pháp.', timing);
    const set = await setOrThrow(request.params.id, 'Bài ngữ pháp không tồn tại.', timing);
    if (!options.canOpenSet(set, actor, request)) {
      throw grammarAttemptHttpError(403, 'Bạn không có quyền làm bài này.');
    }
    await assertAttemptLimit(set, actor, timing);
    const timestamp = now().toISOString();
    const questions = set.shuffleQuestions && grammarDisplayMode(set.displayMode) === 'standard' ? options.fisherYates(set.questions || []) : [...(set.questions || [])];
    const attemptQuestions = questions.map((question: any, index: number) => {
      const questionType = options.getQuestionType(question.questionType, options.getQuestionType(set.questionType));
      const choices = questionType === 'multiple_choice' && set.shuffleOptions
        ? options.fisherYates(question.options || [])
        : [...(question.options || [])];
      return {
        id: options.makeId(`grammar-attempt-question-${index + 1}`),
        questionId: question.id,
        ...(set.displayMode === 'mixed' ? { blockId: question.blockId } : {}),
        questionType,
        displayPosition: index + 1,
        optionOrder: choices.map((choice: any) => choice.id),
        questionSnapshot: question.questionText,
        ...(questionType === 'rewrite' ? grammarRewriteSnapshot(question, set) : {}),
        ...(safeGrammarImage(question.image) ? { imageSnapshot: safeGrammarImage(question.image) } : {}),
        explanationSnapshot: question.explanation,
        scoreSnapshot: question.score,
        optionsSnapshot: choices,
        correctOptionId: questionType !== 'rewrite' ? question.correctOptionId : '',
        ...(question.blankNumber !== undefined ? { blankNumber: question.blankNumber } : {}),
        correctAnswerSnapshot: questionType === 'rewrite' ? question.correctAnswer : '',
        acceptedAnswersSnapshot: questionType === 'rewrite' && Array.isArray(question.acceptedAnswers)
          ? [...question.acceptedAnswers] : [],
      };
    });
    const attemptId = options.makeId('grammar-attempt');
    const attemptToken = actor.isGuest ? options.createSessionToken() : '';
    const gradeClass = options.getLessonGradeClass(set);
    const attempt = {
      id: attemptId, grammarSetId: set.id, grammarSetTitle: set.title,
      ...passageAttemptSnapshot(set, options.fisherYates),
      ...mixedAttemptSnapshot(set, options.fisherYates),
      ...(grammarDisplayMode(set.displayMode) !== 'standard' ? { ownerType: actor.isGuest ? 'guest' : 'user', ownerKey: `${actor.isGuest ? 'guest' : 'user'}:${actor.id}` } : {}),
      assignmentId: request.body?.assignmentId || '', userId: actor.id,
      studentId: actor.id, guestId: actor.isGuest ? actor.id : '', studentName: actor.name,
      classId: request.body?.classId || set.classId || gradeClass.classId || '',
      className: request.body?.className || set.className || gradeClass.className || '',
      status: 'in_progress', score: 0,
      maxScore: attemptQuestions.reduce((sum: number, question: any) => sum + Number(question.scoreSnapshot || 1), 0),
      correctCount: 0, wrongCount: 0, unansweredCount: attemptQuestions.length,
      startedAt: timestamp, createdAt: timestamp, questions: attemptQuestions, answers: [],
      reviewPolicySnapshot: {
        showReviewAfterSubmit: set.showReviewAfterSubmit !== false,
        showExplanationImmediately: Boolean(set.showExplanationImmediately) && !(set.displayMode === 'mixed' && (set.blocks || []).some((block: any) => block.type === 'passage_drag_drop')),
        policyVersion: 1, capturedAt: timestamp,
      },
      attemptTokenHash: attemptToken ? options.hashSessionToken(attemptToken) : '',
    };
    await options.repository.saveAttempt(attempt, set, false);
    timing?.mark('persist');
    return { status: 201, body: options.sanitizeAttempt(attempt, false, attemptToken) };
  };

  const saveAnswerInternal = async (request: any, timing?: TimingLike) => {
    const actor = await actorOrThrow(request, 'Vui lòng nhập tên học sinh để luyện ngữ pháp.', timing);
    const attempt = await attemptOrThrow(request.params.attemptId, timing);
    const set = await setOrThrow(attempt.grammarSetId, 'Bài ngữ pháp không tồn tại.', timing);
    if (!options.canAccessAttempt(attempt, actor, set, request)) {
      throw grammarAttemptHttpError(403, 'Bạn không có quyền sửa lượt làm bài này.');
    }
    if (attempt.status === 'completed') throw grammarAttemptHttpError(400, 'Bài đã nộp, không thể thay đổi đáp án.');
    if (request.body?.sentenceDraft === true) return saveSentenceDraft(attempt, set, request.body);
    if (attempt.displayMode === 'mixed') return saveMixed(attempt, set, request.body || {});
    if (attempt.displayMode === 'passage_drag_drop') return saveBank(attempt, set, request.body || {});
    const attemptQuestion = (attempt.questions || []).find((question: any) => question.id === request.body?.attemptQuestionId);
    if (!attemptQuestion) throw grammarAttemptHttpError(400, 'Câu hỏi không hợp lệ.');
    if (attempt.displayMode === 'reading_comprehension' && attempt.reviewPolicySnapshot?.showExplanationImmediately) {
      const savedAnswer = (attempt.answers || []).find((answer: any) => answer.attemptQuestionId === attemptQuestion.id);
      if (savedAnswer) return { body: { answer: options.sanitizeAnswer(savedAnswer, true), feedback: options.buildAnswerFeedback(attempt, { ...set, showExplanationImmediately: true }, savedAnswer) } };
    }
    const questionType = options.getQuestionType(attemptQuestion.questionType, options.getQuestionType(set?.questionType));
    const selectedOptionId = questionType === 'multiple_choice' ? String(request.body?.selectedOptionId || '') : '';
    const textAnswer = questionType === 'rewrite' ? options.safeText(request.body?.textAnswer, 4000) : '';
    if (questionType === 'multiple_choice') {
      const selected = (attemptQuestion.optionsSnapshot || []).find((choice: any) => choice.id === selectedOptionId);
      if (!selected) throw grammarAttemptHttpError(400, 'Phương án đã chọn không hợp lệ.');
    } else if (!options.normalizeTextAnswer(textAnswer)) {
      throw grammarAttemptHttpError(400, 'Vui lòng nhập câu trả lời.');
    }
    const isCorrect = questionType === 'rewrite'
      ? options.isTextAnswerCorrect(textAnswer, attemptQuestion.correctAnswerSnapshot, attemptQuestion.acceptedAnswersSnapshot)
      : selectedOptionId === attemptQuestion.correctOptionId;
    const answer: any = {
      id: options.makeId('grammar-answer'), attemptQuestionId: attemptQuestion.id,
      questionId: attemptQuestion.questionId, questionType, isCorrect,
      scoreAwarded: isCorrect ? Number(attemptQuestion.scoreSnapshot || 1) : 0,
      answeredAt: now().toISOString(),
    };
    if (questionType === 'rewrite') {
      answer.textAnswer = textAnswer;
      answer.correctAnswer = attemptQuestion.correctAnswerSnapshot;
      answer.gradingVersion = options.gradingVersion;
    } else {
      answer.selectedOptionId = selectedOptionId;
      answer.correctOptionId = attemptQuestion.correctOptionId;
    }
    const answers = (attempt.answers || []).filter((item: any) => item.attemptQuestionId !== attemptQuestion.id);
    answers.push(answer);
    const updatedAt = now().toISOString();
    const updatedAttempt = { ...attempt, answers, lastSavedAt: updatedAt, updatedAt };
    await options.repository.saveAttempt(updatedAttempt, set, false);
    timing?.mark('persist');
    const immediateFeedback = grammarDisplayMode(attempt.displayMode) === 'standard' ? set?.showExplanationImmediately : attempt.reviewPolicySnapshot?.showExplanationImmediately;
    const feedback = immediateFeedback ? {
      isCorrect,
      correctOptionId: questionType === 'multiple_choice' ? attemptQuestion.correctOptionId : '',
      correctAnswer: questionType === 'rewrite' ? attemptQuestion.correctAnswerSnapshot : '',
      explanation: attemptQuestion.explanationSnapshot,
      scoreAwarded: answer.scoreAwarded,
    } : null;
    return { body: { answer: options.sanitizeAnswer(answer, Boolean(feedback)), feedback } };
  };

  const submitAttemptInternal = async (request: any, timing?: TimingLike) => {
    const actor = await actorOrThrow(request, 'Vui lòng nhập tên học sinh để luyện ngữ pháp.', timing);
    const attempt = await attemptOrThrow(request.params.attemptId, timing);
    const set = await setOrThrow(attempt.grammarSetId, 'Bài ngữ pháp không tồn tại.', timing);
    if (!options.canAccessAttempt(attempt, actor, set, request)) {
      throw grammarAttemptHttpError(403, 'Bạn không có quyền nộp lượt làm bài này.');
    }
    if (attempt.status === 'completed') {
      return { body: { ...options.sanitizeAttempt(attempt, grammarReviewEnabled(attempt, set)), alreadyCompleted: true } };
    }
    const answerMap = new Map((attempt.answers || []).map((answer: any) => [answer.attemptQuestionId, answer]));
    let score = 0; let correctCount = 0; let wrongCount = 0; let unansweredCount = 0;
    for (const question of attempt.questions || []) {
      const answer: any = answerMap.get(question.id);
      if (!answer) unansweredCount++;
      else if (answer.isCorrect) { correctCount++; score += Number(question.scoreSnapshot || 1); }
      else wrongCount++;
    }
    const completedAt = now().toISOString();
    const startedAt = attempt.startedAt || completedAt;
    const durationSeconds = Math.max(0, Math.round((new Date(completedAt).getTime() - new Date(startedAt).getTime()) / 1000));
    const updatedAttempt = {
      ...attempt, status: 'completed', submissionStatus: 'completed', score,
      correctCount, wrongCount, unansweredCount, completedAt, durationSeconds, updatedAt: completedAt,
    };
    const event = options.grammarAttemptToLeaderboardEvent(updatedAttempt, set);
    await options.repository.saveCompletedAttempt(updatedAttempt, set, event);
    options.clearLeaderboardCache();
    timing?.mark('persist');
    return { body: options.sanitizeAttempt(updatedAttempt, grammarReviewEnabled(updatedAttempt, set)) };
  };

  const reviewAttempt = async (request: any) => {
    const actor = await actorOrThrow(request, 'Vui lòng nhập tên học sinh để luyện ngữ pháp.');
    const attempt = await attemptOrThrow(request.params.attemptId);
    const set = await setOrThrow(attempt.grammarSetId, 'Bài ngữ pháp không tồn tại.');
    if (!options.canAccessAttempt(attempt, actor, set, request, true)) {
      throw grammarAttemptHttpError(403, 'Bạn không có quyền xem lượt làm bài này.');
    }
    if (attempt.status !== 'completed' && actor.role === 'student') {
      throw grammarAttemptHttpError(403, 'Chỉ được xem lại sau khi nộp bài.');
    }
    const staffReview = !actor.isGuest && (actor.role === 'super_admin' || options.canManageSet(actor, set));
    return { body: options.sanitizeAttempt(attempt, staffReview || grammarReviewEnabled(attempt, set)) };
  };

  const listMyAttempts = async (request: any) => {
    const actor = await actorOrThrow(request, 'Vui lòng nhập tên học sinh để xem lịch sử làm bài.');
    const set = await options.repository.getSet(request.params.id);
    const actorField = actor.isGuest ? 'guestId' : 'userId';
    const attempts = await options.repository.listAttemptsForActor(request.params.id, actorField, actor.id);
    const list = attempts.map(attempt => options.sanitizeAttempt(
      attempt,
      !actor.isGuest && attempt.status === 'completed' && grammarReviewEnabled(attempt, set),
    ));
    list.sort((a, b) => new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime());
    return { body: list };
  };

  const saveAnswer = (request: any, timing?: TimingLike) => withAttemptLock(String(request.params.attemptId), () => saveAnswerInternal(request, timing));
  const submitAttempt = (request: any, timing?: TimingLike) => withAttemptLock(String(request.params.attemptId), () => submitAttemptInternal(request, timing));
  return { activateAttempt, createAttempt, listMyAttempts, prepareAttempt, reviewAttempt, saveAnswer, submitAttempt };
}
