import type { ChatMessage, Conversation, PracticeTopic, RoleplayScenario, UserProfile } from '../types';

export type CallState = 'idle' | 'connecting' | 'live' | 'fallback' | 'error';
export type TurnState = 'idle' | 'listening' | 'thinking' | 'speaking';

export interface LiveCallViewProps {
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
