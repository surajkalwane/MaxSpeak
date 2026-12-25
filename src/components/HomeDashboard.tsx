import { ArrowRight, BookOpen, Calendar, CheckCircle2, Clock, Download, Flame, MessageSquare, Mic, Phone, Play, Sparkles, X } from 'lucide-react';
import type { AppState, PracticeTopic } from '../types';
import { ASSETS, DAILY_CHALLENGES, PRACTICE_TOPICS } from '../data/catalog';
import {
  calculateStreak,
  formatMinutesLabel,
  getDailyGoalPercent,
  getGreetingForHour,
  getLastNDaysSeries,
  getTodayKey,
  getTodayMinutes,
} from '../utils/analytics';
import {
  LEVEL_META,
  buildWeeklyPlan,
  computeDailySessionCompletionPercent,
} from '../utils/learning';
import {
  getDaysSinceLastBackup,
  getDueVocabItems,
  shouldShowBackupReminder,
} from '../utils/srs';
import { MaxAvatar } from './MaxAvatar';

interface HomeDashboardProps {
  state: AppState;
  geminiConfigured: boolean | null;
  onStartCall: (topic?: PracticeTopic) => void;
  onOpenChat: (conversationId?: string) => void;
  onOpenDaily: () => void;
  onOpenShadowing: () => void;
  onOpenPlacementTest: () => void;
  onStartTopic: (topic: PracticeTopic) => void;
  onStartChallenge: (challenge: { id: string; title: string; prompt: string; minutes: number }) => void;
  onOpenVocab: () => void;
  onOpenPractice: () => void;
  onOpenProgress: () => void;
  onExportBackup: () => void;
  onDismissBackupReminder: () => void;
}

export function HomeDashboard({
  state,
  geminiConfigured,
  onStartCall,
  onOpenChat,
  onOpenDaily,
  onOpenShadowing,
  onOpenPlacementTest,
  onStartTopic,
  onStartChallenge,
  onOpenVocab,
  onOpenPractice,
  onOpenProgress,
  onExportBackup,
  onDismissBackupReminder,
}: HomeDashboardProps) {
  const greeting = getGreetingForHour(new Date().getHours(), state.profile.name);
  const streak = calculateStreak(state.dailyActivity);
  const todayMinutes = getTodayMinutes(state.dailyActivity);
  const goalMinutes = state.profile.dailyGoalMinutes || 15;
  const goalPercent = getDailyGoalPercent(todayMinutes, goalMinutes);
  const totalMinutes = state.dailyActivity.reduce((sum, d) => sum + d.minutes, 0);
  const weeklySeries = getLastNDaysSeries(state.dailyActivity, 7);
  const maxBar = Math.max(goalMinutes, ...weeklySeries.map((d) => d.minutes), 10);

  const learnedCount = state.vocab.filter((v) => v.learned).length;
  const dueVocabCount = getDueVocabItems(state.vocab).length;
  const showBackupBanner = shouldShowBackupReminder(state);
  const daysSinceBackup = getDaysSinceLastBackup(state.lastBackupAt);
  const completedExercises = state.completedLessonIds.length + state.completedChallengeIds.length + state.reports.length;
  const recentConv = state.conversations[0] || null;
  const recommendedTopic =
    PRACTICE_TOPICS.find((t) => t.difficulty === state.profile.level) || PRACTICE_TOPICS[0];
  const challenge = DAILY_CHALLENGES[new Date().getDate() % DAILY_CHALLENGES.length];
  const challengeCompleted = state.completedChallengeIds.includes(challenge.id);
  const levelMeta = LEVEL_META[state.profile.level];
  const todayKey = getTodayKey();
  const todayDailySession = state.dailySessions[`${todayKey}:${state.profile.level}`] || null;
  const dailyPct = todayDailySession ? computeDailySessionCompletionPercent(todayDailySession.progress) : 0;
  const dailyStep = todayDailySession?.progress.currentStep || 1;
  const weeklyPlan = buildWeeklyPlan(state.profile.level, state.profile.learningGoals, state.dailySessions);
  const recentDailyResults = Object.values(state.dailySessions)
    .filter((s) => s.progress.completed)
    .sort((a, b) => (b.progress.completedAt || '').localeCompare(a.progress.completedAt || ''))
    .slice(0, 3);

  const ringRadius = 32;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset = ringCircumference * (1 - goalPercent / 100);

  return (
    <div className="space-y-6 pb-8">
      {/* API key setup banner only when explicitly unconfigured */}
      {geminiConfigured === false && (
        <div className="rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
          <span>
            Gemini API key is not configured yet. Add <span className="font-mono text-xs">GEMINI_API_KEY</span> in Settings &gt; Secrets to unlock Max AI responses and neural voice.
          </span>
          <span className="text-xs text-amber-300/80 whitespace-nowrap shrink-0">Setup required</span>
        </div>
      )}

      {/* Local-first backup reminder banner */}
      {showBackupBanner && (
        <div className="rounded-2xl border border-[#4F7CFF]/30 bg-[#0F1422] px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-[#C7CEDB] leading-relaxed">
            <span className="font-medium text-white">Back up your local progress.</span>{' '}
            {daysSinceBackup === null
              ? 'Your conversations, shadowing history, and vocab are saved only on this device.'
              : `It has been ${daysSinceBackup} days since your last JSON backup.`}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onExportBackup}
              className="min-h-[34px] px-3 rounded-lg bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export backup
            </button>
            <button
              type="button"
              onClick={onDismissBackupReminder}
              aria-label="Remind me later"
              className="min-h-[34px] px-2.5 rounded-lg border border-white/10 text-xs text-[#98A2B3] hover:text-white inline-flex items-center gap-1 whitespace-nowrap"
            >
              <X className="w-3.5 h-3.5" />
              Later
            </button>
          </div>
        </div>
      )}

      {/* Hero Greeting Card */}
      <section className="relative rounded-3xl overflow-hidden border border-white/10 bg-[#0E1016]">
        <div className="absolute inset-0">
          <img
            src={ASSETS.studioHero}
            alt=""
            aria-hidden="true"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover opacity-35"
          />
          <div className="absolute inset-0 bg-gradient-to-r from-[#06070A] via-[#06070A]/85 to-[#06070A]/45" />
        </div>

        <div className="relative p-5 sm:p-8 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
          <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-5 max-w-2xl">
            <MaxAvatar size="lg" />
            <div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-medium text-[#98A2B3]">
                <span className="text-[#8AB0FF]">{levelMeta.shortLabel}</span>
                <span aria-hidden="true">·</span>
                <span>{state.profile.voice.accent.charAt(0).toUpperCase() + state.profile.voice.accent.slice(1)} accent</span>
                <span aria-hidden="true">·</span>
                <button
                  type="button"
                  onClick={onOpenPlacementTest}
                  className="text-[#C7CEDB] hover:text-white underline underline-offset-2"
                >
                  {state.placementResult ? 'Retake placement' : 'Check level'}
                </button>
              </div>
              <h1 className="mt-1 font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight">
                {greeting}
              </h1>
              <p className="mt-1.5 text-sm text-[#C7CEDB] leading-relaxed">
                Ready for a natural conversation today? A few focused minutes aloud beats hours of passive reading.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => onStartCall()}
              className="min-h-[46px] px-5 py-2.5 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <Phone className="w-4 h-4" />
              Call Max
            </button>
            <button
              type="button"
              onClick={() => onOpenChat()}
              className="min-h-[46px] px-5 py-2.5 rounded-xl border border-white/15 bg-[#141720]/85 hover:bg-[#1B1F2B] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <MessageSquare className="w-4 h-4" />
              Talk in chat
            </button>
            <button
              type="button"
              onClick={onOpenShadowing}
              className="min-h-[46px] px-4 py-2.5 rounded-xl border border-white/15 bg-[#141720]/85 hover:bg-[#1B1F2B] text-[#C7CEDB] hover:text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              <Mic className="w-4 h-4 text-[#4F7CFF]" />
              Shadowing
            </button>
          </div>
        </div>
      </section>

      {/* Featured Daily Learning Session + Weekly Plan Strip */}
      <section className="rounded-2xl border border-[#4F7CFF]/30 bg-gradient-to-br from-[#0F1422] to-[#0E1016] p-5 sm:p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-medium text-[#8AB0FF]">
                <Sparkles className="w-3.5 h-3.5" />
                Today’s 20-minute Daily Session
              </span>
              <span className="text-[#667085] hidden sm:inline" aria-hidden="true">·</span>
              <span className="text-[#C7CEDB] tabular-nums">
                {todayDailySession
                  ? todayDailySession.progress.completed
                    ? `Completed · ${todayDailySession.progress.scorePercent ?? 0}% quiz score`
                    : `Step ${dailyStep} of 5 · ${dailyPct}% complete`
                  : `${levelMeta.shortLabel} · 5 structured parts`}
              </span>
            </div>
            <h2 className="font-display text-xl font-semibold text-white">
              {todayDailySession
                ? todayDailySession.content.title
                : 'Vocabulary, Grammar, Speaking, Listening & Review'}
            </h2>
            <p className="text-xs text-[#98A2B3]">
              {todayDailySession
                ? todayDailySession.content.theme
                : 'Personalized to your current CEFR level and recent practice so every day builds real fluency.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={onOpenDaily}
              className="min-h-[44px] px-5 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap"
            >
              {todayDailySession
                ? todayDailySession.progress.completed
                  ? 'Review session'
                  : 'Continue session'
                : 'Start daily session'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="h-1.5 rounded-full bg-white/8 overflow-hidden">
          <div
            className={`h-full rounded-full transition-all duration-300 ${
              todayDailySession?.progress.completed ? 'bg-emerald-500' : 'bg-[#4F7CFF]'
            }`}
            style={{
              width: `${todayDailySession?.progress.completed ? 100 : Math.max(dailyPct, todayDailySession ? 10 : 0)}%`,
            }}
          />
        </div>

        {/* Compact Weekly Schedule Strip */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 text-[#98A2B3]">
              <Calendar className="w-3.5 h-3.5 text-[#4F7CFF]" />
              Weekly plan ({weeklyPlan.filter((d) => d.completed).length}/7 completed)
            </span>
            <button
              type="button"
              onClick={onOpenProgress}
              className="text-[#8AB0FF] hover:text-white font-medium"
            >
              Full progress
            </button>
          </div>
          <div className="grid grid-cols-7 gap-1.5 sm:gap-2">
            {weeklyPlan.map((d) => (
              <button
                key={d.dayName}
                type="button"
                onClick={onOpenDaily}
                className={`rounded-xl border py-2 px-1 text-center transition-colors ${
                  d.isToday
                    ? 'border-[#4F7CFF] bg-[#4F7CFF]/15 text-white'
                    : d.completed
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                      : 'border-white/8 bg-[#141720]/70 text-[#98A2B3] hover:text-white'
                }`}
              >
                <div className="text-[11px] font-medium">{d.shortName}</div>
                <div className="mt-1 flex justify-center">
                  {d.completed ? (
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${d.isToday ? 'bg-[#4F7CFF]' : 'bg-white/20'}`}
                    />
                  )}
                </div>
              </button>
            ))}
          </div>
        </div>
      </section>

      {/* Primary KPI Row */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="rounded-2xl border border-white/8 bg-[#0E1016] p-4 sm:p-5 flex items-center justify-between gap-2 min-w-0">
          <div className="min-w-0">
            <p className="text-xs text-[#98A2B3]">Daily goal</p>
            <p className="mt-1 font-display text-xl sm:text-2xl font-semibold text-white tabular-nums whitespace-nowrap">
              {Math.round(todayMinutes)}/{goalMinutes}m
            </p>
            <p className="mt-1 text-xs text-[#667085] tabular-nums whitespace-nowrap">{goalPercent}% complete</p>
          </div>
          <svg
            viewBox="0 0 76 76"
            className="w-12 h-12 sm:w-[72px] sm:h-[72px] shrink-0 -rotate-90"
            aria-label={`Daily goal ${goalPercent}% complete`}
          >
            <circle cx="38" cy="38" r={ringRadius} fill="none" stroke="rgba(255,255,255,0.08)" strokeWidth="6" />
            <circle
              cx="38"
              cy="38"
              r={ringRadius}
              fill="none"
              stroke="#4F7CFF"
              strokeWidth="6"
              strokeLinecap="round"
              strokeDasharray={ringCircumference}
              strokeDashoffset={ringOffset}
            />
          </svg>
        </div>

        <div className="rounded-2xl border border-white/8 bg-[#0E1016] p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <p className="text-xs text-[#98A2B3]">Learning streak</p>
            <Flame className="w-4 h-4 text-amber-400" />
          </div>
          <p className="mt-2 font-display text-2xl font-semibold text-white tabular-nums">
            {streak} {streak === 1 ? 'day' : 'days'}
          </p>
          <p className="mt-1 text-xs text-[#667085]">
            {streak > 0 ? 'Keep the momentum going' : 'Start today with a short chat'}
          </p>
        </div>

        <div className="rounded-2xl border border-white/8 bg-[#0E1016] p-5 flex flex-col justify-between">
          <div className="flex items-center justify-between">
            <p className="text-xs text-[#98A2B3]">Total speaking</p>
            <Clock className="w-4 h-4 text-[#4F7CFF]" />
          </div>
          <p className="mt-2 font-display text-2xl font-semibold text-white tabular-nums">
            {formatMinutesLabel(totalMinutes)}
          </p>
          <p className="mt-1 text-xs text-[#667085] tabular-nums">
            {state.conversations.length} {state.conversations.length === 1 ? 'session' : 'sessions'} · {completedExercises} done
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenVocab}
          className="rounded-2xl border border-white/8 bg-[#0E1016] hover:bg-[#141720] p-5 flex flex-col justify-between text-left transition-colors"
        >
          <div className="flex items-center justify-between">
            <p className="text-xs text-[#98A2B3]">Vocabulary</p>
            <BookOpen className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="mt-2 font-display text-2xl font-semibold text-white tabular-nums">
            {state.vocab.length} {state.vocab.length === 1 ? 'word' : 'words'}
          </p>
          <p className="mt-1 text-xs tabular-nums text-[#667085]">
            {dueVocabCount > 0 ? (
              <span className="text-[#8AB0FF] font-medium">{dueVocabCount} due for review</span>
            ) : (
              `${learnedCount} mastered`
            )}
          </p>
        </button>
      </section>

      {/* Main 2-column content grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Weekly Learning Progress */}
        <section className="lg:col-span-7 rounded-2xl border border-white/8 bg-[#0E1016] p-6 flex flex-col justify-between">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="font-display text-lg font-semibold text-white">Weekly speaking activity</h2>
              <p className="mt-0.5 text-xs text-[#98A2B3]">Minutes practiced per day against your {goalMinutes}m goal</p>
            </div>
            <span className="text-xs font-mono text-[#98A2B3] tabular-nums whitespace-nowrap shrink-0">
              {Math.round(weeklySeries.reduce((s, d) => s + d.minutes, 0))}m / 7d
            </span>
          </div>

          <div className="mt-6 h-44 flex items-end justify-between gap-2 sm:gap-4" role="img" aria-label="Weekly speaking minutes chart">
            {weeklySeries.map((day) => {
              const pct = maxBar > 0 ? Math.max(day.minutes > 0 ? 10 : 3, (day.minutes / maxBar) * 100) : 3;
              const metGoal = day.minutes >= goalMinutes;
              return (
                <div key={day.date} className="flex-1 flex flex-col items-center gap-2 h-full justify-end">
                  <span className="text-[11px] font-mono text-[#98A2B3] tabular-nums">
                    {day.minutes > 0 ? `${Math.round(day.minutes)}m` : ''}
                  </span>
                  <div className="w-full max-w-[40px] h-full flex items-end rounded-lg bg-white/[0.04] overflow-hidden">
                    <div
                      className={`w-full rounded-t-lg transition-all duration-300 ${
                        metGoal ? 'bg-emerald-500' : day.minutes > 0 ? 'bg-[#4F7CFF]' : 'bg-white/10'
                      }`}
                      style={{ height: `${pct}%` }}
                    />
                  </div>
                  <span className="text-xs text-[#98A2B3]">{day.label}</span>
                </div>
              );
            })}
          </div>
        </section>

        {/* Recommended Practice & Daily Challenge */}
        <section className="lg:col-span-5 rounded-2xl border border-white/8 bg-[#0E1016] p-6 flex flex-col justify-between gap-5">
          <div>
            <p className="text-xs font-medium text-[#4F7CFF]">Recommended for your level</p>
            <h2 className="mt-1 font-display text-lg font-semibold text-white">{recommendedTopic.title}</h2>
            <p className="mt-1.5 text-sm text-[#98A2B3] leading-relaxed">{recommendedTopic.description}</p>
            <p className="mt-2 text-xs text-[#667085] capitalize">
              {recommendedTopic.category}
              <span className="mx-1.5" aria-hidden="true">·</span>
              {recommendedTopic.difficulty}
              <span className="mx-1.5" aria-hidden="true">·</span>
              {recommendedTopic.durationMinutes} min
            </p>
          </div>

          <div className="pt-4 border-t border-white/8 space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs text-[#98A2B3]">Today’s 3-minute speaking challenge</p>
                <p className="mt-1 text-sm font-medium text-white">{challenge.title}</p>
                <p className="mt-1 text-xs text-[#98A2B3] leading-relaxed">{challenge.prompt}</p>
              </div>
              {challengeCompleted && (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-400 whitespace-nowrap shrink-0">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Done
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => onStartChallenge(challenge)}
              className={`min-h-[38px] px-3.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                challengeCompleted
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/15'
                  : 'border-[#4F7CFF]/40 bg-[#4F7CFF]/12 text-[#8AB0FF] hover:bg-[#4F7CFF]/20 hover:text-white'
              }`}
            >
              {challengeCompleted ? 'Completed — practice again' : 'Try challenge'}
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onStartTopic(recommendedTopic)}
              className="flex-1 min-h-[44px] px-4 py-2 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors"
            >
              <Mic className="w-4 h-4" />
              Start practice
            </button>
            <button
              type="button"
              onClick={onOpenPractice}
              className="min-h-[44px] px-4 py-2 rounded-xl border border-white/12 bg-[#141720] hover:bg-[#1B1F2B] text-white text-sm font-medium transition-colors whitespace-nowrap"
            >
              Browse all
            </button>
          </div>
        </section>
      </div>

      {/* Continue conversation + Recent activity */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <section className="lg:col-span-6 rounded-2xl border border-white/8 bg-[#0E1016] p-6">
          <h2 className="font-display text-lg font-semibold text-white">Continue previous conversation</h2>
          {recentConv ? (
            <div className="mt-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-4 rounded-xl bg-[#141720] border border-white/8">
              <div className="min-w-0">
                <p className="text-sm font-medium text-white truncate">{recentConv.title}</p>
                <p className="mt-1 text-xs text-[#98A2B3] capitalize">
                  {recentConv.mode}
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  {recentConv.messages.length} messages
                  <span className="mx-1.5" aria-hidden="true">·</span>
                  {new Date(recentConv.updatedAt).toLocaleDateString()}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenChat(recentConv.id)}
                className="min-h-[40px] px-4 py-2 rounded-lg bg-white/10 hover:bg-white/15 text-white text-xs font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Play className="w-3.5 h-3.5" />
                Resume
              </button>
            </div>
          ) : (
            <div className="mt-4 p-5 rounded-xl bg-[#141720] border border-dashed border-white/12 text-center">
              <p className="text-sm text-[#98A2B3]">No conversations yet. Say hello to Max to begin your history.</p>
              <button
                type="button"
                onClick={() => onOpenChat()}
                className="mt-3 min-h-[40px] px-4 py-2 rounded-lg bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
              >
                Start first chat
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </section>

        <section className="lg:col-span-6 rounded-2xl border border-white/8 bg-[#0E1016] p-6">
          <h2 className="font-display text-lg font-semibold text-white">Recent learning activity</h2>
          {recentDailyResults.length > 0 || state.reports.length > 0 || state.conversations.length > 0 ? (
            <ul className="mt-4 divide-y divide-white/6">
              {recentDailyResults.map((s) => (
                <li key={s.content.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm text-white truncate">{s.content.title}</p>
                    <p className="text-xs text-emerald-300/90 tabular-nums">
                      Daily session · {LEVEL_META[s.content.level].cefr} · {s.progress.scorePercent ?? 0}% quiz
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenDaily}
                    className="text-xs font-medium text-[#4F7CFF] hover:text-[#648EFF] whitespace-nowrap shrink-0"
                  >
                    Review
                  </button>
                </li>
              ))}
              {state.conversations.slice(0, Math.max(2, 4 - recentDailyResults.length)).map((conv) => (
                <li key={conv.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm text-white truncate">{conv.title}</p>
                    <p className="text-xs text-[#667085] capitalize">
                      {conv.mode}
                      <span className="mx-1.5" aria-hidden="true">·</span>
                      {Math.max(1, Math.round(conv.durationSeconds / 60))} min
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenChat(conv.id)}
                    className="text-xs font-medium text-[#4F7CFF] hover:text-[#648EFF] whitespace-nowrap shrink-0"
                  >
                    Open
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="mt-4 p-5 rounded-xl bg-[#141720] border border-dashed border-white/12 text-center">
              <p className="text-sm text-[#98A2B3]">
                Complete a daily session, practice topic, or voice call to see real session history and speaking feedback here.
              </p>
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
