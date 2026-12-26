import type { AppState, Conversation } from '../types';
import { recordActivity } from './analytics';
import {
  applyConversationMutation,
  resolveNextActiveConversationId,
  upsertConversation,
} from './conversationSync';

export interface ConversationMutationOptions {
  setActive?: boolean;
}

export interface SyncedCallProgressOptions {
  markSessionCompleted?: boolean;
  setActive?: boolean;
  levelMinutesDelta?: number;
}

export function mutateConversationState(
  state: AppState,
  convId: string,
  updater: (existing: Conversation) => Conversation,
  wordDelta: number,
  secondsDelta: number,
  options?: ConversationMutationOptions
): AppState {
  const { conversations, updated } = applyConversationMutation(state.conversations, convId, updater);
  if (!updated) return state;

  const dailyActivity =
    wordDelta > 0 || secondsDelta > 0
      ? recordActivity(state.dailyActivity, {
          minutes: secondsDelta / 60,
          wordsSpoken: wordDelta,
          sessions: 0,
        })
      : state.dailyActivity;

  return {
    ...state,
    conversations,
    activeConversationId: resolveNextActiveConversationId({
      currentActiveId: state.activeConversationId,
      updatedId: updated.id,
      setActive: options?.setActive,
      conversations,
    }),
    dailyActivity,
  };
}

export function applySyncedCallProgressState(
  state: AppState,
  conv: Conversation,
  wordsDelta: number,
  secondsDelta: number,
  options?: SyncedCallProgressOptions
): AppState {
  const conversations = upsertConversation(state.conversations, conv);
  const dailyActivity =
    wordsDelta > 0 || secondsDelta > 0 || options?.markSessionCompleted
      ? recordActivity(state.dailyActivity, {
          minutes: secondsDelta / 60,
          wordsSpoken: wordsDelta,
          sessions: options?.markSessionCompleted ? 1 : 0,
        })
      : state.dailyActivity;

  const level = state.profile.level;
  const currentLevelProgress = state.levelProgress[level];
  const minutesDelta =
    options?.levelMinutesDelta !== undefined
      ? Math.max(0, options.levelMinutesDelta)
      : secondsDelta > 0
        ? Math.max(0, Math.round(secondsDelta / 60))
        : 0;
  const levelProgress =
    options?.markSessionCompleted || minutesDelta > 0
      ? {
          ...state.levelProgress,
          [level]: {
            ...currentLevelProgress,
            sessionsCompleted: currentLevelProgress.sessionsCompleted + (options?.markSessionCompleted ? 1 : 0),
            minutesPracticed:
              currentLevelProgress.minutesPracticed +
              (options?.levelMinutesDelta !== undefined
                ? minutesDelta
                : options?.markSessionCompleted
                  ? Math.max(1, minutesDelta)
                  : minutesDelta),
          },
        }
      : state.levelProgress;

  return {
    ...state,
    conversations,
    activeConversationId: resolveNextActiveConversationId({
      currentActiveId: state.activeConversationId,
      updatedId: conv.id,
      setActive: options?.setActive,
      conversations,
    }),
    dailyActivity,
    levelProgress,
  };
}

export function deleteConversationFromState(state: AppState, id: string): AppState {
  const conversations = state.conversations.filter((conversation) => conversation.id !== id);
  return {
    ...state,
    conversations,
    activeConversationId:
      state.activeConversationId === id ? conversations[0]?.id ?? null : state.activeConversationId,
  };
}
