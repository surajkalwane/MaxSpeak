import { Activity } from 'lucide-react';
import { useLatencyBreakdown } from '../services/latencyStore';
import { formatLatencyMs } from '../utils/latencyMetrics';

export function LiveLatencyHud() {
  const { breakdown } = useLatencyBreakdown();
  const { stt, llm, tts, estimatedTurnMs } = breakdown;

  return (
    <div
      data-testid="live-latency-hud"
      className="px-4 py-2 border-b border-white/8 bg-[#090B10] flex flex-wrap items-center justify-between gap-x-4 gap-y-1 text-[11px] font-mono tabular-nums text-[#98A2B3]"
    >
      <span className="inline-flex items-center gap-1.5 text-[#C7CEDB]">
        <Activity className="w-3.5 h-3.5 text-[#4F7CFF]" />
        Live pipeline latency
      </span>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <span>
          STT:{' '}
          <strong className="text-sky-300 font-medium">{formatLatencyMs(stt.latestMs)}</strong>
          {stt.latestProvider ? ` (${stt.latestProvider})` : ''}
        </span>
        <span aria-hidden="true" className="text-white/20">
          ·
        </span>
        <span>
          Gemini:{' '}
          <strong className="text-emerald-300 font-medium">
            {formatLatencyMs(llm.latestFirstByteMs ?? llm.latestMs)}
          </strong>
          {llm.latestFirstByteMs && llm.latestMs && llm.latestFirstByteMs !== llm.latestMs
            ? ` TTFT / ${formatLatencyMs(llm.latestMs)}`
            : ''}
        </span>
        <span aria-hidden="true" className="text-white/20">
          ·
        </span>
        <span>
          TTS Stream:{' '}
          <strong className="text-amber-300 font-medium">
            {formatLatencyMs(tts.latestFirstByteMs ?? tts.latestMs)}
          </strong>
          {tts.realtimeFactor ? ` (${tts.realtimeFactor.toFixed(1)}x RT)` : ''}
        </span>
        {estimatedTurnMs !== null && (
          <>
            <span aria-hidden="true" className="text-white/20">
              ·
            </span>
            <span>
              Turn est: <strong className="text-white font-medium">{formatLatencyMs(estimatedTurnMs)}</strong>
            </span>
          </>
        )}
      </div>
    </div>
  );
}
