// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import test from 'node:test';
import { selectStockEvent, audit } from '../esp_event_consumer_audit.mjs';
test('stock event priority is exhaustive for one raw status byte',()=>{
  for(let flags=0;flags<=255;flags++){
    const expected=flags&2?'L':flags&8?'SS':flags&16?'SSS':flags&4?'S':null;
    assert.equal(selectStockEvent(flags)?.apiCode??null,expected);
  }
});
test('unknown/non-event bits cannot independently produce a press code',()=>{
  for(const flags of [0,1,0x20,0x40,0x80,0xe1])assert.equal(selectStockEvent(flags),null);
  assert.deepEqual(selectStockEvent(0xff),{mask:2,eventId:4,apiCode:'L'});
});
test('reject invalid inputs; never accept an unknown exact image',()=>{
  for(const value of [-1,256,1.5,null,'4'])assert.throws(()=>selectStockEvent(value),/status byte/);
  assert.throws(()=>audit(Buffer.alloc(571408)),/unexpected exact RC/);
});
