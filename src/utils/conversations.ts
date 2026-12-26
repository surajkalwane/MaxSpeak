import type { Conversation } from '../types';

export interface CreateConversationOptions {
  title: string;
  mode: Conversation['mode'];
  starterText: string;
  topic?: string;
  roleplayId?: string;
}

export function createConversation(opts: CreateConversationOptions): Conversation {
  const now = new Date().toISOString();
  return {
    id: `conv-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: opts.title,
    mode: opts.mode,
    topic: opts.topic,
    roleplayId: opts.roleplayId,
    createdAt: now,
    updatedAt: now,
    durationSeconds: 0,
    messages: [
      {
        id: `m-${Date.now()}-init`,
        role: 'max',
        text: opts.starterText,
        timestamp: now,
      },
    ],
  };
}
