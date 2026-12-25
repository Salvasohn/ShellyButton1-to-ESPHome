// SPDX-License-Identifier: MIT
// Restricted synthetic model; no device access, mount, file copy or write.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { predictNormalBoot } from './rboot_recovery_audit.mjs';
const slot=n=>n===0||n===1;
const uint32=n=>Number.isInteger(n)&&n>=0&&n<=0xffffffff;
export function parseRbootConfig(b) {
  if (!Buffer.isBuffer(b)||b.length!==80) throw Error('expected exactly 80 rBoot config bytes');
  const app=[b.readUInt32LE(12),b.readUInt32LE(16)], appSize=[b.readUInt32LE(28),b.readUInt32LE(32)];
  const fs=[b.readUInt32LE(44),b.readUInt32LE(48)], fsSize=[b.readUInt32LE(60),b.readUInt32LE(64)];
  // Default roms_sizes = 0xb2ff0; an update can replace them. Bound only.
  if(b[0]!==0xe1||b[1]!==1||b[2]!==0||b[5]!==2||!slot(b[3])||!slot(b[6])||
     app[0]!==0x8000||app[1]!==0x108000||appSize.some(n=>!n||n>0xb2ff0)||
     fs[0]!==0xbb000||fs[1]!==0x1bb000||fsSize.some(n=>n!==0x40000))
    throw Error('unsupported SHBTN-2 normal rBoot layout');
  return {current:b[3],previous:b[6],unconfirmed:b[7],attempts:b[8],updateFlag:b[9],
    userFlags:b.readUInt32LE(76),app,appSize,fs,fsSize,canonicalFlags:b[7]<=1&&b[9]<=1};
}
const excluded=['schema.json','index.html','.png','js.class','js.js','index.css','ca.pem','chfw.json'];
export function modeledCopyDecision(name,stat) {
  if(typeof name!=='string'||!name||name.includes('\0')||!['ok','error'].includes(stat))
    throw Error('invalid synthetic copy inputs');
  if(excluded.some(x=>name.includes(x))||name.startsWith('log_')) return 'skip-filtered';
  return stat==='ok'?'skip-destination-present':'attempt-copy';
}
// Only models the already-invoked stock handler, not actual root FS selection,
// driver side effects or persistence. Failed stat is not proof of ENOENT.
export function modelFsHandler(state,outcomes={}) {
  if(!state||!slot(state.current)||!slot(state.previous)||!uint32(state.userFlags))
    throw Error('invalid synthetic FS state');
  const common={sourceSlot:state.previous,sameConfigSlot:state.current===state.previous,persistentFlags:null};
  if(!state.userFlags)return {...common,branch:'no-fs-request',result:0,configWriteAttempted:false,requestedFlags:0};
  if(typeof outcomes.previousMountOk!=='boolean')throw Error('mount outcome required');
  if(!outcomes.previousMountOk)return {...common,branch:'previous-mount-failed',result:-1,configWriteAttempted:false,requestedFlags:state.userFlags};
  if(typeof outcomes.mergeOk!=='boolean')throw Error('copy outcome required');
  if(!outcomes.mergeOk)return {...common,branch:'copy-failed',result:-2,configWriteAttempted:false,requestedFlags:state.userFlags};
  if(!['ok','failed','unknown'].includes(outcomes.configWrite))throw Error('writer outcome required');
  // The actual handler ignores writer return; even success is not a readback.
  return {...common,branch:'copy-reported-success',result:0,configWriteAttempted:true,
    requestedFlags:(state.userFlags&0xfffffffe)>>>0,writerOutcome:outcomes.configWrite};
}
export function reviewSnapshot(b) {
  const s=parseRbootConfig(b);
  return {...s,fsHandlerIfInvoked:s.userFlags?'request-or-unknown-bits':'no-fs-request',
    fsBit0:!!(s.userFlags&1),otherUserFlags:(s.userFlags&0xfffffffe)>>>0,
    modelNextNormalBoot:s.canonicalFlags?predictNormalBoot(s):null,reviewOnly:true,
    caveat:'Configuration fields are not proof of actual executing image, mounted filesystem or successful recovery.'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{if(process.argv.length!==3)throw Error('Usage: node stock_fs_recovery_model.mjs local-config-80-bytes.bin');
    console.log(JSON.stringify(reviewSnapshot(readFileSync(process.argv[2])),null,2));
  }catch(e){console.error(e.message);process.exitCode=2;}
}
