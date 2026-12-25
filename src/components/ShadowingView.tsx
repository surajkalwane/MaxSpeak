import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Mic,
  Play,
  RotateCw,
  Square,
  Volume2,
  AlertTriangle,
  Sparkles,
} from 'lucide-react';
import type {
  ProficiencyLevel,
  PronunciationFeedback,
  ShadowingAttempt,
  ShadowingDrill,
  UserProfile,
} from '../types';
import { SHADOWING_DRILLS } from '../data/catalog';
import { maxVoiceEngine } from '../services/voiceEngine';
import { analyzePronunciationAudio } from '../services/api';

interface ShadowingViewProps {
  profile: UserProfile;
  history: ShadowingAttempt[];
  onSaveAttempt: (attempt: ShadowingAttempt) => void;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      resolve(commaIdx >= 0 ? result.slice(commaIdx + 1) : result);
    };
    reader.onerror = () => reject(new Error('Could not read recorded audio.'));
    reader.readAsDataURL(blob);
  });
}

export function ShadowingView({ profile, history, onSaveAttempt }: ShadowingViewProps) {
  const [levelFilter, setLevelFilter] = useState<'all' | ProficiencyLevel>(profile.level);
  const filteredDrills = useMemo(
    () => SHADOWING_DRILLS.filter((d) => levelFilter === 'all' || d.level === levelFilter),
    [levelFilter]
  );

  const [selectedId, setSelectedId] = useState<string>(() => filteredDrills[0]?.id || SHADOWING_DRILLS[0].id);
  const activeDrill: ShadowingDrill = useMemo(
    () => SHADOWING_DRILLS.find((d) => d.id === selectedId) || filteredDrills[0] || SHADOWING_DRILLS[0],
    [selectedId, filteredDrills]
  );

  const [playingModel, setPlayingModel] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [userAudioUrl, setUserAudioUrl] = useState<string | null>(null);
  const [userAudioBlob, setUserAudioBlob] = useState<Blob | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [feedback, setFeedback] = useState<PronunciationFeedback | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [levels, setLevels] = useState<number[]>(new Array(18).fill(0.12));

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const analyserCtxRef = useRef<AudioContext | null>(null);

  const cleanupRecordingResources = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (analyserCtxRef.current && analyserCtxRef.current.state !== 'closed') {
      void analyserCtxRef.current.close().catch(() => {});
      analyserCtxRef.current = null;
    }
    setLevels(new Array(18).fill(0.12));
  };

  useEffect(() => {
    return () => {
      cleanupRecordingResources();
      maxVoiceEngine.stop();
      if (userAudioUrl) URL.revokeObjectURL(userAudioUrl);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const selectDrill = (drill: ShadowingDrill) => {
    maxVoiceEngine.stop();
    setSelectedId(drill.id);
    setPlayingModel(false);
    setFeedback(null);
    setError(null);
    if (userAudioUrl) {
      URL.revokeObjectURL(userAudioUrl);
      setUserAudioUrl(null);
    }
    setUserAudioBlob(null);
    setRecordSeconds(0);
  };

  const handlePlayModel = async (speed: number) => {
    if (playingModel) {
      maxVoiceEngine.stop();
      setPlayingModel(false);
      return;
    }
    setPlayingModel(true);
    setError(null);
    const res = await maxVoiceEngine.speak(activeDrill.phrase, {
      voice: profile.voice.voiceId,
      accent: profile.voice.accent,
      speakingSpeed: speed,
      qualityMode: profile.voice.qualityMode,
      style: speed <= 0.85 ? 'Read very clearly and slowly for shadowing practice.' : 'Read naturally with clear word stress for shadowing practice.',
    });
    setPlayingModel(false);
    if (!res.ok && res.error && res.error !== 'Interrupted') {
      setError(res.error);
    }
  };

  const startRecording = async () => {
    maxVoiceEngine.stop();
    setPlayingModel(false);
    setError(null);
    setFeedback(null);

    if (userAudioUrl) {
      URL.revokeObjectURL(userAudioUrl);
      setUserAudioUrl(null);
    }
    setUserAudioBlob(null);

    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Audio recording is not supported in this browser. Try Chrome, Edge, or Safari.');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      streamRef.current = stream;
      chunksRef.current = [];

      // Live microphone waveform meter
      const ctx = new AudioContext();
      analyserCtxRef.current = ctx;
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 64;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteFrequencyData(data);
        const bars = Array.from({ length: 18 }, (_, i) => {
          const val = data[i % data.length] || 0;
          return Math.max(0.12, Math.min(1, val / 180));
        });
        setLevels(bars);
        rafRef.current = requestAnimationFrame(tick);
      };
      rafRef.current = requestAnimationFrame(tick);

      const preferredMime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';

      const recorder = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = () => {
        const mime = recorder.mimeType || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        setUserAudioBlob(blob);
        setUserAudioUrl(URL.createObjectURL(blob));
        cleanupRecordingResources();
        setRecording(false);
        void submitForFeedback(blob, mime);
      };

      recorder.start();
      setRecordSeconds(0);
      setRecording(true);
      timerRef.current = window.setInterval(() => {
        setRecordSeconds((s) => {
          if (s >= 19) {
            recorderRef.current?.stop();
            return 20;
          }
          return s + 1;
        });
      }, 1000);
    } catch (err) {
      cleanupRecordingResources();
      setRecording(false);
      setError(
        err instanceof Error && err.name === 'NotAllowedError'
          ? 'Microphone permission was denied. Allow mic access in your browser settings to record.'
          : 'Could not start microphone recording. Check your audio input device.'
      );
    }
  };

  const stopRecording = () => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
  };

  const submitForFeedback = async (blob: Blob, mimeType: string) => {
    setAnalyzing(true);
    setError(null);
    try {
      const audioBase64 = await blobToBase64(blob);
      const result = await analyzePronunciationAudio({
        audioBase64,
        mimeType,
        targetPhrase: activeDrill.phrase,
        level: activeDrill.level,
      });
      setFeedback(result);
      onSaveAttempt({
        id: `sh-${Date.now()}`,
        drillId: activeDrill.id,
        phrase: activeDrill.phrase,
        level: activeDrill.level,
        createdAt: new Date().toISOString(),
        feedback: result,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to analyze your recording right now.');
    } finally {
      setAnalyzing(false);
    }
  };

  const bestScoreForActive = useMemo(() => {
    const attempts = history.filter((a) => a.drillId === activeDrill.id);
    if (attempts.length === 0) return null;
    return Math.max(...attempts.map((a) => a.feedback.overallScore));
  }, [history, activeDrill.id]);

  return (
    <div className="space-y-6">
      {/* Level Filter */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-lg font-semibold text-white">Shadowing &amp; Pronunciation Coach</h2>
          <p className="text-xs text-[#98A2B3] mt-0.5">
            1. Hear Max clearly · 2. Record yourself aloud · 3. Get real audio-based pronunciation coaching.
          </p>
        </div>
        <select
          aria-label="Filter shadowing drills by level"
          value={levelFilter}
          onChange={(e) => setLevelFilter(e.target.value as 'all' | ProficiencyLevel)}
          className="h-10 px-3 rounded-xl bg-[#0E1016] border border-white/10 text-xs text-white focus:outline-none focus:border-[#4F7CFF]"
        >
          <option value="all">All levels ({SHADOWING_DRILLS.length})</option>
          <option value="beginner">Beginner (A1–A2)</option>
          <option value="intermediate">Intermediate (B1–B2)</option>
          <option value="advanced">Advanced (C1–C2)</option>
        </select>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Drill Selector List */}
        <div className="lg:col-span-4 space-y-2.5">
          {filteredDrills.map((drill) => {
            const active = drill.id === activeDrill.id;
            const best = history.filter((h) => h.drillId === drill.id).reduce((m, h) => Math.max(m, h.feedback.overallScore), 0);
            return (
              <button
                key={drill.id}
                type="button"
                onClick={() => selectDrill(drill)}
                className={`w-full rounded-2xl border p-4 text-left transition-colors ${
                  active
                    ? 'border-[#4F7CFF] bg-[#4F7CFF]/12'
                    : 'border-white/8 bg-[#0E1016] hover:bg-[#141720]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-white truncate">{drill.title}</span>
                  {best > 0 && (
                    <span className="text-[11px] font-mono text-emerald-300 tabular-nums shrink-0">{best}%</span>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-[#8AB0FF]">
                  <span className="capitalize">{drill.level}</span> · {drill.focus}
                </p>
                <p className="mt-1.5 text-xs text-[#98A2B3] line-clamp-2">“{drill.phrase}”</p>
              </button>
            );
          })}
        </div>

        {/* Active Coaching Studio */}
        <div className="lg:col-span-8 space-y-5">
          <section className="rounded-3xl border border-white/10 bg-[#0E1016] p-5 sm:p-7 space-y-6">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-[#4F7CFF]">
                  <span className="capitalize">{activeDrill.level}</span> · {activeDrill.focus}
                </p>
                <h3 className="mt-1 font-display text-xl sm:text-2xl font-semibold text-white">{activeDrill.title}</h3>
              </div>
              {bestScoreForActive !== null && (
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-300 tabular-nums">
                  Best {bestScoreForActive}/100
                </div>
              )}
            </div>

            {/* Target Phrase + Stress Guide */}
            <div className="rounded-2xl bg-[#141720] border border-white/8 p-5 space-y-3">
              <p className="text-lg sm:text-xl font-medium text-white leading-relaxed">“{activeDrill.phrase}”</p>
              <p className="text-xs font-mono text-[#98A2B3] leading-relaxed">
                {activeDrill.stressGuide.split(/(\*\*[^*]+\*\*)/g).map((part, idx) =>
                  part.startsWith('**') && part.endsWith('**') ? (
                    <span
                      key={idx}
                      className="font-semibold text-[#8AB0FF] bg-[#4F7CFF]/15 px-0.5 rounded"
                    >
                      {part.slice(2, -2)}
                    </span>
                  ) : (
                    <span key={idx}>{part}</span>
                  )
                )}
              </p>
              <p className="text-xs text-[#98A2B3]">Tip: {activeDrill.tip}</p>

              <div className="pt-2 flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void handlePlayModel(1.0)}
                  className="min-h-[42px] px-4 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-xs font-medium inline-flex items-center gap-2"
                >
                  {playingModel ? <Square className="w-3.5 h-3.5" /> : <Volume2 className="w-4 h-4" />}
                  {playingModel ? 'Stop Max' : 'Hear Max (1.0x)'}
                </button>
                <button
                  type="button"
                  onClick={() => void handlePlayModel(0.8)}
                  className="min-h-[42px] px-4 rounded-xl border border-white/12 bg-[#0E1016] hover:bg-[#1B1F2B] text-[#D6DBE5] text-xs font-medium inline-flex items-center gap-2"
                >
                  <Play className="w-3.5 h-3.5" />
                  Hear slowly (0.8x)
                </button>
              </div>
            </div>

            {/* Recorder + Live Waveform */}
            <div className="rounded-2xl bg-[#090B10] border border-white/8 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-white">Your recording</p>
                  <p className="text-xs text-[#98A2B3] mt-0.5">
                    {recording
                      ? `Listening… ${recordSeconds}s / 20s (tap Stop when finished)`
                      : analyzing
                        ? 'Max is listening to your audio recording…'
                        : 'Speak the phrase naturally right after hearing Max.'}
                  </p>
                </div>

                {!recording ? (
                  <button
                    type="button"
                    disabled={analyzing}
                    onClick={() => void startRecording()}
                    className="min-h-[46px] px-5 rounded-xl bg-rose-600 hover:bg-rose-500 disabled:opacity-55 text-white text-sm font-medium inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                  >
                    {analyzing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mic className="w-4 h-4" />}
                    {userAudioBlob ? 'Record new take' : 'Record yourself'}
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="min-h-[46px] px-5 rounded-xl bg-white text-[#06070A] text-sm font-semibold inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0"
                  >
                    <Square className="w-4 h-4 fill-current" />
                    Stop &amp; analyze
                  </button>
                )}
              </div>

              {/* Waveform Bars */}
              <div className="h-12 flex items-center justify-center gap-1.5" aria-hidden="true">
                {levels.map((lvl, idx) => (
                  <div
                    key={idx}
                    className={`w-1.5 rounded-full transition-all duration-75 ${
                      recording ? 'bg-rose-400' : analyzing ? 'bg-[#4F7CFF] animate-pulse' : 'bg-white/15'
                    }`}
                    style={{ height: `${Math.round(lvl * 44)}px` }}
                  />
                ))}
              </div>

              {userAudioUrl && (
                <div className="pt-2 border-t border-white/6 flex flex-col sm:flex-row sm:items-center gap-3">
                  <span className="text-xs text-[#98A2B3] shrink-0">Replay your take:</span>
                  <audio controls src={userAudioUrl} className="w-full h-9" />
                  {userAudioBlob && !analyzing && (
                    <button
                      type="button"
                      onClick={() => void submitForFeedback(userAudioBlob, userAudioBlob.type || 'audio/webm')}
                      className="min-h-[36px] px-3 rounded-lg border border-white/12 bg-[#141720] text-xs text-[#C7CEDB] hover:text-white inline-flex items-center gap-1.5 shrink-0"
                    >
                      <RotateCw className="w-3.5 h-3.5" />
                      Re-analyze
                    </button>
                  )}
                </div>
              )}
            </div>

            {error && (
              <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{error}</span>
              </div>
            )}

            {/* Real Audio Feedback Card */}
            {feedback && (
              <div className="rounded-2xl border border-[#4F7CFF]/35 bg-[#0F1422] p-5 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="inline-flex items-center gap-2 text-xs font-medium text-[#8AB0FF]">
                    <Sparkles className="w-4 h-4" />
                    Max’s audio feedback
                  </div>
                  <span className="font-display text-2xl font-semibold text-white tabular-nums">
                    {feedback.overallScore}/100
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-3">
                  {[
                    { label: 'Accuracy', value: feedback.accuracyScore },
                    { label: 'Rhythm', value: feedback.rhythmScore },
                    { label: 'Clarity', value: feedback.clarityScore },
                  ].map((m) => (
                    <div key={m.label} className="rounded-xl bg-[#0E1016] border border-white/8 p-3 text-center">
                      <p className="text-[11px] text-[#98A2B3]">{m.label}</p>
                      <p className="mt-1 font-mono text-lg font-semibold text-white tabular-nums">{m.value}</p>
                    </div>
                  ))}
                </div>

                <div className="rounded-xl bg-[#0E1016] border border-white/6 p-3.5 text-xs">
                  <span className="text-[#98A2B3]">What Max heard: </span>
                  <span className="text-white">“{feedback.heardTranscript || '(no clear speech detected)'}”</span>
                </div>

                {feedback.wordFeedback.length > 0 && (
                  <div className="space-y-2">
                    <p className="text-xs font-medium text-[#C7CEDB]">Word-by-word coaching</p>
                    <div className="flex flex-wrap gap-2">
                      {feedback.wordFeedback.map((wf, i) => (
                        <div
                          key={`${wf.word}-${i}`}
                          title={wf.tip}
                          className={`rounded-lg border px-2.5 py-1.5 text-xs ${
                            wf.status === 'clear'
                              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                              : wf.status === 'missed'
                                ? 'border-rose-500/40 bg-rose-500/12 text-rose-200'
                                : 'border-amber-500/40 bg-amber-500/12 text-amber-200'
                          }`}
                        >
                          <span className="font-semibold">{wf.word}</span>
                          {wf.status !== 'clear' && wf.tip && (
                            <span className="block text-[10px] opacity-90 mt-0.5">{wf.tip}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                <div className="space-y-1.5 text-xs leading-relaxed">
                  <p className="text-white">
                    <span className="text-[#8AB0FF] font-semibold">Top coaching tip: </span>
                    {feedback.topTip}
                  </p>
                  <p className="text-emerald-300 inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    {feedback.encouragement}
                  </p>
                </div>
              </div>
            )}
          </section>

          {/* Recent Shadowing Attempts */}
          {history.length > 0 && (
            <section className="rounded-2xl border border-white/8 bg-[#0E1016] p-5 space-y-3">
              <h3 className="text-sm font-semibold text-white">Recent shadowing attempts</h3>
              <ul className="divide-y divide-white/6">
                {history.slice(0, 5).map((attempt) => (
                  <li key={attempt.id} className="py-2.5 flex items-center justify-between gap-3 text-xs">
                    <div className="min-w-0">
                      <p className="text-white truncate">“{attempt.phrase}”</p>
                      <p className="text-[#667085] mt-0.5 capitalize">
                        {attempt.level} · {new Date(attempt.createdAt).toLocaleDateString()}
                      </p>
                    </div>
                    <span
                      className={`font-mono font-semibold tabular-nums shrink-0 ${
                        attempt.feedback.overallScore >= 80
                          ? 'text-emerald-300'
                          : attempt.feedback.overallScore >= 60
                            ? 'text-[#8AB0FF]'
                            : 'text-amber-300'
                      }`}
                    >
                      {attempt.feedback.overallScore}/100
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
