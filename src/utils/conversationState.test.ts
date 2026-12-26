import assert from 'node:assert/strict';
import test from 'node:test';
import { createConversation } from './conversations';
import { createEmptyState } from './storage';
import {
  applySyncedCallProgressState,
  deleteConversationFromState,
  mutateConversationState,
} from './conversationState';

test('mutateConversationState updates an existing conversation and activity totals', () => {
  const state = createEmptyState();
  const conversation = createConversation({ title: 'Chat', mode: 'chat', starterText: 'Hello' });
  state.conversations = [conversation];
  state.activeConversationId = conversation.id;

  const next = mutateConversationState(
    state,
    conversation.id,
    (current) => ({ ...current, title: 'Updated chat' }),
    5,
    90
  );

  assert.equal(next.conversations[0].title, 'Updated chat');
  assert.equal(next.activeConversationId, conversation.id);
  assert.equal(next.dailyActivity[0].wordsSpoken, 5);
  assert.equal(next.dailyActivity[0].minutes, 1.5);
  assert.equal(state.conversations[0].title, 'Chat');
});

test('mutateConversationState returns the same state when the conversation is missing', () => {
  const state = createEmptyState();
  const next = mutateConversationState(state, 'missing', (current) => current, 10, 60);
  assert.equal(next, state);
});

test('applySyncedCallProgressState syncs conversation and completed session progress', () => {
  const state = createEmptyState();
  const conversation = createConversation({ title: 'Voice call', mode: 'call', starterText: 'Hi' });
  const level = state.profile.level;
  const next = applySyncedCallProgressState(state, conversation, 12, 120, {
    markSessionCompleted: true,
    setActive: true,
    levelMinutesDelta: 2,
  });

  assert.equal(next.conversations[0].id, conversation.id);
  assert.equal(next.activeConversationId, conversation.id);
  assert.equal(next.dailyActivity[0].wordsSpoken, 12);
  assert.equal(next.dailyActivity[0].minutes, 2);
  assert.equal(next.dailyActivity[0].sessions, 1);
  assert.equal(next.levelProgress[level].sessionsCompleted, state.levelProgress[level].sessionsCompleted + 1);
  assert.equal(next.levelProgress[level].minutesPracticed, state.levelProgress[level].minutesPracticed + 2);
});

test('deleteConversationFromState selects the next conversation only when deleting the active one', () => {
  const state = createEmptyState();
  const first = createConversation({ title: 'First', mode: 'chat', starterText: 'One' });
  const second = createConversation({ title: 'Second', mode: 'chat', starterText: 'Two' });
  state.conversations = [first, second];
  state.activeConversationId = first.id;

  const next = deleteConversationFromState(state, first.id);
  assert.deepEqual(next.conversations.map((item) => item.id), [second.id]);
  assert.equal(next.activeConversationId, second.id);

  const unchangedActive = deleteConversationFromState(next, 'missing');
  assert.equal(unchangedActive.activeConversationId, second.id);
});
