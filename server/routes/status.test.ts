import assert from 'node:assert/strict';
import test from 'node:test';

test('route module layout keeps the health endpoints grouped separately', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = await readFile(new URL('./status.ts', import.meta.url), 'utf8');
  assert.match(source, /\/api\/health/);
  assert.match(source, /\/api\/max\/voice-status/);
});
