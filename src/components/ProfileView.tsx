import { useRef, useState } from 'react';
import { Check, CheckCircle2, Download, Loader2, LogOut, Sparkles, Trash2, Upload, Volume2 } from 'lucide-react';
import type {
  AccentPreference,
  AppState,
  MaxVoiceId,
  ProficiencyLevel,
  UserProfile,
  VoiceQualityMode,
} from '../types';
import type { VoiceStatusResponse } from '../services/api';
import { LEARNING_GOALS, MAX_VOICES } from '../data/catalog';
import { LEVEL_META, getLevelMasteryPercent } from '../utils/learning';
import { getDaysSinceLastBackup } from '../utils/srs';
import { MaxAvatar } from './MaxAvatar';
import { PWAInstallButton } from './PWAInstallButton';
import { DeveloperLatencyPanel } from './DeveloperLatencyPanel';
import { maxVoiceEngine } from '../services/voiceEngine';

interface ProfileViewProps {
  state: AppState;
  voiceStatus: VoiceStatusResponse | null;
  onUpdateProfile: (profile: UserProfile) => void;
  onOpenPlacementTest: () => void;
  onOpenConversation: (id: string) => void;
  onDeleteConversation: (id: string) => void;
  onExportData: () => void;
  onImportData: (jsonText: string) => { ok: boolean; error?: string };
  onSignOut: () => void;
  onResetAllData: () => void;
}

export function ProfileView({
  state,
  voiceStatus,
  onUpdateProfile,
  onOpenPlacementTest,
  onOpenConversation,
  onDeleteConversation,
  onExportData,
  onImportData,
  onSignOut,
  onResetAllData,
}: ProfileViewProps) {
  const { profile } = state;
  const [testingVoice, setTestingVoice] = useState(false);
  const [voiceFeedback, setVoiceFeedback] = useState<string | null>(null);
  const [importFeedback, setImportFeedback] = useState<{ ok: boolean; text: string } | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const update = (partial: Partial<UserProfile>) => {
    onUpdateProfile({ ...profile, ...partial });
  };

  const updateVoice = (partial: Partial<UserProfile['voice']>) => {
    onUpdateProfile({ ...profile, voice: { ...profile.voice, ...partial } });
  };

  const toggleGoal = (goal: string) => {
    const next = profile.learningGoals.includes(goal)
      ? profile.learningGoals.filter((g) => g !== goal)
      : [...profile.learningGoals, goal];
    update({ learningGoals: next });
  };

  const handleTestVoice = async () => {
    setTestingVoice(true);
    setVoiceFeedback(null);
    const result = await maxVoiceEngine.speak(
      `Hey ${profile.name || 'there'}, this is Max speaking at ${profile.voice.speakingSpeed.toFixed(1)} speed. Let's keep building your English confidence!`,
      {
        voice: profile.voice.voiceId,
        accent: profile.voice.accent,
        speakingSpeed: profile.voice.speakingSpeed,
        qualityMode: profile.voice.qualityMode || 'fast',
      }
    );
    setTestingVoice(false);
    if (result.ok) {
      updateVoice({ voiceTested: true, lastVoiceProvider: result.provider });
      setVoiceFeedback(
        result.provider === 'browser-tts-fallback'
          ? 'Played via built-in browser speech (add GEMINI_API_KEY in Settings > Secrets for neural Gemini TTS).'
          : `Verified streaming audio via ${result.provider}${result.ttfaMs ? ` (first audio in ${result.ttfaMs}ms)` : ''}.`
      );
    } else {
      setVoiceFeedback(result.error || 'Voice playback failed.');
    }
  };

  return (
    <div className="space-y-6 pb-8 max-w-4xl">
      <div>
        <h1 className="font-display text-2xl sm:text-3xl font-semibold text-white tracking-tight">Profile &amp; Settings</h1>
        <p className="mt-1 text-sm text-[#98A2B3]">
          Customize Max’s built-in voice, speaking pace, learning goals, and local data privacy.
        </p>
      </div>

      {/* User profile */}
      <section className="rounded-2xl border border-white/8 bg-[#0E1016] p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <MaxAvatar size="md" speaking={testingVoice} />
            <div>
              <h2 className="font-display text-lg font-semibold text-white">{profile.name || 'Learner'}</h2>
              <p className="text-xs text-[#98A2B3] capitalize">
                {profile.level} level · Goal {profile.dailyGoalMinutes} min/day
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onSignOut}
            className="min-h-[38px] px-3.5 rounded-xl border border-white/12 bg-[#141720] hover:bg-[#1B1F2B] text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="prof-name" className="block text-xs text-[#98A2B3] mb-1.5">
              Display name
            </label>
            <input
              id="prof-name"
              type="text"
              value={profile.name}
              onChange={(e) => update({ name: e.target.value })}
              className="w-full h-11 px-3.5 rounded-xl bg-[#141720] border border-white/12 text-sm text-white focus:outline-none focus:border-[#4F7CFF]"
            />
          </div>
          <div>
            <label htmlFor="prof-email" className="block text-xs text-[#98A2B3] mb-1.5">
              Email (optional, stored locally)
            </label>
            <input
              id="prof-email"
              type="email"
              value={profile.email || ''}
              onChange={(e) => update({ email: e.target.value })}
              placeholder="you@example.com"
              className="w-full h-11 px-3.5 rounded-xl bg-[#141720] border border-white/12 text-sm text-white placeholder:text-[#667085] focus:outline-none focus:border-[#4F7CFF]"
            />
          </div>
          <div>
            <label htmlFor="prof-level" className="block text-xs text-[#98A2B3] mb-1.5">
              English proficiency level
            </label>
            <select
              id="prof-level"
              value={profile.level}
              onChange={(e) => update({ level: e.target.value as ProficiencyLevel })}
              className="w-full h-11 px-3 rounded-xl bg-[#141720] border border-white/12 text-sm text-white focus:outline-none focus:border-[#4F7CFF]"
            >
              <option value="beginner">Beginner</option>
              <option value="intermediate">Intermediate</option>
              <option value="advanced">Advanced</option>
            </select>
          </div>
          <div>
            <label htmlFor="prof-goal" className="block text-xs text-[#98A2B3] mb-1.5">
              Daily speaking goal (minutes)
            </label>
            <select
              id="prof-goal"
              value={profile.dailyGoalMinutes}
              onChange={(e) => update({ dailyGoalMinutes: Number(e.target.value) })}
              className="w-full h-11 px-3 rounded-xl bg-[#141720] border border-white/12 text-sm text-white tabular-nums focus:outline-none focus:border-[#4F7CFF]"
            >
              <option value={5}>5 minutes / day</option>
              <option value={10}>10 minutes / day</option>
              <option value={15}>15 minutes / day</option>
              <option value={20}>20 minutes / day</option>
              <option value={30}>30 minutes / day</option>
              <option value={45}>45 minutes / day</option>
            </select>
          </div>
        </div>

        <div>
          <span className="block text-xs text-[#98A2B3] mb-2">Learning goals</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {LEARNING_GOALS.map((g) => {
              const active = profile.learningGoals.includes(g);
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => toggleGoal(g)}
                  className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-left text-xs font-medium flex items-center justify-between transition-colors ${
                    active
                      ? 'border-[#4F7CFF] bg-[#4F7CFF]/15 text-white'
                      : 'border-white/10 bg-[#141720] text-[#98A2B3] hover:text-white'
                  }`}
                >
                  <span>{g}</span>
                  {active && <Check className="w-4 h-4 text-[#4F7CFF]" />}
                </button>
              );
            })}
          </div>
        </div>
      </section>

      {/* English Levels & Placement */}
      <section className="rounded-2xl border border-white/8 bg-[#0E1016] p-6 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">English Levels &amp; Placement</h2>
            <p className="text-xs text-[#98A2B3] mt-0.5">
              Track progress separately across Beginner, Intermediate, and Advanced CEFR tiers.
            </p>
          </div>
          <button
            type="button"
            onClick={onOpenPlacementTest}
            className="min-h-[38px] px-3.5 rounded-xl border border-[#4F7CFF]/40 bg-[#4F7CFF]/12 hover:bg-[#4F7CFF]/20 text-[#8AB0FF] hover:text-white text-xs font-medium inline-flex items-center gap-1.5"
          >
            <Sparkles className="w-3.5 h-3.5" />
            {state.placementResult ? 'Retake placement test' : 'Take placement test'}
          </button>
        </div>

        {state.placementResult && (
          <div className="rounded-xl border border-white/8 bg-[#141720] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <p className="text-xs text-[#98A2B3]">Latest placement check</p>
              <p className="mt-0.5 text-sm font-semibold text-white">
                {LEVEL_META[state.placementResult.level].shortLabel} · {state.placementResult.score}/
                {state.placementResult.totalQuestions} ({state.placementResult.percent}%)
              </p>
            </div>
            <div className="flex items-center gap-4 text-xs text-[#C7CEDB] tabular-nums">
              <span>Vocab {state.placementResult.sectionScores.vocabulary}%</span>
              <span>Grammar {state.placementResult.sectionScores.grammar}%</span>
              <span>Reading {state.placementResult.sectionScores.comprehension}%</span>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(['beginner', 'intermediate', 'advanced'] as ProficiencyLevel[]).map((lvl) => {
            const meta = LEVEL_META[lvl];
            const entry = state.levelProgress[lvl];
            const mastery = getLevelMasteryPercent(entry);
            const active = profile.level === lvl;
            return (
              <div
                key={lvl}
                className={`rounded-xl border p-4 space-y-2 ${
                  active ? 'border-[#4F7CFF]/50 bg-[#4F7CFF]/10' : 'border-white/8 bg-[#141720]'
                }`}
              >
                <div className="flex items-center justify-between">
                  <span className="text-sm font-semibold text-white">{meta.label}</span>
                  <span className="text-[11px] font-mono text-[#8AB0FF]">{meta.cefr}</span>
                </div>
                <p className="text-xs text-[#98A2B3] tabular-nums">
                  {entry.sessionsCompleted} sessions · {entry.minutesPracticed}m · {entry.wordsLearned} words
                </p>
                <div className="h-1.5 rounded-full bg-white/8 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${active ? 'bg-[#4F7CFF]' : 'bg-white/30'}`}
                    style={{ width: `${Math.max(mastery, 2)}%` }}
                  />
                </div>
                <p className="text-[11px] text-[#667085] tabular-nums">{mastery}% mastery</p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Max Voice Settings */}
      <section className="rounded-2xl border border-white/8 bg-[#0E1016] p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">Max’s Built-in Voice</h2>
            <p className="text-xs text-[#98A2B3] mt-0.5">
              Max’s speech is generated dynamically with integrated text-to-speech—no audio uploads required.
            </p>
          </div>
          <div className="rounded-xl border border-white/10 bg-[#141720] px-3 py-2 text-[11px] shrink-0">
            {voiceStatus ? (
              voiceStatus.configured ? (
                <span className="inline-flex items-center gap-1.5 text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Neural TTS ready · {voiceStatus.engine}
                </span>
              ) : (
                <span className="text-amber-300">Needs GEMINI_API_KEY (browser fallback active)</span>
              )
            ) : (
              <span className="text-[#98A2B3]">Checking voice engine...</span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {MAX_VOICES.map((v) => {
            const active = profile.voice.voiceId === v.id;
            return (
              <button
                key={v.id}
                type="button"
                onClick={() => updateVoice({ voiceId: v.id as MaxVoiceId })}
                className={`p-4 rounded-xl border text-left transition-colors ${
                  active
                    ? 'border-[#4F7CFF] bg-[#4F7CFF]/15 text-white'
                    : 'border-white/10 bg-[#141720] text-[#C7CEDB] hover:border-white/20'
                }`}
              >
                <p className="text-sm font-semibold text-white">{v.label}</p>
                <p className="text-[11px] text-[#4F7CFF] mt-0.5">{v.tone}</p>
                <p className="text-xs text-[#98A2B3] mt-1.5 leading-relaxed">{v.description}</p>
              </button>
            );
          })}
        </div>

        {/* Voice Quality Mode */}
        <div className="space-y-2">
          <span className="block text-xs text-[#98A2B3]">Streaming voice mode</span>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {(
              [
                {
                  id: 'fast' as VoiceQualityMode,
                  title: 'Fast streaming voice',
                  desc: 'Lowest latency (~0.7s first audio) for smooth back-and-forth speaking.',
                },
                {
                  id: 'studio' as VoiceQualityMode,
                  title: 'Expressive studio voice',
                  desc: 'Richer intonation and natural warmth (~1.0s first audio).',
                },
              ] as const
            ).map((mode) => {
              const active = (profile.voice.qualityMode || 'fast') === mode.id;
              return (
                <button
                  key={mode.id}
                  type="button"
                  onClick={() => updateVoice({ qualityMode: mode.id })}
                  className={`p-3.5 rounded-xl border text-left transition-colors ${
                    active
                      ? 'border-[#4F7CFF] bg-[#4F7CFF]/15 text-white'
                      : 'border-white/10 bg-[#141720] text-[#C7CEDB] hover:border-white/20'
                  }`}
                >
                  <p className="text-xs font-semibold text-white">{mode.title}</p>
                  <p className="text-[11px] text-[#98A2B3] mt-1 leading-snug">{mode.desc}</p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div>
            <label htmlFor="prof-accent" className="block text-xs text-[#98A2B3] mb-1.5">
              Preferred accent
            </label>
            <select
              id="prof-accent"
              value={profile.voice.accent}
              onChange={(e) => updateVoice({ accent: e.target.value as AccentPreference })}
              className="w-full h-11 px-3 rounded-xl bg-[#141720] border border-white/12 text-sm text-white focus:outline-none focus:border-[#4F7CFF]"
            >
              <option value="neutral">Neutral international English</option>
              <option value="american">American English</option>
              <option value="british">British English</option>
              <option value="australian">Australian English</option>
              <option value="indian">Indian English</option>
            </select>
          </div>
          <div>
            <label htmlFor="prof-translation" className="block text-xs text-[#98A2B3] mb-1.5">
              Translation language
            </label>
            <select
              id="prof-translation"
              value={profile.translationLanguage}
              onChange={(e) => update({ translationLanguage: e.target.value })}
              className="w-full h-11 px-3 rounded-xl bg-[#141720] border border-white/12 text-sm text-white focus:outline-none focus:border-[#4F7CFF]"
            >
              <option value="Spanish">Spanish</option>
              <option value="Hindi">Hindi</option>
              <option value="Marathi">Marathi</option>
              <option value="French">French</option>
              <option value="German">German</option>
              <option value="Portuguese">Portuguese</option>
              <option value="Arabic">Arabic</option>
              <option value="Japanese">Japanese</option>
              <option value="Korean">Korean</option>
              <option value="Chinese">Chinese (Simplified)</option>
            </select>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between text-xs">
            <label htmlFor="prof-speed" className="text-[#98A2B3]">
              Speaking speed
            </label>
            <span className="font-mono text-white tabular-nums">{profile.voice.speakingSpeed.toFixed(2)}x</span>
          </div>
          <input
            id="prof-speed"
            type="range"
            min={0.75}
            max={1.25}
            step={0.05}
            value={profile.voice.speakingSpeed}
            onChange={(e) => updateVoice({ speakingSpeed: Number(e.target.value) })}
            className="w-full accent-[#4F7CFF]"
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <label className="inline-flex items-center gap-2.5 text-sm text-[#D6DBE5] cursor-pointer">
            <input
              type="checkbox"
              checked={profile.voice.autoSpeak}
              onChange={(e) => updateVoice({ autoSpeak: e.target.checked })}
              className="w-4 h-4 accent-[#4F7CFF] rounded"
            />
            Speak Max’s replies automatically
          </label>

          <button
            type="button"
            onClick={handleTestVoice}
            disabled={testingVoice}
            className="min-h-[42px] px-4 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] disabled:opacity-55 text-white text-xs font-medium inline-flex items-center gap-2 transition-colors"
          >
            {testingVoice ? <Loader2 className="w-4 h-4 animate-spin" /> : <Volume2 className="w-4 h-4" />}
            Test Max’s voice
          </button>
        </div>
        {voiceFeedback && <p className="text-xs text-[#98A2B3]">{voiceFeedback}</p>}
      </section>

      {/* Theme Customizer */}
      <section className="rounded-2xl border border-white/8 bg-[#0E1016] p-6 space-y-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-white">Theme &amp; Appearance</h2>
          <p className="text-xs text-[#98A2B3] mt-0.5">
            Choose between dark immersive mode or clean light mode for MaxSpeak.
          </p>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {(
            [
              { id: 'dark', title: 'Immersive Dark Mode', desc: 'Deep obsidian surfaces tuned for comfortable evening study.' },
              { id: 'light', title: 'Clean Light Mode', desc: 'Crisp bright surfaces ideal for daytime focus.' },
            ] as const
          ).map((t) => {
            const active = (profile.theme || 'dark') === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => update({ theme: t.id })}
                className={`p-3.5 rounded-xl border text-left transition-colors ${
                  active
                    ? 'border-[#4F7CFF] bg-[#4F7CFF]/15 text-white'
                    : 'border-white/10 bg-[#141720] text-[#C7CEDB] hover:border-white/20'
                }`}
              >
                <p className="text-xs font-semibold text-white">{t.title}</p>
                <p className="text-[11px] text-[#98A2B3] mt-1 leading-snug">{t.desc}</p>
              </button>
            );
          })}
        </div>
      </section>

      {/* Notification Preferences */}
      <section className="rounded-2xl border border-white/8 bg-[#0E1016] p-6 space-y-4">
        <h2 className="font-display text-lg font-semibold text-white">Reminder preferences</h2>
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2.5 text-sm text-[#D6DBE5] cursor-pointer">
            <input
              type="checkbox"
              checked={profile.notifications.dailyReminder}
              onChange={(e) =>
                update({ notifications: { ...profile.notifications, dailyReminder: e.target.checked } })
              }
              className="w-4 h-4 accent-[#4F7CFF]"
            />
            Daily practice reminder
          </label>
          <input
            type="time"
            aria-label="Reminder time"
            value={profile.notifications.reminderTime}
            onChange={(e) =>
              update({ notifications: { ...profile.notifications, reminderTime: e.target.value } })
            }
            className="h-10 px-3 rounded-xl bg-[#141720] border border-white/12 text-xs text-white font-mono"
          />
        </div>
        <label className="inline-flex items-center gap-2.5 text-sm text-[#D6DBE5] cursor-pointer">
          <input
            type="checkbox"
            checked={profile.notifications.streakAlert}
            onChange={(e) =>
              update({ notifications: { ...profile.notifications, streakAlert: e.target.checked } })
            }
            className="w-4 h-4 accent-[#4F7CFF]"
          />
          Streak reminder alert
        </label>
      </section>

      {/* App Installation & Offline Access */}
      <section className="rounded-2xl border border-white/8 bg-[#0E1016] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="font-display text-lg font-semibold text-white">App &amp; Offline Access</h2>
          <p className="text-xs text-[#98A2B3] mt-0.5">
            Install MaxSpeak on your phone or desktop for full-screen practice and offline access to your saved vocabulary and session history.
          </p>
        </div>
        <div className="shrink-0 flex items-center gap-3">
          <PWAInstallButton />
        </div>
      </section>

      {/* Developer Settings */}
      <DeveloperLatencyPanel
        profile={profile}
        onToggleHud={(enabled) => update({ developerLatencyHud: enabled })}
      />

      {/* Conversation History & Data Controls */}
      <section className="rounded-2xl border border-white/8 bg-[#0E1016] p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-lg font-semibold text-white">Conversation history &amp; privacy</h2>
            <p className="text-[11px] text-[#667085] mt-0.5 tabular-nums">
              {(() => {
                const days = getDaysSinceLastBackup(state.lastBackupAt);
                if (days === null) return 'No local backup exported yet';
                if (days === 0) return 'Last backup: today';
                return `Last backup: ${days} ${days === 1 ? 'day' : 'days'} ago`;
              })()}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json,.json"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                if (!file) return;
                void file.text().then((text) => {
                  const res = onImportData(text);
                  setImportFeedback(
                    res.ok
                      ? { ok: true, text: 'Backup imported successfully.' }
                      : { ok: false, text: res.error || 'Import failed.' }
                  );
                });
              }}
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="min-h-[38px] px-3.5 rounded-xl border border-white/12 bg-[#141720] hover:bg-[#1B1F2B] text-white text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Upload className="w-3.5 h-3.5" />
              Import JSON
            </button>
            <button
              type="button"
              onClick={onExportData}
              className="min-h-[38px] px-3.5 rounded-xl border border-white/12 bg-[#141720] hover:bg-[#1B1F2B] text-white text-xs font-medium inline-flex items-center gap-1.5"
            >
              <Download className="w-3.5 h-3.5" />
              Export JSON
            </button>
            {!confirmClear ? (
              <button
                type="button"
                onClick={() => setConfirmClear(true)}
                className="min-h-[38px] px-3.5 rounded-xl border border-rose-500/30 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 text-xs font-medium inline-flex items-center gap-1.5"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Reset local data
              </button>
            ) : (
              <div className="inline-flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onResetAllData();
                    setConfirmClear(false);
                  }}
                  className="min-h-[38px] px-3 rounded-xl bg-rose-600 text-white text-xs font-medium"
                >
                  Confirm reset
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmClear(false)}
                  className="min-h-[38px] px-3 rounded-xl text-xs text-[#98A2B3] hover:text-white"
                >
                  Cancel
                </button>
              </div>
            )}
          </div>
        </div>

        {importFeedback && (
          <p className={`text-xs ${importFeedback.ok ? 'text-emerald-300' : 'text-rose-300'}`}>
            {importFeedback.text}
          </p>
        )}

        <p className="text-xs text-[#667085]">
          Your profile, conversations, vocabulary, and progress are saved locally on this device (no cloud account required). Signing out returns to the welcome screen without deleting your saved data. AI responses and speech synthesis are processed securely through the server API.
        </p>

        {state.conversations.length > 0 && (
          <ul className="divide-y divide-white/6 pt-2">
            {state.conversations.slice(0, 8).map((c) => (
              <li key={c.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-sm text-white truncate">{c.title}</p>
                  <p className="text-[11px] text-[#667085] capitalize">
                    {c.mode} · {c.messages.length} msgs · {new Date(c.updatedAt).toLocaleDateString()}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => onOpenConversation(c.id)}
                    className="text-xs text-[#4F7CFF] hover:text-[#648EFF]"
                  >
                    Open
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteConversation(c.id)}
                    aria-label={`Delete ${c.title}`}
                    className="text-[#667085] hover:text-rose-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
