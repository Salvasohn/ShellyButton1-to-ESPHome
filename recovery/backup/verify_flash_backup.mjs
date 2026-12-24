#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Offline comparison only. Never opens a serial port or writes a file.
import { createHash } from 'node:crypto';
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseRbootConfig } from '../../original/reverse-engineering/stock_fs_recovery_model.mjs';

export const FLASH_SIZE = 0x200000;
// Half-open intervals: no part of the 2 MiB device is excluded.
export const REGIONS = Object.freeze([
  ['boot-sector', 0x000000, 0x001000],
  ['pre-config-gap', 0x001000, 0x007000],
  ['rboot-config-sector', 0x007000, 0x008000],
  ['app0', 0x008000, 0x0bb000],
  ['fs0', 0x0bb000, 0x0fb000],
  ['inter-slot-gap', 0x0fb000, 0x108000],
  ['app1', 0x108000, 0x1bb000],
  ['fs1', 0x1bb000, 0x1fb000],
  ['rf-calibration-reservation', 0x1fb000, 0x1fc000],
  ['rf-init-system-tail', 0x1fc000, FLASH_SIZE],
].map(([name,start,end]) => Object.freeze({name,start,end})));

const FACTORY = Object.freeze({
  boot: { size: 2320, sha256: 'ff89425505fcf82e9ad12096d7747f89a5bff3e8cbe3849a0b963daa9a775c94' },
  app: { size: 571408, sha256: 'dead9a7fa0fe647818f786f828060130f87fd2d5c527a32eb8823859cda0cfc2' },
  fs: { size: 262144, sha256: '34be921572c17ad7a7e0b35d7002cf656583c01c33a6c3e12cbc1d113c99f0e9' },
});
const digest = b => createHash('sha256').update(b).digest('hex');
const uniform = (b,byte) => b.every(x => x === byte);
const regionState = b => uniform(b,0xff) ? 'erased' : uniform(b,0) ? 'zero-filled' : 'unclassified';
function classify(b,reference) {
  const state = regionState(b);
  const factoryExact = b.length >= reference.size && digest(b.subarray(0,reference.size)) === reference.sha256;
  return {state:factoryExact?'factory-exact':state, comparedBytes:reference.size,
    scope: b.length === reference.size ? 'entire-region' : 'prefix-only'};
}
const unresolved = [
  'independence and same-device provenance of both reads',
  'actual executing image before manual download mode',
  'personalized filesystem and alternate application integrity',
  'physical recovery, power and functional validation',
  'explicit owner authorization',
];
function blocked(reason) {
  return {capture:{status:'blocked',reason},layout:{status:'blocked',reason:'capture-not-verified'},
    recoveryReady:false,regions:[],slots:[],unresolved:[...unresolved]};
}

export function verifyFlashBackup(first,second) {
  if (!Buffer.isBuffer(first)||!Buffer.isBuffer(second)||first.length!==FLASH_SIZE||second.length!==FLASH_SIZE)
    return blocked('expected-two-exact-2-mib-buffers');
  if (!first.equals(second)) return blocked('readbacks-differ');
  if (uniform(first,0xff)||uniform(first,0)) return blocked('uniform-invalid-capture');
  const regions=REGIONS.map(r=>{
    const b=first.subarray(r.start,r.end);
    return {...r,state:regionState(b),sha256:digest(b)};
  });
  const slots=[0,1].map(slot=>{
    const app=REGIONS.find(r=>r.name===`app${slot}`);
    const fs=REGIONS.find(r=>r.name===`fs${slot}`);
    return {slot,app:classify(first.subarray(app.start,app.end),FACTORY.app),
      filesystem:classify(first.subarray(fs.start,fs.end),FACTORY.fs)};
  });
  const bootloader=classify(first.subarray(0,0x1000),FACTORY.boot);
  const configSectorTail=regionState(first.subarray(0x7000+80,0x8000));
  let layout;
  try {
    const c=parseRbootConfig(first.subarray(0x7000,0x7000+80));
    const supported=c.canonicalFlags&&c.attempts<=1;
    layout={status:supported?'supported':'blocked',reason:supported?'known-normal-layout':'noncanonical-flags',
      config:{current:c.current,previous:c.previous,unconfirmed:c.unconfirmed,attempts:c.attempts,
        updateFlag:c.updateFlag,userFlags:c.userFlags,appSizes:c.appSize},
      stockMigrationRequest:c.userFlags!==0};
  } catch {
    layout={status:'blocked',reason:'unknown-config-layout'};
  }
  return {capture:{status:'matched',reason:'byte-identical-nonuniform-readbacks',bytes:FLASH_SIZE,sha256:digest(first)},
    layout,bootloader,configSectorTail,regions,slots,recoveryReady:false,unresolved:[...unresolved]};
}

// Default stdout omits device-specific fingerprints and raw content. Even this
// summary is for owner review, not automatic publication.
export function summarizeReport(report) {
  return JSON.parse(JSON.stringify(report,(key,value)=>key==='sha256'?undefined:value));
}

function readPair(a,b) {
  let af,bf;
  try {
    af=openSync(a,'r'); bf=openSync(b,'r');
    const sa=fstatSync(af), sb=fstatSync(bf);
    if (!sa.isFile()||!sb.isFile()||sa.size!==FLASH_SIZE||sb.size!==FLASH_SIZE)
      return blocked('expected-two-exact-2-mib-regular-files');
    if (sa.dev===sb.dev&&sa.ino===sb.ino) return blocked('same-file-not-two-readbacks');
    function read(fd,stat) {
      const buffer=Buffer.alloc(FLASH_SIZE);
      let n=0;
      while(n<buffer.length) {
        const got=readSync(fd,buffer,n,buffer.length-n,n);
        if (!got) throw Error('short-read');
        n+=got;
      }
      const after=fstatSync(fd);
      if (after.size!==stat.size||after.mtimeMs!==stat.mtimeMs||after.ctimeMs!==stat.ctimeMs)
        throw Error('changed-file');
      return buffer;
    }
    return verifyFlashBackup(read(af,sa),read(bf,sb));
  } catch {
    return blocked('input-not-readable-or-changed');
  } finally { if(af!==undefined)closeSync(af); if(bf!==undefined)closeSync(bf); }
}

if (process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href) {
  const args=process.argv.slice(2);
  const privateReport=args[0]==='--private-report';
  if(privateReport)args.shift();
  if(args.length!==2||args.some(a=>a.startsWith('--'))) {
    console.error('Usage: node verify_flash_backup.mjs [--private-report] read-a.bin read-b.bin');
    process.exitCode=2;
  } else {
    const report=readPair(...args);
    console.log(JSON.stringify(privateReport?report:summarizeReport(report),null,2));
    process.exitCode=report.capture.status!=='matched'?2:report.layout.status!=='supported'?3:0;
  }
}
