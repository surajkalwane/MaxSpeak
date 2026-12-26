import type { Request, Response } from 'express';
import type { ApiApp, ApiRouteDependencies } from './types.js';

export function registerSpeechRoutes(app: ApiApp, dependencies: ApiRouteDependencies): void {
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
}
