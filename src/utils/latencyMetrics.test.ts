import test from 'node:test';
import assert from 'node:assert/strict';
import {
  appendLatencySample,
  computePercentile,
  computePipelineBreakdown,
  computeStageMetrics,
  createTinySilentWavBase64,
  formatLatencyMs,
  type LatencySample,
} from './latencyMetrics';

test('appendLatencySample prepends samples, rounds metrics, and enforces max history', () => {
  let list: LatencySample[] = [];
  for (let i = 0; i < 5; i += 1) {
    list = appendLatencySample(
      list,
      {
        id: `s-${i}`,
        stage: 'tts',
        source: 'tts-stream',
        durationMs: 400 + i * 10.4,
        firstByteMs: 120.7,
        provider: 'gemini-3.8-flash-tts',
        timestamp: '2026-12-24T12:00:00Z',
      },
      3
    );
  }
  assert.equal(list.length, 3);
  assert.equal(list[0].id, 's-4');
  assert.equal(list[0].durationMs, 442);
  assert.equal(list[0].firstByteMs, 121);
});

test('computePercentile computes p50 and p95 accurately', () => {
  assert.equal(computePercentile([], 50), null);
  assert.equal(computePercentile([200], 95), 200);
  assert.equal(computePercentile([100, 300, 200, 400, 500], 50), 300);
  assert.equal(computePercentile([100, 200, 300, 400, 500], 95), 480);
});

test('computeStageMetrics calculates averages, TTFA, and TTS real-time multiplier', () => {
  const samples: LatencySample[] = [
    {
      id: 't2',
      stage: 'tts',
      source: 'tts-stream',
      durationMs: 1000,
      firstByteMs: 500,
      audioDurationMs: 3000,
      chunks: 20,
      provider: 'gemini-3.8-flash-tts',
      timestamp: '2026-12-24T12:01:00Z',
    },
    {
      id: 't1',
      stage: 'tts',
      source: 'tts-stream',
      durationMs: 1200,
      firstByteMs: 700,
      audioDurationMs: 2400,
      chunks: 18,
      provider: 'gemini-3.8-flash-tts',
      timestamp: '2026-12-24T12:00:00Z',
    },
  ];
  const m = computeStageMetrics(samples, 'tts');
  assert.equal(m.count, 2);
  assert.equal(m.latestMs, 1000);
  assert.equal(m.latestFirstByteMs, 500);
  assert.equal(m.avgMs, 1100);
  assert.equal(m.avgFirstByteMs, 600);
  assert.equal(m.minMs, 1000);
  assert.equal(m.realtimeFactor, 2.5);
  assert.equal(m.throughputLabel, '20.0 chunks/s · 3.0x RT');
});

test('computePipelineBreakdown calculates proportional stage percentages and turn estimate', () => {
  const samples: LatencySample[] = [
    {
      id: '1',
      stage: 'stt',
      source: 'transcribe-api',
      durationMs: 300,
      provider: 'gemini-3.5-transcribe',
      timestamp: '2026-12-24T12:00:00Z',
    },
    {
      id: '2',
      stage: 'llm',
      source: 'voice-turn',
      durationMs: 1400,
      firstByteMs: 500,
      tokensOrWords: 21,
      provider: 'gemini-3.5-flash-lite',
      timestamp: '2026-12-24T12:00:01Z',
    },
    {
      id: '3',
      stage: 'tts',
      source: 'tts-stream',
      durationMs: 900,
      firstByteMs: 200,
      audioDurationMs: 2700,
      chunks: 18,
      provider: 'gemini-3.8-flash-tts',
      timestamp: '2026-12-24T12:00:02Z',
    },
  ];
  const b = computePipelineBreakdown(samples);
  assert.equal(b.estimatedTurnMs, 1000);
  assert.deepEqual(b.shares, { sttPct: 30, llmPct: 50, ttsPct: 20 });
  assert.equal(b.llm.throughputLabel, '15.0 words/s');
});

test('formatLatencyMs and createTinySilentWavBase64 format cleanly', () => {
  assert.equal(formatLatencyMs(null), '—');
  assert.equal(formatLatencyMs(482), '482 ms');
  assert.equal(formatLatencyMs(1450), '1.45 s');
  const b64 = createTinySilentWavBase64(100, 16000);
  const raw = Buffer.from(b64, 'base64');
  assert.equal(raw.toString('ascii', 0, 4), 'RIFF');
  assert.equal(raw.toString('ascii', 8, 12), 'WAVE');
  assert.equal(raw.length, 44 + 1600 * 2);
});
