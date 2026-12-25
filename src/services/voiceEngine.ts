import type { AccentPreference, MaxVoiceId, ProficiencyLevel, VoiceQualityMode } from '../types';
import type { VoiceTurnStreamResult } from './api';
import { latencyStore } from './latencyStore';

type PlaybackState = {
  playing: boolean;
  text: string | null;
  loading: boolean;
  provider: string | null;
  error: string | null;
  lastTtfaMs: number | null;
};

type PlaybackListener = (state: PlaybackState) => void;

function decodeBase64Pcm16ToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const samples = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i += 1) {
    samples[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return samples;
}

class MaxVoiceEngine {
  private audioCtx: AudioContext | null = null;
  private activeSources: AudioBufferSourceNode[] = [];
  private nextStartTime = 0;
  private pcmCache = new Map<string, { chunks: Float32Array<ArrayBuffer>[]; provider: string }>();
  private listeners = new Set<PlaybackListener>();
  private currentAbort: AbortController | null = null;
  private sessionSeq = 0;
  private state: PlaybackState = {
    playing: false,
    text: null,
    loading: false,
    provider: null,
    error: null,
    lastTtfaMs: null,
  };

  subscribe(listener: PlaybackListener): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(partial: Partial<PlaybackState>) {
    this.state = { ...this.state, ...partial };
    this.listeners.forEach((fn) => fn(this.state));
  }

  private ensureAudioContext(): AudioContext {
    if (!this.audioCtx || this.audioCtx.state === 'closed') {
      this.audioCtx = new AudioContext({ sampleRate: 24000 });
    }
    if (this.audioCtx.state === 'suspended') {
      void this.audioCtx.resume().catch(() => {});
    }
    return this.audioCtx;
  }

  stop() {
    this.sessionSeq += 1;
    if (this.currentAbort) {
      this.currentAbort.abort();
      this.currentAbort = null;
    }
    for (const src of this.activeSources) {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped
      }
    }
    this.activeSources = [];
    if (this.audioCtx && this.audioCtx.state !== 'closed') {
      this.nextStartTime = this.audioCtx.currentTime;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.emit({ playing: false, loading: false, text: null });
  }

  private scheduleChunk(ctx: AudioContext, samples: Float32Array<ArrayBuffer>, sampleRate = 24000, onAllDone?: () => void) {
    if (samples.length === 0) return;
    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    // Play at native natural pitch & speed — pacing is controlled cleanly by Gemini TTS metadata!
    source.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime + 0.03, this.nextStartTime);
    source.start(startAt);
    this.nextStartTime = startAt + buffer.duration;
    this.activeSources.push(source);

    source.onended = () => {
      this.activeSources = this.activeSources.filter((s) => s !== source);
      if (this.activeSources.length === 0 && onAllDone) {
        onAllDone();
      }
    };
  }

  async speak(
    text: string,
    opts: {
      voice: MaxVoiceId;
      accent: AccentPreference;
      speakingSpeed: number;
      qualityMode?: VoiceQualityMode;
      style?: string;
    }
  ): Promise<{ ok: boolean; provider: string; ttfaMs?: number; error?: string }> {
    const cleanText = text.trim();
    if (!cleanText) return { ok: false, provider: 'none', error: 'Empty text.' };

    this.stop();
    const mySeq = this.sessionSeq;
    const qualityMode = opts.qualityMode || 'fast';
    const cacheKey = `${qualityMode}:${opts.voice}:${opts.accent}:${Math.round(opts.speakingSpeed * 100)}:${opts.style || ''}:${cleanText}`;
    this.emit({ loading: true, playing: false, text: cleanText, error: null });

    const cached = this.pcmCache.get(cacheKey);
    if (cached && cached.chunks.length > 0) {
      const ctx = this.ensureAudioContext();
      this.nextStartTime = ctx.currentTime + 0.02;
      return await new Promise((resolve) => {
        let finished = false;
        const onAllDone = () => {
          if (finished || mySeq !== this.sessionSeq) return;
          finished = true;
          this.emit({ loading: false, playing: false, text: null, provider: cached.provider });
          resolve({ ok: true, provider: cached.provider, ttfaMs: 1 });
        };
        this.emit({ loading: false, playing: true, text: cleanText, provider: cached.provider, lastTtfaMs: 1, error: null });
        for (const chunk of cached.chunks) {
          this.scheduleChunk(ctx, chunk, 24000, onAllDone);
        }
      });
    }

    const abort = new AbortController();
    this.currentAbort = abort;
    const clientT0 = performance.now();

    try {
      const res = await fetch('/api/max/tts/stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text: cleanText,
          voice: opts.voice,
          accent: opts.accent,
          speakingSpeed: opts.speakingSpeed,
          qualityMode,
          style: opts.style,
        }),
        signal: abort.signal,
      });

      if (!res.ok || !res.body) {
        let msg = `Speech request failed (${res.status}).`;
        try {
          const data = (await res.json()) as { error?: string };
          if (data.error) msg = data.error;
        } catch {
          // Ignore
        }
        throw new Error(msg);
      }

      const ctx = this.ensureAudioContext();
      this.nextStartTime = ctx.currentTime + 0.03;

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let lineBuffer = '';
      let streamDone = false;
      let provider = qualityMode === 'studio' ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts';
      let firstAudioMs: number | undefined;
      const storedChunks: Float32Array<ArrayBuffer>[] = [];

      let resolvePlayback!: (val: { ok: boolean; provider: string; ttfaMs?: number; error?: string }) => void;
      const playbackPromise = new Promise<{ ok: boolean; provider: string; ttfaMs?: number; error?: string }>((resP) => {
        resolvePlayback = resP;
      });

      const maybeFinish = () => {
        if (streamDone && this.activeSources.length === 0 && mySeq === this.sessionSeq) {
          this.emit({ loading: false, playing: false, text: null, provider });
          resolvePlayback({ ok: storedChunks.length > 0, provider, ttfaMs: firstAudioMs });
        }
      };

      let totalSamples = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done || mySeq !== this.sessionSeq) break;
        lineBuffer += decoder.decode(value, { stream: true });
        const lines = lineBuffer.split('\n');
        lineBuffer = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          const evt = JSON.parse(line) as {
            type: 'audio' | 'done' | 'error';
            data?: string;
            sampleRate?: number;
            provider?: string;
            ttfaMs?: number;
            audioDurationMs?: number;
            error?: string;
          };
          if (evt.type === 'error') {
            throw new Error(evt.error || 'Voice streaming error.');
          } else if (evt.type === 'audio' && evt.data) {
            if (evt.provider) provider = evt.provider;
            const samples = decodeBase64Pcm16ToFloat32(evt.data);
            totalSamples += samples.length;
            storedChunks.push(samples);
            if (firstAudioMs === undefined) {
              firstAudioMs = Math.round(performance.now() - clientT0);
              this.emit({ loading: false, playing: true, text: cleanText, provider, lastTtfaMs: firstAudioMs, error: null });
            }
            this.scheduleChunk(ctx, samples, evt.sampleRate || 24000, maybeFinish);
          } else if (evt.type === 'done') {
            if (evt.provider) provider = evt.provider;
          }
        }
      }

      if (mySeq !== this.sessionSeq) {
        return { ok: false, provider, error: 'Interrupted' };
      }

      if (storedChunks.length > 0) {
        const streamTotalMs = Math.round(performance.now() - clientT0);
        const audioDurationMs = Math.round((totalSamples / 24000) * 1000);
        latencyStore.record({
          stage: 'tts',
          source: 'tts-stream',
          durationMs: streamTotalMs,
          firstByteMs: firstAudioMs,
          audioDurationMs,
          chunks: storedChunks.length,
          provider,
        });
        if (this.pcmCache.size > 30) {
          const oldest = this.pcmCache.keys().next().value;
          if (oldest) this.pcmCache.delete(oldest);
        }
        this.pcmCache.set(cacheKey, { chunks: storedChunks, provider });
      }

      streamDone = true;
      maybeFinish();
      return await playbackPromise;
    } catch (err) {
      if (mySeq !== this.sessionSeq || (err instanceof DOMException && err.name === 'AbortError')) {
        return { ok: false, provider: 'interrupted', error: 'Interrupted' };
      }
      const message = err instanceof Error ? err.message : String(err);
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        return await this.speakBrowserFallback(cleanText, opts.accent, opts.speakingSpeed, message, mySeq);
      }
      this.emit({ loading: false, playing: false, text: null, error: message, provider: 'unavailable' });
      return { ok: false, provider: 'unavailable', error: message };
    } finally {
      if (this.currentAbort === abort) {
        this.currentAbort = null;
      }
    }
  }

  /**
   * End-to-end streaming voice turn: streams AI reply tokens AND immediately plays
   * sentence-chunked streaming PCM TTS as soon as the first sentence arrives.
   */
  async streamVoiceTurn(
    payload: {
      messages: Array<{ role: 'user' | 'max'; text: string }>;
      level: ProficiencyLevel;
      accent: AccentPreference;
      voice: MaxVoiceId;
      speakingSpeed: number;
      qualityMode?: VoiceQualityMode;
      learnerName?: string;
      topic?: string;
      roleplay?: { title: string; maxRole: string; scenario: string } | null;
    },
    callbacks: {
      onTextDelta?: (fullText: string) => void;
      onFirstAudio?: (ttfaMs: number) => void;
    }
  ): Promise<VoiceTurnStreamResult> {
    this.stop();
    const mySeq = this.sessionSeq;
    const abort = new AbortController();
    this.currentAbort = abort;
    const t0 = performance.now();

    this.emit({ loading: true, playing: false, text: null, error: null });

    try {
      const res = await fetch('/api/max/voice-turn-stream', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: abort.signal,
      });

      if (!res.ok || !res.body) {
        let msg = `Voice turn failed (${res.status}).`;
        try {
          const data = (await res.json()) as { error?: string };
          if (data.error) msg = data.error;
        } catch {
          // Ignore
        }
        throw new Error(msg);
      }

      const ctx = this.ensureAudioContext();
      this.nextStartTime = ctx.currentTime + 0.03;

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let lineBuffer = '';
      let reply = '';
      let ttftMs = 0;
      let llmTotalMs = 0;
      let ttsTtfaMs = 0;
      let ttsTotalMs = 0;
      let audioDurationMs = 0;
      let ttfaMs = 0;
      let chunks = 0;
      let decodedSamples = 0;
      let firstAudioClientMs = 0;
      let chatModel = 'gemini-3.5-flash-lite';
      let ttsModel = payload.qualityMode === 'studio' ? 'gemini-3.8-flash-tts' : 'gemini-3.8-flash-lite-tts';
      let streamDone = false;

      let resolveAllAudio!: () => void;
      const allAudioPromise = new Promise<void>((r) => {
        resolveAllAudio = r;
      });

      const maybeFinish = () => {
        if (streamDone && this.activeSources.length === 0) {
          if (mySeq === this.sessionSeq) {
            this.emit({ loading: false, playing: false, text: null, provider: ttsModel });
          }
          resolveAllAudio();
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done || mySeq !== this.sessionSeq) break;
        lineBuffer += decoder.decode(value, { stream: true });
        const lines = lineBuffer.split('\n');
        lineBuffer = lines.pop() || '';

        for (const rawLine of lines) {
          const line = rawLine.trim();
          if (!line) continue;
          const evt = JSON.parse(line) as {
            type: 'text' | 'audio' | 'tts_fallback' | 'done' | 'error';
            delta?: string;
            data?: string;
            sampleRate?: number;
            provider?: string;
            reply?: string;
            ttftMs?: number;
            llmTotalMs?: number;
            ttsTtfaMs?: number;
            ttsTotalMs?: number;
            ttfaMs?: number;
            totalMs?: number;
            chunks?: number;
            audioDurationMs?: number;
            chatModel?: string;
            ttsModel?: string;
            error?: string;
          };
          if (evt.type === 'error') {
            throw new Error(evt.error || 'Voice turn stream failed.');
          } else if (evt.type === 'text' && evt.delta) {
            if (!ttftMs) ttftMs = Math.round(performance.now() - t0);
            reply += evt.delta;
            callbacks.onTextDelta?.(reply);
          } else if (evt.type === 'audio' && evt.data) {
            chunks += 1;
            if (evt.provider) ttsModel = evt.provider;
            if (!ttfaMs) {
              firstAudioClientMs = Math.round(performance.now() - t0);
              ttfaMs = firstAudioClientMs;
              this.emit({ loading: false, playing: true, text: reply, provider: ttsModel, lastTtfaMs: ttfaMs, error: null });
              callbacks.onFirstAudio?.(ttfaMs);
            }
            const samples = decodeBase64Pcm16ToFloat32(evt.data);
            decodedSamples += samples.length;
            this.scheduleChunk(ctx, samples, evt.sampleRate || 24000, maybeFinish);
          } else if (evt.type === 'tts_fallback') {
            ttsModel = 'browser-tts-fallback';
          } else if (evt.type === 'done') {
            if (evt.reply) reply = evt.reply;
            if (evt.chatModel) chatModel = evt.chatModel;
            if (evt.ttsModel) ttsModel = evt.ttsModel;
            if (evt.ttftMs) ttftMs = evt.ttftMs;
            if (evt.llmTotalMs) llmTotalMs = evt.llmTotalMs;
            if (evt.ttsTtfaMs) ttsTtfaMs = evt.ttsTtfaMs;
            if (evt.ttsTotalMs) ttsTotalMs = evt.ttsTotalMs;
            if (evt.audioDurationMs) audioDurationMs = evt.audioDurationMs;
          }
        }
      }

      const streamCompletedAtMs = Math.round(performance.now() - t0);
      streamDone = true;
      maybeFinish();
      await allAudioPromise;

      const words = reply.trim() ? reply.trim().split(/\s+/).filter(Boolean).length : 0;
      const effectiveLlmTotal = llmTotalMs || ttftMs || streamCompletedAtMs;
      if (reply.trim()) {
        latencyStore.record({
          stage: 'llm',
          source: 'voice-turn',
          durationMs: effectiveLlmTotal,
          firstByteMs: ttftMs || effectiveLlmTotal,
          tokensOrWords: words,
          provider: chatModel,
        });
      }

      const computedAudioDuration = audioDurationMs || Math.round((decodedSamples / 24000) * 1000);
      const effectiveTtsTotal = ttsTotalMs || Math.max(0, streamCompletedAtMs - effectiveLlmTotal);
      const effectiveTtsTtfa = ttsTtfaMs || Math.max(0, (firstAudioClientMs || ttfaMs) - effectiveLlmTotal);
      if (chunks > 0) {
        latencyStore.record({
          stage: 'tts',
          source: 'voice-turn',
          durationMs: effectiveTtsTotal || effectiveTtsTtfa || streamCompletedAtMs,
          firstByteMs: effectiveTtsTtfa || ttfaMs,
          audioDurationMs: computedAudioDuration,
          chunks,
          provider: ttsModel,
        });
      }

      if (chunks === 0 && reply.trim() && mySeq === this.sessionSeq) {
        ttsModel = 'browser-tts-fallback';
        await this.speakBrowserFallback(reply.trim(), payload.accent, payload.speakingSpeed, 'TTS rate limit', mySeq);
      }

      return {
        reply: reply.trim(),
        ttftMs,
        llmTotalMs,
        ttsTtfaMs: effectiveTtsTtfa,
        ttsTotalMs: effectiveTtsTotal,
        ttfaMs,
        totalMs: streamCompletedAtMs,
        chunks,
        audioDurationMs: computedAudioDuration,
        chatModel,
        ttsModel,
      };
    } catch (err) {
      if (mySeq !== this.sessionSeq || (err instanceof DOMException && err.name === 'AbortError')) {
        return {
          reply: '',
          ttftMs: 0,
          ttfaMs: 0,
          totalMs: 0,
          chunks: 0,
          chatModel: 'gemini-helium',
          ttsModel: 'interrupted',
        };
      }
      const message = err instanceof Error ? err.message : String(err);
      this.emit({ loading: false, playing: false, text: null, error: message, provider: 'unavailable' });
      throw err;
    } finally {
      if (this.currentAbort === abort) {
        this.currentAbort = null;
      }
    }
  }

  private speakBrowserFallback(
    text: string,
    accent: AccentPreference,
    speed: number,
    upstreamError: string,
    mySeq: number
  ): Promise<{ ok: boolean; provider: string; error?: string }> {
    return new Promise((resolve) => {
      try {
        const utterance = new SpeechSynthesisUtterance(text);
        const targetLang =
          accent === 'british' ? 'en-GB' : accent === 'australian' ? 'en-AU' : accent === 'indian' ? 'en-IN' : 'en-US';
        utterance.lang = targetLang;
        utterance.rate = Math.min(1.2, Math.max(0.8, speed || 1));
        utterance.pitch = 0.96;

        const voices = window.speechSynthesis.getVoices();
        const preferred =
          voices.find((v) => v.lang.startsWith(targetLang) && /male|david|daniel|alex|google uk english male|mark|matthew/i.test(v.name)) ||
          voices.find((v) => v.lang.startsWith('en'));
        if (preferred) utterance.voice = preferred;

        utterance.onstart = () => {
          if (mySeq !== this.sessionSeq) return;
          this.emit({
            loading: false,
            playing: true,
            text,
            provider: 'browser-tts-fallback',
            error: upstreamError.includes('not configured') ? null : upstreamError,
          });
        };
        utterance.onend = () => {
          if (mySeq === this.sessionSeq) {
            this.emit({ loading: false, playing: false, text: null, provider: 'browser-tts-fallback' });
          }
          resolve({ ok: true, provider: 'browser-tts-fallback' });
        };
        utterance.onerror = () => {
          if (mySeq === this.sessionSeq) {
            this.emit({ loading: false, playing: false, text: null, error: upstreamError, provider: 'unavailable' });
          }
          resolve({ ok: false, provider: 'unavailable', error: upstreamError });
        };
        window.speechSynthesis.speak(utterance);
      } catch {
        this.emit({ loading: false, playing: false, text: null, error: upstreamError, provider: 'unavailable' });
        resolve({ ok: false, provider: 'unavailable', error: upstreamError });
      }
    });
  }
}

export const maxVoiceEngine = new MaxVoiceEngine();
