import type { Request, Response } from 'express';
import type { ApiApp, ApiRouteDependencies } from './types.js';

export function registerAnalysisRoutes(app: ApiApp, dependencies: ApiRouteDependencies): void {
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
}
