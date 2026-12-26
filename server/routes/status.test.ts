import assert from 'node:assert/strict';
import test from 'node:test';
import type { Request, Response } from 'express';
import { registerStatusRoutes } from './status.js';
import type { ApiApp, ApiRouteDependencies } from './types.js';

type Handler = (request: Request, response: Response) => unknown;

test('registers the health and voice-status endpoints with current provider metadata', () => {
  const routes: Array<{ path: string; handler: Handler }> = [];
  const app = {
    get(path: string, handler: Handler) {
      routes.push({ path, handler });
      return app;
    },
  } as unknown as ApiApp;

  const dependencies = {
    CHAT_MODEL: 'chat-model',
    TTS_FAST_MODEL: 'fast-tts',
    TTS_STUDIO_MODEL: 'studio-tts',
    TRANSCRIBE_MODEL: 'transcribe-model',
    LIVE_MODEL: 'live-model',
    hasApiKey: () => true,
  } as unknown as ApiRouteDependencies;

  registerStatusRoutes(app, dependencies);

  assert.deepEqual(routes.map((route) => route.path), [
    '/api/health',
    '/api/max/voice-status',
  ]);

  let healthPayload: Record<string, unknown> | undefined;
  routes[0].handler({} as Request, {
    json(payload: Record<string, unknown>) {
      healthPayload = payload;
      return this;
    },
  } as unknown as Response);

  assert.equal(healthPayload?.ok, true);
  assert.equal(healthPayload?.geminiConfigured, true);
  assert.deepEqual(healthPayload?.providers, {
    chat: 'chat-model',
    tts: 'fast-tts',
    ttsStudio: 'studio-tts',
    transcribe: 'transcribe-model',
    live: 'live-model',
  });

  let voicePayload: Record<string, unknown> | undefined;
  routes[1].handler({} as Request, {
    json(payload: Record<string, unknown>) {
      voicePayload = payload;
      return this;
    },
  } as unknown as Response);

  assert.equal(voicePayload?.configured, true);
  assert.equal(voicePayload?.engine, 'fast-tts');
  assert.equal((voicePayload?.availableVoices as unknown[])?.length, 3);
});
