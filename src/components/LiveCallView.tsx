import { useEffect, useRef, useState } from 'react';
import { decodeBase64PcmToFloat32 } from '../utils/liveAudio';
import { LiveCallStage } from './LiveCallStage';
import { LiveCallTranscriptPanel } from './LiveCallTranscriptPanel';
import type { CallState, TurnState } from './liveCallTypes';
import type { ChatMessage, Conversation, PracticeTopic, RoleplayScenario, UserProfile } from '../types';
import { latencyStore } from '../services/latencyStore';
import { maxVoiceEngine } from '../services/voiceEngine';
import { countWords } from '../utils/analytics';
import {
  buildLiveContextSummary,
  computeUnsyncedUserWords,
  flushLiveTranscriptSnapshot,
} from '../utils/conversationSync';
import { downsampleToInt16Pcm, int16ToBase64 } from '../utils/learning';
import { LiveLatencyHud } from './LiveLatencyHud';

interface LiveCallViewProps {
  profile: UserProfile;
  topic?: PracticeTopic | null;
  roleplay?: RoleplayScenario | null;
  initialConversation?: Conversation | null;
  onChangeSpeed?: (speed: number) => void;
  onSyncCallProgress?: (
    conv: Conversation,
    wordsDelta: number,
    secondsDelta: number,
    options?: { markSessionCompleted?: boolean; setActive?: boolean; levelMinutesDelta?: number }
  ) => void;
  onFinishCall: (
    conv: Conversation,
    wordsDelta: number,
    secondsDelta: number,
    analyzeNow: boolean,
    markSessionCompleted?: boolean,
    levelMinutesDelta?: number
  ) => void;
  onContinueInChat?: (
    conv: Conversation,
    wordsDelta: number,
    secondsDelta: number,
    markSessionCompleted?: boolean,
    levelMinutesDelta?: number
  ) => void;
}

interface SpeechRecLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }> }) => void) | null;
  onspeechend?: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function LiveCallView({
  profile,
  topic,
  roleplay,
  initialConversation,
  onChangeSpeed,
  onSyncCallProgress,
  onFinishCall,
  onContinueInChat,
}: LiveCallViewProps) {
  const [callState, setCallState] = useState<CallState>('idle');
  const [turnState, setTurnState] = useState<TurnState>('idle');
  const [muted, setMuted] = useState(false);
  const [duration, setDuration] = useState(0);
  const [transcript, setTranscript] = useState<ChatMessage[]>(() =>
    initialConversation?.messages ? [...initialConversation.messages] : []
  );
  const [liveUserCaption, setLiveUserCaption] = useState('');
  const [streamingMaxText, setStreamingMaxText] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [manualText, setManualText] = useState('');
  const [engineLabel, setEngineLabel] = useState<string>('');
  const [lastLatencyMs, setLastLatencyMs] = useState<number | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const inputCtxRef = useRef<AudioContext | null>(null);
  const outputCtxRef = useRef<AudioContext | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const nextStartTimeRef = useRef<number>(0);
  const activeSourcesRef = useRef<AudioBufferSourceNode[]>([]);
  const mutedRef = useRef(false);
  const callStateRef = useRef<CallState>('idle');
  const transcriptRef = useRef<ChatMessage[]>(transcript);
  const durationRef = useRef<number>(0);
  const liveUserCaptionRef = useRef<string>('');
  const streamingMaxTextRef = useRef<string>('');
  const recognitionRef = useRef<SpeechRecLike | null>(null);
  const timerRef = useRef<number | null>(null);
  const turnStartTimeRef = useRef<number>(0);
  const measuredThisTurnRef = useRef<boolean>(false);
  const liveSttStartRef = useRef<number>(0);
  const liveSttRecordedThisTurnRef = useRef<boolean>(false);
  const liveLlmStartRef = useRef<number>(0);
  const liveLlmRecordedThisTurnRef = useRef<boolean>(false);
  const liveAudioStartRef = useRef<number>(0);
  const liveFirstAudioAtRef = useRef<number>(0);
  const liveAudioChunksRef = useRef<number>(0);
  const liveOutputTextRef = useRef<string>('');
  const mountedRef = useRef<boolean>(true);

  const callIdRef = useRef<string>(
    initialConversation?.id || `call-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  );
  const baseConversationRef = useRef<Conversation | null>(initialConversation ?? null);
  const baseDurationSecondsRef = useRef<number>(initialConversation?.durationSeconds ?? 0);
  const seededIdsRef = useRef<Set<string>>(
    new Set((initialConversation?.messages || []).map((m) => m.id))
  );
  const syncedWordCountByIdRef = useRef<Map<string, number>>(
    new Map(
      (initialConversation?.messages || [])
        .filter((m) => m.role === 'user')
        .map((m) => [m.id, countWords(m.text)])
    )
  );
  const syncedSecondsRef = useRef<number>(0);
  const creditedLevelMinutesRef = useRef<number>(0);
  const lastSyncedDigestRef = useRef<string>('');
  const sessionCountedRef = useRef<boolean>(false);
  const explicitlyFinishedRef = useRef<boolean>(false);
  const callbacksRef = useRef({ onSyncCallProgress, onFinishCall, onContinueInChat });

  callbacksRef.current = { onSyncCallProgress, onFinishCall, onContinueInChat };
  mutedRef.current = muted;
  callStateRef.current = callState;
  transcriptRef.current = transcript;
  durationRef.current = duration;

  const setLiveUserCaptionSync = (next: string) => {
    liveUserCaptionRef.current = next;
    if (mountedRef.current) {
      setLiveUserCaption(next);
    }
  };

  const setStreamingMaxTextSync = (next: string) => {
    streamingMaxTextRef.current = next;
    if (mountedRef.current) {
      setStreamingMaxText(next);
    }
  };

  const setCallStateSync = (next: CallState) => {
    callStateRef.current = next;
    if (mountedRef.current) {
      setCallState(next);
    }
  };

  const commitCallProgress = (opts: { flushPartials: boolean; minimumTotalSeconds?: number }) => {
    const { conversation, finalMessages } = flushLiveTranscriptSnapshot({
      baseConversation: baseConversationRef.current,
      callId: callIdRef.current,
      messages: transcriptRef.current,
      partialUserCaption: opts.flushPartials ? liveUserCaptionRef.current : '',
      partialMaxText: opts.flushPartials ? streamingMaxTextRef.current : '',
      topicTitle: topic?.title,
      roleplay: roleplay ? { id: roleplay.id, title: roleplay.title } : null,
      elapsedSeconds: durationRef.current,
      baseDurationSeconds: baseDurationSecondsRef.current,
    });

    const { wordsDelta, updatedWordCounts } = computeUnsyncedUserWords(
      finalMessages,
      syncedWordCountByIdRef.current
    );
    updatedWordCounts.forEach(({ id, count }) => syncedWordCountByIdRef.current.set(id, count));

    const hasNewMessages = finalMessages.length > seededIdsRef.current.size;
    const hasNewUserTurn = finalMessages.some(
      (m) => m.role === 'user' && !seededIdsRef.current.has(m.id)
    );
    const shouldMarkSession = hasNewUserTurn && !sessionCountedRef.current;
    if (shouldMarkSession) {
      sessionCountedRef.current = true;
    }

    const effectiveTotalSeconds = Math.max(
      durationRef.current,
      hasNewUserTurn ? opts.minimumTotalSeconds || 0 : 0
    );
    const secondsDelta = Math.max(0, effectiveTotalSeconds - syncedSecondsRef.current);
    syncedSecondsRef.current += secondsDelta;

    const targetLevelMinutes = sessionCountedRef.current
      ? Math.max(1, Math.floor(syncedSecondsRef.current / 60))
      : Math.floor(syncedSecondsRef.current / 60);
    const levelMinutesDelta = Math.max(0, targetLevelMinutes - creditedLevelMinutesRef.current);
    creditedLevelMinutesRef.current += levelMinutesDelta;

    const digest = `${finalMessages.length}:${finalMessages[finalMessages.length - 1]?.text.length ?? 0}`;
    const hasTranscriptGrowth = digest !== lastSyncedDigestRef.current;
    lastSyncedDigestRef.current = digest;

    return {
      conversation: {
        ...conversation,
        durationSeconds: baseDurationSecondsRef.current + syncedSecondsRef.current,
      },
      finalMessages,
      wordsDelta,
      secondsDelta,
      levelMinutesDelta,
      shouldMarkSession,
      hasNewMessages,
      hasTranscriptGrowth,
    };
  };

  // Incrementally persist live call turns so navigating away or reloading never loses progress
  useEffect(() => {
    if (callState !== 'live' && callState !== 'fallback') return;
    if (transcript.length <= seededIdsRef.current.size) return;
    const snapshot = commitCallProgress({ flushPartials: false });
    if (
      snapshot.hasNewMessages &&
      (snapshot.hasTranscriptGrowth ||
        snapshot.wordsDelta > 0 ||
        snapshot.secondsDelta > 0 ||
        snapshot.levelMinutesDelta > 0 ||
        snapshot.shouldMarkSession)
    ) {
      callbacksRef.current.onSyncCallProgress?.(
        snapshot.conversation,
        snapshot.wordsDelta,
        snapshot.secondsDelta,
        {
          markSessionCompleted: snapshot.shouldMarkSession,
          setActive: false,
          levelMinutesDelta: snapshot.levelMinutesDelta,
        }
      );
    }
  }, [transcript, callState]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (!explicitlyFinishedRef.current) {
        const snapshot = commitCallProgress({ flushPartials: true });
        if (
          snapshot.hasNewMessages ||
          snapshot.wordsDelta > 0 ||
          snapshot.secondsDelta > 0 ||
          snapshot.levelMinutesDelta > 0 ||
          snapshot.shouldMarkSession
        ) {
          callbacksRef.current.onSyncCallProgress?.(
            snapshot.conversation,
            snapshot.wordsDelta,
            snapshot.secondsDelta,
            {
              markSessionCompleted: snapshot.shouldMarkSession,
              setActive: true,
              levelMinutesDelta: snapshot.levelMinutesDelta,
            }
          );
        }
      }
      cleanupMedia();
      maxVoiceEngine.stop();
    };
  }, []);

  const stopOutputAudio = () => {
    activeSourcesRef.current.forEach((src) => {
      try {
        src.onended = null;
        src.stop();
        src.disconnect();
      } catch {
        // Ignore already stopped
      }
    });
    activeSourcesRef.current = [];
    if (outputCtxRef.current && outputCtxRef.current.state !== 'closed') {
      nextStartTimeRef.current = outputCtxRef.current.currentTime;
    }
    maxVoiceEngine.stop();
  };

  const cleanupMedia = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // Ignore
      }
      recognitionRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.onmessage = null;
        wsRef.current.onclose = null;
        wsRef.current.onerror = null;
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.onaudioprocess = null;
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    if (inputCtxRef.current) {
      void inputCtxRef.current.close().catch(() => {});
      inputCtxRef.current = null;
    }
    stopOutputAudio();
    if (outputCtxRef.current) {
      void outputCtxRef.current.close().catch(() => {});
      outputCtxRef.current = null;
    }
    setStreamingMaxTextSync('');
    setLiveUserCaptionSync('');
  };

  const appendOrExtendMessage = (role: 'user' | 'max', text: string, mergeIfLast = false, latencyMs?: number) => {
    const clean = text.trim();
    if (!clean || !mountedRef.current) return;
    const prev = transcriptRef.current;
    const last = prev[prev.length - 1];
    let next: ChatMessage[];
    if (
      mergeIfLast &&
      last &&
      !seededIdsRef.current.has(last.id) &&
      last.role === role &&
      Date.now() - new Date(last.timestamp).getTime() < 5000
    ) {
      next = [...prev];
      next[next.length - 1] = {
        ...last,
        text: `${last.text} ${clean}`.replace(/\s+/g, ' ').trim(),
      };
    } else {
      next = [
        ...prev,
        {
          id: `call-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role,
          text: clean,
          timestamp: new Date().toISOString(),
          latencyMs,
        },
      ];
    }
    transcriptRef.current = next;
    setTranscript(next);
  };

  const schedulePcmChunk = (base64Data: string) => {
    const ctx = outputCtxRef.current;
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => {});
    }
    if (turnStartTimeRef.current > 0 && !measuredThisTurnRef.current) {
      measuredThisTurnRef.current = true;
      setLastLatencyMs(Math.round(performance.now() - turnStartTimeRef.current));
    }
    const samples = decodeBase64PcmToFloat32(base64Data);
    if (samples.length === 0) return;
    const buffer = ctx.createBuffer(1, samples.length, 24000);
    buffer.copyToChannel(samples, 0);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    // Play at native 24kHz for natural warmth & clarity (no pitch-warping playbackRate!)
    source.connect(ctx.destination);
    const startAt = Math.max(ctx.currentTime + 0.025, nextStartTimeRef.current);
    source.start(startAt);
    nextStartTimeRef.current = startAt + buffer.duration;
    activeSourcesRef.current.push(source);
    setTurnState('speaking');
    source.onended = () => {
      activeSourcesRef.current = activeSourcesRef.current.filter((s) => s !== source);
      if (activeSourcesRef.current.length === 0 && callStateRef.current === 'live') {
        setTurnState('listening');
      }
    };
  };

  const prepareCallTrackingForStart = () => {
    if (explicitlyFinishedRef.current) {
      explicitlyFinishedRef.current = false;
      creditedLevelMinutesRef.current = 0;
      if (!baseConversationRef.current) {
        callIdRef.current = `call-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        baseDurationSecondsRef.current = 0;
        seededIdsRef.current = new Set();
        syncedWordCountByIdRef.current = new Map();
        syncedSecondsRef.current = 0;
        lastSyncedDigestRef.current = '';
        sessionCountedRef.current = false;
        setTranscript([]);
        transcriptRef.current = [];
      } else {
        // Continuing an existing conversation again right after ending
        baseDurationSecondsRef.current += syncedSecondsRef.current;
        seededIdsRef.current = new Set(transcriptRef.current.map((m) => m.id));
        syncedWordCountByIdRef.current = new Map(
          transcriptRef.current
            .filter((m) => m.role === 'user')
            .map((m) => [m.id, countWords(m.text)])
        );
        syncedSecondsRef.current = 0;
        lastSyncedDigestRef.current = `${transcriptRef.current.length}:${transcriptRef.current[transcriptRef.current.length - 1]?.text.length ?? 0}`;
        sessionCountedRef.current = false;
      }
    }
  };

  const startTimer = () => {
    if (timerRef.current) window.clearInterval(timerRef.current);
    durationRef.current = 0;
    setDuration(0);
    timerRef.current = window.setInterval(() => {
      durationRef.current += 1;
      setDuration((d) => d + 1);
    }, 1000);
  };

  const startTurnTakingFallback = async (reason?: string) => {
    if (!mountedRef.current) return;
    prepareCallTrackingForStart();
    cleanupMedia();
    setCallStateSync('fallback');
    setEngineLabel('Streaming turn-taking mode (STT + Gemini Stream TTS)');
    setErrorMsg(reason || null);
    startTimer();

    const existingMessages = transcriptRef.current;
    const lastExisting = existingMessages[existingMessages.length - 1];

    if (existingMessages.length > 0 && lastExisting?.role === 'user') {
      // User already sent a message in text chat right before switching to call -> answer it immediately!
      await runFallbackStreamTurn(existingMessages);
      return;
    }

    const greeting =
      existingMessages.length > 0
        ? `I'm right here on the call with you! Feel free to speak whenever you're ready to continue.`
        : roleplay
          ? roleplay.starterLine
          : topic
            ? topic.starterPrompt
            : `Hi ${profile.name || 'there'}! Good to hear from you. How has your day been going?`;
    appendOrExtendMessage('max', greeting);
    setTurnState('speaking');

    const res = await maxVoiceEngine.speak(greeting, {
      voice: profile.voice.voiceId,
      accent: profile.voice.accent,
      speakingSpeed: profile.voice.speakingSpeed,
      qualityMode: profile.voice.qualityMode,
    });
    if (!mountedRef.current) return;
    if (res.ttfaMs) setLastLatencyMs(res.ttfaMs);

    if (callStateRef.current === 'fallback' && !mutedRef.current) {
      startFallbackListening();
    } else if (callStateRef.current === 'fallback') {
      setTurnState('idle');
    }
  };

  const startFallbackListening = () => {
    if (!mountedRef.current || callStateRef.current !== 'fallback') return;
    if (mutedRef.current) {
      setTurnState('idle');
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecLike;
      webkitSpeechRecognition?: new () => SpeechRecLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;
    if (!SpeechRec) {
      setTurnState('idle');
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang =
        profile.voice.accent === 'british'
          ? 'en-GB'
          : profile.voice.accent === 'australian'
            ? 'en-AU'
            : profile.voice.accent === 'indian'
              ? 'en-IN'
              : 'en-US';
      rec.continuous = false;
      rec.interimResults = true;
      let latest = '';
      const startedAt = performance.now();
      let lastResultAt = 0;
      let speechEndedAt = 0;

      rec.onresult = (event) => {
        if (!mountedRef.current) return;
        lastResultAt = performance.now();
        let combined = '';
        for (let i = 0; i < event.results.length; i += 1) {
          combined += event.results[i][0].transcript;
        }
        latest = combined;
        setLiveUserCaptionSync(combined);
      };
      rec.onspeechend = () => {
        if (!speechEndedAt) speechEndedAt = performance.now();
      };
      rec.onerror = (ev) => {
        if (!mountedRef.current) return;
        if (ev.error === 'not-allowed') {
          setErrorMsg('Microphone permission denied. Type a reply below or allow mic access.');
        }
      };
      rec.onend = () => {
        if (!mountedRef.current) return;
        setLiveUserCaptionSync('');
        if (latest.trim() && callStateRef.current === 'fallback') {
          const base = speechEndedAt || lastResultAt || startedAt;
          latencyStore.record({
            stage: 'stt',
            source: 'call-browser-stt',
            durationMs: Math.max(1, Math.round(performance.now() - base)),
            provider: 'web-speech-recognition',
          });
          void handleFallbackUserTurn(latest.trim());
        } else if (callStateRef.current === 'fallback' && !mutedRef.current) {
          setTurnState('idle');
        }
      };
      recognitionRef.current = rec;
      setTurnState('listening');
      rec.start();
    } catch {
      if (mountedRef.current) setTurnState('idle');
    }
  };

  const runFallbackStreamTurn = async (messagesForTurn: ChatMessage[]) => {
    if (!mountedRef.current) return;
    setTurnState('thinking');
    setStreamingMaxTextSync('');
    turnStartTimeRef.current = performance.now();
    measuredThisTurnRef.current = false;

    try {
      const result = await maxVoiceEngine.streamVoiceTurn(
        {
          messages: messagesForTurn.map((m) => ({ role: m.role, text: m.text })),
          level: profile.level,
          accent: profile.voice.accent,
          voice: profile.voice.voiceId,
          speakingSpeed: profile.voice.speakingSpeed,
          qualityMode: profile.voice.qualityMode,
          learnerName: profile.name,
          topic: topic?.title || baseConversationRef.current?.topic,
          roleplay: roleplay ? { title: roleplay.title, maxRole: roleplay.maxRole, scenario: roleplay.scenario } : null,
        },
        {
          onTextDelta: (partial) => {
            if (mountedRef.current) setStreamingMaxTextSync(partial);
          },
          onFirstAudio: (ttfaMs) => {
            if (!mountedRef.current) return;
            setLastLatencyMs(ttfaMs);
            setTurnState('speaking');
          },
        }
      );

      if (!mountedRef.current) return;
      setStreamingMaxTextSync('');
      if (result.reply) {
        appendOrExtendMessage('max', result.reply, false, result.ttfaMs || undefined);
      }
      if (callStateRef.current === 'fallback' && !mutedRef.current) {
        startFallbackListening();
      } else {
        setTurnState('idle');
      }
    } catch (err) {
      if (!mountedRef.current) return;
      setStreamingMaxTextSync('');
      setErrorMsg(err instanceof Error ? err.message : 'Unable to generate Max’s response.');
      setTurnState('idle');
    }
  };

  const handleFallbackUserTurn = async (text: string) => {
    if (!text.trim() || !mountedRef.current) return;
    appendOrExtendMessage('user', text);
    await runFallbackStreamTurn([...transcriptRef.current]);
  };

  const startCall = async () => {
    if (!mountedRef.current) return;
    prepareCallTrackingForStart();
    setErrorMsg(null);
    if (!baseConversationRef.current) {
      setTranscript([]);
      transcriptRef.current = [];
    }
    setLastLatencyMs(null);
    setCallStateSync('connecting');
    setTurnState('idle');
    setMuted(false);

    // Pre-warm output AudioContext synchronously inside user click gesture
    try {
      const outCtx = new AudioContext({ sampleRate: 24000 });
      outputCtxRef.current = outCtx;
      nextStartTimeRef.current = outCtx.currentTime;
      if (outCtx.state === 'suspended') {
        void outCtx.resume().catch(() => {});
      }
    } catch {
      // Handled below
    }

    // Request echo-cancelled, noise-suppressed mono mic audio for accurate speech recognition
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return;
      }
      micStreamRef.current = stream;
    } catch {
      if (!mountedRef.current) return;
      setErrorMsg('Microphone permission is needed for live calling. You can grant permission or use streaming text/voice mode below.');
      setCallStateSync('fallback');
      setEngineLabel('Streaming voice fallback (mic unavailable)');
      startTimer();
      const existing = transcriptRef.current;
      if (existing.length > 0 && existing[existing.length - 1].role === 'user') {
        void runFallbackStreamTurn(existing);
        return;
      }
      const greet =
        existing.length > 0
          ? `I'm on the line now—type below or allow mic access to keep talking.`
          : roleplay
            ? roleplay.starterLine
            : topic
              ? topic.starterPrompt
              : `Hi ${profile.name || 'there'}! I'm Max. Type below or allow mic access and let's talk.`;
      appendOrExtendMessage('max', greet);
      void maxVoiceEngine
        .speak(greet, {
          voice: profile.voice.voiceId,
          accent: profile.voice.accent,
          speakingSpeed: profile.voice.speakingSpeed,
          qualityMode: profile.voice.qualityMode,
        })
        .then((r) => {
          if (mountedRef.current && r.ttfaMs) setLastLatencyMs(r.ttfaMs);
        });
      return;
    }

    try {
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const contextSummary = buildLiveContextSummary(transcriptRef.current);
      const params = new URLSearchParams({
        level: profile.level,
        voice: profile.voice.voiceId,
        accent: profile.voice.accent,
        name: profile.name || '',
        topic: topic?.title || baseConversationRef.current?.topic || '',
        roleplayTitle: roleplay?.title || '',
        roleplayRole: roleplay?.maxRole || '',
        roleplayScenario: roleplay?.scenario || '',
        context: contextSummary,
      });

      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/live?${params.toString()}`);
      wsRef.current = ws;

      let connected = false;
      const fallbackTimer = window.setTimeout(() => {
        if (mountedRef.current && !connected && callStateRef.current === 'connecting') {
          void startTurnTakingFallback('Live audio bridge took too long. Switched to streaming turn-taking mode.');
        }
      }, 5000);

      ws.onmessage = (event) => {
        if (!mountedRef.current) return;
        try {
          const msg = JSON.parse(event.data) as {
            type?: string;
            status?: string;
            data?: string;
            text?: string;
            message?: string;
            chunks?: number;
            ttsStreamMs?: number;
            audioDurationMs?: number;
            model?: string;
          };
          if (msg.type === 'status' && msg.status === 'connected') {
            connected = true;
            window.clearTimeout(fallbackTimer);
            setCallStateSync('live');
            setTurnState('listening');
            setEngineLabel('Gemini Live real-time audio (16kHz resampled + VAD)');
            startTimer();
            turnStartTimeRef.current = performance.now();
            measuredThisTurnRef.current = false;

            // Use native device sample rate and explicitly resample to true 16kHz Int16 PCM!
            const inputCtx = new AudioContext();
            inputCtxRef.current = inputCtx;
            if (inputCtx.state === 'suspended') {
              void inputCtx.resume().catch(() => {});
            }
            const actualRate = inputCtx.sampleRate;
            const bufferSize = actualRate > 24000 ? 2048 : 1024;
            const source = inputCtx.createMediaStreamSource(stream);
            const processor = inputCtx.createScriptProcessor(bufferSize, 1, 1);
            processorRef.current = processor;
            source.connect(processor);
            processor.connect(inputCtx.destination);
            processor.onaudioprocess = (e) => {
              if (mutedRef.current || ws.readyState !== WebSocket.OPEN) return;
              const pcm16 = downsampleToInt16Pcm(e.inputBuffer.getChannelData(0), actualRate, 16000);
              if (pcm16.length > 0) {
                ws.send(JSON.stringify({ type: 'audio', audio: int16ToBase64(pcm16) }));
              }
            };
          } else if (msg.type === 'audio' && msg.data) {
            liveAudioChunksRef.current += 1;
            if (liveFirstAudioAtRef.current === 0) {
              const now = performance.now();
              liveFirstAudioAtRef.current = now;
              if (liveLlmStartRef.current > 0 && !liveLlmRecordedThisTurnRef.current) {
                liveLlmRecordedThisTurnRef.current = true;
                const llmMs = Math.max(1, Math.round(now - liveLlmStartRef.current));
                latencyStore.record({
                  stage: 'llm',
                  source: 'gemini-live-turn',
                  durationMs: llmMs,
                  firstByteMs: llmMs,
                  provider: 'gemini-4-live',
                });
              }
            }
            schedulePcmChunk(msg.data);
          } else if (msg.type === 'input_transcript' && msg.text) {
            const now = performance.now();
            if (liveSttStartRef.current > 0 && !liveSttRecordedThisTurnRef.current) {
              liveSttRecordedThisTurnRef.current = true;
              latencyStore.record({
                stage: 'stt',
                source: 'gemini-live-stt',
                durationMs: Math.max(1, Math.round(now - liveSttStartRef.current)),
                provider: 'gemini-4-live',
              });
            }
            turnStartTimeRef.current = now;
            measuredThisTurnRef.current = false;
            liveLlmStartRef.current = now;
            liveLlmRecordedThisTurnRef.current = false;
            liveAudioStartRef.current = now;
            liveFirstAudioAtRef.current = 0;
            liveAudioChunksRef.current = 0;
            liveOutputTextRef.current = '';
            appendOrExtendMessage('user', msg.text, true);
          } else if (msg.type === 'output_transcript' && msg.text) {
            const now = performance.now();
            liveOutputTextRef.current = `${liveOutputTextRef.current} ${msg.text}`.trim();
            if (liveLlmStartRef.current > 0 && !liveLlmRecordedThisTurnRef.current) {
              liveLlmRecordedThisTurnRef.current = true;
              const llmMs = Math.max(1, Math.round(now - liveLlmStartRef.current));
              latencyStore.record({
                stage: 'llm',
                source: 'gemini-live-turn',
                durationMs: llmMs,
                firstByteMs: llmMs,
                tokensOrWords: countWords(liveOutputTextRef.current),
                provider: 'gemini-4-live',
              });
            }
            appendOrExtendMessage('max', msg.text, true);
          } else if (msg.type === 'interrupted') {
            liveSttStartRef.current = 0;
            liveSttRecordedThisTurnRef.current = false;
            liveLlmStartRef.current = 0;
            liveLlmRecordedThisTurnRef.current = false;
            liveAudioStartRef.current = 0;
            liveFirstAudioAtRef.current = 0;
            liveAudioChunksRef.current = 0;
            liveOutputTextRef.current = '';
            stopOutputAudio();
            setTurnState('listening');
          } else if (msg.type === 'turn_complete') {
            if (liveFirstAudioAtRef.current > 0 || (msg.chunks && msg.chunks > 0)) {
              const now = performance.now();
              const ttfa =
                liveFirstAudioAtRef.current > 0 && liveAudioStartRef.current > 0
                  ? Math.max(1, Math.round(liveFirstAudioAtRef.current - liveAudioStartRef.current))
                  : undefined;
              const clientStreamMs =
                liveFirstAudioAtRef.current > 0
                  ? Math.max(1, Math.round(now - (liveAudioStartRef.current || liveFirstAudioAtRef.current)))
                  : 1;
              latencyStore.record({
                stage: 'tts',
                source: 'gemini-live-audio',
                durationMs: msg.ttsStreamMs || clientStreamMs,
                firstByteMs: ttfa,
                chunks: msg.chunks || liveAudioChunksRef.current || undefined,
                audioDurationMs: msg.audioDurationMs || undefined,
                provider: msg.model || 'gemini-4-live',
              });
            }
            liveSttStartRef.current = 0;
            liveSttRecordedThisTurnRef.current = false;
            liveLlmStartRef.current = 0;
            liveLlmRecordedThisTurnRef.current = false;
            liveAudioStartRef.current = 0;
            liveFirstAudioAtRef.current = 0;
            liveAudioChunksRef.current = 0;
            liveOutputTextRef.current = '';
            if (activeSourcesRef.current.length === 0) setTurnState('listening');
          } else if (msg.type === 'error') {
            window.clearTimeout(fallbackTimer);
            if (!connected) {
              void startTurnTakingFallback(msg.message);
            } else {
              setErrorMsg(msg.message || 'Live connection interrupted.');
            }
          }
        } catch {
          // Ignore malformed message
        }
      };

      ws.onerror = () => {
        window.clearTimeout(fallbackTimer);
        if (mountedRef.current && !connected && callStateRef.current === 'connecting') {
          void startTurnTakingFallback('Live WebSocket unavailable. Using streaming turn-taking mode instead.');
        }
      };

      ws.onclose = () => {
        window.clearTimeout(fallbackTimer);
        if (mountedRef.current && !connected && callStateRef.current === 'connecting') {
          void startTurnTakingFallback('Live audio bridge closed early. Switched to streaming turn-taking mode.');
        }
      };
    } catch {
      void startTurnTakingFallback('Could not open live call stream. Switched to streaming turn-taking mode.');
    }
  };

  const handleInterrupt = () => {
    stopOutputAudio();
    setStreamingMaxTextSync('');
    setTurnState('listening');
    if (callStateRef.current === 'fallback' && !mutedRef.current) {
      startFallbackListening();
    }
  };

  const handleToggleMute = () => {
    const next = !muted;
    mutedRef.current = next;
    setMuted(next);
    if (next) {
      recognitionRef.current?.stop();
      setTurnState('idle');
    } else if (callStateRef.current === 'fallback') {
      startFallbackListening();
    } else {
      setTurnState('listening');
    }
  };

  const handleFinishTurn = () => {
    if (callStateRef.current === 'live' && wsRef.current?.readyState === WebSocket.OPEN) {
      const now = performance.now();
      turnStartTimeRef.current = now;
      measuredThisTurnRef.current = false;
      liveSttStartRef.current = now;
      liveSttRecordedThisTurnRef.current = false;
      liveLlmStartRef.current = now;
      liveLlmRecordedThisTurnRef.current = false;
      liveAudioStartRef.current = now;
      liveFirstAudioAtRef.current = 0;
      liveAudioChunksRef.current = 0;
      liveOutputTextRef.current = '';
      wsRef.current.send(JSON.stringify({ type: 'audio_end' }));
      setTurnState('thinking');
    } else if (callStateRef.current === 'fallback' && recognitionRef.current) {
      recognitionRef.current.stop();
    }
  };

  const handleEndCall = (analyzeNow: boolean) => {
    const snapshot = commitCallProgress({ flushPartials: true, minimumTotalSeconds: 10 });
    explicitlyFinishedRef.current = true;
    if (baseConversationRef.current) {
      baseConversationRef.current = snapshot.conversation;
    }
    cleanupMedia();
    setCallStateSync('idle');
    setTurnState('idle');
    setTranscript(snapshot.finalMessages);
    transcriptRef.current = snapshot.finalMessages;

    if (snapshot.hasNewMessages || snapshot.wordsDelta > 0 || snapshot.shouldMarkSession) {
      callbacksRef.current.onFinishCall(
        snapshot.conversation,
        snapshot.wordsDelta,
        snapshot.secondsDelta,
        analyzeNow,
        snapshot.shouldMarkSession,
        snapshot.levelMinutesDelta
      );
    }
  };

  const handleContinueInChatClick = () => {
    if (!callbacksRef.current.onContinueInChat) return;
    const snapshot = commitCallProgress({ flushPartials: true });
    explicitlyFinishedRef.current = true;
    cleanupMedia();
    setCallStateSync('idle');
    setTurnState('idle');
    setTranscript(snapshot.finalMessages);
    transcriptRef.current = snapshot.finalMessages;
    callbacksRef.current.onContinueInChat(
      snapshot.conversation,
      snapshot.wordsDelta,
      snapshot.secondsDelta,
      snapshot.shouldMarkSession,
      snapshot.levelMinutesDelta
    );
  };

  const handleSendManual = (e: React.FormEvent) => {
    e.preventDefault();
    const text = manualText.trim();
    if (!text) return;
    setManualText('');
    if (callStateRef.current === 'live' && wsRef.current?.readyState === WebSocket.OPEN) {
      const now = performance.now();
      turnStartTimeRef.current = now;
      measuredThisTurnRef.current = false;
      liveLlmStartRef.current = now;
      liveLlmRecordedThisTurnRef.current = false;
      liveAudioStartRef.current = now;
      liveFirstAudioAtRef.current = 0;
      liveAudioChunksRef.current = 0;
      liveOutputTextRef.current = '';
      appendOrExtendMessage('user', text);
      wsRef.current.send(JSON.stringify({ type: 'text', text }));
      setTurnState('thinking');
    } else if (callStateRef.current === 'fallback') {
      void handleFallbackUserTurn(text);
    }
  };

  const inCall = callState === 'live' || callState === 'fallback';

  return (
    <div className="min-h-[calc(100vh-8.5rem)] md:min-h-[calc(100vh-3rem)] rounded-3xl border border-white/10 bg-[#0A0C11] overflow-hidden flex flex-col">
      {profile.developerLatencyHud && <LiveLatencyHud />}
      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12">
      <LiveCallStage
        profile={profile}
        topic={topic}
        roleplay={roleplay}
        conversationTitle={roleplay?.title || topic?.title || baseConversationRef.current?.title || 'Voice call with Max'}
        engineLabel={engineLabel}
        lastLatencyMs={lastLatencyMs}
        onChangeSpeed={onChangeSpeed}
        duration={duration}
        callState={callState}
        turnState={turnState}
        muted={muted}
        inCall={inCall}
        errorMsg={errorMsg}
        onStartCall={() => void startCall()}
        onStartFallback={(reason) => { void startTurnTakingFallback(reason); }}
        onCancelCall={() => handleEndCall(false)}
        onToggleMute={handleToggleMute}
        onFinishTurn={handleFinishTurn}
        onInterrupt={handleInterrupt}
        onFallbackListen={startFallbackListening}
        onEndCall={() => handleEndCall(true)}
      />
      <LiveCallTranscriptPanel
        transcript={transcript}
        streamingMaxText={streamingMaxText}
        liveUserCaption={liveUserCaption}
        profile={profile}
        inCall={inCall}
        canContinueInChat={Boolean(onContinueInChat)}
        handleContinueInChatClick={handleContinueInChatClick}
        handleSendManual={handleSendManual}
        manualText={manualText}
        onManualTextChange={setManualText}
      />
      </div>
    </div>
  );
}
