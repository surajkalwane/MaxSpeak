import type { Request, Response } from 'express';
import type { ApiApp, ApiRouteDependencies } from './types.js';

export function registerChatRoutes(app: ApiApp, dependencies: ApiRouteDependencies): void {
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
}
