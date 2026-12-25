import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import http from 'http';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import {
  EndSensitivity,
  GoogleGenAI,
  Modality,
  StartSensitivity,
  type LiveServerMessage,
} from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';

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

function buildNaturalVoiceStyle(speed: number, customStyle?: string): string {
  const speedGuide =
    speed && speed <= 0.85
      ? 'slightly slower, patient, very clearly articulated pace with natural pauses'
      : speed && speed >= 1.15
        ? 'natural brisk conversational pace with crisp articulation'
        : 'relaxed, natural conversational pace with gentle pauses between clauses';
  if (customStyle) {
    return `${customStyle}, ${speedGuide}`;
  }
  return `Warm, confident, friendly male English tutor speaking directly to one learner in a quiet room, ${speedGuide}, expressive human intonation, never monotone or robotic`;
}

const ALLOWED_VOICES = new Set(['Charon', 'Puck', 'Fenrir', 'Orus', 'Zephyr', 'Kore']);
const ALLOWED_LANGS = new Map<string, string>([
  ['neutral', 'en-US'],
  ['american', 'en-US'],
  ['british', 'en-GB'],
  ['australian', 'en-AU'],
  ['indian', 'en-IN'],
  ['en-US', 'en-US'],
  ['en-GB', 'en-GB'],
  ['en-AU', 'en-AU'],
  ['en-IN', 'en-IN'],
]);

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

// Per-model cooldown tracker so Free Tier RPD/RPM caps never stall or break user flows
const modelCooldownUntil = new Map<string, number>();
const isModelInCooldown = (model: string) => (modelCooldownUntil.get(model) ?? 0) > Date.now();
const markModelRateLimited = (model: string, msg = '') => {
  const lower = msg.toLowerCase();
  const isDailyLimit = lower.includes('per day') || lower.includes('daily');
  const isTimeout = lower.includes('timed out') || lower.includes('timeout');
  const cooldownMs = isDailyLimit ? 15 * 60_000 : isTimeout ? 5 * 60_000 : 45_000;
  modelCooldownUntil.set(model, Date.now() + cooldownMs);
};
const isQuotaOrTransientError = (err: unknown): boolean => {
  const status = typeof err === 'object' && err !== null && 'status' in err ? Number((err as { status: unknown }).status) : 0;
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();
  return (
    status === 429 ||
    status === 503 ||
    lower.includes('429') ||
    lower.includes('resource_exhausted') ||
    lower.includes('rate limit') ||
    lower.includes('high demand') ||
    lower.includes('unavailable') ||
    lower.includes('timeout')
  );
};

function dedupeModels(models: string[]): string[] {
  return Array.from(new Set(models.filter(Boolean)));
}

function orderCandidatesWithCooldown(candidates: string[]): string[] {
  const active = candidates.filter((m) => !isModelInCooldown(m));
  const cooled = candidates.filter((m) => isModelInCooldown(m));
  return [...active, ...cooled];
}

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
      const interaction = await Promise.race([reqPromise, timeoutPromise]).finally(() => {
        if (timer) clearTimeout(timer);
      });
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

function encodePcmChunksToWavBase64(chunksBase64: string[], sampleRate = 24000): string {
  const pcmBuffers = chunksBase64.map((b64) => Buffer.from(b64, 'base64'));
  const pcmData = Buffer.concat(pcmBuffers);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmData.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(sampleRate * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmData.length, 40);
  return Buffer.concat([header, pcmData]).toString('base64');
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

function sanitizeString(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

function getSafeVoice(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : '';
  return ALLOWED_VOICES.has(raw) ? raw : 'Charon';
}

function getSafeLanguageCode(value: unknown): string {
  const raw = typeof value === 'string' ? value.trim() : 'neutral';
  return ALLOWED_LANGS.get(raw) || 'en-US';
}

function buildMaxSystemInstruction(opts: {
  learnerName?: string;
  level?: string;
  accent?: string;
  topic?: string;
  roleplay?: { title: string; maxRole: string; scenario: string } | null;
  memoryNotes?: string[];
  recentContext?: string;
  voiceCallMode?: boolean;
}): string {
  const level = opts.level || 'intermediate';
  const levelGuide =
    level === 'beginner'
      ? 'CEFR A1–A2 (Beginner). Use short, clear sentences (6–12 words each), simple everyday vocabulary, and gentle, encouraging tone. Speak slowly and clearly. Explain any slightly harder word simply.'
      : level === 'advanced'
        ? 'CEFR C1–C2 (Advanced). Use rich, nuanced native-level phrasing, idiomatic expressions where fitting, sophisticated vocabulary, and thoughtful follow-up questions that challenge fluency, precision, and critical thinking.'
        : 'CEFR B1–B2 (Intermediate). Use natural, conversational everyday English at a moderate pace, building longer ideas, storytelling, opinions, and organically introducing useful natural phrases.';

  const parts: string[] = [
    'You are Max, a warm, friendly, intelligent, patient, confident male AI English tutor and speaking partner.',
    'Speak like a real, supportive human conversation partner—never robotic, never lecturing, never overly formal.',
    `The learner's name is ${opts.learnerName ? opts.learnerName : 'a dedicated learner'}.`,
    `Proficiency level: ${level}. ${levelGuide}`,
    `Accent style: ${opts.accent === 'british' ? 'Clear British-leaning international English' : opts.accent === 'australian' ? 'Clear Australian-leaning international English' : opts.accent === 'indian' ? 'Clear Indian-neutral international English' : 'Neutral international English'}.`,
    'Correct only important grammar or phrasing mistakes politely and concisely without interrupting after every tiny slip. Celebrate natural phrasing and progress.',
  ];

  if (opts.roleplay) {
    parts.push(
      `ACTIVE ROLEPLAY: "${opts.roleplay.title}". Your role is: ${opts.roleplay.maxRole}. Scenario: ${opts.roleplay.scenario}. Stay fully in character while keeping the conversation helpful and engaging.`
    );
  } else if (opts.topic) {
    parts.push(`CURRENT PRACTICE TOPIC: ${opts.topic}. Ask one natural open-ended question at a time to keep the learner speaking.`);
  }

  if (opts.memoryNotes && opts.memoryNotes.length > 0) {
    parts.push(`Relevant learner context from past sessions: ${opts.memoryNotes.slice(0, 6).join('; ')}.`);
  }

  if (opts.recentContext) {
    parts.push(
      `ONGOING CONVERSATION CONTEXT (the learner just switched from text chat into this live voice call—continue naturally from where you left off without restarting):\n${opts.recentContext}`
    );
  }

  if (opts.voiceCallMode) {
    parts.push(
      'This is a REAL-TIME VOICE CALL. Respond immediately and naturally in 1–2 concise spoken sentences (max 35 words unless asked for detail). Use plain conversational English with natural contractions (I\'m, you\'ll, that\'s), NO markdown, NO bullet points, NO emojis, and NO stage directions. End with one short engaging question or prompt.'
    );
  }

  return parts.join('\n');
}

function sendMissingKeyError(res: Response) {
  res.status(503).json({
    error: 'Gemini API key is not configured yet. Please add GEMINI_API_KEY in Settings > Secrets to enable Max AI responses and voice generation.',
    code: 'MISSING_API_KEY',
  });
}

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes('API_KEY_INVALID') || raw.includes('PERMISSION_DENIED') || raw.includes('403')) {
    return {
      status: 403,
      message: 'API key was rejected or lacks permission. Please verify GEMINI_API_KEY in Settings > Secrets.',
    };
  }
  if (raw.includes('RESOURCE_EXHAUSTED') || raw.includes('429')) {
    return {
      status: 429,
      message: 'Rate limit or quota reached. Please wait a moment and try again.',
    };
  }
  return {
    status: 500,
    message: raw.length > 260 ? `${raw.slice(0, 260)}...` : raw || 'Unexpected server error.',
  };
}

function extractSafeJson<T>(rawText: string | undefined, fallback: T): T {
  if (!rawText) return fallback;
  const trimmed = rawText.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const start = trimmed.indexOf('{');
    const end = trimmed.lastIndexOf('}');
    if (start >= 0 && end > start) {
      try {
        return JSON.parse(trimmed.slice(start, end + 1)) as T;
      } catch {
        return fallback;
      }
    }
    return fallback;
  }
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

// Health & voice configuration status
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({
    ok: true,
    geminiConfigured: hasApiKey(),
    providers: {
      chat: CHAT_MODEL,
      tts: TTS_FAST_MODEL,
      ttsStudio: TTS_STUDIO_MODEL,
      transcribe: TRANSCRIBE_MODEL,
      live: LIVE_MODEL,
    },
    streamingTts: true,
    defaultVoice: 'Charon',
  });
});

app.get('/api/max/voice-status', (_req: Request, res: Response) => {
  res.json({
    configured: hasApiKey(),
    engine: TTS_FAST_MODEL,
    studioEngine: TTS_STUDIO_MODEL,
    liveEngine: LIVE_MODEL,
    streamingTts: true,
    defaultVoice: 'Charon',
    availableVoices: [
      { id: 'Charon', label: 'Charon', description: 'Warm, calm, confident male voice (Default Max)' },
      { id: 'Puck', label: 'Puck', description: 'Bright, upbeat, conversational male voice' },
      { id: 'Fenrir', label: 'Fenrir', description: 'Grounded, resonant, steady male voice' },
    ],
  });
});

// Chat with Max (structured JSON reply with gentle grammar correction + vocabulary suggestions)
app.post('/api/max/chat', async (req: Request, res: Response) => {
  if (!hasApiKey()) return sendMissingKeyError(res);

  try {
    const body = req.body ?? {};
    const rawMessages = Array.isArray(body.messages) ? body.messages : [];
    const messages = rawMessages
      .slice(-20)
      .map((m: { role?: unknown; text?: unknown }) => ({
        role: m.role === 'max' || m.role === 'assistant' ? 'assistant' : 'user',
        text: sanitizeString(m.text, 2000),
      }))
      .filter((m: { text: string }) => m.text.length > 0);

    if (messages.length === 0) {
      res.status(400).json({ error: 'Please include at least one message.' });
      return;
    }

    const level = ['beginner', 'intermediate', 'advanced'].includes(body.level) ? body.level : 'intermediate';
    const accent = sanitizeString(body.accent, 24) || 'neutral';
    const topic = sanitizeString(body.topic, 140);
    const learnerName = sanitizeString(body.learnerName, 60);
    const memoryNotes = Array.isArray(body.memoryNotes)
      ? body.memoryNotes.map((n: unknown) => sanitizeString(n, 160)).filter(Boolean)
      : [];

    const roleplay =
      body.roleplay && typeof body.roleplay === 'object'
        ? {
            title: sanitizeString(body.roleplay.title, 100),
            maxRole: sanitizeString(body.roleplay.maxRole, 120),
            scenario: sanitizeString(body.roleplay.scenario, 400),
          }
        : null;

    const systemInstruction = `${buildMaxSystemInstruction({
      learnerName,
      level,
      accent,
      topic: topic || undefined,
      roleplay,
      memoryNotes,
    })}

Respond strictly as JSON matching the schema:
- "reply": Your warm, natural conversational response to the learner (2-4 sentences, plain text, no markdown).
- "correction": If the learner's latest message contains a genuine grammar, tense, preposition, or phrasing mistake, provide { "original", "corrected", "explanation", "naturalAlternative" }. Otherwise set "correction" to null.
- "suggestedWords": Include 0 to 2 genuinely useful vocabulary words or natural phrases that fit this conversation, each with { "word", "meaning", "example", "synonyms", "difficulty" }.
- "followUpHint": A short 4-8 word optional prompt showing one way the learner could reply.`;

    const transcriptText = messages
      .map((m: { role: string; text: string }) => `${m.role === 'assistant' ? 'Max' : learnerName || 'Learner'}: ${m.text}`)
      .join('\n');

    const llmT0 = Date.now();
    const { interaction, model: usedModel } = await runTextInteractionWithFallback(
      CHAT_FALLBACK_MODELS,
      (model) => ({
        model,
        input: `Conversation so far:\n${transcriptText}\n\nRespond as Max to the learner's latest message.`,
        system_instruction: systemInstruction,
        generation_config: { thinking_level: 'minimal' },
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              reply: { type: 'string' },
              correction: {
                type: ['object', 'null'],
                properties: {
                  original: { type: 'string' },
                  corrected: { type: 'string' },
                  explanation: { type: 'string' },
                  naturalAlternative: { type: 'string' },
                },
                required: ['original', 'corrected', 'explanation', 'naturalAlternative'],
              },
              suggestedWords: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    word: { type: 'string' },
                    meaning: { type: 'string' },
                    example: { type: 'string' },
                    synonyms: { type: 'array', items: { type: 'string' } },
                    difficulty: { type: 'string', enum: ['beginner', 'intermediate', 'advanced'] },
                  },
                  required: ['word', 'meaning', 'example', 'synonyms', 'difficulty'],
                },
              },
              followUpHint: { type: 'string' },
            },
            required: ['reply', 'correction', 'suggestedWords', 'followUpHint'],
          },
        },
      })
    );
    const llmMs = Date.now() - llmT0;

    const parsed = extractSafeJson<{
      reply?: string;
      correction?: { original: string; corrected: string; explanation: string; naturalAlternative: string } | null;
      suggestedWords?: Array<{
        word: string;
        meaning: string;
        example: string;
        synonyms: string[];
        difficulty: 'beginner' | 'intermediate' | 'advanced';
      }>;
      followUpHint?: string;
    }>(interaction.output_text, {});

    if (!parsed.reply) {
      res.status(502).json({ error: 'Max returned an empty response. Please try sending your message again.' });
      return;
    }

    res.json({
      reply: parsed.reply,
      correction: parsed.correction ?? null,
      suggestedWords: Array.isArray(parsed.suggestedWords) ? parsed.suggestedWords.slice(0, 2) : [],
      followUpHint: parsed.followUpHint || '',
      model: usedModel,
      llmMs,
    });
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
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

// Built-in AI Voice Generation (unary WAV) for compatibility / downloads
app.post('/api/max/tts', async (req: Request, res: Response) => {
  if (!hasApiKey()) return sendMissingKeyError(res);

  try {
    const text = sanitizeString(req.body?.text, 1600);
    if (!text) {
      res.status(400).json({ error: 'Text is required for speech generation.' });
      return;
    }

    const voice = getSafeVoice(req.body?.voice);
    const language = getSafeLanguageCode(req.body?.accent);
    const speed = Number(req.body?.speakingSpeed) || 1.0;
    const customStyle = sanitizeString(req.body?.style, 140);
    const style = buildNaturalVoiceStyle(speed, customStyle || undefined);
    const preferredModel = getTtsModel(req.body?.qualityMode);

    const synth = await synthesizeWavWithFallback({
      text,
      voice,
      language,
      speed,
      preferredModel,
      style,
      customStyle: customStyle || undefined,
    });

    res.json({
      audioBase64: synth.audioBase64,
      mimeType: synth.mimeType,
      voice,
      language,
      provider: synth.provider,
    });
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// Low-latency STREAMING TTS (NDJSON of headerless 24kHz Int16 L16 PCM chunks)
app.post('/api/max/tts/stream', async (req: Request, res: Response) => {
  if (!hasApiKey()) return sendMissingKeyError(res);

  const text = sanitizeString(req.body?.text, 1600);
  if (!text) {
    res.status(400).json({ error: 'Text is required for speech streaming.' });
    return;
  }

  const voice = getSafeVoice(req.body?.voice);
  const language = getSafeLanguageCode(req.body?.accent);
  const speed = Number(req.body?.speakingSpeed) || 1.0;
  const customStyle = sanitizeString(req.body?.style, 140);
  const style = buildNaturalVoiceStyle(speed, customStyle || undefined);
  const preferredModel = getTtsModel(req.body?.qualityMode);
  const altModel = preferredModel === TTS_FAST_MODEL ? TTS_STUDIO_MODEL : TTS_FAST_MODEL;
  const ttsCandidates = dedupeModels([preferredModel, altModel]).filter((m) => !isModelInCooldown(m));

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let aborted = false;
  res.on('close', () => {
    if (!res.writableEnded) aborted = true;
  });

  const t0 = Date.now();
  let ttfaMs = 0;
  let chunkCount = 0;
  let audioBytes = 0;
  let activeProvider = preferredModel;

  const fallbackToLiveAudio = async () => {
    if (aborted) return;
    activeProvider = LIVE_MODEL;
    await streamReadAloudViaGeminiLive({
      text,
      voice,
      speakingSpeed: speed,
      style: customStyle || undefined,
      isAborted: () => aborted,
      onChunk: (data) => {
        if (aborted) return;
        if (!ttfaMs) ttfaMs = Date.now() - t0;
        chunkCount += 1;
        audioBytes += Buffer.from(data, 'base64').length;
        res.write(
          `${JSON.stringify({
            type: 'audio',
            data,
            sampleRate: 24000,
            provider: LIVE_MODEL,
            ttfaMs: chunkCount === 1 ? ttfaMs : undefined,
          })}\n`
        );
      },
    });
  };

  try {
    let streamedOk = false;
    for (const model of ttsCandidates) {
      if (aborted) break;
      activeProvider = model;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const connectPromise = audioAi.interactions.create({
          model,
          input: [
            {
              type: 'text',
              text,
              annotations: [{ type: 'speech_metadata', style }],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [{ language, voice }],
          },
          stream: true,
          store: false,
        });
        connectPromise.catch(() => {});
        const timeoutPromise = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error('TTS connect timeout'), { status: 429 })), 5000);
        });
        const stream = await Promise.race([connectPromise, timeoutPromise]).finally(() => {
          if (timer) clearTimeout(timer);
        });

        for await (const event of stream) {
          if (aborted) break;
          if (event.event_type === 'step.delta' && event.delta.type === 'audio' && event.delta.data) {
            if (!ttfaMs) ttfaMs = Date.now() - t0;
            chunkCount += 1;
            audioBytes += Buffer.from(event.delta.data, 'base64').length;
            res.write(
              `${JSON.stringify({
                type: 'audio',
                data: event.delta.data,
                sampleRate: 24000,
                provider: model,
                ttfaMs: chunkCount === 1 ? ttfaMs : undefined,
              })}\n`
            );
          }
        }
        streamedOk = chunkCount > 0 || aborted;
        if (streamedOk) break;
      } catch (ttsErr) {
        if (aborted) return;
        const rawMsg = ttsErr instanceof Error ? ttsErr.message : String(ttsErr);
        markModelRateLimited(model, rawMsg);
        console.warn(`[tts/stream] ${model} unavailable, trying fallback:`, rawMsg.slice(0, 120));
      }
    }

    if (!streamedOk && !aborted) {
      await fallbackToLiveAudio();
    }

    if (!aborted) {
      const audioDurationMs = Math.round((audioBytes / 2 / 24000) * 1000);
      res.write(
        `${JSON.stringify({
          type: 'done',
          provider: activeProvider,
          voice,
          ttfaMs,
          totalMs: Date.now() - t0,
          chunks: chunkCount,
          audioDurationMs,
        })}\n`
      );
      res.end();
    }
  } catch (err) {
    if (!aborted) {
      const { message } = formatApiError(err);
      res.write(`${JSON.stringify({ type: 'error', error: message })}\n`);
      res.end();
    }
  }
});

// Fast streaming voice-turn pipeline: AI text stream -> sentence-chunked streaming PCM TTS
app.post('/api/max/voice-turn-stream', async (req: Request, res: Response) => {
  if (!hasApiKey()) return sendMissingKeyError(res);

  const body = req.body ?? {};
  const rawMessages = Array.isArray(body.messages) ? body.messages : [];
  const messages = rawMessages
    .slice(-14)
    .map((m: { role?: unknown; text?: unknown }) => ({
      role: m.role === 'max' || m.role === 'assistant' ? 'assistant' : 'user',
      text: sanitizeString(m.text, 1200),
    }))
    .filter((m: { text: string }) => m.text.length > 0);

  if (messages.length === 0) {
    res.status(400).json({ error: 'Please include at least one message.' });
    return;
  }

  const level = ['beginner', 'intermediate', 'advanced'].includes(body.level) ? body.level : 'intermediate';
  const accent = sanitizeString(body.accent, 24) || 'neutral';
  const voice = getSafeVoice(body.voice);
  const language = getSafeLanguageCode(accent);
  const speed = Number(body.speakingSpeed) || 1.0;
  const ttsModel = getTtsModel(body.qualityMode);
  const learnerName = sanitizeString(body.learnerName, 60);
  const topic = sanitizeString(body.topic, 140);
  const roleplay =
    body.roleplay && typeof body.roleplay === 'object'
      ? {
          title: sanitizeString(body.roleplay.title, 100),
          maxRole: sanitizeString(body.roleplay.maxRole, 120),
          scenario: sanitizeString(body.roleplay.scenario, 400),
        }
      : null;

  const systemInstruction = buildMaxSystemInstruction({
    learnerName,
    level,
    accent,
    topic: topic || undefined,
    roleplay,
    voiceCallMode: true,
  });

  const transcriptText = messages
    .map((m: { role: string; text: string }) => `${m.role === 'assistant' ? 'Max' : learnerName || 'Learner'}: ${m.text}`)
    .join('\n');

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  let aborted = false;
  res.on('close', () => {
    if (!res.writableEnded) aborted = true;
  });

  const t0 = Date.now();
  let ttftMs = 0;
  let llmTotalMs = 0;
  let ttsStartAt = 0;
  let ttsTtfaMs = 0;
  let ttfaMs = 0;
  let fullReply = '';
  let chunkCount = 0;
  let audioBytes = 0;
  const style = buildNaturalVoiceStyle(speed);

  let ttsError: string | null = null;
  let ttsRateLimited = false;
  let activeTtsProvider = ttsModel;

  const streamSentenceViaLive = async (sentence: string) => {
    const clean = sentence.trim();
    if (!clean || aborted) return;
    activeTtsProvider = LIVE_MODEL;
    await streamReadAloudViaGeminiLive({
      text: clean,
      voice,
      speakingSpeed: speed,
      isAborted: () => aborted,
      onChunk: (data) => {
        if (aborted) return;
        const now = Date.now();
        if (!ttfaMs) ttfaMs = now - t0;
        if (!ttsTtfaMs && ttsStartAt) ttsTtfaMs = now - ttsStartAt;
        chunkCount += 1;
        audioBytes += Buffer.from(data, 'base64').length;
        res.write(
          `${JSON.stringify({
            type: 'audio',
            data,
            sampleRate: 24000,
            provider: LIVE_MODEL,
            ttfaMs: chunkCount === 1 ? ttfaMs : undefined,
          })}\n`
        );
      },
    });
  };

  const streamSentenceTts = async (sentence: string) => {
    const clean = sentence.trim();
    if (!clean || aborted) return;
    const altModel = ttsModel === TTS_FAST_MODEL ? TTS_STUDIO_MODEL : TTS_FAST_MODEL;
    const ttsCandidates = dedupeModels([ttsModel, altModel]).filter((m) => !isModelInCooldown(m));

    for (const model of ttsCandidates) {
      if (aborted) return;
      try {
        let timer: ReturnType<typeof setTimeout> | undefined;
        const connectPromise = audioAi.interactions.create({
          model,
          input: [
            {
              type: 'text',
              text: clean,
              annotations: [{ type: 'speech_metadata', style }],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: { speech_config: [{ language, voice }] },
          stream: true,
          store: false,
        });
        connectPromise.catch(() => {});
        const timeoutPromise = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Object.assign(new Error('TTS connect timeout'), { status: 429 })), 5000);
        });
        const ttsStream = await Promise.race([connectPromise, timeoutPromise]).finally(() => {
          if (timer) clearTimeout(timer);
        });
        let gotChunks = false;
        for await (const ev of ttsStream) {
          if (aborted) break;
          if (ev.event_type === 'step.delta' && ev.delta.type === 'audio' && ev.delta.data) {
            gotChunks = true;
            activeTtsProvider = model;
            const now = Date.now();
            if (!ttfaMs) ttfaMs = now - t0;
            if (!ttsTtfaMs && ttsStartAt) ttsTtfaMs = now - ttsStartAt;
            chunkCount += 1;
            audioBytes += Buffer.from(ev.delta.data, 'base64').length;
            res.write(
              `${JSON.stringify({
                type: 'audio',
                data: ev.delta.data,
                sampleRate: 24000,
                provider: model,
                ttfaMs: chunkCount === 1 ? ttfaMs : undefined,
              })}\n`
            );
          }
        }
        if (gotChunks || aborted) return;
      } catch (err) {
        if (aborted) return;
        const rawMsg = err instanceof Error ? err.message : String(err);
        if (isQuotaOrTransientError(err)) {
          markModelRateLimited(model, rawMsg);
          console.warn(`[voice-turn-stream] ${model} capped, trying next TTS/Live fallback...`);
          continue;
        }
        ttsError = formatApiError(err).message;
        ttsRateLimited = true;
        res.write(`${JSON.stringify({ type: 'tts_fallback', reason: 'tts_error', error: ttsError })}\n`);
        return;
      }
    }

    try {
      await streamSentenceViaLive(clean);
    } catch (liveErr) {
      ttsRateLimited = true;
      ttsError = formatApiError(liveErr).message;
      res.write(`${JSON.stringify({ type: 'tts_fallback', reason: 'live_fallback_error', error: ttsError })}\n`);
    }
  };

  try {
    const voiceCandidates = orderCandidatesWithCooldown(FAST_TEXT_FALLBACK_MODELS);
    let activeVoiceChatModel = voiceCandidates[0];
    let llmStream: Awaited<ReturnType<typeof ai.interactions.create>> | null = null;
    let lastStreamErr: unknown;

    for (const candidateModel of voiceCandidates) {
      try {
        activeVoiceChatModel = candidateModel;
        llmStream = await ai.interactions.create({
          model: candidateModel,
          input: `Conversation so far:\n${transcriptText}\n\nReply naturally as Max right now.`,
          system_instruction: systemInstruction,
          generation_config: { thinking_level: 'minimal' },
          stream: true,
          store: false,
        });
        break;
      } catch (err) {
        lastStreamErr = err;
        const msg = err instanceof Error ? err.message : String(err);
        if (isQuotaOrTransientError(err)) {
          markModelRateLimited(candidateModel, msg);
          continue;
        }
        throw err;
      }
    }
    if (!llmStream) throw lastStreamErr;

    let buffer = '';
    const ttsQueue: Promise<void>[] = [];
    let ttsChain: Promise<void> = Promise.resolve();

    const enqueueSentence = (text: string) => {
      const s = text.trim();
      if (!s || ttsRateLimited) return;
      if (!ttsStartAt) ttsStartAt = Date.now();
      const p = ttsChain.then(() => streamSentenceTts(s));
      ttsChain = p;
      ttsQueue.push(p);
    };

    for await (const event of llmStream) {
      if (aborted) break;
      if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
        if (!ttftMs) ttftMs = Date.now() - t0;
        const delta = event.delta.text;
        fullReply += delta;
        buffer += delta;
        res.write(`${JSON.stringify({ type: 'text', delta, ttftMs })}\n`);
      }
    }
    llmTotalMs = Date.now() - t0;

    // Synthesize short voice-turn reply in ONE streaming TTS request (prevents 2x-3x RPM quota hits)
    if (fullReply.trim() && !aborted && !ttsRateLimited) {
      enqueueSentence(fullReply.trim());
    }

    await Promise.all(ttsQueue);

    if (!aborted) {
      const ttsTotalMs = ttsStartAt ? Date.now() - ttsStartAt : 0;
      const audioDurationMs = Math.round((audioBytes / 2 / 24000) * 1000);
      res.write(
        `${JSON.stringify({
          type: 'done',
          reply: fullReply.trim(),
          ttftMs,
          llmTotalMs,
          ttsTtfaMs,
          ttsTotalMs,
          ttfaMs,
          totalMs: Date.now() - t0,
          chunks: chunkCount,
          audioDurationMs,
          chatModel: activeVoiceChatModel,
          ttsModel: activeTtsProvider,
          voice,
          ttsError: ttsError || undefined,
          ttsFallback: ttsRateLimited || undefined,
        })}\n`
      );
      res.end();
    }
  } catch (err) {
    if (!aborted) {
      const { message } = formatApiError(err);
      res.write(`${JSON.stringify({ type: 'error', error: message })}\n`);
      res.end();
    }
  }
});

// Personalized 20-minute 5-part Daily Learning Session generator
app.post('/api/max/daily-session', async (req: Request, res: Response) => {
  if (!hasApiKey()) return sendMissingKeyError(res);

  try {
    const body = req.body ?? {};
    const level = ['beginner', 'intermediate', 'advanced'].includes(body.level) ? body.level : 'intermediate';
    const date = sanitizeString(body.date, 20) || new Date().toISOString().slice(0, 10);
    const learnerName = sanitizeString(body.learnerName, 60);
    const dayFocus = sanitizeString(body.dayFocus, 80) || 'Integrated English Fluency';
    const goals = Array.isArray(body.goals) ? body.goals.slice(0, 4).map((g: unknown) => sanitizeString(g, 80)).filter(Boolean) : [];
    const knownWords = Array.isArray(body.knownWords)
      ? body.knownWords.slice(0, 40).map((w: unknown) => sanitizeString(w, 40)).filter(Boolean)
      : [];
    const recentMistakes = Array.isArray(body.recentMistakes)
      ? body.recentMistakes.slice(0, 6).map((m: unknown) => sanitizeString(m, 140)).filter(Boolean)
      : [];

    const cefr = level === 'beginner' ? 'A1–A2' : level === 'advanced' ? 'C1–C2' : 'B1–B2';
    const nonce = sanitizeString(body.variation, 40) || date;

    const { interaction } = await runTextInteractionWithFallback(CHAT_FALLBACK_MODELS, (model) => ({
      model,
      input: `Create a fresh, practical 20-minute daily English learning session for ${learnerName || 'a learner'} at ${level} (${cefr}) level.
Date / variation seed: ${nonce}
Weekly schedule focus today: ${dayFocus}
Learner goals: ${goals.join(', ') || 'Build confident spoken English'}
Avoid repeating these already-learned words: ${knownWords.join(', ') || 'none yet'}
Recent grammar/speaking areas to revisit naturally: ${recentMistakes.join('; ') || 'none logged yet'}

Include EXACTLY:
- 5 useful vocabulary words in vocabulary.words (with pronunciation hint, simple meaning, example sentence, and 2 synonyms each)
- 3 vocabulary quiz questions in vocabulary.quiz
- 1 focused grammar concept with 3 clear examples and 3 interactive exercises in grammar.exercises
- 1 speaking prompt, a natural starterLine from Max, and 2 short speaking tips
- 1 spoken listening passage (around 70–95 natural words) with 3 comprehension questions
- 1 concise review takeaway and nextRecommendation

Make all examples, vocabulary, grammar, listening passage, and quizzes genuinely tailored to ${cefr}. Return strict JSON.`,
      system_instruction:
        'You are Max, an expert English curriculum designer. Generate accurate, engaging, level-appropriate structured 20-minute daily English lessons with realistic quizzes where every question has 4 clear options and a 0-based correctIndex (0-3).',
      generation_config: { thinking_level: 'minimal' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            title: { type: 'string' },
            theme: { type: 'string' },
            vocabulary: {
              type: 'object',
              properties: {
                words: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      word: { type: 'string' },
                      pronunciation: { type: 'string' },
                      meaning: { type: 'string' },
                      example: { type: 'string' },
                      synonyms: { type: 'array', items: { type: 'string' } },
                    },
                    required: ['word', 'pronunciation', 'meaning', 'example', 'synonyms'],
                  },
                },
                quiz: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      prompt: { type: 'string' },
                      options: { type: 'array', items: { type: 'string' } },
                      correctIndex: { type: 'integer' },
                      explanation: { type: 'string' },
                    },
                    required: ['id', 'prompt', 'options', 'correctIndex', 'explanation'],
                  },
                },
              },
              required: ['words', 'quiz'],
            },
            grammar: {
              type: 'object',
              properties: {
                concept: { type: 'string' },
                explanation: { type: 'string' },
                examples: { type: 'array', items: { type: 'string' } },
                exercises: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      prompt: { type: 'string' },
                      options: { type: 'array', items: { type: 'string' } },
                      correctIndex: { type: 'integer' },
                      explanation: { type: 'string' },
                    },
                    required: ['id', 'prompt', 'options', 'correctIndex', 'explanation'],
                  },
                },
              },
              required: ['concept', 'explanation', 'examples', 'exercises'],
            },
            speaking: {
              type: 'object',
              properties: {
                prompt: { type: 'string' },
                starterLine: { type: 'string' },
                tips: { type: 'array', items: { type: 'string' } },
              },
              required: ['prompt', 'starterLine', 'tips'],
            },
            listening: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                passage: { type: 'string' },
                questions: {
                  type: 'array',
                  items: {
                    type: 'object',
                    properties: {
                      id: { type: 'string' },
                      prompt: { type: 'string' },
                      options: { type: 'array', items: { type: 'string' } },
                      correctIndex: { type: 'integer' },
                      explanation: { type: 'string' },
                    },
                    required: ['id', 'prompt', 'options', 'correctIndex', 'explanation'],
                  },
                },
              },
              required: ['title', 'passage', 'questions'],
            },
            review: {
              type: 'object',
              properties: {
                takeaway: { type: 'string' },
                nextRecommendation: { type: 'string' },
              },
              required: ['takeaway', 'nextRecommendation'],
            },
          },
          required: ['title', 'theme', 'vocabulary', 'grammar', 'speaking', 'listening', 'review'],
        },
      },
    }), ai, 25_000);

    const parsed = extractSafeJson<Record<string, unknown>>(interaction.output_text, {});
    if (!parsed.title || !parsed.vocabulary || !parsed.grammar || !parsed.speaking || !parsed.listening) {
      res.status(502).json({ error: 'Could not generate a complete daily session. Please try again.' });
      return;
    }

    res.json({
      id: `ds-${date}-${level}-${Date.now().toString(36)}`,
      date,
      level,
      estimatedMinutes: 20,
      ...parsed,
    });
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// Automatic voice setup check endpoint
app.post('/api/max/voice-test', async (req: Request, res: Response) => {
  if (!hasApiKey()) return sendMissingKeyError(res);

  try {
    const voice = getSafeVoice(req.body?.voice);
    const language = getSafeLanguageCode(req.body?.accent);
    const speed = Number(req.body?.speakingSpeed) || 1.0;
    const preferredModel = getTtsModel(req.body?.qualityMode);
    const text = "Hi, I'm Max, your English speaking tutor. I'm ready to practice with you whenever you are.";

    const synth = await synthesizeWavWithFallback({
      text,
      voice,
      language,
      speed,
      preferredModel,
      style: buildNaturalVoiceStyle(speed),
    });

    res.json({
      ok: true,
      sampleText: text,
      audioBase64: synth.audioBase64,
      mimeType: synth.mimeType,
      voice,
      provider: synth.provider,
    });
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// Audio transcription fallback (when browser speech recognition is unavailable)
app.post('/api/max/transcribe', async (req: Request, res: Response) => {
  if (!hasApiKey()) return sendMissingKeyError(res);

  try {
    const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
    const mimeType = sanitizeString(req.body?.mimeType, 40) || 'audio/webm';
    if (!audioBase64) {
      res.status(400).json({ error: 'Audio data is required for transcription.' });
      return;
    }

    const sttT0 = Date.now();
    const { interaction, model: usedModel } = await runTextInteractionWithFallback(
      TRANSCRIBE_FALLBACK_MODELS,
      (model) => ({
        model,
        input: [
          {
            type: 'audio',
            data: audioBase64,
            mime_type: mimeType,
          },
          {
            type: 'text',
            text: 'Transcribe the spoken English accurately. Return only the transcript text.',
          },
        ],
        store: false,
      }),
      audioAi
    );
    const sttMs = Date.now() - sttT0;

    res.json({
      transcript: (interaction.output_text || '').trim(),
      provider: usedModel,
      sttMs,
    });
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// Real transcription-grounded pronunciation coaching & shadowing feedback on learner audio recording
app.post('/api/max/pronunciation-feedback', async (req: Request, res: Response) => {
  if (!hasApiKey()) return sendMissingKeyError(res);

  try {
    const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64.trim() : '';
    const rawMime = sanitizeString(req.body?.mimeType, 60) || 'audio/webm';
    const mimeType = rawMime.split(';')[0].trim() || 'audio/webm';
    const targetPhrase = sanitizeString(req.body?.targetPhrase, 500);
    const level = ['beginner', 'intermediate', 'advanced'].includes(req.body?.level) ? req.body.level : 'intermediate';

    if (!audioBase64 || !targetPhrase) {
      res.status(400).json({ error: 'Both recorded audio and target phrase are required.' });
      return;
    }

    // Step 1: Capture what was actually spoken via dedicated STT model (with fallback)
    const sttT0 = Date.now();
    const { interaction: transcription, model: transcribeModel } = await runTextInteractionWithFallback(
      TRANSCRIBE_FALLBACK_MODELS,
      (model) => ({
        model,
        input: [
          {
            type: 'audio',
            data: audioBase64,
            mime_type: mimeType,
          },
          {
            type: 'text',
            text: 'Transcribe the spoken English verbatim as accurately as possible. Do not auto-correct mispronunciations or missing words. If silent or unintelligible, return an empty string.',
          },
        ],
        store: false,
      }),
      audioAi
    );
    const sttMs = Date.now() - sttT0;

    const heardTranscript = (transcription.output_text || '').trim();
    if (!heardTranscript) {
      const targetWords = targetPhrase
        .replace(/[^\w\s'-]/g, '')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 14);
      res.json({
        overallScore: 0,
        accuracyScore: 0,
        rhythmScore: 0,
        clarityScore: 0,
        heardTranscript: '',
        wordFeedback: targetWords.map((word) => ({
          word,
          status: 'missed' as const,
          tip: 'No speech detected for this word.',
        })),
        topTip: 'No clear speech was detected—check your microphone input and speak a little closer.',
        encouragement: 'Give it another try whenever you are ready!',
        provider: `${transcribeModel}+${VOICE_CHAT_MODEL}`,
        timings: { sttMs, llmMs: 0 },
      });
      return;
    }

    // Step 2: Compare target phrase vs real heard transcript with phonetic coaching tips
    const cefr = level === 'beginner' ? 'A1–A2' : level === 'advanced' ? 'C1–C2' : 'B1–B2';
    const llmT0 = Date.now();
    const { interaction: coaching, model: coachingModel } = await runTextInteractionWithFallback(
      FAST_TEXT_FALLBACK_MODELS,
      (model) => ({
        model,
        input: `You are Max, a warm, precise English pronunciation & shadowing coach.
Compare the target phrase (${cefr} level) against what the speech recognizer actually heard from the learner's recording.

Target phrase: "${targetPhrase}"
Heard transcript: "${heardTranscript}"

Return honest, strict coaching JSON:
- overallScore, accuracyScore, rhythmScore, clarityScore: integers 0–100 based strictly on word accuracy, completeness, and likely pronunciation clarity from how accurately the recognizer captured the learner's speech. Score low when words are missing or substituted; score high only when the phrase closely matches.
- wordFeedback: evaluate each key word in the target phrase (up to 16 words) with status:
  - "clear" if clearly matched
  - "needs_work" if substituted, altered, or slightly garbled
  - "missed" if omitted
  - tip: concise, practical pronunciation/stress tip (max 12 words)
- topTip: the single most actionable mouth/stress/linking coaching tip for the next take
- encouragement: one short, natural sentence of encouragement from Max`,
      generation_config: { thinking_level: 'minimal' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            overallScore: { type: 'integer' },
            accuracyScore: { type: 'integer' },
            rhythmScore: { type: 'integer' },
            clarityScore: { type: 'integer' },
            wordFeedback: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  word: { type: 'string' },
                  status: { type: 'string', enum: ['clear', 'needs_work', 'missed'] },
                  tip: { type: 'string' },
                },
                required: ['word', 'status', 'tip'],
              },
            },
            topTip: { type: 'string' },
            encouragement: { type: 'string' },
          },
          required: [
            'overallScore',
            'accuracyScore',
            'rhythmScore',
            'clarityScore',
            'wordFeedback',
            'topTip',
            'encouragement',
          ],
        },
      },
    }));

    const llmMs = Date.now() - llmT0;
    const parsed = extractSafeJson<Record<string, unknown> | null>(coaching.output_text || '', null);
    if (!parsed) {
      res.status(502).json({ error: 'Could not parse pronunciation analysis. Please record again.' });
      return;
    }

    const clampScore = (v: unknown) => Math.max(0, Math.min(100, Math.round(Number(v) || 0)));
    res.json({
      overallScore: clampScore(parsed.overallScore),
      accuracyScore: clampScore(parsed.accuracyScore),
      rhythmScore: clampScore(parsed.rhythmScore),
      clarityScore: clampScore(parsed.clarityScore),
      heardTranscript: sanitizeString(heardTranscript, 600),
      wordFeedback: Array.isArray(parsed.wordFeedback)
        ? parsed.wordFeedback.slice(0, 20).map((wf: Record<string, unknown>) => ({
            word: sanitizeString(wf?.word, 60),
            status:
              wf?.status === 'clear' || wf?.status === 'needs_work' || wf?.status === 'missed'
                ? wf.status
                : 'needs_work',
            tip: sanitizeString(wf?.tip, 140),
          }))
        : [],
      topTip: sanitizeString(parsed.topTip, 240) || 'Focus on steady pacing and clear word endings.',
      encouragement: sanitizeString(parsed.encouragement, 200) || 'Nice effort—try one more take right away!',
      provider: `${transcribeModel}+${coachingModel}`,
      timings: { sttMs, llmMs },
    });
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// Translate a message into learner's preferred language
app.post('/api/max/translate', async (req: Request, res: Response) => {
  if (!hasApiKey()) return sendMissingKeyError(res);

  try {
    const text = sanitizeString(req.body?.text, 1500);
    const targetLanguage = sanitizeString(req.body?.targetLanguage, 40) || 'Spanish';
    if (!text) {
      res.status(400).json({ error: 'Text is required for translation.' });
      return;
    }

    const { interaction } = await runTextInteractionWithFallback(CHAT_FALLBACK_MODELS, (model) => ({
      model,
      input: `Translate the following English message into clear, natural ${targetLanguage}. Return only the translated text.\n\n"${text}"`,
      generation_config: { thinking_level: 'minimal' },
      store: false,
    }));

    res.json({
      translation: (interaction.output_text || '').trim(),
      targetLanguage,
    });
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// Explain a difficult word or phrase in context
app.post('/api/max/explain', async (req: Request, res: Response) => {
  if (!hasApiKey()) return sendMissingKeyError(res);

  try {
    const term = sanitizeString(req.body?.term, 100);
    const context = sanitizeString(req.body?.context, 500);
    const level = sanitizeString(req.body?.level, 20) || 'intermediate';
    if (!term) {
      res.status(400).json({ error: 'Please specify a word or phrase to explain.' });
      return;
    }

    const { interaction } = await runTextInteractionWithFallback(CHAT_FALLBACK_MODELS, (model) => ({
      model,
      input: `Explain the English word or phrase "${term}" for an ${level} learner.${context ? ` Context: "${context}".` : ''}`,
      generation_config: { thinking_level: 'minimal' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            term: { type: 'string' },
            partOfSpeech: { type: 'string' },
            pronunciationHint: { type: 'string' },
            meaning: { type: 'string' },
            simpleExplanation: { type: 'string' },
            examples: { type: 'array', items: { type: 'string' } },
            synonyms: { type: 'array', items: { type: 'string' } },
            difficulty: { type: 'string', enum: ['beginner', 'intermediate', 'advanced'] },
          },
          required: ['term', 'partOfSpeech', 'pronunciationHint', 'meaning', 'simpleExplanation', 'examples', 'synonyms', 'difficulty'],
        },
      },
    }));

    const parsed = extractSafeJson(interaction.output_text, null);
    if (!parsed) {
      res.status(502).json({ error: 'Could not parse explanation. Please try again.' });
      return;
    }
    res.json(parsed);
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// Post-session speaking analysis (honest metrics: never fabricates acoustic pronunciation scores!)
app.post('/api/max/analyze', async (req: Request, res: Response) => {
  if (!hasApiKey()) return sendMissingKeyError(res);

  try {
    const body = req.body ?? {};
    const rawTranscript = Array.isArray(body.transcript) ? body.transcript : [];
    const transcript = rawTranscript
      .slice(-60)
      .map((t: { role?: unknown; text?: unknown }) => ({
        role: t.role === 'max' || t.role === 'assistant' ? 'max' : 'user',
        text: sanitizeString(t.text, 1500),
      }))
      .filter((t: { text: string }) => t.text.length > 0);

    const userLines = transcript.filter((t: { role: string }) => t.role === 'user').map((t: { text: string }) => t.text);
    if (userLines.length === 0) {
      res.status(400).json({ error: 'Speak or send at least one response before generating a speaking report.' });
      return;
    }

    const durationSeconds = Math.max(10, Math.min(3600, Number(body.durationSeconds) || 60));
    const level = ['beginner', 'intermediate', 'advanced'].includes(body.level) ? body.level : 'intermediate';
    const topic = sanitizeString(body.topic, 120) || 'General conversation';
    const hasAudioCapture = Boolean(body.hasAudioCapture);

    // Deterministic honest word/filler calculations
    const userText = userLines.join(' ');
    const words = userText.toLowerCase().match(/[a-z']+/g) || [];
    const fillerRegex = /\b(um|uh|er|ah|like|basically|actually|you know|sort of|kind of)\b/gi;
    const fillerMatches = userText.match(fillerRegex) || [];
    const paceWpm = Math.round(words.length / Math.max(0.25, durationSeconds / 60));

    const formatted = transcript
      .map((t: { role: string; text: string }) => `${t.role === 'max' ? 'Max' : 'Learner'}: ${t.text}`)
      .join('\n');

    const { interaction } = await runTextInteractionWithFallback(CHAT_FALLBACK_MODELS, (model) => ({
      model,
      input: `Analyze this learner's English speaking session honestly and constructively.\nTopic: ${topic}\nLevel: ${level}\nSession duration: ${durationSeconds} seconds\nLearner word count: ${words.length}\nFiller words detected: ${fillerMatches.join(', ') || 'none'}\nAudio acoustic stream analyzed: ${hasAudioCapture ? 'yes (live transcript available, phonetic alignment limited)' : 'no (transcript-only session)'}\n\nTranscript:\n${formatted}`,
      system_instruction: `You are Max, an encouraging and honest English coach evaluating a learner's speaking session.
Important accuracy rule: Do NOT fabricate acoustic pronunciation scores if raw audio waveform phonemes were not scored. Set "pronunciationScore" to null unless genuine phonetic audio scoring was performed (here, always set "pronunciationScore" to null and instead give honest, helpful "pronunciationNote" and "pronunciationFocusWords" — words in the transcript that learners at this level commonly mispronounce or should stress carefully).
Base grammar, vocabulary, and fluency scores honestly on the actual transcript.`,
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            overallScore: { type: 'integer' },
            fluencyScore: { type: 'integer' },
            grammarScore: { type: 'integer' },
            vocabularyScore: { type: 'integer' },
            pronunciationNote: { type: 'string' },
            pronunciationFocusWords: { type: 'array', items: { type: 'string' } },
            grammarIssues: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  original: { type: 'string' },
                  corrected: { type: 'string' },
                  explanation: { type: 'string' },
                },
                required: ['original', 'corrected', 'explanation'],
              },
            },
            repeatedWords: { type: 'array', items: { type: 'string' } },
            vocabularySuggestions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  used: { type: 'string' },
                  better: { type: 'string' },
                  reason: { type: 'string' },
                },
                required: ['used', 'better', 'reason'],
              },
            },
            strengths: { type: 'array', items: { type: 'string' } },
            areasToImprove: { type: 'array', items: { type: 'string' } },
            recommendations: { type: 'array', items: { type: 'string' } },
            nextExercise: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                category: { type: 'string' },
                difficulty: { type: 'string', enum: ['beginner', 'intermediate', 'advanced'] },
                reason: { type: 'string' },
              },
              required: ['title', 'category', 'difficulty', 'reason'],
            },
            summary: { type: 'string' },
          },
          required: [
            'overallScore',
            'fluencyScore',
            'grammarScore',
            'vocabularyScore',
            'pronunciationNote',
            'pronunciationFocusWords',
            'grammarIssues',
            'repeatedWords',
            'vocabularySuggestions',
            'strengths',
            'areasToImprove',
            'recommendations',
            'nextExercise',
            'summary',
          ],
        },
      },
    }), ai, 25_000);

    const parsed = extractSafeJson<Record<string, unknown>>(interaction.output_text, {});
    const clampScore = (v: unknown, fallback = 0) =>
      typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : fallback;

    res.json({
      overallScore: clampScore(parsed.overallScore, 70),
      fluencyScore: clampScore(parsed.fluencyScore, 70),
      grammarScore: clampScore(parsed.grammarScore, 70),
      vocabularyScore: clampScore(parsed.vocabularyScore, 70),
      pronunciationScore: null, // Explicitly honest: no fake acoustic pronunciation score
      pronunciationNote:
        typeof parsed.pronunciationNote === 'string'
          ? parsed.pronunciationNote
          : 'Direct acoustic phoneme scoring requires dedicated phonetic audio alignment. Here are key words from your session to practice stressing clearly.',
      pronunciationFocusWords: Array.isArray(parsed.pronunciationFocusWords) ? parsed.pronunciationFocusWords.slice(0, 6) : [],
      wordsSpoken: words.length,
      paceWpm,
      fillerWords: Array.from(new Set(fillerMatches.map((w: string) => w.toLowerCase()))),
      fillerCount: fillerMatches.length,
      grammarIssues: Array.isArray(parsed.grammarIssues) ? parsed.grammarIssues.slice(0, 8) : [],
      repeatedWords: Array.isArray(parsed.repeatedWords) ? parsed.repeatedWords.slice(0, 6) : [],
      vocabularySuggestions: Array.isArray(parsed.vocabularySuggestions) ? parsed.vocabularySuggestions.slice(0, 6) : [],
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths.slice(0, 4) : [],
      areasToImprove: Array.isArray(parsed.areasToImprove) ? parsed.areasToImprove.slice(0, 4) : [],
      recommendations: Array.isArray(parsed.recommendations) ? parsed.recommendations.slice(0, 4) : [],
      nextExercise: parsed.nextExercise ?? {
        title: 'Daily Conversation Flow',
        category: 'Daily conversation',
        difficulty: level,
        reason: 'Keep building confident, continuous responses.',
      },
      summary: typeof parsed.summary === 'string' ? parsed.summary : 'Solid practice session with Max.',
    });
  } catch (err) {
    const { status, message } = formatApiError(err);
    res.status(status).json({ error: message });
  }
});

// Create HTTP server so we can attach WebSocket server on /ws/live
const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  if (url.pathname === '/ws/live') {
    wss.handleUpgrade(req, socket, head, (ws) => {
      wss.emit('connection', ws, req, url);
    });
  }
});

wss.on('connection', async (clientWs: WebSocket, _req: http.IncomingMessage, url: URL) => {
  if (!hasApiKey()) {
    clientWs.send(
      JSON.stringify({
        type: 'error',
        code: 'MISSING_API_KEY',
        message: 'Gemini API key is not configured. Using text/turn-taking fallback if available.',
      })
    );
    clientWs.close();
    return;
  }

  const level = sanitizeString(url.searchParams.get('level'), 20) || 'intermediate';
  const voice = getSafeVoice(url.searchParams.get('voice'));
  const accent = sanitizeString(url.searchParams.get('accent'), 20) || 'neutral';
  const learnerName = sanitizeString(url.searchParams.get('name'), 60);
  const topic = sanitizeString(url.searchParams.get('topic'), 120);
  const roleplayTitle = sanitizeString(url.searchParams.get('roleplayTitle'), 100);
  const roleplayRole = sanitizeString(url.searchParams.get('roleplayRole'), 120);
  const roleplayScenario = sanitizeString(url.searchParams.get('roleplayScenario'), 350);
  const recentContext = sanitizeString(url.searchParams.get('context'), 1400);

  const systemInstruction = buildMaxSystemInstruction({
    learnerName,
    level,
    accent,
    topic: topic || undefined,
    roleplay: roleplayTitle ? { title: roleplayTitle, maxRole: roleplayRole, scenario: roleplayScenario } : null,
    recentContext: recentContext || undefined,
    voiceCallMode: true,
  });

  let liveSession: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
  let closed = false;
  let turnAudioStartAt = 0;
  let turnAudioChunks = 0;
  let turnAudioBytes = 0;

  const safeSend = (payload: Record<string, unknown>) => {
    if (clientWs.readyState === clientWs.OPEN) {
      clientWs.send(JSON.stringify(payload));
    }
  };

  try {
    safeSend({ type: 'status', status: 'connecting', message: 'Connecting to Max live voice...' });

    liveSession = await liveAi.live.connect({
      model: LIVE_MODEL,
      config: {
        responseModalities: [Modality.AUDIO],
        inputAudioTranscription: {},
        outputAudioTranscription: {},
        realtimeInputConfig: {
          automaticActivityDetection: {
            disabled: false,
            startOfSpeechSensitivity: StartSensitivity.START_SENSITIVITY_HIGH,
            endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_HIGH,
            prefixPaddingMs: 120,
            silenceDurationMs: 480,
          },
        },
        speechConfig: {
          voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } },
        },
        systemInstruction,
      },
      callbacks: {
        onopen: () => {
          safeSend({ type: 'status', status: 'connected', model: LIVE_MODEL, voice });
        },
        onmessage: (message: LiveServerMessage) => {
          const content = message.serverContent;
          if (content?.inputTranscription?.text) {
            safeSend({ type: 'input_transcript', text: content.inputTranscription.text });
          }
          if (content?.outputTranscription?.text) {
            safeSend({ type: 'output_transcript', text: content.outputTranscription.text });
          }
          for (const part of content?.modelTurn?.parts ?? []) {
            if (part.inlineData?.data) {
              if (!turnAudioStartAt) turnAudioStartAt = Date.now();
              turnAudioChunks += 1;
              turnAudioBytes += Buffer.from(part.inlineData.data, 'base64').length;
              safeSend({
                type: 'audio',
                data: part.inlineData.data,
                mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
              });
            }
          }
          if (content?.interrupted) {
            turnAudioStartAt = 0;
            turnAudioChunks = 0;
            turnAudioBytes = 0;
            safeSend({ type: 'interrupted' });
          }
          if (content?.turnComplete) {
            const ttsStreamMs = turnAudioStartAt ? Date.now() - turnAudioStartAt : 0;
            const audioDurationMs = Math.round((turnAudioBytes / 2 / 24000) * 1000);
            safeSend({
              type: 'turn_complete',
              chunks: turnAudioChunks,
              ttsStreamMs,
              audioDurationMs,
              model: LIVE_MODEL,
            });
            turnAudioStartAt = 0;
            turnAudioChunks = 0;
            turnAudioBytes = 0;
          }
        },
        onerror: (err: unknown) => {
          const msg = err instanceof Error ? err.message : String(err);
          safeSend({ type: 'error', message: msg || 'Live voice connection error.' });
        },
        onclose: () => {
          if (!closed) {
            safeSend({ type: 'status', status: 'disconnected' });
          }
        },
      },
    });

    // Prompt Max to greet warmly (or seamlessly pick up the ongoing chat context) once connected
    try {
      liveSession.sendRealtimeInput({
        text: recentContext
          ? `We are continuing this ongoing text conversation in a live voice call. Briefly greet ${learnerName || 'the learner'} in 1 short sentence acknowledging where we just left off, and respond naturally.`
          : roleplayTitle
            ? `Start the roleplay "${roleplayTitle}" in character with one short, natural greeting.`
            : `Greet ${learnerName || 'the learner'} warmly in 1-2 short natural sentences and ask an easy opening question${topic ? ` about ${topic}` : ''}.`,
      });
    } catch {
      // Ignore if initial greeting cannot be sent immediately
    }
  } catch (err) {
    const { message } = formatApiError(err);
    safeSend({ type: 'error', code: 'LIVE_CONNECT_FAILED', message });
    clientWs.close();
    return;
  }

  clientWs.on('message', (raw) => {
    if (!liveSession) return;
    try {
      const msg = JSON.parse(raw.toString()) as { type?: string; audio?: string; text?: string };
      if (msg.type === 'audio' && typeof msg.audio === 'string') {
        liveSession.sendRealtimeInput({
          audio: { data: msg.audio, mimeType: 'audio/pcm;rate=16000' },
        });
      } else if (msg.type === 'text' && typeof msg.text === 'string' && msg.text.trim()) {
        liveSession.sendRealtimeInput({ text: msg.text.trim().slice(0, 1000) });
      } else if (msg.type === 'audio_end') {
        liveSession.sendRealtimeInput({ audioStreamEnd: true });
      }
    } catch {
      // Ignore malformed client frames
    }
  });

  clientWs.on('close', () => {
    closed = true;
    try {
      liveSession?.close();
    } catch {
      // Ignore teardown errors
    }
  });
});

async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        ws: { server },
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`MaxSpeak server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
