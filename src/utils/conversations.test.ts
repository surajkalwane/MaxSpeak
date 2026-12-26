import assert from 'node:assert/strict';
import test from 'node:test';
import { createConversation } from './conversations';

test('createConversation creates a new conversation with its starter message', () => {
  const conversation = createConversation({
    title: 'Travel practice',
    mode: 'practice',
    topic: 'Travel',
    starterText: 'Tell me about your next trip.',
  });

  assert.match(conversation.id, /^conv-\d+-[a-z0-9]{1,4}$/);
  assert.equal(conversation.title, 'Travel practice');
  assert.equal(conversation.mode, 'practice');
  assert.equal(conversation.topic, 'Travel');
  assert.equal(conversation.roleplayId, undefined);
  assert.equal(conversation.durationSeconds, 0);
  assert.equal(conversation.messages.length, 1);
  assert.equal(conversation.messages[0].role, 'max');
  assert.equal(conversation.messages[0].text, 'Tell me about your next trip.');
  assert.equal(conversation.messages[0].timestamp, conversation.createdAt);
  assert.equal(conversation.updatedAt, conversation.createdAt);
  assert.ok(Number.isFinite(Date.parse(conversation.createdAt)));
});

test('createConversation preserves roleplay metadata', () => {
  const conversation = createConversation({
    title: 'At a restaurant',
    mode: 'roleplay',
    topic: 'Ordering food',
    roleplayId: 'restaurant',
    starterText: 'Welcome! What would you like?',
  });

  assert.equal(conversation.mode, 'roleplay');
  assert.equal(conversation.topic, 'Ordering food');
  assert.equal(conversation.roleplayId, 'restaurant');
});
