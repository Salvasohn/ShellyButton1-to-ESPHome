#!/usr/bin/env node
// Offline-only audit of user-provided SHBTN-2 1.14.1-rc1 rBoot and ESP image.
// Never opens a device, sends an update, changes a config sector or writes a file.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const sha = data => createHash('sha256').update(data).digest('hex');
const BOOT_SHA = 'ff89425505fcf82e9ad12096d7747f89a5bff3e8cbe3849a0b963daa9a775c94';
const APP_SHA = 'dead9a7fa0fe647818f786f828060130f87fd2d5c527a32eb8823859cda0cfc2';
const IRAM = 0x40100000;
const IROM = 0x40208000;
const hex = n => '0x' + n.toString(16).toUpperCase();

export function parseBootImage(image) {
  if (image.length < 16 || image[0] !== 0xE9 || image[1] !== 2)
    throw Error('unexpected boot image header');
  let off = 8, checksum = 0xEF;
  const segments = new Map();
  for (let i = 0; i < image[1]; ++i) {
    if (off + 8 > image.length) throw Error('truncated segment header');
    const address = image.readUInt32LE(off);
    const length = image.readUInt32LE(off + 4);
    off += 8;
    if (!length || length % 4 || off + length > image.length || segments.has(address))
      throw Error('invalid segment length/address');
    const data = image.subarray(off, off + length);
    for (const byte of data) checksum ^= byte;
    segments.set(address, data);
    off += length;
  }
  const pos = off | 15;
  if (pos + 1 !== image.length || image[pos] !== checksum)
    throw Error('wrong boot image checksum or trailing bytes');
  return segments;
}

export function requireBytes(data, base, address, pattern) {
  const offset = address - base;
  const expected = Buffer.from(pattern, 'hex');
  if (offset < 0 || !data.subarray(offset, offset + expected.length).equals(expected))
    throw Error('instruction mismatch at ' + hex(address));
}

function literal(data, base, address) {
  return data.readUInt32LE(address - base);
}

function expectString(data, base, ptr, expected) {
  const end = data.indexOf(0, ptr - base);
  if (ptr < base || end < 0 || data.toString('ascii', ptr - base, end) !== expected)
    throw Error('string mismatch at ' + hex(ptr));
}

// Deliberately restricted model of the normal, valid-slot selection branch.
// Not an emulator: no invalid-image scanning, GPIO-selected boot, flash write,
// power cut, stock filesystem migration, watchdog or actual boot behavior.
// The original byte 7 is NOT cleared by rBoot's fallback branch.
export function predictNormalBoot(input) {
  if (!input || ![0, 1].includes(input.current) || ![0, 1].includes(input.previous) ||
      ![0, 1].includes(input.unconfirmed) ||
      !Number.isInteger(input.attempts) || input.attempts < 0 || input.attempts > 255 ||
      ![0, 1].includes(input.updateFlag))
    throw Error('invalid synthetic rBoot state');
  const next = { ...input };
  if (!next.unconfirmed)
    return { selectedSlot: next.current, configWrite: false, branch: 'confirmed', next };
  if (next.attempts === 0) {
    next.attempts = 1;
    return { selectedSlot: next.current, configWrite: true, branch: 'first-unconfirmed-boot', next };
  }
  next.current = next.previous;
  next.attempts = 0;
  next.updateFlag = 0;
  return { selectedSlot: next.current, configWrite: true, branch: 'fallback', next };
}

export function audit(boot, app) {
  if (boot.length !== 2320 || sha(boot) !== BOOT_SHA)
    throw Error('exact RC rBoot image SHA256 mismatch');
  if (app.length !== 571408 || sha(app) !== APP_SHA)
    throw Error('exact RC ESP application SHA256 mismatch');
  const segments = parseBootImage(boot);
  const iram = segments.get(IRAM), dram = segments.get(0x3FFE8000);
  if (iram?.length !== 0x608 || dram?.length !== 0x2EC)
    throw Error('unexpected boot section layout');

  // Literal table and loads in the default configuration initialization:
  const layout = {
    sectorBytes: literal(iram, IRAM, 0x4010008C),
    configAddress: literal(iram, IRAM, 0x40100090),
    appSlots: [literal(iram, IRAM, 0x40100098), literal(iram, IRAM, 0x4010009C)],
    fsSlots: [literal(iram, IRAM, 0x401000A0), literal(iram, IRAM, 0x401000A4)],
    fsBytes: literal(iram, IRAM, 0x401000A8),
  };
  if (layout.sectorBytes !== 0x1000 || layout.configAddress !== 0x7000 ||
      layout.appSlots.join() !== [0x8000, 0x108000].join() ||
      layout.fsSlots.join() !== [0xBB000, 0x1BB000].join() || layout.fsBytes !== 0x40000)
    throw Error('layout literal mismatch');
  requireBytes(iram, IRAM, 0x40100268,
    'd189ffc189ff3d01d04d20c02c2001a9ffc0000032110022a1e1271362');
  requireBytes(iram, IRAM, 0x401002B1,
    '2179ff29312179ff29412179ff29b12179ff29c12178ff226110');

  // Exact branch instructions establish loads/stores of bytes 3, 6, 7, 8, 9,
  // the single first attempt and fallback. These are not just log strings.
  requireBytes(iram, IRAM, 0x40100390,
    'e20107bcde214dff320108015fffc00000220108560201214aff015bffc000002201081b228605002147ff3201060156ffc000002201062241030c022241092241080c1e');
  requireBytes(iram, IRAM, 0x4010058D,
    '0c72c2410301e4fec0000041bdfe21bdfe3d0101e2fec00000');
  expectString(dram, 0x3FFE8000, literal(iram, IRAM, 0x401000CC), 'First boot, attempt %d\n');
  expectString(dram, 0x3FFE8000, literal(iram, IRAM, 0x401000D4), 'Boot failed, fallback to fw #%d\r\n');

  // The actual stock application checks b[7] before the FS upgrade handler.
  // Its other OTA status helper tests b[9]. Separate flags, not synonymous.
  requireBytes(app, IROM, 0x40249975, 'c5731722020708310c140c032034932d0312c110');
  requireBytes(app, IROM, 0x4027539C, '055dd49cb2c532d3d66201');
  requireBytes(app, IROM, 0x402486DD, '459d18dd022222130c0cc79202062000220d063186fae022112a2dc8b2f8f2');
  requireBytes(app, IROM, 0x40248721, '85cf16dc523178fa42a1de4523137cfc16920321e5ff053b13060c00');
  requireBytes(app, IROM, 0x402488B8, '220c030c04290d220c06292d320c0922a001304283424d04');
  requireBytes(app, IROM, 0x40248948, '424c03324c06320d040c14403330324c07324c0931ebf9224c08226c13');
  expectString(app, IROM, literal(app, IROM, 0x402486C8), 'Update failed: cannot mount previous file system');

  const trial = {current: 1, previous: 0, unconfirmed: 1, attempts: 0, updateFlag: 1};
  const first = predictNormalBoot(trial);
  const fallback = predictNormalBoot(first.next);
  return {
    exactOriginalImages: true, bootSha256: BOOT_SHA, appSha256: APP_SHA, layout,
    evidence: {
      normalSelection: hex(0x40100390), configWrite: hex(0x4010058D),
      stockUnconfirmedCheck: hex(0x40249975), stockFsCall: hex(0x402753A1),
      stockUpdateFlagCheck: hex(0x402488C4),
    },
    syntheticTrialExample: { initial: trial, firstBoot: first, secondBoot: fallback },
    limitations: [
      'Static evidence only; installed bootloader and actual current slot unknown.',
      'Fallback selects previous slot and clears attempts/updateFlag, but leaves unconfirmed set.',
      'Stock application checks unconfirmed before filesystem handling; successful stock recovery is not proven.',
      'A valid but unreachable, confirmed application does not activate this fallback branch.',
      'No flash write, device access, upload or firmware installation.',
    ],
  };
}

function main() {
  try {
    if (process.argv.length !== 4)
      throw Error('Usage: node rboot_recovery_audit.mjs rboot.bin wifi-button2.bin');
    console.log(JSON.stringify(audit(readFileSync(process.argv[2]), readFileSync(process.argv[3])), null, 2));
  } catch (e) {
    console.error(e.message);
    process.exitCode = 2;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
