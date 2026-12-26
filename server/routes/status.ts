import type { Request, Response } from 'express';
import type { ApiApp, ApiRouteDependencies } from './types.js';

export function registerStatusRoutes(app: ApiApp, dependencies: ApiRouteDependencies): void {
  const {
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
    synthesizeWavWithFallback
  } = dependencies;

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
}
