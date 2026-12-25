// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { audit, CMD1_ANCHORS, modelQueuedControlClear, modelReadCachedStatus } from '../stm32_cmd1_audit.mjs';

test('CMD1 reviewed range table stays bounded and unknown image fails closed', () => {
  assert.equal(new Set(CMD1_ANCHORS.map(row => row[0])).size, CMD1_ANCHORS.length);
  for (const [,start,end,hash] of CMD1_ANCHORS) {
    assert.ok(start >= 0 && end <= 18592 && end > start);
    assert.match(hash, /^[a-f0-9]{64}$/);
  }
  assert.throws(() => audit(Buffer.alloc(18592)), /Unexpected STM32 image/);
  assert.throws(() => audit(Buffer.alloc(5)), /Unexpected STM32 image/);
});

test('repeated cached reads do not clear event flags or modify the input cache', () => {
  const cache = Buffer.from([0x04,0,1,0,0,0xfa]);
  const a = modelReadCachedStatus(cache);
  const b = modelReadCachedStatus(cache);
  assert.deepEqual(a,b);
  a[0] = 0;
  assert.equal(cache[0],4);
  assert.deepEqual(modelReadCachedStatus(cache),b);
  assert.throws(() => modelReadCachedStatus(Buffer.alloc(5)), /six-byte/);
});

test('conditional clear retains bit0 and unrelated state, clears reason and bit1, sets dirty bit', () => {
  const before = { flags: 0xff, reasons: 0x80, dirty: 0x8002, measurement: 321, status1: 4 };
  const after = modelQueuedControlClear(before,0x87);
  assert.deepEqual(after, {flags:1,reasons:0,dirty:0x8006,measurement:321,status1:4,control:0x85,clearApplied:true});
  assert.equal(before.flags,0xff);
  // A queued mutation is not a cache publication.
  const stale = Buffer.from([0xff,4,0x80,0x01,0x41,0xc4]);
  assert.equal(modelReadCachedStatus(stale)[0],0xff);
});

test('reason alone triggers clear; no event/reason keeps control bit1 and dirty unchanged', () => {
  assert.equal(modelQueuedControlClear({flags:1,reasons:0x20,dirty:0},2).clearApplied,true);
  assert.deepEqual(modelQueuedControlClear({flags:1,reasons:0,dirty:0},2),
    {flags:1,reasons:0,dirty:0,control:2,clearApplied:false});
  assert.deepEqual(modelQueuedControlClear({flags:0x84,reasons:1,dirty:4},4),
    {flags:0x84,reasons:1,dirty:4,control:4,clearApplied:false});
  assert.throws(() => modelQueuedControlClear({flags:256,reasons:0,dirty:0},2), /Expected modeled/);
});
