import { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  Check,
  Languages,
  Loader2,
  MessageSquarePlus,
  Mic,
  MicOff,
  PanelLeftOpen,
  Phone,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  X,
  BarChart3,
} from 'lucide-react';
import type {
  ChatMessage,
  Conversation,
  SuggestedWord,
  UserProfile,
  WordExplanation,
} from '../types';
import { explainTerm, sendMaxChat, transcribeAudioClip, translateMessage } from '../services/api';
import { latencyStore } from '../services/latencyStore';
import { maxVoiceEngine } from '../services/voiceEngine';
import { countWords } from '../utils/analytics';
import { getDisplayConversationTitle, mergeSyncedConversation } from '../utils/conversationSync';
import { ROLEPLAY_SCENARIOS } from '../data/catalog';
import { LiveLatencyHud } from './LiveLatencyHud';
import { MaxAvatar } from './MaxAvatar';

interface ChatViewProps {
  profile: UserProfile;
  conversations: Conversation[];
  activeConversation: Conversation | null;
  memoryNotes: string[];
  onSelectConversation: (id: string) => void;
  onNewConversation: () => void;
  onDeleteConversation: (id: string) => void;
  onMutateConversation: (
    convId: string,
    updater: (existing: Conversation) => Conversation,
    wordDelta: number,
    secondsDelta: number,
    options?: { setActive?: boolean }
  ) => void;
  onContinueInCall?: (conv: Conversation) => void;
  onSaveVocab: (word: SuggestedWord, source: string) => void;
  onUpdateVoiceSettings: (partial: Partial<UserProfile['voice']>) => void;
  onAnalyzeConversation: (conv: Conversation) => void;
  onBack?: () => void;
  analyzing: boolean;
  savedWordsLower: Set<string>;
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }>;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onspeechend?: (() => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

export function ChatView({
  profile,
  conversations,
  activeConversation,
  memoryNotes,
  onSelectConversation,
  onNewConversation,
  onDeleteConversation,
  onMutateConversation,
  onContinueInCall,
  onSaveVocab,
  onUpdateVoiceSettings,
  onAnalyzeConversation,
  onBack,
  analyzing,
  savedWordsLower,
}: ChatViewProps) {
  const [input, setInput] = useState('');
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [recording, setRecording] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [translatingId, setTranslatingId] = useState<string | null>(null);
  const [hiddenTranslationIds, setHiddenTranslationIds] = useState<Set<string>>(() => new Set());
  const [explaining, setExplaining] = useState(false);
  const [explainQuery, setExplainQuery] = useState('');
  const [explanation, setExplanation] = useState<WordExplanation | null>(null);
  const [showExplainModal, setShowExplainModal] = useState(false);
  const [playback, setPlayback] = useState<{
    playing: boolean;
    loading: boolean;
    text: string | null;
    provider: string | null;
    error: string | null;
  }>({ playing: false, loading: false, text: null, provider: null, error: null });

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const micStreamRef = useRef<MediaStream | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const sessionStartRef = useRef<number>(Date.now());
  const mountedRef = useRef(true);
  const activeConvIdRef = useRef<string | null>(activeConversation?.id ?? null);
  const sendAbortRef = useRef<AbortController | null>(null);
  const translateAbortRef = useRef<Map<string, AbortController>>(new Map());
  const pendingOptimisticConvRef = useRef<Conversation | null>(null);

  activeConvIdRef.current = activeConversation?.id ?? null;
  if (
    pendingOptimisticConvRef.current &&
    (!activeConversation ||
      activeConversation.id !== pendingOptimisticConvRef.current.id ||
      pendingOptimisticConvRef.current.messages.every((pm) =>
        activeConversation.messages.some((am) => am.id === pm.id)
      ))
  ) {
    pendingOptimisticConvRef.current = null;
  }

  const stopActiveInputAndAudio = (abortPendingSend = true) => {
    if (abortPendingSend && sendAbortRef.current) {
      sendAbortRef.current.abort();
      sendAbortRef.current = null;
    }
    if (abortPendingSend && translateAbortRef.current.size > 0) {
      translateAbortRef.current.forEach((ctrl) => ctrl.abort());
      translateAbortRef.current.clear();
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      recognitionRef.current = null;
    }
    if (mediaRecorderRef.current) {
      try {
        mediaRecorderRef.current.ondataavailable = null;
        mediaRecorderRef.current.onstop = null;
        if (mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {
        // Ignore stop errors
      }
      mediaRecorderRef.current = null;
    }
    if (micStreamRef.current) {
      micStreamRef.current.getTracks().forEach((t) => t.stop());
      micStreamRef.current = null;
    }
    maxVoiceEngine.stop();
  };

  useEffect(() => {
    mountedRef.current = true;
    const unsub = maxVoiceEngine.subscribe(setPlayback);
    return () => {
      mountedRef.current = false;
      unsub();
      stopActiveInputAndAudio(true);
    };
  }, []);

  useEffect(() => {
    sessionStartRef.current = Date.now();
    stopActiveInputAndAudio(true);
    setRecording(false);
    setSending(false);
    setTranslatingId(null);
    setError(null);
  }, [activeConversation?.id]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [activeConversation?.messages.length, sending]);

  const roleplay = activeConversation?.roleplayId
    ? ROLEPLAY_SCENARIOS.find((r) => r.id === activeConversation.roleplayId) || null
    : null;

  const speakMessage = (text: string) => {
    void maxVoiceEngine.speak(text, {
      voice: profile.voice.voiceId,
      accent: profile.voice.accent,
      speakingSpeed: profile.voice.speakingSpeed,
      qualityMode: profile.voice.qualityMode,
    });
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? input).trim();
    if (!text || sending || !activeConversation) return;

    const targetConvId = activeConversation.id;
    setError(null);
    setInput('');
    maxVoiceEngine.stop();

    const userMsg: ChatMessage = {
      id: `m-${Date.now()}-u`,
      role: 'user',
      text,
      timestamp: new Date().toISOString(),
    };

    const elapsedSec = Math.max(15, Math.min(300, Math.round((Date.now() - sessionStartRef.current) / 1000)));
    sessionStartRef.current = Date.now();
    const requestMessages = [...activeConversation.messages, userMsg];
    const nowIso = new Date().toISOString();

    pendingOptimisticConvRef.current = {
      ...activeConversation,
      title:
        activeConversation.messages.filter((m) => m.role === 'user').length === 0 &&
        activeConversation.title === 'New conversation'
          ? text.slice(0, 42)
          : activeConversation.title,
      messages: requestMessages,
      updatedAt: nowIso,
      durationSeconds: activeConversation.durationSeconds + elapsedSec,
    };

    onMutateConversation(
      targetConvId,
      (latest) => ({
        ...latest,
        title:
          latest.messages.filter((m) => m.role === 'user').length === 0 && latest.title === 'New conversation'
            ? text.slice(0, 42)
            : latest.title,
        messages: [...latest.messages, userMsg],
        updatedAt: nowIso,
        durationSeconds: latest.durationSeconds + elapsedSec,
      }),
      countWords(text),
      elapsedSec,
      { setActive: true }
    );

    const abortController = new AbortController();
    sendAbortRef.current = abortController;
    setSending(true);

    try {
      const response = await sendMaxChat(
        {
          messages: requestMessages.map((m) => ({ role: m.role, text: m.text })),
          level: profile.level,
          accent: profile.voice.accent,
          learnerName: profile.name,
          topic: activeConversation.topic,
          roleplay: roleplay
            ? { title: roleplay.title, maxRole: roleplay.maxRole, scenario: roleplay.scenario }
            : null,
          memoryNotes,
        },
        { signal: abortController.signal }
      );

      if (abortController.signal.aborted) return;

      const maxMsg: ChatMessage = {
        id: `m-${Date.now()}-m`,
        role: 'max',
        text: response.reply,
        timestamp: new Date().toISOString(),
        correction: response.correction,
        suggestedWords: response.suggestedWords,
        followUpHint: response.followUpHint,
      };

      onMutateConversation(
        targetConvId,
        (latest) => ({
          ...latest,
          messages: [...latest.messages, maxMsg],
          updatedAt: new Date().toISOString(),
        }),
        0,
        0,
        { setActive: false }
      );

      if (mountedRef.current && activeConvIdRef.current === targetConvId && profile.voice.autoSpeak) {
        speakMessage(response.reply);
      }
    } catch (err) {
      if (abortController.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      if (mountedRef.current && activeConvIdRef.current === targetConvId) {
        setError(err instanceof Error ? err.message : 'Unable to reach Max right now. Please try again.');
      }
    } finally {
      if (sendAbortRef.current === abortController) {
        sendAbortRef.current = null;
      }
      if (mountedRef.current) {
        setSending(false);
      }
    }
  };

  const handleToggleMic = async () => {
    if (recording) {
      recognitionRef.current?.stop();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      setRecording(false);
      return;
    }

    setError(null);
    maxVoiceEngine.stop();

    const win = window as unknown as {
      SpeechRecognition?: new () => SpeechRecognitionLike;
      webkitSpeechRecognition?: new () => SpeechRecognitionLike;
    };
    const SpeechRec = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (SpeechRec) {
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
        let finalText = '';
        const startedAt = performance.now();
        let lastResultAt = 0;
        let speechEndedAt = 0;

        rec.onresult = (event) => {
          lastResultAt = performance.now();
          let combined = '';
          for (let i = 0; i < event.results.length; i += 1) {
            combined += event.results[i][0].transcript;
            if (event.results[i].isFinal) {
              finalText = combined;
            }
          }
          setInput(combined);
        };
        rec.onspeechend = () => {
          if (!speechEndedAt) speechEndedAt = performance.now();
        };
        rec.onerror = (event) => {
          setRecording(false);
          if (event.error === 'not-allowed') {
            setError('Microphone permission was denied. Please allow microphone access in your browser settings.');
          } else if (event.error && event.error !== 'no-speech' && event.error !== 'aborted') {
            setError(`Speech recognition error: ${event.error}.`);
          }
        };
        rec.onend = () => {
          setRecording(false);
          if (finalText.trim()) {
            const base = speechEndedAt || lastResultAt || startedAt;
            latencyStore.record({
              stage: 'stt',
              source: 'chat-browser-stt',
              durationMs: Math.max(1, Math.round(performance.now() - base)),
              provider: 'web-speech-recognition',
            });
            setInput(finalText.trim());
          }
        };
        recognitionRef.current = rec;
        setRecording(true);
        rec.start();
        return;
      } catch {
        // Fall through to MediaRecorder + server transcription
      }
    }

    if (navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== 'undefined') {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        if (!mountedRef.current) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        micStreamRef.current = stream;
        const recorder = new MediaRecorder(stream);
        audioChunksRef.current = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data.size > 0) audioChunksRef.current.push(ev.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          if (micStreamRef.current === stream) micStreamRef.current = null;
          if (!mountedRef.current) return;
          const blob = new Blob(audioChunksRef.current, { type: recorder.mimeType || 'audio/webm' });
          if (blob.size === 0) return;
          setTranscribing(true);
          try {
            const base64 = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onloadend = () => {
                const res = String(reader.result || '');
                resolve(res.split(',')[1] || '');
              };
              reader.onerror = reject;
              reader.readAsDataURL(blob);
            });
            const result = await transcribeAudioClip(base64, blob.type || 'audio/webm');
            if (mountedRef.current && result.transcript) {
              setInput((prev) => (prev ? `${prev} ${result.transcript}` : result.transcript));
            }
          } catch (err) {
            if (mountedRef.current) {
              setError(err instanceof Error ? err.message : 'Transcription failed.');
            }
          } finally {
            if (mountedRef.current) {
              setTranscribing(false);
            }
          }
        };
        mediaRecorderRef.current = recorder;
        setRecording(true);
        recorder.start();
      } catch {
        if (mountedRef.current) {
          setError('Microphone access is unavailable. Please allow mic permissions or type your message.');
        }
      }
    } else {
      setError('Voice input is not supported in this browser. You can type your message directly.');
    }
  };

  const handleTranslate = async (msg: ChatMessage, forceRetranslate = false) => {
    if (!activeConversation) return;
    if (msg.translation && !forceRetranslate) {
      setHiddenTranslationIds((prev) => {
        const next = new Set(prev);
        if (next.has(msg.id)) {
          next.delete(msg.id);
        } else {
          next.add(msg.id);
        }
        return next;
      });
      return;
    }
    const targetConvId = activeConversation.id;
    const prevCtrl = translateAbortRef.current.get(msg.id);
    if (prevCtrl) prevCtrl.abort();
    const controller = new AbortController();
    translateAbortRef.current.set(msg.id, controller);

    setTranslatingId(msg.id);
    setError(null);
    try {
      const result = await translateMessage(
        msg.text,
        profile.translationLanguage || 'Spanish',
        { signal: controller.signal }
      );
      if (controller.signal.aborted) return;
      onMutateConversation(
        targetConvId,
        (latest) => ({
          ...latest,
          messages: latest.messages.map((m) =>
            m.id === msg.id ? { ...m, translation: result.translation } : m
          ),
        }),
        0,
        0,
        { setActive: false }
      );
      if (mountedRef.current) {
        setHiddenTranslationIds((prev) => {
          const next = new Set(prev);
          next.delete(msg.id);
          return next;
        });
      }
    } catch (err) {
      if (controller.signal.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        return;
      }
      if (mountedRef.current && activeConvIdRef.current === targetConvId) {
        setError(err instanceof Error ? err.message : 'Translation failed.');
      }
    } finally {
      if (translateAbortRef.current.get(msg.id) === controller) {
        translateAbortRef.current.delete(msg.id);
      }
      if (mountedRef.current) {
        setTranslatingId((curr) => (curr === msg.id ? null : curr));
      }
    }
  };

  const handleExplain = async (termToExplain: string, contextText = '') => {
    const clean = termToExplain.trim();
    if (!clean) return;
    setExplainQuery(clean);
    setShowExplainModal(true);
    setExplaining(true);
    setExplanation(null);
    try {
      const data = await explainTerm(clean, contextText, profile.level);
      setExplanation(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not explain this word.');
      setShowExplainModal(false);
    } finally {
      setExplaining(false);
    }
  };

  const lastFollowUp = [...(activeConversation?.messages || [])]
    .reverse()
    .find((m) => m.role === 'max' && m.followUpHint)?.followUpHint;

  const userTurnCount = activeConversation?.messages.filter((m) => m.role === 'user').length || 0;

  return (
    <div className="flex h-[calc(100vh-8.5rem)] md:h-[calc(100vh-3rem)] rounded-2xl border border-white/10 bg-[#0E1016] overflow-hidden relative">
      {/* History sidebar (desktop always visible, mobile drawer) */}
      <aside
        className={`${
          historyOpen ? 'translate-x-0' : '-translate-x-full'
        } md:translate-x-0 fixed md:static inset-y-0 left-0 z-40 w-72 md:w-64 bg-[#0B0D12] border-r border-white/8 flex flex-col transition-transform duration-200`}
      >
        <div className="p-4 border-b border-white/8 flex items-center justify-between gap-2">
          <h2 className="font-display text-sm font-semibold text-white">Conversations</h2>
          <button
            type="button"
            onClick={() => setHistoryOpen(false)}
            aria-label="Close conversation history"
            className="md:hidden min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-[#98A2B3] hover:text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3">
          <button
            type="button"
            onClick={() => {
              onNewConversation();
              setHistoryOpen(false);
            }}
            className="w-full min-h-[42px] px-3 py-2 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-xs font-medium inline-flex items-center justify-center gap-2 transition-colors"
          >
            <MessageSquarePlus className="w-4 h-4" />
            New chat with Max
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-2 pb-4 space-y-1">
          {conversations.length === 0 ? (
            <p className="px-3 py-6 text-xs text-[#667085] text-center">Your saved chats with Max appear here.</p>
          ) : (
            conversations.map((conv) => {
              const active = conv.id === activeConversation?.id;
              return (
                <div
                  key={conv.id}
                  className={`group flex items-center justify-between gap-1 rounded-xl px-2.5 py-2 transition-colors ${
                    active ? 'bg-[#1B1F2B] text-white' : 'text-[#98A2B3] hover:bg-white/[0.04] hover:text-white'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      onSelectConversation(conv.id);
                      setHistoryOpen(false);
                    }}
                    className="flex-1 min-w-0 text-left"
                  >
                    <p className="text-xs font-medium truncate">{conv.title}</p>
                    <p className="text-[11px] text-[#667085] capitalize mt-0.5">
                      {conv.mode} · {conv.messages.length} msgs
                    </p>
                  </button>
                  <button
                    type="button"
                    onClick={() => onDeleteConversation(conv.id)}
                    aria-label={`Delete conversation ${conv.title}`}
                    className="min-h-[32px] min-w-[32px] rounded-lg flex items-center justify-center opacity-0 group-hover:opacity-100 focus:opacity-100 text-[#667085] hover:text-rose-400 transition-opacity"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {historyOpen && (
        <div
          className="fixed inset-0 z-30 bg-black/60 md:hidden"
          onClick={() => setHistoryOpen(false)}
          aria-hidden="true"
        />
      )}

      {/* Main chat pane */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top bar */}
        <div className="px-4 py-3 border-b border-white/8 flex items-center justify-between gap-3 bg-[#0E1016]">
          <div className="flex items-center gap-2.5 min-w-0">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Back to home"
                className="min-h-[38px] min-w-[38px] rounded-lg bg-white/5 hover:bg-white/10 text-[#98A2B3] hover:text-white flex items-center justify-center transition-colors shrink-0"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setHistoryOpen(true)}
              aria-label="Open conversation history"
              className="md:hidden min-h-[38px] min-w-[38px] rounded-lg bg-white/5 hover:bg-white/10 text-[#98A2B3] hover:text-white flex items-center justify-center shrink-0"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
            <MaxAvatar size="sm" speaking={playback.playing} />
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white truncate">
                {getDisplayConversationTitle(activeConversation, roleplay?.title)}
              </p>
              <p className="text-[11px] text-[#98A2B3] truncate">
                {roleplay ? `Roleplay · Max as ${roleplay.maxRole}` : `${profile.level} · Voice ${profile.voice.voiceId}`}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <select
              aria-label="Speaking speed"
              value={profile.voice.speakingSpeed}
              onChange={(e) => onUpdateVoiceSettings({ speakingSpeed: Number(e.target.value) })}
              className="hidden sm:block h-9 px-2.5 rounded-lg bg-[#141720] border border-white/10 text-xs text-white focus:outline-none focus:border-[#4F7CFF]"
            >
              <option value={0.8}>0.8x</option>
              <option value={0.9}>0.9x</option>
              <option value={1}>1.0x</option>
              <option value={1.1}>1.1x</option>
              <option value={1.2}>1.2x</option>
            </select>

            <button
              type="button"
              onClick={() => {
                if (profile.voice.autoSpeak) maxVoiceEngine.stop();
                onUpdateVoiceSettings({ autoSpeak: !profile.voice.autoSpeak });
              }}
              aria-label={profile.voice.autoSpeak ? 'Mute Max voice replies' : 'Enable Max voice replies'}
              className={`min-h-[38px] px-3 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors ${
                profile.voice.autoSpeak
                  ? 'border-[#4F7CFF]/50 bg-[#4F7CFF]/15 text-white'
                  : 'border-white/10 bg-[#141720] text-[#98A2B3]'
              }`}
            >
              {profile.voice.autoSpeak ? <Volume2 className="w-3.5 h-3.5 text-[#4F7CFF]" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{profile.voice.autoSpeak ? 'Voice on' : 'Muted'}</span>
            </button>

            {onContinueInCall && (
              <button
                type="button"
                onClick={() => {
                  if (!activeConversation) return;
                  const latestToHandOff =
                    pendingOptimisticConvRef.current &&
                    pendingOptimisticConvRef.current.id === activeConversation.id
                      ? mergeSyncedConversation(activeConversation, pendingOptimisticConvRef.current)
                      : activeConversation;
                  stopActiveInputAndAudio(true);
                  onContinueInCall(latestToHandOff);
                }}
                disabled={!activeConversation}
                aria-label="Continue this conversation in a live voice call"
                className="min-h-[38px] px-3 rounded-lg border border-[#4F7CFF]/35 bg-[#4F7CFF]/15 hover:bg-[#4F7CFF]/25 text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-45 transition-colors whitespace-nowrap"
              >
                <Phone className="w-3.5 h-3.5 text-[#4F7CFF]" />
                <span className="hidden sm:inline">Voice call</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => activeConversation && onAnalyzeConversation(activeConversation)}
              disabled={!activeConversation || userTurnCount === 0 || analyzing}
              className="min-h-[38px] px-3 rounded-lg border border-white/12 bg-[#141720] hover:bg-[#1B1F2B] text-white text-xs font-medium inline-flex items-center gap-1.5 disabled:opacity-45 transition-colors whitespace-nowrap"
            >
              {analyzing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BarChart3 className="w-3.5 h-3.5 text-emerald-400" />}
              <span className="hidden sm:inline">Feedback</span>
            </button>
          </div>
        </div>

        {profile.developerLatencyHud && <LiveLatencyHud />}

        {/* Messages */}
        <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-5 space-y-5">
          {error && (
            <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-2">
              <span>{error}</span>
              <button type="button" onClick={() => setError(null)} aria-label="Dismiss error" className="text-rose-200/80 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {!activeConversation && (
            <div className="h-full flex flex-col items-center justify-center text-center py-12 px-4 space-y-4">
              <MaxAvatar size="lg" />
              <div>
                <h3 className="font-display text-lg font-semibold text-white">No conversation selected</h3>
                <p className="mt-1 text-xs text-[#98A2B3] max-w-sm">
                  Start a fresh chat with Max to practice speaking, receive gentle grammar tips, and save new vocabulary.
                </p>
              </div>
              <button
                type="button"
                onClick={onNewConversation}
                className="min-h-[44px] px-5 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] text-white text-sm font-medium inline-flex items-center gap-2 transition-colors"
              >
                <MessageSquarePlus className="w-4 h-4" />
                Start a new chat with Max
              </button>
            </div>
          )}

          {activeConversation?.messages.map((msg) => {
            const isMax = msg.role === 'max';
            const isPlayingThis = playback.playing && playback.text === msg.text;
            const isLoadingThis = playback.loading && playback.text === msg.text;
            const translationVisible = Boolean(msg.translation && !hiddenTranslationIds.has(msg.id));

            return (
              <div key={msg.id} className={`flex flex-col ${isMax ? 'items-start' : 'items-end'}`}>
                <div className={`max-w-[88%] sm:max-w-[76%] ${isMax ? '' : 'flex flex-col items-end'}`}>
                  <div
                    className={`rounded-2xl px-4 py-3 text-sm leading-relaxed ${
                      isMax
                        ? 'bg-[#141720] border border-white/8 text-[#F5F7FA]'
                        : 'bg-[#4F7CFF] text-white'
                    }`}
                  >
                    <p className="whitespace-pre-wrap">{msg.text}</p>
                    {translationVisible && (
                      <div className="mt-2 pt-2 border-t border-white/10 text-xs text-[#C7CEDB] italic flex flex-wrap items-baseline justify-between gap-2">
                        <span>{profile.translationLanguage}: {msg.translation}</span>
                        <button
                          type="button"
                          onClick={() => void handleTranslate(msg, true)}
                          disabled={translatingId === msg.id}
                          className="not-italic text-[10px] text-[#4F7CFF] hover:text-[#648EFF] disabled:opacity-50"
                        >
                          Re-translate
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Max message actions */}
                  {isMax && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-3 px-1 text-[11px] text-[#98A2B3]">
                      <button
                        type="button"
                        onClick={() => (isPlayingThis ? maxVoiceEngine.stop() : speakMessage(msg.text))}
                        className="inline-flex items-center gap-1 hover:text-white transition-colors"
                      >
                        {isLoadingThis ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : isPlayingThis ? (
                          <Square className="w-3 h-3 fill-current text-[#4F7CFF]" />
                        ) : (
                          <Volume2 className="w-3 h-3" />
                        )}
                        {isPlayingThis ? 'Stop' : 'Replay'}
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleTranslate(msg)}
                        disabled={translatingId === msg.id}
                        className="inline-flex items-center gap-1 hover:text-white transition-colors disabled:opacity-50"
                      >
                        <Languages className="w-3 h-3" />
                        {translatingId === msg.id
                          ? 'Translating...'
                          : msg.translation
                            ? translationVisible
                              ? 'Hide translation'
                              : 'Show translation'
                            : 'Translate'}
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const guess = msg.suggestedWords?.[0]?.word || msg.text.split(/\s+/).find((w) => w.length > 6)?.replace(/[^a-zA-Z]/g, '') || '';
                          setExplainQuery(guess);
                          setShowExplainModal(true);
                          if (guess) void handleExplain(guess, msg.text);
                        }}
                        className="inline-flex items-center gap-1 hover:text-white transition-colors"
                      >
                        <BookOpen className="w-3 h-3" />
                        Explain word
                      </button>
                    </div>
                  )}

                  {/* Gentle grammar correction card */}
                  {isMax && msg.correction && (
                    <div className="mt-2.5 rounded-xl border border-amber-500/20 bg-amber-500/[0.06] p-3.5 text-xs space-y-1.5">
                      <p className="font-medium text-amber-300">Gentle phrasing tip</p>
                      <p className="text-[#C7CEDB]">
                        <span className="line-through text-rose-300/90">{msg.correction.original}</span>
                        <span className="mx-1.5 text-[#667085]" aria-hidden="true">→</span>
                        <span className="text-emerald-300 font-medium">{msg.correction.corrected}</span>
                      </p>
                      <p className="text-[#98A2B3]">{msg.correction.explanation}</p>
                      {msg.correction.naturalAlternative && (
                        <p className="text-[#C7CEDB]">
                          <span className="text-[#98A2B3]">More natural: </span>
                          “{msg.correction.naturalAlternative}”
                        </p>
                      )}
                    </div>
                  )}

                  {/* Suggested vocabulary quick-save */}
                  {isMax && msg.suggestedWords && msg.suggestedWords.length > 0 && (
                    <div className="mt-2 flex flex-wrap gap-2">
                      {msg.suggestedWords.map((sw) => {
                        const saved = savedWordsLower.has(sw.word.toLowerCase());
                        return (
                          <button
                            key={sw.word}
                            type="button"
                            onClick={() => !saved && onSaveVocab(sw, activeConversation?.title || 'Chat with Max')}
                            className={`px-2.5 py-1.5 rounded-lg border text-[11px] inline-flex items-center gap-1.5 transition-colors ${
                              saved
                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                                : 'border-white/10 bg-[#141720] text-[#C7CEDB] hover:border-[#4F7CFF]/50 hover:text-white'
                            }`}
                          >
                            {saved ? <Check className="w-3 h-3" /> : <BookOpen className="w-3 h-3 text-[#4F7CFF]" />}
                            {sw.word} — {saved ? 'Saved' : 'Save word'}
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {/* Live Roleplay Branching Options */}
                  {isMax && activeConversation?.mode === 'roleplay' && msg.id === activeConversation.messages[activeConversation.messages.length - 1]?.id && (
                    <div className="mt-3 space-y-1.5">
                      <p className="text-[10px] font-medium text-[#4F7CFF] uppercase tracking-wider">Live Roleplay Branching Paths</p>
                      <div className="flex flex-wrap gap-2">
                        {[
                          'Accept enthusiastically and elaborate',
                          'Ask a clarifying question or negotiate',
                          'Politely deflect or propose an alternative',
                        ].map((branch) => (
                          <button
                            key={branch}
                            type="button"
                            onClick={() => void handleSend(branch)}
                            className="px-3 py-1.5 rounded-xl border border-[#4F7CFF]/30 bg-[#4F7CFF]/12 hover:bg-[#4F7CFF]/25 text-white text-xs font-medium transition-colors text-left"
                          >
                            ↳ {branch}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {sending && (
            <div className="flex items-center gap-2.5 text-xs text-[#98A2B3]">
              <MaxAvatar size="sm" speaking />
              <span className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#141720] border border-white/8">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#4F7CFF]" />
                Max is thinking...
              </span>
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {/* Input bar */}
        <div className="p-3 sm:p-4 border-t border-white/8 bg-[#0B0D12]">
          {lastFollowUp && !sending && (
            <div className="mb-2 flex items-center justify-between gap-2 text-[11px] text-[#98A2B3] px-1">
              <span>Hint: {lastFollowUp}</span>
              {playback.playing && (
                <button
                  type="button"
                  onClick={() => maxVoiceEngine.stop()}
                  className="text-[#4F7CFF] hover:text-[#648EFF] font-medium whitespace-nowrap"
                >
                  Interrupt Max
                </button>
              )}
            </div>
          )}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleSend();
            }}
            className="flex items-end gap-2"
          >
            <button
              type="button"
              onClick={handleToggleMic}
              disabled={!activeConversation}
              aria-label={recording ? 'Stop voice input' : 'Speak into microphone'}
              className={`min-h-[44px] min-w-[44px] rounded-xl border flex items-center justify-center transition-colors shrink-0 disabled:opacity-45 ${
                recording
                  ? 'border-emerald-400 bg-emerald-500/20 text-emerald-300'
                  : 'border-white/12 bg-[#141720] text-[#C7CEDB] hover:text-white'
              }`}
            >
              {transcribing ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : recording ? (
                <MicOff className="w-4 h-4" />
              ) : (
                <Mic className="w-4 h-4" />
              )}
            </button>

            <label htmlFor="max-chat-input" className="sr-only">
              Message Max
            </label>
            <input
              id="max-chat-input"
              type="text"
              value={input}
              disabled={!activeConversation}
              onChange={(e) => setInput(e.target.value)}
              placeholder={
                !activeConversation
                  ? 'Start a new chat to message Max'
                  : recording
                    ? 'Listening... speak clearly'
                    : 'Type or speak to Max...'
              }
              className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#141720] border border-white/12 text-sm text-white placeholder:text-[#667085] focus:outline-none focus:border-[#4F7CFF] disabled:opacity-50"
            />

            <button
              type="submit"
              disabled={!activeConversation || !input.trim() || sending}
              aria-label="Send message to Max"
              className="min-h-[44px] min-w-[44px] px-4 rounded-xl bg-[#4F7CFF] hover:bg-[#648EFF] disabled:opacity-45 text-white text-sm font-medium inline-flex items-center justify-center gap-1.5 transition-colors shrink-0"
            >
              <Send className="w-4 h-4" />
              <span className="hidden sm:inline">Send</span>
            </button>
          </form>
        </div>
      </div>

      {/* Explain Word Modal */}
      {showExplainModal && (
        <div
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Explain word or phrase"
        >
          <div className="w-full max-w-md rounded-2xl border border-white/12 bg-[#0E1016] p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-white inline-flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#4F7CFF]" />
                Word &amp; Phrase Coach
              </h3>
              <button
                type="button"
                onClick={() => setShowExplainModal(false)}
                aria-label="Close word explanation"
                className="text-[#98A2B3] hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleExplain(explainQuery);
              }}
              className="space-y-2"
            >
              <label htmlFor="explain-term-input" className="block text-xs text-[#98A2B3]">
                Word or phrase to explain
              </label>
              <div className="flex gap-2">
                <input
                  id="explain-term-input"
                  type="text"
                  value={explainQuery}
                  onChange={(e) => setExplainQuery(e.target.value)}
                  placeholder="Enter any English word or idiom"
                  className="flex-1 h-10 px-3 rounded-xl bg-[#141720] border border-white/12 text-sm text-white focus:outline-none focus:border-[#4F7CFF]"
                />
                <button
                  type="submit"
                  disabled={explaining || !explainQuery.trim()}
                  className="h-10 px-4 rounded-xl bg-[#4F7CFF] text-white text-xs font-medium disabled:opacity-50"
                >
                  Explain
                </button>
              </div>
            </form>

            {explaining && (
              <div className="py-6 flex items-center justify-center gap-2 text-xs text-[#98A2B3]">
                <Loader2 className="w-4 h-4 animate-spin text-[#4F7CFF]" />
                Asking Max...
              </div>
            )}

            {explanation && !explaining && (
              <div className="space-y-3 text-sm">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <span className="font-display text-lg font-semibold text-white">{explanation.term}</span>
                    <span className="ml-2 text-xs text-[#98A2B3]">{explanation.partOfSpeech}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => speakMessage(explanation.term)}
                    aria-label={`Pronounce ${explanation.term}`}
                    className="min-h-[34px] min-w-[34px] rounded-lg bg-white/8 hover:bg-white/15 flex items-center justify-center text-[#4F7CFF]"
                  >
                    <Volume2 className="w-4 h-4" />
                  </button>
                </div>
                <p className="text-xs font-mono text-[#98A2B3]">{explanation.pronunciationHint}</p>
                <p className="text-xs text-[#F5F7FA] leading-relaxed">{explanation.meaning}</p>
                <p className="text-xs text-[#98A2B3] leading-relaxed">{explanation.simpleExplanation}</p>
                {explanation.examples.length > 0 && (
                  <div className="rounded-xl bg-[#141720] p-3 text-xs text-[#C7CEDB] space-y-1">
                    {explanation.examples.map((ex, i) => (
                      <p key={i}>“{ex}”</p>
                    ))}
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => {
                    onSaveVocab(
                      {
                        word: explanation.term,
                        meaning: explanation.meaning,
                        example: explanation.examples[0] || '',
                        synonyms: explanation.synonyms,
                        difficulty: explanation.difficulty,
                      },
                      'Word Coach'
                    );
                    setShowExplainModal(false);
                  }}
                  className="w-full min-h-[40px] rounded-xl bg-white/10 hover:bg-white/15 text-white text-xs font-medium transition-colors"
                >
                  Save to Vocabulary Notebook
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
