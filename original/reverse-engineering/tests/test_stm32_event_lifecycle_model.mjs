// SPDX-License-Identifier: MIT
// Synthetic input only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { audit, LIFECYCLE_ANCHORS, createState, readCmd1, receiveCmd2, loopPass, teardown,
  beginStart, finishStart, start, receiveCmd8, sleepEntry } from '../stm32_event_lifecycle_model.mjs';
import { selectStockEvent } from '../esp_event_consumer_audit.mjs';

const CLEAR = {modes: [0,0,0], control: 2};
const checksumOk = c => c.reduce((x, b) => x ^ b, 0) === 0xff;
const code = s => selectStockEvent(readCmd1(s)[0])?.apiCode ?? null;
const started = () => start(createState(), 0x20);
// Pass 1 generates, pass 2 publishes.
const published = (events) => loopPass(loopPass(started(), {events}), {});
const send = (s, request = CLEAR) => receiveCmd2(s, request).state;
const rearm = s => receiveCmd8(s).state;

test('range table is bounded and unknown images fail closed', () => {
  assert.equal(new Set(LIFECYCLE_ANCHORS.map(r => r[0])).size, LIFECYCLE_ANCHORS.length);
  for (const [,from,to,hash] of LIFECYCLE_ANCHORS) {
    assert.ok(from >= 0 && to > from && to <= 18592);
    assert.match(hash, /^[a-f0-9]{64}$/);
  }
  assert.throws(() => audit(Buffer.alloc(18592)), /Unexpected STM32 image/);
});

test('repeated reads return copies and change nothing', () => {
  const s = published(0x04);
  const a = readCmd1(s);
  assert.ok(checksumOk(a));
  a[0] = 0;
  assert.equal(readCmd1(s)[0], 0x04);
  assert.deepEqual(readCmd1(s), readCmd1(s));
});

test('events become visible only after a later pass', () => {
  const s = loopPass(started(), {events: 0x04, value: 0x1234});
  assert.equal(code(s), null);
  assert.deepEqual([...readCmd1(loopPass(s))].slice(0, 5), [0x04,0,0x20,0x12,0x34]);
});

test('duplicate is readable between CMD2 ACK and the rebuild', () => {
  const s = published(0x04);
  const {state, ack} = receiveCmd2(s, CLEAR);
  assert.equal(ack, true);
  assert.deepEqual([code(s), code(state)], ['S','S']);
  assert.equal(code(loopPass(state)), null);
});

test('event generated while CMD2 is queued is erased unpublished', () => {
  const s = loopPass(rearm(send(published(0x04))), {events: 0x02});
  assert.equal(s.status0, 0x02); // drain preceded sampling
  const erased = loopPass(send(loopPass(started(), {events: 0x04})));
  assert.equal(erased.status0, 0);
  assert.equal(code(erased), null);
});

test('second CMD2 before drain overwrites the first', () => {
  const s = loopPass(send(send(published(0x04)), {modes: [1,1,1], control: 0}));
  assert.equal(code(s), 'S');
});

test('out-of-range mode is rejected and nothing is queued', () => {
  const s = send(published(0x04), {modes: [6,0,0], control: 0});
  for (let i = 0; i < 3; i++) {
    const modes = [0,0,0];
    modes[i] = 7;
    const {state, ack} = receiveCmd2(s, {modes, control: 2});
    assert.equal(ack, false);
    assert.deepEqual(state.mailbox, s.mailbox);
  }
});

test('control bit1 without events is inert for later events', () => {
  let s = loopPass(send(createState({active: true})));
  assert.equal(s.control, 2);
  s = loopPass(loopPass(s, {events: 0x08}));
  assert.equal(code(loopPass(s)), 'SS');
});

test('different flags accumulate, L wins; same type merges', () => {
  const both = loopPass(loopPass(rearm(published(0x04)), {events: 0x02}));
  assert.equal(both.status0, 0x06);
  assert.equal(code(both), 'L');
  const twice = loopPass(loopPass(rearm(published(0x04)), {events: 0x04}));
  assert.deepEqual(readCmd1(twice), readCmd1(published(0x04)));
});

test('status0 and control survive teardown and start; reasons do not', () => {
  const s = teardown(send(published(0x04), {modes: [0,0,0], control: 4}));
  assert.equal(s.reasons, 0);
  assert.equal(s.active, false);
  assert.equal(s.status0, 0x04);
  assert.throws(() => loopPass(s), /active/);
  const again = start(s, 0x01);
  assert.equal(again.mailbox, null); // ACKed but undrained CMD2 is lost
  assert.equal(again.control, 0);
  assert.deepEqual([...readCmd1(again)].slice(0, 3), [0x04,0,0x01]);
  const kept = teardown(loopPass(send(started(), {modes: [0,0,0], control: 4})));
  assert.equal(start(kept, 0x01).control, 4);
});

test('pass that stops the link still samples; bit0 holds it awake', () => {
  const s = loopPass(started(), {keepAwakeExpired: true, events: 0x04});
  assert.deepEqual([s.active, s.status0, s.reasons], [false, 0x04, 0]);
  assert.equal(loopPass(started(), {level: true, keepAwakeExpired: true}).active, true);
});

test('start window exposes an invalid all-zero reply', () => {
  const window = beginStart(teardown(published(0x04)), 0x01);
  assert.deepEqual(readCmd1(window), Buffer.alloc(6));
  assert.equal(checksumOk(readCmd1(window)), false);
  assert.ok(checksumOk(readCmd1(finishStart(window))));
  const active = start(started(), 0x40);
  assert.equal(active.reasons, 0x60);
  assert.equal(readCmd1(active)[2], 0x20); // no rebuild while already active
});

test('bits outside the stock press mask select no event', () => {
  for (const flags of [0x01,0x20,0x40,0x80,0xe1]) assert.equal(selectStockEvent(flags), null);
  assert.equal(code(published(0xe0)), null);
});

test('a finalized PC15 event disarms; CMD2 clear, teardown and start do not re-arm', () => {
  const event = published(0x04);
  assert.equal(event.armed, false);
  const cleared = loopPass(send(event));
  for (const s of [cleared, start(teardown(cleared), 0x01)])
    assert.equal(loopPass(s, {events: 0x08}).status0, 0);
  const slept = start(sleepEntry(cleared), 0x01);
  assert.equal(slept.armed, true);
  assert.equal(loopPass(slept, {events: 0x08}).status0, 0x08);
  assert.throws(() => loopPass(started(), {events: 0x0c}), /one PC15/);
});

test('PB3 bits are neither gated nor disarming', () => {
  assert.equal(loopPass(published(0x04), {events: 0x20}).status0, 0x24);
  assert.equal(published(0xe0).armed, true);
});

test('CMD8 only re-arms, after CMD2 at the same drain, and a fresh start drops it', () => {
  const event = published(0x04);
  const queued = rearm(rearm(event)); // coalesces
  assert.equal(queued.armed, false); // applied at the drain only
  assert.deepEqual(loopPass(queued), {...event, armed: true});
  const both = loopPass(send(rearm(event)), {events: 0x02}); // queue order is irrelevant
  assert.deepEqual([both.status0, both.armed], [0x02, false]);
  assert.equal(loopPass(start(teardown(rearm(event)), 0x01)).armed, false);
});
