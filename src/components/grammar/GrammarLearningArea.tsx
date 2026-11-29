import React, { useEffect, useRef, useState } from 'react';
import { ArrowLeft, BookOpen, CheckCircle2, ChevronLeft, ChevronRight, Clock, FileText, Send, UserRound, XCircle } from 'lucide-react';
import { GrammarAttempt, GrammarSet } from '../../types';
import { useAuth } from '../../context/AuthContext';
import { STUDENT_NAME_MAX_LENGTH, validateStudentDisplayName } from '../../lib/studentIdentity';
import {
  GUEST_ID_STORAGE_KEY,
  STUDENT_NAME_STORAGE_KEY,
  getOrCreateLearningGuest,
  identifyExistingGuest,
  storeGuestAccessCredential
} from '../../lib/guestIdentity';
import { ClientLearningRun, createClientLearningRun } from '../../lib/learningRuns';
import { grammarDisplayMode } from '../../lib/grammarPassages';
import { readGrammarPassageRun, storeGrammarPassageRun } from '../../lib/grammarPassageRecovery';
import GrammarPassageRun from './GrammarPassageRun';
import GrammarPassageView from './GrammarPassageView';
import GrammarMixedView from './GrammarMixedView';
import GrammarQuestionImage from './GrammarQuestionImage';
import GrammarSentenceBuilder from './GrammarSentenceBuilder';
import { grammarSentenceOrder, grammarSentenceText, grammarSentenceTokens } from '../../lib/grammarRearrange';
import { createSentenceAutosave, type SentenceAutosave, type SentenceAutosaveState } from '../../lib/grammarSentenceAutosave';
import './GrammarLearningTheme.css';

interface GrammarLearningAreaProps {
  grammarSet: GrammarSet;
  accessToken?: string;
  onBack: () => void;
}

interface GrammarQuestionFeedback {
  isCorrect: boolean;
  correctOptionId?: string;
  correctAnswer?: string;
  explanation?: string;
  scoreAwarded: number;
}

type StudentIdentityStatus = 'checking' | 'ready' | 'needs_name';

const GRAMMAR_ATTEMPT_TOKEN_STORAGE_KEY = 'msdieu_grammar_attempt_tokens';
const LAZY_SESSION_V3_ENABLED = import.meta.env.VITE_LAZY_SESSION_V3 !== 'false';

function getStoredStudentName() {
  if (typeof window === 'undefined') return '';
  try {
    return window.localStorage.getItem(STUDENT_NAME_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

function getStoredAttemptTokens(): Record<string, string> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(GRAMMAR_ATTEMPT_TOKEN_STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function getStoredAttemptToken(attemptId: string) {
  return getStoredAttemptTokens()[attemptId] || '';
}

function storeAttemptToken(attemptId: string, attemptToken?: string) {
  if (!attemptId || !attemptToken || typeof window === 'undefined') return;
  try {
    const tokens = getStoredAttemptTokens();
    tokens[attemptId] = attemptToken;
    window.localStorage.setItem(GRAMMAR_ATTEMPT_TOKEN_STORAGE_KEY, JSON.stringify(tokens));
  } catch {
    // If localStorage is unavailable, the token still exists in React state for the current session.
  }
}

function formatDuration(totalSeconds?: number) {
  const secs = Math.max(0, Math.round(totalSeconds || 0));
  const mins = Math.floor(secs / 60);
  const remainingSecs = secs % 60;
  return `${mins.toString().padStart(2, '0')}:${remainingSecs.toString().padStart(2, '0')}`;
}

function formatVietnamDateTime(value?: string) {
  if (!value) return '--';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '--';
  const pad = (num: number) => num.toString().padStart(2, '0');
  return `${pad(date.getDate())}/${pad(date.getMonth() + 1)}/${date.getFullYear()} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

function formatGradeLabel(value?: string) {
  return (value || '').replace(/Lá»›p/g, 'Lớp');
}

export default function GrammarLearningArea({ grammarSet, accessToken, onBack }: GrammarLearningAreaProps) {
  const { token, user, firebaseUser, authSessionKnown, loading: authLoading } = useAuth();
  const [attempts, setAttempts] = useState<GrammarAttempt[]>([]);
  const [attempt, setAttempt] = useState<GrammarAttempt | null>(null);
  const [review, setReview] = useState<GrammarAttempt | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});
  const [textAnswers, setTextAnswers] = useState<Record<string, string>>({});
  const [sentenceOrders, setSentenceOrders] = useState<Record<string, string[]>>({});
  const [sentenceSave, setSentenceSave] = useState<SentenceAutosaveState>({ pending: 0, saving: false, error: '' });
  const [sentenceNavigating, setSentenceNavigating] = useState(false);
  const [sentenceChecking, setSentenceChecking] = useState(false);
  const activeAttemptRef = useRef<GrammarAttempt | null>(null);
  activeAttemptRef.current = attempt;
  const sentenceSaver = useRef<SentenceAutosave | null>(null), sentenceNavigation = useRef(false), mounted = useRef(true);
  const sentenceSender = useRef<(id: string, text: string) => Promise<void>>(async () => {});
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; sentenceSaver.current?.dispose(); }; }, []);
  const [feedbackByQuestion, setFeedbackByQuestion] = useState<Record<string, GrammarQuestionFeedback>>({});
  const [savingQuestionIds, setSavingQuestionIds] = useState<Record<string, boolean>>({});
  const answerRequestsRef = useRef(new Set<string>());
  const attemptsAbortRef = useRef<AbortController | null>(null);
  const startAttemptAbortRef = useRef<AbortController | null>(null);
  const startAttemptInFlightRef = useRef(false);
  const clientRunRef = useRef<ClientLearningRun>(createClientLearningRun());
  const [loading, setLoading] = useState(false);
  const [nameSaving, setNameSaving] = useState(false);
  const [error, setError] = useState('');
  const [guestBootstrap] = useState(() => getOrCreateLearningGuest());
  const { guestId, isNew: isNewGuest } = guestBootstrap;
  const [studentName, setStudentName] = useState(() => user?.name || '');
  const [identityStatus, setIdentityStatus] = useState<StudentIdentityStatus>(() => user?.name ? 'ready' : 'checking');
  const nameSubmitted = identityStatus === 'ready';

  const grammarFetch = (url: string, options: RequestInit = {}) => {
    const baseHeaders: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Guest-Id': guestId
    };

    if (token) baseHeaders.Authorization = `Bearer ${token}`;
    if (accessToken) baseHeaders['X-Grammar-Share-Token'] = accessToken;

    return fetch(url, {
      ...options,
      headers: {
        ...baseHeaders,
        ...(options.headers as Record<string, string> | undefined)
      }
    });
  };

  const grammarUrlWithGuestQuery = (url: string, attemptToken = '') => {
    const params = new URLSearchParams();
    params.set('guestId', guestId);
    params.set('studentName', studentName.trim());
    if (accessToken) params.set('shareToken', accessToken);
    if (attemptToken) params.set('attemptToken', attemptToken);
    return `${url}${url.includes('?') ? '&' : '?'}${params.toString()}`;
  };

  useEffect(() => {
    if (!authSessionKnown) {
      setIdentityStatus('checking');
      return;
    }
    const authenticatedName = user?.name || firebaseUser?.displayName || '';
    if (firebaseUser && authLoading) {
      if (authenticatedName) setStudentName(authenticatedName);
      setIdentityStatus('checking');
      return;
    }
    if (authenticatedName) {
      setStudentName(authenticatedName);
      setIdentityStatus('ready');
      setError('');
      return;
    }

    if (isNewGuest) {
      const storedValidation = validateStudentDisplayName(getStoredStudentName());
      setStudentName(storedValidation.valid ? storedValidation.value : '');
      setIdentityStatus('needs_name');
      return;
    }

    const controller = new AbortController();
    setIdentityStatus('checking');
    identifyExistingGuest(guestId, controller.signal)
      .then(profile => {
        if (controller.signal.aborted) return;
        if (!profile) {
          const storedValidation = validateStudentDisplayName(getStoredStudentName());
          setStudentName(storedValidation.valid ? storedValidation.value : '');
          setIdentityStatus('needs_name');
          return;
        }

        setStudentName(profile.displayName);
        setIdentityStatus('ready');
        setError('');
        try {
          window.localStorage.setItem(STUDENT_NAME_STORAGE_KEY, profile.displayName);
        } catch {
          // The verified identity remains available in component state.
        }
      })
      .catch((err: any) => {
        if (controller.signal.aborted) return;
        setIdentityStatus('needs_name');
        setStudentName('');
        setError(err.message || 'Không thể xác minh hồ sơ học sinh.');
      });

    return () => controller.abort();
  }, [authLoading, authSessionKnown, firebaseUser, guestId, isNewGuest, user?.id, user?.name]);

  const persistStudentName = async (value: string) => {
    if (nameSaving) return;
    const validation = validateStudentDisplayName(value);
    if (!validation.valid) {
      setError(validation.error);
      return;
    }

    let normalizedName = validation.value;
    setNameSaving(true);
    if (!token) {
      try {
        const res = await grammarFetch('/api/guest-profiles/resolve', {
          method: 'POST',
          body: JSON.stringify({
            guestId,
            displayName: normalizedName,
            classId: grammarSet.classId,
            className: grammarSet.className || grammarSet.gradeLevel
          })
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Không thể lưu hồ sơ học sinh.');
        normalizedName = data.displayName || normalizedName;
        if (data.guestAccessToken) {
          storeGuestAccessCredential(
            data.guestId || guestId,
            data.guestAccessToken,
            data.guestAccessTokenVersion
          );
        }
      } catch (err: any) {
        setError(err.message || 'Không thể lưu hồ sơ học sinh.');
        setNameSaving(false);
        return;
      }
    }

    try {
      window.localStorage.setItem(STUDENT_NAME_STORAGE_KEY, normalizedName);
      window.localStorage.setItem(GUEST_ID_STORAGE_KEY, guestId);
    } catch {
      // localStorage may be unavailable in private browsing; guest headers still work for this session.
    }

    setStudentName(normalizedName);
    setIdentityStatus('ready');
    setError('');
    setNameSaving(false);
  };

  const loadAttempts = async (force = false) => {
    if (!nameSubmitted || !studentName.trim()) return;
    if (!force && (attempt || review || startAttemptInFlightRef.current)) return;
    attemptsAbortRef.current?.abort();
    const controller = new AbortController();
    attemptsAbortRef.current = controller;
    try {
      const res = await grammarFetch(
        grammarUrlWithGuestQuery(`/api/grammar-sets/${grammarSet.id}/my-attempts`),
        { signal: controller.signal }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không tải được lịch sử làm bài.');
      setAttempts(Array.isArray(data) ? data : []);
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setError(err.message);
    } finally {
      if (attemptsAbortRef.current === controller) attemptsAbortRef.current = null;
    }
  };

  useEffect(() => {
    if (attempt || review) return;
    const timer = window.setTimeout(() => {
      void loadAttempts();
    }, 600);
    return () => {
      window.clearTimeout(timer);
      attemptsAbortRef.current?.abort();
    };
  }, [token, grammarSet.id, identityStatus, studentName, guestId, accessToken, attempt?.id, review?.id]);

  useEffect(() => {
    return () => startAttemptAbortRef.current?.abort();
  }, []);

  const startAttempt = async (fresh = false) => {
    if (!nameSubmitted || !studentName.trim()) {
      setError('Vui lòng nhập tên học sinh để luyện ngữ pháp.');
      return;
    }
    if (startAttemptInFlightRef.current) return;

    startAttemptInFlightRef.current = true;
    attemptsAbortRef.current?.abort();
    startAttemptAbortRef.current?.abort();
    const controller = new AbortController();
    startAttemptAbortRef.current = controller;
    setLoading(true);
    setError('');
    setReview(null);
    try {
      const stored = !fresh && LAZY_SESSION_V3_ENABLED ? readGrammarPassageRun(user?.id || guestId, grammarSet.id) : null;
      const run = stored?.run || createClientLearningRun();
      clientRunRef.current = run;
      const endpoint = LAZY_SESSION_V3_ENABLED
        ? `/api/grammar-sets/${grammarSet.id}/attempts/prepare`
        : `/api/grammar-sets/${grammarSet.id}/attempts`;
      const res = await grammarFetch(endpoint, {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          guestId,
          studentName: studentName.trim(),
          shareToken: accessToken,
          classId: grammarSet.classId,
          className: grammarSet.className || grammarSet.gradeLevel,
          ...(LAZY_SESSION_V3_ENABLED ? {
            clientRunId: run.clientRunId,
            runSecret: run.runSecret,
            startedAt: run.startedAt,
            ...(stored ? { resume: true, grammarSetVersion: stored.grammarSetVersion, attemptToken: run.runSecret } : {})
          } : {})
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không bắt đầu được bài luyện.');
      storeAttemptToken(data.id, data.attemptToken);
      if (fresh && grammarDisplayMode(data.displayMode) === 'standard') storeGrammarPassageRun(user?.id || guestId, grammarSet.id, null);
      if (grammarDisplayMode(data.displayMode) !== 'standard' && LAZY_SESSION_V3_ENABLED) storeGrammarPassageRun(user?.id || guestId, grammarSet.id, { run, grammarSetVersion: data.grammarSetVersion || '' });
      if (data.status === 'completed') { setReview(data); setAttempt(null); storeGrammarPassageRun(user?.id || guestId, grammarSet.id, null); return; }
      setAttempt(data);
      activeAttemptRef.current = data;
      sentenceSaver.current?.dispose();
      sentenceSaver.current = createSentenceAutosave((id, text) => sentenceSender.current(id, text), state => { if (mounted.current) setSentenceSave(state); },
        Object.fromEntries((data.questions || []).filter((question: { rewriteInput?: string }) => question.rewriteInput === 'rearrange').map((question: { id: string }) => [question.id, (data.answers || []).find((answer: { attemptQuestionId: string }) => answer.attemptQuestionId === question.id)?.textAnswer || ''])));
      setSentenceSave({ pending: 0, saving: false, error: '' });
      setCurrentIndex(0);
      setSelectedOptions({});
      setTextAnswers(Object.fromEntries((data.answers || []).filter((answer: { textAnswer?: string }) => typeof answer.textAnswer === 'string').map((answer: { attemptQuestionId: string; textAnswer: string }) => [answer.attemptQuestionId, answer.textAnswer])));
      setSentenceOrders({});
      setFeedbackByQuestion({});
      setSavingQuestionIds({});
      answerRequestsRef.current.clear();
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
      setError(err.message);
    } finally {
      startAttemptInFlightRef.current = false;
      if (startAttemptAbortRef.current === controller) startAttemptAbortRef.current = null;
      setLoading(false);
    }
  };

  const saveGrammarAnswer = async (
    activeAttempt: GrammarAttempt,
    answerPayload: { attemptQuestionId: string; selectedOptionId?: string; textAnswer?: string }
  ) => {
    const attemptToken = activeAttempt.attemptToken
      || getStoredAttemptToken(activeAttempt.id)
      || (LAZY_SESSION_V3_ENABLED ? clientRunRef.current.runSecret : '');
    const isPreparedAttempt = LAZY_SESSION_V3_ENABLED && activeAttempt.status === 'prepared';
    const endpoint = isPreparedAttempt
      ? `/api/grammar-sets/${grammarSet.id}/attempts/activate`
      : `/api/grammar-attempts/${activeAttempt.id}/answers`;
    const run = clientRunRef.current;
    const res = await grammarFetch(endpoint, {
      method: 'POST',
      body: JSON.stringify({
        ...answerPayload,
        guestId,
        studentName: studentName.trim(),
        shareToken: accessToken,
        attemptToken,
        ...(isPreparedAttempt ? {
          clientRunId: run.clientRunId,
          runSecret: run.runSecret,
          startedAt: run.startedAt,
          grammarSetVersion: activeAttempt.grammarSetVersion
        } : {})
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Không lưu được câu trả lời.');

    if (isPreparedAttempt) {
      if (!data.attempt || !data.answer) {
        throw new Error('Phản hồi kích hoạt lượt làm không hợp lệ.');
      }
      const activatedAttempt = {
        ...data.attempt,
        attemptToken: data.attempt.attemptToken || attemptToken
      } as GrammarAttempt;
      storeAttemptToken(activatedAttempt.id, activatedAttempt.attemptToken);
      setAttempt(activatedAttempt);
    } else {
      setAttempt(prev => prev ? {
        ...prev,
        answers: [...(prev.answers || []).filter(answer => answer.attemptQuestionId !== answerPayload.attemptQuestionId), data.answer]
      } : prev);
    }

    return data;
  };

  const saveSentenceAnswer = async (questionId: string, textAnswer: string, reveal = false) => {
    const active = activeAttemptRef.current;
    if (!active || active.status === 'completed') throw new Error('Lượt làm bài đã đóng.');
    const prepared = LAZY_SESSION_V3_ENABLED && active.status === 'prepared', run = clientRunRef.current;
    const attemptToken = active.attemptToken || getStoredAttemptToken(active.id) || run.runSecret;
    const response = await grammarFetch(prepared ? `/api/grammar-sets/${active.grammarSetId}/attempts/activate` : `/api/grammar-attempts/${active.id}/answers`, {
      method: 'POST', body: JSON.stringify({ attemptQuestionId: questionId, textAnswer, sentenceDraft: true, ...(reveal ? { revealSentenceFeedback: true } : {}), guestId, studentName: studentName.trim(), shareToken: accessToken, attemptToken,
        ...(prepared ? { ...run, grammarSetVersion: active.grammarSetVersion } : {}) }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Không lưu được thứ tự thẻ.');
    if (!data.attempt || data.attempt.id !== active.id) throw new Error('Phản hồi lưu câu sắp xếp không hợp lệ.');
    if (!mounted.current || activeAttemptRef.current?.id !== active.id) return;
    const updated = { ...data.attempt, attemptToken: data.attempt.attemptToken || attemptToken } as GrammarAttempt;
    activeAttemptRef.current = updated; storeAttemptToken(updated.id, updated.attemptToken); setAttempt(updated);
    // Never replace the current tile order/text with an older autosave response.
    return data;
  };
  sentenceSender.current = async (id, text) => { await saveSentenceAnswer(id, text); };

  const checkSentenceAnswer = async (questionId: string, textAnswer: string) => {
    if (sentenceNavigation.current || !textAnswer.trim()) return;
    sentenceNavigation.current = true; setSentenceNavigating(true); setSentenceChecking(true); setError('');
    try {
      await sentenceSaver.current?.flush();
      const data = await saveSentenceAnswer(questionId, textAnswer, true);
      if (!data?.feedback) throw new Error('Không tải được đáp án của câu này.');
      if (mounted.current) setFeedbackByQuestion(previous => ({ ...previous, [questionId]: data.feedback }));
    } catch (err: any) {
      if (mounted.current) setError(err.message || 'Không xem được đáp án. Vui lòng thử lại.');
    } finally {
      sentenceNavigation.current = false;
      if (mounted.current) { setSentenceNavigating(false); setSentenceChecking(false); }
    }
  };

  const leaveSentence = async (action: () => void) => {
    if (sentenceNavigation.current) return;
    sentenceNavigation.current = true; setSentenceNavigating(true);
    try { await sentenceSaver.current?.flush(); action(); }
    catch { /* The latest frame is retained and the autosave error/retry is shown below. */ }
    finally { sentenceNavigation.current = false; if (mounted.current) setSentenceNavigating(false); }
  };

  const answerQuestion = async (attemptQuestionId: string, selectedOptionId: string) => {
    if (!attempt) return;
    if (feedbackByQuestion[attemptQuestionId] || answerRequestsRef.current.has(attemptQuestionId)) return;

    const previousSelectedOptionId = selectedOptions[attemptQuestionId];
    answerRequestsRef.current.add(attemptQuestionId);
    setSavingQuestionIds(prev => ({ ...prev, [attemptQuestionId]: true }));
    setSelectedOptions(prev => ({ ...prev, [attemptQuestionId]: selectedOptionId }));
    setError('');
    try {
      const data = await saveGrammarAnswer(attempt, { attemptQuestionId, selectedOptionId });
      if (data.answer?.selectedOptionId) {
        setSelectedOptions(prev => ({ ...prev, [attemptQuestionId]: data.answer.selectedOptionId }));
      }
      if (data.feedback) {
        setFeedbackByQuestion(prev => ({ ...prev, [attemptQuestionId]: data.feedback }));
      }
    } catch (err: any) {
      setSelectedOptions(prev => {
        if (prev[attemptQuestionId] !== selectedOptionId) return prev;
        const next = { ...prev };
        if (previousSelectedOptionId) {
          next[attemptQuestionId] = previousSelectedOptionId;
        } else {
          delete next[attemptQuestionId];
        }
        return next;
      });
      setError(err.message);
    } finally {
      answerRequestsRef.current.delete(attemptQuestionId);
      setSavingQuestionIds(prev => {
        const next = { ...prev };
        delete next[attemptQuestionId];
        return next;
      });
    }
  };

  const answerRewriteQuestion = async (attemptQuestionId: string) => {
    if (!attempt) return;
    if (feedbackByQuestion[attemptQuestionId] || answerRequestsRef.current.has(attemptQuestionId)) return;

    const textAnswer = (textAnswers[attemptQuestionId] ?? attempt.answers.find(answer => answer.attemptQuestionId === attemptQuestionId)?.textAnswer ?? '').trim();
    if (!textAnswer) {
      setError('Vui lòng nhập câu trả lời.');
      return;
    }

    answerRequestsRef.current.add(attemptQuestionId);
    setSavingQuestionIds(prev => ({ ...prev, [attemptQuestionId]: true }));
    setError('');
    try {
      const data = await saveGrammarAnswer(attempt, { attemptQuestionId, textAnswer });
      setTextAnswers(prev => ({ ...prev, [attemptQuestionId]: data.answer?.textAnswer || textAnswer }));
      if (data.feedback) {
        setFeedbackByQuestion(prev => ({ ...prev, [attemptQuestionId]: data.feedback }));
      }
    } catch (err: any) {
      setError(err.message);
    } finally {
      answerRequestsRef.current.delete(attemptQuestionId);
      setSavingQuestionIds(prev => {
        const next = { ...prev };
        delete next[attemptQuestionId];
        return next;
      });
    }
  };

  const submitAttempt = async () => {
    if (!attempt || sentenceNavigation.current) return;
    sentenceNavigation.current = true;
    setLoading(true);
    setError('');
    try {
      await sentenceSaver.current?.flush();
      const active = activeAttemptRef.current;
      if (!active || active.status === 'prepared') throw new Error('Vui lòng trả lời ít nhất một câu trước khi nộp bài.');
      const res = await grammarFetch(`/api/grammar-attempts/${active.id}/submit`, {
        method: 'POST',
        body: JSON.stringify({
          guestId,
          studentName: studentName.trim(),
          shareToken: accessToken,
          attemptToken: active.attemptToken || getStoredAttemptToken(active.id)
        })
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không nộp được bài.');
      sentenceSaver.current?.dispose(); activeAttemptRef.current = null;
      setAttempt(null);
      setReview(data);
      await loadAttempts(true);
    } catch (err: any) {
      setError(err.message);
    } finally {
      sentenceNavigation.current = false;
      setLoading(false);
    }
  };

  const openReview = async (attemptId: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await grammarFetch(grammarUrlWithGuestQuery(`/api/grammar-attempts/${attemptId}/review`, getStoredAttemptToken(attemptId)));
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không mở được bài làm.');
      setReview(data);
      setAttempt(null);
    } catch (err: any) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  };

  const currentQuestion = attempt?.questions?.[currentIndex];
  const answeredCount = attempt ? attempt.answers.length : 0;
  const currentQuestionFeedback = currentQuestion ? feedbackByQuestion[currentQuestion.id] : undefined;
  const currentQuestionIsSaving = currentQuestion ? Boolean(savingQuestionIds[currentQuestion.id]) : false;
  const currentQuestionIsRewrite = Boolean(
    currentQuestion && (currentQuestion.questionType === 'rewrite' || grammarSet.questionType === 'rewrite')
  );
  const currentQuestionHasSavedAnswer = Boolean(
    currentQuestion && attempt?.answers.some(answer => answer.attemptQuestionId === currentQuestion.id)
  );
  const currentTextAnswer = currentQuestion ? textAnswers[currentQuestion.id] ?? attempt?.answers.find(answer => answer.attemptQuestionId === currentQuestion.id)?.textAnswer ?? '' : '';
  const sentenceTokens = currentQuestionIsRewrite && currentQuestion?.rewriteInput === 'rearrange' ? grammarSentenceTokens(currentQuestion.questionSnapshot) : null;
  const sentenceOrder = sentenceTokens && currentQuestion ? sentenceOrders[currentQuestion.id] ?? grammarSentenceOrder(sentenceTokens, currentTextAnswer) : null;
  const currentQuestionIsRearrange = Boolean(sentenceTokens && sentenceOrder);

  return (
    <div id="grammar-learning-root" className="min-h-screen bg-gray-50 text-gray-900">
      <header className="grammar-header sticky top-0 z-20 bg-white border-b border-gray-200">
        <div className="grammar-header-inner max-w-5xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <button id="grammar-back-btn" disabled={sentenceNavigating || loading && Boolean(attempt)} onClick={() => void leaveSentence(onBack)} className="grammar-button grammar-button-secondary">
            <ArrowLeft size={20} aria-hidden="true" />
            Thoát ra
          </button>
          <div className="grammar-lesson-heading text-center min-w-0">
            <p className="text-[10px] font-black uppercase text-blue-600 tracking-widest">{grammarSet.questionType === 'rewrite' ? 'Luyện tự luận' : 'Luyện ngữ pháp'}</p>
            <h1 className="font-black text-gray-900 truncate">{grammarSet.title}</h1>
          </div>
          <div className="grammar-student-chip text-xs font-bold text-gray-500"><UserRound size={24} aria-hidden="true" /><span>{user?.name || studentName || 'Học sinh'}</span></div>
        </div>
      </header>

      <main className="grammar-main max-w-5xl mx-auto p-4 py-8 space-y-6">
        {error && (
          <div className="grammar-error rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm font-bold text-rose-700" role="alert">{error}</div>
        )}

        {identityStatus === 'checking' && !attempt && !review && (
          <div className="grammar-panel bg-white rounded-3xl p-8 border border-gray-100 shadow-xl text-center" role="status">
            <p className="text-sm font-bold text-gray-600">Đang kiểm tra hồ sơ học sinh...</p>
          </div>
        )}

        {identityStatus === 'needs_name' && !attempt && !review && (
          <div className="grammar-panel bg-white rounded-3xl p-8 border border-gray-100 shadow-xl text-center space-y-6" id="grammar-name-prompt-container">
            <div className="w-16 h-16 bg-emerald-50 text-emerald-600 rounded-full flex items-center justify-center mx-auto">
              <BookOpen size={32} />
            </div>
            <div className="space-y-2">
              <h2 className="text-2xl font-black text-gray-800">{grammarSet.questionType === 'rewrite' ? 'Bắt đầu luyện tự luận!' : 'Bắt đầu luyện ngữ pháp!'}</h2>
              <p className="text-gray-500 text-sm max-w-sm mx-auto">
                Hãy nhập tên của em để lưu điểm, xem lại bài làm và theo dõi kết quả học tập.
              </p>
            </div>

            <div className="max-w-sm mx-auto flex flex-col sm:flex-row gap-3">
              <input
                type="text"
                placeholder="Nhập họ và tên của em..."
                  disabled={nameSaving}
                  value={studentName}
                  onChange={(event) => setStudentName(event.target.value)}
                  maxLength={STUDENT_NAME_MAX_LENGTH}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' && !nameSaving) persistStudentName(studentName);
                }}
                className="flex-1 p-4 border-2 border-gray-200 rounded-2xl font-semibold outline-none focus:border-emerald-500 focus:ring-4 focus:ring-emerald-500/10 text-center text-lg"
                id="grammar-student-name-input"
                aria-label="Họ và tên học sinh"
              />
              <button
                onClick={() => persistStudentName(studentName)}
                disabled={!studentName.trim() || nameSaving}
                className="grammar-button grammar-button-primary whitespace-nowrap"
                id="grammar-submit-name-btn"
              >
                {nameSaving ? 'Đang lưu...' : 'Bắt đầu học'}
              </button>
            </div>
          </div>
        )}

        {nameSubmitted && !attempt && !review && (
          <div className="grammar-panel grammar-intro bg-white rounded-3xl border border-gray-200 shadow-sm p-6 space-y-5">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h2 className="text-2xl font-black text-gray-900">{grammarSet.title}</h2>
                <p className="mt-1 text-sm text-gray-500">{grammarSet.description}</p>
              </div>
              <span className="px-3 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-100 text-xs font-black">
                {grammarSet.questions?.length || 0} câu
              </span>
            </div>
            <div className="grammar-metadata grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="rounded-2xl border border-gray-100 bg-gray-50 p-4 text-sm font-bold">Lớp: {formatGradeLabel(grammarSet.gradeLevel)}</div>
              <div className="rounded-2xl border border-gray-100 bg-gray-50 p-4 text-sm font-bold">Chủ đề: {grammarSet.topic || grammarSet.subject}</div>
              <div className="rounded-2xl border border-gray-100 bg-gray-50 p-4 text-sm font-bold flex items-center gap-2">
                <Clock size={16} /> {grammarSet.timeLimitMinutes ? `${grammarSet.timeLimitMinutes} phút` : 'Không giới hạn'}
              </div>
            </div>
            <button
              onClick={() => void startAttempt()}
              disabled={loading}
              id="grammar-start-btn"
              className="grammar-button grammar-button-primary w-full"
            >
              {loading ? 'Đang mở lượt làm...' : readGrammarPassageRun(user?.id || guestId, grammarSet.id) ? 'Tiếp tục bài đang làm' : 'Bắt đầu làm bài'}
            </button>
            {readGrammarPassageRun(user?.id || guestId, grammarSet.id) && <button type="button" disabled={loading} onClick={() => void startAttempt(true)} className="grammar-button grammar-button-secondary w-full">Bắt đầu lượt mới</button>}
          </div>
        )}

        {attempt && grammarDisplayMode(attempt.displayMode) !== 'standard' && <GrammarPassageRun key={attempt.id} attempt={attempt} run={clientRunRef.current} lazy={LAZY_SESSION_V3_ENABLED} guestId={guestId} studentName={studentName.trim()} shareToken={accessToken} fetcher={grammarFetch} onAttempt={updated => { storeAttemptToken(updated.id, updated.attemptToken); setAttempt(updated); }} onComplete={completed => { storeGrammarPassageRun(user?.id || guestId, grammarSet.id, null); setAttempt(null); setReview(completed); void loadAttempts(true); }} />}

        {attempt && currentQuestion && grammarDisplayMode(attempt.displayMode) === 'standard' && (
          <div className="grammar-panel grammar-attempt bg-white rounded-3xl border border-gray-200 shadow-sm p-6 space-y-5">
            <div className="grammar-progress flex items-center justify-between gap-3" aria-live="polite">
              <span className="grammar-question-counter text-sm font-black text-gray-700">Câu {currentIndex + 1}/{attempt.questions.length}</span>
              <span className="grammar-answered-counter text-xs font-bold text-blue-700 bg-blue-50 border border-blue-100 rounded-full px-3 py-1">
                Đã trả lời {answeredCount}/{attempt.questions.length}
              </span>
            </div>
            {currentQuestionIsRearrange ? <GrammarSentenceBuilder key={`${attempt.id}:${currentQuestion.id}`} tokens={sentenceTokens!} order={sentenceOrder!}
              onChange={order => {
                if (sentenceNavigation.current || loading) return;
                const text = grammarSentenceText(sentenceTokens!, order);
                setError('');
                setFeedbackByQuestion(previous => {
                  if (!previous[currentQuestion.id]) return previous;
                  const next = { ...previous }; delete next[currentQuestion.id]; return next;
                });
                setSentenceOrders(previous => ({ ...previous, [currentQuestion.id]: order })); setTextAnswers(previous => ({ ...previous, [currentQuestion.id]: text }));
                sentenceSaver.current?.change(currentQuestion.id, text);
              }} disabled={sentenceNavigating || loading} image={currentQuestion.imageSnapshot}
              onCheck={grammarSet.showExplanationImmediately ? () => void checkSentenceAnswer(currentQuestion.id, currentTextAnswer) : undefined} checking={sentenceChecking} /> : <div className="grammar-question rounded-3xl border border-gray-200 bg-gray-50 p-6 text-center">
              <p className="text-xl font-black text-gray-900">{currentQuestion.questionSnapshot}</p>
              <GrammarQuestionImage image={currentQuestion.imageSnapshot} />
            </div>}
            {currentQuestionIsRewrite ? !currentQuestionIsRearrange && (
              <div className="grammar-rewrite space-y-3">
                <label htmlFor="grammar-answer-input" className="grammar-answer-label">Câu trả lời của em</label>
                <textarea
                  id="grammar-answer-input"
                  value={currentTextAnswer}
                  onChange={event => setTextAnswers(prev => ({ ...prev, [currentQuestion.id]: event.target.value }))}
                  disabled={currentQuestionIsSaving || Boolean(currentQuestionFeedback)}
                  className="min-h-36 w-full rounded-2xl border-2 border-blue-200 bg-white p-4 text-base font-bold text-gray-900 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100 disabled:bg-gray-50"
                  placeholder="Nhập câu trả lời của em..."
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                />
                <button
                  onClick={() => answerRewriteQuestion(currentQuestion.id)}
                  disabled={currentQuestionIsSaving || Boolean(currentQuestionFeedback) || !currentTextAnswer.trim()}
                  id="grammar-answer-btn"
                  className="grammar-button grammar-button-primary w-full"
                >
                  {currentQuestionIsSaving
                    ? 'Đang lưu câu trả lời...'
                    : currentQuestionHasSavedAnswer ? 'Cập nhật câu trả lời' : 'Trả lời'}
                </button>
              </div>
            ) : (
              <div className="grammar-options grid grid-cols-1 gap-3">
                {currentQuestion.optionsSnapshot.map((option, index) => {
                  const selected = selectedOptions[currentQuestion.id] === option.id;
                  const isCorrectOption = currentQuestionFeedback?.correctOptionId === option.id;
                  const isWrongSelection = Boolean(currentQuestionFeedback && selected && !currentQuestionFeedback.isCorrect);
                  return (
                  <button
                    key={option.id}
                    onClick={() => answerQuestion(currentQuestion.id, option.id)}
                    disabled={currentQuestionIsSaving}
                    data-feedback-locked={currentQuestionFeedback ? 'true' : undefined}
                    data-answer-state={isCorrectOption ? 'correct' : isWrongSelection ? 'incorrect' : selected ? 'selected' : 'idle'}
                    aria-pressed={selected}
                    className={`grammar-option w-full text-left ${
                      isCorrectOption
                        ? 'cursor-default'
                        : isWrongSelection
                          ? 'cursor-default'
                          : currentQuestionFeedback ? 'cursor-default' : ''
                    }`}
                  >
                    <span className="grammar-option-letter inline-flex items-center justify-center font-black">
                      {String.fromCharCode(65 + index)}
                    </span>
                    <span className="grammar-option-text">{option.text}</span>
                    {isCorrectOption && <CheckCircle2 size={18} className="ml-3 inline-block align-middle" />}
                    {isWrongSelection && <XCircle size={18} className="ml-3 inline-block align-middle" />}
                  </button>
                  );
                })}
              </div>
            )}
            {currentQuestionIsRearrange && sentenceSave.error && <div id="grammar-sentence-save-status" className="grammar-error rounded-xl p-4" data-save-state="error">
              <p role="alert" aria-live="polite">Chưa lưu được thay đổi: {sentenceSave.error}</p>
              <button type="button" id="grammar-sentence-retry" className="grammar-button grammar-button-secondary" disabled={sentenceSave.saving || sentenceNavigating || loading} onClick={() => { setError(''); void sentenceSaver.current?.flush().catch(() => { /* State above retains the retry error. */ }); }}>Thử lưu lại</button>
            </div>}
            {currentQuestionIsSaving && (
              <div className="grammar-saving rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm font-bold text-blue-800" role="status">
                Đang lưu đáp án...
              </div>
            )}
            {currentQuestionFeedback && (
              <div role="status" data-feedback-state={currentQuestionFeedback.isCorrect ? 'correct' : 'incorrect'} className={`grammar-feedback rounded-2xl border p-4 ${
                currentQuestionFeedback.isCorrect
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                  : 'border-rose-300 bg-rose-50 text-rose-900'
              }`}>
                <div className="flex items-center gap-2 font-black">
                  {currentQuestionFeedback.isCorrect ? <CheckCircle2 size={20} /> : <XCircle size={20} />}
                  {currentQuestionFeedback.isCorrect ? 'Chính xác!' : 'Chưa chính xác.'}
                </div>
                {currentQuestionIsRewrite && currentQuestionFeedback.correctAnswer && (
                  <p className="mt-2 text-sm leading-relaxed">
                    <strong>Đáp án đúng:</strong> {currentQuestionFeedback.correctAnswer}
                  </p>
                )}
                {currentQuestionFeedback.explanation && (
                  <p className="mt-2 text-sm leading-relaxed">
                    <strong>Giải Thích:</strong> {currentQuestionFeedback.explanation}
                  </p>
                )}
              </div>
            )}
            <div className="grammar-navigation flex flex-col sm:flex-row justify-between gap-3">
              <button
                onClick={() => void leaveSentence(() => setCurrentIndex(Math.max(0, currentIndex - 1)))}
                disabled={currentIndex === 0 || currentQuestionIsSaving || sentenceNavigating || loading}
                id="grammar-prev-btn"
                className="grammar-button grammar-button-secondary"
              >
                <ChevronLeft size={24} aria-hidden="true" /> Câu trước
              </button>
              {currentIndex < attempt.questions.length - 1 ? (
                <button
                  onClick={() => void leaveSentence(() => setCurrentIndex(currentIndex + 1))}
                  disabled={currentQuestionIsSaving || !currentQuestionIsRearrange && !currentQuestionHasSavedAnswer || sentenceNavigating || loading}
                  id="grammar-next-btn"
                  className="grammar-button grammar-button-primary"
                >
                  Câu tiếp theo <ChevronRight size={24} aria-hidden="true" />
                </button>
              ) : (
                <button id="grammar-submit-btn" onClick={submitAttempt} disabled={loading || sentenceNavigating || currentQuestionIsSaving || !currentQuestionIsRearrange && !currentQuestionHasSavedAnswer} className="grammar-button grammar-button-submit">
                  <Send size={22} aria-hidden="true" /> Nộp bài
                </button>
              )}
            </div>
          </div>
        )}

        {review && (
          <div className="grammar-panel grammar-review bg-white rounded-3xl border border-gray-200 shadow-sm p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-4">
              <div>
                <h2 className="text-xl font-black text-gray-900">Xem lại bài làm</h2>
                <p className="text-sm font-semibold text-gray-500">Hoàn thành: {formatVietnamDateTime(review.completedAt)}</p>
              </div>
              <div className="text-right">
                <p className="text-3xl font-black text-blue-700">{review.score}/{review.maxScore}</p>
                <p className="text-xs font-bold text-gray-500">Đúng {review.correctCount} - Sai {review.wrongCount} - Bỏ trống {review.unansweredCount}</p>
              </div>
            </div>
            {review.displayMode === 'mixed' ? <GrammarMixedView attempt={{ ...review, displayMode: 'mixed', contentVersion: 2, blocksSnapshot: review.blocksSnapshot || [] }} selected={Object.fromEntries(review.answers.filter(answer => answer.selectedOptionId).map(answer => [answer.attemptQuestionId, answer.selectedOptionId!]))} review /> : grammarDisplayMode(review.displayMode) !== 'standard' ? <GrammarPassageView attempt={review} selected={Object.fromEntries(review.answers.filter(answer => answer.selectedOptionId).map(answer => [answer.attemptQuestionId, answer.selectedOptionId!]))} review /> : <div className="space-y-4">
              {review.questions.map((question, index) => {
                const answer = review.answers.find(item => item.attemptQuestionId === question.id);
                const isRewrite = question.questionType === 'rewrite' || grammarSet.questionType === 'rewrite';
                const canShowCorrectAnswers = Boolean(question.correctOptionId);
                return (
                  <div key={question.id} className="grammar-review-question rounded-2xl border border-gray-200 overflow-hidden">
                    <div className="bg-gray-50 p-4 border-b border-gray-200">
                      <p className="text-sm font-black text-gray-900">Câu {index + 1}: {question.questionSnapshot}</p>
                      <GrammarQuestionImage image={question.imageSnapshot} />
                    </div>
                    <div className="p-4 space-y-2">
                      {isRewrite ? (
                        <>
                          <div className={`rounded-xl border p-3 text-sm ${
                            typeof answer?.isCorrect !== 'boolean'
                              ? 'border-blue-200 bg-blue-50 text-blue-900'
                              : answer.isCorrect
                                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                                : 'border-rose-300 bg-rose-50 text-rose-900'
                          }`}>
                            <strong>Câu trả lời của em:</strong> {answer?.textAnswer || 'Chưa trả lời'}
                          </div>
                          {question.correctAnswerSnapshot && (
                            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm text-emerald-900">
                              <strong>Đáp án đúng:</strong> {question.correctAnswerSnapshot}
                            </div>
                          )}
                        </>
                      ) : question.optionsSnapshot.map(option => {
                        const isSelected = answer?.selectedOptionId === option.id;
                        const isCorrect = canShowCorrectAnswers && question.correctOptionId === option.id;
                        return (
                          <div key={option.id} className={`rounded-xl border px-3 py-2 text-sm font-bold flex items-center justify-between ${
                            isCorrect
                              ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                              : isSelected
                                ? canShowCorrectAnswers
                                  ? 'bg-rose-50 border-rose-300 text-rose-900'
                                  : 'bg-blue-50 border-blue-300 text-blue-900'
                                : 'bg-white border-gray-200 text-gray-700'
                          }`}>
                            <span>{option.text}</span>
                            {isCorrect && <CheckCircle2 size={16} />}
                            {isSelected && !isCorrect && canShowCorrectAnswers && <XCircle size={16} />}
                          </div>
                        );
                      })}
                      {question.explanationSnapshot && (
                      <div className="rounded-xl bg-blue-50 border border-blue-100 p-3 text-sm text-blue-900">
                        <strong>Giải Thích:</strong> {question.explanationSnapshot}
                      </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>}
            <button id="grammar-review-back-btn" onClick={() => setReview(null)} className="grammar-button grammar-button-secondary w-full">
              Quay lại danh sách
            </button>
          </div>
        )}

        {!attempt && !review && attempts.length > 0 && (
          <div className="grammar-panel grammar-history bg-white rounded-3xl border border-gray-200 shadow-sm p-6 space-y-4">
            <h3 className="font-black text-gray-900 flex items-center gap-2"><FileText size={18} /> Lịch sử làm bài</h3>
            <div className="space-y-2">
              {attempts.map((item, index) => (
                <button
                  key={item.id}
                  onClick={() => item.status === 'completed' && openReview(item.id)}
                  className="grammar-history-item w-full p-4 text-left flex items-center justify-between gap-3"
                >
                  <span className="font-bold text-gray-900">Lần {attempts.length - index} - {item.score}/{item.maxScore} điểm - {formatVietnamDateTime(item.completedAt || item.createdAt)}</span>
                  <span className="text-xs font-black text-blue-700">{item.status === 'completed' ? 'Xem lại' : 'Đang làm'}</span>
                </button>
              ))}
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
