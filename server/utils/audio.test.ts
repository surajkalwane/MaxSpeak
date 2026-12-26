import assert from 'node:assert/strict';
import test from 'node:test';
import { encodePcmChunksToWavBase64 } from './audio.js';

function decodeWav(encoded: string): Buffer {
  return Buffer.from(encoded, 'base64');
}

test('encodes PCM chunks with a valid mono 16-bit WAV header', () => {
  const pcm = Buffer.from([0, 1, 2, 3, 4, 5]);
  const wav = decodeWav(encodePcmChunksToWavBase64([pcm.toString('base64')]));
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE');
  assert.equal(wav.toString('ascii', 12, 16), 'fmt ');
  assert.equal(wav.readUInt16LE(20), 1);
  assert.equal(wav.readUInt16LE(22), 1);
  assert.equal(wav.readUInt32LE(24), 24000);
  assert.equal(wav.readUInt32LE(28), 48000);
  assert.equal(wav.readUInt16LE(32), 2);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.toString('ascii', 36, 40), 'data');
  assert.equal(wav.readUInt32LE(40), pcm.length);
  assert.deepEqual(wav.subarray(44), pcm);
  assert.equal(wav.readUInt32LE(4), 36 + pcm.length);
});

test('concatenates multiple PCM chunks in their original order', () => {
  const first = Buffer.from([1, 2]);
  const second = Buffer.from([3, 4]);
  const wav = decodeWav(encodePcmChunksToWavBase64([
    first.toString('base64'),
    second.toString('base64'),
  ]));
  assert.deepEqual(wav.subarray(44), Buffer.from([1, 2, 3, 4]));
});

test('supports an explicit sample rate and empty input', () => {
  const emptyWav = decodeWav(encodePcmChunksToWavBase64([], 16000));
  assert.equal(emptyWav.readUInt32LE(24), 16000);
  assert.equal(emptyWav.readUInt32LE(28), 32000);
  assert.equal(emptyWav.readUInt32LE(40), 0);
  assert.equal(emptyWav.length, 44);
});
