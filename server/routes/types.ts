import express from 'express';
import type { Response } from 'express';
import type { GoogleGenAI } from '@google/genai';

export type ApiApp = ReturnType<typeof express>;

export interface StreamReadAloudOptions {
  text: string;
  voice: string;
  speakingSpeed: number;
  style?: string;
  isAborted: () => boolean;
  onChunk: (base64Pcm24k: string) => void;
}

type InteractionCreateParams = Parameters<GoogleGenAI['interactions']['create']>[0];
type InteractionCreateResult = Awaited<ReturnType<GoogleGenAI['interactions']['create']>>;

export interface ApiRouteDependencies {
  CHAT_MODEL: string;
  TTS_FAST_MODEL: string;
  TTS_STUDIO_MODEL: string;
  TRANSCRIBE_MODEL: string;
  LIVE_MODEL: string;
  VOICE_CHAT_MODEL: string;
  CHAT_FALLBACK_MODELS: string[];
  FAST_TEXT_FALLBACK_MODELS: string[];
  TRANSCRIBE_FALLBACK_MODELS: string[];
  ai: GoogleGenAI;
  audioAi: GoogleGenAI;
  getTtsModel: (qualityMode: unknown) => string;
  hasApiKey: () => boolean;
  runTextInteractionWithFallback: (
    candidates: string[],
    buildParams: (model: string) => InteractionCreateParams,
    client?: GoogleGenAI,
    timeoutMs?: number
  ) => Promise<{ interaction: InteractionCreateResult; model: string }>;
  streamReadAloudViaGeminiLive: (opts: StreamReadAloudOptions) => Promise<number>;
  encodePcmChunksToWavBase64: (chunksBase64: string[], sampleRate?: number) => string;
  sanitizeString: (value: unknown, maxLen: number) => string;
  getSafeVoice: (value: unknown) => string;
  getSafeLanguageCode: (value: unknown) => string;
  buildNaturalVoiceStyle: (speed: number, customStyle?: string) => string;
  formatApiError: (err: unknown) => { status: number; message: string };
  sendMissingKeyError: (res: Response) => void;
  extractSafeJson<T>(rawText: string | undefined, fallback: T): T;
}
