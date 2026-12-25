import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Hand,
  Loader2,
  MessageSquare,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Send,
  Volume2,
  Zap,
} from 'lucide-react';
import type { ChatMessage, Conversation, PracticeTopic, RoleplayScenario, UserProfile } from '../types';
import { latencyStore } from '../services/latencyStore';
import { maxVoiceEngine } from '../services/voiceEngine';
import { formatDuration, countWords } from '../utils/analytics';
import {
  buildLiveContextSummary,
  computeUnsyncedUserWords,
  flushLiveTranscriptSnapshot,
} from '../utils/conversationSync';
import { downsampleToInt16Pcm, int16ToBase64 } from '../utils/learning';
import { LiveLatencyHud } from './LiveLatencyHud';
import { MaxAvatar } from './MaxAvatar';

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

type CallState = 'idle' | 'connecting' | 'live' | 'fallback' | 'error';
type TurnState = 'idle' | 'listening' | 'thinking' | 'speaking';

function decodeBase64PcmToFloat32(base64: string): Float32Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const sampleCount = Math.floor(bytes.byteLength / 2);
  const samples = new Float32Array(new ArrayBuffer(sampleCount * 4));
  for (let i = 0; i < sampleCount; i += 1) {
    samples[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return samples;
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
  const captionEndRef = useRef<HTMLDivElement>(null);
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

  useEffect(() => {
    captionEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [transcript.length, liveUserCaption, streamingMaxText]);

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
      {/* Main Voice Stage */}
      <div className="lg:col-span-7 p-6 sm:p-10 flex flex-col items-center justify-between bg-[radial-gradient(circle_at_50%_35%,rgba(79,124,255,0.14),transparent_60%)]">
        {/* Top status */}
        <div className="w-full flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-medium text-[#98A2B3] truncate">
              {roleplay
                ? roleplay.title
                : topic
                  ? topic.title
                  : baseConversationRef.current?.title || 'Voice call with Max'}
            </p>
            <p className="text-[11px] text-[#667085] mt-0.5 truncate">
              {engineLabel || `${profile.level} level · Voice ${profile.voice.voiceId} · ${profile.voice.qualityMode === 'studio' ? 'Studio TTS' : 'Low-latency Live'}`}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {lastLatencyMs !== null && (
              <span
                className="inline-flex items-center gap-1 font-mono text-[11px] text-emerald-300 tabular-nums px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/20"
                title="Measured time to first audio chunk"
              >
                <Zap className="w-3 h-3" />
                {lastLatencyMs}ms
              </span>
            )}
            {onChangeSpeed && (
              <select
                aria-label="Call speaking speed"
                value={profile.voice.speakingSpeed}
                onChange={(e) => onChangeSpeed(Number(e.target.value))}
                className="h-8 px-2 rounded-lg bg-white/[0.06] border border-white/10 text-xs text-white focus:outline-none focus:border-[#4F7CFF]"
              >
                <option value={0.8}>0.8x</option>
                <option value={0.9}>0.9x</option>
                <option value={1}>1.0x</option>
                <option value={1.1}>1.1x</option>
                <option value={1.2}>1.2x</option>
              </select>
            )}
            <span className="font-mono text-sm text-white tabular-nums px-3 py-1 rounded-lg bg-white/[0.06] border border-white/10">
              {formatDuration(duration)}
            </span>
          </div>
        </div>

        {/* Center animated avatar + audio visualizer */}
        <div className="my-10 flex flex-col items-center text-center">
          <MaxAvatar size="xl" speaking={turnState === 'speaking'} listening={turnState === 'listening' && inCall && !muted} />

          <h2 className="mt-6 font-display text-2xl sm:text-3xl font-semibold text-white">Max</h2>
          <p className="mt-1.5 text-sm text-[#98A2B3]">
            {callState === 'idle' && 'Ready whenever you are. Echo-cancelled, fast turn-taking—interrupt anytime.'}
            {callState === 'connecting' && 'Connecting real-time audio with Max...'}
            {inCall && turnState === 'speaking' && 'Max is speaking...'}
            {inCall && turnState === 'listening' && (muted ? 'Microphone muted' : 'Listening to you...')}
            {inCall && turnState === 'thinking' && 'Responding right away...'}
            {inCall && turnState === 'idle' && 'Tap mic or type to continue'}
          </p>

          {/* Waveform bars */}
          <div className="mt-6 h-10 flex items-center justify-center gap-1.5" aria-hidden="true">
            {Array.from({ length: 11 }).map((_, idx) => (
              <span
                key={idx}
                className={`w-1 rounded-full transition-colors duration-200 ${
                  turnState === 'speaking'
                    ? 'bg-[#4F7CFF] animate-wave-bar'
                    : turnState === 'listening' && !muted && inCall
                      ? 'bg-emerald-400 animate-wave-bar'
                      : 'bg-white/15'
                }`}
                style={{
                  height: `${14 + ((idx * 9) % 24)}px`,
                  animationDelay: `${idx * 0.08}s`,
                }}
              />
            ))}
          </div>

          {errorMsg && (
            <div className="mt-5 max-w-md rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 flex items-start gap-2 text-left">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>

        {/* Bottom call controls */}
        <div className="w-full flex flex-col items-center gap-4">
          {callState === 'idle' ? (
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => void startCall()}
                className="min-h-[54px] px-8 py-3 rounded-full bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-semibold inline-flex items-center gap-2.5 transition-colors"
              >
                <Phone className="w-4 h-4" />
                Start live voice call
              </button>
              <button
                type="button"
                onClick={() => void startTurnTakingFallback('Started in streaming turn-taking voice mode.')}
                className="min-h-[46px] px-5 py-2.5 rounded-full border border-white/12 bg-[#141720] hover:bg-[#1B1F2B] text-xs font-medium text-[#C7CEDB] hover:text-white transition-colors"
              >
                Turn-taking mode
              </button>
            </div>
          ) : callState === 'connecting' ? (
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => handleEndCall(false)}
                className="min-h-[54px] px-7 py-3 rounded-full bg-white/10 hover:bg-white/15 text-white text-sm font-medium inline-flex items-center gap-2.5 transition-colors"
              >
                <Loader2 className="w-4 h-4 animate-spin" />
                Cancel connection
              </button>
              <button
                type="button"
                onClick={() => void startTurnTakingFallback('Switched to streaming turn-taking mode.')}
                className="min-h-[44px] px-4 py-2 rounded-full border border-white/12 text-xs text-[#98A2B3] hover:text-white transition-colors"
              >
                Use turn-taking mode
              </button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => {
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
                }}
                aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                className={`min-h-[52px] min-w-[52px] px-4 rounded-full border text-xs font-medium inline-flex items-center gap-2 transition-colors ${
                  muted
                    ? 'border-amber-400/50 bg-amber-500/20 text-amber-200'
                    : 'border-white/15 bg-[#141720] text-white hover:bg-[#1B1F2B]'
                }`}
              >
                {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                <span>{muted ? 'Unmute' : 'Mute'}</span>
              </button>

              {turnState === 'listening' && !muted && (
                <button
                  type="button"
                  onClick={handleFinishTurn}
                  className="min-h-[52px] px-4 rounded-full border border-emerald-500/35 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-200 text-xs font-medium inline-flex items-center gap-2 transition-colors"
                >
                  <Check className="w-4 h-4" />
                  Done speaking
                </button>
              )}

              {inCall && (
                <button
                  type="button"
                  onClick={handleInterrupt}
                  className="min-h-[52px] px-4 rounded-full border border-white/15 bg-[#141720] hover:bg-[#1B1F2B] text-white text-xs font-medium inline-flex items-center gap-2 transition-colors"
                  title="Stop audio output and reset turn"
                >
                  <Hand className="w-4 h-4 text-[#4F7CFF]" />
                  Interrupt
                </button>
              )}

              {callState === 'fallback' && !muted && (
                <button
                  type="button"
                  onClick={startFallbackListening}
                  className="min-h-[52px] px-4 rounded-full border border-emerald-500/40 bg-emerald-500/15 text-emerald-200 text-xs font-medium inline-flex items-center gap-2 transition-colors"
                  title="Start speaking your turn"
                >
                  <Volume2 className="w-4 h-4" />
                  Speak turn
                </button>
              )}

              <button
                type="button"
                onClick={() => handleEndCall(true)}
                className="min-h-[52px] px-6 rounded-full bg-rose-600 hover:bg-rose-500 text-white text-xs font-semibold inline-flex items-center gap-2 transition-colors"
              >
                <PhoneOff className="w-4 h-4" />
                End call
              </button>
            </div>
          )}
        </div>
      </div>

      {/* Live Transcription Panel */}
      <aside className="lg:col-span-5 border-t lg:border-t-0 lg:border-l border-white/8 bg-[#0E1016] flex flex-col max-h-[420px] lg:max-h-none">
        <div className="px-5 py-3.5 border-b border-white/8 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <h3 className="font-display text-sm font-semibold text-white">Live transcript</h3>
            <span className="text-[11px] text-[#667085] tabular-nums">{transcript.length} turns</span>
          </div>
          {onContinueInChat && (transcript.length > 0 || inCall) && (
            <button
              type="button"
              onClick={handleContinueInChatClick}
              className="min-h-[32px] px-2.5 rounded-lg border border-white/12 bg-white/[0.05] hover:bg-white/[0.1] text-xs font-medium text-white inline-flex items-center gap-1.5 transition-colors shrink-0"
            >
              <MessageSquare className="w-3.5 h-3.5 text-[#4F7CFF]" />
              <span>Continue in Chat</span>
            </button>
          )}
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-3">
          {transcript.length === 0 && !streamingMaxText ? (
            <p className="text-xs text-[#667085] leading-relaxed">
              Your live conversation with Max will appear here word for word. Echo cancellation, true 16kHz resampling, and streaming audio keep turn-taking fast and accurate.
            </p>
          ) : (
            transcript.map((m) => (
              <div
                key={m.id}
                className={`rounded-xl px-3.5 py-2.5 text-xs leading-relaxed ${
                  m.role === 'max'
                    ? 'bg-[#141720] border border-white/8 text-[#F5F7FA]'
                    : 'bg-[#4F7CFF]/20 border border-[#4F7CFF]/30 text-white ml-6'
                }`}
              >
                <div className="flex items-center justify-between gap-2 mb-0.5">
                  <span className="text-[10px] font-medium text-[#98A2B3]">
                    {m.role === 'max' ? 'Max' : profile.name || 'You'}
                  </span>
                  {m.latencyMs ? (
                    <span className="font-mono text-[10px] text-emerald-400/80 tabular-nums">{m.latencyMs}ms</span>
                  ) : null}
                </div>
                {m.text}
              </div>
            ))
          )}
          {streamingMaxText && (
            <div className="rounded-xl px-3.5 py-2.5 text-xs leading-relaxed bg-[#141720] border border-[#4F7CFF]/30 text-[#F5F7FA]">
              <span className="block text-[10px] font-medium text-[#4F7CFF] mb-0.5">Max</span>
              {streamingMaxText}
            </div>
          )}
          {liveUserCaption && (
            <div className="rounded-xl px-3.5 py-2.5 text-xs bg-emerald-500/10 border border-emerald-500/20 text-emerald-200 ml-6 italic">
              {liveUserCaption}...
            </div>
          )}
          <div ref={captionEndRef} />
        </div>

        {inCall && (
          <form onSubmit={handleSendManual} className="p-3 border-t border-white/8 flex items-center gap-2">
            <label htmlFor="live-call-text" className="sr-only">
              Type a response during the call
            </label>
            <input
              id="live-call-text"
              type="text"
              value={manualText}
              onChange={(e) => setManualText(e.target.value)}
              placeholder="Or type a line during the call..."
              className="flex-1 h-10 px-3 rounded-xl bg-[#141720] border border-white/10 text-xs text-white placeholder:text-[#667085] focus:outline-none focus:border-[#4F7CFF]"
            />
            <button
              type="submit"
              disabled={!manualText.trim()}
              aria-label="Send line"
              className="h-10 w-10 rounded-xl bg-[#4F7CFF] disabled:opacity-40 text-white flex items-center justify-center shrink-0"
            >
              <Send className="w-3.5 h-3.5" />
            </button>
          </form>
        )}
      </aside>
      </div>
    </div>
  );
}
