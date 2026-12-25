// SPDX-License-Identifier: MIT
// Review-only pure host model of the CMD1/CMD2/CMD8 event lifecycle. Not a firmware
// emulator or driver: no SPI, GPIO, timers, Home Assistant events or device access.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { STM_SHA256, verifyRanges } from './stm32_hardware_audit.mjs';

// Half-open image offsets, one narrow range per modelled claim; hashes only.
export const LIFECYCLE_ANCHORS = [
  ['cmd1-cache-copy',0x12ba,0x12c8,'c0e962a0cf80bc82e528ed08e4d481e9167538d5819a896d38bd068288fc3879'],
  ['cmd2-mode-bounds',0x12c8,0x12e0,'2ed82afea25bafcc388afd64d01fede9f2d591bfe0ee5f4e4025f1e0a2e226f0'],
  ['cmd2-mailbox-queue',0x12e0,0x12f8,'3ca4eb5b4263829722e16cc94882fc8b1c3373af82705c07a59e14b766db08fe'],
  ['cmd2-reject-return',0x13fe,0x1410,'ddce404a6c6a9118c3f0e774c72ba0bf7653a4d108e410462da2965bff60ae5a'],
  ['request-reply-selection',0x14f6,0x1530,'78f9bb17ab4917abfd696cddbe35ef5e3702961a40b66bcf29ef9926f20e6236'],
  ['checksum-helper',0x126c,0x1296,'7e76284593a7831fb89de4bf975bfafc2719e3075de77d00e8832d0a1dbfeb30'],
  ['mailbox-drain',0x1764,0x17b0,'3a5a6b886ed0e0a916c11c4a20767cbc013e38d89e1cc6bd453a62ceae3335b9'],
  ['control-store-and-gate',0x494,0x4aa,'7ce537ee6ea2caa13c210231b02289915ba6d1e5e2a4c6cf3517c0d9144c2d96'],
  ['clear-condition',0x4aa,0x4c2,'ea4a7abac8a791bec192e0d0585048c6a20e7d30913cb4daef85904cfdc28d39'],
  ['clear-apply',0x4c2,0x4e2,'51198d6faa9abf3d621f496313896e50204e18734ebf3170b8c2a7bd4be3ba52'],
  ['dirty-refresh',0x3e0,0x3fe,'ba459d4520e53f4b6ca2e71319ee3295e0cc739d0623227ab5a2ab4d07902406'],
  ['cache-build',0x17bc,0x17e6,'fadcb2f2b11085d38a045a8e5eb98bd61a3ea3e0ee0440bd029bde43474a1a50'],
  ['cache-publish',0x17e6,0x1800,'11cb37e5fd5dfe1f44dce9c80e3086f8de9e6d52db07deef922f3103f21d6e18'],
  ['start-reason-merge',0x5ae,0x5b8,'86e1580a7b387800497581c9ad4f3bf5b3a6a535e84cf55c9842bb0dac907232'],
  ['start-already-active-return',0x5d6,0x5e0,'dc2a48d3a8b4199a6da93645557cfd59a12bd6078a1df06c63f092da05472071'],
  ['start-spi-then-rebuild',0x5f4,0x606,'586082b33299a5101150a71c84dd8dd52bdea8814e166f2683d6e13534c429c8'],
  ['start-zero-cache-and-mailbox',0x1678,0x169e,'e140d6f6efa5e8c8c717b4310dd2a49e96c57127922ccdc8a829f4e35d58527f'],
  ['start-spi-enable-after-zero',0x16bc,0x16dc,'6f5512259e092c0f111826593f3c03e6395c8e28469d366d20ba119f1f4804d2'],
  ['stop-reasons-and-active',0x86c,0x89e,'f6fdf36e95f8884a9ac5c7d1ca0a27b828177212ab317809797d8dc57e40167b'],
  ['loop-drain-then-refresh',0xb1c,0xb32,'20bdee76a6d61d47cce4d6bc441f91ff42278ef647c168ea766bfd3e40ed82d1'],
  ['loop-level-sample',0xb32,0xb62,'d9d51701c5e06b9c2e60638ec57394d1bc4a9e1c8be796b363743dda1a26ed58'],
  ['loop-level-set',0xaea,0xafe,'1dc131653fa813d91d8495bb48f0a0c2e960d13a59de89de5bed551d9d280f86'],
  ['loop-stop-gate',0xafe,0xb08,'4fb74d5d4ff455e67a1db4365d93fba67319e4f5485dbddc580bb677ab8bc3d5'],
  ['loop-stop-timeout',0xb62,0xb78,'1e84978c8fbfdf7c4a5c73f406df5efab30b120b972243c75947b8283aef301f'],
  ['loop-input-polls',0xb08,0xb1c,'0de34c763db81ebb3ea3194a4c4ff9aa3f77209917e092af42711ef7e362cbde'],
  ['primary-finalize-dirty',0x6a2,0x6ce,'de3cab5f5ae22908cb40f7830690f518531f4267ab50479a791f92f4a8116bbf'],
  ['primary-event-flags',0x73a,0x772,'2f24c3a75befc6b81592c5b9162b21595165b40369fb2c14c0990af9c6024572'],
  ['secondary-release-flags',0x81a,0x856,'4a47a5d420f60f8fb85c8a73ecdd931b29e7560b44bd9ffa52e7d4f8da860025'],
  ['measurement-store-dirty',0x404,0x41a,'71dcada1bfca9e979ce4501fca8220cbfecdb47138ad4721e10124e5e683479a'],
  ['pc15-input-gate',0x628,0x63e,'3e3b6ee8c32191bcc84cef42b36b47814dc73b3b862d50890a6ce2041e648d7a'],
  ['pc15-finalize-disarm',0x6ae,0x6b8,'354f1bc884bf67f915fdc007121e14f15e9a78280902a057f12dc0ab18b52ac7'],
  ['cmd8-rearm',0x560,0x568,'330ee64370d66012d0684d5e45fda37654b1b59505a3b539cc580478672f32bd'],
  ['sleep-entry-rearm',0x96a,0x976,'007d0310ba3b4082e2cf27d84973deccdb7b226a3dc7290406ee807942729790'],
];

// RAM literal words that bind the ranges above to the cache, mailbox and state.
const LITERALS = [[0x141c,0x2000020c],[0x1844,0x2000020c],[0x16dc,0x2000020c],
  [0x1420,0x200001fc],[0x16e0,0x200001fc],[0x17b0,0x200001fc]];

export function audit(image) {
  if (!Buffer.isBuffer(image) || image.length !== 18592 ||
      createHash('sha256').update(image).digest('hex') !== STM_SHA256)
    throw new Error('Unexpected STM32 image: exact factory RC image required');
  const verifiedRanges = verifyRanges(image, LIFECYCLE_ANCHORS);
  for (const [offset, value] of LITERALS)
    if (image.readUInt32LE(offset) !== value) throw new Error('RAM literal disagrees');
  return {imageSha256: STM_SHA256, verifiedRanges, verifiedLiterals: LITERALS.length,
    exactlyOnceDelivery: false, liveTimingVerified: false, deviceAccessed: false};
}

const isUint = (n, max) => Number.isInteger(n) && n >= 0 && n <= max;
function expect(ok, what) { if (!ok) throw new TypeError('Expected ' + what); }
// Status0 bits finalized by the PC15 path; 0xE0 (PB3) is not gated.
const PC15_MASK = 0x1e;
const copy = s => ({...s, cache: Buffer.from(s.cache), mailbox: s.mailbox && {...s.mailbox}});

// RAM fields: status0 state+0x29, status1 +0x2A, value +0x2C, armed +0x40, reasons +0x42.
// The CMD9 mute (+0x41) is not modelled: a host must not send CMD9 in normal operation.
export function createState({status0 = 0, status1 = 0, reasons = 0, value = 0,
  control = 0, dirty = false, active = false, armed = true} = {}) {
  expect([status0,status1,reasons,control].every(n => isUint(n, 0xff)) && isUint(value, 0xffff),
    'byte fields and uint16 value');
  return {status0, status1, reasons, value, control, dirty: Boolean(dirty), mailbox: null,
    pendingCmd8: false, armed: Boolean(armed), cache: Buffer.alloc(6), active: Boolean(active)};
}

function rebuild(s) {
  const data = [s.status0, s.status1, s.reasons, s.value >>> 8, s.value & 0xff];
  s.cache = Buffer.from([...data, data.reduce((sum, b) => sum ^ b, 0xff)]);
}

export function readCmd1(state) { return Buffer.from(state.cache); }

// ack true means queued only. A later request replaces an undrained one.
export function receiveCmd2(state, {modes, control}) {
  expect(Array.isArray(modes) && modes.length === 3 && modes.every(m => isUint(m, 0xff)) &&
    isUint(control, 0xff), 'three mode bytes and a control byte');
  const next = copy(state);
  if (modes.some(m => m > 6)) return {state: next, ack: false};
  next.mailbox = {modes: [...modes], control};
  return {state: next, ack: true};
}

// One mailbox: the CMD8 flag coalesces and is applied after CMD2.
export function receiveCmd8(state) {
  const next = copy(state);
  next.pendingCmd8 = true;
  return {state: next, ack: true};
}

function applyCmd2(s) {
  if (!s.mailbox) return;
  s.control = s.mailbox.control;
  s.mailbox = null;
  if ((s.control & 2) && ((s.status0 & 0xfe) || s.reasons)) {
    s.status0 &= 1;
    s.reasons = 0;
    s.control &= 0xfd;
    s.dirty = true;
  }
}

function applyMailbox(s) {
  applyCmd2(s);
  if (s.pendingCmd8) {
    s.armed = true;
    s.pendingCmd8 = false;
  }
}

// Stop: reasons and active only. status0, control, armed, dirty, cache, mailbox remain.
export function teardown(state) {
  const next = copy(state);
  next.reasons = 0;
  next.active = false;
  return next;
}

// Separate explicit step: sleep entry stops the link first, then re-arms PC15.
export function sleepEntry(state) {
  return {...teardown(state), armed: true};
}

// First half of a start. While inactive, the link is up with a zeroed cache until
// finishStart. While already active, the firmware only merges the reason.
export function beginStart(state, reason) {
  expect(isUint(reason, 0xff), 'reason byte');
  const next = copy(state);
  next.reasons |= reason;
  if (!next.active) {
    next.cache = Buffer.alloc(6);
    next.mailbox = null;
    next.pendingCmd8 = false;
  }
  return next;
}

export function finishStart(state) {
  const next = copy(state);
  if (!next.active) {
    rebuild(next); // The dirty bit is not cleared here.
    next.active = true;
  }
  return next;
}

export const start = (state, reason) => finishStart(beginStart(state, reason));

// One active main-loop pass. level: PB6 input; keepAwakeExpired: timer input;
// events: status0 bits 1-7 finalized by PC15/PB3, at most one PC15 bit per pass; value: new
// scaled ADC reading. PC15 bits are dropped while disarmed, and one disarms the input.
// Press timing, including a press held across finalization, is in stm32_rearm_audit.mjs.
export function loopPass(state, {level, keepAwakeExpired = false, events = 0, value} = {}) {
  expect(state.active, 'an active state');
  expect(isUint(events, 0xfe) && (events & 1) === 0, 'event mask within 0xFE');
  expect(((events & PC15_MASK) & ((events & PC15_MASK) - 1)) === 0, 'at most one PC15 bit');
  expect(level === undefined || typeof level === 'boolean', 'boolean level');
  expect(value === undefined || isUint(value, 0xffff), 'uint16 value');
  let next = copy(state);
  applyMailbox(next);
  if (next.dirty) {
    rebuild(next);
    next.dirty = false;
  }
  if (level !== undefined && level !== Boolean(next.status0 & 1)) {
    next.status0 ^= 1;
    next.dirty = true;
  }
  // The input polls below still run in the pass that stops the link.
  if (!(next.status0 & 1) && keepAwakeExpired) next = teardown(next);
  const produced = next.armed ? events : events & ~PC15_MASK;
  if (produced) {
    next.status0 |= produced;
    next.dirty = true;
    if (produced & PC15_MASK) next.armed = false;
  }
  if (value !== undefined) {
    next.value = value;
    next.dirty = true;
  }
  return next;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    if (process.argv.length !== 3) throw new Error('Usage: node stm32_event_lifecycle_model.mjs PRIVATE_LOCAL_SENSOR_BTN_BIN');
    console.log(JSON.stringify(audit(readFileSync(process.argv[2])), null, 2));
  } catch (error) {
    console.error('STOP:', error.message);
    process.exitCode = 2;
  }
}
