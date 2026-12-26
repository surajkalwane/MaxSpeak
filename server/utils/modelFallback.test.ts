import assert from 'node:assert/strict';
import test from 'node:test';
import {
  dedupeModels,
  isModelInCooldown,
  isQuotaOrTransientError,
  markModelRateLimited,
  orderCandidatesWithCooldown,
} from './modelFallback.js';

test('dedupeModels removes empty and duplicate candidates while preserving order', () => {
  assert.deepEqual(dedupeModels(['first', '', 'second', 'first', '']), ['first', 'second']);
});

test('rate-limited models receive a temporary cooldown', () => {
  const originalNow = Date.now;
  let now = 1_000_000;
  Date.now = () => now;
  try {
    markModelRateLimited('fallback-default', 'rate limit');
    assert.equal(isModelInCooldown('fallback-default'), true);
    now += 45_001;
    assert.equal(isModelInCooldown('fallback-default'), false);

    markModelRateLimited('fallback-timeout', 'request timed out');
    now += 299_000;
    assert.equal(isModelInCooldown('fallback-timeout'), true);
    now += 2_000;
    assert.equal(isModelInCooldown('fallback-timeout'), false);

    markModelRateLimited('fallback-daily', 'daily quota per day');
    now += 899_000;
    assert.equal(isModelInCooldown('fallback-daily'), true);
    now += 2_000;
    assert.equal(isModelInCooldown('fallback-daily'), false);
  } finally {
    Date.now = originalNow;
  }
});

test('orderCandidatesWithCooldown prioritizes active candidates', () => {
  const originalNow = Date.now;
  Date.now = () => 2_000_000;
  try {
    markModelRateLimited('cooldown-priority-test', 'rate limit');
    assert.deepEqual(
      orderCandidatesWithCooldown(['cooldown-priority-test', 'available-priority-test']),
      ['available-priority-test', 'cooldown-priority-test']
    );
  } finally {
    Date.now = originalNow;
  }
});

test('isQuotaOrTransientError recognizes transient status codes and messages', () => {
  assert.equal(isQuotaOrTransientError(Object.assign(new Error('busy'), { status: 429 })), true);
  assert.equal(isQuotaOrTransientError(Object.assign(new Error('busy'), { status: 503 })), true);
  assert.equal(isQuotaOrTransientError(new Error('RESOURCE_EXHAUSTED')), true);
  assert.equal(isQuotaOrTransientError(new Error('high demand')), true);
  assert.equal(isQuotaOrTransientError(new Error('invalid request')), false);
  assert.equal(isQuotaOrTransientError('timeout'), true);
});
