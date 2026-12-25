import { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  CalendarCheck2,
  Home,
  MessageSquare,
  Phone,
  User,
} from 'lucide-react';
import type {
  AnalysisReport,
  AppState,
  Conversation,
  LearningLesson,
  PlacementResult,
  PracticeTopic,
  ProficiencyLevel,
  RoleplayScenario,
  SavedDailySession,
  ShadowingAttempt,
  SrsRating,
  SuggestedWord,
  TabId,
  UserProfile,
  VocabItem,
} from './types';
import {
  clearAppState,
  exportAppStateJson,
  loadAppState,
  parseAndValidateBackup,
  saveAppState,
} from './utils/storage';
import { countWords, recordActivity } from './utils/analytics';
import {
  applyConversationMutation,
  mergeSyncedConversation,
  resolveNextActiveConversationId,
  upsertConversation,
} from './utils/conversationSync';
import { LEVEL_META } from './utils/learning';
import { computeNextReview } from './utils/srs';
import { analyzeSpeakingSession, fetchHealth, fetchVoiceStatus, type VoiceStatusResponse } from './services/api';
import { PRACTICE_TOPICS, ROLEPLAY_SCENARIOS } from './data/catalog';
import { OnboardingView } from './components/OnboardingView';
import { HomeDashboard } from './components/HomeDashboard';
import { DailySessionView } from './components/DailySessionView';
import { ChatView } from './components/ChatView';
import { LiveCallView } from './components/LiveCallView';
import { PracticeView, type PracticeSubTab } from './components/PracticeView';
import { ProgressView } from './components/ProgressView';
import { ProfileView } from './components/ProfileView';
import { AnalysisModal } from './components/AnalysisModal';
import { PlacementTestModal } from './components/PlacementTestModal';
import { MaxAvatar } from './components/MaxAvatar';
import { PWAInstallButton } from './components/PWAInstallButton';
import { OfflineIndicator } from './components/OfflineIndicator';

function createConversation(opts: {
  title: string;
  mode: Conversation['mode'];
  starterText: string;
  topic?: string;
  roleplayId?: string;
}): Conversation {
  const now = new Date().toISOString();
  return {
    id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: opts.title,
    mode: opts.mode,
    topic: opts.topic,
    roleplayId: opts.roleplayId,
    createdAt: now,
    updatedAt: now,
    durationSeconds: 0,
    messages: [
      {
        id: `m-${Date.now()}-init`,
        role: 'max',
        text: opts.starterText,
        timestamp: now,
      },
    ],
  };
}

export default function App() {
  const [state, setState] = useState<AppState>(() => {
    const loaded = loadAppState();
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      if (params.get('autostart') === '1' && !loaded.profile.onboarded) {
        loaded.profile = {
          ...loaded.profile,
          name: loaded.profile.name || 'Learner',
          onboarded: true,
        };
      }
    }
    return loaded;
  });

  const [activeTab, setActiveTab] = useState<TabId>('home');
  const [chatOpen, setChatOpen] = useState(false);
  const [practiceSubTab, setPracticeSubTab] = useState<PracticeSubTab>('topics');
  const [callTopic, setCallTopic] = useState<PracticeTopic | null>(null);
  const [callRoleplay, setCallRoleplay] = useState<RoleplayScenario | null>(null);
  const [callConversation, setCallConversation] = useState<Conversation | null>(null);
  const [callSessionKey, setCallSessionKey] = useState(0);
  const [geminiConfigured, setGeminiConfigured] = useState<boolean | null>(null);
  const [voiceStatus, setVoiceStatus] = useState<VoiceStatusResponse | null>(null);
  const [activeReport, setActiveReport] = useState<AnalysisReport | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [showPlacementModal, setShowPlacementModal] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    saveAppState(state);
  }, [state]);

  useEffect(() => {
    void fetchHealth()
      .then((h) => {
        setGeminiConfigured(h.geminiConfigured);
      })
      .catch(() => {
        setGeminiConfigured(null);
      });
    void fetchVoiceStatus()
      .then((status) => {
        setVoiceStatus(status);
      })
      .catch(() => {
        setVoiceStatus(null);
      });
  }, []);

  const showToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => {
      setToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const activeConversation = useMemo(
    () => state.conversations.find((c) => c.id === state.activeConversationId) || state.conversations[0] || null,
    [state.conversations, state.activeConversationId]
  );

  const savedWordsLower = useMemo(
    () => new Set(state.vocab.map((v) => v.word.toLowerCase())),
    [state.vocab]
  );

  const ensureAndOpenChat = (conversationId?: string) => {
    if (conversationId) {
      setState((prev) => ({ ...prev, activeConversationId: conversationId }));
      setChatOpen(true);
      return;
    }
    if (state.conversations.length === 0) {
      const conv = createConversation({
        title: 'New conversation',
        mode: 'chat',
        starterText: `Hey ${state.profile.name || 'there'}! I'm Max. What's on your mind today—want to chat casually, or practice something specific?`,
      });
      setState((prev) => ({
        ...prev,
        conversations: [conv, ...prev.conversations],
        activeConversationId: conv.id,
      }));
    }
    setChatOpen(true);
  };

  const handleNewConversation = () => {
    const conv = createConversation({
      title: 'New conversation',
      mode: 'chat',
      starterText: `Fresh start! Tell me about something interesting happening in your week, ${state.profile.name || 'my friend'}.`,
    });
    setState((prev) => ({
      ...prev,
      conversations: [conv, ...prev.conversations],
      activeConversationId: conv.id,
    }));
    setChatOpen(true);
  };

  const handleMutateConversation = (
    convId: string,
    updater: (existing: Conversation) => Conversation,
    wordDelta: number,
    secondsDelta: number,
    options?: { setActive?: boolean }
  ) => {
    setState((prev) => {
      const { conversations, updated } = applyConversationMutation(prev.conversations, convId, updater);
      if (!updated) return prev;

      const dailyActivity =
        wordDelta > 0 || secondsDelta > 0
          ? recordActivity(prev.dailyActivity, {
              minutes: secondsDelta / 60,
              wordsSpoken: wordDelta,
              sessions: 0,
            })
          : prev.dailyActivity;

      return {
        ...prev,
        conversations,
        activeConversationId: resolveNextActiveConversationId({
          currentActiveId: prev.activeConversationId,
          updatedId: updated.id,
          setActive: options?.setActive,
          conversations,
        }),
        dailyActivity,
      };
    });
  };

  const applySyncedCallProgress = (
    conv: Conversation,
    wordsDelta: number,
    secondsDelta: number,
    options?: { markSessionCompleted?: boolean; setActive?: boolean; levelMinutesDelta?: number }
  ) => {
    setState((prev) => {
      const conversations = upsertConversation(prev.conversations, conv);
      const dailyActivity =
        wordsDelta > 0 || secondsDelta > 0 || options?.markSessionCompleted
          ? recordActivity(prev.dailyActivity, {
              minutes: secondsDelta / 60,
              wordsSpoken: wordsDelta,
              sessions: options?.markSessionCompleted ? 1 : 0,
            })
          : prev.dailyActivity;

      const lvl = prev.profile.level;
      const curLvl = prev.levelProgress[lvl];
      const minutesDelta =
        options?.levelMinutesDelta !== undefined
          ? Math.max(0, options.levelMinutesDelta)
          : secondsDelta > 0
            ? Math.max(0, Math.round(secondsDelta / 60))
            : 0;
      const levelProgress =
        options?.markSessionCompleted || minutesDelta > 0
          ? {
              ...prev.levelProgress,
              [lvl]: {
                ...curLvl,
                sessionsCompleted: curLvl.sessionsCompleted + (options?.markSessionCompleted ? 1 : 0),
                minutesPracticed:
                  curLvl.minutesPracticed +
                  (options?.levelMinutesDelta !== undefined
                    ? minutesDelta
                    : options?.markSessionCompleted
                      ? Math.max(1, minutesDelta)
                      : minutesDelta),
              },
            }
          : prev.levelProgress;

      return {
        ...prev,
        conversations,
        activeConversationId: resolveNextActiveConversationId({
          currentActiveId: prev.activeConversationId,
          updatedId: conv.id,
          setActive: options?.setActive,
          conversations,
        }),
        dailyActivity,
        levelProgress,
      };
    });
  };

  const handleDeleteConversation = (id: string) => {
    setState((prev) => {
      const remaining = prev.conversations.filter((c) => c.id !== id);
      return {
        ...prev,
        conversations: remaining,
        activeConversationId: prev.activeConversationId === id ? remaining[0]?.id ?? null : prev.activeConversationId,
      };
    });
  };

  const handleStartTopicChat = (topic: PracticeTopic, durationMinutes: number) => {
    const conv = createConversation({
      title: `${topic.title} (${durationMinutes}m)`,
      mode: 'practice',
      topic: topic.title,
      starterText: topic.starterPrompt,
    });
    setState((prev) => ({
      ...prev,
      conversations: [conv, ...prev.conversations],
      activeConversationId: conv.id,
    }));
    setChatOpen(true);
  };

  const handleStartTopicCall = (topic?: PracticeTopic) => {
    setCallConversation(null);
    setCallRoleplay(null);
    setCallTopic(topic || null);
    setCallSessionKey((k) => k + 1);
    setChatOpen(false);
    setActiveTab('call');
  };

  const handleContinueChatInCall = (conv: Conversation) => {
    const existing = state.conversations.find((c) => c.id === conv.id);
    const latest = mergeSyncedConversation(existing, conv);
    const matchRoleplay = latest.roleplayId
      ? ROLEPLAY_SCENARIOS.find((r) => r.id === latest.roleplayId) || null
      : null;
    const matchTopic = latest.topic
      ? PRACTICE_TOPICS.find((t) => t.title === latest.topic) || null
      : null;
    setCallConversation(latest);
    setCallRoleplay(matchRoleplay);
    setCallTopic(matchTopic);
    setCallSessionKey((k) => k + 1);
    setChatOpen(false);
    setActiveTab('call');
  };

  const handleContinueCallInChat = (
    conv: Conversation,
    wordsDelta: number,
    secondsDelta: number,
    markSessionCompleted?: boolean,
    levelMinutesDelta?: number
  ) => {
    applySyncedCallProgress(conv, wordsDelta, secondsDelta, {
      markSessionCompleted,
      setActive: true,
      levelMinutesDelta,
    });
    setCallConversation(null);
    setCallTopic(null);
    setCallRoleplay(null);
    setActiveTab('home');
    setChatOpen(true);
  };

  const handleStartRoleplay = (rp: RoleplayScenario, asCall: boolean) => {
    if (asCall) {
      setCallConversation(null);
      setCallTopic(null);
      setCallRoleplay(rp);
      setCallSessionKey((k) => k + 1);
      setChatOpen(false);
      setActiveTab('call');
    } else {
      const conv = createConversation({
        title: rp.title,
        mode: 'roleplay',
        roleplayId: rp.id,
        topic: rp.title,
        starterText: rp.starterLine,
      });
      setState((prev) => ({
        ...prev,
        conversations: [conv, ...prev.conversations],
        activeConversationId: conv.id,
      }));
      setChatOpen(true);
    }
  };

  const handleStartLesson = (lesson: LearningLesson) => {
    const conv = createConversation({
      title: `Lesson: ${lesson.title}`,
      mode: 'practice',
      topic: lesson.title,
      starterText: `Let's dive into "${lesson.title}". ${lesson.summary} Key tip: ${lesson.keyTakeaways[0]}. Ready to try your first sentence?`,
    });
    setState((prev) => ({
      ...prev,
      conversations: [conv, ...prev.conversations],
      activeConversationId: conv.id,
    }));
    setChatOpen(true);
  };

  const handleStartChallenge = (challenge: { id: string; title: string; prompt: string; minutes: number }) => {
    const conv = createConversation({
      title: `Challenge: ${challenge.title}`,
      mode: 'practice',
      topic: challenge.title,
      starterText: `Today's ${challenge.minutes}-minute speaking challenge: ${challenge.prompt} Take a breath and share your answer naturally—I'll listen and give gentle feedback!`,
    });
    setState((prev) => ({
      ...prev,
      conversations: [conv, ...prev.conversations],
      activeConversationId: conv.id,
      completedChallengeIds: prev.completedChallengeIds.includes(challenge.id)
        ? prev.completedChallengeIds
        : [...prev.completedChallengeIds, challenge.id],
    }));
    setChatOpen(true);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const handleAnalyzeConversation = async (conv: Conversation) => {
    if (analyzing) return;
    setAnalyzing(true);
    try {
      const result = await analyzeSpeakingSession({
        transcript: conv.messages.map((m) => ({ role: m.role, text: m.text })),
        durationSeconds: Math.max(conv.durationSeconds, 30),
        level: state.profile.level,
        topic: conv.topic || conv.title,
        mode: conv.mode,
        hasAudioCapture: conv.mode === 'call',
      });

      const report: AnalysisReport = {
        id: `rep-${Date.now()}`,
        sessionId: conv.id,
        title: conv.title,
        mode: conv.mode,
        createdAt: new Date().toISOString(),
        durationSeconds: Math.max(conv.durationSeconds, 30),
        ...result,
      };

      const wordsInConv = conv.messages
        .filter((m) => m.role === 'user')
        .reduce((s, m) => s + countWords(m.text), 0);

      setState((prev) => ({
        ...prev,
        reports: [report, ...prev.reports],
        conversations: prev.conversations.map((c) => (c.id === conv.id ? { ...c, analysisId: report.id } : c)),
        dailyActivity: recordActivity(prev.dailyActivity, { minutes: 0, wordsSpoken: 0, sessions: 1 }),
        memoryNotes: [
          `Last session (${conv.title}): overall ${report.overallScore}/100, focus on ${report.areasToImprove[0] || 'fluency'}, ${wordsInConv} words spoken.`,
          ...prev.memoryNotes,
        ].slice(0, 6),
      }));
      setActiveReport(report);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Unable to generate analysis report.');
    } finally {
      setAnalyzing(false);
    }
  };

  const handleFinishCall = (
    conv: Conversation,
    wordsDelta: number,
    secondsDelta: number,
    analyzeNow: boolean,
    markSessionCompleted = true,
    levelMinutesDelta?: number
  ) => {
    applySyncedCallProgress(conv, wordsDelta, secondsDelta, {
      markSessionCompleted,
      setActive: true,
      levelMinutesDelta,
    });
    if (analyzeNow) {
      void handleAnalyzeConversation(conv);
    }
  };

  const handleSaveDailySession = (key: string, session: SavedDailySession) => {
    setState((prev) => ({
      ...prev,
      dailySessions: { ...prev.dailySessions, [key]: session },
    }));
  };

  const handleCompleteDailySession = (session: SavedDailySession, scorePercent: number) => {
    const key = `${session.progress.date}:${session.progress.level}`;
    const lvl = session.progress.level;
    const wordsCount = session.progress.speakingMessages
      .filter((m) => m.role === 'user')
      .reduce((s, m) => s + countWords(m.text), 0);

    setState((prev) => {
      const alreadyDone = prev.dailySessions[key]?.progress.completed;
      const curLvl = prev.levelProgress[lvl];
      return {
        ...prev,
        dailySessions: { ...prev.dailySessions, [key]: session },
        dailyActivity: alreadyDone
          ? prev.dailyActivity
          : recordActivity(prev.dailyActivity, {
              minutes: session.content.estimatedMinutes,
              wordsSpoken: wordsCount,
              sessions: 1,
            }),
        levelProgress: alreadyDone
          ? prev.levelProgress
          : {
              ...prev.levelProgress,
              [lvl]: {
                ...curLvl,
                sessionsCompleted: curLvl.sessionsCompleted + 1,
                minutesPracticed: curLvl.minutesPracticed + session.content.estimatedMinutes,
                wordsLearned: curLvl.wordsLearned + session.content.vocabulary.words.length,
              },
            },
        memoryNotes: [
          `Completed Daily Session (${session.content.title}, ${LEVEL_META[lvl].cefr}): ${scorePercent}% quiz accuracy.`,
          ...prev.memoryNotes,
        ].slice(0, 6),
      };
    });
    showToast(`Daily session complete! ${scorePercent}% quiz accuracy.`);
  };

  const handleApplyPlacement = (result: PlacementResult) => {
    setState((prev) => ({
      ...prev,
      placementResult: result,
      profile: { ...prev.profile, level: result.level },
    }));
    setShowPlacementModal(false);
    showToast(`Level updated to ${LEVEL_META[result.level].shortLabel} (${result.percent}%).`);
  };

  const handleChangeLevel = (level: ProficiencyLevel) => {
    setState((prev) => ({
      ...prev,
      profile: { ...prev.profile, level },
    }));
  };

  const handleSaveSuggestedVocab = (sw: SuggestedWord, source: string) => {
    if (savedWordsLower.has(sw.word.toLowerCase())) return;
    const item: VocabItem = {
      id: `v-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      word: sw.word,
      meaning: sw.meaning,
      example: sw.example,
      synonyms: sw.synonyms,
      difficulty: sw.difficulty,
      learned: false,
      addedAt: new Date().toISOString(),
      source,
    };
    setState((prev) => ({ ...prev, vocab: [item, ...prev.vocab] }));
    showToast(`Saved “${sw.word}” to your vocabulary notebook.`);
  };

  const handleAddVocabManual = (data: Omit<VocabItem, 'id' | 'addedAt' | 'learned'>) => {
    const item: VocabItem = {
      ...data,
      id: `v-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      learned: false,
      addedAt: new Date().toISOString(),
    };
    setState((prev) => ({ ...prev, vocab: [item, ...prev.vocab] }));
    showToast(`Added “${data.word}” to your notebook.`);
  };

  const handleUpdateProfile = (profile: UserProfile) => {
    setState((prev) => ({ ...prev, profile }));
  };

  const handleSaveShadowingAttempt = (attempt: ShadowingAttempt) => {
    setState((prev) => ({
      ...prev,
      shadowingHistory: [attempt, ...(prev.shadowingHistory || [])].slice(0, 30),
      dailyActivity: recordActivity(prev.dailyActivity, {
        minutes: 1,
        wordsSpoken: countWords(attempt.phrase),
        sessions: 0,
      }),
    }));
  };

  const handleReviewVocabSrs = (id: string, rating: SrsRating) => {
    setState((prev) => {
      const target = prev.vocab.find((v) => v.id === id);
      if (!target) return prev;
      const updated = computeNextReview(target, rating);
      const newlyLearned = !target.learned && updated.learned;
      const unlearned = target.learned && !updated.learned;
      const lvl = target.difficulty || prev.profile.level;
      const curLvl = prev.levelProgress[lvl];
      return {
        ...prev,
        vocab: prev.vocab.map((v) => (v.id === id ? updated : v)),
        levelProgress:
          newlyLearned || unlearned
            ? {
                ...prev.levelProgress,
                [lvl]: {
                  ...curLvl,
                  wordsLearned: Math.max(0, curLvl.wordsLearned + (newlyLearned ? 1 : -1)),
                },
              }
            : prev.levelProgress,
      };
    });
  };

  const handleExportBackup = () => {
    exportAppStateJson(state);
    const now = new Date().toISOString();
    setState((prev) => ({ ...prev, lastBackupAt: now }));
    showToast('Backup exported to your device.');
  };

  const handleDismissBackupReminder = () => {
    setState((prev) => ({ ...prev, backupReminderDismissedAt: new Date().toISOString() }));
  };

  const handleImportData = (jsonText: string): { ok: boolean; error?: string } => {
    const parsed = parseAndValidateBackup(jsonText);
    if (!parsed.ok) return { ok: false, error: parsed.error };
    setState({
      ...parsed.state,
      profile: { ...parsed.state.profile, onboarded: true },
    });
    showToast('Backup restored successfully.');
    return { ok: true };
  };

  const handleSignOut = () => {
    setChatOpen(false);
    setActiveTab('home');
    setState((prev) => ({
      ...prev,
      profile: { ...prev.profile, onboarded: false },
    }));
    showToast('Signed out. Your local progress is still saved on this device.');
  };

  if (!state.profile.onboarded) {
    return (
      <OnboardingView
        initialProfile={state.profile}
        existingPlacement={state.placementResult}
        onComplete={(profile, placement) => {
          setState((prev) => ({
            ...prev,
            profile,
            placementResult: placement ?? prev.placementResult,
          }));
        }}
      />
    );
  }

  const navItems: Array<{ id: TabId; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'daily', label: 'Daily Sessions', icon: CalendarCheck2 },
    { id: 'practice', label: 'Practice', icon: BookOpen },
    { id: 'call', label: 'Call', icon: Phone },
    { id: 'progress', label: 'Progress', icon: BarChart3 },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  const mobileNavItems: Array<{ id: TabId; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'daily', label: 'Daily', icon: CalendarCheck2 },
    { id: 'call', label: 'Call', icon: Phone },
    { id: 'practice', label: 'Practice', icon: BookOpen },
    { id: 'profile', label: 'Profile', icon: User },
  ];

  const switchTab = (tab: TabId) => {
    if (tab === 'call' && (chatOpen || activeTab !== 'call')) {
      setCallConversation(null);
      setCallTopic(null);
      setCallRoleplay(null);
      setCallSessionKey((k) => k + 1);
    } else if (tab !== 'call' && activeTab === 'call') {
      setCallConversation(null);
      setCallTopic(null);
      setCallRoleplay(null);
    }
    setChatOpen(false);
    setActiveTab(tab);
    window.scrollTo({ top: 0, behavior: 'auto' });
  };

  const isLight = state.profile.theme === 'light';

  return (
    <div className={`min-h-screen flex ${isLight ? 'bg-slate-100 text-slate-900' : 'bg-[#06070A] text-[#F5F7FA]'}`}>
      {/* Desktop left navigation rail */}
      <aside className={`hidden md:flex md:flex-col md:w-60 md:shrink-0 border-r sticky top-0 h-screen p-4 justify-between ${
        isLight ? 'border-slate-200 bg-white' : 'border-white/8 bg-[#090B10]'
      }`}>
        <div className="space-y-6">
          <div className="px-2 pt-1 flex items-center gap-3">
            <MaxAvatar size="sm" />
            <div>
              <div className="font-display text-base font-semibold tracking-tight text-white leading-none">MaxSpeak</div>
              <p className="text-[11px] text-[#667085] mt-1">AI Tutor · Max</p>
            </div>
          </div>

          <nav aria-label="Main navigation" className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = !chatOpen && activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => switchTab(item.id)}
                  className={`w-full min-h-[44px] px-3 rounded-xl text-sm font-medium flex items-center gap-3 transition-colors ${
                    active
                      ? 'bg-[#4F7CFF]/15 text-white border border-[#4F7CFF]/30'
                      : 'text-[#98A2B3] hover:text-white hover:bg-white/[0.04] border border-transparent'
                  }`}
                >
                  <Icon className={`w-4 h-4 ${active ? 'text-[#4F7CFF]' : ''}`} />
                  <span>{item.label}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => ensureAndOpenChat()}
              className={`w-full min-h-[44px] px-3 rounded-xl text-sm font-medium flex items-center gap-3 transition-colors ${
                chatOpen
                  ? 'bg-[#4F7CFF]/15 text-white border border-[#4F7CFF]/30'
                  : 'text-[#98A2B3] hover:text-white hover:bg-white/[0.04] border border-transparent'
              }`}
            >
              <MessageSquare className={`w-4 h-4 ${chatOpen ? 'text-[#4F7CFF]' : ''}`} />
              <span>Chat with Max</span>
            </button>
          </nav>
        </div>

        <div className="space-y-2.5">
          <PWAInstallButton compact />
          <div className="rounded-xl bg-[#0E1016] border border-white/8 p-3.5 text-xs">
            <p className="text-white font-medium truncate">{state.profile.name || 'Learner'}</p>
            <p className="text-[#667085] mt-0.5">
              {LEVEL_META[state.profile.level].shortLabel} · {state.profile.dailyGoalMinutes}m goal
            </p>
          </div>
        </div>
      </aside>

      {/* Main Content Area */}
      <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 pt-5 pb-24 md:py-6 max-w-[1280px] mx-auto w-full">
        <div key={chatOpen ? 'chat' : activeTab} className="view-enter">
          {chatOpen ? (
            <ChatView
              profile={state.profile}
              conversations={state.conversations}
              activeConversation={activeConversation}
              memoryNotes={state.memoryNotes}
              onSelectConversation={(id) => setState((prev) => ({ ...prev, activeConversationId: id }))}
              onNewConversation={handleNewConversation}
              onDeleteConversation={handleDeleteConversation}
              onMutateConversation={handleMutateConversation}
              onContinueInCall={handleContinueChatInCall}
              onSaveVocab={handleSaveSuggestedVocab}
              onUpdateVoiceSettings={(partial) =>
                handleUpdateProfile({ ...state.profile, voice: { ...state.profile.voice, ...partial } })
              }
              onAnalyzeConversation={(conv) => void handleAnalyzeConversation(conv)}
              onBack={() => {
                setChatOpen(false);
                if (activeTab === 'call') {
                  setActiveTab('home');
                }
              }}
              analyzing={analyzing}
              savedWordsLower={savedWordsLower}
            />
          ) : activeTab === 'home' ? (
            <HomeDashboard
              state={state}
              geminiConfigured={geminiConfigured}
              onStartCall={handleStartTopicCall}
              onOpenChat={ensureAndOpenChat}
              onOpenDaily={() => switchTab('daily')}
              onOpenShadowing={() => {
                setPracticeSubTab('shadowing');
                setActiveTab('practice');
              }}
              onOpenPlacementTest={() => setShowPlacementModal(true)}
              onStartTopic={(topic) => handleStartTopicChat(topic, topic.durationMinutes)}
              onStartChallenge={handleStartChallenge}
              onOpenVocab={() => {
                setPracticeSubTab('vocabulary');
                setActiveTab('practice');
              }}
              onOpenPractice={() => {
                setPracticeSubTab('topics');
                setActiveTab('practice');
              }}
              onOpenProgress={() => switchTab('progress')}
              onExportBackup={handleExportBackup}
              onDismissBackupReminder={handleDismissBackupReminder}
            />
          ) : activeTab === 'daily' ? (
            <DailySessionView
              state={state}
              onChangeLevel={handleChangeLevel}
              onOpenPlacementTest={() => setShowPlacementModal(true)}
              onSaveDailySession={handleSaveDailySession}
              onCompleteDailySession={handleCompleteDailySession}
              onSaveVocab={handleSaveSuggestedVocab}
              onNavigate={(target) => {
                if (target === 'call') {
                  handleStartTopicCall();
                } else if (target === 'roleplay') {
                  setPracticeSubTab('roleplays');
                  switchTab('practice');
                } else if (target === 'practice') {
                  setPracticeSubTab('topics');
                  switchTab('practice');
                } else {
                  switchTab('progress');
                }
              }}
            />
          ) : activeTab === 'practice' ? (
            <PracticeView
              key={practiceSubTab}
              profile={state.profile}
              vocab={state.vocab}
              shadowingHistory={state.shadowingHistory || []}
              completedLessonIds={state.completedLessonIds}
              initialSubTab={practiceSubTab}
              onStartTopicChat={handleStartTopicChat}
              onStartTopicCall={handleStartTopicCall}
              onStartRoleplay={handleStartRoleplay}
              onStartLesson={handleStartLesson}
              onSaveShadowingAttempt={handleSaveShadowingAttempt}
              onToggleLessonComplete={(id) => {
                setState((prev) => {
                  const adding = !prev.completedLessonIds.includes(id);
                  const lvl = prev.profile.level;
                  const curLvl = prev.levelProgress[lvl];
                  return {
                    ...prev,
                    completedLessonIds: adding
                      ? [...prev.completedLessonIds, id]
                      : prev.completedLessonIds.filter((x) => x !== id),
                    levelProgress: {
                      ...prev.levelProgress,
                      [lvl]: {
                        ...curLvl,
                        lessonsCompleted: Math.max(0, curLvl.lessonsCompleted + (adding ? 1 : -1)),
                      },
                    },
                  };
                });
              }}
              onAddVocab={handleAddVocabManual}
              onToggleVocabLearned={(id) => {
                setState((prev) => {
                  const target = prev.vocab.find((v) => v.id === id);
                  const markingLearned = target ? !target.learned : false;
                  const lvl = target?.difficulty || prev.profile.level;
                  const curLvl = prev.levelProgress[lvl];
                  return {
                    ...prev,
                    vocab: prev.vocab.map((v) => (v.id === id ? { ...v, learned: !v.learned } : v)),
                    levelProgress: {
                      ...prev.levelProgress,
                      [lvl]: {
                        ...curLvl,
                        wordsLearned: Math.max(0, curLvl.wordsLearned + (markingLearned ? 1 : -1)),
                      },
                    },
                  };
                });
              }}
              onReviewVocabSrs={handleReviewVocabSrs}
              onDeleteVocab={(id) => {
                setState((prev) => ({ ...prev, vocab: prev.vocab.filter((v) => v.id !== id) }));
              }}
            />
          ) : activeTab === 'call' ? (
            <LiveCallView
              key={callSessionKey}
              profile={state.profile}
              topic={callTopic}
              roleplay={callRoleplay}
              initialConversation={callConversation}
              onChangeSpeed={(speed) =>
                handleUpdateProfile({ ...state.profile, voice: { ...state.profile.voice, speakingSpeed: speed } })
              }
              onSyncCallProgress={applySyncedCallProgress}
              onFinishCall={handleFinishCall}
              onContinueInChat={handleContinueCallInChat}
            />
          ) : activeTab === 'progress' ? (
            <ProgressView
              state={state}
              onOpenReport={(report) => setActiveReport(report)}
              onStartPractice={() => {
                setPracticeSubTab('topics');
                setActiveTab('practice');
              }}
            />
          ) : (
            <ProfileView
              state={state}
              voiceStatus={voiceStatus}
              onUpdateProfile={handleUpdateProfile}
              onOpenPlacementTest={() => setShowPlacementModal(true)}
              onOpenConversation={(id) => ensureAndOpenChat(id)}
              onDeleteConversation={handleDeleteConversation}
              onExportData={handleExportBackup}
              onImportData={handleImportData}
              onSignOut={handleSignOut}
              onResetAllData={() => {
                setState(clearAppState());
                setChatOpen(false);
                setActiveTab('home');
              }}
            />
          )}
        </div>
      </main>

      {/* Mobile Fixed Bottom Navigation (Home, Daily, Call, Practice, Profile) */}
      <nav
        aria-label="Bottom navigation"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-[#090B10]/95 backdrop-blur-md border-t border-white/10 pb-safe"
      >
        <div className="grid grid-cols-5 h-16 items-center">
          {mobileNavItems.map((item) => {
            const Icon = item.icon;
            const active = !chatOpen && activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => switchTab(item.id)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-1 text-[11px] font-medium transition-colors ${
                  active ? 'text-[#4F7CFF]' : 'text-[#98A2B3]'
                }`}
              >
                <Icon className={`w-5 h-5 ${item.id === 'call' && active ? 'fill-[#4F7CFF]/20' : ''}`} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Speaking Analysis Report Modal */}
      {activeReport && (
        <AnalysisModal
          report={activeReport}
          voiceSettings={state.profile.voice}
          onClose={() => setActiveReport(null)}
          onStartNextExercise={(category) => {
            setActiveReport(null);
            const match =
              PRACTICE_TOPICS.find((t) => t.category.toLowerCase() === category.toLowerCase()) ||
              PRACTICE_TOPICS[0];
            handleStartTopicChat(match, match.durationMinutes);
          }}
        />
      )}

      {/* Placement Test Modal */}
      {showPlacementModal && (
        <PlacementTestModal
          onApplyResult={handleApplyPlacement}
          onClose={() => setShowPlacementModal(false)}
        />
      )}

      {/* Subtle Toast Notification */}
      {toast && (
        <div
          role="status"
          className="fixed bottom-20 md:bottom-6 right-4 sm:right-6 z-50 rounded-xl border border-white/15 bg-[#141720] px-4 py-3 text-xs text-white shadow-xl max-w-sm"
        >
          {toast}
        </div>
      )}

      {/* Offline Status Indicator */}
      <OfflineIndicator />
    </div>
  );
}
