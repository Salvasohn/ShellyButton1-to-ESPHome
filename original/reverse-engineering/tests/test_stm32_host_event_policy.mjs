// SPDX-License-Identifier: MIT
// Synthetic input only: the policy is run against the pure lifecycle model.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createState, readCmd1, receiveCmd2, loopPass, teardown, beginStart, finishStart,
  start, receiveCmd8, sleepEntry } from '../stm32_event_lifecycle_model.mjs';
import { createPolicy, step, isValidReply, hasUnconfirmed, PRESS_MASK,
  STRATEGIES } from '../stm32_host_event_policy.mjs';

const S = 0x04, L = 0x02;
const policy = (extra = {}) => createPolicy({periodicWake: false, ...extra});
const reply = (flags, reasons = 0) => {
  const data = [flags, 0, reasons, 0, 0];
  return Buffer.from([...data, data.reduce((x, b) => x ^ b, 0xff)]);
};
const started = () => start(createState(), 0x20);
const published = events => loopPass(loopPass(started(), {events}), {});

const read = (host, bytes, now) => step(host, {type: 'cmd1', reply: bytes}, now);
const codes = actions => actions.filter(a => a.type === 'candidate').map(a => a.apiCode);
const clears = actions => actions.filter(a => a.type === 'send-cmd2');
const types = actions => actions.map(a => a.type);

test('press mask matches the stock selector', () => assert.equal(PRESS_MASK, 0x1e));

test('clear preserves periodic wake, sends no-op modes, follows the candidate', () => {
  for (const [periodicWake, control] of [[false, 0x02], [true, 0x06]]) {
    const {actions} = read(policy({periodicWake}), reply(S), 0);
    assert.deepEqual(actions.map(a => a.type), ['candidate', 'send-cmd2']);
    assert.deepEqual(actions[1], {type: 'send-cmd2', modes: [0,0,0], control});
  }
  assert.throws(() => createPolicy(), /periodicWake/);
});

test('invalid replies and failures change nothing but time', () => {
  const host = read(policy(), reply(S), 0).state;
  const window = readCmd1(beginStart(teardown(published(S)), 0x01));
  const corrupt = reply(0);
  corrupt[5] ^= 1;
  for (const input of [{type: 'cmd1', reply: window}, {type: 'cmd1', reply: corrupt},
    {type: 'cmd1', reply: Buffer.alloc(6, 0xff)}, {type: 'cmd1', reply: reply(0).subarray(0, 5)},
    {type: 'failure', command: 'cmd1'}, {type: 'failure', command: 'cmd2'}]) {
    const {state, actions} = step(host, input, 100);
    assert.deepEqual(actions, []);
    assert.deepEqual({...state, now: 0}, {...host, now: 0});
  }
  assert.deepEqual(step(host, {type: 'failure', command: 'cmd8'}, 100).actions, []);
  assert.equal(isValidReply(window), false);
  assert.throws(() => step(read(host, reply(S), 5).state, {type: 'cmd2-ack'}, 4), /monotonic/);
});

test('stale duplicate after ACK is suppressed, then confirmed clear', () => {
  let stm = published(S);
  let {state: host, actions} = read(policy(), readCmd1(stm), 0);
  assert.deepEqual(codes(actions), ['S']);
  stm = receiveCmd2(stm, clears(actions)[0]).state;
  host = step(host, {type: 'cmd2-ack'}, 0).state;
  ({state: host, actions} = read(host, readCmd1(stm), 1)); // cache not yet rebuilt
  assert.deepEqual(actions, []);
  stm = loopPass(stm);
  ({state: host, actions} = read(host, readCmd1(stm), 2));
  assert.deepEqual([types(actions), hasUnconfirmed(host)], [['send-cmd8'], true]);
  stm = receiveCmd8(stm).state;
  host = step(host, {type: 'cmd8-ack'}, 2).state;
  assert.equal(hasUnconfirmed(host), false);
  stm = loopPass(loopPass(stm, {events: S}));
  assert.deepEqual(codes(read(host, readCmd1(stm), 3).actions), ['S']);
});

test('NACK, lost ACK and overwritten request: paced retry without a second candidate', () => {
  for (const fault of ['nack', 'lost-ack', 'overwritten']) {
    let stm = published(S);
    let {state: host, actions} = read(policy(), readCmd1(stm), 0);
    if (fault !== 'nack') stm = receiveCmd2(stm, clears(actions)[0]).state;
    if (fault === 'overwritten') stm = receiveCmd2(stm, {modes: [1,0,0], control: 0}).state;
    host = step(host, fault === 'overwritten' ? {type: 'cmd2-ack'} :
      {type: 'failure', command: 'cmd2'}, 0).state;
    stm = loopPass(stm);
    ({state: host, actions} = read(host, readCmd1(stm), 19));
    assert.deepEqual(types(actions), fault === 'lost-ack' ? ['send-cmd8'] : [], fault);
    ({state: host, actions} = read(host, readCmd1(stm), 20));
    assert.deepEqual(types(actions), fault === 'lost-ack' ? [] : ['send-cmd2'], fault);
  }
});

test('a different new flag is reported while the old one is unconfirmed', () => {
  const host = read(policy(), reply(S), 0).state;
  const {actions} = read(host, reply(S | L), 1);
  assert.deepEqual(codes(actions), ['L']);
  assert.equal(clears(actions).length, 1);
  assert.deepEqual(codes(read(policy(), reply(PRESS_MASK), 0).actions), ['L','SS','SSS','S']);
});

test('CMD8 follows only a confirmed clear; failures are resent a bounded number of times', () => {
  let {state: host, actions} = read(policy({retryMs: 5}), reply(S), 0);
  assert.deepEqual(types(actions), ['candidate', 'send-cmd2']); // no CMD8 while the bit is set
  const sent = [];
  for (let now = 1; now <= 40; now++) {
    ({state: host, actions} = read(host, reply(0), now));
    if (!actions.length) continue;
    assert.deepEqual(types(actions), ['send-cmd8']);
    sent.push(now);
    ({state: host, actions} = step(host, {type: 'failure', command: 'cmd8'}, now));
    assert.deepEqual(types(actions), sent.length === 3 ? ['rearm-unconfirmed'] : []);
  }
  assert.deepEqual([sent, hasUnconfirmed(host)], [[1, 6, 11], false]);
  // An ACK ends the cycle; the next confirmed clear starts a new one.
  ({state: host} = read(host, reply(S), 41));
  ({state: host, actions} = read(host, reply(0), 42));
  assert.deepEqual(types(actions), ['send-cmd8']);
  host = step(host, {type: 'cmd8-ack'}, 42).state;
  assert.deepEqual(read(host, reply(0), 100).actions, []);
  assert.throws(() => policy({cmd8Attempts: 0}), /cmd8Attempts/);
});

test('host restart or wake with a disarmed STM32: the first press-free reply re-arms', () => {
  let stm = published(S);
  stm = loopPass(receiveCmd2(stm, {modes: [0,0,0], control: 2}).state);
  assert.equal(stm.armed, false); // cleared, but the previous host died before CMD8
  let {actions} = read(policy(), readCmd1(stm), 0);
  assert.deepEqual(types(actions), ['send-cmd8']);
  stm = loopPass(loopPass(receiveCmd8(stm).state, {events: S}));
  assert.equal(stm.status0, S);
  // A leftover bit is reported and cleared first, then re-armed.
  let host;
  ({state: host, actions} = read(policy(), readCmd1(published(S)), 0));
  assert.deepEqual(types(actions), ['candidate', 'send-cmd2']);
  assert.deepEqual(types(read(host, reply(0), 1).actions), ['send-cmd8']);
});

test('press latent at wake is reported once; no clear before it is finalized', () => {
  // First wake press: the link is up before the press sequence is finalized.
  let stm = start(createState(), 0x01);
  let {state: host, actions} = read(policy(), readCmd1(stm), 0);
  assert.deepEqual(types(actions), ['send-cmd8']); // reasons alone never trigger a clear
  stm = loopPass(loopPass(receiveCmd8(stm).state, {events: S}));
  assert.deepEqual(codes(read(host, readCmd1(stm), 1).actions), ['S']);
  // Already finalized before the first read: reported, marked as found at startup.
  const first = read(policy(), readCmd1(published(S)), 0).actions[0];
  assert.deepEqual([first.apiCode, first.atStartup], ['S', true]);
  assert.equal(read(host, reply(S), 2).actions[0].atStartup, false);
});

test('unknown bits are diagnosed once, never cleared or reported as a press', () => {
  let {state: host, actions} = read(policy(), reply(0xe1), 0);
  assert.deepEqual(actions, [{type: 'unknown-bits', bits: 0xe0}, {type: 'send-cmd8'}]);
  host = step(host, {type: 'cmd8-ack'}, 0).state;
  ({state: host, actions} = read(host, reply(0xe1), 100));
  assert.deepEqual(actions, []);
  assert.equal(hasUnconfirmed(host), false);
});

// ---- Bounded exhaustive interleaving ----
// Symbols: P loop pass; E/F pass whose PC15 poll would finalize S/L; H next host
// step (pending CMD2 or CMD8 send, else CMD1 read); N send lost; A queued but ACK
// lost; O foreign CMD2 overwrites a queued request; D link stop and start (drops
// queued requests); Z sleep entry and start (also re-arms); T time passes without
// a loop pass; R host loses its state. One time unit is one loop pass, so
// settleMs=1 means "one pass after the ACK".
const BITS = [L, S];
const empty = () => ({[L]: [], [S]: []});

function world(strategy) {
  return {stm: started(), host: policy({strategy, retryMs: 2, settleMs: 1}), send: null, now: 0,
    // Ground truth: press ids held in status0 and in the published cache.
    status: empty(), cache: empty(), delivered: new Set(),
    presses: 0, gated: 0, candidates: 0, duplicates: 0};
}

function pass(w, events = 0) {
  const s = w.stm;
  const clears = s.mailbox && (s.mailbox.control & 2) && ((s.status0 & 0xfe) || s.reasons);
  const status = clears ? empty() : {...w.status};
  const cache = clears || s.dirty ? {...status} : w.cache;
  let {presses, gated} = w;
  if (events) {
    ++presses;
    if (s.armed || s.pendingCmd8) status[events] = [...status[events], presses];
    else gated++; // the STM32 never records it
  }
  return {...w, stm: loopPass(s, {events}), status, cache, presses, gated, now: w.now + 1};
}

function apply(w, input, hostState = w.host) {
  const {state, actions} = step(hostState, input, w.now);
  let {candidates, duplicates, delivered, send} = w;
  for (const action of actions) {
    if (action.type === 'send-cmd2' || action.type === 'send-cmd8') send = action;
    if (action.type !== 'candidate') continue;
    candidates++;
    const ids = w.cache[action.flag];
    assert.ok(ids.length > 0, 'candidate without a press');
    if (ids.every(id => delivered.has(id))) duplicates++;
    else delivered = new Set([...delivered, ...ids]);
  }
  return {...w, host: state, send, candidates, duplicates, delivered};
}

const isCmd8 = send => send.type === 'send-cmd8';
const queue = w => (isCmd8(w.send) ? receiveCmd8(w.stm) : receiveCmd2(w.stm, w.send));
// A fresh start rebuilds the cache from status0, which survives the stop.
const restart = (w, stopped) => ({...w, stm: finishStart(beginStart(stopped, 0x40)),
  cache: {...w.status}});

// Returns null if the symbol is not applicable in this world.
function move(w, symbol) {
  switch (symbol) {
    case 'P': return pass(w);
    case 'E': return pass(w, S);
    case 'F': return pass(w, L);
    case 'T': return {...w, now: w.now + 1};
    case 'H': {
      if (!w.send) return apply(w, {type: 'cmd1', reply: readCmd1(w.stm)});
      const {state, ack} = queue(w);
      assert.equal(ack, true);
      return apply({...w, stm: state, send: null},
        {type: isCmd8(w.send) ? 'cmd8-ack' : 'cmd2-ack'});
    }
    case 'N': case 'A': {
      if (!w.send) return null;
      const stm = symbol === 'A' ? queue(w).state : w.stm;
      return apply({...w, stm, send: null},
        {type: 'failure', command: isCmd8(w.send) ? 'cmd8' : 'cmd2'});
    }
    case 'O': return w.stm.mailbox ?
      {...w, stm: receiveCmd2(w.stm, {modes: [0,0,0], control: 0}).state} : null;
    case 'D': return restart(w, teardown(w.stm));
    case 'Z': return restart(w, sleepEntry(w.stm));
    case 'R': return {...w, send: null,
      host: {...policy(w.host.config), now: w.now}};
    default: throw new Error('unknown symbol ' + symbol);
  }
}

const moves = (w, schedule) => [...schedule].reduce((next, symbol) => move(next, symbol), w);

// Fault-free fair tail so that every schedule ends quiescent.
function settle(w) {
  w = moves(w, 'HPHPHHPPHHPPHHPPHHPPH');
  assert.equal(w.send, null);
  assert.equal(w.stm.status0 & 0xfe, 0);
  return w;
}

// All unreported presses, including those the disarmed STM32 ignored.
const lossesOf = w => w.presses - (w.candidates - w.duplicates);

// Every word over the alphabet of the given depth, after each prefix.
function explore(strategy, alphabet, depth, prefixes = ['']) {
  const total = {schedules: 0, presses: 0, duplicates: 0, losses: 0, gated: 0, disarmed: 0,
    witness: null};
  const walk = (w, path, left) => {
    if (!left) {
      const end = settle(w);
      total.schedules++;
      total.presses += end.presses;
      total.duplicates += end.duplicates;
      total.losses += lossesOf(end);
      total.gated += end.gated;
      if (!end.stm.armed) total.disarmed++;
      if (end.duplicates && !total.witness) total.witness = path;
      return;
    }
    for (const symbol of alphabet) {
      const next = move(w, symbol);
      if (next) walk(next, path + symbol, left - 1);
    }
  };
  for (const prefix of prefixes) walk(moves(world(strategy), prefix), prefix, depth);
  return total;
}

const run = (strategy, schedule) => {
  const end = settle(moves(world(strategy), schedule));
  return {presses: end.presses, duplicates: end.duplicates, losses: lossesOf(end)};
};
const report = (t, label, r) => t.diagnostic(`${label}: schedules=${r.schedules} ` +
  `presses=${r.presses} duplicates=${r.duplicates} losses=${r.losses} ` +
  `gated=${r.gated} endsDisarmed=${r.disarmed}`);
// From the start, and with the first CMD8 of a full cycle about to be sent.
const CYCLE = ['', 'EPHHPH'];

test('exhaustive, no faults: no duplicate, always re-armed; only gated or merged losses', t => {
  for (const strategy of STRATEGIES) {
    const short = explore(strategy, 'PEFH', 8);
    const long = explore(strategy, 'PEH', 11);
    report(t, `${strategy} PEFH`, short);
    report(t, `${strategy} PEH`, long);
    for (const r of [short, long]) {
      assert.equal(r.duplicates, 0);
      assert.equal(r.disarmed, 0);
      assert.ok(r.gated > 0 && r.losses >= r.gated);
    }
  }
});

test('exhaustive with faults, stop/start, sleep and stalls: confirm-zero never duplicates', t => {
  const confirm = explore('confirm-zero', 'PEHNAODZT', 6, CYCLE);
  report(t, 'confirm-zero', confirm);
  assert.equal(confirm.duplicates, 0);
  assert.ok(confirm.losses > 0);
});

test('exhaustive: ack-settle is safe for NACK and lost ACK only', t => {
  const safe = explore('ack-settle', 'PEHNA', 7, CYCLE);
  report(t, 'ack-settle NACK/lost-ACK', safe);
  assert.equal(safe.duplicates, 0);
  for (const fault of 'TOD') {
    const broken = explore('ack-settle', 'PEH' + fault, 7);
    report(t, `ack-settle with ${fault} (witness ${broken.witness})`, broken);
    assert.ok(broken.duplicates > 0, fault);
  }
});

test('counterexamples for ack-settle: stall, overwrite, dropped request', () => {
  // Read and send S, then the ACKed request is not published before the next read.
  for (const schedule of ['EPHHTH', 'EPHHOPH', 'EPHHDPH']) {
    assert.equal(run('ack-settle', schedule).duplicates, 1, schedule);
    assert.equal(run('confirm-zero', schedule).duplicates, 0, schedule);
  }
});

test('PC15 presses between finalization and the CMD8 drain are not produced', () => {
  for (const strategy of STRATEGIES) {
    // Before the read, while the clear is queued, and before CMD8 is sent.
    for (const schedule of ['EEPH', 'EPHFHPH', 'EPHHEPH', 'EPHHPHEPH'])
      assert.deepEqual(run(strategy, schedule),
        {presses: 2, duplicates: 0, losses: 1}, strategy + ' ' + schedule);
    // CMD8 is drained before the inputs are sampled in the same pass.
    assert.equal(run(strategy, 'EPHHPHHEPH').losses, 0, strategy);
  }
});

test('a redundant CMD8 re-arms before the next event is read: same type merges', () => {
  // Lost ACK, then the resend is drained after a new event was already recorded.
  assert.deepEqual(run('confirm-zero', 'EPHHPHAPPHEHE'), {presses: 3, duplicates: 0, losses: 1});
});

test('all CMD8 sends lost: PC15 stays dead until sleep entry or a new host instance', () => {
  const stuck = moves(world('confirm-zero'), 'EPHHPHNPPHNPPHNPPHEPH');
  assert.deepEqual([stuck.stm.armed, stuck.gated, stuck.send], [false, 1, null]);
  for (const recovery of ['ZPEPH', 'RHHPEPH']) {
    const w = moves(stuck, recovery);
    assert.deepEqual([w.gated, w.candidates], [1, 2], recovery);
  }
});

test('counterexample for confirm-zero: host state lost before the zero read', () => {
  // Restart after reading but before the clear is sent or published.
  for (const schedule of ['EPHRPH', 'EPHHRH']) {
    const result = run('confirm-zero', schedule);
    assert.deepEqual([result.presses, result.duplicates], [1, 1], schedule);
  }
  // Restart after the clear was published is harmless.
  assert.equal(run('confirm-zero', 'EPHHPRH').duplicates, 0);
});
