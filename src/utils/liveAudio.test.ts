import assert from 'node:assert/strict';
import test from 'node:test';
import { decodeBase64PcmToFloat32 } from './liveAudio';

test('decodes little-endian signed 16-bit PCM samples to normalized floats', () => {
  const pcm = Buffer.from([0x00, 0x00, 0xff, 0x7f, 0x00, 0x80]);
  const decoded = decodeBase64PcmToFloat32(pcm.toString('base64'));
  assert.equal(decoded.length, 3);
  assert.equal(decoded[0], 0);
  assert.ok(Math.abs(decoded[1] - (32767 / 32768)) < 0.000001);
  assert.equal(decoded[2], -1);
});

test('ignores an incomplete trailing byte', () => {
  const pcm = Buffer.from([0x00, 0x00, 0xff]);
  const decoded = decodeBase64PcmToFloat32(pcm.toString('base64'));
  assert.equal(decoded.length, 1);
  assert.equal(decoded[0], 0);
});

test('decodes an empty PCM frame', () => {
  assert.equal(decodeBase64PcmToFloat32('').length, 0);
});
