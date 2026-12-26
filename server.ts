import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import { extractSafeJson, formatApiError, sendMissingKeyError } from './server/utils/apiResponses.js';
import { buildMaxSystemInstruction, buildNaturalVoiceStyle, getSafeLanguageCode, getSafeVoice, sanitizeString } from './server/utils/maxPrompt.js';
import { encodePcmChunksToWavBase64 } from './server/utils/audio.js';
import { dedupeModels, isModelInCooldown, isQuotaOrTransientError, markModelRateLimited, orderCandidatesWithCooldown } from './server/utils/modelFallback.js';
import { attachLiveVoiceWebSocket } from './server/websocket/liveVoice.js';
import {
  registerStatusRoutes,
  registerChatRoutes,
  registerTtsRoutes,
  registerSessionRoutes,
  registerSpeechRoutes,
  registerAnalysisRoutes,
} from './server/routes/index.js';

import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import {
  GoogleGenAI,
  Modality,
  type LiveServerMessage,
} from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const CHAT_MODEL = process.env.GEMINI_CHAT_MODEL || 'gemini-helium';
const VOICE_CHAT_MODEL = process.env.GEMINI_VOICE_CHAT_MODEL || 'gemini-3.5-flash-lite';
const TTS_FAST_MODEL = process.env.GEMINI_TTS_MODEL || 'gemini-3.8-flash-lite-tts';
const TTS_STUDIO_MODEL = process.env.GEMINI_TTS_STUDIO_MODEL || 'gemini-3.8-flash-tts';
const TRANSCRIBE_MODEL = process.env.GEMINI_TRANSCRIBE_MODEL || 'gemini-3.5-transcribe';
const LIVE_MODEL = process.env.GEMINI_LIVE_MODEL || 'gemini-4-live';

function getTtsModel(qualityMode: unknown): string {
  return qualityMode === 'studio' ? TTS_STUDIO_MODEL : TTS_FAST_MODEL;
}

const hasApiKey = () => Boolean(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim().length > 0);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
    retryOptions: { attempts: 1 },
  },
});

const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: {
    headers: { 'User-Agent': 'aistudio-build' },
    retryOptions: { attempts: 1 },
  },
});

const CHAT_FALLBACK_MODELS = dedupeModels([
  process.env.GEMINI_CHAT_MODEL || '',
  'gemini-3.5-flash-lite',
  'gemini-3.5-flash',
  CHAT_MODEL,
]);
const FAST_TEXT_FALLBACK_MODELS = dedupeModels([VOICE_CHAT_MODEL, 'gemini-3.5-flash', CHAT_MODEL]);
const TRANSCRIBE_FALLBACK_MODELS = dedupeModels([TRANSCRIBE_MODEL, 'gemini-3.5-flash-lite', 'gemini-3.5-flash']);

async function runTextInteractionWithFallback(
  candidates: string[],
  buildParams: (model: string) => Parameters<typeof ai.interactions.create>[0],
  client: GoogleGenAI = ai,
  timeoutMs = 15_000
) {
  const ordered = orderCandidatesWithCooldown(candidates);
  let lastError: unknown;

  for (const model of ordered) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const reqPromise = client.interactions.create({
        ...buildParams(model),
        stream: false,
      });
      reqPromise.catch(() => {});
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(Object.assign(new Error(`Model ${model} timed out after ${timeoutMs}ms`), { status: 503 })),
          timeoutMs
        );
      });
      const interaction = (await Promise.race([reqPromise, timeoutPromise]).finally(() => {
        if (timer) clearTimeout(timer);
      })) as Awaited<ReturnType<typeof ai.interactions.create>> & { output_text?: string };
      return { interaction, model };
    } catch (err) {
      if (timer) clearTimeout(timer);
      lastError = err;
      const msg = err instanceof Error ? err.message : String(err);
      if (isQuotaOrTransientError(err) || msg.includes('timed out')) {
        markModelRateLimited(model, msg);
        console.warn(`[gemini-fallback] Model ${model} unavailable (${msg.slice(0, 100)}), trying next fallback...`);
        continue;
      }
      throw err;
    }
  }
  throw lastError;
}



async function streamReadAloudViaGeminiLive(opts: {
  text: string;
  voice: string;
  speakingSpeed: number;
  style?: string;
  isAborted: () => boolean;
  onChunk: (base64Pcm24k: string) => void;
}): Promise<number> {
  const paceNote =
    opts.speakingSpeed <= 0.86
      ? 'Speak slowly and very clearly with crisp syllables and natural pauses.'
      : opts.speakingSpeed >= 1.15
        ? 'Speak at a brisk, lively natural pace.'
        : 'Speak at a natural, warm conversational pace.';

  return await new Promise<number>((resolve, reject) => {
    let settled = false;
    let chunks = 0;
    let liveSession: { sendClientContent: (arg: unknown) => void; close: () => void } | null = null;
    const timer = setTimeout(() => {
      finish(chunks > 0 ? undefined : new Error('Gemini Live audio fallback timed out.'));
    }, 28_000);

    const finish = (err?: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        liveSession?.close();
      } catch {
        // Ignore close errors
      }
      if (err) reject(err);
      else resolve(chunks);
    };

    liveAi.live
      .connect({
        model: LIVE_MODEL,
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: opts.voice },
            },
          },
          systemInstruction: {
            parts: [
              {
                text: `You are Max, a warm male English tutor performing a read-aloud recording. Read ONLY the exact text provided by the user, word for word, with zero greeting, zero commentary, and zero follow-up questions. ${paceNote} ${opts.style || ''}`.trim(),
              },
            ],
          },
        },
        callbacks: {
          onmessage: (msg: LiveServerMessage) => {
            if (opts.isAborted()) {
              finish();
              return;
            }
            const parts = msg.serverContent?.modelTurn?.parts || [];
            for (const part of parts) {
              const inline = part.inlineData;
              if (inline?.data && (!inline.mimeType || inline.mimeType.includes('audio'))) {
                chunks += 1;
                opts.onChunk(inline.data);
              }
            }
            if (msg.serverContent?.turnComplete) {
              finish();
            }
          },
          onerror: (err: unknown) => {
            finish(err instanceof Error ? err : new Error('Gemini Live audio stream error.'));
          },
          onclose: () => {
            finish();
          },
        },
      })
      .then((session) => {
        if (settled || opts.isAborted()) {
          try {
            session.close();
          } catch {
            // Ignore
          }
          finish();
          return;
        }
        liveSession = session as unknown as { sendClientContent: (arg: unknown) => void; close: () => void };
        liveSession.sendClientContent({
          turns: [{ role: 'user', parts: [{ text: `Read this exact text aloud:\n\n${opts.text}` }] }],
          turnComplete: true,
        });
      })
      .catch((err) => finish(err));
  });
}

const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Helper for unary TTS with automatic fallback across TTS models and Gemini Live
async function synthesizeWavWithFallback(opts: {
  text: string;
  voice: string;
  language: string;
  speed: number;
  preferredModel: string;
  style: string;
  customStyle?: string;
}): Promise<{ audioBase64: string; mimeType: string; provider: string }> {
  const altModel = opts.preferredModel === TTS_FAST_MODEL ? TTS_STUDIO_MODEL : TTS_FAST_MODEL;
  const ttsCandidates = dedupeModels([opts.preferredModel, altModel]).filter((m) => !isModelInCooldown(m));

  for (const model of ttsCandidates) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const reqPromise = audioAi.interactions.create({
        model,
        input: [
          {
            type: 'text',
            text: opts.text,
            annotations: [{ type: 'speech_metadata', style: opts.style }],
          },
        ],
        response_format: { type: 'audio' },
        generation_config: {
          speech_config: [{ language: opts.language, voice: opts.voice }],
        },
        store: false,
      });
      reqPromise.catch(() => {});
      const timeoutPromise = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error(`TTS ${model} connect timeout`), { status: 503 })), 7_000);
      });
      const interaction = await Promise.race([reqPromise, timeoutPromise]).finally(() => {
        if (timer) clearTimeout(timer);
      });

      const audio = interaction.output_audio;
      if (audio?.data) {
        return {
          audioBase64: audio.data,
          mimeType: audio.mime_type || 'audio/wav',
          provider: model,
        };
      }
    } catch (err) {
      if (timer) clearTimeout(timer);
      const rawMsg = err instanceof Error ? err.message : String(err);
      if (isQuotaOrTransientError(err) || rawMsg.includes('timeout')) {
        markModelRateLimited(model, rawMsg);
        console.warn(`[tts] Model ${model} unavailable, trying next TTS/Live fallback...`);
        continue;
      }
      throw err;
    }
  }

  // Fallback to Gemini Live audio generation and wrap PCM into WAV
  const pcmChunks: string[] = [];
  await streamReadAloudViaGeminiLive({
    text: opts.text,
    voice: opts.voice,
    speakingSpeed: opts.speed,
    style: opts.customStyle,
    isAborted: () => false,
    onChunk: (data) => pcmChunks.push(data),
  });
  if (pcmChunks.length === 0) {
    throw new Error('Voice synthesis returned no audio data.');
  }
  return {
    audioBase64: encodePcmChunksToWavBase64(pcmChunks, 24000),
    mimeType: 'audio/wav',
    provider: LIVE_MODEL,
  };
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '10mb' }));

// Sliding-window in-memory rate limiter for AI/voice routes (45 requests per minute per client IP)
const RATE_LIMIT_WINDOW_MS = 60_000;
const RATE_LIMIT_MAX = 45;
const rateBuckets = new Map<string, number[]>();

setInterval(() => {
  const cutoff = Date.now() - RATE_LIMIT_WINDOW_MS;
  for (const [key, stamps] of rateBuckets.entries()) {
    const fresh = stamps.filter((ts) => ts > cutoff);
    if (fresh.length === 0) rateBuckets.delete(key);
    else rateBuckets.set(key, fresh);
  }
}, RATE_LIMIT_WINDOW_MS).unref();

app.use('/api/max', (req: Request, res: Response, next) => {
  const key = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  const stamps = (rateBuckets.get(key) || []).filter((ts) => ts > cutoff);
  if (stamps.length >= RATE_LIMIT_MAX) {
    const retryAfterSec = Math.max(1, Math.ceil((stamps[0] + RATE_LIMIT_WINDOW_MS - now) / 1000));
    res.setHeader('Retry-After', String(retryAfterSec));
    res.status(429).json({
      error: `Too many requests. Please wait ${retryAfterSec} seconds and try again.`,
      code: 'RATE_LIMITED',
    });
    return;
  }
  stamps.push(now);
  rateBuckets.set(key, stamps);
  next();
});

const routeDependencies = {
  CHAT_MODEL,
  TTS_FAST_MODEL,
  TTS_STUDIO_MODEL,
  TRANSCRIBE_MODEL,
  LIVE_MODEL,
  VOICE_CHAT_MODEL,
  CHAT_FALLBACK_MODELS,
  FAST_TEXT_FALLBACK_MODELS,
  TRANSCRIBE_FALLBACK_MODELS,
  ai,
  audioAi,
  getTtsModel,
  hasApiKey,
  runTextInteractionWithFallback,
  streamReadAloudViaGeminiLive,
  encodePcmChunksToWavBase64,
  sanitizeString,
  getSafeVoice,
  getSafeLanguageCode,
  buildNaturalVoiceStyle,
  formatApiError,
  sendMissingKeyError,
  extractSafeJson,
  buildMaxSystemInstruction,
  dedupeModels,
  isModelInCooldown,
  isQuotaOrTransientError,
  markModelRateLimited,
  orderCandidatesWithCooldown,
  synthesizeWavWithFallback,
};

registerStatusRoutes(app, routeDependencies);
registerChatRoutes(app, routeDependencies);
registerTtsRoutes(app, routeDependencies);
registerSessionRoutes(app, routeDependencies);
registerSpeechRoutes(app, routeDependencies);
registerAnalysisRoutes(app, routeDependencies);


