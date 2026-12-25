// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { audit,nominalDeadlineTicks,timeoutEligible,echoMatches } from '../stm32_power_cmd_audit.mjs';

test('nominal 272x deadline arithmetic uses unsigned uint16 values',()=>{
  assert.equal(nominalDeadlineTicks(0),0);
  assert.equal(nominalDeadlineTicks(180),48960);
  assert.equal(nominalDeadlineTicks(360),97920);
  assert.equal(nominalDeadlineTicks(65535),17825520);
  for(const n of [-1,65536,1.1,NaN])assert.throws(()=>nominalDeadlineTicks(n),/uint16/);
});
test('timeout eligibility is gated by raw status bit0 and unsigned elapsed ticks',()=>{
  const base={requestValue:1,startTick:0xffffff00,statusByte:0};
  assert.equal(timeoutEligible({...base,nowTick:15}),false);
  assert.equal(timeoutEligible({...base,nowTick:16}),true);
  assert.equal(timeoutEligible({...base,nowTick:16,statusByte:1}),false);
  assert.equal(timeoutEligible({...base,requestValue:0,nowTick:base.startTick}),true);
  assert.throws(()=>timeoutEligible({...base,nowTick:-1}),/uint32/);
});
test('echo validation checks both bytes and XOR, not timer activation',()=>{
  assert.equal(echoMatches(360,Buffer.from([1,0x68,0x96])),true);
  assert.equal(echoMatches(360,Buffer.from([1,0x68,0])),false);
  assert.equal(echoMatches(360,Buffer.from([1,0x69,0x97])),false);
  assert.equal(echoMatches(360,Buffer.from([1,0x68])),false);
});
test('same-length synthetic images do not satisfy exact-image gate',()=>{
  assert.throws(()=>audit(Buffer.alloc(18592),Buffer.alloc(571408)),/exact STM/);
  assert.throws(()=>audit(Buffer.alloc(1),Buffer.alloc(571408)),/exact STM/);
});
