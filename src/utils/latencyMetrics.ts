export type LatencyStage = 'stt' | 'llm' | 'tts';

export interface LatencySample {
  id: string;
  stage: LatencyStage;
  source: string;
  durationMs: number;
  firstByteMs?: number; // TTFT for Gemini LLM, TTFA for TTS streaming
  audioDurationMs?: number; // Decoded PCM playback duration for TTS RT speed calculation
  chunks?: number;
  tokensOrWords?: number;
  provider: string;
  timestamp: string;
}

export interface StageMetrics {
  stage: LatencyStage;
  count: number;
  latestMs: number | null;
  latestFirstByteMs: number | null;
  avgMs: number | null;
  avgFirstByteMs: number | null;
  p50Ms: number | null;
  p95Ms: number | null;
  minMs: number | null;
  latestProvider: string | null;
  realtimeFactor: number | null; // audioDurationMs / durationMs for TTS streaming speed
  throughputLabel: string | null;
}

export interface PipelineBreakdown {
  stt: StageMetrics;
  llm: StageMetrics;
  tts: StageMetrics;
  estimatedTurnMs: number | null;
  shares: {
    sttPct: number;
    llmPct: number;
    ttsPct: number;
  };
}

export function appendLatencySample(
  samples: LatencySample[],
  next: LatencySample,
  maxSamples = 60
): LatencySample[] {
  const safeDuration = Number.isFinite(next.durationMs) ? Math.max(0, Math.round(next.durationMs)) : 0;
  const normalized: LatencySample = {
    ...next,
    durationMs: safeDuration,
    firstByteMs:
      typeof next.firstByteMs === 'number' && Number.isFinite(next.firstByteMs)
        ? Math.max(0, Math.round(next.firstByteMs))
        : undefined,
    audioDurationMs:
      typeof next.audioDurationMs === 'number' && Number.isFinite(next.audioDurationMs)
        ? Math.max(0, Math.round(next.audioDurationMs))
        : undefined,
    chunks:
      typeof next.chunks === 'number' && Number.isFinite(next.chunks)
        ? Math.max(0, Math.round(next.chunks))
        : undefined,
    tokensOrWords:
      typeof next.tokensOrWords === 'number' && Number.isFinite(next.tokensOrWords)
        ? Math.max(0, Math.round(next.tokensOrWords))
        : undefined,
  };
  return [normalized, ...samples].slice(0, maxSamples);
}

export function computePercentile(values: number[], percentile: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const clampedP = Math.max(0, Math.min(100, percentile));
  const rank = (clampedP / 100) * (sorted.length - 1);
  const lower = Math.floor(rank);
  const upper = Math.ceil(rank);
  if (lower === upper) return Math.round(sorted[lower]);
  const weight = rank - lower;
  return Math.round(sorted[lower] * (1 - weight) + sorted[upper] * weight);
}

function buildThroughputLabel(stage: LatencyStage, latest: LatencySample): string | null {
  const sec = Math.max(0.05, latest.durationMs / 1000);
  if (stage === 'tts') {
    const parts: string[] = [];
    if (latest.chunks && latest.chunks > 0) {
      parts.push(`${(latest.chunks / sec).toFixed(1)} chunks/s`);
    }
    if (latest.audioDurationMs && latest.audioDurationMs > 0 && latest.durationMs > 0) {
      const rt = latest.audioDurationMs / latest.durationMs;
      parts.push(`${rt.toFixed(1)}x RT`);
    }
    return parts.length > 0 ? parts.join(' · ') : null;
  }
  if (stage === 'llm') {
    if (latest.tokensOrWords && latest.tokensOrWords > 0) {
      return `${(latest.tokensOrWords / sec).toFixed(1)} words/s`;
    }
    return null;
  }
  if (stage === 'stt') {
    return latest.provider === 'web-speech-recognition' ? 'On-device / browser STT' : 'Server STT audio';
  }
  return null;
}

export function computeStageMetrics(samples: LatencySample[], stage: LatencyStage): StageMetrics {
  const filtered = samples.filter((s) => s.stage === stage);
  if (filtered.length === 0) {
    return {
      stage,
      count: 0,
      latestMs: null,
      latestFirstByteMs: null,
      avgMs: null,
      avgFirstByteMs: null,
      p50Ms: null,
      p95Ms: null,
      minMs: null,
      latestProvider: null,
      realtimeFactor: null,
      throughputLabel: null,
    };
  }

  const latest = filtered[0];
  const durations = filtered.map((s) => s.durationMs);
  const firstBytes = filtered
    .map((s) => s.firstByteMs)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));

  const sumDur = durations.reduce((acc, v) => acc + v, 0);
  const avgMs = Math.round(sumDur / durations.length);
  const avgFirstByteMs =
    firstBytes.length > 0
      ? Math.round(firstBytes.reduce((acc, v) => acc + v, 0) / firstBytes.length)
      : null;

  const rtSamples = filtered.filter(
    (s) => typeof s.audioDurationMs === 'number' && s.audioDurationMs > 0 && s.durationMs > 0
  );
  const realtimeFactor =
    rtSamples.length > 0
      ? Number(
          (
            rtSamples.reduce((acc, s) => acc + (s.audioDurationMs || 0) / Math.max(1, s.durationMs), 0) /
            rtSamples.length
          ).toFixed(2)
        )
      : null;

  return {
    stage,
    count: filtered.length,
    latestMs: latest.durationMs,
    latestFirstByteMs: latest.firstByteMs ?? null,
    avgMs,
    avgFirstByteMs,
    p50Ms: computePercentile(durations, 50),
    p95Ms: computePercentile(durations, 95),
    minMs: Math.min(...durations),
    latestProvider: latest.provider || null,
    realtimeFactor,
    throughputLabel: buildThroughputLabel(stage, latest),
  };
}

export function computePipelineBreakdown(samples: LatencySample[]): PipelineBreakdown {
  const stt = computeStageMetrics(samples, 'stt');
  const llm = computeStageMetrics(samples, 'llm');
  const tts = computeStageMetrics(samples, 'tts');

  // Representative latency per stage for end-to-end turn responsiveness:
  // STT finalization + Gemini LLM (TTFT when streaming, else total) + TTS first audio chunk (TTFA)
  const sttWeight = stt.latestMs ?? 0;
  const llmWeight = llm.latestFirstByteMs ?? llm.latestMs ?? 0;
  const ttsWeight = tts.latestFirstByteMs ?? tts.latestMs ?? 0;
  const totalWeight = sttWeight + llmWeight + ttsWeight;

  if (totalWeight <= 0) {
    return {
      stt,
      llm,
      tts,
      estimatedTurnMs: null,
      shares: { sttPct: 0, llmPct: 0, ttsPct: 0 },
    };
  }

  const sttPct = Math.round((sttWeight / totalWeight) * 100);
  const llmPct = Math.round((llmWeight / totalWeight) * 100);
  const ttsPct = Math.max(0, 100 - sttPct - llmPct);

  return {
    stt,
    llm,
    tts,
    estimatedTurnMs: totalWeight,
    shares: { sttPct, llmPct, ttsPct },
  };
}

export function formatLatencyMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return '—';
  const rounded = Math.round(ms);
  if (rounded >= 1000) {
    return `${(rounded / 1000).toFixed(2)} s`;
  }
  return `${rounded} ms`;
}

export function createTinySilentWavBase64(durationMs = 400, sampleRate = 16000): string {
  const numSamples = Math.max(160, Math.round((sampleRate * durationMs) / 1000));
  const dataSize = numSamples * 2;
  const buffer = new ArrayBuffer(44 + dataSize);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i += 1) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataSize, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataSize, true);

  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}
