import test from 'node:test';
import assert from 'node:assert/strict';
import {parseRbootConfig,reviewSnapshot,modeledCopyDecision,modelFsHandler} from '../stock_fs_recovery_model.mjs';
import {predictNormalBoot} from '../rboot_recovery_audit.mjs';
function fixture(){const b=Buffer.alloc(80);b[0]=0xe1;b[1]=1;b[3]=1;b[5]=2;b[7]=1;b[9]=1;
  for(const [o,n] of [[12,0x8000],[16,0x108000],[28,0xb2ff0],[32,571408],[44,0xbb000],[48,0x1bb000],[60,0x40000],[64,0x40000],[76,1]])b.writeUInt32LE(n,o);
  return b;}
test('exact 80-byte layout; app size distinct from capacity',()=>{const s=parseRbootConfig(fixture());assert.deepEqual(s.appSize,[0xb2ff0,571408]);assert.equal(s.userFlags,1);});
test('reject invalid lengths and layout',()=>{assert.throws(()=>parseRbootConfig(Buffer.alloc(4096)),/80/);
  for(const alter of [b=>b[2]=2,b=>b[5]=3,b=>b[6]=2,b=>b.writeUInt32LE(0xb3000,28),b=>b.writeUInt32LE(0,32),b=>b.writeUInt32LE(0x1ba000,48)]){
    const b=fixture();alter(b);assert.throws(()=>parseRbootConfig(b),/unsupported/);}});
test('normal fallback retains migration request; same config slot',()=>{const f=predictNormalBoot(parseRbootConfig(fixture())),r=predictNormalBoot(f.next);
  assert.equal(r.next.current,r.next.previous);assert.equal(r.next.updateFlag,0);assert.equal(r.next.userFlags,1);
  assert.equal(modelFsHandler(r.next,{previousMountOk:false}).sameConfigSlot,true);});
test('zero flags skip; unknown flags block normal model',()=>{assert.equal(modelFsHandler({current:1,previous:0,userFlags:0}).branch,'no-fs-request');
  const b=fixture();b[7]=2;b.writeUInt32LE(2,76);const r=reviewSnapshot(b);assert.equal(r.modelNextNormalBoot,null);assert.equal(r.fsBit0,false);assert.equal(r.otherUserFlags,2);});
test('name filter and destination stat decisions',()=>{for(const n of ['schema.json.old','index.html.gz','asset.png','vendor.js.class','app.js.js','index.css','x-ca.pem','chfw.json','log_x'])
    assert.equal(modeledCopyDecision(n,'error'),'skip-filtered');
  assert.equal(modeledCopyDecision('conf9.json','ok'),'skip-destination-present');assert.equal(modeledCopyDecision('conf9.json','error'),'attempt-copy');
  assert.equal(modeledCopyDecision('my_log_x','error'),'attempt-copy');assert.throws(()=>modeledCopyDecision('secret','unknown'));});
test('mount/copy failure does not reach config writer',()=>{const s={current:0,previous:1,userFlags:3};
  let r=modelFsHandler(s,{previousMountOk:false});assert.equal(r.result,-1);assert.equal(r.configWriteAttempted,false);
  r=modelFsHandler(s,{previousMountOk:true,mergeOk:false});assert.equal(r.result,-2);assert.equal(r.configWriteAttempted,false);assert.equal(r.persistentFlags,null);});
test('success clears bit0 only and ignores writer result',()=>{for(const writer of ['ok','failed','unknown']){
  const r=modelFsHandler({current:1,previous:0,userFlags:0x80000003},{previousMountOk:true,mergeOk:true,configWrite:writer});
  assert.equal(r.result,0);assert.equal(r.configWriteAttempted,true);assert.equal(r.requestedFlags,0x80000002);assert.equal(r.persistentFlags,null);assert.equal(r.writerOutcome,writer);}});
