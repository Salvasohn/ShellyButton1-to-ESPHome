// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { mkdtempSync, writeFileSync, rmSync, linkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { verifyFlashBackup, summarizeReport, FLASH_SIZE, REGIONS } from '../../../recovery/backup/verify_flash_backup.mjs';

const CONFIG = 0x7000;
const APP = [0x8000, 0x108000];
const FS = [0xBB000, 0x1BB000];

function fixture(current = 0, flags = 0) {
  const image = Buffer.alloc(FLASH_SIZE, 0xff);
  const config = image.subarray(CONFIG, CONFIG + 80);
  config.fill(0);
  config.set([0xe1, 1, 0, current, 0, 2, 1 - current, 0, 0, 0]);
  for (const [offset, value] of [
    [12, APP[0]], [16, APP[1]], [28, 0xB2FF0], [32, 0xB2FF0],
    [44, FS[0]], [48, FS[1]], [60, 0x40000], [64, 0x40000], [76, flags],
  ]) config.writeUInt32LE(value, offset);
  // Deliberately non-factory data; no real firmware or device-derived content.
  image.write('synthetic-app', APP[current]);
  image.write('synthetic-fs', FS[current]);
  image.write('synthetic-gap', 0x2000);
  return image;
}

function verifyPair(image) {
  return verifyFlashBackup(image, Buffer.from(image));
}

test('rejects short, long, mismatching and trivial captures before region inspection', () => {
  const image = fixture();
  const different = Buffer.from(image);
  different[FLASH_SIZE - 1] ^= 1;
  for (const [first, second] of [
    [image.subarray(0, -1), image.subarray(0, -1)],
    [image, image.subarray(0, -1)],
    [Buffer.alloc(FLASH_SIZE + 1), Buffer.alloc(FLASH_SIZE + 1)],
    [image, different],
    [Buffer.alloc(FLASH_SIZE, 0xff), Buffer.alloc(FLASH_SIZE, 0xff)],
    [Buffer.alloc(FLASH_SIZE), Buffer.alloc(FLASH_SIZE)],
  ]) {
    const report = verifyFlashBackup(first, second);
    assert.equal(report.capture.status, 'blocked');
    assert.equal(report.recoveryReady, false);
    assert.ok(!(report.regions ?? []).some(region => region.sha256));
  }
});

test('reports every byte including gaps, whole configuration sector and final sector', () => {
  const image = fixture();
  const report = verifyPair(image);
  assert.equal(FLASH_SIZE, 0x200000);
  assert.equal(report.capture.status, 'matched');
  assert.equal(report.layout.status, 'supported');
  assert.equal(report.recoveryReady, false);
  assert.equal(report.regions.length, REGIONS.length);
  let end = 0;
  for (const region of report.regions) {
    assert.equal(region.start, end);
    assert.ok(region.end > region.start);
    assert.equal(region.sha256, createHash('sha256').update(image.subarray(region.start, region.end)).digest('hex'));
    end = region.end;
  }
  assert.equal(end, FLASH_SIZE);
  assert.ok(report.regions.some(region => region.start === CONFIG && region.end === CONFIG + 0x1000));
  assert.ok(report.regions.some(region => region.end === FLASH_SIZE));
});

test('handles either configured slot without treating unknown contents as valid stock', () => {
  for (const current of [0, 1]) {
    const report = verifyPair(fixture(current));
    assert.equal(report.layout.status, 'supported');
    const populated = report.slots.find(slot => slot.slot === current);
    const erased = report.slots.find(slot => slot.slot === 1 - current);
    assert.equal(populated.app.state, 'unclassified');
    assert.equal(populated.filesystem.state, 'unclassified');
    assert.equal(erased.app.state, 'erased');
    assert.equal(erased.filesystem.state, 'erased');
    assert.equal(report.recoveryReady, false);
  }
});

test('matched bytes are not proof of supported layout: rejects invalid config fields', () => {
  for (const [offset, value, width] of [
    [0, 0, 1], [1, 2, 1], [2, 1, 1], [3, 2, 1], [5, 1, 1], [6, 2, 1],
    [7, 2, 1], [8, 2, 1], [9, 2, 1], [12, 0x9000, 4], [16, 0x109000, 4],
    [28, 0, 4], [32, 0xB3000, 4], [44, 0xBC000, 4], [48, 0x1BC000, 4],
    [60, 0x30000, 4], [64, 0x50000, 4],
  ]) {
    const image = fixture();
    if (width === 1) image[CONFIG + offset] = value;
    else image.writeUInt32LE(value, CONFIG + offset);
    const report = verifyPair(image);
    assert.equal(report.capture.status, 'matched', `offset ${offset}`);
    assert.equal(report.layout.status, 'blocked', `offset ${offset}`);
    assert.equal(report.recoveryReady, false);
  }
});

test('nonzero stock migration flags cannot imply recovery readiness', () => {
  for (const flags of [1, 2, 0x80000000]) {
    const report = verifyPair(fixture(1, flags));
    assert.equal(report.capture.status, 'matched');
    assert.equal(report.layout.stockMigrationRequest, true);
    assert.equal(report.recoveryReady, false);
  }
});

test('CLI validates distinct local files; default output redacts digests and rejects same-file aliases', t => {
  const dir=mkdtempSync(join(tmpdir(),'shbtn2-synthetic-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const a=join(dir,'a.bin'), b=join(dir,'b.bin'), alias=join(dir,'alias.bin');
  const image=fixture();
  writeFileSync(a,image); writeFileSync(b,image); linkSync(a,alias);
  const cli=fileURLToPath(new URL('../../../recovery/backup/verify_flash_backup.mjs',import.meta.url));
  const run=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});
  const valid=run(a,b);
  assert.equal(valid.status,0);
  assert.equal(JSON.parse(valid.stdout).recoveryReady,false);
  assert.ok(!valid.stdout.includes('sha256'));
  const privateReport=run('--private-report',a,b);
  assert.equal(privateReport.status,0);
  assert.equal(JSON.parse(privateReport.stdout).capture.sha256,createHash('sha256').update(image).digest('hex'));
  for(const other of [a,alias]){
    const same=run(a,other);
    assert.equal(same.status,2);
    assert.equal(JSON.parse(same.stdout).capture.reason,'same-file-not-two-readbacks');
    assert.ok(!same.stdout.includes(dir));
  }
  image[CONFIG]=0;
  writeFileSync(a,image); writeFileSync(b,image);
  const unknown=run(a,b);
  assert.equal(unknown.status,3);
  assert.equal(JSON.parse(unknown.stdout).layout.status,'blocked');
});

test('summary includes no device-specific digests or raw content and keeps blocked status', () => {
  const image = fixture();
  const report = verifyPair(image);
  const serialized = JSON.stringify(summarizeReport(report));
  assert.ok(!serialized.includes('synthetic-app'));
  assert.ok(!serialized.includes('synthetic-fs'));
  assert.ok(!serialized.includes('synthetic-gap'));
  assert.ok(!serialized.includes(createHash('sha256').update(image).digest('hex')));
  for (const region of report.regions) assert.ok(!serialized.includes(region.sha256));
  assert.equal(summarizeReport(report).recoveryReady, false);
  assert.equal(summarizeReport(report).capture.status, 'matched');
  assert.equal(summarizeReport(report).layout.status, 'supported');
});
