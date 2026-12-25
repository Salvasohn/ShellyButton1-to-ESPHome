// SPDX-License-Identifier: MIT
// Exact-image anchor audit; no device access or execution of stock firmware.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { requireBytes } from './rboot_recovery_audit.mjs';
const APP_SHA='dead9a7fa0fe647818f786f828060130f87fd2d5c527a32eb8823859cda0cfc2';
const IROM=0x40208000;
const anchors=[
  [0x402486dd, "459d18dd022222130c0cc792020620"],
  [0x402486ed, "220d063186fae022112a2dc8b2f8f242a1dc0c220526138c8221ed"],
  [0x40248721, "85cf16dc523178fa42a1de4523137cfc16"],
  [0x40248743, "456e017ce3cd030c0420c4932d0e3901c572"],
  [0x40248760, "222d13302210226d132d0d45690a08b12d"],
  [0x4027539c, "055dd49cb2c532d3d6620131e7ff4c540c02455be68c4221e7ff0573e60c0cc626"],
  [0x40276eff, "31f3ff2d04c26152d26151026153cd040c0d013979c00000d712"],
  [0x40276f50, "31e3ff2d0c012879c00000d7926a"],
  [0x40276f7a, "31dbff2d0c011e79c00000271c4031d9ff"],
  [0x40276f88, "31d9ff2d0c011a79c00000d79232"],
  [0x40276fbe, "8557ac0c1320d393d0d07402215392"],
  [0x4025f41c, "92a0b09011c0d2612940d4204187d48d0642"],
  [0x40279842, "565404222100850cff16a200e1ecfffc6cc1ecff460c002221004593ff20d22016a200e1e8ffdcfcc1e8ff860600"],
  [0x40249e28, "12c1f0093185b7ff083112c1100df000"],
  [0x402499a8, "12c1c0e2610cf9b109f1c9e1d9d120f22032"],
  [0x40250f30, "92a0b09011c0e26128e1f5ffd26129226120"],
];
const strings=[
  [0x402486c0, "/old"],
  [0x402486c4, "oldroot"],
  [0x402486c8, "Update failed: cannot mount previous file system"],
  [0x402486cc, "/"],
  [0x40276ecc, "schema.json"],
  [0x40276ed0, "index.html"],
  [0x40276ed4, ".png"],
  [0x40276ed8, "js.class"],
  [0x40276edc, "js.js"],
  [0x40276ee0, "index.css"],
  [0x40276ee4, "ca.pem"],
  [0x40276ee8, "log_"],
  [0x40276eec, "chfw.json"],
  [0x40276ef0, "%s/%s"],
];
export function auditStockFsMigration(app) {
  if (!Buffer.isBuffer(app) || app.length!==571408 ||
      createHash('sha256').update(app).digest('hex')!==APP_SHA)
    throw Error('exact RC stock app SHA256 mismatch');
  for (const [address,pattern] of anchors) requireBytes(app,IROM,address,pattern);
  for (const [address,expected] of strings) {
    const start=app.readUInt32LE(address-IROM)-IROM;
    if (start<0 || !app.subarray(start,start+expected.length+1).equals(Buffer.from(expected+'\0')))
      throw Error('referenced string mismatch at 0x'+address.toString(16));
  }
  if (app.readUInt32LE(0x402553f8-IROM)!==0x4000e1e0) throw Error('strstr literal mismatch');
  return { exactOriginalImage:true, appSha256:APP_SHA, instructionAnchors:anchors.length,
    referencedStrings:strings.length, handler:'0x402486D0', filter:'0x40276EF4',
    previousMount:'0x4025F41C', merge:'0x40249E28 -> 0x402499A8', copy:'0x40250F30',
    limits:'Static anchors only; no live mount, flash, recovery or configuration-preservation test.' };
}
if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length!==3) throw Error('Usage: node stock_fs_migration_audit.mjs wifi-button2.bin');
    console.log(JSON.stringify(auditStockFsMigration(readFileSync(process.argv[2])),null,2));
  } catch(e) { console.error(e.message); process.exitCode=2; }
}
