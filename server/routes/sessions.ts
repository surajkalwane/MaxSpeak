import type { Request, Response } from 'express';
import type { ApiApp, ApiRouteDependencies } from './types.js';

export function registerSessionRoutes(app: ApiApp, dependencies: ApiRouteDependencies): void {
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
}
