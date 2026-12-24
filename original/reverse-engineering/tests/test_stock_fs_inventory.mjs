// SPDX-License-Identifier: MIT
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { auditExactFs, inspectStructure, STOCK_FS_SIZE } from '../stock_fs_inventory.mjs';

const PAGE = 256;
const BLOCK = 4096;
const DATA = 251;
const rootOffset = 70;
const continuationOffset = 8;

function fixture(name = 'index.html.gz', size = DATA + 3, blocks = 1) {
  const image = Buffer.alloc(BLOCK * blocks, 0xff);
  const object = 1;
  let next = 1;
  const allocate = (id, flag, span) => {
    if (next % 16 === 0) next++;
    const pn = next++;
    assert(pn < image.length / PAGE);
    const off = pn * PAGE;
    const page = image.subarray(off, off + PAGE);
    image.writeUInt16LE(id, off - off % BLOCK + 2 * (pn % 16 - 1));
    page.writeUInt16LE(id, 0);
    page.writeUInt16LE(span, 2);
    page[4] = flag;
    return { pn, page };
  };
  const count = Math.ceil(size / DATA);
  const indexes = Array.from({length: 1 + Math.ceil(Math.max(0, count - 93) / 124)},
    (_, i) => allocate(0x8000 | object, 0xf8, i));
  const { page: root } = indexes[0];
  root.writeUInt32LE(size, 8);
  root[12] = 1;
  root.write(name + '\0', 13, 'latin1');
  const data = [];
  for (let span = 0; span < count; span++) {
    const item = allocate(object, 0xfc, span);
    item.page.fill(0x61, 5);
    data.push(item);
    const idx = span < 93 ? 0 : 1 + Math.floor((span - 93) / 124);
    const pos = span < 93 ? rootOffset + span * 2 : continuationOffset + 2 * ((span - 93) % 124);
    indexes[idx].page.writeUInt16LE(item.pn, pos);
  }
  return { image, indexes, data, allocate };
}

test('one object, two indexed data pages and safe asset digest', () => {
  const { image } = fixture();
  const result = inspectStructure(image);
  assert.deepEqual(result.page_counts, { active_index: 1, active_data: 2, erased: 12, stale_index: 0 });
  assert.equal(result.files[0].size_bytes, DATA + 3);
  assert.equal(result.files[0].sha256, createHash('sha256').update(Buffer.alloc(DATA + 3, 0x61)).digest('hex'));
});

test('continuation index and pointers crossing lookup blocks', () => {
  const { image } = fixture('sensor-btn.bin', DATA * 95 + 5, 8);
  const result = inspectStructure(image);
  assert.equal(result.files[0].active_index_pages, 2);
  assert.equal(result.files[0].active_data_pages, 96);
});

test('do not return digest or content of configuration/authentication files', () => {
  for (const name of ['passwd', 'cert.pem', 'conf0.json']) {
    const result = inspectStructure(fixture(name, 19).image);
    assert.equal(result.files[0].filename, name);
    assert.equal(result.files[0].sha256, undefined);
    assert.equal(result.files[0].size_bytes, 19);
  }
});

test('stale index page with zero lookup is excluded', () => {
  const { image, allocate } = fixture();
  const stale = allocate(0x8001, 0x78, 0);
  const off = stale.pn * PAGE;
  image.writeUInt16LE(0, off - off % BLOCK + 2 * (stale.pn % 16 - 1));
  const result = inspectStructure(image);
  assert.equal(result.page_counts.stale_index, 1);
  assert.equal(result.files.length, 1);
});

test('reject inconsistent lookup or dirty erased page', () => {
  const { image } = fixture();
  image.writeUInt16LE(0, 0);
  assert.throws(() => inspectStructure(image), /lookup ID mismatch/);
  const second = fixture();
  second.image[15 * PAGE + 9] = 0;
  assert.throws(() => inspectStructure(second.image), /inconsistent erased/);
});

test('reject duplicate span, missing continuation and invalid pointer', () => {
  let f = fixture();
  f.data[1].page.writeUInt16LE(0, 2);
  assert.throws(() => inspectStructure(f.image), /duplicate active span/);
  f = fixture();
  f.indexes[0].page.writeUInt16LE(16, 70);
  assert.throws(() => inspectStructure(f.image), /indexed data pointer/);
  f = fixture('sensor-btn.bin', 96 * DATA, 8);
  f.indexes[1].page.writeUInt16LE(2, 2);
  assert.throws(() => inspectStructure(f.image), /missing continuation/);
});

test('reject pointer after object end and malformed filename', () => {
  const f = fixture();
  f.indexes[0].page.writeUInt16LE(19, rootOffset + 4);
  assert.throws(() => inspectStructure(f.image), /pointer after end/);
  assert.throws(() => inspectStructure(fixture('../file').image), /invalid flat filename/);
});

test('exact-input entry point refuses synthetic/unverified filesystem images', () => {
  assert.throws(() => auditExactFs(fixture().image), /wrong stock filesystem size/);
  assert.throws(() => auditExactFs(Buffer.alloc(STOCK_FS_SIZE, 0xff)), /wrong exact stock filesystem SHA-256/);
});
