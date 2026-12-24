import test from 'node:test';
import assert from 'node:assert/strict';
import { auditStockFlags } from '../stock_rboot_flags_audit.mjs';
test('flag audit rejects foreign boot and app',()=>assert.throws(()=>auditStockFlags(Buffer.alloc(2320),Buffer.alloc(571408)),/SHA256/));
