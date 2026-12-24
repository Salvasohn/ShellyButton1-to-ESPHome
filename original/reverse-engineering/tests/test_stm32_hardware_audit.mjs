// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { audit, verifyRanges, ANCHORS } from '../stm32_hardware_audit.mjs';
test('all reviewed ranges are valid in size, with unique labels and digests', () => {
  assert.equal(new Set(ANCHORS.map(a => a[0])).size, ANCHORS.length);
  for (const [,start,end,digest] of ANCHORS) {
    assert.ok(start >= 0 && end <= 18592 && end > start);
    assert.match(digest, /^[a-f0-9]{64}$/);
  }
});
test('synthetic range verifier validates bytes and fails on mismatch or range overflow', () => {
  const b = Buffer.from([1,2,3,4]);
  const digest = createHash('sha256').update(b.subarray(1,3)).digest('hex');
  assert.equal(verifyRanges(b,[['synthetic',1,3,digest]]),1);
  assert.throws(() => verifyRanges(Buffer.from([1,9,3,4]),[['synthetic',1,3,digest]]),/mismatch/);
  assert.throws(() => verifyRanges(b,[['synthetic',1,5,digest]]),/Invalid range/);
  assert.throws(() => verifyRanges(b,[['synthetic',3,2,digest]]),/Invalid range/);
});
test('synthetic and short images fail closed; no inferred pinout', () => {
  assert.throws(() => audit(Buffer.alloc(18592)),/Unexpected STM32 image/);
  assert.throws(() => audit(Buffer.alloc(10)),/Unexpected STM32 image/);
});
