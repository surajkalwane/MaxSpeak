import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMaxSystemInstruction,
  buildNaturalVoiceStyle,
  getSafeLanguageCode,
  getSafeVoice,
  sanitizeString,
} from './maxPrompt.js';

test('sanitizeString trims and limits strings', () => {
  assert.equal(sanitizeString('  hello world  ', 5), 'hello');
  assert.equal(sanitizeString(42, 10), '');
});

test('getSafeVoice permits known voices and falls back safely', () => {
  assert.equal(getSafeVoice(' Puck '), 'Puck');
  assert.equal(getSafeVoice('unknown'), 'Charon');
  assert.equal(getSafeVoice(null), 'Charon');
});

test('getSafeLanguageCode resolves supported aliases and defaults unknown values', () => {
  assert.equal(getSafeLanguageCode('british'), 'en-GB');
  assert.equal(getSafeLanguageCode('en-IN'), 'en-IN');
  assert.equal(getSafeLanguageCode('unknown'), 'en-US');
});

test('buildNaturalVoiceStyle applies pace guidance and custom style', () => {
  assert.match(buildNaturalVoiceStyle(0.8), /slightly slower/);
  assert.match(buildNaturalVoiceStyle(1.2, 'Clear and energetic'), /^Clear and energetic, natural brisk/);
  assert.match(buildNaturalVoiceStyle(1), /relaxed, natural conversational pace/);
});

test('buildMaxSystemInstruction uses the requested proficiency and accent', () => {
  const beginner = buildMaxSystemInstruction({ level: 'beginner', accent: 'british' });
  assert.match(beginner, /CEFR A1–A2/);
  assert.match(beginner, /British-leaning/);
  const advanced = buildMaxSystemInstruction({ level: 'advanced', accent: 'indian' });
  assert.match(advanced, /CEFR C1–C2/);
  assert.match(advanced, /Indian-neutral/);
});

test('buildMaxSystemInstruction adds roleplay and prioritizes it over a topic', () => {
  const prompt = buildMaxSystemInstruction({
    topic: 'travel',
    roleplay: { title: 'At a cafe', maxRole: 'barista', scenario: 'Take an order' },
  });
  assert.match(prompt, /ACTIVE ROLEPLAY: "At a cafe"/);
  assert.doesNotMatch(prompt, /CURRENT PRACTICE TOPIC: travel/);
});

test('buildMaxSystemInstruction limits memory notes and includes live-call context', () => {
  const prompt = buildMaxSystemInstruction({
    learnerName: 'Learner',
    memoryNotes: ['one', 'two', 'three', 'four', 'five', 'six', 'seven'],
    recentContext: 'We discussed books.',
    voiceCallMode: true,
  });
  assert.match(prompt, /The learner's name is Learner/);
  assert.match(prompt, /one; two; three; four; five; six/);
  assert.doesNotMatch(prompt, /seven/);
  assert.match(prompt, /We discussed books/);
  assert.match(prompt, /REAL-TIME VOICE CALL/);
});
