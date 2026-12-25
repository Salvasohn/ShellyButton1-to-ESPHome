// SPDX-License-Identifier: MIT
// Read-only structural audit for the exact SHBTN-2 RC stock SPIFFS image.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const STOCK_FS_SIZE = 262144;
export const STOCK_FS_SHA256 = '34be921572c17ad7a7e0b35d7002cf656583c01c33a6c3e12cbc1d113c99f0e9';
export const STOCK_ZIP_SHA256 = 'e1ffebd6c27cec63e35f03ffddbc514eea8e4247d683451d92a39e73c7ffc480';
export const STOCK_BUILD = '20231107-163903/v1.14.1-rc1-g0617c15';
const BLOCK = 4096;
const PAGE = 256;
const HEADER = 5;
const ROOT_POINTER_OFFSET = 70;
const INDEX_POINTER_OFFSET = 8;
const ROOT_POINTERS = (PAGE - ROOT_POINTER_OFFSET) / 2;
const INDEX_POINTERS = (PAGE - INDEX_POINTER_OFFSET) / 2;

const classes = new Map([
  ['passwd', 'authentication-related stock asset'],
  ['cert.pem', 'certificate-related stock asset'],
  ['sensor-btn.bin', 'companion firmware asset'],
  ['index.html.gz', 'compressed web interface asset'],
  ['conf0.json', 'stock configuration-named asset'],
]);
const publishDigest = new Set(['sensor-btn.bin', 'index.html.gz']);
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

// The raw data and names of arbitrary live images must not be published. This
// internal structural validator is exported only to test synthetic fixtures;
// the CLI uses the exact-stock input guard below and prints metadata only.
export function inspectStructure(bytes) {
  assert(Buffer.isBuffer(bytes), 'expected bytes');
  assert(bytes.length > 0 && bytes.length <= STOCK_FS_SIZE && bytes.length % BLOCK === 0,
    'unexpected fixture geometry');
  const counts = { active_index: 0, active_data: 0, erased: 0, stale_index: 0 };
  const objects = new Map();
  const trailers = new Set();
  const nameSet = new Set();
  for (let off = 0; off < bytes.length; off += PAGE) {
    if (off % BLOCK === 0) {
      // Record the two trailing lookup words; do not infer their semantics.
      trailers.add(`${bytes.readUInt16LE(off + 252).toString(16).padStart(4, '0')}:${bytes.readUInt16LE(off + 254).toString(16).padStart(4, '0')}`);
      continue;
    }
    const blockOff = off - off % BLOCK;
    const lookupId = bytes.readUInt16LE(blockOff + 2 * (off % BLOCK / PAGE - 1));
    const page = bytes.subarray(off, off + PAGE);
    const id = page.readUInt16LE(0);
    const span = page.readUInt16LE(2);
    const flag = page[4];
    const pageNumber = off / PAGE;
    if (flag === 0xff) {
      assert(lookupId === 0xffff && page.every((byte) => byte === 0xff), 'inconsistent erased page');
      counts.erased++;
      continue;
    }
    if (flag === 0x78) {
      assert(lookupId === 0 && (id & 0x8000) !== 0, 'unrecognized stale index state');
      counts.stale_index++;
      continue;
    }
    assert(flag === 0xfc || flag === 0xf8, 'unknown active page flag');
    assert(lookupId === id, 'active page lookup ID mismatch');
    assert(((id & 0x8000) !== 0) === (flag === 0xf8), 'active page type/ID mismatch');
    const objectId = id & 0x7fff;
    assert(objectId > 0 && objectId < 0x7fff, 'unexpected object ID');
    if (!objects.has(objectId)) objects.set(objectId, { index: new Map(), data: new Map() });
    const map = flag === 0xf8 ? objects.get(objectId).index : objects.get(objectId).data;
    assert(!map.has(span), 'duplicate active span');
    map.set(span, { pageNumber, page });
    if (flag === 0xf8) counts.active_index++;
    else counts.active_data++;
  }

  const files = [];
  for (const [objectId, { index, data }] of [...objects].sort(([a], [b]) => a - b)) {
    const root = index.get(0);
    assert(root, 'missing object root index');
    assert(root.page[12] === 1, 'unexpected object type');
    const size = root.page.readUInt32LE(8);
    assert(size > 0 && size <= bytes.length, 'unexpected object length');
    const end = root.page.indexOf(0, 13);
    assert(end > 13 && end < ROOT_POINTER_OFFSET, 'missing or malformed object name');
    const filename = root.page.subarray(13, end).toString('latin1');
    assert(/^[a-zA-Z0-9._-]+$/.test(filename) && filename !== '.' && filename !== '..', 'invalid flat filename');
    assert(!nameSet.has(filename), 'duplicate active filename');
    nameSet.add(filename);
    const spanCount = Math.ceil(size / (PAGE - HEADER));
    const continuationCount = Math.ceil(Math.max(0, spanCount - ROOT_POINTERS) / INDEX_POINTERS);
    assert(index.size === continuationCount + 1, 'unexpected active index span count');
    assert(data.size === spanCount, 'unexpected active data span count');
    const payload = publishDigest.has(filename) ? [] : null;
    let dataSpan = 0;
    for (let indexSpan = 0; indexSpan <= continuationCount; indexSpan++) {
      const current = index.get(indexSpan);
      assert(current, 'missing continuation index');
      const begin = indexSpan === 0 ? ROOT_POINTER_OFFSET : INDEX_POINTER_OFFSET;
      for (let ptr = begin; ptr < PAGE; ptr += 2) {
        const pageNumber = current.page.readUInt16LE(ptr);
        if (dataSpan >= spanCount) {
          assert(pageNumber === 0xffff, 'unexpected pointer after end of object');
          continue;
        }
        const target = data.get(dataSpan);
        assert(target && pageNumber === target.pageNumber, 'invalid or missing indexed data pointer');
        if (payload) payload.push(target.page.subarray(HEADER));
        dataSpan++;
      }
    }
    assert.equal(dataSpan, spanCount, 'incomplete data pointer coverage');
    const detail = {
      filename, classification: classes.get(filename) ?? 'other', object_id: objectId,
      size_bytes: size, root_index_offset: root.pageNumber * PAGE,
      active_index_pages: index.size, active_data_pages: spanCount,
    };
    if (payload) detail.sha256 = sha256(Buffer.concat(payload).subarray(0, size));
    files.push(detail);
  }
  return {
    geometry: {
      bytes: bytes.length, block_bytes: BLOCK, block_count: bytes.length / BLOCK,
      page_bytes: PAGE, lookup_pages: bytes.length / BLOCK,
      object_page_slots: bytes.length / PAGE - bytes.length / BLOCK,
      data_payload_bytes: PAGE - HEADER, root_index_pointer_offset: ROOT_POINTER_OFFSET,
      continuation_index_pointer_offset: INDEX_POINTER_OFFSET,
      observed_lookup_trailer_words_hex: [...trailers].sort(),
    },
    page_counts: counts,
    files,
  };
}

export function auditExactFs(bytes) {
  assert.equal(bytes.length, STOCK_FS_SIZE, 'wrong stock filesystem size');
  assert.equal(sha256(bytes), STOCK_FS_SHA256, 'wrong exact stock filesystem SHA-256');
  const result = inspectStructure(bytes);
  // Fail closed on any unforeseen names; never print sensitive content/hash.
  assert.deepEqual(result.files.map(({filename}) => filename).sort(), [...classes.keys()].sort(), 'unexpected stock filename set');
  return { build: STOCK_BUILD, expected_stock_zip_sha256: STOCK_ZIP_SHA256, fs_sha256: STOCK_FS_SHA256,
    scope: 'exact factory OTA image only; no live flash or file contents', ...result };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    assert.equal(process.argv.length, 3, 'usage: node stock_fs_inventory.mjs <fs.bin>');
    console.log(JSON.stringify(auditExactFs(readFileSync(process.argv[2])), null, 2));
  } catch (error) {
    // Error messages contain audit predicates, not file data.
    console.error(`STOP: ${error.message}`);
    process.exitCode = 2;
  }
}
