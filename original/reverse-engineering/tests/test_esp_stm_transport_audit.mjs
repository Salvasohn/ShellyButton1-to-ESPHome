import test from 'node:test';
import assert from 'node:assert/strict';
import { audit, call0Target, l32rAddress, verifyBytes } from '../esp_stm_transport_audit.mjs';

function call0(pc, target) {
  const displacement = (target - ((pc + 4) & ~3)) / 4;
  const code = Buffer.alloc(3);
  code.writeUIntLE(((displacement & 0x3ffff) << 6) | 5, 0, 3);
  return code;
}

test('CALL0 forward target, unaligned program counter', () => {
  assert.equal(call0Target(call0(0x2003, 0x2140), 0x2003), 0x2140);
});
test('CALL0 backward target, signed displacement', () => {
  assert.equal(call0Target(call0(0x2141, 0x2000), 0x2141), 0x2000);
});
test('reject non-CALL0 instruction and truncated instruction', () => {
  assert.throws(() => call0Target(Buffer.from([0, 0, 0]), 0x2000), /not CALL0/);
  assert.throws(() => call0Target(Buffer.from([5, 0]), 0x2000), /not CALL0/);
});
test('L32R literal reference uses aligned PC and negative offset', () => {
  assert.equal(l32rAddress(Buffer.from([0x21, 0xfd, 0xff]), 0x2001), 0x1ff8);
  assert.throws(() => l32rAddress(Buffer.from([0x22, 0xfd, 0xff]), 0x2001), /not L32R/);
});
test('anchor checks reject mismatched or truncated bytes', () => {
  const image = Buffer.from([1, 2, 3, 4]);
  verifyBytes(image, 0x40208001, '0203', 'synthetic anchor');
  assert.throws(() => verifyBytes(image, 0x40208001, '0302', 'synthetic anchor'), /mismatched code/);
  assert.throws(() => verifyBytes(image, 0x40208003, '0405', 'synthetic anchor'), /mismatched code/);
});
test('synthetic image is rejected despite matching file size', () => {
  assert.throws(() => audit(Buffer.alloc(571408)), /SHA256 mismatch/);
});
