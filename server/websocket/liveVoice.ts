import http from 'http';
import {
  EndSensitivity,
  Modality,
  StartSensitivity,
  type GoogleGenAI,
  type LiveServerMessage,
} from '@google/genai';
import { WebSocketServer, type WebSocket } from 'ws';

interface LiveVoiceDependencies {
  liveAi: GoogleGenAI;
  liveModel: string;
  hasApiKey: () => boolean;
  sanitizeString: (value: unknown, maxLen: number) => string;
  getSafeVoice: (value: unknown) => string;
  buildMaxSystemInstruction: (opts: {
    learnerName?: string;
    level?: string;
    accent?: string;
    topic?: string;
    roleplay?: { title: string; maxRole: string; scenario: string } | null;
    memoryNotes?: string[];
    recentContext?: string;
    voiceCallMode?: boolean;
  }) => string;
  formatApiError: (err: unknown) => { status: number; message: string };
}

export function attachLiveVoiceWebSocket(
  server: http.Server,
  dependencies: LiveVoiceDependencies
): void {
  const {
    liveAi,
    liveModel: LIVE_MODEL,
    hasApiKey,
    sanitizeString,
    getSafeVoice,
    buildMaxSystemInstruction,
    formatApiError,
  } = dependencies;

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
}
