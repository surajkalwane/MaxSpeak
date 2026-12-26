import assert from 'node:assert/strict';
import test from 'node:test';
import { extractSafeJson, formatApiError } from './apiResponses.js';

test('formatApiError maps rejected API credentials to 403', () => {
  assert.equal(formatApiError(new Error('API_KEY_INVALID')).status, 403);
});

test('formatApiError maps quota errors to 429', () => {
  assert.equal(formatApiError(new Error('RESOURCE_EXHAUSTED')).status, 429);
});

test('formatApiError limits unexpected error messages', () => {
  const result = formatApiError(new Error('x'.repeat(300)));
  assert.equal(result.status, 500);
  assert.equal(result.message.length, 263);
});

test('extractSafeJson parses ordinary JSON', () => {
  assert.deepEqual(extractSafeJson('{"ok":true}', { ok: false }), { ok: true });
});

test('extractSafeJson recovers JSON wrapped in surrounding text', () => {
  assert.deepEqual(extractSafeJson('Result: {"count":2} done', { count: 0 }), { count: 2 });
});

test('extractSafeJson returns the fallback for invalid input', () => {
  const fallback = { safe: true };
  assert.equal(extractSafeJson('not json', fallback), fallback);
});
