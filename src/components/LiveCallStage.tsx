import {
  AlertCircle,
  Check,
  Hand,
  Loader2,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Volume2,
  Zap,
} from 'lucide-react';
import type { PracticeTopic, RoleplayScenario, UserProfile } from '../types';
import { formatDuration } from '../utils/analytics';
import { MaxAvatar } from './MaxAvatar';
import type { CallState, TurnState } from './liveCallTypes';

interface LiveCallStageProps {
  profile: UserProfile;
  topic?: PracticeTopic | null;
  roleplay?: RoleplayScenario | null;
  conversationTitle: string;
  engineLabel: string;
  lastLatencyMs: number | null;
  onChangeSpeed?: (speed: number) => void;
  duration: number;
  callState: CallState;
  turnState: TurnState;
  muted: boolean;
  inCall: boolean;
  errorMsg: string | null;
  onStartCall: () => void;
  onStartFallback: (reason: string) => void;
  onCancelCall: () => void;
  onToggleMute: () => void;
  onFinishTurn: () => void;
  onInterrupt: () => void;
  onFallbackListen: () => void;
  onEndCall: () => void;
}

export function LiveCallStage({
  profile,
  topic,
  roleplay,
  conversationTitle,
  engineLabel,
  lastLatencyMs,
  onChangeSpeed,
  duration,
  callState,
  turnState,
  muted,
  inCall,
  errorMsg,
  onStartCall,
  onStartFallback,
  onCancelCall,
  onToggleMute,
  onFinishTurn,
  onInterrupt,
  onFallbackListen,
  onEndCall,
}: LiveCallStageProps) {
  return (
    <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col items-center justify-between bg-[radial-gradient(circle_at_50%_35%,rgba(79,124,255,0.14),transparent_60%)]">
            {/* Top status */}
            <div className="w-full flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs font-medium text-[#98A2B3] truncate">
                  {roleplay
                    ? roleplay.title
                    : topic
                      ? topic.title
                      : conversationTitle}
                </p>
                <p className="text-[11px] text-[#667085] mt-0.5 truncate">
                  {engineLabel || `${profile.level} level · Voice ${profile.voice.voiceId} · ${profile.voice.qualityMode === 'studio' ? 'Studio TTS' : 'Low-latency Live'}`}
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {lastLatencyMs !== null && (
                  <span
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-300 tabular-nums px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20"
                    title="Measured time to first audio chunk"
                  >
                    <Zap className="w-3 h-3" />
                    {lastLatencyMs}ms
                  </span>
                )}
                {onChangeSpeed && (
                  <select
                    aria-label="Call speaking speed"
                    value={profile.voice.speakingSpeed}
                    onChange={(e) => onChangeSpeed(Number(e.target.value))}
                    className="h-8 px-2 rounded-lg bg-white/[0.06] border border-white/10 text-xs text-white focus:outline-none focus:border-[#4F7CFF]"
                  >
                    <option value={0.8}>0.8x</option>
                    <option value={0.9}>0.9x</option>
                    <option value={1}>1.0x</option>
                    <option value={1.1}>1.1x</option>
                    <option value={1.2}>1.2x</option>
                  </select>
                )}
                <span className="font-mono text-sm text-white tabular-nums px-3 py-1 rounded-lg bg-white/[0.06] border border-white/10">
                  {formatDuration(duration)}
                </span>
              </div>
            </div>
    
            {/* Center animated avatar + audio visualizer */}
            <div className="my-10 flex flex-col items-center text-center">
              <MaxAvatar size="xl" speaking={turnState === 'speaking'} listening={turnState === 'listening' && inCall && !muted} />
    
              <h2 className="mt-6 font-display text-2xl sm:text-3xl font-semibold text-white">Max</h2>
              <p className="mt-1.5 text-sm text-[#98A2B3]">
                {callState === 'idle' && 'Ready whenever you are. Echo-cancelled, fast turn-taking—interrupt anytime.'}
                {callState === 'connecting' && 'Connecting real-time audio with Max...'}
                {inCall && turnState === 'speaking' && 'Max is speaking...'}
                {inCall && turnState === 'listening' && (muted ? 'Microphone muted' : 'Listening to you...')}
                {inCall && turnState === 'thinking' && 'Responding right away...'}
                {inCall && turnState === 'idle' && 'Tap mic or type to continue'}
              </p>
    
              {/* Waveform bars */}
              <div className="mt-6 h-10 flex items-center justify-center gap-1.5" aria-hidden="true">
                {Array.from({ length: 11 }).map((_, idx) => (
                  <span
                    key={idx}
                    className={`w-1 rounded-full transition-colors duration-200 ${
                      turnState === 'speaking'
                        ? 'bg-[#4F7CFF] animate-wave-bar'
                        : turnState === 'listening' && !muted && inCall
                          ? 'bg-emerald-400 animate-wave-bar'
                          : 'bg-white/15'
                    }`}
                    style={{
                      height: `${14 + ((idx * 9) % 24)}px`,
                      animationDelay: `${idx * 0.08}s`,
                    }}
                  />
                ))}
              </div>
    
              {errorMsg && (
                <div className="mt-5 max-w-md rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 flex items-start gap-2 text-left">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{errorMsg}</span>
                </div>
              )}
            </div>
    
            {/* Bottom call controls */}
            <div className="w-full flex flex-col items-center gap-4">
              {callState === 'idle' ? (
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={onStartCall}
                    className="min-h-[54px] px-8 py-3 rounded-full bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-semibold inline-flex items-center gap-2.5 transition-colors"
                  >
                    <Phone className="w-4 h-4" />
                    Start live voice call
                  </button>
                  <button
                    type="button"
                    onClick={() => onStartFallback('Started in streaming turn-taking voice mode.')}
                    className="min-h-[46px] px-5 py-2.5 rounded-full border border-white/12 bg-[#141720] hover:bg-[#1B1F2B] text-xs font-medium text-[#C7CEDB] hover:text-white transition-colors"
                  >
                    Turn-taking mode
                  </button>
                </div>
              ) : callState === 'connecting' ? (
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={onCancelCall}
                    className="min-h-[54px] px-7 py-3 rounded-full bg-white/10 hover:bg-white/15 text-white text-sm font-medium inline-flex items-center gap-2.5 transition-colors"
                  >
                    <Loader2 className="w-4 h-4 animate-spin" />
                    Cancel connection
                  </button>
                  <button
                    type="button"
                    onClick={() => onStartFallback('Switched to streaming turn-taking mode.')}
                    className="min-h-[44px] px-4 py-2 rounded-full border border-white/12 text-xs text-[#98A2B3] hover:text-white transition-colors"
                  >
                    Use turn-taking mode
                  </button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={onToggleMute}
                    aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                    className={`min-h-[52px] min-w-[52px] px-4 rounded-full border text-xs font-medium inline-flex items-center gap-2 transition-colors ${
                      muted
                        ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                        : 'border-white/15 bg-[#141720] text-white hover:bg-[#1B1F2B]'
                    }`}
                  >
                    {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                    <span>{muted ? 'Unmute' : 'Mute'}</span>
                  </button>
    
                  {turnState === 'listening' && !muted && (
                    <button
                      type="button"
                      onClick={onFinishTurn}
                      className="min-h-[52px] px-4 rounded-full border border-emerald-500/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-xs font-medium inline-flex items-center gap-2 transition-colors"
                    >
                      <Check className="w-4 h-4" />
                      Done speaking
                    </button>
                  )}
    
                  {inCall && (
                    <button
                      type="button"
                      onClick={onInterrupt}
                      className="min-h-[52px] px-4 rounded-full border border-white/15 bg-[#141720] hover:bg-[#1B1F2B] text-white text-xs font-medium inline-flex items-center gap-2 transition-colors"
                      title="Stop audio output and reset turn"
                    >
                      <Hand className="w-4 h-4 text-[#4F7CFF]" />
                      Interrupt
                    </button>
                  )}
    
                  {callState === 'fallback' && !muted && (
                    <button
                      type="button"
                      onClick={onFallbackListen}
                      className="min-h-[52px] px-4 rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-200 text-xs font-medium inline-flex items-center gap-2 transition-colors"
                      title="Start speaking your turn"
                    >
                      <Volume2 className="w-4 h-4" />
                      Speak turn
                    </button>
                  )}
    
                  <button
                    type="button"
                    onClick={onEndCall}
                    className="min-h-[52px] px-6 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors"
                  >
                    <PhoneOff className="w-4 h-4" />
                    End call
                  </button>
                </div>
              )}
            </div>
          </div>
  );
}
