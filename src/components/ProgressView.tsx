import { useState } from 'react';
import { BarChart3, CheckCircle2, Flame, MessageSquare, Clock, BookOpen, ArrowUpRight } from 'lucide-react';
import type { AnalysisReport, AppState } from '../types';
import {
  calculateStreak,
  computeAverageScores,
  formatMinutesLabel,
  getLastNDaysSeries,
} from '../utils/analytics';

interface ProgressViewProps {
  state: AppState;
  onOpenReport: (report: AnalysisReport) => void;
  onStartPractice: () => void;
}

export function ProgressView({ state, onOpenReport, onStartPractice }: ProgressViewProps) {
  const [range, setRange] = useState<'week' | 'month'>('week');
  const days = range === 'week' ? 7 : 30;
  const series = getLastNDaysSeries(state.dailyActivity, days);
  const maxBar = Math.max(state.profile.dailyGoalMinutes, ...series.map((d) => d.minutes), 10);

  const totalMinutes = state.dailyActivity.reduce((sum, d) => sum + d.minutes, 0);
  const totalWords = state.dailyActivity.reduce((sum, d) => sum + d.wordsSpoken, 0);
  const streak = calculateStreak(state.dailyActivity);
  const avg = computeAverageScores(state.reports);
  const learnedWords = state.vocab.filter((v) => v.learned).length;
  const completedExercises =
    state.completedLessonIds.length + state.completedChallengeIds.length + state.reports.length;

  return (
    <div className="space-y-6 pb-8">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight">Progress &amp; Analytics</h1>
          <p className="mt-1 text-sm text-[#98A2B3]">
            Honest tracking based purely on your real conversations, sessions, and saved vocabulary.
          </p>
        </div>

        <div className="inline-flex items-center p-1 rounded-xl bg-[#0E1016] border border-white/10 self-start sm:self-auto">
          <button
            type="button"
            onClick={() => setRange('week')}
            className={`min-h-[36px] px-4 rounded-lg text-xs font-medium transition-colors ${
              range === 'week' ? 'bg-[#4F7CFF] text-white' : 'text-[#98A2B3] hover:text-white'
            }`}
          >
            7 Days
          </button>
          <button
            type="button"
            onClick={() => setRange('month')}
            className={`min-h-[36px] px-4 rounded-lg text-xs font-medium transition-colors ${
              range === 'month' ? 'bg-[#4F7CFF] text-white' : 'text-[#98A2B3] hover:text-white'
            }`}
          >
            30 Days
          </button>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-4">
        <div className="rounded-2xl border border-white/8 bg-[#0E1016] p-5">
          <div className="flex items-center justify-between text-xs text-[#98A2B3]">
            <span>Speaking time</span>
            <Clock className="w-4 h-4 text-[#4F7CFF]" />
          </div>
          <p className="mt-2 font-display text-2xl font-semibold text-white tabular-nums">{formatMinutesLabel(totalMinutes)}</p>
        </div>
        <div className="rounded-2xl border border-white/8 bg-[#0E1016] p-5">
          <div className="flex items-center justify-between text-xs text-[#98A2B3]">
            <span>Conversations</span>
            <MessageSquare className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="mt-2 font-display text-2xl font-semibold text-white tabular-nums">{state.conversations.length}</p>
        </div>
        <div className="rounded-2xl border border-white/8 bg-[#0E1016] p-5">
          <div className="flex items-center justify-between text-xs text-[#98A2B3]">
            <span>Words spoken</span>
            <BarChart3 className="w-4 h-4 text-[#4F7CFF]" />
          </div>
          <p className="mt-2 font-display text-2xl font-semibold text-white tabular-nums">{totalWords.toLocaleString()}</p>
        </div>
        <div className="rounded-2xl border border-white/8 bg-[#0E1016] p-5">
          <div className="flex items-center justify-between text-xs text-[#98A2B3]">
            <span>Completed exercises</span>
            <CheckCircle2 className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="mt-2 font-display text-2xl font-semibold text-white tabular-nums">{completedExercises}</p>
          <p className="mt-1 text-[11px] text-[#667085] tabular-nums">
            {state.completedLessonIds.length} {state.completedLessonIds.length === 1 ? 'lesson' : 'lessons'} · {state.completedChallengeIds.length} {state.completedChallengeIds.length === 1 ? 'challenge' : 'challenges'} · {state.reports.length} analyzed
          </p>
        </div>
        <div className="rounded-2xl border border-white/8 bg-[#0E1016] p-5 col-span-2 md:col-span-1">
          <div className="flex items-center justify-between text-xs text-[#98A2B3]">
            <span>Current streak</span>
            <Flame className="w-4 h-4 text-amber-400" />
          </div>
          <p className="mt-2 font-display text-2xl font-semibold text-white tabular-nums">
            {streak} {streak === 1 ? 'day' : 'days'}
          </p>
        </div>
      </div>

      {/* Milestone Badges */}
      <section className="rounded-2xl border border-white/8 bg-[#0E1016] p-6 space-y-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-white">Milestones &amp; Achievement Badges</h2>
          <p className="text-xs text-[#98A2B3] mt-0.5">
            Unlock milestones as you grow your active vocabulary, streak, and speaking fluency.
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          {[
            {
              title: 'First 50 Words',
              desc: 'Spoke at least 50 words in total',
              unlocked: totalWords >= 50,
              progress: `${Math.min(totalWords, 50)}/50`,
            },
            {
              title: 'Streak Master',
              desc: 'Maintained a 7-day practice streak',
              unlocked: streak >= 7,
              progress: `${Math.min(streak, 7)}/7 days`,
            },
            {
              title: 'Vocabulary Collector',
              desc: 'Mastered 20 words in your notebook',
              unlocked: learnedWords >= 20,
              progress: `${Math.min(learnedWords, 20)}/20`,
            },
            {
              title: 'Fluency Pioneer',
              desc: 'Completed at least 3 speaking sessions',
              unlocked: state.conversations.length >= 3,
              progress: `${Math.min(state.conversations.length, 3)}/3`,
            },
          ].map((b) => (
            <div
              key={b.title}
              className={`rounded-xl border p-4 space-y-2 transition-colors ${
                b.unlocked
                  ? 'border-emerald-500/40 bg-emerald-500/[0.08]'
                  : 'border-white/8 bg-[#141720] opacity-75'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold text-white">{b.title}</span>
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded-md ${
                    b.unlocked ? 'bg-emerald-500/20 text-emerald-300' : 'bg-white/10 text-[#98A2B3]'
                  }`}
                >
                  {b.unlocked ? 'Unlocked' : b.progress}
                </span>
              </div>
              <p className="text-xs text-[#98A2B3] leading-snug">{b.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Activity Chart */}
      <section className="rounded-2xl border border-white/8 bg-[#0E1016] p-6">
        <div className="flex items-baseline justify-between gap-2 mb-6">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">
              {range === 'week' ? 'Weekly' : 'Monthly'} speaking minutes
            </h2>
            <p className="text-xs text-[#98A2B3] mt-0.5 tabular-nums">
              {Math.round(series.reduce((s, d) => s + d.minutes, 0))} minutes logged in this period
            </p>
          </div>
          <span className="text-xs text-[#667085] tabular-nums">Goal: {state.profile.dailyGoalMinutes}m/day</span>
        </div>

        <div className="h-48 flex items-end gap-1 sm:gap-2 overflow-x-auto" role="img" aria-label="Speaking minutes over time">
          {series.map((d, idx) => {
            const pct = Math.max(d.minutes > 0 ? 8 : 3, (d.minutes / maxBar) * 100);
            const showLabel = range === 'week' || idx % 5 === 0 || idx === series.length - 1;
            return (
              <div key={d.date} className="flex-1 min-w-[8px] h-full flex flex-col items-center justify-end gap-2">
                <div className="w-full h-full flex items-end bg-white/[0.04] rounded-md overflow-hidden" title={`${d.date}: ${d.minutes}m`}>
                  <div
                    className={`w-full rounded-t-md transition-all duration-300 ${
                      d.minutes >= state.profile.dailyGoalMinutes
                        ? 'bg-emerald-500'
                        : d.minutes > 0
                          ? 'bg-[#4F7CFF]'
                          : 'bg-white/10'
                    }`}
                    style={{ height: `${pct}%` }}
                  />
                </div>
                <span className="text-[10px] text-[#98A2B3] h-4 whitespace-nowrap">{showLabel ? d.label : ''}</span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Skill Averages */}
      <section className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: 'Fluency average', value: avg.fluency, note: 'Based on pace, fillers & flow' },
          { label: 'Grammar average', value: avg.grammar, note: 'Based on analyzed sessions' },
          { label: 'Vocabulary average', value: avg.vocabulary, note: `${learnedWords}/${state.vocab.length} words mastered` },
          {
            label: 'Pronunciation score',
            value: avg.pronunciation,
            note: avg.pronunciation === null ? 'Requires dedicated acoustic scoring' : 'From audio sessions',
          },
        ].map((item) => (
          <div key={item.label} className="rounded-2xl border border-white/8 bg-[#0E1016] p-5">
            <p className="text-xs text-[#98A2B3]">{item.label}</p>
            <p className="mt-2 font-mono text-2xl font-semibold text-white tabular-nums">
              {item.value === null ? '—' : `${item.value}/100`}
            </p>
            <div className="mt-3 h-1.5 rounded-full bg-white/8 overflow-hidden">
              <div
                className="h-full rounded-full bg-[#4F7CFF]"
                style={{ width: `${item.value === null ? 0 : item.value}%` }}
              />
            </div>
            <p className="mt-2 text-[11px] text-[#667085]">{item.note}</p>
          </div>
        ))}
      </section>

      {/* Session Reports History */}
      <section className="rounded-2xl border border-white/8 bg-[#0E1016] p-6">
        <div className="flex items-center justify-between gap-2 mb-4">
          <h2 className="font-display text-lg font-semibold text-white">Speaking analysis reports</h2>
          <span className="text-xs text-[#98A2B3] tabular-nums">{state.reports.length} reports</span>
        </div>

        {state.reports.length === 0 ? (
          <div className="rounded-xl border border-dashed border-white/12 bg-[#141720] p-8 text-center space-y-3">
            <BookOpen className="w-7 h-7 text-[#667085] mx-auto" />
            <p className="text-sm text-white font-medium">No speaking reports yet</p>
            <p className="text-xs text-[#98A2B3] max-w-md mx-auto">
              Finish a voice call or tap “Feedback” inside any chat with Max to generate a real analysis of your grammar, fluency, and vocabulary.
            </p>
            <button
              type="button"
              onClick={onStartPractice}
              className="mt-2 min-h-[40px] px-4 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-xs font-medium"
            >
              Start a session
            </button>
          </div>
        ) : (
          <ul className="divide-y divide-white/8">
            {state.reports.map((report) => (
              <li key={report.id} className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-white truncate">{report.title}</p>
                  <p className="text-xs text-[#98A2B3] mt-0.5 tabular-nums">
                    {new Date(report.createdAt).toLocaleDateString()}
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    Overall {report.overallScore}/100
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    {report.wordsSpoken} words
                    <span className="mx-1.5" aria-hidden="true">·</span>
                    {report.paceWpm} WPM
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onOpenReport(report)}
                  className="min-h-[36px] px-3.5 rounded-lg bg-white/8 hover:bg-white/14 text-white text-xs font-medium inline-flex items-center gap-1 self-start sm:self-auto whitespace-nowrap"
                >
                  View report
                  <ArrowUpRight className="w-3.5 h-3.5" />
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
