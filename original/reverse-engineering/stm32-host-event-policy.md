# Host-side button-event policy (design)

Design for a future ESPHome port, tested only against the [lifecycle model](stm32_event_lifecycle_model.mjs). Nothing was measured on hardware and nothing here changes the runtime or emits events. Code: [policy](stm32_host_event_policy.mjs), [tests](tests/test_stm32_host_event_policy.mjs). Static background: [application semantics](stm32-application-semantics.md), including the PC15 input gate.

## Interface

`step(state, input, now)` returns the new state and ordered actions. It is pure; the caller does all I/O.

| Input | Meaning |
| --- | --- |
| `cmd1` + six bytes | Reply. Ignored unless the XOR checksum holds, which rejects the all-zero start window |
| `cmd2-ack`, `cmd8-ack` | The request was queued (not applied) |
| `failure` (`cmd1`, `cmd2` or `cmd8`) | No information; a request may or may not have been queued |

| Action | Meaning |
| --- | --- |
| `candidate` | One newly seen press bit (0x02 `L`, 0x08 `SS`, 0x10 `SSS`, 0x04 `S`), not a verified event. `atStartup` marks the first valid reply of this instance |
| `send-cmd2` | Modes `[0,0,0]` (no operation), control `0x02`, plus `0x04` if periodic wake is wanted |
| `send-cmd8` | Re-arm the PC15 input |
| `rearm-unconfirmed` | All `cmd8Attempts` sends failed; PC15 may stay dead |
| `unknown-bits` | Bits 0x20/0x40/0x80 changed to set. No candidate and no clear |

CMD2 overwrites the whole control byte, so `periodicWake` must be configured explicitly. Bit 0x01 has unknown meaning and is sent as 0. Unlike stock, which selects one code by priority, every new press bit yields a candidate. There is no CMD9 action: CMD9 mutes PC15 until the link stops.

## Chosen strategy: `confirm-zero`

A reported bit stays suppressed until a valid reply shows it clear. An ACK is not trusted. The clear is requested only after a valid reply with a press bit, and repeated after `retryMs` (default 20, unmeasured) while the bits remain.

```mermaid
stateDiagram-v2
    [*] --> Start
    Start --> Unconfirmed: press bits / candidates, CMD2
    Start --> Rearm: no press bits / CMD8
    Unconfirmed --> Unconfirmed: additional bit / candidate, CMD2
    Unconfirmed --> Unconfirmed: same bits after retryMs / CMD2
    Unconfirmed --> Rearm: no press bits / CMD8
    Rearm --> Rearm: no ACK after retryMs, attempts left / CMD8
    Rearm --> Idle: CMD8 ACK
    Rearm --> Idle: last attempt failed / rearm-unconfirmed
    Rearm --> Unconfirmed: press bits / candidates, CMD2
    Idle --> Unconfirmed: press bits / candidates, CMD2
```

All other inputs leave the state unchanged apart from diagnostics and time.

## Re-arming with CMD8

Finalizing any PC15 event disarms the input. Only CMD8, sleep entry and boot re-arm it; the CMD2 clear and a link stop/start do not.

- **When.** After a valid reply confirms that the reported bits are clear, and on the first valid reply of an instance if it has no press bit. The second case covers a host restart or wake with the STM32 still disarmed: armed cannot be read, and CMD8 to an armed input does nothing. Stock waits about 1.1 s after its clear; this policy does not wait.
- **Resends.** There is no readback. An ACK ends the cycle. Without one, CMD8 is sent at most `cmd8Attempts` times (default 3), `retryMs` apart, each after another press-free reply. The bound stops endless traffic on a broken link; the price is that PC15 may stay dead.
- **What a redundant CMD8 can cause.** It sets the armed flag and nothing else, so it cannot create a duplicate. If a new event was finalized meanwhile, it re-arms before the host has read and cleared that event: a further press can then be erased by the clear, merge with the same bit, or add a second bit.
- **Stale long.** A press held while a sequence finalizes keeps its start time while the input is disarmed. If it is released before CMD8 takes effect, the next poll after re-arming measures from the old start and can report `L`. Any CMD8 can do this, not only a redundant one, and a later CMD8 (slow polling, resends) makes it more likely. It is modelled in [stm32_rearm_audit.mjs](stm32_rearm_audit.mjs), not in the lifecycle model.

## Comparison

| | `confirm-zero` | `ack-settle` (comparison only) |
| --- | --- | --- |
| Releases a reported bit | valid reply with the bit clear | that, or `settleMs` after a CMD2 ACK |
| Duplicates with NACK or lost ACK | none found | none found |
| Duplicates with stall, overwrite or stop/start | none found | found |
| Same-type press recorded before the host reads zero | lost | reported if read after `settleMs` |

The input gate removes most of the advantage of `ack-settle`: a second press is recorded before the zero read only if something re-armed early (a late first-reply or redundant CMD8, or sleep entry).

Bounded exhaustive runs, each schedule followed by a fault-free tail. "Gated" presses were ignored by the disarmed STM32 and are included in "Losses". "Disarmed" counts schedules that end with PC15 dead.

| Run | Schedules | Presses | Duplicates | Losses | Gated | Disarmed |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `confirm-zero`, no faults, `PEFH` depth 8 | 65536 | 262144 | 0 | 192190 | 181516 | 0 |
| `confirm-zero`, no faults, `PEH` depth 11 | 177147 | 649539 | 0 | 467253 | 411459 | 0 |
| `ack-settle`, no faults, `PEFH` depth 8 | 65536 | 262144 | 0 | 192142 | 181516 | 0 |
| `ack-settle`, no faults, `PEH` depth 11 | 177147 | 649539 | 0 | 463909 | 411459 | 0 |
| `confirm-zero`, all faults, depth 6 from two starts | 183268 | 282074 | 0 | 86426 | 80136 | 3211 |
| `ack-settle`, NACK and lost ACK, depth 7 from two starts | 15166 | 41145 | 0 | 21737 | 20733 | 0 |
| `ack-settle`, stall, depth 7 | 16384 | 28672 | 186 | 14469 | 13017 | 0 |
| `ack-settle`, overwrite, depth 7 | 2319 | 5375 | 122 | 3176 | 2788 | 0 |
| `ack-settle`, stop/start, depth 7 | 16384 | 28672 | 313 | 14465 | 13359 | 0 |

The disarmed endings all come from stop/start dropping an ACKed CMD8. Loss counts reflect adversarial schedules with presses as often as every loop pass. They compare strategies and are not expected field rates.

## Assumptions and counterexamples

For `confirm-zero`:

- **Host stays up until confirmation.** Violated by `E P H R P H`: a press is published, read, then the host restarts before sending the clear, and reports it again. `E P H H R H` does the same with the clear still queued. The caller should not sleep or cut power while `hasUnconfirmed` is true (it also covers a CMD8 still due). A stop that drops the request and also removes host power therefore duplicates in the next session.
- **Replies are current and uncorrupted.** XOR does not detect all errors. A corrupted reply that passes could release a bit or invent one.

For `ack-settle`, the exact timing assumption is: **every ACKed clear is drained and published before any CMD1 read taken `settleMs` or more after the ACK**, with no other CMD2 sender and no stop/start in between. Counterexamples, each giving one duplicate:

| Schedule | Violation |
| --- | --- |
| `E P H H T H` | loop stalls longer than `settleMs` |
| `E P H H O P H` | another CMD2 overwrites the queued clear |
| `E P H H D P H` | link stop and start drops the queued clear |

Symbols: `P` loop pass, `E` pass that would finalize `S`, `H` next host step (read, or send and ACK), `T` time without a pass, `O` overwrite, `D` stop and start, `R` host restart.

**Main loop period.** A period of about 1 ms is an unmeasured assumption. `confirm-zero` needs it only to choose `retryMs` and the confirming read delay. `ack-settle` depends on it for correctness; the model needs one pass, and real interrupt timing would call for at least two periods.

## Residual loss cases

**PC15 (`S`, `SS`, `SSS`, `L`)**

- Presses while disarmed are never recorded. This lasts from finalization until CMD8 is applied: a read, the clear, a confirming read and CMD8. With the current 500 ms reference polling that is on the order of a second, so read again a few loop periods after each send.
- If all CMD8 sends fail, or a stop/start drops an ACKed CMD8 without sleep entry, every later PC15 press is lost until sleep entry, boot or a new policy instance sends CMD8. No press event can start a new cycle by itself.
- A wake or first press made while the STM32 is still disarmed is lost, even though the first reply then re-arms.
- A press held across finalization can be reported with the wrong type (stale long).
- Only after an early re-arm: a press can be erased by a queued or retried clear, merge with the same bit, or look stale and be suppressed (`confirm-zero`).
- A host restart can lose a candidate not yet handed downstream. An STM32 reset removes unread bits.

**PB3 (0x20/0x40/0x80) and reason flags** are not gated, so the earlier races remain: the non-selective clear erases whatever arrived after the CMD1 snapshot, and repeated events of one kind merge. The policy reports neither; a port that wants them needs its own handling before the clear.

## Wake and first press

Nothing is discarded as a startup baseline, so a press latent at wake is reported. The first reply may show only level or reason bits because the press is not finalized yet; keep polling. `hasUnconfirmed == false` does not mean that no press is pending. An `atStartup` candidate may also be an old bit that was never cleared: the policy cannot tell, and the consumer must decide whether to accept that possible repeat.

## Dependencies

- **CMD8/CMD9 gate:** resolved statically in [application semantics](stm32-application-semantics.md) (`stm32_rearm_audit.mjs`) and included above. PC15 is sampled only when armed; CMD8 is applied at the mailbox drain after CMD2; CMD9 must not be sent during normal operation. Not verified on hardware.
- **Single CMD2 owner.** LED control must share the sender so that it neither overwrites a clear nor changes control bit 0x04. When LEDs are driven, the clear should repeat the desired modes; whether mode 0 leaves a running blink pattern stopped is not established.
- **Keep-awake (CMD4)** and CMD3 press thresholds are the caller's responsibility.
