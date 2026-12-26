# STM32 session controller (design)

A pure, host-tested application layer that is the single owner of bus scheduling. It is **not connected** to the ESPHome component; it has no GPIO, timer or Home Assistant code and nothing here has been verified on hardware. Code: [session](../reference/components/shbtn2_stm32/shbtn2_stm32_session.h), [tests](../reference/tests/test_stm32_session.cpp). Built on the [command writer](command-writer.md); event handling ports the `confirm-zero` strategy of the [host event policy](../../original/reverse-engineering/stm32-host-event-policy.md).

## Interface

`tick(now_ms)` performs at most one transaction and returns the action, its outcome, up to four candidates and diagnostics (`new_unknown_bits`, `rearm_unconfirmed`, `version_mismatch`). A candidate is a newly seen status bit, **not a verified press**; `at_startup` marks the first valid reply of a run. It must be handed off before the next tick, which may send the clear.

Disabled by default. Enabling starts a new run and forgets event state, so a bit that is still latched is reported again. `relock()` is for a STM32 reset known to the caller. `has_unconfirmed()` should block sleep while true.

## Sequence

```mermaid
sequenceDiagram
    participant S as Session
    participant T as STM32
    S->>T: CMD5 version (must be 8)
    S->>T: CMD4 keep-awake
    S->>T: CMD3 timing
    loop polling
        S->>T: CMD1
        T-->>S: cached status
    end
    Note over S,T: first press-free reply of a run: CMD8
    S->>T: CMD1
    T-->>S: press bits (candidates returned)
    S->>T: CMD2 modes 0, control 0x02 (+0x04)
    S->>T: CMD1 confirm
    T-->>S: press bits clear
    S->>T: CMD8 re-arm
```

## Schedule

Each tick takes the first matching row, after at least `min_gap_ms` since the previous transaction.

| Priority | Condition | Action |
| ---: | --- | --- |
| 1 | keep-awake due (start, relock, or renew interval) and not in its retry delay | CMD5 if locked, else CMD4 |
| 2 | failure backoff active | nothing |
| 3 | locked | CMD5 |
| 4 | CMD3 not yet sent since the last relock | CMD3 |
| 5 | clear requested | CMD2 |
| 6 | re-arm requested | CMD8 |
| 7 | after a CMD2 or CMD8, or poll interval elapsed | CMD1 |

| Setting | Default | Clamp |
| --- | --- | --- |
| `min_gap_ms`, shared by all transactions, **unmeasured** | 20 | 1–1000 |
| `poll_interval_ms` | 50 | |
| `retry_ms` (CMD2, CMD8) | 20 | |
| `cmd8_attempts` | 3 | at least 1 |
| `keep_awake_value` | 360 | at least 180, so never CMD4(0) |
| `keep_awake_renew_ms` | 60 s | at most 60 s |
| `keep_awake_retry_ms` | 500 | at most 5000 |
| backoff, doubling | 100 to 2000 | maximum at most 10 s |
| CMD3 period / multi-press / long-press | 0 / 600 / 800, **unverified** | writer rejects zero durations |

`periodic_wake` has no default.

## Failures

Any NACK, lost ACK, transport fault, bad checksum (including the all-zero start window) or wrong version relocks: CMD5, CMD4 and CMD3 are due again and unsent CMD2/CMD8 requests are dropped. Nothing is resent blindly; the next valid CMD1 decides. An unsent CMD8 does not use up an attempt.

Backoff delays everything except a due keep-awake, which has its own shorter retry delay. The backoff resets after eight consecutive successful transactions.

## Permissions

Passed through to `CommandWriter`.

| Missing | Effect |
| --- | --- |
| `power` | No CMD4: the ESP may lose power. With `periodic_wake`, also no CMD2, because it would drop bit 0x04 |
| `event_ack` | No CMD2, no CMD8 |
| `config` | No CMD3. Thresholds may be zero, which reports short presses as long |

Without a clear, each bit is reported once and stays suppressed until a reply shows it clear; later presses of that type are invisible and `has_unconfirmed()` stays true. CMD1 polling continues. A CMD3 rejected for its arguments is reported once and skipped.

## Assumptions

- The default keep-awake of about 180 nominal units (roughly two to four minutes) may cut ESP power, and the CMD4 unit is about a second. Both unmeasured.
- The caller ticks often and monotonically in `uint32` milliseconds; wraparound is handled.
- Replies are current, and a 20 ms gap is enough for the STM32 to apply a queued request. If not, the clear is repeated.
- The residual loss cases of the host event policy apply unchanged.

The test mock models cached CMD1, the queued clear, the PC15 gate and a keep-awake deadline. It encodes the static reading, so it cannot confirm it.

## Not handled

- Bus acquisition (`ScopedBusSession`) and arbitration with `ManualProbe`: only one of them may use the bus.
- A persistently failing CMD3 keeps relocking, so CMD1 is never reached; keep-awake continues.
- Intentional sleep, CMD4(0), CMD9, LED modes, PB3 and reason flags. A CMD2 clear also erases those unread.
- OTA, a blocked loop or a host crash: nothing renews CMD4 unless `tick()` runs.
- A stuck or recovering parser: no `AA` resynchronization and no STM32 reset.

## Application use

The `shbtn2_button` component drives the session. Additions: pattern requests (CMD2 without clear), shutdown by CMD4(0) after pending CMD2/CMD8, a changeable CMD4 value for blocking work, and clearing of second-input bits. Where this file says the session is not connected to a component, this section supersedes it.
