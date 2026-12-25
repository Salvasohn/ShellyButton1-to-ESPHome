#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Offline comparison and evidence-only selector. No event emission or SPI access.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { call0Target } from './esp_stm_transport_audit.mjs';
const BASE=0x40208000;
const IMAGE_SHA='dead9a7fa0fe647818f786f828060130f87fd2d5c527a32eb8823859cda0cfc2';
const hash=b=>createHash('sha256').update(b).digest('hex');
export const ANCHORS=[
  ['status-wrapper',0x40285f5c,0x40286090,'0145c6bcc87b0f5b37f6d4d63d6c18099edbdb0a8bd3cce7455a6a1f752b098d'],
  ['poll-before-ack',0x402868f9,0x40286939,'067c4c35c53b74b341f167fc58c30f475730545750882a22756a37fac7eafcda'],
  ['mode-gate',0x40286aa5,0x40286ac5,'56b6278c3399affd9e5b390a6b037f6f400d2a60e26fe0753cde5c5ec1848eed'],
  ['ack-wrapper',0x4027ee20,0x4027ee77,'ce15d82023df5535a22bf26666fca8b8854fae8035059b7bc64b7f7a820154bf'],
  ['cmd2-frame',0x40286484,0x402864b9,'e35c24db0a87b2f0e94b4ba7fcc5ca1a240090d96db1aa72de6238731c8e198f'],
  ['event-selector',0x4027d694,0x4027d7c9,'dc93809a11e53ebfc3fa222a956133599a1e5838162c9f7e4539f17111bb7f72'],
  ['event-string-selector',0x40260b58,0x40260b6c,'bdb9b4c308685c9475d936d92d124cf54cf41b0108aa208bf846e1ac24e49c69'],
  ['status-serializer',0x40256edf,0x40256f04,'103f86d0c18bd8f268f8ba2010501c6b275229155ff85d778ed2be0b10cafa20'],
  ['status-serializer-alt',0x40259bb5,0x40259bdb,'d71727659e32db1d7fe596b744726f65aed40b3479cdf37df802373e870a8e49'],
];
const PRIORITY=Object.freeze([
  Object.freeze({mask:0x02,eventId:4,apiCode:'L'}),
  Object.freeze({mask:0x08,eventId:2,apiCode:'SS'}),
  Object.freeze({mask:0x10,eventId:3,apiCode:'SSS'}),
  Object.freeze({mask:0x04,eventId:1,apiCode:'S'}),
]);
// Models only the selection inside the stock routine once reached, not when
// it runs, how it acknowledges, other flags' effects, or event uniqueness.
export function selectStockEvent(flags) {
  if(!Number.isInteger(flags)||flags<0||flags>255)throw new TypeError('expected one raw status byte');
  const selected=PRIORITY.find(p=>(flags&p.mask)!==0);
  return selected?{...selected}:null;
}
export function audit(image) {
  if(!Buffer.isBuffer(image)||image.length!==571408||hash(image)!==IMAGE_SHA)
    throw new Error('unexpected exact RC ESP image');
  for(const [name,start,end,digest] of ANCHORS){
    if(hash(image.subarray(start-BASE,end-BASE))!==digest)throw new Error('reviewed range mismatch: '+name);
  }
  const word=addr=>image.readUInt32LE(addr-BASE);
  const check=(condition,label)=>{if(!condition)throw new Error('anchor mismatch: '+label)};
  const string=addr=>{
    const o=addr-BASE, end=image.indexOf(0,o);
    if(o<0||end<o||end-o>100)throw new Error('invalid string anchor');
    return image.toString('ascii',o,end);
  };
  for(const [site,target] of [[0x40285f92,0x402862b4],[0x4028607e,0x402862b4],
    [0x40286902,0x40285f5c],[0x40286936,0x4027ee20],[0x40286abf,0x4027d694],
    [0x4027ee5c,0x40286484],[0x402864af,0x402862b4],[0x4027d784,0x4027ee20],
    [0x40256ee7,0x40260b58],[0x40259bb8,0x40260b58]])
    check(call0Target(image.subarray(site-BASE,site-BASE+3),site)===target,'call edge');
  check(word(0x402566fc)===0x3ffee018&&word(0x40286880)===word(0x402566fc)+52,'status buffer');
  check(word(0x40260b54)===0x40208024,'event string table');
  const codes=Array.from({length:4},(_,i)=>string(word(0x40208024+4*i)));
  check(codes.join(',')==='S,SS,SSS,L','event strings');
  check(string(word(0x40256ecc)).includes('event:%Q,event_cnt:%d'),'input serializer');
  return {imageSha256:IMAGE_SHA,reviewedRanges:ANCHORS.length,
    statusStruct:{byte0Offset:52,eventIdOffset:88,eventCounterOffset:92},
    eventSelector:PRIORITY.map(p=>({...p})), eventCodes:codes,
    evidence:{
      successfulStockStatusWrapperAlsoCallsCmd6:true,
      pollSavesPreviousValidBeforeNewStatusRead:true,
      cmd2ControlAckBitSetFromNonzeroArgument:true,
      eventSelectorRequestsCmd2AckBeforeCounterIncrement:true,
      eventSelectorDoesNotCheckAckReturnAtThatSite:true,
      mode2BranchBypassesEventSelector:true,
    },
    caveat:'Stock selection only; no live event uniqueness, acknowledgement completion or physical input verification.',
    deviceAccessed:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length!==3)throw new Error('Usage: node esp_event_consumer_audit.mjs PRIVATE_LOCAL_ESP_BIN');
    console.log(JSON.stringify(audit(readFileSync(process.argv[2])),null,2));
  }catch(error){console.error('STOP:',error.message);process.exitCode=2;}
}
