// SPDX-License-Identifier: MIT
// Offline evidence checks for SHBTN-2 RC command 4 and command 6.
// No GPIO, device, network, transmission or firmware-writing operations.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

const sha = data => createHash('sha256').update(data).digest('hex');
export const STM_SHA = '54442844ae74a51dc9d4371a3c2b40d1cbb8e32ff57e3e22a211a9743835c7a6';
export const ESP_SHA = 'dead9a7fa0fe647818f786f828060130f87fd2d5c527a32eb8823859cda0cfc2';
const STM_RANGES = [
  ['command dispatcher argument setup',0x12a4,0x12ba,'b399e7772b1a4f7ec10e02b4757c88cf5ee5372f203ce3d7916268c12227df6c'],
  ['CMD4 handler',0x1324,0x134e,'411c21bff4f0c520487e3dd5f4e4d8b6fdf32b80c89be01e7217b1fb4ed7f3cf'],
  ['CMD6 handler',0x1368,0x1376,'35a62a926e3959d0f3a5d223b4c371e60c815f8600b9043848281aeda6f25846'],
  ['mailbox pointer',0x1420,0x1424,'535521b9cecf5b75f09ce3fed24517a8f1f3cc9923a17bc190768c082736ef0f'],
  ['byte copy',0x3650,0x3662,'05508cada1cce08a14d3a0b7aac6c14bab56f11f7da13eea7f4956a51fd0cfdf'],
  ['XOR response checksum',0x126c,0x1296,'7e76284593a7831fb89de4bf975bfafc2719e3075de77d00e8832d0a1dbfeb30'],
  ['mailbox copy and clear',0x1764,0x17bc,'bf3012114e0298dbe69e4577da182fdee1999d25a1918770b50bbb528cf9741c'],
  ['mailbox consumer',0x484,0x578,'7c1c3137ca48ed5dd68583653892167666895f87cd77be57ec78bbf317173145'],
  ['deadline setter',0x468,0x484,'a51c7470dc58d04fed215b32c31c97775054212d44a52700376fcd09daa5257a'],
  ['initial start',0x57c,0x614,'c93dadb087628d65d241114f8a74121762e60e7816ffebe61c9e31145232d837'],
  ['active timeout and consumer caller',0xafe,0xb78,'62094208b2f857181eb2f2258d2f8e3dfc8fbea0536e84a0ad3ee9d01af68422'],
  ['teardown',0x86c,0x8b4,'0cecbc6819e356dd78e1021d487d53a83450f36f8708558aa506062416a41f7f'],
  ['time-base read',0x11a4,0x11d4,'f6a632a6f6ea0f832709d041574d7270a667495c9e97f293ae45ac7b45aed79a'],
  ['timer counter read',0x2260,0x2266,'b5c0a31eb04ee112d8527fdc6156b4a663d79676a4e8f4c86235c268a34170a9'],
];
const ESP_RANGES = [
  ['CMD4 wrapper',0x40286110,0x402861a9,'323d788b03cdaa2cdd838a4ae4a2c75c5491c4a57718b9bad853a13fb6166a38'],
  ['success log pointer',0x4028610c,0x40286110,'160a4fb60f0e059ed0fff7ecf60156252d67e2901b068ab1f48cba1d4f87dc22'],
  ['success log',0x4021348b,0x402134a5,'b55b97771e76d831f76d8c833c84a7e528142fc32c72c0300ce484614a01cf79'],
  ['360 seconds caller 1',0x4025779e,0x402577ad,'a0d2e87c9883a788aa7338a6505ed80c85e72e41710324ee4186ca9ad16039bd'],
  ['360 seconds caller 2',0x40257812,0x40257821,'4710b7aecf406614a4a780800810b5ff671c237e923a8ad16d55080ac46c94bd'],
  ['zero caller',0x4025b47f,0x4025b485,'24d72ee1474bc5e6bb0066848be606ac784dba33107157fdce16935618e19cfa'],
  ['second zero caller',0x402567b0,0x402567e1,'51d205e686c6225e4fc20730da83e4b5a1bf7a3332c449ab70d1e28645d1fe29'],
  ['CMD6 caller',0x40286071,0x40286081,'b0540569a7fe7f110bf48fa5f5c5a766a778cc340f8b6e8c52fcf94b47176b1c'],
];

// Pure arithmetic models only. They are intentionally not command serializers
// or a model of physical sleep, awake state, battery current or clock frequency.
function uint(n,max){return Number.isInteger(n) && n>=0 && n<=max;}
export function nominalDeadlineTicks(requestValue) {
  if (!uint(requestValue,0xffff)) throw Error('expected uint16 request value');
  return requestValue * 272;
}
export function timeoutEligible({requestValue,startTick,nowTick,statusByte}) {
  const threshold=nominalDeadlineTicks(requestValue);
  if (!uint(startTick,0xffffffff)||!uint(nowTick,0xffffffff)||!uint(statusByte,255)) throw Error('expected uint32 ticks and status byte');
  return (statusByte & 1)===0 && ((nowTick-startTick)>>>0)>=threshold;
}
export function echoMatches(requestValue,response) {
  if (!uint(requestValue,0xffff)||!Buffer.isBuffer(response)||response.length!==3) return false;
  return response.readUInt16BE(0)===requestValue && response[2]===(0xff^response[0]^response[1]);
}

function checkRanges(b,ranges,base){
  for(const [label,start,end,digest] of ranges){
    if(start<base || end<=start || end-base>b.length || sha(b.subarray(start-base,end-base))!==digest) throw Error(`code-range mismatch: ${label}`);
  }
  return ranges.length;
}
export function audit(stm,esp){
  if(!Buffer.isBuffer(stm)||stm.length!==18592||sha(stm)!==STM_SHA) throw Error('exact STM RC image required');
  if(!Buffer.isBuffer(esp)||esp.length!==571408||sha(esp)!==ESP_SHA) throw Error('exact ESP RC image required');
  const stmRanges=checkRanges(stm,STM_RANGES,0),espRanges=checkRanges(esp,ESP_RANGES,0x40208000);
  return {
    verifiedRanges:{stm:stmRanges,esp:espRanges},
    cmd4:{request:'uint16 big-endian',response:'request echo + XOR, not timer readback',
      mailboxFlag:0x20,nominalUnit:'seconds (ESP success log)',ticksPerUnit:272,
      lifecycleDefaultValue:180,stockCallerValues:[0,360],
      actualTickFrequencyVerified:false,actualSleepVerified:false},
    cmd6:{mailboxFlag:0x40,reply:'ACK with no payload',stockCaller:'after successful CMD1 parsing',
      explicitConsumerActionEstablished:false},
    limitations:['asynchronous mailbox copy/clear; ACK/echo not completion proof',
      'deadline tested only in active loop with status bit 0 clear; other gates possible',
      'no evidence of physical shutdown or wake, current draw, timer frequency or device access'],
  };
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    if(process.argv.length!==4)throw Error('Usage: node stm32_power_cmd_audit.mjs PRIVATE_LOCAL_SENSOR_BTN_BIN PRIVATE_LOCAL_ESP_BIN');
    console.log(JSON.stringify(audit(readFileSync(process.argv[2]),readFileSync(process.argv[3])),null,2));
  }catch(e){console.error('STOP:',e.message);process.exitCode=2;}
}
