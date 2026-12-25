import { useState } from 'react';
import { Activity, Gauge, Loader2, Play, RotateCcw } from 'lucide-react';
import type { UserProfile } from '../types';
import { latencyStore, useLatencyBreakdown } from '../services/latencyStore';
import { sendMaxChat, transcribeAudioClip } from '../services/api';
import { createTinySilentWavBase64, formatLatencyMs, type LatencyStage } from '../utils/latencyMetrics';

interface DeveloperLatencyPanelProps {
  profile: UserProfile;
  onToggleHud: (enabled: boolean) => void;
}

const STAGE_LABEL: Record<LatencyStage, string> = {
  stt: 'STT',
  llm: 'Gemini LLM',
  tts: 'TTS Stream',
};

const STAGE_ACCENT: Record<LatencyStage, string> = {
  stt: 'text-sky-300',
  llm: 'text-emerald-300',
  tts: 'text-amber-300',
};

export function DeveloperLatencyPanel({ profile, onToggleHud }: DeveloperLatencyPanelProps) {
  const { samples, breakdown } = useLatencyBreakdown();
  const [runningBenchmark, setRunningBenchmark] = useState(false);
  const [benchmarkStep, setBenchmarkStep] = useState<string | null>(null);
  const [benchmarkError, setBenchmarkError] = useState<string | null>(null);

  const runLiveBenchmark = async () => {
    setRunningBenchmark(true);
    setBenchmarkError(null);

    try {
      // 1. Live STT probe using a 400ms 16kHz PCM WAV clip -> /api/max/transcribe
      setBenchmarkStep('Measuring STT (/api/max/transcribe)...');
      const wavB64 = createTinySilentWavBase64(400, 16000);
      await transcribeAudioClip(wavB64, 'audio/wav').catch((err) => {
        throw new Error(`STT probe failed: ${err instanceof Error ? err.message : String(err)}`);
      });

      // 2. Live Gemini LLM probe -> /api/max/chat
      setBenchmarkStep('Measuring Gemini response generation (/api/max/chat)...');
      await sendMaxChat({
        messages: [{ role: 'user', text: 'Give a natural one-sentence greeting for English speaking practice.' }],
        level: profile.level,
        accent: profile.voice.accent,
        learnerName: profile.name || 'Learner',
      }).catch((err) => {
        throw new Error(`Gemini probe failed: ${err instanceof Error ? err.message : String(err)}`);
      });

      // 3. Live TTS streaming speed probe -> /api/max/tts/stream (streaming PCM chunk decoder)
      setBenchmarkStep('Measuring TTS streaming speed (/api/max/tts/stream)...');
      const t0 = performance.now();
      const res = await fetch('/api/max/tts/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: 'Testing live streaming voice speed with Max.',
          voice: profile.voice.voiceId,
          accent: profile.voice.accent,
          speakingSpeed: profile.voice.speakingSpeed,
          qualityMode: profile.voice.qualityMode || 'fast',
        }),
      });

      if (!res.ok || !res.body) {
        throw new Error(`TTS stream probe failed (${res.status}).`);
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let lineBuf = '';
      let firstAudioMs: number | undefined;
      let chunks = 0;
      let totalBytes = 0;
      let provider = profile.voice.qualityMode === 'studio' ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts';
      let serverAudioDurationMs = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        lineBuf += decoder.decode(value, { stream: true });
        const lines = lineBuf.split('\n');
        lineBuf = lines.pop() || '';
        for (const raw of lines) {
          const line = raw.trim();
          if (!line) continue;
          const evt = JSON.parse(line) as {
            type: 'audio' | 'done' | 'error';
            data?: string;
            provider?: string;
            audioDurationMs?: number;
            error?: string;
          };
          if (evt.type === 'error') {
            throw new Error(evt.error || 'TTS stream error.');
          } else if (evt.type === 'audio' && evt.data) {
            if (evt.provider) provider = evt.provider;
            chunks += 1;
            if (firstAudioMs === undefined) {
              firstAudioMs = Math.round(performance.now() - t0);
            }
            // Approximate raw PCM bytes from base64 length (4 chars -> 3 bytes)
            totalBytes += Math.floor((evt.data.length * 3) / 4);
          } else if (evt.type === 'done') {
            if (evt.provider) provider = evt.provider;
            if (evt.audioDurationMs) serverAudioDurationMs = evt.audioDurationMs;
          }
        }
      }

      const streamTotalMs = Math.round(performance.now() - t0);
      const audioDurationMs = serverAudioDurationMs || Math.round((totalBytes / 2 / 24000) * 1000);
      if (chunks > 0) {
        latencyStore.record({
          stage: 'tts',
          source: 'benchmark',
          durationMs: streamTotalMs,
          firstByteMs: firstAudioMs,
          audioDurationMs,
          chunks,
          provider,
        });
      }
      setBenchmarkStep(null);
    } catch (err) {
      setBenchmarkError(err instanceof Error ? err.message : 'Speed test failed.');
      setBenchmarkStep(null);
    } finally {
      setRunningBenchmark(false);
    }
  };

  const { stt, llm, tts, estimatedTurnMs, shares } = breakdown;
  const hasAny = samples.length > 0;

  return (
    <section
      aria-labelledby="developer-settings-heading"
      className="rounded-2xl border border-white/8 bg-[#0E1016] p-6 space-y-6"
    >
      {/* Header & Actions */}
      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
        <div>
          <h2 id="developer-settings-heading" className="font-display text-lg font-semibold text-white">
            Developer Settings
          </h2>
          <p className="text-xs text-[#98A2B3] mt-0.5">
            Real-time pipeline latency breakdown across speech-to-text, Gemini response generation, and streaming TTS playback.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void runLiveBenchmark()}
            disabled={runningBenchmark}
            className="min-h-[38px] px-4 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] disabled:opacity-55 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            {runningBenchmark ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
            {runningBenchmark ? 'Testing pipeline...' : 'Run live speed test'}
          </button>
          <button
            type="button"
            onClick={() => latencyStore.clear()}
            disabled={!hasAny || runningBenchmark}
            className="min-h-[38px] px-3.5 rounded-xl border border-white/12 bg-[#141720] hover:bg-[#1B1F2B] disabled:opacity-45 text-white text-xs font-medium inline-flex items-center gap-1.5 transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
        </div>
      </div>

      {/* Developer HUD Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-4 border-t border-white/8">
        <div>
          <label htmlFor="dev-hud-toggle" className="text-sm font-medium text-white cursor-pointer">
            Show live latency HUD in Chat &amp; Call
          </label>
          <p className="text-xs text-[#98A2B3]">
            Pins a compact single-line telemetry bar above Chat and Live Voice Call messages.
          </p>
        </div>
        <button
          id="dev-hud-toggle"
          type="button"
          role="switch"
          aria-checked={Boolean(profile.developerLatencyHud)}
          onClick={() => onToggleHud(!profile.developerLatencyHud)}
          className={`min-h-[36px] px-4 rounded-xl border text-xs font-medium transition-colors shrink-0 ${
            profile.developerLatencyHud
              ? 'border-[#4F7CFF] bg-[#4F7CFF]/20 text-white'
              : 'border-white/12 bg-[#141720] text-[#98A2B3] hover:text-white'
          }`}
        >
          {profile.developerLatencyHud ? 'HUD enabled' : 'HUD disabled'}
        </button>
      </div>

      {benchmarkStep && (
        <p className="text-xs font-mono text-[#8AB0FF] flex items-center gap-2">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          {benchmarkStep}
        </p>
      )}
      {benchmarkError && <p className="text-xs text-rose-300">{benchmarkError}</p>}

      {/* Proportional End-to-End Breakdown Bar */}
      <div className="pt-4 border-t border-white/8 space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="flex items-center gap-2">
            <Gauge className="w-4 h-4 text-[#4F7CFF]" />
            <h3 className="text-sm font-semibold text-white">Real-Time Pipeline Breakdown</h3>
          </div>
          <p className="text-xs font-mono tabular-nums text-[#C7CEDB]">
            Estimated turn-to-first-audio:{' '}
            <strong className="text-white">{formatLatencyMs(estimatedTurnMs)}</strong>
          </p>
        </div>

        {hasAny && estimatedTurnMs !== null ? (
          <div className="space-y-2">
            <div
              className="h-3 w-full rounded-lg overflow-hidden bg-white/6 flex"
              role="img"
              aria-label={`Pipeline share: STT ${shares.sttPct}%, Gemini LLM ${shares.llmPct}%, TTS Streaming ${shares.ttsPct}%`}
            >
              {shares.sttPct > 0 && (
                <div
                  className="bg-sky-400 h-full transition-all duration-300"
                  style={{ width: `${shares.sttPct}%` }}
                  title={`STT: ${shares.sttPct}%`}
                />
              )}
              {shares.llmPct > 0 && (
                <div
                  className="bg-emerald-400 h-full transition-all duration-300"
                  style={{ width: `${shares.llmPct}%` }}
                  title={`Gemini LLM: ${shares.llmPct}%`}
                />
              )}
              {shares.ttsPct > 0 && (
                <div
                  className="bg-amber-400 h-full transition-all duration-300"
                  style={{ width: `${shares.ttsPct}%` }}
                  title={`TTS Stream: ${shares.ttsPct}%`}
                />
              )}
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs font-mono tabular-nums text-[#98A2B3]">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-sky-400 inline-block" />
                STT {shares.sttPct}%
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400 inline-block" />
                Gemini generation {shares.llmPct}%
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-sm bg-amber-400 inline-block" />
                TTS streaming (TTFA) {shares.ttsPct}%
              </span>
            </div>
          </div>
        ) : (
          <p className="text-xs text-[#667085]">
            No latency samples captured in this browser session yet. Speak with Max, send a chat message, or click “Run live speed test” to measure real STT, Gemini response, and TTS streaming speeds.
          </p>
        )}
      </div>

      {/* 3-Stage Breakdown Grid */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2">
        {/* STT */}
        <div data-testid="latency-stage-stt" className="bg-[#141720] rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-sky-300">1. Speech-to-Text (STT)</h4>
            <span className="text-[11px] font-mono tabular-nums text-[#667085]">
              {stt.count} {stt.count === 1 ? 'sample' : 'samples'}
            </span>
          </div>
          <div>
            <p className="font-mono text-2xl font-semibold text-white tabular-nums">
              {formatLatencyMs(stt.latestMs)}
            </p>
            <p className="text-[11px] text-[#98A2B3] mt-0.5">
              {stt.throughputLabel || 'Transcript finalization latency'}
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-y-1.5 text-[11px] font-mono tabular-nums pt-2 border-t border-white/6">
            <dt className="text-[#667085]">Average</dt>
            <dd className="text-right text-[#D6DBE5]">{formatLatencyMs(stt.avgMs)}</dd>
            <dt className="text-[#667085]">Median (p50)</dt>
            <dd className="text-right text-[#D6DBE5]">{formatLatencyMs(stt.p50Ms)}</dd>
            <dt className="text-[#667085]">Fastest</dt>
            <dd className="text-right text-[#D6DBE5]">{formatLatencyMs(stt.minMs)}</dd>
            <dt className="text-[#667085]">Engine</dt>
            <dd className="text-right text-[#98A2B3] truncate" title={stt.latestProvider || undefined}>
              {stt.latestProvider || '—'}
            </dd>
          </dl>
        </div>

        {/* Gemini LLM */}
        <div data-testid="latency-stage-llm" className="bg-[#141720] rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-emerald-300">2. Gemini Generation</h4>
            <span className="text-[11px] font-mono tabular-nums text-[#667085]">
              {llm.count} {llm.count === 1 ? 'sample' : 'samples'}
            </span>
          </div>
          <div>
            <p className="font-mono text-2xl font-semibold text-white tabular-nums">
              {formatLatencyMs(llm.latestFirstByteMs ?? llm.latestMs)}
            </p>
            <p className="text-[11px] text-[#98A2B3] mt-0.5">
              {llm.latestFirstByteMs && llm.latestMs && llm.latestFirstByteMs !== llm.latestMs
                ? `First token · ${formatLatencyMs(llm.latestMs)} full reply`
                : llm.throughputLabel || 'Response generation latency'}
            </p>
          </div>
          <dl className="grid grid-cols-2 gap-y-1.5 text-[11px] font-mono tabular-nums pt-2 border-t border-white/6">
            <dt className="text-[#667085]">Average</dt>
            <dd className="text-right text-[#D6DBE5]">{formatLatencyMs(llm.avgMs)}</dd>
            <dt className="text-[#667085]">Median (p50)</dt>
            <dd className="text-right text-[#D6DBE5]">{formatLatencyMs(llm.p50Ms)}</dd>
            <dt className="text-[#667085]">Speed</dt>
            <dd className="text-right text-[#D6DBE5]">{llm.throughputLabel || '—'}</dd>
            <dt className="text-[#667085]">Model</dt>
            <dd className="text-right text-[#98A2B3] truncate" title={llm.latestProvider || undefined}>
              {llm.latestProvider || '—'}
            </dd>
          </dl>
        </div>

        {/* TTS Streaming */}
        <div data-testid="latency-stage-tts" className="bg-[#141720] rounded-xl p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="text-xs font-semibold text-amber-300">3. TTS Audio Streaming</h4>
            <span className="text-[11px] font-mono tabular-nums text-[#667085]">
              {tts.count} {tts.count === 1 ? 'sample' : 'samples'}
            </span>
          </div>
          <div>
            <p className="font-mono text-2xl font-semibold text-white tabular-nums">
              {formatLatencyMs(tts.latestFirstByteMs ?? tts.latestMs)}
            </p>
            <p className="text-[11px] text-[#98A2B3] mt-0.5">
              {tts.latestFirstByteMs !== null
                ? `First audio chunk (TTFA) · ${formatLatencyMs(tts.latestMs)} stream`
                : 'Streaming PCM audio synthesis'}
            </p>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-2 gap-y-1.5 text-[11px] font-mono tabular-nums pt-2 border-t border-white/6">
            <dt className="text-[#667085]">Avg TTFA</dt>
            <dd className="text-right text-[#D6DBE5]">{formatLatencyMs(tts.avgFirstByteMs)}</dd>
            <dt className="text-[#667085]">Stream p50</dt>
            <dd className="text-right text-[#D6DBE5]">{formatLatencyMs(tts.p50Ms)}</dd>
            <dt className="text-[#667085]">Throughput</dt>
            <dd className="text-right text-[#D6DBE5] whitespace-nowrap">
              {tts.throughputLabel || (tts.realtimeFactor ? `${tts.realtimeFactor.toFixed(1)}x RT` : '—')}
            </dd>
            <dt className="text-[#667085]">Audio model</dt>
            <dd className="text-right text-[#98A2B3] truncate" title={tts.latestProvider || undefined}>
              {tts.latestProvider || '—'}
            </dd>
          </dl>
        </div>
      </div>

      {/* Recent Live Telemetry Table */}
      {hasAny && (
        <div className="pt-4 border-t border-white/8 space-y-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-1.5 font-medium text-white">
              <Activity className="w-3.5 h-3.5 text-[#4F7CFF]" />
              Recent Pipeline Events
            </span>
            <span className="text-[#667085] font-mono tabular-nums">Showing latest {Math.min(samples.length, 10)} of {samples.length}</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs font-mono tabular-nums">
              <thead>
                <tr className="border-b border-white/8 text-[11px] text-[#667085]">
                  <th className="py-2 pr-3 font-medium">Time</th>
                  <th className="py-2 pr-3 font-medium">Stage</th>
                  <th className="py-2 pr-3 font-medium">Source</th>
                  <th className="py-2 pr-3 font-medium">Model / Engine</th>
                  <th className="py-2 pr-3 font-medium text-right">First Chunk</th>
                  <th className="py-2 font-medium text-right">Total</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/6">
                {samples.slice(0, 10).map((item) => (
                  <tr key={item.id} className="text-[#D6DBE5]">
                    <td className="py-2 pr-3 text-[#667085] whitespace-nowrap">
                      {new Date(item.timestamp).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                        second: '2-digit',
                      })}
                    </td>
                    <td className={`py-2 pr-3 font-medium whitespace-nowrap ${STAGE_ACCENT[item.stage]}`}>
                      {STAGE_LABEL[item.stage]}
                    </td>
                    <td className="py-2 pr-3 text-[#98A2B3] whitespace-nowrap">{item.source}</td>
                    <td className="py-2 pr-3 text-[#98A2B3] max-w-[180px] truncate">{item.provider}</td>
                    <td className="py-2 pr-3 text-right whitespace-nowrap">
                      {formatLatencyMs(item.firstByteMs)}
                    </td>
                    <td className="py-2 text-right font-medium text-white whitespace-nowrap">
                      {formatLatencyMs(item.durationMs)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
