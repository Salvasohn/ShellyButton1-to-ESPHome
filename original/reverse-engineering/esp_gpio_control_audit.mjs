#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Offline evidence audit; not a GPIO driver or STM updater.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { verifyBytes, call0Target, l32rAddress } from './esp_stm_transport_audit.mjs';

const IMAGE_SHA = 'dead9a7fa0fe647818f786f828060130f87fd2d5c527a32eb8823859cda0cfc2';
const IROM = 0x40208000;
const IRAM = 0x40100000;
const IRAM_OFFSET = 0x84020;
const offset = a => a >= IROM ? a - IROM : IRAM_OFFSET + a - IRAM;

function direct(image, pc, target) {
  if (call0Target(image.subarray(offset(pc), offset(pc) + 3), pc) !== target)
    throw new Error('CALL0 target mismatch');
}

export function indirect(image, pc, literal, target) {
  const at = offset(pc);
  const insn = image.subarray(at, at + 3);
  if (insn.length !== 3 || insn[0] !== 1 || l32rAddress(insn, pc) !== literal ||
      image.readUInt32LE(offset(literal)) !== target)
    throw new Error('L32R / target mismatch');
  verifyBytes(image, pc + 3, 'c00000', 'CALLX0 a0');
}

function logString(image, pointerAt, expected) {
  const at = offset(image.readUInt32LE(offset(pointerAt)));
  const end = image.indexOf(0, at);
  if (at < 0 || end < at || image.toString('ascii', at, end) !== expected)
    throw new Error('log identity mismatch');
}

export function audit(image) {
  if (!Buffer.isBuffer(image) || image.length !== 571408 ||
      createHash('sha256').update(image).digest('hex') !== IMAGE_SHA)
    throw new Error('original SHBTN-2 RC image SHA256 mismatch');

  const mode = 0x401064fc, write = 0x40106afc, delay = 0x40002ecc;
  logString(image, 0x40286630, 'Start flash');
  logString(image, 0x40286638, 'Start flash 2');
  logString(image, 0x4028666c, 'Reset STM32');
  direct(image, 0x402866c9, 0x40280cf0);
  direct(image, 0x40286821, 0x40280cb8);

  // Common reset: GPIO16 output LOW, hold, HIGH, then input.
  verifyBytes(image, 0x40286c13, '0c131c02', 'reset pin output');
  indirect(image, 0x40286c19, 0x40286c0c, mode);
  verifyBytes(image, 0x40286c1f, '0c031c02', 'reset low');
  indirect(image, 0x40286c23, 0x402774cc, write);
  verifyBytes(image, 0x40286c29, '3c22', 'delay 50 ms argument');
  direct(image, 0x40286c2b, 0x4025157c);
  verifyBytes(image, 0x40286c2e, '0c131c02', 'reset high');
  indirect(image, 0x40286c32, 0x402774cc, write);
  verifyBytes(image, 0x40286c38, '0ca2', 'delay 10 us argument');
  indirect(image, 0x40286c3a, 0x40280cec, delay);
  verifyBytes(image, 0x40286c40, '0c031c02', 'reset pin input');
  indirect(image, 0x40286c44, 0x40286c0c, mode);
  // Delay helper computes ((x * 32 - x) * 4 + x) * 8 = x * 1000.
  verifyBytes(image, 0x4025157c, 'b032112033c0e033112a23', 'delay scale part 1');
  verifyBytes(image, 0x4025158a, 'd02211', 'delay scale part 2');
  indirect(image, 0x4025158f, 0x4024cd20, delay);

  // Normal reset wrapper: reset first, then release GPIO4 and GPIO16.
  direct(image, 0x40280cbd, 0x40286c10);
  verifyBytes(image, 0x40280cc0, '0c030c42', 'GPIO4 input');
  indirect(image, 0x40280cc4, 0x40251b58, mode);
  verifyBytes(image, 0x40280cca, '0c131c02', 'pull helper pin16 argument');
  indirect(image, 0x40280cce, 0x40251b5c, 0x40106a60);
  verifyBytes(image, 0x40106a60, '0cf40c0527343e', 'reject pin above 15');
  verifyBytes(image, 0x40280cd4, '0c031c02', 'GPIO16 input');
  indirect(image, 0x40280cd8, 0x40251b58, mode);

  // Updater entry sequence, separate from normal application SPI exchanges.
  verifyBytes(image, 0x40280cf3, '0c130c42', 'GPIO4 output');
  indirect(image, 0x40280cfc, 0x40251b58, mode);
  verifyBytes(image, 0x40280d02, '0c131c02', 'GPIO16 output');
  indirect(image, 0x40280d06, 0x40251b58, mode);
  verifyBytes(image, 0x40280d0c, '0c031c02', 'GPIO16 low');
  indirect(image, 0x40280d10, 0x402774cc, write);
  verifyBytes(image, 0x40280d16, '0ca2', 'delay 10 us');
  indirect(image, 0x40280d18, 0x40280cec, delay);
  verifyBytes(image, 0x40280d1e, '0c1322a004', 'GPIO4 high');
  indirect(image, 0x40280d23, 0x402774cc, write);
  direct(image, 0x40280d29, 0x40286c10);
  verifyBytes(image, 0x40280d2c, '22a064', 'delay 100 ms');
  direct(image, 0x40280d2f, 0x4025157c);
  verifyBytes(image, 0x40280d32, '5ca2', 'boot SPI sync 5A');
  direct(image, 0x40280d34, 0x4025f650);
  direct(image, 0x40280d37, 0x4028acb4);
  verifyBytes(image, 0x40280d3d, '0c03224c000c42', 'GPIO4 low after result stored');
  indirect(image, 0x40280d44, 0x402774cc, write);

  // Updater transfer zeroes the transaction object and sets one byte.
  // Unlike the application command path, it does not set mode=3.
  verifyBytes(image, 0x4025f664, '2c0432a0002d01', 'zero 32-byte structure');
  indirect(image, 0x4025f66b, 0x40251694, 0x4000e190);
  verifyBytes(image, 0x4025f679, '0c1329514d012d0c3931', 'one-byte transfer');
  direct(image, 0x4025f683, 0x402776f0);
  verifyBytes(image, 0x4028acca, 'f2a079', 'expected ACK');
  verifyBytes(image, 0x4028acd4, '22a000', 'poll with zero');
  direct(image, 0x4028acd7, 0x4025f650);
  verifyBytes(image, 0x4028acdd, 'f792092d0f', 'ACK comparison and echo argument');
  direct(image, 0x4028ace2, 0x4025f650);
  verifyBytes(image, 0x4028ace5, '0c12', 'success');
  verifyBytes(image, 0x4028acea, '22a01f', 'NACK');
  verifyBytes(image, 0x4028ad09, '0c02', 'failure');

  // Bounded check of the updater's command helper, not a whole-image proof
  // that GET-ID or another bootloader path cannot exist.
  const commandHelper = 0x40286c54;
  verifyBytes(image, 0x40286c5b, '5ca2', 'command prefix');
  direct(image, 0x40286c5f, 0x4025f650);
  direct(image, 0x40286c64, 0x4025f650);
  verifyBytes(image, 0x40286c67, '22a0ff202c30', 'command complement');
  direct(image, 0x40286c6d, 0x4025f650);
  direct(image, 0x40286c70, 0x4028acb4);
  const commands = [[0x40286bcd, 0x82, 0x40286bc7], [0x40286bf1, 0x92, 0x40286beb],
    [0x40286c95, 0x31, 0x40286c85]];
  for (const [site, arg, argSite] of commands) {
    verifyBytes(image, argSite, '22a0' + arg.toString(16), 'command argument');
    direct(image, site, commandHelper);
  }
  const callCandidates = [], pointerCandidates = [];
  for (let i = 0; i + 3 <= IRAM_OFFSET; i++) {
    if ((image[i] & 0x3f) === 5 &&
        call0Target(image.subarray(i, i + 3), IROM + i) === commandHelper) callCandidates.push(IROM + i);
    if (i + 4 <= IRAM_OFFSET && image.readUInt32LE(i) === commandHelper) pointerCandidates.push(IROM + i);
  }
  if (callCandidates.join(',') !== commands.map(c => c[0]).join(',') || pointerCandidates.length !== 0)
    throw new Error('unexpected command-helper call or pointer candidate');

  return {
    stock_image_sha256: IMAGE_SHA, device_accessed: false,
    common_reset: { entry: '0x40286C10', gpio: 16, low_delay_us: 50000, high_delay_us: 10, final_mode: 'input' },
    normal_reset: { entry: '0x40280CB8', gpio4_input_after_common_reset: true,
      gpio16_pull_helper_rejects_pin: true, final_gpio16_mode: 'input' },
    updater_entry: { entry: '0x40280CF0', gpio4_output_and_gpio16_low: true,
      initial_delay_us: 10, gpio4_high_before_common_reset: true, post_reset_wait_us: 100000,
      sync_byte: 0x5a, transaction_mode: 0, ack: 0x79, nack: 0x1f,
      gpio4_low_after_ack_helper_returns: true },
    updater_command_helper: { entry: '0x40286C54', raw_scan_file_prefix_end_exclusive: IRAM_OFFSET,
      direct_call_commands: commands.map(([site, arg]) => ({ site: '0x' + site.toString(16).toUpperCase(), command: arg })),
      pointer_candidates: pointerCandidates.length, fixed_product_id_established: false },
    not_verified: ['physical GPIO4/STM boot-select wiring', 'GPIO16 physical reset net',
      'electrical timing, installed firmware or GPIO levels', 'wake, power latch, charging behavior'],
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node esp_gpio_control_audit.mjs path/to/wifi-button2.bin');
    console.log(JSON.stringify(audit(readFileSync(process.argv[2])), null, 2));
  } catch (error) {
    console.error('STOP: ' + error.message);
    process.exitCode = 2;
  }
}
