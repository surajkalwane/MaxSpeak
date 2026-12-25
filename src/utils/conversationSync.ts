import type { ChatMessage, Conversation, ProficiencyLevel } from '../types';
import { countWords } from './analytics';

export function buildLiveContextSummary(
  messages: ChatMessage[],
  maxTurns = 8,
  maxChars = 1100
): string {
  if (!Array.isArray(messages) || messages.length === 0) return '';
  const recent = messages
    .filter((m) => m && typeof m.text === 'string' && m.text.trim().length > 0)
    .slice(-maxTurns)
    .map((m) => `${m.role === 'max' ? 'Max' : 'Learner'}: ${m.text.trim().replace(/\s+/g, ' ')}`);

  if (recent.length === 0) return '';
  const joined = recent.join('\n');
  if (joined.length <= maxChars) return joined;
  return joined.slice(joined.length - maxChars).replace(/^[^\n]*\n?/, '').trim() || joined.slice(-maxChars);
}

export function applyConversationMutation(
  conversations: Conversation[],
  convId: string,
  updater: (existing: Conversation) => Conversation
): { conversations: Conversation[]; updated: Conversation | null } {
  const existing = conversations.find((c) => c.id === convId);
  if (!existing) {
    return { conversations, updated: null };
  }
  const updated = updater(existing);
  const next = conversations
    .map((c) => (c.id === convId ? updated : c))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return { conversations: next, updated };
}

function normalizeCompareText(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function mergeSyncedConversation(
  existing: Conversation | undefined,
  incoming: Conversation
): Conversation {
  if (!existing) return incoming;

  const existingById = new Map(existing.messages.map((m) => [m.id, m]));
  const incomingIds = new Set(incoming.messages.map((m) => m.id));

  const mergedMessages: ChatMessage[] = incoming.messages.map((msg) => {
    const prev = existingById.get(msg.id);
    if (!prev) return msg;
    return {
      ...msg,
      text: msg.text || prev.text,
      translation: msg.translation ?? prev.translation,
      correction: msg.correction ?? prev.correction,
      suggestedWords: msg.suggestedWords ?? prev.suggestedWords,
      followUpHint: msg.followUpHint ?? prev.followUpHint,
      latencyMs: msg.latencyMs ?? prev.latencyMs,
    };
  });

  const missingFromIncoming = existing.messages.filter((m) => !incomingIds.has(m.id));
  const finalMessages =
    missingFromIncoming.length > 0
      ? [...mergedMessages, ...missingFromIncoming].sort((a, b) => a.timestamp.localeCompare(b.timestamp))
      : mergedMessages;

  const resolvedTitle =
    incoming.title && incoming.title !== 'New conversation'
      ? incoming.title
      : existing.title || incoming.title;

  return {
    ...existing,
    ...incoming,
    title: resolvedTitle,
    topic: incoming.topic ?? existing.topic,
    roleplayId: incoming.roleplayId ?? existing.roleplayId,
    createdAt: existing.createdAt || incoming.createdAt,
    updatedAt:
      existing.updatedAt.localeCompare(incoming.updatedAt) > 0
        ? existing.updatedAt
        : incoming.updatedAt,
    durationSeconds: Math.max(existing.durationSeconds || 0, incoming.durationSeconds || 0),
    analysisId: incoming.analysisId ?? existing.analysisId,
    messages: finalMessages,
  };
}

export function upsertConversation(
  conversations: Conversation[],
  incoming: Conversation
): Conversation[] {
  const existing = conversations.find((c) => c.id === incoming.id);
  const merged = mergeSyncedConversation(existing, incoming);
  const next = existing
    ? conversations.map((c) => (c.id === incoming.id ? merged : c))
    : [merged, ...conversations];
  return [...next].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export function flushLiveTranscriptSnapshot(opts: {
  baseConversation?: Conversation | null;
  callId: string;
  messages: ChatMessage[];
  partialUserCaption?: string;
  partialMaxText?: string;
  topicTitle?: string;
  roleplay?: { id: string; title: string } | null;
  elapsedSeconds: number;
  baseDurationSeconds?: number;
  nowIso?: string;
}): {
  conversation: Conversation;
  finalMessages: ChatMessage[];
  flushedPartialIds: string[];
} {
  const nowIso = opts.nowIso || new Date().toISOString();
  const finalMessages = [...opts.messages];
  const flushedPartialIds: string[] = [];

  const cleanUserPartial = (opts.partialUserCaption || '').trim();
  if (cleanUserPartial) {
    const normPartial = normalizeCompareText(cleanUserPartial);
    const lastUserMsg = [...finalMessages].reverse().find((m) => m.role === 'user');
    const lastNorm = lastUserMsg ? normalizeCompareText(lastUserMsg.text) : '';
    const isDuplicateUserPartial =
      Boolean(lastNorm) && (lastNorm === normPartial || lastNorm.endsWith(normPartial));
    if (!isDuplicateUserPartial) {
      const id = `call-partial-u-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      finalMessages.push({
        id,
        role: 'user',
        text: cleanUserPartial,
        timestamp: nowIso,
      });
      flushedPartialIds.push(id);
    }
  }

  const cleanMaxPartial = (opts.partialMaxText || '').trim();
  if (cleanMaxPartial) {
    const normPartial = normalizeCompareText(cleanMaxPartial);
    const lastMaxMsg = [...finalMessages].reverse().find((m) => m.role === 'max');
    const lastNorm = lastMaxMsg ? normalizeCompareText(lastMaxMsg.text) : '';
    const isDuplicateMaxPartial =
      Boolean(lastNorm) && (lastNorm === normPartial || lastNorm.endsWith(normPartial));
    if (!isDuplicateMaxPartial) {
      const id = `call-partial-m-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      finalMessages.push({
        id,
        role: 'max',
        text: cleanMaxPartial,
        timestamp: nowIso,
      });
      flushedPartialIds.push(id);
    }
  }

  const base = opts.baseConversation;
  const defaultTitle = opts.roleplay
    ? `${opts.roleplay.title} (Call)`
    : opts.topicTitle
      ? `${opts.topicTitle} (Call)`
      : 'Live Voice Call with Max';

  const conversation: Conversation = {
    id: base?.id || opts.callId,
    title: base ? base.title : defaultTitle,
    mode: base ? base.mode : opts.roleplay ? 'roleplay' : 'call',
    topic: base?.topic ?? opts.topicTitle,
    roleplayId: base?.roleplayId ?? opts.roleplay?.id,
    createdAt: base?.createdAt || nowIso,
    updatedAt: nowIso,
    durationSeconds: (opts.baseDurationSeconds ?? base?.durationSeconds ?? 0) + Math.max(0, opts.elapsedSeconds),
    messages: finalMessages,
    analysisId: base?.analysisId,
  };

  return { conversation, finalMessages, flushedPartialIds };
}

export function computeUnsyncedUserWords(
  messages: ChatMessage[],
  alreadySynced: Set<string> | Map<string, number>
): {
  wordsDelta: number;
  newlySyncedIds: string[];
  updatedWordCounts: Array<{ id: string; count: number }>;
} {
  let wordsDelta = 0;
  const newlySyncedIds: string[] = [];
  const updatedWordCounts: Array<{ id: string; count: number }> = [];

  for (const m of messages) {
    if (m.role !== 'user') continue;
    const wc = countWords(m.text);
    if (alreadySynced instanceof Map) {
      const prevWc = alreadySynced.get(m.id) ?? 0;
      if (wc > prevWc) {
        wordsDelta += wc - prevWc;
        updatedWordCounts.push({ id: m.id, count: wc });
        if (prevWc === 0) newlySyncedIds.push(m.id);
      }
    } else if (!alreadySynced.has(m.id)) {
      wordsDelta += wc;
      newlySyncedIds.push(m.id);
      updatedWordCounts.push({ id: m.id, count: wc });
    }
  }
  return { wordsDelta, newlySyncedIds, updatedWordCounts };
}

export function resolveNextActiveConversationId(opts: {
  currentActiveId: string | null;
  updatedId: string;
  setActive?: boolean;
  conversations: Conversation[];
}): string | null {
  if (opts.setActive) return opts.updatedId;
  if (opts.currentActiveId && opts.conversations.some((c) => c.id === opts.currentActiveId)) {
    return opts.currentActiveId;
  }
  return opts.conversations[0]?.id ?? opts.updatedId;
}

export function getDisplayConversationTitle(
  conv: Conversation | null | undefined,
  roleplayTitle?: string | null,
  _level?: ProficiencyLevel
): string {
  if (roleplayTitle) return roleplayTitle;
  if (!conv) return 'Talk with Max';
  return conv.topic || conv.title || 'Talk with Max';
}
