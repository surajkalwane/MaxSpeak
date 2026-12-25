import { useState } from 'react';
import { ArrowRight, Check, Loader2, Sparkles, Volume2 } from 'lucide-react';
import type { AccentPreference, MaxVoiceId, PlacementResult, ProficiencyLevel, UserProfile, VoiceQualityMode } from '../types';
import { LEARNING_GOALS, MAX_VOICES } from '../data/catalog';
import { LEVEL_META } from '../utils/learning';
import { MaxAvatar } from './MaxAvatar';
import { PlacementTestModal } from './PlacementTestModal';
import { maxVoiceEngine } from '../services/voiceEngine';

interface OnboardingViewProps {
  initialProfile: UserProfile;
  existingPlacement: PlacementResult | null;
  onComplete: (profile: UserProfile, placement?: PlacementResult | null) => void;
}

export function OnboardingView({ initialProfile, existingPlacement, onComplete }: OnboardingViewProps) {
  const [step, setStep] = useState<1 | 2>(1);
  const [name, setName] = useState(initialProfile.name || '');
  const [level, setLevel] = useState<ProficiencyLevel>(initialProfile.level);
  const [dailyGoalMinutes, setDailyGoalMinutes] = useState<number>(initialProfile.dailyGoalMinutes || 20);
  const [goals, setGoals] = useState<string[]>(
    initialProfile.learningGoals.length > 0 ? initialProfile.learningGoals : [LEARNING_GOALS[0]]
  );
  const [voiceId, setVoiceId] = useState<MaxVoiceId>(initialProfile.voice.voiceId);
  const [accent, setAccent] = useState<AccentPreference>(initialProfile.voice.accent);
  const [qualityMode, setQualityMode] = useState<VoiceQualityMode>(initialProfile.voice.qualityMode || 'fast');
  const [testingVoice, setTestingVoice] = useState(false);
  const [voiceStatus, setVoiceStatus] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [showPlacement, setShowPlacement] = useState(false);
  const [placement, setPlacement] = useState<PlacementResult | null>(existingPlacement);

  const toggleGoal = (goal: string) => {
    setGoals((prev) => (prev.includes(goal) ? prev.filter((g) => g !== goal) : [...prev, goal]));
  };

  const handleTestVoice = async () => {
    setTestingVoice(true);
    setVoiceStatus(null);
    const result = await maxVoiceEngine.speak(
      `Hi${name.trim() ? ` ${name.trim()}` : ''}! I'm Max, your English speaking partner. Let's build your fluency together.`,
      { voice: voiceId, accent, speakingSpeed: 1.0, qualityMode }
    );
    setTestingVoice(false);
    if (result.ok) {
      setVoiceStatus(
        result.provider === 'browser-tts-fallback'
          ? 'Max spoke using built-in browser speech.'
          : `Streaming voice ready (${result.ttfaMs ? `${result.ttfaMs}ms` : result.provider}).`
      );
    } else {
      setVoiceStatus(result.error || 'Could not play audio right now.');
    }
  };

  const handleFinish = () => {
    const trimmed = name.trim();
    if (!trimmed) {
      setFormError('Please enter your first name so Max can greet you personally.');
      setStep(1);
      return;
    }
    onComplete(
      {
        ...initialProfile,
        name: trimmed,
        level,
        dailyGoalMinutes,
        learningGoals: goals.length > 0 ? goals : [LEARNING_GOALS[0]],
        onboarded: true,
        voice: {
          ...initialProfile.voice,
          voiceId,
          accent,
          qualityMode,
          voiceTested: Boolean(voiceStatus),
        },
      },
      placement
    );
  };

  return (
    <div className="min-h-screen bg-[#06070A] text-[#F5F7FA] flex items-center justify-center p-4 sm:p-8">
      <div className="w-full max-w-4xl grid grid-cols-1 lg:grid-cols-12 rounded-3xl overflow-hidden border border-white/10 bg-[#0E1016]">
        {/* Left character column */}
        <div className="lg:col-span-5 p-8 sm:p-10 bg-gradient-to-b from-[#131826] to-[#0E1016] flex flex-col justify-between border-b lg:border-b-0 lg:border-r border-white/8">
          <div>
            <div className="font-display text-lg font-semibold tracking-tight text-white">MaxSpeak</div>
            <div className="mt-8 flex flex-col items-start gap-5">
              <MaxAvatar size="lg" speaking={testingVoice} />
              <div>
                <h1 className="font-display text-3xl font-semibold leading-tight text-white" style={{ textWrap: 'balance' }}>
                  Meet Max, your personal English speaking tutor.
                </h1>
                <p className="mt-3 text-sm leading-relaxed text-[#98A2B3]">
                  Take a quick placement check or pick your CEFR level, practice daily 20-minute sessions, and speak naturally with fast streaming voice.
                </p>
              </div>
            </div>
          </div>

          <div className="mt-8 pt-6 border-t border-white/8 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-[#98A2B3]">
            <span className="whitespace-nowrap">A1–C2 levels</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">Daily 20m plan</span>
            <span aria-hidden="true">·</span>
            <span className="whitespace-nowrap">Streaming voice</span>
          </div>
        </div>

        {/* Right setup column */}
        <div className="lg:col-span-7 p-8 sm:p-10 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between text-xs text-[#98A2B3] mb-6">
              <span>Step {step} of 2</span>
              <div className="flex items-center gap-2">
                <span className={`h-1.5 w-8 rounded-full transition-colors ${step >= 1 ? 'bg-[#4F7CFF]' : 'bg-white/10'}`} />
                <span className={`h-1.5 w-8 rounded-full transition-colors ${step >= 2 ? 'bg-[#4F7CFF]' : 'bg-white/10'}`} />
              </div>
            </div>

            {step === 1 ? (
              <div className="space-y-5">
                <div>
                  <label htmlFor="onboarding-name" className="block text-sm font-medium text-white mb-2">
                    What should Max call you?
                  </label>
                  <input
                    id="onboarding-name"
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setFormError(null);
                    }}
                    placeholder="Enter your first name"
                    className="w-full h-12 px-4 rounded-xl bg-[#141720] border border-white/12 text-white placeholder:text-[#667085] focus:outline-none focus:border-[#4F7CFF] transition-colors"
                  />
                  {formError && <p className="mt-2 text-xs text-rose-400">{formError}</p>}
                </div>

                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                    <span className="text-sm font-medium text-white">Your English level (CEFR)</span>
                    <button
                      type="button"
                      onClick={() => setShowPlacement(true)}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4F7CFF] hover:text-[#7BA1FF] transition-colors"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      {placement ? 'Retake placement test' : 'Take 2-min placement test'}
                    </button>
                  </div>

                  {placement && (
                    <div className="mb-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                      Placement result: {LEVEL_META[placement.level].shortLabel} ({placement.score}/{placement.totalQuestions} correct)
                    </div>
                  )}

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    {(['beginner', 'intermediate', 'advanced'] as ProficiencyLevel[]).map((opt) => (
                      <button
                        key={opt}
                        type="button"
                        onClick={() => setLevel(opt)}
                        className={`min-h-[60px] px-3 py-2.5 rounded-xl border text-left transition-colors ${
                          level === opt
                            ? 'bg-[#4F7CFF]/15 border-[#4F7CFF] text-white'
                            : 'bg-[#141720] border-white/10 text-[#98A2B3] hover:text-white hover:border-white/20'
                        }`}
                      >
                        <span className="block text-sm font-medium capitalize">{opt}</span>
                        <span className="block text-[11px] text-[#98A2B3] mt-0.5">{LEVEL_META[opt].cefr}</span>
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <span className="block text-sm font-medium text-white mb-2">Daily speaking goal</span>
                  <div className="grid grid-cols-3 gap-2.5">
                    {[15, 20, 30].map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        onClick={() => setDailyGoalMinutes(mins)}
                        className={`min-h-[46px] px-3 py-2 rounded-xl border text-sm font-medium tabular-nums transition-colors ${
                          dailyGoalMinutes === mins
                            ? 'bg-[#4F7CFF]/15 border-[#4F7CFF] text-white'
                            : 'bg-[#141720] border-white/10 text-[#98A2B3] hover:text-white hover:border-white/20'
                        }`}
                      >
                        {mins} min / day
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-5">
                <div>
                  <span className="block text-sm font-medium text-white mb-2">Focus goals</span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {LEARNING_GOALS.map((goal) => {
                      const active = goals.includes(goal);
                      return (
                        <button
                          key={goal}
                          type="button"
                          onClick={() => toggleGoal(goal)}
                          className={`min-h-[42px] px-3.5 py-2 rounded-xl border text-left text-xs font-medium flex items-center justify-between gap-2 transition-colors ${
                            active
                              ? 'bg-[#4F7CFF]/15 border-[#4F7CFF] text-white'
                              : 'bg-[#141720] border-white/10 text-[#98A2B3] hover:text-white'
                          }`}
                        >
                          <span>{goal}</span>
                          {active && <Check className="w-4 h-4 text-[#4F7CFF] shrink-0" />}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label htmlFor="onboarding-voice" className="block text-sm font-medium text-white mb-1.5">
                      Max’s voice
                    </label>
                    <select
                      id="onboarding-voice"
                      value={voiceId}
                      onChange={(e) => setVoiceId(e.target.value as MaxVoiceId)}
                      className="w-full h-11 px-3 rounded-xl bg-[#141720] border border-white/12 text-sm text-white focus:outline-none focus:border-[#4F7CFF]"
                    >
                      {MAX_VOICES.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.label} — {v.tone}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="onboarding-accent" className="block text-sm font-medium text-white mb-1.5">
                      Preferred accent
                    </label>
                    <select
                      id="onboarding-accent"
                      value={accent}
                      onChange={(e) => setAccent(e.target.value as AccentPreference)}
                      className="w-full h-11 px-3 rounded-xl bg-[#141720] border border-white/12 text-sm text-white focus:outline-none focus:border-[#4F7CFF]"
                    >
                      <option value="neutral">Neutral international</option>
                      <option value="american">American English</option>
                      <option value="british">British English</option>
                      <option value="australian">Australian English</option>
                      <option value="indian">Indian English</option>
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setQualityMode('fast')}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-left text-xs transition-colors ${
                      qualityMode === 'fast'
                        ? 'border-[#4F7CFF] bg-[#4F7CFF]/15 text-white'
                        : 'border-white/10 bg-[#141720] text-[#98A2B3]'
                    }`}
                  >
                    <span className="block font-medium">Fast streaming voice</span>
                    <span className="block text-[10px] opacity-80">Lowest latency (~0.7s TTFA)</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setQualityMode('studio')}
                    className={`min-h-[44px] px-3 py-2 rounded-xl border text-left text-xs transition-colors ${
                      qualityMode === 'studio'
                        ? 'border-[#4F7CFF] bg-[#4F7CFF]/15 text-white'
                        : 'border-white/10 bg-[#141720] text-[#98A2B3]'
                    }`}
                  >
                    <span className="block font-medium">Expressive studio voice</span>
                    <span className="block text-[10px] opacity-80">Richer intonation (~1.0s TTFA)</span>
                  </button>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <button
                    type="button"
                    onClick={handleTestVoice}
                    disabled={testingVoice}
                    className="min-h-[44px] px-4 py-2 rounded-xl border border-white/15 bg-[#141720] text-sm font-medium text-white hover:bg-[#1B1F2B] inline-flex items-center gap-2 transition-colors disabled:opacity-60"
                  >
                    {testingVoice ? <Loader2 className="w-4 h-4 animate-spin" /> : <Volume2 className="w-4 h-4 text-[#4F7CFF]" />}
                    {testingVoice ? 'Streaming voice...' : 'Preview Max’s voice'}
                  </button>
                  {voiceStatus && <span className="text-xs text-[#98A2B3]">{voiceStatus}</span>}
                </div>
              </div>
            )}
          </div>

          <div className="mt-8 pt-6 border-t border-white/8 flex items-center justify-between gap-3">
            {step === 2 ? (
              <button
                type="button"
                onClick={() => setStep(1)}
                className="min-h-[44px] px-4 py-2 rounded-xl text-sm font-medium text-[#98A2B3] hover:text-white transition-colors"
              >
                Back
              </button>
            ) : (
              <span className="text-xs text-[#667085]">You can switch levels anytime</span>
            )}

            {step === 1 ? (
              <button
                type="button"
                onClick={() => {
                  if (!name.trim()) {
                    setFormError('Please enter your first name so Max can greet you personally.');
                    return;
                  }
                  setFormError(null);
                  setStep(2);
                }}
                className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                Continue
                <ArrowRight className="w-4 h-4" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleFinish}
                className="min-h-[44px] px-6 py-2.5 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
              >
                Start with Max
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      </div>

      {showPlacement && (
        <PlacementTestModal
          onClose={() => setShowPlacement(false)}
          onApplyResult={(res) => {
            setPlacement(res);
            setLevel(res.level);
            setShowPlacement(false);
          }}
        />
      )}
    </div>
  );
}
