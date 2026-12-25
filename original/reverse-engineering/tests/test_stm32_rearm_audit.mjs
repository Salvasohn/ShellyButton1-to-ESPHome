// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { actReasons, audit, alignedWords, bootReason, applyGate, bootGate, directCallers, feedParser, nominalStopAfterUnplug, pollGate, thumbCallers, xorChecksum,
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

const frame = (cmd, payload, length = payload.length) => {
  const body = [cmd, length, ...payload];
  return [0xaa, 0x99, ...body, xorChecksum(body)];
};
const last = bytes => feedParser(bytes).replies.at(-1);

test('valid write frames are acknowledged; only CMD4 has a response', () => {
  for (const bytes of [frame(2, [0, 6, 2, 2]), frame(3, [0, 0, 1, 244, 3, 32]), frame(8, [])]) {
    const result = feedParser(bytes);
    assert.deepEqual([result.replies.at(-1), result.state, result.requests.length], [0x79, 'idle', 1]);
  }
  const echo = feedParser([...frame(4, [1, 0x68]), 0xaa, 0xaa, 0xaa]);
  assert.deepEqual([echo.replies.slice(-4), echo.state], [[0x79, 1, 0x68, 0x96], 'idle']);
});

test('bad checksum, mode, command and oversized length are rejected', () => {
  const bad = frame(8, []);
  bad[bad.length - 1] ^= 1;
  assert.equal(last(bad), 0x1f);
  assert.equal(last(frame(2, [0, 7, 0, 0])), 0x1f);
  assert.equal(last(frame(0, [])), 0x1f);
  assert.equal(last(frame(10, [])), 0x1f);
  assert.equal(last([0x99, 8, 22]), 0x1f);
  assert.throws(() => feedParser([0x99, 8, 0xfe]), /overrun/);
  assert.throws(() => feedParser(frame(1, [])), /not modelled/);
  assert.throws(() => feedParser([256]), /bytes/);
});

test('a wrong length with a matching checksum is accepted with wrong contents', () => {
  assert.deepEqual(feedParser(frame(4, [])).requests, [{cmd: 4, value: xorChecksum([4, 0]) << 8}]);
  const short = feedParser(frame(2, [0, 0, 0]));
  assert.equal(short.requests[0].control, xorChecksum([2, 3, 0, 0, 0]));
  assert.equal(last(frame(8, [1, 2, 3])), 0x79);
});

test('a partial frame waits without a timeout and recovers within 24 filler bytes', () => {
  const full = frame(3, [0, 0, 1, 244, 3, 32]);
  for (let cut = 2; cut < full.length; cut++) {
    assert.equal(feedParser(full.slice(0, cut)).state, 'receive');
    const recovered = feedParser([...full.slice(0, cut), ...Array(24).fill(0xaa), ...frame(8, [])]);
    assert.deepEqual([recovered.state, recovered.requests.at(-1)], ['idle', {cmd: 8}]);
  }
  assert.equal(feedParser([0x99, 3, 21, ...Array(21).fill(0xaa)]).state, 'receive');
});

test('reason bits map to stock names; the PB3 bit has none', () => {
  assert.deepEqual(actReasons(0x01), ['button']);
  assert.deepEqual(actReasons(0x40), ['ext_power']);
  assert.deepEqual(actReasons(0x7d), ['battery', 'button', 'periodic', 'poweron', 'sensor', 'ext_power']);
  assert.deepEqual(actReasons(0x82), []);
  assert.throws(() => actReasons(256), /reason byte/);
});

test('an MCU reset with a valid saved reason does not report power-on', () => {
  assert.equal(bootReason(0xa5a5a501), 0x01);
  assert.equal(bootReason(0xa5a5a540), 0x40);
  for (const invalid of [0, 0x01, 0xa5a5a401, 0xffffffff]) assert.equal(bootReason(invalid), 0x20);
  assert.throws(() => bootReason(-1), /uint32/);
});

test('Thumb caller scan decodes forward and backward BL', () => {
  const image = Buffer.alloc(32);
  image.writeUInt16LE(0xf000, 4); image.writeUInt16LE(0xf804, 6); // 4 -> 0x10
  image.writeUInt16LE(0xf7ff, 24); image.writeUInt16LE(0xfff8, 26); // 24 -> 12
  assert.deepEqual(thumbCallers(image, 0x10), [4]);
  assert.deepEqual(thumbCallers(image, 12), [24]);
  assert.deepEqual(thumbCallers(image, 0), []);
});

test('modelled stop after external power removal depends on uptime and boot reason', () => {
  assert.equal(nominalStopAfterUnplug({unplugUptime: 223, reasons: 0x40}), 0);
  assert.equal(nominalStopAfterUnplug({unplugUptime: 11, reasons: 0x40}), 40);
  assert.equal(nominalStopAfterUnplug({unplugUptime: 0, reasons: 0x40}), 51); // below the observed 63 s
  assert.equal(nominalStopAfterUnplug({unplugUptime: 102, reasons: 0x20}), 63);
  assert.throws(() => nominalStopAfterUnplug({unplugUptime: -1, reasons: 0}), /uptime/);
});
