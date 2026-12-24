#!/usr/bin/env node
// Offline evidence audit of the exact user-provided SHBTN-2 RC ESP8266 image.
// No device, GPIO, SPI, networking, upload or firmware-writing operations.
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const IMAGE_SHA = 'dead9a7fa0fe647818f786f828060130f87fd2d5c527a32eb8823859cda0cfc2';
const IROM = 0x40208000;
const IRAM = 0x40100000;
const IRAM_OFFSET = 0x84020;
const hex = n => '0x' + n.toString(16).toUpperCase();
const offset = a => a >= IROM ? a - IROM : IRAM_OFFSET + a - IRAM;
const sha = data => createHash('sha256').update(data).digest('hex');

export function verifyBytes(image, at, expected, label) {
  const pattern = Buffer.from(expected, 'hex');
  if (!image.subarray(offset(at), offset(at) + pattern.length).equals(pattern)) {
    throw new Error(label + ': mismatched code at ' + hex(at));
  }
}

// Xtensa CALL0 uses signed 18-bit displacement in four-byte units from aligned PC+4.
export function call0Target(insn, pc) {
  if (insn.length !== 3 || (insn[0] & 0x3f) !== 5) throw new Error('not CALL0');
  let imm = insn.readUIntLE(0, 3) >>> 6;
  if (imm & 0x20000) imm -= 0x40000;
  return ((pc + 4) & ~3) + imm * 4;
}

export function l32rAddress(insn, pc) {
  if (insn.length !== 3 || (insn[0] & 0xf) !== 1) throw new Error('not L32R');
  // LX106 L32R literal offsets are negative, sign-extended with leading 1 bits.
  return ((pc + 3) & ~3) + (insn.readUInt16LE(1) - 0x10000) * 4;
}

function expectCall(image, pc, target) {
  const at = offset(pc);
  if (call0Target(image.subarray(at, at + 3), pc) !== target) {
    throw new Error('CALL0 target mismatch at ' + hex(pc));
  }
  return { from: hex(pc), to: hex(target) };
}

function expectLiteral(image, pc, address, value) {
  const at = offset(pc);
  if (l32rAddress(image.subarray(at, at + 3), pc) !== address ||
      image.readUInt32LE(offset(address)) !== value) {
    throw new Error('L32R literal mismatch at ' + hex(pc));
  }
}

function expectString(image, pointerAt, expected) {
  const at = offset(image.readUInt32LE(offset(pointerAt)));
  const end = image.indexOf(0, at);
  if (at < 0 || end < at || !image.toString('ascii', at, end).endsWith(expected)) {
    throw new Error('source string mismatch at ' + hex(pointerAt));
  }
}

export function audit(image) {
  if (image.length !== 571408 || sha(image) !== IMAGE_SHA) {
    throw new Error('original SHBTN-2 RC image SHA256 mismatch');
  }

  // Verify exact stock default setter, caller, SPI config getter, enable getter.
  verifyBytes(image, 0x402506b4,
    '0c13390239120cc339220cd339320ce339420cf339527cf3396239720df0', 'SPI defaults');
  verifyBytes(image, 0x402503c6, '22a3dc', 'config offset 0x3dc');
  verifyBytes(image, 0x402503ea, '2a2c', 'config base add');
  verifyBytes(image, 0x4024fea8, '32a3dc3a220df0', 'SPI config getter');
  verifyBytes(image, 0x4024feb0, '2222f70df0', 'SPI enable getter');
  verifyBytes(image, 0x402776bf, '31efff2903', 'store initialized bus handle');
  expectLiteral(image, 0x402776bf, 0x4027767c, 0x3ffe932c);
  expectLiteral(image, 0x40277680, 0x4027767c, 0x3ffe932c);
  verifyBytes(image, 0x40277683, '28020df0', 'retrieve bus handle');

  expectString(image, 0x4025f5dc, '/src/stm_esp_comm.c');
  expectString(image, 0x4025f5e0, 'SPI transaction failed');
  expectString(image, 0x402775ec, '/src/common_gpio/mgos_spi_gpio.c');
  const calls = [
    [0x402503ec, 0x402506b4],
    [0x402776b0, 0x4024feb0],
    [0x402776b9, 0x4024fea8],
    [0x402776bc, 0x402775f8],
    [0x40277629, 0x4027750c],
    [0x4025f5f3, 0x40277680],
    [0x4025f61b, 0x402776f0],
    [0x402862f9, 0x4025f5e4],
    [0x4028630b, 0x4025f5e4],
    [0x40286319, 0x4025f5e4],
    [0x4028631e, 0x4025f5e4],
    [0x40286344, 0x4025f5e4],
    [0x40286352, 0x4025f5e4],
    [0x402861da, 0x4025f5e4],
    [0x40286821, 0x40280cb8],
    [0x40280cbd, 0x40286c10],
  ].map(([pc, target]) => expectCall(image, pc, target));

  // Zeroed transaction structure => CS index 0. Mode and length stores.
  verifyBytes(image, 0x4025f5f8, '2c0432a0002d01', 'zero 32-byte transaction args');
  expectLiteral(image, 0x4025f5ff, 0x40251694, 0x4000e190); // ROM memset
  verifyBytes(image, 0x4025f605, '0c322911', 'SPI mode 3');
  verifyBytes(image, 0x4025f611, '0c13', 'one-byte transfer');
  verifyBytes(image, 0x4025f619, '3931', 'transfer size store');
  verifyBytes(image, 0x4027770c, '222400961202e632f0e02211202c802832', 'CS index lookup');
  verifyBytes(image, 0x40277722, '0c03', 'assert CS low');
  verifyBytes(image, 0x40277a5f, '28210c13', 'release CS high');
  expectLiteral(image, 0x40277724, 0x402774cc, 0x40106afc);
  expectLiteral(image, 0x40277a63, 0x402774cc, 0x40106afc);
  verifyBytes(image, 0x40106af0, '040300600803006068070060', 'GPIO output register literals');

  verifyBytes(image, 0x40277956, 'd03741', 'MOSI takes bit 7 first');
  verifyBytes(image, 0x40277969, 'f0dd11', 'MOSI shifts left between bits');

  // Inter-byte command framing (not a hardware capture).
  verifyBytes(image, 0x402862f6, '22a0aa', 'sync byte AA');
  verifyBytes(image, 0x40286308, '22a099', 'sync byte 99');
  verifyBytes(image, 0x4028630e, '22a032', '50 us wait after sync');
  verifyBytes(image, 0x40286321, '3c22', '50 us wait after command and length');
  verifyBytes(image, 0x40286347, '3c22', '50 us wait after checksum');
  expectLiteral(image, 0x40286311, 0x40280cec, 0x40002ecc); // ets_delay_us
  expectLiteral(image, 0x40286323, 0x40280cec, 0x40002ecc);
  expectLiteral(image, 0x40286349, 0x40280cec, 0x40002ecc);
  verifyBytes(image, 0x4028634f, '22a0aa', 'dummy AA for ACK');
  verifyBytes(image, 0x40286357, '32a0791cf4', 'ACK 79 / NACK 1F comparison');
  verifyBytes(image, 0x402863b1, '664fa7', 'four additional ACK polling attempts');
  verifyBytes(image, 0x402861d1, '22a0aa', 'dummy AA for response byte');

  // Identify STM reset routine via its "Reset STM32" log + direct CALL0 edges.
  expectString(image, 0x4028666c, 'Reset STM32');
  expectLiteral(image, 0x4028681b, 0x4028666c, 0x402135fa);
  verifyBytes(image, 0x40286c13, '0c131c02', 'GPIO16 output mode');
  expectLiteral(image, 0x40286c19, 0x40286c0c, 0x401064fc);
  verifyBytes(image, 0x40286c1f, '0c031c02', 'GPIO16 low');
  expectLiteral(image, 0x40286c23, 0x402774cc, 0x40106afc);
  verifyBytes(image, 0x40286c2e, '0c131c02', 'GPIO16 high');
  expectLiteral(image, 0x40286c32, 0x402774cc, 0x40106afc);
  verifyBytes(image, 0x40286c40, '0c031c02', 'GPIO16 return to input mode');
  expectLiteral(image, 0x40286c44, 0x40286c0c, 0x401064fc);
  verifyBytes(image, 0x40280cc0, '0c030c42', 'GPIO4 input in reset path');
  expectLiteral(image, 0x40280cc4, 0x40251b58, 0x401064fc);
  verifyBytes(image, 0x40280d1e, '0c1322a004', 'GPIO4 high in STM flash path');
  expectLiteral(image, 0x40280d23, 0x402774cc, 0x40106afc);
  verifyBytes(image, 0x40280d3d, '0c03', 'GPIO4 low after STM flash path setup');
  verifyBytes(image, 0x40280d42, '0c42', 'GPIO4 pin argument');
  expectLiteral(image, 0x40280d44, 0x402774cc, 0x40106afc);

  return {
    stock_image_sha256: IMAGE_SHA,
    evidence: 'static stock firmware code, not physical measurement or live configuration',
    call_edges: calls,
    stm_communication: { stock_spi_driver_linked: true, miso_gpio_default: 12,
      mosi_gpio_default: 13, sclk_gpio_default: 14, cs0_gpio_default: 15,
      spi_mode: 3, cs_index: 0, cs_active_low: true, bytes_per_transaction: 1,
      bit_order: 'MSB first', inter_stage_delay_us: 50, reply_dummy_byte: 0xaa,
      ack: 0x79, nack: 0x1f, max_ack_polls: 5 },
    control_gpio: { gpio16: 'STM reset pulse: output low, then high, then input',
      gpio4: 'used by STM reset/flash paths; electrical role not established' },
    not_verified: ['live board wiring and configuration', 'SPI clock frequency and exact electrical timing',
      'GPIO4 electrical function', 'wake/power latch and LED command semantics', 'OTA migration'],
    device_accessed: false,
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node esp_stm_transport_audit.mjs path/to/wifi-button2.bin');
    console.log(JSON.stringify(audit(readFileSync(process.argv[2])), null, 2));
  } catch (error) {
    console.error('STOP: ' + error.message);
    process.exitCode = 2;
  }
}
