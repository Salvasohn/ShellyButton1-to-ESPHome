import { test } from 'node:test';
import assert from 'node:assert/strict';
import { audit, parseBootImage, predictNormalBoot, requireBytes } from '../rboot_recovery_audit.mjs';

const trial = (current = 1) => ({
  current, previous: 1 - current, unconfirmed: 1, attempts: 0, updateFlag: 1,
});

test('both slot directions: exactly one unconfirmed attempt, next boot selects previous', () => {
  for (const current of [0, 1]) {
    const input = trial(current);
    const first = predictNormalBoot(input);
    assert.equal(first.selectedSlot, current);
    assert.deepEqual(first.next, { ...input, attempts: 1 });
    assert.equal(first.configWrite, true);
    assert.equal(input.attempts, 0);
    const fallback = predictNormalBoot(first.next);
    assert.equal(fallback.selectedSlot, 1 - current);
    assert.equal(fallback.next.unconfirmed, 1);
    assert.equal(fallback.next.attempts, 0);
    assert.equal(fallback.next.updateFlag, 0);
    assert.equal(fallback.configWrite, true);
  }
});

test('confirmed but possibly unreachable app does not fall back', () => {
  const input = { ...trial(), unconfirmed: 0, attempts: 1 };
  const result = predictNormalBoot(input);
  assert.equal(result.branch, 'confirmed');
  assert.equal(result.selectedSlot, input.current);
  assert.equal(result.configWrite, false);
  assert.deepEqual(result.next, input);
});

test('any nonzero attempts enters fallback; same previous slot does not imply recovery', () => {
  const input = { ...trial(), previous: 1, attempts: 255 };
  assert.equal(predictNormalBoot(input).selectedSlot, 1);
  assert.equal(predictNormalBoot(input).next.unconfirmed, 1);
});

test('invalid inputs rejected by restricted model', () => {
  for (const state of [null, {}, {...trial(), current: 2}, {...trial(), previous: 255},
    {...trial(), attempts: -1}, {...trial(), attempts: 1.5}, {...trial(), unconfirmed: 2},
    {...trial(), updateFlag: 255}]) {
    assert.throws(() => predictNormalBoot(state), /invalid synthetic/);
  }
});

test('synthetic boot image parser checks bounds, checksum and segment addresses', () => {
  const b = Buffer.alloc(48);
  b[0] = 0xE9; b[1] = 2;
  b.writeUInt32LE(0x40100000, 8); b.writeUInt32LE(4, 12); b[16] = 1;
  b.writeUInt32LE(0x3FFE8000, 20); b.writeUInt32LE(4, 24); b[28] = 2;
  // 32 payload/header bytes => checksum at offset 47.
  b[47] = 0xEF ^ 1 ^ 2;
  assert.equal(parseBootImage(b).get(0x40100000)[0], 1);
  const damaged = Buffer.from(b); damaged[16] ^= 1;
  assert.throws(() => parseBootImage(damaged), /checksum/);
  const badLength = Buffer.from(b); badLength.writeUInt32LE(1000, 12);
  assert.throws(() => parseBootImage(badLength), /segment/);
  const duplicate = Buffer.from(b); duplicate.writeUInt32LE(0x40100000, 20);
  assert.throws(() => parseBootImage(duplicate), /segment/);
  assert.throws(() => parseBootImage(b.subarray(0, 25)), /segment/);
});

test('instruction anchors fail closed; foreign original image rejected', () => {
  const data = Buffer.from('00aa55ff', 'hex');
  requireBytes(data, 0x1000, 0x1001, 'aa55');
  assert.throws(() => requireBytes(data, 0x1000, 0x1001, 'aaff'), /instruction mismatch/);
  assert.throws(() => audit(Buffer.alloc(2320), Buffer.alloc(571408)), /SHA256 mismatch/);
});
