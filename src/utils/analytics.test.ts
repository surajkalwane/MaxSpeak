import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePaceWpm,
  calculateStreak,
  computeAverageScores,
  countWords,
  detectFillerWords,
  filterVocabItems,
  formatDuration,
  formatMinutesLabel,
  getDailyGoalPercent,
  getGreetingForHour,
  getLastNDaysSeries,
  recordActivity,
} from './analytics';
import { createEmptyState, normalizeAppState, parseAndValidateBackup } from './storage';
import {
  collectRecentMistakes,
  computeNextReview,
  formatIntervalLabel,
  getDaysSinceLastBackup,
  getDueVocabItems,
  shouldShowBackupReminder,
} from './srs';
import {
  PLACEMENT_QUESTIONS,
  buildWeeklyPlan,
  computeDailySessionCompletionPercent,
  downsampleToInt16Pcm,
  getLevelMasteryPercent,
  isLevelRecommendedUnlocked,
  scorePlacementTest,
} from './learning';
import {
  applyConversationMutation,
  buildLiveContextSummary,
  computeUnsyncedUserWords,
  flushLiveTranscriptSnapshot,
  getDisplayConversationTitle,
  mergeSyncedConversation,
  resolveNextActiveConversationId,
  upsertConversation,
} from './conversationSync';
import type {
  AnalysisReport,
  Conversation,
  DailyActivity,
  DailySessionProgress,
  LevelProgressEntry,
  ProficiencyLevel,
  VocabItem,
} from '../types';

test('countWords and detectFillerWords analyze spoken text accurately', () => {
  assert.equal(countWords("Um, I really like speaking English, you know."), 8);
  assert.deepEqual(detectFillerWords("Um, I basically think it's like good, you know."), [
    'um',
    'basically',
    'like',
    'you know',
  ]);
  assert.equal(countWords('   '), 0);
});

test('calculatePaceWpm handles normal and edge durations', () => {
  assert.equal(calculatePaceWpm(120, 60), 120);
  assert.equal(calculatePaceWpm(0, 60), 0);
  assert.equal(calculatePaceWpm(30, 0), 0);
  assert.equal(calculatePaceWpm(30, 15), 120);
});

test('formatDuration and formatMinutesLabel format cleanly', () => {
  assert.equal(formatDuration(0), '00:00');
  assert.equal(formatDuration(125), '02:05');
  assert.equal(formatMinutesLabel(45), '45m');
  assert.equal(formatMinutesLabel(60), '1h');
  assert.equal(formatMinutesLabel(95), '1h 35m');
});

test('calculateStreak counts consecutive days including yesterday continuation', () => {
  const today = new Date(2026, 11, 24);
  const activity: DailyActivity[] = [
    { date: '2026-12-24', minutes: 10, wordsSpoken: 120, sessions: 1 },
    { date: '2026-12-23', minutes: 15, wordsSpoken: 200, sessions: 1 },
    { date: '2026-12-22', minutes: 8, wordsSpoken: 95, sessions: 1 },
    { date: '2026-12-20', minutes: 12, wordsSpoken: 160, sessions: 1 },
  ];
  assert.equal(calculateStreak(activity, today), 3);

  const withoutToday: DailyActivity[] = [
    { date: '2026-12-23', minutes: 15, wordsSpoken: 200, sessions: 1 },
    { date: '2026-12-22', minutes: 8, wordsSpoken: 95, sessions: 1 },
  ];
  assert.equal(calculateStreak(withoutToday, today), 2);
  assert.equal(calculateStreak([], today), 0);
});

test('getDailyGoalPercent caps at 100 and handles zero goal', () => {
  assert.equal(getDailyGoalPercent(7, 15), 47);
  assert.equal(getDailyGoalPercent(25, 15), 100);
  assert.equal(getDailyGoalPercent(10, 0), 0);
});

test('recordActivity aggregates same-day stats and getLastNDaysSeries preserves length', () => {
  const today = new Date(2026, 11, 24);
  let activity: DailyActivity[] = [];
  activity = recordActivity(activity, { minutes: 5.5, wordsSpoken: 110, sessions: 1 }, today);
  activity = recordActivity(activity, { minutes: 4.5, wordsSpoken: 90, sessions: 1 }, today);
  assert.equal(activity.length, 1);
  assert.equal(activity[0].minutes, 10);
  assert.equal(activity[0].wordsSpoken, 200);
  assert.equal(activity[0].sessions, 2);

  const series = getLastNDaysSeries(activity, 7, today);
  assert.equal(series.length, 7);
  assert.equal(series[6].date, '2026-12-24');
  assert.equal(series[6].minutes, 10);
});

test('computeAverageScores preserves null when pronunciation is unavailable', () => {
  const reports: AnalysisReport[] = [
    {
      id: '1',
      sessionId: 's1',
      title: 'T1',
      mode: 'practice',
      createdAt: '2026-12-24T00:00:00Z',
      durationSeconds: 120,
      overallScore: 80,
      fluencyScore: 76,
      grammarScore: 84,
      vocabularyScore: 80,
      pronunciationScore: null,
      pronunciationNote: '',
      pronunciationFocusWords: [],
      wordsSpoken: 150,
      paceWpm: 75,
      fillerWords: [],
      fillerCount: 0,
      grammarIssues: [],
      repeatedWords: [],
      vocabularySuggestions: [],
      strengths: [],
      areasToImprove: [],
      recommendations: [],
      nextExercise: { title: '', category: '', difficulty: 'intermediate', reason: '' },
      summary: '',
    },
    {
      id: '2',
      sessionId: 's2',
      title: 'T2',
      mode: 'chat',
      createdAt: '2026-12-24T00:00:00Z',
      durationSeconds: 120,
      overallScore: 90,
      fluencyScore: 86,
      grammarScore: 94,
      vocabularyScore: 90,
      pronunciationScore: null,
      pronunciationNote: '',
      pronunciationFocusWords: [],
      wordsSpoken: 180,
      paceWpm: 90,
      fillerWords: [],
      fillerCount: 0,
      grammarIssues: [],
      repeatedWords: [],
      vocabularySuggestions: [],
      strengths: [],
      areasToImprove: [],
      recommendations: [],
      nextExercise: { title: '', category: '', difficulty: 'intermediate', reason: '' },
      summary: '',
    },
  ];
  const avg = computeAverageScores(reports);
  assert.equal(avg.overall, 85);
  assert.equal(avg.fluency, 81);
  assert.equal(avg.grammar, 89);
  assert.equal(avg.vocabulary, 85);
  assert.equal(avg.pronunciation, null);
});

test('filterVocabItems filters by status, difficulty, and search query', () => {
  const items: VocabItem[] = [
    {
      id: '1',
      word: 'Eloquent',
      meaning: 'Fluent and persuasive in speaking',
      example: 'She gave an eloquent presentation.',
      synonyms: ['articulate', 'expressive'],
      difficulty: 'advanced',
      learned: false,
      addedAt: '2026-12-24',
    },
    {
      id: '2',
      word: 'Commute',
      meaning: 'Travel regularly between home and work',
      example: 'My daily commute takes 30 minutes.',
      synonyms: ['travel', 'journey'],
      difficulty: 'intermediate',
      learned: true,
      addedAt: '2026-12-24',
    },
  ];
  assert.equal(filterVocabItems(items, '', 'learned').length, 1);
  assert.equal(filterVocabItems(items, 'articulate', 'all')[0]?.word, 'Eloquent');
  assert.equal(filterVocabItems(items, '', 'beginner').length, 0);
});

test('getGreetingForHour returns time-appropriate greeting', () => {
  assert.equal(getGreetingForHour(9, 'Maya'), 'Good morning, Maya');
  assert.equal(getGreetingForHour(14, 'Maya'), 'Good afternoon, Maya');
  assert.equal(getGreetingForHour(20, ''), 'Good evening, there');
});

test('normalizeAppState fills defaults and strips malformed array entries', () => {
  const normalized = normalizeAppState({
    profile: { name: 'Leo' } as never,
    conversations: [{ id: 'c1', messages: [] }, null, { bad: true }] as never,
    completedChallengeIds: ['ch-1', 42] as never,
    vocab: [{ id: 'v1', word: 'Fluent' }, { id: 'v2' }] as never,
  });
  assert.equal(normalized.profile.name, 'Leo');
  assert.equal(normalized.profile.level, 'intermediate');
  assert.equal(normalized.profile.voice.voiceId, 'Charon');
  assert.equal(normalized.conversations.length, 1);
  assert.deepEqual(normalized.completedChallengeIds, ['ch-1']);
  assert.equal(normalized.vocab.length, 1);
  assert.equal(normalized.vocab[0].word, 'Fluent');
});

test('parseAndValidateBackup validates empty, malformed, wrong-shape, and valid backups', () => {
  assert.equal(parseAndValidateBackup('   ').ok, false);
  assert.equal(parseAndValidateBackup('{not-json').ok, false);
  assert.equal(parseAndValidateBackup('{"foo":"bar"}').ok, false);
  assert.equal(parseAndValidateBackup('[]').ok, false);

  const valid = parseAndValidateBackup(
    JSON.stringify({
      profile: { name: 'Sofia', level: 'advanced' },
      vocab: [{ id: '1', word: 'Articulate', meaning: 'Clear', example: '', synonyms: [], difficulty: 'advanced', learned: false, addedAt: '2026-12-24' }],
      completedChallengeIds: ['ch-1'],
    })
  );
  assert.equal(valid.ok, true);
  if (valid.ok) {
    assert.equal(valid.state.profile.name, 'Sofia');
    assert.equal(valid.state.profile.level, 'advanced');
    assert.equal(valid.state.vocab.length, 1);
    assert.deepEqual(valid.state.completedChallengeIds, ['ch-1']);
  }
});

test('scorePlacementTest maps beginner, intermediate, and advanced scores accurately', () => {
  const noneCorrect = scorePlacementTest({});
  assert.equal(noneCorrect.level, 'beginner');
  assert.equal(noneCorrect.score, 0);
  assert.equal(noneCorrect.percent, 0);

  const allAnswers: Record<string, number> = {};
  for (const q of PLACEMENT_QUESTIONS) allAnswers[q.id] = q.correctIndex;
  const allCorrect = scorePlacementTest(allAnswers);
  assert.equal(allCorrect.level, 'advanced');
  assert.equal(allCorrect.percent, 100);
  assert.equal(allCorrect.sectionScores.vocabulary, 100);
  assert.equal(allCorrect.sectionScores.grammar, 100);
  assert.equal(allCorrect.sectionScores.comprehension, 100);

  // First 5 questions right -> intermediate weighted band
  const midAnswers: Record<string, number> = {};
  for (const q of PLACEMENT_QUESTIONS.slice(0, 5)) midAnswers[q.id] = q.correctIndex;
  const midResult = scorePlacementTest(midAnswers);
  assert.equal(midResult.level, 'intermediate');
});

test('downsampleToInt16Pcm converts 48kHz to exact 16kHz Int16 length and clamps amplitude', () => {
  const src48k = new Float32Array(4800);
  for (let i = 0; i < src48k.length; i += 1) {
    src48k[i] = i === 0 ? 1.8 : i === 3 ? -1.8 : Math.sin((2 * Math.PI * 440 * i) / 48000);
  }
  const pcm16k = downsampleToInt16Pcm(src48k, 48000, 16000);
  assert.equal(pcm16k.length, 1600);
  assert.equal(pcm16k[0], 0x7fff);
  assert.equal(pcm16k[1], -0x8000);

  const passthrough = downsampleToInt16Pcm(new Float32Array([0, 0.5, -0.5]), 16000, 16000);
  assert.equal(passthrough.length, 3);
  assert.equal(passthrough[0], 0);
});

test('getLevelMasteryPercent and isLevelRecommendedUnlocked compute level state properly', () => {
  const empty: LevelProgressEntry = { sessionsCompleted: 0, minutesPracticed: 0, lessonsCompleted: 0, wordsLearned: 0 };
  const full: LevelProgressEntry = { sessionsCompleted: 12, minutesPracticed: 200, lessonsCompleted: 6, wordsLearned: 20 };
  assert.equal(getLevelMasteryPercent(empty), 0);
  assert.equal(getLevelMasteryPercent(full), 100);

  const progressMap: Record<ProficiencyLevel, LevelProgressEntry> = {
    beginner: { ...empty, sessionsCompleted: 3 },
    intermediate: empty,
    advanced: empty,
  };
  assert.equal(isLevelRecommendedUnlocked('beginner', progressMap), true);
  assert.equal(isLevelRecommendedUnlocked('intermediate', progressMap), true);
  assert.equal(isLevelRecommendedUnlocked('advanced', progressMap), false);
  assert.equal(isLevelRecommendedUnlocked('advanced', progressMap, 'advanced'), true);
});

test('computeDailySessionCompletionPercent and buildWeeklyPlan produce consistent output', () => {
  const prog: DailySessionProgress = {
    sessionId: 'ds-1',
    date: '2026-12-24',
    level: 'intermediate',
    currentStep: 3,
    completedSteps: [1, 2, 2],
    vocabAnswers: {},
    grammarAnswers: {},
    listeningAnswers: {},
    speakingMessages: [],
    mistakes: [],
    completed: false,
    startedAt: '2026-12-24T00:00:00Z',
    updatedAt: '2026-12-24T00:00:00Z',
  };
  assert.equal(computeDailySessionCompletionPercent(prog), 40);

  const plan = buildWeeklyPlan('intermediate', ['Career confidence'], {}, new Date(2026, 11, 24));
  assert.equal(plan.length, 7);
  assert.equal(plan[0].shortName, 'Mon');
  assert.equal(plan[6].shortName, 'Sun');
  assert.equal(plan.filter((d) => d.isToday).length, 1);
  assert.equal(plan.find((d) => d.isToday)?.dayName, 'Thursday');
});

test('computeNextReview schedules SM-2 intervals accurately across ratings', () => {
  const now = new Date('2026-12-24T12:00:00.000Z');
  const base: VocabItem = {
    id: 'v1',
    word: 'Articulate',
    meaning: 'Express ideas clearly',
    example: '',
    synonyms: [],
    difficulty: 'intermediate',
    learned: false,
    addedAt: now.toISOString(),
  };

  const good1 = computeNextReview(base, 'good', now);
  assert.equal(good1.srsRepetitions, 1);
  assert.equal(good1.srsIntervalDays, 1);
  assert.equal(good1.learned, false);

  const good2 = computeNextReview(good1, 'good', now);
  assert.equal(good2.srsRepetitions, 2);
  assert.equal(good2.srsIntervalDays, 3);

  const good3 = computeNextReview(good2, 'good', now);
  assert.equal(good3.srsRepetitions, 3);
  assert.ok((good3.srsIntervalDays ?? 0) >= 7);
  assert.equal(good3.learned, true);

  const again = computeNextReview(good3, 'again', now);
  assert.equal(again.srsRepetitions, 0);
  assert.equal(again.srsIntervalDays, 0);
  assert.equal(again.learned, false);

  const easy = computeNextReview(base, 'easy', now);
  assert.equal(easy.srsIntervalDays, 4);
  assert.equal(easy.learned, true);

  assert.equal(formatIntervalLabel(0), '10m');
  assert.equal(formatIntervalLabel(1), '1d');
  assert.equal(formatIntervalLabel(4), '4d');
  assert.equal(formatIntervalLabel(14), '2w');
  assert.equal(formatIntervalLabel(60), '2mo');
});

test('getDueVocabItems filters due items and orders oldest first', () => {
  const now = new Date('2026-12-24T12:00:00.000Z');
  const items: VocabItem[] = [
    {
      id: 'future',
      word: 'Future',
      meaning: '',
      example: '',
      synonyms: [],
      difficulty: 'beginner',
      learned: true,
      addedAt: now.toISOString(),
      srsNextReviewAt: '2026-12-30T00:00:00.000Z',
    },
    {
      id: 'older-due',
      word: 'Older',
      meaning: '',
      example: '',
      synonyms: [],
      difficulty: 'beginner',
      learned: false,
      addedAt: now.toISOString(),
      srsNextReviewAt: '2026-12-20T00:00:00.000Z',
    },
    {
      id: 'newer-due',
      word: 'Newer',
      meaning: '',
      example: '',
      synonyms: [],
      difficulty: 'beginner',
      learned: false,
      addedAt: now.toISOString(),
      srsNextReviewAt: '2026-12-23T00:00:00.000Z',
    },
  ];
  const due = getDueVocabItems(items, now);
  assert.deepEqual(due.map((i) => i.id), ['older-due', 'newer-due']);
});

test('collectRecentMistakes aggregates and deduplicates shadowing, daily session, and report errors', () => {
  const state = createEmptyState();
  state.shadowingHistory = [
    {
      id: 'sh-1',
      drillId: 'sh-beg-2',
      phrase: 'I think the weather',
      level: 'beginner',
      createdAt: '2026-12-24T10:00:00.000Z',
      feedback: {
        overallScore: 76,
        accuracyScore: 74,
        rhythmScore: 80,
        clarityScore: 75,
        heardTranscript: 'I sink the weather',
        wordFeedback: [
          { word: 'think', status: 'needs_work', tip: 'Rest tongue lightly between teeth.' },
          { word: 'think', status: 'needs_work', tip: 'Rest tongue lightly between teeth.' },
          { word: 'weather', status: 'clear', tip: 'Good.' },
        ],
        topTip: 'Focus on TH.',
        encouragement: 'Great effort!',
      },
    },
  ];
  state.reports = [
    {
      id: 'r1',
      sessionId: 's1',
      title: 'Chat',
      mode: 'chat',
      createdAt: '2026-12-24T11:00:00.000Z',
      durationSeconds: 120,
      overallScore: 82,
      fluencyScore: 80,
      grammarScore: 79,
      vocabularyScore: 85,
      pronunciationScore: null,
      pronunciationNote: '',
      pronunciationFocusWords: [],
      wordsSpoken: 80,
      paceWpm: 90,
      fillerWords: [],
      fillerCount: 0,
      grammarIssues: [{ original: 'I go yesterday', corrected: 'I went yesterday', explanation: 'Past tense.' }],
      repeatedWords: [],
      vocabularySuggestions: [],
      strengths: [],
      areasToImprove: [],
      recommendations: [],
      nextExercise: { title: '', category: '', difficulty: 'beginner', reason: '' },
      summary: '',
    },
  ];

  const mistakes = collectRecentMistakes(state, 8);
  assert.equal(mistakes.length, 2);
  assert.ok(mistakes[0].includes('think'));
  assert.ok(mistakes[1].includes('I went yesterday'));
});

test('shouldShowBackupReminder and getDaysSinceLastBackup respect data threshold and cooldowns', () => {
  const now = new Date('2026-12-24T12:00:00.000Z');
  const empty = createEmptyState();
  assert.equal(shouldShowBackupReminder(empty, now), false);
  assert.equal(getDaysSinceLastBackup(null, now), null);

  const withData = createEmptyState();
  withData.vocab = Array.from({ length: 5 }, (_, i) => ({
    id: `v-${i}`,
    word: `Word${i}`,
    meaning: 'Meaning',
    example: '',
    synonyms: [],
    difficulty: 'beginner',
    learned: false,
    addedAt: now.toISOString(),
  }));
  assert.equal(shouldShowBackupReminder(withData, now), true);

  // Dismissed 1 day ago -> suppressed
  withData.backupReminderDismissedAt = '2026-12-23T12:00:00.000Z';
  assert.equal(shouldShowBackupReminder(withData, now), false);

  // Dismissed 4 days ago, backed up 10 days ago -> shows again
  withData.backupReminderDismissedAt = '2026-12-20T12:00:00.000Z';
  withData.lastBackupAt = '2026-12-14T12:00:00.000Z';
  assert.equal(getDaysSinceLastBackup(withData.lastBackupAt, now), 10);
  assert.equal(shouldShowBackupReminder(withData, now), true);

  // Backed up 2 days ago -> suppressed
  withData.lastBackupAt = '2026-12-22T12:00:00.000Z';
  assert.equal(shouldShowBackupReminder(withData, now), false);
});

test('applyConversationMutation preserves concurrent edits and prevents activeConversationId hijack', () => {
  const convA: Conversation = {
    id: 'conv-a',
    title: 'Coffee Shop',
    mode: 'chat',
    topic: 'Coffee Shop',
    createdAt: '2026-12-24T10:00:00.000Z',
    updatedAt: '2026-12-24T10:00:00.000Z',
    durationSeconds: 30,
    messages: [
      { id: 'm1', role: 'max', text: 'What would you like to order?', timestamp: '2026-12-24T10:00:00.000Z' },
    ],
  };
  const convB: Conversation = {
    id: 'conv-b',
    title: 'Job Interview',
    mode: 'chat',
    createdAt: '2026-12-24T09:00:00.000Z',
    updatedAt: '2026-12-24T09:00:00.000Z',
    durationSeconds: 0,
    messages: [],
  };

  // User sends m2 while translation of m1 is also resolving against conv-a
  const step1 = applyConversationMutation([convA, convB], 'conv-a', (latest) => ({
    ...latest,
    messages: [...latest.messages, { id: 'm2', role: 'user', text: 'One iced latte please.', timestamp: '2026-12-24T10:01:00.000Z' }],
    updatedAt: '2026-12-24T10:01:00.000Z',
  }));
  const step2 = applyConversationMutation(step1.conversations, 'conv-a', (latest) => ({
    ...latest,
    messages: latest.messages.map((m) => (m.id === 'm1' ? { ...m, translation: '¿Qué te gustaría pedir?' } : m)),
  }));

  const finalConvA = step2.conversations.find((c) => c.id === 'conv-a');
  assert.equal(finalConvA?.messages.length, 2);
  assert.equal(finalConvA?.messages[0]?.translation, '¿Qué te gustaría pedir?');
  assert.equal(finalConvA?.messages[1]?.text, 'One iced latte please.');

  // User switched to conv-b before background update on conv-a settled -> conv-b stays active
  const activeId = resolveNextActiveConversationId({
    currentActiveId: 'conv-b',
    updatedId: 'conv-a',
    setActive: false,
    conversations: step2.conversations,
  });
  assert.equal(activeId, 'conv-b');
});

test('flushLiveTranscriptSnapshot and computeUnsyncedUserWords flush partial captions without double-counting', () => {
  const existingChat: Conversation = {
    id: 'chat-1',
    title: 'Travel Planning',
    mode: 'practice',
    topic: 'Travel Planning',
    createdAt: '2026-12-24T10:00:00.000Z',
    updatedAt: '2026-12-24T10:00:00.000Z',
    durationSeconds: 45,
    messages: [
      { id: 'c1', role: 'max', text: 'Where are you traveling next?', timestamp: '2026-12-24T10:00:00.000Z' },
      { id: 'c2', role: 'user', text: 'I am visiting Kyoto.', timestamp: '2026-12-24T10:00:10.000Z' },
    ],
  };

  // Seeded chat words are already counted in ChatView
  const alreadySynced = new Set(existingChat.messages.map((m) => m.id));
  const callTurn1 = {
    id: 'call-1',
    role: 'user' as const,
    text: 'I want to see temples and try ramen',
    timestamp: '2026-12-24T10:01:00.000Z',
  };

  const incremental = flushLiveTranscriptSnapshot({
    baseConversation: existingChat,
    callId: existingChat.id,
    messages: [...existingChat.messages, callTurn1],
    elapsedSeconds: 20,
    baseDurationSeconds: existingChat.durationSeconds,
    nowIso: '2026-12-24T10:01:00.000Z',
  });

  const delta1 = computeUnsyncedUserWords(incremental.finalMessages, alreadySynced);
  assert.equal(delta1.wordsDelta, 8);
  delta1.newlySyncedIds.forEach((id) => alreadySynced.add(id));

  // Switching tabs mid-stream flushes partial user + Max captions without re-counting callTurn1
  const unmountFlush = flushLiveTranscriptSnapshot({
    baseConversation: existingChat,
    callId: existingChat.id,
    messages: [...existingChat.messages, callTurn1],
    partialUserCaption: 'How do I book tickets',
    partialMaxText: 'Kyoto temples are easy to reach by',
    elapsedSeconds: 32,
    baseDurationSeconds: existingChat.durationSeconds,
    nowIso: '2026-12-24T10:01:12.000Z',
  });

  const delta2 = computeUnsyncedUserWords(unmountFlush.finalMessages, alreadySynced);
  assert.equal(delta2.wordsDelta, 5);
  assert.equal(unmountFlush.conversation.messages.length, 5);
  assert.equal(unmountFlush.conversation.durationSeconds, 77);
  assert.equal(unmountFlush.conversation.title, 'Travel Planning');

  const stored = upsertConversation([existingChat], unmountFlush.conversation);
  assert.equal(stored.length, 1);
  assert.equal(stored[0].messages.length, 5);
});

test('buildLiveContextSummary and getDisplayConversationTitle format Chat/Call context cleanly', () => {
  const summary = buildLiveContextSummary([
    { id: '1', role: 'max', text: 'How was your commute?', timestamp: '2026-12-24T10:00:00Z' },
    { id: '2', role: 'user', text: 'It was rainy so I took the subway.', timestamp: '2026-12-24T10:00:10Z' },
  ]);
  assert.ok(summary.includes('Max: How was your commute?'));
  assert.ok(summary.includes('Learner: It was rainy so I took the subway.'));

  const callConv: Conversation = {
    id: 'call-99',
    title: 'Live Voice Call with Max',
    mode: 'call',
    createdAt: '2026-12-24T10:00:00Z',
    updatedAt: '2026-12-24T10:00:00Z',
    durationSeconds: 30,
    messages: [],
  };
  assert.equal(getDisplayConversationTitle(callConv), 'Live Voice Call with Max');
  assert.equal(getDisplayConversationTitle(callConv, 'Airport Check-in'), 'Airport Check-in');
});

test('flushLiveTranscriptSnapshot deduplicates partials that already match committed turns', () => {
  const committed = flushLiveTranscriptSnapshot({
    callId: 'call-dedup',
    messages: [
      { id: 'u1', role: 'user', text: 'I ordered an iced coffee today.', timestamp: '2026-12-24T10:00:00Z' },
      { id: 'm1', role: 'max', text: 'Nice choice! Did you enjoy it?', timestamp: '2026-12-24T10:00:02Z' },
    ],
    partialUserCaption: 'I ordered an iced coffee today.',
    partialMaxText: 'Did you enjoy it?',
    elapsedSeconds: 12,
  });

  assert.equal(committed.finalMessages.length, 2);
  assert.equal(committed.flushedPartialIds.length, 0);

  // Genuine new partials that are NOT duplicates still flush cleanly
  const withNewPartials = flushLiveTranscriptSnapshot({
    callId: 'call-dedup',
    messages: committed.finalMessages,
    partialUserCaption: 'Yes it was refreshing',
    partialMaxText: 'Glad to hear',
    elapsedSeconds: 18,
  });
  assert.equal(withNewPartials.finalMessages.length, 4);
  assert.equal(withNewPartials.flushedPartialIds.length, 2);
});

test('mergeSyncedConversation and upsertConversation preserve Chat metadata during Call round-trips', () => {
  const chatWithMeta: Conversation = {
    id: 'shared-1',
    title: 'Ordering Lunch',
    mode: 'chat',
    topic: 'Ordering Lunch',
    createdAt: '2026-12-24T10:00:00Z',
    updatedAt: '2026-12-24T10:01:00Z',
    durationSeconds: 40,
    analysisId: 'rep-77',
    messages: [
      {
        id: 'm1',
        role: 'max',
        text: 'What are you having for lunch?',
        timestamp: '2026-12-24T10:00:00Z',
        translation: '¿Qué vas a almorzar?',
        suggestedWords: [
          {
            word: 'appetizer',
            meaning: 'A small dish before the main meal',
            example: 'Let us share an appetizer.',
            synonyms: ['starter'],
            difficulty: 'intermediate',
          },
        ],
      },
      {
        id: 'm2',
        role: 'user',
        text: 'I want a sandwich.',
        timestamp: '2026-12-24T10:00:30Z',
      },
    ],
  };

  // Call sync comes back without async translation/suggestedWords/analysisId and adds m3
  const fromCall: Conversation = {
    id: 'shared-1',
    title: 'New conversation',
    mode: 'chat',
    createdAt: '2026-12-24T10:00:00Z',
    updatedAt: '2026-12-24T10:02:00Z',
    durationSeconds: 65,
    messages: [
      { id: 'm1', role: 'max', text: 'What are you having for lunch?', timestamp: '2026-12-24T10:00:00Z' },
      { id: 'm2', role: 'user', text: 'I want a sandwich.', timestamp: '2026-12-24T10:00:30Z' },
      { id: 'm3', role: 'max', text: 'Great, what kind of bread?', timestamp: '2026-12-24T10:02:00Z', latencyMs: 320 },
    ],
  };

  const merged = mergeSyncedConversation(chatWithMeta, fromCall);
  assert.equal(merged.title, 'Ordering Lunch');
  assert.equal(merged.analysisId, 'rep-77');
  assert.equal(merged.durationSeconds, 65);
  assert.equal(merged.messages.length, 3);
  assert.equal(merged.messages[0].translation, '¿Qué vas a almorzar?');
  assert.equal(merged.messages[0].suggestedWords?.[0]?.word, 'appetizer');
  assert.equal(merged.messages[2].latencyMs, 320);

  const upserted = upsertConversation([chatWithMeta], fromCall);
  assert.equal(upserted.length, 1);
  assert.equal(upserted[0].messages[0].translation, '¿Qué vas a almorzar?');
});

test('computeUnsyncedUserWords counts incremental deltas when a live transcript message is extended', () => {
  const syncedMap = new Map<string, number>();

  const step1 = computeUnsyncedUserWords(
    [{ id: 'live-u1', role: 'user', text: 'Hello Max', timestamp: '2026-12-24T10:00:00Z' }],
    syncedMap
  );
  assert.equal(step1.wordsDelta, 2);
  step1.updatedWordCounts.forEach(({ id, count }) => syncedMap.set(id, count));

  // Same message ID extended by mergeIfLast chunking
  const step2 = computeUnsyncedUserWords(
    [{ id: 'live-u1', role: 'user', text: 'Hello Max how are you doing today', timestamp: '2026-12-24T10:00:02Z' }],
    syncedMap
  );
  assert.equal(step2.wordsDelta, 5);
  step2.updatedWordCounts.forEach(({ id, count }) => syncedMap.set(id, count));

  // Re-running with unchanged text yields 0
  const step3 = computeUnsyncedUserWords(
    [{ id: 'live-u1', role: 'user', text: 'Hello Max how are you doing today', timestamp: '2026-12-24T10:00:02Z' }],
    syncedMap
  );
  assert.equal(step3.wordsDelta, 0);
});



