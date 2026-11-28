export type Role = 'super_admin' | 'teacher' | 'student';

export interface User {
  id: string;
  name: string;
  email: string;
  role: Role;
}

export interface Class {
  id: string;
  name: string;
  code: string;
  teacherId: string;
  status?: 'active' | 'archived';
  lifecycleStatus?: 'active' | 'archived';
  archivedAt?: string;
  archivedBy?: string;
}

export interface ClassMember {
  id: string;
  classId: string;
  studentName: string;
}

export type VocabImageProviderId = 'wikimedia' | 'pixabay' | 'pexels' | 'stali' | 'devquota' | 'seedvis-nano-banana-2' | 'seedvis-nano-banana-pro' | 'upload';
export type VocabImageGenerationProviderId = 'stali' | 'devquota' | 'seedvis-nano-banana-2' | 'seedvis-nano-banana-pro';

export interface VocabImageAttribution {
  provider: VocabImageProviderId;
  externalId: string;
  title: string;
  author: string;
  license: string;
  licenseUrl?: string;
  sourcePageUrl?: string;
}

export interface VocabItem {
  id: string;
  term: string;
  meaning: string;
  ipa: string;
  pos: string; // e.g., Noun, Verb, Adjective, Adverb, Phrase
  example: string;
  exampleMeaning: string;
  imageAssetId?: string;
  imageUrl?: string;
  imageAttribution?: VocabImageAttribution;
  imageAttachedAt?: string;
  audioUrl?: string;
  audioPath?: string;
  audioHash?: string;
  audioStatus?: 'missing' | 'queued' | 'generating' | 'ready' | 'failed';
  audioError?: string;
  audioWarnings?: string[];
  audioGeneratedAt?: string;
  audioUpdatedAt?: string;
  ttsProvider?: string;
  ttsVoice?: string;
  ttsLang?: 'en-US' | 'en-GB' | string;
  ttsSpeed?: number;
  ttsText?: string;
  notes?: string;
  displayOrder: number;
}

export interface TtsSettings {
  autoGenerate: boolean;
  provider: string;
  voice: string;
  lang: 'en-US' | 'en-GB' | string;
  speed: number;
}

export interface VocabSet {
  id: string;
  title: string;
  description: string;
  subject: string;
  tags: string[];
  gradeLevel: string; // e.g., "Lớp 3", "Lớp 6", "Lớp 10"
  createdAt: string;
  createdBy: string; // User ID or "system"
  creatorName: string;
  status: 'draft' | 'public' | 'private' | 'archived';
  visibility?: 'public' | 'assignment' | 'draft';
  shareToken?: string;
  assignmentSlug?: string;
  assignmentId?: string;
  assignmentGameId?: string;
  classId?: string;
  className?: string;
  assignmentTitle?: string;
  accessType?: 'assignment' | 'vocab_set';
  ttsSettings?: TtsSettings;
  items: VocabItem[];
  /** Present on the lightweight admin list response; full detail still uses items. */
  itemCount?: number;
  lifecycleStatus?: 'active' | 'archived';
  archivedAt?: string;
  archivedBy?: string;
}

export interface Assignment {
  id: string;
  shareToken?: string;
  assignmentSlug?: string;
  resourceType?: 'vocabulary' | 'listening' | 'mover_reading_writing' | 'exam' | 'competition';
  resourceId?: string;
  resourceTitle?: string;
  classId: string;
  className: string;
  vocabSetId?: string;
  vocabSetTitle?: string;
  listeningSetId?: string;
  listeningSetTitle?: string;
  moverReadingWritingSetId?: string;
  moverReadingWritingSetTitle?: string;
  examSetId?: string;
  examModuleId?: 'starter' | 'flyer' | 'ket' | 'pet' | 'fce' | 'ielts' | 'writing';
  examPaperId?: 'listening' | 'reading-writing' | 'reading' | 'writing' | 'reading-use-of-english' | 'academic-reading' | 'academic-writing';
  gameId: string;
  dueDate: string;
  createdAt: string;
  createdBy: string;
  title: string;
  status?: 'active' | 'archived';
  lifecycleStatus?: 'active' | 'archived';
  archivedAt?: string;
  archivedBy?: string;
}

export type GrammarVisibility = 'public' | 'assignment' | 'draft';
export type GrammarQuestionType = 'multiple_choice' | 'rewrite' | 'bank_select';
export type GrammarDisplayMode = 'standard' | 'passage_drag_drop' | 'reading_comprehension' | 'mixed';
export interface GrammarWordToken { id: string; text: string }
export type GrammarBlockType = 'multiple_choice' | 'passage_drag_drop' | 'reading_comprehension';
export interface GrammarBlock {
  id: string;
  type: GrammarBlockType;
  title: string;
  instruction: string;
  passage?: string;
  wordBank?: GrammarWordToken[];
  /** Source question IDs; answer keys stay in the canonical questions array. */
  questionIds: string[];
}

export interface GrammarOption {
  id: string;
  text: string;
  originalPosition: number;
}

export interface GrammarQuestionImage {
  assetId: string;
  url: string;
  alt?: string;
}

export interface GrammarQuestion {
  id: string;
  blockId?: string;
  questionType?: GrammarQuestionType;
  /** Missing: conservatively detect rearrange exercises when starting a new attempt. */
  rewriteInput?: 'text' | 'rearrange';
  questionText: string;
  image?: GrammarQuestionImage;
  options: GrammarOption[];
  correctOptionId: string;
  correctAnswer?: string;
  acceptedAnswers?: string[];
  explanation: string;
  score: number;
  position: number;
  blankNumber?: number;
}

export interface GrammarSet {
  id: string;
  title: string;
  description: string;
  gradeLevel: string;
  classId?: string;
  className?: string;
  subject: string;
  topic: string;
  tags: string[];
  visibility: GrammarVisibility;
  questionType?: GrammarQuestionType;
  displayMode?: GrammarDisplayMode;
  contentVersion?: 2;
  blocks?: GrammarBlock[];
  instruction?: string;
  passage?: string;
  wordBank?: GrammarWordToken[];
  status?: 'draft' | 'public' | 'private' | 'archived';
  shareToken?: string;
  assignmentSlug?: string;
  timeLimitMinutes: number;
  maxAttempts: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  showExplanationImmediately: boolean;
  showReviewAfterSubmit: boolean;
  createdBy: string;
  creatorName?: string;
  createdAt: string;
  updatedAt: string;
  questions: GrammarQuestion[];
  /** Present on the lightweight admin list response; full detail still uses questions. */
  questionCount?: number;
  lifecycleStatus?: 'active' | 'archived';
  archivedAt?: string;
  archivedBy?: string;
}

export interface GrammarAttemptQuestion {
  id: string;
  blockId?: string;
  questionId: string;
  questionType?: GrammarQuestionType;
  /** Frozen input style. Old attempts without this metadata keep their typed UI. */
  rewriteInput?: 'text' | 'rearrange';
  displayPosition: number;
  optionOrder: string[];
  questionSnapshot: string;
  imageSnapshot?: GrammarQuestionImage;
  explanationSnapshot?: string;
  scoreSnapshot: number;
  optionsSnapshot: GrammarOption[];
  correctOptionId?: string;
  correctAnswerSnapshot?: string;
  acceptedAnswersSnapshot?: string[];
  blankNumber?: number;
}

export interface GrammarAttemptAnswer {
  id: string;
  attemptQuestionId: string;
  questionId: string;
  selectedOptionId?: string;
  textAnswer?: string;
  correctOptionId?: string;
  correctAnswer?: string;
  gradingVersion?: number;
  isCorrect?: boolean;
  scoreAwarded?: number;
  answeredAt: string;
}

export interface GrammarAttempt {
  id: string;
  grammarSetId: string;
  assignmentId?: string;
  userId: string;
  studentId?: string;
  guestId?: string;
  studentName: string;
  classId?: string;
  className?: string;
  status: 'prepared' | 'in_progress' | 'completed';
  score: number;
  maxScore: number;
  correctCount: number;
  wrongCount: number;
  unansweredCount: number;
  startedAt: string;
  completedAt?: string;
  durationSeconds?: number;
  createdAt: string;
  attemptToken?: string;
  clientRunId?: string;
  schemaVersion?: 1 | 2;
  activatedAt?: string;
  grammarSetVersion?: string;
  submissionStatus?: 'pending' | 'completed';
  questions: GrammarAttemptQuestion[];
  answers: GrammarAttemptAnswer[];
  displayMode?: GrammarDisplayMode;
  contentVersion?: 2;
  blocksSnapshot?: GrammarBlock[];
  passageSnapshot?: string;
  instructionSnapshot?: string;
  wordBankSnapshot?: GrammarWordToken[];
  answersRevision?: number;
  lastAnswerMutationId?: string;
  answerFeedback?: Record<string, { isCorrect: boolean; correctOptionId?: string; explanation?: string; scoreAwarded?: number }>;
  reviewPolicySnapshot?: {
    showReviewAfterSubmit: boolean;
    showExplanationImmediately: boolean;
    policyVersion: number;
    capturedAt?: string;
  };
}

export interface GameSession {
  id: string;
  sourceType?: 'vocabulary' | 'grammar' | 'listening';
  userId?: string;
  studentId?: string;
  assignmentId?: string;
  classId?: string;
  className?: string;
  vocabSetId: string;
  vocabSetTitle: string;
  gameId: string;
  gameName?: string;
  gameType?: string;
  studentName: string;
  guestId?: string;
  startedAt: string;
  endedAt?: string;
  completedAt?: string;
  createdAt?: string;
  expiresAt?: string;
  durationMs?: number;
  durationSeconds?: number;
  accuracy?: number;
  score: number;
  rawScore?: number;
  maxScore?: number;
  totalQuestions: number;
  correctAnswers: number;
  incorrectAnswers: number;
  answerDetails?: GameAnswerDetail[];
  sessionToken?: string;
  schemaVersion?: 1 | 2 | 3;
  clientRunId?: string;
  activatedAt?: string;
  submissionStatus?: 'pending' | 'completed';
  gradingMode?: 'client-legacy' | 'server' | 'server-self-report';
  actionPersistence?: 'incremental' | 'submit_batch';
  saveStatus?: 'started' | 'in_progress' | 'completed' | 'abandoned';
  gameScore?: number;
  snapshot?: { itemOrder: string[]; items: VocabItem[]; config: Record<string, any> };
}

export interface GameAction {
  actionId: string;
  sequence: number;
  type: 'flashcard.rate' | 'quiz.answer' | 'fill.answer' | 'matching.attempt' | 'memory.move' | 'millionaire.answer' | 'speaking.attempt';
  wordId?: string;
  userAnswer?: string;
  firstItemId?: string;
  firstSide?: 'term' | 'meaning';
  secondItemId?: string;
  secondSide?: 'term' | 'meaning';
  recognizedText?: string;
  responseMs?: number;
  attemptNumber?: number;
}

export interface GameAnswerDetail {
  questionIndex: number;
  part?: 1 | 2 | 3 | 4 | 5;
  questionId?: string;
  wordId?: string;
  word?: string;
  questionText?: string;
  correctAnswer?: string;
  userAnswer?: string;
  selectedAnswer?: string;
  isCorrect: boolean;
  timeSpentMs?: number;
  options?: string[];
}

export interface GameCompletionDetails {
  answerDetails?: GameAnswerDetail[];
}

export interface PronunciationAttempt {
  id: string;
  studentId: string;
  studentName?: string;
  vocabularySetId: string;
  wordId: string;
  targetText: string;
  recognizedText: string;
  score: number;
  correctWords: number;
  totalWords: number;
  attemptCount: number;
  playedAt: string;
  gameSessionId?: string;
}

export interface GameConfig {
  gameId: string;
  title: string;
  description: string;
  category: 'flashcard' | 'quiz' | 'fill' | 'matching' | 'memory' | 'millionaire' | 'speaking' | 'speed';
  icon: string; // name of lucide icon
  color: string; // Tailwind bg/text class
  componentName: 'FlashcardGame' | 'QuizGame' | 'FillBlankGame' | 'MatchingGame' | 'MemoryGame' | 'MillionaireGame' | 'SpeakingAIGame' | 'HangmanGame';
  requiredFields: string[];
  config: Record<string, any>;
  hidden?: boolean;
}
