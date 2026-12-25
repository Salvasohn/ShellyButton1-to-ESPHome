// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { audit, nominalTime, patternTarget, periodicThresholdTicks } from '../stm32_patterns_audit.mjs';
test('nominal time arithmetic preserves integer truncation and 32-bit wrapping', () => {
  assert.equal(nominalTime(0),0);
  assert.equal(nominalTime(289),1000);
  assert.equal(nominalTime(1),3);
  assert.equal(nominalTime(4294968),Math.floor(704/289));
  assert.throws(()=>nominalTime(-1));
});
test('target pattern modes: no operation, fixed and alternating nominal phases', () => {
  assert.equal(patternTarget(0,0),null);
  assert.equal(patternTarget(1,289),'high');
  assert.equal(patternTarget(2,289),'low');
  for (const [mode,divisor] of [[3,450],[4,200],[5,50],[6,1000]]) {
    const first = Math.ceil(divisor*289/1000), second=Math.ceil(2*divisor*289/1000);
    assert.equal(patternTarget(mode,first-1),'high');
    assert.equal(patternTarget(mode,first),'low');
    assert.equal(patternTarget(mode,second),'high');
  }
  assert.throws(()=>patternTarget(7,0));
});
test('period threshold in raw timer ticks, fail closed for absent exact source images', () => {
  assert.equal(periodicThresholdTicks(720),12484800);
  assert.equal(periodicThresholdTicks(0),0);
  assert.throws(()=>periodicThresholdTicks(65536));
  assert.throws(()=>audit(Buffer.alloc(18592),Buffer.alloc(571408)),/SHA256/);
});
