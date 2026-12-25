import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkCheck,
  BookOpen,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Headphones,
  Loader2,
  Mic,
  MicOff,
  RefreshCw,
  Send,
  Sparkles,
  Square,
  Target,
  Volume2,
  XCircle,
} from 'lucide-react';
import type {
  AppState,
  DailySessionProgress,
  DailyVocabWord,
  ProficiencyLevel,
  QuizQuestion,
  SavedDailySession,
  SuggestedWord,
} from '../types';
import { generateDailySession } from '../services/api';
import { maxVoiceEngine } from '../services/voiceEngine';
import {
  LEVEL_META,
  buildWeeklyPlan,
  computeDailySessionCompletionPercent,
  getLevelMasteryPercent,
  isLevelRecommendedUnlocked,
} from '../utils/learning';
import { getTodayKey } from '../utils/analytics';
import { collectRecentMistakes } from '../utils/srs';
import { MaxAvatar } from './MaxAvatar';

interface DailySessionViewProps {
  state: AppState;
  onChangeLevel: (level: ProficiencyLevel) => void;
  onOpenPlacementTest: () => void;
  onSaveDailySession: (key: string, session: SavedDailySession) => void;
  onCompleteDailySession: (session: SavedDailySession, scorePercent: number) => void;
  onSaveVocab: (word: SuggestedWord, source: string) => void;
  onNavigate: (target: 'call' | 'practice' | 'roleplay' | 'progress') => void;
}

const STEPS = [
  { step: 1 as const, label: 'Vocabulary', minutes: 4, icon: BookOpen },
  { step: 2 as const, label: 'Grammar', minutes: 4, icon: Target },
  { step: 3 as const, label: 'Speaking', minutes: 7, icon: Mic },
  { step: 4 as const, label: 'Listening', minutes: 3, icon: Headphones },
  { step: 5 as const, label: 'Review', minutes: 2, icon: ClipboardCheck },
];

type SpeechRecInstance = {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: { results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getSpeechRecognitionCtor(): (new () => SpeechRecInstance) | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecInstance;
    webkitSpeechRecognition?: new () => SpeechRecInstance;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function DailySessionView({
  state,
  onChangeLevel,
  onOpenPlacementTest,
  onSaveDailySession,
  onCompleteDailySession,
  onSaveVocab,
  onNavigate,
}: DailySessionViewProps) {
  const level = state.profile.level;
  const todayKey = getTodayKey();
  const sessionKey = `${todayKey}:${level}`;
  const saved: SavedDailySession | null = state.dailySessions[sessionKey] || null;

  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [playingAudioId, setPlayingAudioId] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);

  // Speaking practice state (Part 3)
  const [speakInput, setSpeakInput] = useState('');
  const [speakingTurnBusy, setSpeakingTurnBusy] = useState(false);
  const [streamingReply, setStreamingReply] = useState('');
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);
  const [listeningMic, setListeningMic] = useState(false);
  const [micNote, setMicNote] = useState<string | null>(null);
  const recRef = useRef<SpeechRecInstance | null>(null);
  const speakEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    return () => {
      try {
        recRef.current?.stop();
      } catch {
        // Ignore
      }
      maxVoiceEngine.stop();
    };
  }, []);

  useEffect(() => {
    speakEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [saved?.progress.speakingMessages.length, streamingReply]);

  const savedWordsLower = useMemo(
    () => new Set(state.vocab.map((v) => v.word.toLowerCase())),
    [state.vocab]
  );

  const weeklyPlan = useMemo(
    () => buildWeeklyPlan(level, state.profile.learningGoals, state.dailySessions),
    [level, state.profile.learningGoals, state.dailySessions]
  );

  const todayPlan = weeklyPlan.find((d) => d.isToday) || weeklyPlan[0];

  const recentMistakes = useMemo(() => collectRecentMistakes(state, 8), [state]);

  const handleGenerate = async (forceNew = false) => {
    if (generating) return;
    setGenerating(true);
    setError(null);
    try {
      const knownWords = state.vocab.slice(0, 25).map((v) => v.word);

      const content = await generateDailySession({
        level,
        date: todayKey,
        learnerName: state.profile.name,
        dayFocus: todayPlan.focus,
        goals: state.profile.learningGoals,
        knownWords,
        recentMistakes,
        variation: forceNew ? `regen-${Date.now()}` : undefined,
      });

      const now = new Date().toISOString();
      const progress: DailySessionProgress = {
        sessionId: content.id,
        date: todayKey,
        level,
        currentStep: 1,
        completedSteps: [],
        vocabAnswers: {},
        grammarAnswers: {},
        listeningAnswers: {},
        speakingMessages: [
          {
            role: 'max',
            text: content.speaking.starterLine,
            timestamp: now,
          },
        ],
        mistakes: [],
        completed: false,
        startedAt: now,
        updatedAt: now,
      };
      onSaveDailySession(sessionKey, { content, progress });
      setShowTranscript(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to generate today’s daily session.');
    } finally {
      setGenerating(false);
    }
  };

  const updateProgress = (updater: (p: DailySessionProgress) => DailySessionProgress) => {
    if (!saved) return;
    const nextProgress: DailySessionProgress = {
      ...updater(saved.progress),
      updatedAt: new Date().toISOString(),
    };
    onSaveDailySession(sessionKey, { content: saved.content, progress: nextProgress });
  };

  const goToStep = (step: 1 | 2 | 3 | 4 | 5) => {
    maxVoiceEngine.stop();
    setPlayingAudioId(null);
    updateProgress((p) => ({ ...p, currentStep: step }));
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const markStepDoneAndNext = (step: 1 | 2 | 3 | 4) => {
    maxVoiceEngine.stop();
    setPlayingAudioId(null);
    const nextStep = Math.min(5, step + 1) as 1 | 2 | 3 | 4 | 5;
    updateProgress((p) => ({
      ...p,
      completedSteps: p.completedSteps.includes(step) ? p.completedSteps : [...p.completedSteps, step],
      currentStep: nextStep,
    }));
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const playTts = async (id: string, text: string, style?: string) => {
    if (playingAudioId === id) {
      maxVoiceEngine.stop();
      setPlayingAudioId(null);
      return;
    }
    setPlayingAudioId(id);
    await maxVoiceEngine.speak(text, {
      voice: state.profile.voice.voiceId,
      accent: state.profile.voice.accent,
      speakingSpeed: state.profile.voice.speakingSpeed,
      qualityMode: state.profile.voice.qualityMode,
      style,
    });
    setPlayingAudioId((prev) => (prev === id ? null : prev));
  };

  const handleSaveWord = (w: DailyVocabWord) => {
    if (savedWordsLower.has(w.word.toLowerCase())) return;
    onSaveVocab(
      {
        word: w.word,
        meaning: w.meaning,
        example: w.example,
        synonyms: w.synonyms,
        difficulty: level,
      },
      `Daily Session (${LEVEL_META[level].cefr})`
    );
  };

  const handleAnswerQuiz = (
    section: 'vocab' | 'grammar' | 'listening',
    q: QuizQuestion,
    choiceIdx: number
  ) => {
    const isCorrect = choiceIdx === q.correctIndex;
    updateProgress((p) => {
      const nextMistakes = [...p.mistakes];
      if (!isCorrect) {
        const label = section === 'vocab' ? 'Vocabulary' : section === 'grammar' ? 'Grammar' : 'Listening';
        const note = `${q.prompt} — Correct: "${q.options[q.correctIndex]}"`;
        if (!nextMistakes.some((m) => m.note === note)) {
          nextMistakes.push({ topic: label, note });
        }
      }
      if (section === 'vocab') {
        return { ...p, vocabAnswers: { ...p.vocabAnswers, [q.id]: choiceIdx }, mistakes: nextMistakes };
      }
      if (section === 'grammar') {
        return { ...p, grammarAnswers: { ...p.grammarAnswers, [q.id]: choiceIdx }, mistakes: nextMistakes };
      }
      return { ...p, listeningAnswers: { ...p.listeningAnswers, [q.id]: choiceIdx }, mistakes: nextMistakes };
    });
  };

  const computeQuizScore = (s: SavedDailySession) => {
    const all: Array<{ q: QuizQuestion; a?: number }> = [
      ...s.content.vocabulary.quiz.map((q) => ({ q, a: s.progress.vocabAnswers[q.id] })),
      ...s.content.grammar.exercises.map((q) => ({ q, a: s.progress.grammarAnswers[q.id] })),
      ...s.content.listening.questions.map((q) => ({ q, a: s.progress.listeningAnswers[q.id] })),
    ];
    if (all.length === 0) return 0;
    const correct = all.filter((x) => x.a === x.q.correctIndex).length;
    return Math.round((correct / all.length) * 100);
  };

  const handleSendSpeakingTurn = async (overrideText?: string) => {
    if (!saved || speakingTurnBusy) return;
    const text = (overrideText ?? speakInput).trim();
    if (!text) return;

    setSpeakInput('');
    setMicNote(null);
    setSpeakingTurnBusy(true);
    setStreamingReply('');

    const userEntry = { role: 'user' as const, text, timestamp: new Date().toISOString() };
    const updatedMessages = [...saved.progress.speakingMessages, userEntry];
    updateProgress((p) => ({ ...p, speakingMessages: updatedMessages }));

    try {
      const result = await maxVoiceEngine.streamVoiceTurn(
        {
          messages: updatedMessages.map((m) => ({ role: m.role, text: m.text })),
          level,
          accent: state.profile.voice.accent,
          voice: state.profile.voice.voiceId,
          speakingSpeed: state.profile.voice.speakingSpeed,
          qualityMode: state.profile.voice.qualityMode,
          learnerName: state.profile.name,
          topic: saved.content.title,
        },
        {
          onTextDelta: (partial) => setStreamingReply(partial),
          onFirstAudio: (ms) => setLastLatencyMs(ms),
        }
      );

      if (result.reply) {
        if (result.ttfaMs) setLastLatencyMs(result.ttfaMs);
        updateProgress((p) => ({
          ...p,
          speakingMessages: [
            ...updatedMessages,
            { role: 'max', text: result.reply, timestamp: new Date().toISOString() },
          ],
        }));
      }
    } catch (err) {
      setMicNote(err instanceof Error ? err.message : 'Unable to reach Max right now.');
    } finally {
      setStreamingReply('');
      setSpeakingTurnBusy(false);
    }
  };

  const toggleSpeakingMic = () => {
    if (listeningMic) {
      try {
        recRef.current?.stop();
      } catch {
        // Ignore
      }
      setListeningMic(false);
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setMicNote('Speech recognition is not supported in this browser. Type your response below.');
      return;
    }

    maxVoiceEngine.stop();
    setMicNote(null);
    const rec = new Ctor();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = 'en-US';
    let finalTranscript = '';

    rec.onresult = (event) => {
      let interim = '';
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        if (res.isFinal) finalTranscript += `${res[0].transcript} `;
        else interim += res[0].transcript;
      }
      setSpeakInput((finalTranscript || interim).trim());
    };

    rec.onerror = (event) => {
      setListeningMic(false);
      if (event.error === 'not-allowed') {
        setMicNote('Microphone access was blocked. Allow microphone permission in your browser settings.');
      } else if (event.error !== 'no-speech' && event.error !== 'aborted') {
        setMicNote(`Microphone error: ${event.error || 'unknown'}.`);
      }
    };

    rec.onend = () => {
      setListeningMic(false);
      const cleaned = finalTranscript.trim();
      if (cleaned) {
        void handleSendSpeakingTurn(cleaned);
      }
    };

    recRef.current = rec;
    setListeningMic(true);
    try {
      rec.start();
    } catch {
      setListeningMic(false);
      setMicNote('Could not start microphone.');
    }
  };

  const handleFinishSession = () => {
    if (!saved) return;
    const scorePercent = computeQuizScore(saved);
    const now = new Date().toISOString();
    const completedSession: SavedDailySession = {
      content: saved.content,
      progress: {
        ...saved.progress,
        completedSteps: [1, 2, 3, 4, 5],
        currentStep: 5,
        completed: true,
        completedAt: now,
        updatedAt: now,
        scorePercent,
      },
    };
    onCompleteDailySession(completedSession, scorePercent);
  };

  const completionPct = saved ? computeDailySessionCompletionPercent(saved.progress) : 0;
  const completedStepCount = saved
    ? new Set(saved.progress.completedSteps.filter((n) => n >= 1 && n <= 5)).size
    : 0;
  const activeStep = saved?.progress.currentStep || 1;
  const scorePct = saved ? computeQuizScore(saved) : 0;
  const levelMeta = LEVEL_META[level];
  const userSpeakingTurns = saved ? saved.progress.speakingMessages.filter((m) => m.role === 'user').length : 0;

  return (
    <div className="space-y-6 pb-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#4F7CFF]">Structured 20-minute routine</p>
          <h1 className="mt-1 font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight">
            Daily Sessions
          </h1>
          <p className="mt-1 text-sm text-[#98A2B3]">
            Personalized for {levelMeta.shortLabel} · Today’s focus: {todayPlan.focus}
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenPlacementTest}
          className="self-start sm:self-auto min-h-[40px] px-4 rounded-xl border border-white/12 bg-[#141720] hover:bg-[#1B1F2B] text-white text-xs font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap"
        >
          <Sparkles className="w-3.5 h-3.5 text-[#4F7CFF]" />
          {state.placementResult ? `Retake placement (${state.placementResult.percent}%)` : 'Take placement test'}
        </button>
      </div>

      {/* Level Switcher + Per-Level Mastery */}
      <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
        {(['beginner', 'intermediate', 'advanced'] as ProficiencyLevel[]).map((lvl) => {
          const meta = LEVEL_META[lvl];
          const entry = state.levelProgress[lvl];
          const mastery = getLevelMasteryPercent(entry);
          const unlocked = isLevelRecommendedUnlocked(lvl, state.levelProgress, state.placementResult?.level);
          const active = level === lvl;

          return (
            <button
              key={lvl}
              type="button"
              onClick={() => onChangeLevel(lvl)}
              className={`rounded-2xl border p-4 text-left flex flex-col justify-between transition-colors ${
                active
                  ? 'border-[#4F7CFF] bg-[#4F7CFF]/12'
                  : 'border-white/8 bg-[#0E1016] hover:bg-[#141720]'
              }`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-white">{meta.label}</span>
                  <span className="font-mono text-[11px] text-[#8AB0FF]">{meta.cefr}</span>
                </div>
                <p className="mt-1 text-xs text-[#98A2B3] line-clamp-2">{meta.tagline}</p>
              </div>
              <div className="mt-3">
                <div className="flex items-center justify-between text-[11px] text-[#667085] tabular-nums">
                  <span>
                    {entry.sessionsCompleted} {entry.sessionsCompleted === 1 ? 'session' : 'sessions'} · {entry.minutesPracticed}m
                  </span>
                  <span>{mastery}% mastery</span>
                </div>
                <div className="mt-1.5 h-1.5 rounded-full bg-white/8 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${active ? 'bg-[#4F7CFF]' : 'bg-white/30'}`}
                    style={{ width: `${Math.max(mastery, 2)}%` }}
                  />
                </div>
                <p className={`mt-2 text-[11px] ${active ? 'text-[#8AB0FF]' : 'text-[#667085]'}`}>
                  {active ? 'Current level' : unlocked ? 'Unlocked' : 'Open to explore anytime'}
                </p>
              </div>
            </button>
          );
        })}
      </section>

      {error && (
        <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Active Daily Session or Empty Generator Card */}
      {!saved ? (
        <section className="rounded-3xl border border-white/10 bg-[#0E1016] p-6 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="max-w-xl space-y-2">
            <p className="text-xs font-medium text-[#4F7CFF]">
              {levelMeta.shortLabel} · 20 minutes · 5 parts
            </p>
            <h2 className="font-display text-xl sm:text-2xl font-semibold text-white">
              Ready for today’s personalized session?
            </h2>
            <p className="text-sm text-[#98A2B3] leading-relaxed">
              Max will build a fresh 5-part lesson around <span className="text-white">{todayPlan.focus}</span>—with 5 vocabulary words, a focused grammar rule, live voice speaking, a listening passage, and a personal review.
            </p>
            {recentMistakes.length > 0 && (
              <p className="text-xs text-[#8AB0FF]">
                Targeting {recentMistakes.length} recent weak {recentMistakes.length === 1 ? 'spot' : 'spots'} from your shadowing, reports, and quizzes.
              </p>
            )}
            <ul className="pt-2 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-[#C7CEDB]">
              {levelMeta.focusAreas.map((area) => (
                <li key={area} className="flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-[#4F7CFF] shrink-0 mt-0.5" />
                  <span>{area}</span>
                </li>
              ))}
            </ul>
          </div>

          <button
            type="button"
            onClick={() => void handleGenerate(false)}
            disabled={generating}
            className="self-start lg:self-center min-h-[50px] px-6 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] disabled:opacity-60 text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
          >
            {generating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                Building session...
              </>
            ) : (
              <>
                <Sparkles className="w-4 h-4" />
                Start today’s 20m session
              </>
            )}
          </button>
        </section>
      ) : (
        <section className="rounded-3xl border border-white/10 bg-[#0E1016] overflow-hidden">
          {/* Session Progress Header */}
          <div className="p-5 sm:p-6 border-b border-white/8 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#4F7CFF]">
                  {saved.progress.completed
                    ? 'Completed today'
                    : `Step ${activeStep} of 5 · ${completionPct}% complete`}
                  <span className="mx-1.5 text-[#667085]" aria-hidden="true">·</span>
                  <span className="text-[#98A2B3]">{saved.content.estimatedMinutes} min · {levelMeta.cefr}</span>
                </p>
                <h2 className="mt-1 font-display text-xl sm:text-2xl font-semibold text-white">
                  {saved.content.title}
                </h2>
                <p className="mt-1 text-xs text-[#98A2B3]">{saved.content.theme}</p>
              </div>

              <button
                type="button"
                onClick={() => void handleGenerate(true)}
                disabled={generating}
                className="self-start min-h-[38px] px-3.5 rounded-xl border border-white/12 bg-[#141720] hover:bg-[#1B1F2B] disabled:opacity-50 text-xs text-[#C7CEDB] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {generating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                New session
              </button>
            </div>

            {/* Progress Bar */}
            <div className="h-1.5 rounded-full bg-white/8 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${
                  saved.progress.completed ? 'bg-emerald-500' : 'bg-[#4F7CFF]'
                }`}
                style={{ width: `${saved.progress.completed ? 100 : Math.max(completionPct, 8)}%` }}
              />
            </div>

            {/* 5-Part Stepper */}
            <div className="grid grid-cols-5 gap-2">
              {STEPS.map(({ step, label, minutes, icon: Icon }) => {
                const isDone = saved.progress.completedSteps.includes(step);
                const isCurrent = activeStep === step;
                return (
                  <button
                    key={step}
                    type="button"
                    onClick={() => goToStep(step)}
                    className={`min-h-[52px] px-2 py-2 rounded-xl border text-center flex flex-col items-center justify-center gap-1 transition-colors ${
                      isCurrent
                        ? 'border-[#4F7CFF] bg-[#4F7CFF]/15 text-white'
                        : isDone
                          ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                          : 'border-white/8 bg-[#141720] text-[#98A2B3] hover:text-white'
                    }`}
                  >
                    <div className="flex items-center gap-1">
                      {isDone ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <Icon className={`w-3.5 h-3.5 shrink-0 ${isCurrent ? 'text-[#4F7CFF]' : ''}`} />
                      )}
                      <span className="hidden sm:inline text-xs font-medium">{label}</span>
                    </div>
                    <span className="text-[10px] text-[#667085] tabular-nums">
                      <span className="sm:hidden">{step}. </span>
                      {minutes}m
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Step Body */}
          <div className="p-5 sm:p-6 space-y-6">
            {/* PART 1: VOCABULARY */}
            {activeStep === 1 && (
              <div className="space-y-6">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-display text-lg font-semibold text-white">Part 1 — Vocabulary (4 min)</h3>
                    <p className="text-xs text-[#98A2B3] mt-0.5">
                      Listen to each word aloud, save helpful ones to your notebook, then test yourself below.
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {saved.content.vocabulary.words.map((w, idx) => {
                    const isSaved = savedWordsLower.has(w.word.toLowerCase());
                    const playId = `word-${w.word}`;
                    const spanFull = idx === saved.content.vocabulary.words.length - 1 && saved.content.vocabulary.words.length % 2 === 1;
                    return (
                      <div
                        key={w.word}
                        className={`rounded-2xl border border-white/8 bg-[#141720] p-4 space-y-2.5 ${spanFull ? 'md:col-span-2' : ''}`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <p className="text-base font-semibold text-white">{w.word}</p>
                            <p className="text-xs font-mono text-[#8AB0FF]">{w.pronunciation}</p>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => void playTts(playId, `${w.word}. ${w.example}`, 'Pronounce clearly with natural rhythm.')}
                              aria-label={`Listen to ${w.word}`}
                              className="h-8 w-8 rounded-lg border border-white/10 bg-[#0E1016] hover:bg-white/10 flex items-center justify-center text-[#C7CEDB]"
                            >
                              {playingAudioId === playId ? (
                                <Square className="w-3.5 h-3.5 text-[#4F7CFF]" />
                              ) : (
                                <Volume2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => handleSaveWord(w)}
                              disabled={isSaved}
                              aria-label={isSaved ? `${w.word} saved` : `Save ${w.word}`}
                              className={`h-8 px-2.5 rounded-lg border text-[11px] font-medium inline-flex items-center gap-1 ${
                                isSaved
                                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                  : 'border-white/10 bg-[#0E1016] text-[#C7CEDB] hover:text-white'
                              }`}
                            >
                              {isSaved ? <BookmarkCheck className="w-3.5 h-3.5" /> : <Bookmark className="w-3.5 h-3.5" />}
                              {isSaved ? 'Saved' : 'Save'}
                            </button>
                          </div>
                        </div>
                        <p className="text-xs text-[#D6DBE5]">{w.meaning}</p>
                        <p className="text-xs text-[#98A2B3] italic">“{w.example}”</p>
                        {w.synonyms.length > 0 && (
                          <p className="text-[11px] text-[#667085]">Similar: {w.synonyms.join(', ')}</p>
                        )}
                      </div>
                    );
                  })}
                </div>

                <QuizSection
                  title="Quick vocabulary check"
                  questions={saved.content.vocabulary.quiz}
                  answers={saved.progress.vocabAnswers}
                  onAnswer={(q, idx) => handleAnswerQuiz('vocab', q, idx)}
                />

                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => markStepDoneAndNext(1)}
                    className="min-h-[44px] px-5 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-medium inline-flex items-center gap-2"
                  >
                    Continue to Grammar
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* PART 2: GRAMMAR */}
            {activeStep === 2 && (
              <div className="space-y-6">
                <div>
                  <h3 className="font-display text-lg font-semibold text-white">Part 2 — Grammar (4 min)</h3>
                  <p className="text-xs text-[#98A2B3] mt-0.5">Clear rule, real examples, and quick guided practice.</p>
                </div>

                <div className="rounded-2xl border border-white/8 bg-[#141720] p-5 space-y-3">
                  <p className="text-xs font-medium text-[#4F7CFF]">Concept</p>
                  <h4 className="font-display text-xl font-semibold text-white">{saved.content.grammar.concept}</h4>
                  <p className="text-sm text-[#D6DBE5] leading-relaxed">{saved.content.grammar.explanation}</p>
                  <div className="pt-2 space-y-2">
                    <p className="text-xs text-[#98A2B3]">Examples</p>
                    {saved.content.grammar.examples.map((ex) => (
                      <div
                        key={ex}
                        className="rounded-xl bg-[#0E1016] border border-white/6 px-3.5 py-2.5 flex items-center justify-between gap-3"
                      >
                        <p className="text-sm text-white">{ex}</p>
                        <button
                          type="button"
                          onClick={() => void playTts(`gram-${ex}`, ex)}
                          aria-label={`Play example: ${ex}`}
                          className="text-[#98A2B3] hover:text-white shrink-0"
                        >
                          <Volume2 className="w-4 h-4" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>

                <QuizSection
                  title="Grammar practice"
                  questions={saved.content.grammar.exercises}
                  answers={saved.progress.grammarAnswers}
                  onAnswer={(q, idx) => handleAnswerQuiz('grammar', q, idx)}
                />

                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => goToStep(1)}
                    className="min-h-[44px] px-4 rounded-xl border border-white/12 bg-[#141720] text-sm text-[#C7CEDB] inline-flex items-center gap-1.5"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Vocabulary
                  </button>
                  <button
                    type="button"
                    onClick={() => markStepDoneAndNext(2)}
                    className="min-h-[44px] px-5 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-medium inline-flex items-center gap-2"
                  >
                    Continue to Speaking
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* PART 3: SPEAKING PRACTICE (with streaming fast voice turn!) */}
            {activeStep === 3 && (
              <div className="space-y-5">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-lg font-semibold text-white">Part 3 — Speaking Practice (7 min)</h3>
                    <p className="text-xs text-[#98A2B3] mt-0.5">{saved.content.speaking.prompt}</p>
                  </div>
                  {lastLatencyMs !== null && (
                    <span className="self-start text-[11px] font-mono text-emerald-300 bg-emerald-500/10 border border-emerald-500/25 px-2.5 py-1 rounded-lg tabular-nums whitespace-nowrap">
                      Voice reply {lastLatencyMs}ms
                    </span>
                  )}
                </div>

                {saved.content.speaking.tips.length > 0 && (
                  <div className="rounded-xl bg-[#141720] border border-white/8 p-3.5 text-xs text-[#C7CEDB] space-y-1">
                    <p className="font-medium text-[#8AB0FF]">Speaking tips for this turn</p>
                    <ul className="list-disc pl-4 space-y-0.5 text-[#98A2B3]">
                      {saved.content.speaking.tips.map((tip) => (
                        <li key={tip}>{tip}</li>
                      ))}
                    </ul>
                  </div>
                )}

                <div className="rounded-2xl border border-white/8 bg-[#090B10] p-4 max-h-[360px] overflow-y-auto space-y-3">
                  {saved.progress.speakingMessages.map((msg, i) => (
                    <div
                      key={`${msg.timestamp}-${i}`}
                      className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                    >
                      {msg.role === 'max' && <MaxAvatar size="sm" />}
                      <div
                        className={`max-w-[82%] rounded-2xl px-4 py-2.5 text-sm leading-relaxed ${
                          msg.role === 'user'
                            ? 'bg-[#4F7CFF] text-white'
                            : 'bg-[#141720] border border-white/8 text-[#E8ECF4]'
                        }`}
                      >
                        <p>{msg.text}</p>
                        {msg.role === 'max' && (
                          <button
                            type="button"
                            onClick={() => void playTts(`sp-${i}`, msg.text)}
                            className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-[#98A2B3] hover:text-white"
                          >
                            <Volume2 className="w-3 h-3" />
                            Listen
                          </button>
                        )}
                      </div>
                    </div>
                  ))}
                  {streamingReply && (
                    <div className="flex gap-3 justify-start">
                      <MaxAvatar size="sm" speaking />
                      <div className="max-w-[82%] rounded-2xl px-4 py-2.5 text-sm bg-[#141720] border border-[#4F7CFF]/35 text-[#E8ECF4]">
                        {streamingReply}
                      </div>
                    </div>
                  )}
                  <div ref={speakEndRef} />
                </div>

                {micNote && <p className="text-xs text-amber-300">{micNote}</p>}

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={toggleSpeakingMic}
                    disabled={speakingTurnBusy}
                    aria-label={listeningMic ? 'Stop listening' : 'Speak your answer'}
                    className={`min-h-[46px] px-4 rounded-xl text-sm font-medium inline-flex items-center gap-2 transition-colors ${
                      listeningMic
                        ? 'bg-rose-600 text-white'
                        : 'bg-[#141720] border border-white/15 text-white hover:bg-[#1B1F2B]'
                    }`}
                  >
                    {listeningMic ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4 text-[#4F7CFF]" />}
                    {listeningMic ? 'Listening...' : 'Speak'}
                  </button>
                  <input
                    type="text"
                    value={speakInput}
                    onChange={(e) => setSpeakInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        void handleSendSpeakingTurn();
                      }
                    }}
                    placeholder="Speak with mic or type your reply..."
                    className="flex-1 min-w-[180px] h-[46px] px-4 rounded-xl bg-[#141720] border border-white/12 text-sm text-white placeholder:text-[#667085] focus:outline-none focus:border-[#4F7CFF]"
                  />
                  {speakingTurnBusy ? (
                    <button
                      type="button"
                      onClick={() => {
                        maxVoiceEngine.stop();
                        setSpeakingTurnBusy(false);
                        setStreamingReply('');
                      }}
                      className="min-h-[46px] px-4 rounded-xl border border-amber-500/35 bg-amber-500/10 text-amber-200 text-sm font-medium inline-flex items-center gap-1.5"
                    >
                      <Square className="w-3.5 h-3.5" />
                      Interrupt
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleSendSpeakingTurn()}
                      disabled={!speakInput.trim()}
                      aria-label="Send reply"
                      className="min-h-[46px] px-4 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] disabled:opacity-45 text-white text-sm font-medium inline-flex items-center gap-1.5"
                    >
                      <Send className="w-4 h-4" />
                      Send
                    </button>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => goToStep(2)}
                    className="min-h-[44px] px-4 rounded-xl border border-white/12 bg-[#141720] text-sm text-[#C7CEDB] inline-flex items-center gap-1.5"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Grammar
                  </button>
                  <div className="flex items-center gap-3">
                    <span className="text-xs text-[#667085] tabular-nums">
                      {userSpeakingTurns} {userSpeakingTurns === 1 ? 'reply' : 'replies'} practiced
                    </span>
                    <button
                      type="button"
                      onClick={() => markStepDoneAndNext(3)}
                      className="min-h-[44px] px-5 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-medium inline-flex items-center gap-2"
                    >
                      Continue to Listening
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* PART 4: LISTENING */}
            {activeStep === 4 && (
              <div className="space-y-6">
                <div>
                  <h3 className="font-display text-lg font-semibold text-white">Part 4 — Listening (3 min)</h3>
                  <p className="text-xs text-[#98A2B3] mt-0.5">
                    Listen to Max read this passage aloud before opening the transcript, then answer the questions.
                  </p>
                </div>

                <div className="rounded-2xl border border-white/8 bg-[#141720] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <p className="text-xs text-[#4F7CFF]">Spoken passage</p>
                      <h4 className="font-display text-lg font-semibold text-white">{saved.content.listening.title}</h4>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() =>
                          void playTts(
                            'listening-passage',
                            saved.content.listening.passage,
                            'Read aloud warmly and clearly like an engaging English listening exercise, with natural pauses between sentences.'
                          )
                        }
                        className="min-h-[42px] px-4 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-xs font-medium inline-flex items-center gap-2"
                      >
                        {playingAudioId === 'listening-passage' ? (
                          <>
                            <Square className="w-3.5 h-3.5" />
                            Stop audio
                          </>
                        ) : (
                          <>
                            <Volume2 className="w-4 h-4" />
                            Play passage
                          </>
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowTranscript((v) => !v)}
                        className="min-h-[42px] px-3.5 rounded-xl border border-white/12 bg-[#0E1016] text-xs text-[#C7CEDB] hover:text-white"
                      >
                        {showTranscript ? 'Hide transcript' : 'Show transcript'}
                      </button>
                    </div>
                  </div>
                  {showTranscript && (
                    <p className="text-sm text-[#D6DBE5] leading-relaxed rounded-xl bg-[#0E1016] border border-white/6 p-4">
                      {saved.content.listening.passage}
                    </p>
                  )}
                </div>

                <QuizSection
                  title="Comprehension check"
                  questions={saved.content.listening.questions}
                  answers={saved.progress.listeningAnswers}
                  onAnswer={(q, idx) => handleAnswerQuiz('listening', q, idx)}
                />

                <div className="flex items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => goToStep(3)}
                    className="min-h-[44px] px-4 rounded-xl border border-white/12 bg-[#141720] text-sm text-[#C7CEDB] inline-flex items-center gap-1.5"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Speaking
                  </button>
                  <button
                    type="button"
                    onClick={() => markStepDoneAndNext(4)}
                    className="min-h-[44px] px-5 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-medium inline-flex items-center gap-2"
                  >
                    Continue to Review
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* PART 5: DAILY REVIEW */}
            {activeStep === 5 && (
              <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-lg font-semibold text-white">Part 5 — Daily Review (2 min)</h3>
                    <p className="text-xs text-[#98A2B3] mt-0.5">
                      Review what you learned today and lock in your streak.
                    </p>
                  </div>
                  <div className="rounded-xl border border-[#4F7CFF]/35 bg-[#4F7CFF]/12 px-4 py-2 text-right">
                    <p className="text-[11px] text-[#8AB0FF]">Quiz accuracy</p>
                    <p className="font-display text-2xl font-semibold text-white tabular-nums">{scorePct}%</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="rounded-2xl border border-white/8 bg-[#141720] p-4 space-y-2.5">
                    <p className="text-xs font-medium text-emerald-300">Vocabulary covered</p>
                    <ul className="space-y-1.5 text-sm text-white">
                      {saved.content.vocabulary.words.map((w) => (
                        <li key={w.word} className="flex items-center justify-between gap-2">
                          <span>{w.word}</span>
                          <span className="text-xs text-[#98A2B3] truncate max-w-[60%]">{w.meaning}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="rounded-2xl border border-white/8 bg-[#141720] p-4 space-y-2.5">
                    <p className="text-xs font-medium text-amber-300">Mistakes to revisit</p>
                    {saved.progress.mistakes.length > 0 ? (
                      <ul className="space-y-2 text-xs text-[#D6DBE5]">
                        {saved.progress.mistakes.map((m, idx) => (
                          <li key={idx} className="rounded-lg bg-[#0E1016] border border-white/6 p-2.5">
                            <span className="text-[#8AB0FF] font-medium">{m.topic}: </span>
                            {m.note}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-[#98A2B3]">
                        Clean sweep—no quiz mistakes logged in this session.
                      </p>
                    )}
                  </div>
                </div>

                <div className="rounded-2xl border border-white/8 bg-[#141720] p-5 space-y-2">
                  <p className="text-xs font-medium text-[#4F7CFF]">Key takeaway</p>
                  <p className="text-sm text-white">{saved.content.review.takeaway}</p>
                  <p className="text-xs text-[#98A2B3] pt-1">
                    <span className="text-[#D6DBE5] font-medium">Next step: </span>
                    {saved.content.review.nextRecommendation}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => goToStep(4)}
                    className="min-h-[44px] px-4 rounded-xl border border-white/12 bg-[#141720] text-sm text-[#C7CEDB] inline-flex items-center gap-1.5"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Listening
                  </button>
                  {saved.progress.completed ? (
                    <div className="flex items-center gap-3">
                      <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-300">
                        <CheckCircle2 className="w-4 h-4" />
                        Session completed · {completedStepCount}/5
                      </span>
                      <button
                        type="button"
                        onClick={() => onNavigate('call')}
                        className="min-h-[44px] px-5 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-medium"
                      >
                        Practice live call
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={handleFinishSession}
                      className="min-h-[46px] px-6 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-medium inline-flex items-center gap-2"
                    >
                      <CheckCircle2 className="w-4 h-4" />
                      Complete Daily Session
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Weekly Learning Plan (Mon–Sun) */}
      <section className="rounded-2xl border border-white/8 bg-[#0E1016] p-5 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-[#4F7CFF]" />
            <h2 className="font-display text-lg font-semibold text-white">Weekly Learning Plan</h2>
          </div>
          <span className="text-xs text-[#98A2B3] tabular-nums">
            {weeklyPlan.filter((d) => d.completed).length}/7 completed · {levelMeta.cefr}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-7 gap-2.5">
          {weeklyPlan.map((day) => (
            <div
              key={day.dayName}
              className={`rounded-xl border p-3.5 flex flex-col justify-between gap-3 ${
                day.isToday
                  ? 'border-[#4F7CFF] bg-[#4F7CFF]/10'
                  : day.completed
                    ? 'border-emerald-500/30 bg-emerald-500/5'
                    : 'border-white/8 bg-[#141720]'
              }`}
            >
              <div className="space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-medium text-[#8AB0FF]">{day.shortName}</span>
                  {day.completed ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  ) : day.isToday ? (
                    <span className="text-[10px] font-medium text-white">Today</span>
                  ) : null}
                </div>
                <p className="text-xs font-semibold text-white leading-snug">{day.focus}</p>
                <p className="text-[11px] text-[#98A2B3] leading-snug">{day.description}</p>
              </div>
              <div className="flex items-center justify-between gap-1 pt-1 border-t border-white/6">
                <span className="text-[10px] text-[#667085] tabular-nums">{day.durationMinutes}m</span>
                <button
                  type="button"
                  onClick={() => {
                    if (day.recommendedAction === 'daily') {
                      if (!saved) void handleGenerate(false);
                      else window.scrollTo({ top: 0, behavior: 'smooth' });
                    } else {
                      onNavigate(day.recommendedAction);
                    }
                  }}
                  className="text-[11px] font-medium text-[#4F7CFF] hover:text-[#648EFF]"
                >
                  {day.recommendedAction === 'daily'
                    ? 'Open'
                    : day.recommendedAction === 'call'
                      ? 'Call'
                      : day.recommendedAction === 'roleplay'
                        ? 'Roleplay'
                        : day.recommendedAction === 'progress'
                          ? 'Review'
                          : 'Practice'}
                </button>
              </div>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

function QuizSection({
  title,
  questions,
  answers,
  onAnswer,
}: {
  title: string;
  questions: QuizQuestion[];
  answers: Record<string, number>;
  onAnswer: (q: QuizQuestion, choiceIdx: number) => void;
}) {
  return (
    <div className="space-y-3">
      <h4 className="text-sm font-semibold text-white">{title}</h4>
      <div className="space-y-3">
        {questions.map((q, qIdx) => {
          const picked = answers[q.id];
          const answered = picked !== undefined;
          const isCorrect = picked === q.correctIndex;
          return (
            <div key={q.id} className="rounded-2xl border border-white/8 bg-[#141720] p-4 space-y-3">
              <p className="text-sm text-white font-medium">
                {qIdx + 1}. {q.prompt}
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {q.options.map((opt, idx) => {
                  const chosen = picked === idx;
                  const showRight = answered && idx === q.correctIndex;
                  const showWrong = chosen && idx !== q.correctIndex;
                  return (
                    <button
                      key={opt}
                      type="button"
                      onClick={() => onAnswer(q, idx)}
                      className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-left text-xs transition-colors flex items-center justify-between gap-2 ${
                        showRight
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-100'
                          : showWrong
                            ? 'border-rose-500/50 bg-rose-500/15 text-rose-100'
                            : chosen
                              ? 'border-[#4F7CFF] bg-[#4F7CFF]/15 text-white'
                              : 'border-white/10 bg-[#0E1016] text-[#C7CEDB] hover:border-white/25'
                      }`}
                    >
                      <span>{opt}</span>
                      {showRight && <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />}
                      {showWrong && <XCircle className="w-4 h-4 text-rose-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>
              {answered && (
                <p className={`text-xs ${isCorrect ? 'text-emerald-300' : 'text-amber-300'}`}>
                  {isCorrect ? 'Correct — ' : 'Tip — '}
                  {q.explanation}
                </p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
