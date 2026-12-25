// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { audit, alignedWords, applyGate, bootGate, directCallers, pollGate,
  ESP_CALLERS, ESP_REARM_ANCHORS, STM_REARM_ANCHORS } from '../stm32_rearm_audit.mjs';

const configured = () => applyGate(bootGate(), 'cmd3', {windowMs: 500, longMs: 800});
const run = (state, samples) => samples.reduce((s, [low, tick]) => pollGate(s, {low, tick}), state);
// Ticks: 100 is nominally 346 ms, 300 is 1038 ms.
const shortPress = at => [[true, at], [false, at + 100], [false, at + 400]];

test('anchor tables are bounded and unique', () => {
  for (const [table, low, high] of [[STM_REARM_ANCHORS, 0, 18592], [ESP_REARM_ANCHORS, 0x40208000, 0x4028c020]]) {
    assert.equal(new Set(table.map(row => row[0])).size, table.length);
    for (const [, start, end, digest] of table) {
      assert.ok(start >= low && end <= high && end > start);
      assert.match(digest, /^[a-f0-9]{64}$/);
    }
  }
  assert.equal(new Set(ESP_CALLERS.map(row => row[1])).size, ESP_CALLERS.length);
});

test('unknown, short and non-Buffer images fail closed', () => {
  assert.throws(() => audit(Buffer.alloc(18592), Buffer.alloc(571408)), /Unexpected STM32 image/);
  assert.throws(() => audit(Buffer.alloc(1), Buffer.alloc(571408)), /Unexpected STM32 image/);
  assert.throws(() => audit(new Uint8Array(18592), Buffer.alloc(571408)), /Unexpected STM32 image/);
  assert.throws(() => audit(undefined, undefined), /Unexpected STM32 image/);
});

test('synthetic caller and literal scans find unaligned calls and only aligned words', () => {
  const image = Buffer.alloc(32);
  image.writeUIntLE((2 << 6) | 5, 5, 3); // at 0x1005: ((0x1009) & ~3) + 8
  assert.deepEqual(directCallers(image, 0x1010, [[0, 32, 0x1000]]), [0x1005]);
  assert.deepEqual(directCallers(image, 0x1014, [[0, 32, 0x1000]]), []);
  image.writeUInt32LE(0x20000094, 16);
  image.writeUInt32LE(0x20000094, 21);
  assert.deepEqual(alignedWords(image, 0x20000094), [16]);
});

test('one event disarms; CMD2 clear does not re-arm, CMD8 and sleep do', () => {
  const event = run(configured(), shortPress(1000));
  assert.deepEqual([event.status, event.armed], [4, false]);
  const cleared = applyGate(event, 'cmd2-clear');
  assert.equal(run(cleared, shortPress(5000)).status, 0);
  assert.equal(run(applyGate(cleared, 'teardown'), shortPress(5000)).status, 0);
  for (const op of ['cmd8', 'sleep']) assert.equal(run(applyGate(cleared, op), shortPress(5000)).status, 4);
});

test('CMD9 blocks until teardown and CMD8 does not undo it', () => {
  const blocked = applyGate(applyGate(configured(), 'cmd9'), 'cmd8');
  assert.equal(run(blocked, shortPress(1000)).status, 0);
  assert.equal(run(applyGate(blocked, 'teardown'), shortPress(1000)).status, 4);
});

test('thresholds survive sleep but not boot; zero thresholds report short presses as long', () => {
  const slept = applyGate(configured(), 'sleep');
  assert.deepEqual([slept.windowMs, slept.longMs], [500, 800]);
  assert.equal(run(applyGate(slept, 'boot'), [[true, 1000], [false, 1001]]).status, 2);
});

test('a press held across finalization can yield a stale long event after CMD8', () => {
  const held = run(configured(), [[true, 1000], [false, 1100], [true, 1200], [true, 1400]]);
  assert.deepEqual([held.status, held.armed, held.pressStart], [4, false, 1200]);
  const ignored = pollGate(applyGate(held, 'cmd2-clear'), {low: false, tick: 1450});
  assert.equal(pollGate(applyGate(ignored, 'cmd8'), {low: false, tick: 3000}).status, 2);
});

test('double and longer sequences, and invalid model inputs', () => {
  const clicks = n => Array.from({length: n}, (_, i) => [[true, 1000 + 60 * i], [false, 1030 + 60 * i]]).flat();
  assert.equal(run(configured(), [...clicks(2), [false, 2000]]).status, 8);
  assert.equal(run(configured(), [...clicks(3), [false, 2000]]).status, 16);
  assert.throws(() => pollGate(bootGate(), {low: 0, tick: 1}), /boolean/);
  assert.throws(() => pollGate(bootGate(), {low: true, tick: 0}), /nonzero/);
  assert.throws(() => applyGate(bootGate(), 'cmd3', {windowMs: 65536, longMs: 1}), /uint16/);
  assert.throws(() => applyGate(bootGate(), 'unknown'), /Unknown/);
});
