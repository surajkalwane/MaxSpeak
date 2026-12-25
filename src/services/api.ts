import type {
  AccentPreference,
  AnalysisReport,
  DailySessionContent,
  GrammarCorrection,
  MaxVoiceId,
  ProficiencyLevel,
  PronunciationFeedback,
  SuggestedWord,
  VoiceQualityMode,
  WordExplanation,
} from '../types';
import { latencyStore } from './latencyStore';

export interface HealthResponse {
  ok: boolean;
  geminiConfigured: boolean;
  providers: {
    chat: string;
    tts: string;
    ttsStudio?: string;
    transcribe: string;
    live: string;
  };
  streamingTts?: boolean;
  defaultVoice: MaxVoiceId;
}

export interface VoiceStatusResponse {
  configured: boolean;
  engine: string;
  studioEngine?: string;
  liveEngine?: string;
  streamingTts?: boolean;
  defaultVoice: MaxVoiceId;
  availableVoices: Array<{
    id: MaxVoiceId;
    label: string;
    description: string;
  }>;
}

export interface ChatResponse {
  reply: string;
  correction: GrammarCorrection | null;
  suggestedWords: SuggestedWord[];
  followUpHint: string;
  model: string;
  llmMs?: number;
}

export interface TtsResponse {
  audioBase64: string;
  mimeType: string;
  voice: string;
  language: string;
  provider: string;
}

export interface VoiceTurnStreamResult {
  reply: string;
  ttftMs: number;
  llmTotalMs?: number;
  ttsTtfaMs?: number;
  ttsTotalMs?: number;
  ttfaMs: number;
  totalMs: number;
  chunks: number;
  audioDurationMs?: number;
  chatModel: string;
  ttsModel: string;
}

async function parseJsonOrThrow<T>(res: Response): Promise<T> {
  let data: unknown = null;
  try {
    data = await res.json();
  } catch {
    throw new Error(`Server returned an unexpected response (${res.status}).`);
  }
  if (!res.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed with status ${res.status}.`;
    throw new Error(message);
  }
  return data as T;
}

export async function fetchHealth(): Promise<HealthResponse> {
  const res = await fetch('/api/health');
  return parseJsonOrThrow<HealthResponse>(res);
}

export async function fetchVoiceStatus(): Promise<VoiceStatusResponse> {
  const res = await fetch('/api/max/voice-status');
  return parseJsonOrThrow<VoiceStatusResponse>(res);
}

export async function sendMaxChat(
  payload: {
    messages: Array<{ role: 'user' | 'max'; text: string }>;
    level: ProficiencyLevel;
    accent: AccentPreference;
    learnerName?: string;
    topic?: string;
    roleplay?: { title: string; maxRole: string; scenario: string } | null;
    memoryNotes?: string[];
  },
  options?: { signal?: AbortSignal }
): Promise<ChatResponse> {
  const t0 = performance.now();
  const res = await fetch('/api/max/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: options?.signal,
  });
  const data = await parseJsonOrThrow<ChatResponse>(res);
  const clientMs = Math.round(performance.now() - t0);
  const words = data.reply ? data.reply.trim().split(/\s+/).filter(Boolean).length : 0;
  latencyStore.record({
    stage: 'llm',
    source: 'chat',
    durationMs: data.llmMs && data.llmMs > 0 ? data.llmMs : clientMs,
    firstByteMs: data.llmMs && data.llmMs > 0 ? data.llmMs : clientMs,
    tokensOrWords: words,
    provider: data.model || 'gemini-3.5-flash-lite',
  });
  return data;
}

export async function synthesizeMaxSpeech(payload: {
  text: string;
  voice: MaxVoiceId;
  accent: AccentPreference;
  speakingSpeed: number;
  qualityMode?: VoiceQualityMode;
  style?: string;
}): Promise<TtsResponse> {
  const res = await fetch('/api/max/tts', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<TtsResponse>(res);
}

export async function testMaxVoice(payload: {
  voice: MaxVoiceId;
  accent: AccentPreference;
  speakingSpeed?: number;
  qualityMode?: VoiceQualityMode;
}): Promise<TtsResponse & { ok: boolean; sampleText: string }> {
  const res = await fetch('/api/max/voice-test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<TtsResponse & { ok: boolean; sampleText: string }>(res);
}

export async function generateDailySession(payload: {
  level: ProficiencyLevel;
  date: string;
  learnerName?: string;
  dayFocus?: string;
  goals?: string[];
  knownWords?: string[];
  recentMistakes?: string[];
  variation?: string;
}): Promise<DailySessionContent> {
  const res = await fetch('/api/max/daily-session', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow<DailySessionContent>(res);
}

export async function transcribeAudioClip(
  audioBase64: string,
  mimeType: string
): Promise<{ transcript: string; provider?: string; sttMs?: number }> {
  const t0 = performance.now();
  const res = await fetch('/api/max/transcribe', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ audioBase64, mimeType }),
  });
  const data = await parseJsonOrThrow<{ transcript: string; provider?: string; sttMs?: number }>(res);
  const clientMs = Math.round(performance.now() - t0);
  latencyStore.record({
    stage: 'stt',
    source: 'transcribe-api',
    durationMs: data.sttMs && data.sttMs > 0 ? data.sttMs : clientMs,
    provider: data.provider || 'gemini-3.5-transcribe',
  });
  return data;
}

export async function analyzePronunciationAudio(payload: {
  audioBase64: string;
  mimeType: string;
  targetPhrase: string;
  level: ProficiencyLevel;
}): Promise<PronunciationFeedback & { provider: string; timings?: { sttMs: number; llmMs: number } }> {
  const res = await fetch('/api/max/pronunciation-feedback', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await parseJsonOrThrow<
    PronunciationFeedback & { provider: string; timings?: { sttMs: number; llmMs: number } }
  >(res);
  const [sttProv, llmProv] = (data.provider || '').split('+');
  if (data.timings?.sttMs) {
    latencyStore.record({
      stage: 'stt',
      source: 'shadowing',
      durationMs: data.timings.sttMs,
      provider: sttProv || 'gemini-3.5-transcribe',
    });
  }
  if (data.timings?.llmMs) {
    latencyStore.record({
      stage: 'llm',
      source: 'shadowing',
      durationMs: data.timings.llmMs,
      firstByteMs: data.timings.llmMs,
      provider: llmProv || 'gemini-3.5-flash-lite',
    });
  }
  return data;
}

export async function translateMessage(
  text: string,
  targetLanguage: string,
  options?: { signal?: AbortSignal }
): Promise<{ translation: string }> {
  const res = await fetch('/api/max/translate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, targetLanguage }),
    signal: options?.signal,
  });
  return parseJsonOrThrow<{ translation: string }>(res);
}

export async function explainTerm(
  term: string,
  context: string,
  level: ProficiencyLevel
): Promise<WordExplanation> {
  const res = await fetch('/api/max/explain', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ term, context, level }),
  });
  return parseJsonOrThrow<WordExplanation>(res);
}

export async function analyzeSpeakingSession(payload: {
  transcript: Array<{ role: 'user' | 'max'; text: string }>;
  durationSeconds: number;
  level: ProficiencyLevel;
  topic?: string;
  mode?: string;
  hasAudioCapture?: boolean;
}): Promise<Omit<AnalysisReport, 'id' | 'sessionId' | 'title' | 'mode' | 'createdAt' | 'durationSeconds'>> {
  const res = await fetch('/api/max/analyze', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return parseJsonOrThrow(res);
}
