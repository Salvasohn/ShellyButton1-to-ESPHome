// SPDX-License-Identifier: MIT
import test from 'node:test';
import assert from 'node:assert/strict';
import { audit, indirect } from '../esp_gpio_control_audit.mjs';

const base = 0x40208000;
function fixture() {
  const b = Buffer.alloc(0x200);
  const pc = base + 0x100, literal = base + 0x80, target = 0x401064fc;
  // Synthetic L32R a0, -32 four-byte words (from aligned PC), CALLX0 a0.
  b.set(Buffer.from('01e0ffc00000', 'hex'), 0x100);
  b.writeUInt32LE(target, 0x80);
  return { b, pc, literal, target };
}

test('literal call verifies opcode, encoded address, resolved target and CALLX0', () => {
  const { b, pc, literal, target } = fixture();
  assert.doesNotThrow(() => indirect(b, pc, literal, target));
  assert.throws(() => indirect(b, pc, literal + 4, target), /mismatch/);
  assert.throws(() => indirect(b, pc, literal, target + 4), /mismatch/);
});

test('literal call rejects wrong register or truncated/mutated call', () => {
  for (const [at, value] of [[0x100, 0x11], [0x102, 0xfe], [0x103, 0x00]]) {
    const { b, pc, literal, target } = fixture();
    b[at] = value;
    assert.throws(() => indirect(b, pc, literal, target), /mismatch/);
  }
});

test('exact image audit rejects both wrong length and correct-length unknown data', () => {
  assert.throws(() => audit(Buffer.alloc(0)), /SHA256 mismatch/);
  assert.throws(() => audit(Buffer.alloc(571408)), /SHA256 mismatch/);
  assert.throws(() => audit(new Uint8Array(571408)), /SHA256 mismatch/);
});
