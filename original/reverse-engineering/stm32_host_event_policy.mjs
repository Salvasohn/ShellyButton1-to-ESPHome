// SPDX-License-Identifier: MIT
// Design model of the host side of the CMD1/CMD2/CMD8 button-event handling. Pure and
// deterministic: no SPI, timers, Home Assistant events or device access. The
// caller supplies transport results and monotonic time and performs the actions.
import { selectStockEvent } from './esp_event_consumer_audit.mjs';

// confirm-zero (chosen): a reported bit stays suppressed until a valid reply
// shows it clear. ack-settle (comparison only): a CMD2 ACK plus settleMs also
// releases it, which is safe only if the ACKed clear is published by then.
// CMD8 re-arms PC15 and is sent only after a valid reply shows the press bits
// clear, or on the first such reply of an instance (the STM32 may be disarmed
// and armed cannot be read). CMD9 mutes PC15 and is never sent.
export const STRATEGIES = Object.freeze(['confirm-zero', 'ack-settle']);
// Byte 0 bits the stock selector maps to an API code (0x1E).
export const PRESS_MASK = [1,2,4,8,16,32,64,128]
  .reduce((mask, bit) => selectStockEvent(bit) ? mask | bit : mask, 0);
const LEVEL_MASK = 0x01;
const CONTROL_CLEAR = 0x02;
const CONTROL_PERIODIC_WAKE = 0x04;

function expect(ok, what) { if (!ok) throw new TypeError('Expected ' + what); }
const isTime = n => Number.isFinite(n) && n >= 0;

// periodicWake has no default: every CMD2 overwrites the whole control byte.
export function createPolicy({periodicWake, strategy = 'confirm-zero', retryMs = 20,
  settleMs = 10, cmd8Attempts = 3} = {}) {
  expect(typeof periodicWake === 'boolean', 'boolean periodicWake');
  expect(STRATEGIES.includes(strategy), 'known strategy');
  expect(isTime(retryMs) && isTime(settleMs), 'non-negative retryMs and settleMs');
  expect(Number.isInteger(cmd8Attempts) && cmd8Attempts >= 1, 'positive cmd8Attempts');
  return {
    config: Object.freeze({periodicWake, strategy, retryMs, settleMs, cmd8Attempts}),
    latched: 0,       // press bits already reported and not yet confirmed clear
    unknown: 0,       // unmapped bits in the last valid reply
    sentAt: null,     // last clear request
    ackedAt: null,    // ACK of that request, if received
    rearmLeft: 0,     // CMD8 sends still allowed until one is ACKed
    rearmAt: null,    // last CMD8 of the current cycle
    synced: false,    // a valid reply has been seen by this instance
    now: 0,
  };
}

export function isValidReply(reply) {
  return reply instanceof Uint8Array && reply.length === 6 &&
    reply.reduce((x, b) => x ^ b, 0) === 0xff;
}

// True while a reported bit has not been seen clear or a CMD8 is still due; the
// host should stay up. False does not mean that no press is pending: an
// unfinalized press is invisible in byte 0.
export const hasUnconfirmed = state => state.latched !== 0 || state.rearmLeft > 0;

function clearRequest({periodicWake}) {
  return {type: 'send-cmd2', modes: [0,0,0],
    control: CONTROL_CLEAR | (periodicWake ? CONTROL_PERIODIC_WAKE : 0)};
}

// input: {type:'cmd1', reply} | {type:'cmd2-ack'} | {type:'cmd8-ack'} |
//        {type:'failure', command:'cmd1'|'cmd2'|'cmd8'}   (NACK or unknown outcome)
// Actions are ordered: hand off candidates before sending the clear.
export function step(state, input, now) {
  expect(isTime(now) && now >= state.now, 'monotonic time');
  const next = {...state, now};
  const actions = [];
  const done = () => ({state: next, actions});

  if (input?.type === 'failure') {
    expect(['cmd1', 'cmd2', 'cmd8'].includes(input.command), 'failed command');
    if (input.command === 'cmd8' && next.rearmAt !== null && next.rearmLeft === 0) {
      actions.push({type: 'rearm-unconfirmed'}); // the last allowed send failed
      next.rearmAt = null;
    }
    return done(); // nothing is assumed; the next valid reply decides
  }
  if (input?.type === 'cmd2-ack') {
    if (next.sentAt !== null) next.ackedAt = now; // queued only, not applied
    return done();
  }
  if (input?.type === 'cmd8-ack') {
    if (next.rearmAt !== null) {
      next.rearmLeft = 0; // queued; there is no readback
      next.rearmAt = null;
    }
    return done();
  }
  expect(input?.type === 'cmd1', 'known input type');
  if (!isValidReply(input.reply)) return done(); // includes the all-zero start window

  const {strategy, retryMs, settleMs, cmd8Attempts} = next.config;
  const flags = input.reply[0];
  const press = flags & PRESS_MASK;
  const unknown = flags & ~(PRESS_MASK | LEVEL_MASK) & 0xff;
  if (unknown & ~next.unknown) actions.push({type: 'unknown-bits', bits: unknown});
  next.unknown = unknown;

  if (strategy === 'ack-settle' && next.ackedAt !== null && now - next.ackedAt >= settleMs) {
    next.latched = 0;
    next.sentAt = next.ackedAt = null;
  }
  const fresh = press & ~next.latched;
  for (let rest = fresh, event; (event = selectStockEvent(rest)); rest &= ~event.mask)
    actions.push({type: 'candidate', flag: event.mask, apiCode: event.apiCode,
      atStartup: !next.synced});
  next.synced = true;
  next.latched = press;

  if (!press) {
    next.sentAt = next.ackedAt = null;
    if (state.latched || !state.synced) {
      next.rearmLeft = cmd8Attempts;
      next.rearmAt = null;
    }
    if (next.rearmLeft && (next.rearmAt === null || now - next.rearmAt >= retryMs)) {
      actions.push({type: 'send-cmd8'});
      next.rearmLeft--;
      next.rearmAt = now;
    }
    return done();
  }
  // A new event shows the input was armed; CMD8 follows its own confirmation.
  next.rearmLeft = 0;
  next.rearmAt = null;
  if (fresh || next.sentAt === null || now - next.sentAt >= retryMs) {
    // Never requested blindly: the clear is not selective.
    actions.push(clearRequest(next.config));
    next.sentAt = now;
    next.ackedAt = null;
  }
  return done();
}
