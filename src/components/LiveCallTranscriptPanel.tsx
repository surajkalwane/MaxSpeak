import { useEffect, useRef, type FormEventHandler } from 'react';
import { MessageSquare, Send } from 'lucide-react';
import type { ChatMessage, UserProfile } from '../types';

interface LiveCallTranscriptPanelProps {
  transcript: ChatMessage[];
  streamingMaxText: string;
  liveUserCaption: string;
  profile: UserProfile;
  inCall: boolean;
  canContinueInChat: boolean;
  handleContinueInChatClick: () => void;
  handleSendManual: FormEventHandler<HTMLFormElement>;
  manualText: string;
  onManualTextChange: (value: string) => void;
}

export function LiveCallTranscriptPanel({
  transcript,
  streamingMaxText,
  liveUserCaption,
  profile,
  inCall,
  canContinueInChat,
  handleContinueInChatClick,
  handleSendManual,
  manualText,
  onManualTextChange,
}: LiveCallTranscriptPanelProps) {
  const captionEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    captionEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript.length, liveUserCaption, streamingMaxText]);

  return (
          <aside className="lg:col-span-5 border-t lg:border-t-0 lg:border-l border-white/8 bg-[#0E1016] flex flex-col max-h-[420px] lg:max-h-none">
            <div className="px-5 py-3.5 border-b border-white/8 flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h3 className="font-display text-sm font-semibold text-white">Live transcript</h3>
                <span className="text-[11px] text-[#667085] tabular-nums">{transcript.length} turns</span>
              </div>
              {canContinueInChat && (transcript.length > 0 || inCall) && (
                <button
                  type="button"
                  onClick={handleContinueInChatClick}
                  className="min-h-[32px] px-2.5 rounded-lg border border-white/12 bg-white/[0.05] hover:bg-white/[0.1] text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors shrink-0"
                >
                  <MessageSquare className="w-3.5 h-3.5 text-[#4F7CFF]" />
                  <span>Continue in Chat</span>
                </button>
              )}
            </div>
    
            <div className="flex-1 overflow-y-auto p-5 space-y-3">
              {transcript.length === 0 && !streamingMaxText ? (
                <p className="text-xs text-[#667085] leading-relaxed">
                  Your live conversation with Max will appear here word for word. Echo cancellation, true 16kHz resampling, and streaming audio keep turn-taking fast and accurate.
                </p>
              ) : (
                transcript.map((m) => (
                  <div
                    key={m.id}
                    className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                      m.role === 'max'
                        ? 'bg-[#141720] border border-white/8 text-[#F5F7FA]'
                        : 'bg-[#4F7CFF]/20 border border-[#4F7CFF]/30 text-white ml-6'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-0.5">
                      <span className="text-[10px] font-medium text-[#98A2B3]">
                        {m.role === 'max' ? 'Max' : profile.name || 'You'}
                      </span>
                      {m.latencyMs ? (
                        <span className="font-mono text-[10px] text-emerald-400/80 tabular-nums">{m.latencyMs}ms</span>
                      ) : null}
                    </div>
                    {m.text}
                  </div>
                ))
              )}
              {streamingMaxText && (
                <div className="rounded-xl px-3.5 py-2.5 text-xs leading-relaxed bg-[#141720] border border-[#4F7CFF]/30 text-[#F5F7FA]">
                  <span className="block text-[10px] font-medium text-[#4F7CFF] mb-0.5">Max</span>
                  {streamingMaxText}
                </div>
              )}
              {liveUserCaption && (
                <div className="rounded-xl px-3.5 py-2.5 text-xs bg-emerald-500/10 border border-emerald-500/20 text-emerald-200 ml-6 italic">
                  {liveUserCaption}...
                </div>
              )}
              <div ref={captionEndRef} />
            </div>
    
            {inCall && (
              <form onSubmit={handleSendManual} className="p-3 border-t border-white/8 flex items-center gap-2">
                <label htmlFor="live-call-text" className="sr-only">
                  Type a response during the call
                </label>
                <input
                  id="live-call-text"
                  type="text"
                  value={manualText}
                  onChange={(e) => onManualTextChange(e.target.value)}
                  placeholder="Or type a line during the call..."
                  className="flex-1 h-10 px-3 rounded-xl bg-[#141720] border border-white/10 text-xs text-white placeholder:text-[#667085] focus:outline-none focus:border-[#4F7CFF]"
                />
                <button
                  type="submit"
                  disabled={!manualText.trim()}
                  aria-label="Send line"
                  className="h-10 w-10 rounded-xl bg-[#4F7CFF] disabled:opacity-40 text-white flex items-center justify-center shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </form>
            )}
          </aside>
  );
}
