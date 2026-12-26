import type { Request, Response } from 'express';
import type { ApiApp, ApiRouteDependencies } from './types.js';

export function registerTtsRoutes(app: ApiApp, dependencies: ApiRouteDependencies): void {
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
}
