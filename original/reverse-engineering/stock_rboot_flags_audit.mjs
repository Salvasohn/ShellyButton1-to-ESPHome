#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Offline instruction-anchor audit of the exact stock RC ESP application and rBoot.
// No device access, flash writes, firmware extraction or update operations.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const APP_SHA = 'dead9a7fa0fe647818f786f828060130f87fd2d5c527a32eb8823859cda0cfc2';
const BOOT_SHA = 'ff89425505fcf82e9ad12096d7747f89a5bff3e8cbe3849a0b963daa9a775c94';
const sha = data => createHash('sha256').update(data).digest('hex');
const hex = n => `0x${n.toString(16).toUpperCase()}`;
const appOffset = a => a >= 0x40208000 ? a - 0x40208000 : 0x84020 + a - 0x40100000;

function expectBytes(image, at, expected, label) {
  const bytes = Buffer.from(expected, 'hex');
  if (at < 0 || !image.subarray(at, at + bytes.length).equals(bytes))
    throw Error(`instruction anchor mismatch: ${label}`);
}

function expectLiteral(image, address, expected) {
  if (image.readUInt32LE(appOffset(address)) !== expected)
    throw Error(`literal mismatch: ${hex(address)}`);
}

function expectString(image, pointerAt, expected) {
  const at = appOffset(image.readUInt32LE(appOffset(pointerAt)));
  const end = image.indexOf(0, at);
  if (at < 0 || end < at || image.toString('ascii', at, end) !== expected)
    throw Error(`string mismatch: ${hex(pointerAt)}`);
}

export function auditStockFlags(boot, app) {
  if (boot.length !== 2320 || sha(boot) !== BOOT_SHA)
    throw Error('exact RC rBoot image SHA256 mismatch');
  if (app.length !== 571408 || sha(app) !== APP_SHA)
    throw Error('exact RC ESP application SHA256 mismatch');

  // Default initializer writes the B2FF0 literal to both ROM-size words.
  if (boot[0] !== 0xe9 || boot.readUInt32LE(8) !== 0x40100000 ||
      boot.readUInt32LE(12) !== 0x608 || boot.readUInt32LE(16 + 0xac) !== 0xb2ff0)
    throw Error('unexpected boot section/default size literal');
  expectBytes(boot, 16 + 0x2cd, '2177ff29812971', 'rBoot ROM size stores');

  const check = (address, bytes, label) => expectBytes(app, appOffset(address), bytes, label);

  // Stock updater: write slot fields, attempts=0, fw_updated=1, first_boot=1,
  // user_flags |= 1, then call stock configuration writer.
  check(0x40247c5f,
    '454519f2420320d2200c130c02f02383224d06422c1ee02f112a2d4932422c1f4972422c2049b2422c2149f222a100225d04222d13324d07302220226d132d0d05160b',
    'stock update config preparation');
  check(0x40247ca2, 'cca221bfff290c0c32860c00', 'writer error branch');
  expectString(app, 0x40247ba0, 'Failed to set boot config');

  // Request/status struct: 12 bytes, current at +0, normalized confirmed at +4,
  // previous at +8. The status predicate is (fw_updated == 0), not byte 7.
  check(0x402488aa,
    '0cc432a000d02d20011d3fc00000220c030c04290d220c06292d320c0922a001304283424d04',
    'stock OTA status translation');
  check(0x402487a8,
    'c50c00ac32220104dce23155fa42a2530c22851a138c7232210021f6ff0532130c122241042d01851500',
    'stock commit caller');
  expectString(app, 0x4024879c, 'Committing ROM %d');
  check(0x402488e9,
    'c5f8fface2320104ec9328010c1420348339013103fa42a25d0c22c505138c62380121f4ff851d130c122241042d01101120c50000',
    'stock revert caller');
  expectString(app, 0x402488dc, 'Update failed, reverting to ROM %d');
  check(0x40248928,
    '12c1f0c26102d9110931dd02c57718cd02169204480d0c02f62442382df6233d424c03324c06320d040c14403330324c07324c0931ebf9224c08226c13',
    'slot bounds, flags and user_flags setter');
  check(0x4024897e, '2d0c101120c5470a', 'setter calls writer');
  check(0x40249b3c,
    '12c1f0c2610202610320c07485e0ff0c03379209c5d8fe0c138c1c8555080831c8212d0312c1100df000',
    'conditional stock revert caller');

  // Getter reads 80 bytes from 0x7000 then memcpy regardless of read return.
  // The writer erases sector 7 then writes 84 bytes: config and trailing FFFFFFFF.
  check(0x40252dcc,
    '12c1a0c26116cd0221a7d23d015c0402611701a46ac000003d012d0c5c0401f5f4c000000221172d0cc2211612c1600df0',
    'stock config reader');
  check(0x402610c0,
    '222c00d261159ca2d22c00102120c5cff142a0503d012d0d013abcc00000280c0603000022a050c5ceed226c005672fd',
    'cached reader and 80-byte allocation');
  check(0x40252e00,
    '12c1907cf33261145c043d022d0102611bc2611a01ebf4c000000c72018d6dc000000c0cc792142192d23d015c4401896dc000000c1320c383c0c07402211b2d0cc2211a12c1700df0',
    'stock config erase/write');
  expectLiteral(app, 0x40247870, 0x7000);
  expectLiteral(app, 0x4022d870, 0x40101ae8);
  expectLiteral(app, 0x4022e450, 0x4010188c);
  expectLiteral(app, 0x4022e454, 0x40101b68);
  expectLiteral(app, 0x402501c0, 0x4000df48); // ROM memcpy
  check(0x40101b05, '481138012d0c0171fec00000', 'ROM read wrapper');
  expectLiteral(app, 0x401014d0, 0x40004b1c); // ROM SPIRead
  check(0x401018ac, 'c02c2001f5ffc00000cd02', 'ROM erase wrapper');
  expectLiteral(app, 0x40101884, 0x40004a00); // ROM SPIEraseSector
  check(0x40101b96, 'c04c20e03e20d02d2001f1ffc00000', 'ROM write wrapper');
  expectLiteral(app, 0x40101b64, 0x40004a4c); // ROM SPIWrite

  return {
    exactOriginalImages: true,
    bootSha256: BOOT_SHA, appSha256: APP_SHA,
    defaultRomSize: 0xb2ff0,
    updatePreparation: { address: '0x40247C5F', stores: {
      current: 'target slot', previous: 'target == 0 ? 1 : 0',
      slotAppAddress: 'request+120', slotAppSize: 'request+124',
      slotFsAddress: 'request+128', slotFsSize: 'request+132',
      firstBoot: 1, attempts: 0, fwUpdated: 1, userFlags: 'old | 1',
    }},
    statusTranslation: { address: '0x402488AA', confirmed: 'fw_updated == 0' },
    setter: { address: '0x40248928', rejectsSlotsAtLeast: 2,
      firstBootAndFwUpdated: 'request byte4 XOR 1', clearsAttempts: true,
      clearsAllUserFlags: true },
    commitCaller: { address: '0x402487A0', condition: 'status read succeeds and status byte4 is zero',
      current: 'unchanged', previous: 'unchanged', requestByte4: 1 },
    revertCaller: { address: '0x402488E0', condition: 'status read succeeds and status byte4 is zero',
      current: 'current == 0 ? 1 : 0', previous: 'unchanged', requestByte4: 1 },
    configAccess: { reader: '0x40252DCC', readsBytes: 80, checksReadResult: false,
      writer: '0x40252E00', eraseSector: 7, writesAddress: '0x7000',
      writesBytes: 84, trailingWord: '0xFFFFFFFF',
      successCondition: 'erase result == 0 and write result == 0', readback: false },
    limitations: [
      'Static instruction evidence for exact archive images, not installed hardware.',
      'Slot size fields may change during stock update; default size is not proof of live size.',
      'The config writer shown erases the entire sector and does not restore its tail; actual tail contents are unknown.',
      'The stock reader takes an indirect read path and does not validate its result before copying 80 bytes.',
      'No claim of power-loss safety, physical recovery or successful configuration preservation.',
    ],
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 4) throw Error('Usage: node stock_rboot_flags_audit.mjs rboot.bin wifi-button2.bin');
    console.log(JSON.stringify(auditStockFlags(readFileSync(process.argv[2]), readFileSync(process.argv[3])), null, 2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}
