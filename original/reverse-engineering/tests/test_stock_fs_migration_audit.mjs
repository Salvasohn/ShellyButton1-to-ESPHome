import test from 'node:test';
import assert from 'node:assert/strict';
import { auditStockFsMigration } from '../stock_fs_migration_audit.mjs';
test('exact app audit rejects foreign image even at expected size',()=>{
  assert.throws(()=>auditStockFsMigration(Buffer.alloc(571408)),/SHA256/);
  assert.throws(()=>auditStockFsMigration(Buffer.alloc(1)),/SHA256/);
});
