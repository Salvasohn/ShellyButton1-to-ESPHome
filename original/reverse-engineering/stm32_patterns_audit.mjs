// SPDX-License-Identifier: MIT
// Offline comparison only; never opens a device or constructs/transmits requests.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const sha = b => createHash('sha256').update(b).digest('hex');
const STM_SHA = '54442844ae74a51dc9d4371a3c2b40d1cbb8e32ff57e3e22a211a9743835c7a6';
const ESP_SHA = 'dead9a7fa0fe647818f786f828060130f87fd2d5c527a32eb8823859cda0cfc2';
const IROM = 0x40208000;
// Half-open exact-image range fingerprints; not a general disassembler.
const STM = [
  [0x234,0x344,'0b206d8a6324680e7efd3d8c16c781014d5b2ba5c1f1933c037587be81257d93'],
  [0x484,0x57c,'b43de05cbd677feb7aada9e3825d35c833c9820a1c06ca5ca95dc280527551d0'],
  [0x69a,0x6a2,'934779a1cc6c7702e821a84c8ff859ffd592ed4aee395ce862f1b6ac23c44dff'],
  [0x6e2,0x736,'bdd46eb176f1136cf64bdb94b9b18cf13f902ec7b4a1cb83fd7c2b1bf462f23a'],
  [0x86c,0x8b4,'0cecbc6819e356dd78e1021d487d53a83450f36f8708558aa506062416a41f7f'],
  [0xb78,0xbce,'6fbd0ed60a2e1ed6360df8d4de89c4e38e9dd79f7e56ba7d3b7b9ed4175c7eff'],
  [0x10e4,0x11a4,'43444a8ad59bdc9f63c0a8ff28afc480436ded7d3b9172d5fcce744f6edf95ec'],
  [0x11a4,0x11d4,'f6a632a6f6ea0f832709d041574d7270a667495c9e97f293ae45ac7b45aed79a'],
  [0x12c8,0x1324,'f9c55492da264796d26fe2ee390bf0ab8aa1fca4c27fe3beb45af8d5328f58ff'],
  [0x2260,0x226c,'b2b0664fb9d89c5ebcaa98cd590a168accbfad69d71d6abb029b1e1e68963e1f'],
  [0x46d4,0x46f0,'13b055221cf0ea5833441edc108d87d5aa3bb2742fe9f48830d4acd65a71643b']
];
const ESP = [
  [0x4024fde8,0x4024fdef,'571f54bdf0c30c8f4fe9bbf2b217da765ac806ceecfe7cd3cfac9bf4fd76b2d1'],
  [0x4024fe58,0x4024fe5f,'6f4efef00a0872d873e04897905622fa09f7620ee0b6a65b4e1be4c9d06dbcbb'],
  [0x402575c7,0x402575dd,'9dd033faeed1f0a2d2065fb6ab6a17a45d8c9adb5956a6d331a910e62f87fe49'],
  [0x4027eec4,0x4027eeff,'1df48672c2d4b79726ad169e3820d1613619479a34bb1c4196d8c4824f762bfe'],
  [0x4027ee20,0x4027ee77,'ce15d82023df5535a22bf26666fca8b8854fae8035059b7bc64b7f7a820154bf'],
  [0x40286484,0x402864b9,'e35c24db0a87b2f0e94b4ba7fcc5ca1a240090d96db1aa72de6238731c8e198f'],
  [0x402864bc,0x40286550,'1d07ef3a87bb8e781bbb849b283ea518eeccb6ef10cd847d0c99b4456139936a']
];
const DIVISORS = Object.freeze({3:450,4:200,5:50,6:1000});
function checkedUint(n,max,label) {
  if (!Number.isInteger(n) || n < 0 || n > max) throw new RangeError(label);
  return n;
}
// Arithmetic as shown at STM 0x250–0x27a; unsigned 32-bit multiplication wraps.
export function nominalTime(deltaTicks) {
  checkedUint(deltaTicks,0xffffffff,'deltaTicks');
  return Math.floor((Math.imul(deltaTicks,1000) >>> 0) / 289);
}
export function patternTarget(mode,deltaTicks) {
  checkedUint(mode,6,'mode');
  checkedUint(deltaTicks,0xffffffff,'deltaTicks');
  if (mode === 0) return null;
  if (mode === 1) return 'high';
  if (mode === 2) return 'low';
  return Math.floor(nominalTime(deltaTicks) / DIVISORS[mode]) % 2 === 0 ? 'high' : 'low';
}
export function periodicThresholdTicks(minutes) {
  return checkedUint(minutes,0xffff,'minutes') * 17340;
}
function verifyRanges(b,ranges,base=0) {
  for (const [s,e,digest] of ranges) {
    if (s < base || e <= s || e-base > b.length || sha(b.subarray(s-base,e-base)) !== digest)
      throw new Error('Exact reviewed range mismatch at '+s.toString(16));
  }
}
function schema(esp,at,name,member) {
  const p = esp.readUInt32LE(at) - IROM;
  if (p < 0 || p >= esp.length || esp.readUInt32LE(at+4) !== member ||
      esp.indexOf(0,p) !== p+name.length || esp.toString('ascii',p,p+name.length) !== name)
    throw new Error('schema mismatch');
}
export function audit(stm,esp) {
  if (!Buffer.isBuffer(stm) || stm.length!==18592 || sha(stm)!==STM_SHA ||
      !Buffer.isBuffer(esp) || esp.length!==571408 || sha(esp)!==ESP_SHA)
    throw new Error('Exact stock image SHA256 mismatch');
  verifyRanges(stm,STM);
  verifyRanges(esp,ESP,IROM);
  schema(esp,0x7d38,'longpush_duration_ms',0x10414);
  schema(esp,0x7d44,'max',0x414);
  schema(esp,0x7d50,'multipush_time_between_pushes_ms',0x10418);
  schema(esp,0x7d5c,'max',0x418);
  const targets = [0x2fa,0x2ce,0x2e0,0x306,0x2fc,0x2f2,0x312];
  for(let i=0;i<targets.length;i++) if(stm.readUInt32LE(0x46d4+i*4)!==0x08000000+targets[i]) throw new Error('Mode dispatch table mismatch');
  const log = esp.readUInt32LE(0x402864bc-IROM)-IROM;
  if(log<0 || esp.toString('ascii',log,log+9)!=='period %u' || esp[log+9]!==0) throw new Error('period log mismatch');
  return {
    verifiedRanges: STM.length+ESP.length, deviceAccessed:false,
    pattern: { descriptorPins:['PA8','PA9','PA10'], modes:{0:'no operation',1:'target high',2:'target low',...DIVISORS}, timedOutput:'even quotient high; odd quotient low; write gate at 0x234 must allow it', elapsedModel:'floor(uint32(deltaTicks*1000)/289)', actualClockMeasured:false, physicalColorKnown:false },
    cmd2Control: { conditionalClearBit:1, periodicGateBit:2, unknownBits:'Do not infer remaining bits or persistence' },
    cmd3: { wireOrder:['period minutes','multi-press window milliseconds','long press duration milliseconds'], periodTicksPerMinute:17340, measuredTimingVerified:false },
    caveat:'Reviewed static semantics, not a measured LED waveform or runtime request/response capture.'
  };
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if(process.argv.length!==4) throw new Error('Usage: node stm32_patterns_audit.mjs local-stm.bin local-esp.bin');
    console.log(JSON.stringify(audit(readFileSync(process.argv[2]),readFileSync(process.argv[3])),null,2));
  } catch(e) { console.error('STOP:',e.message); process.exitCode=2; }
}
