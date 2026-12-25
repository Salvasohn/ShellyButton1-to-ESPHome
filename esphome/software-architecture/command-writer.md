# STM32 command writer (design)

A pure, host-tested layer for CMD2, CMD3, CMD4 and CMD8. It is **not connected** to the ESPHome component and nothing here has been verified on hardware. Code: [command writer](../reference/components/shbtn2_stm32/shbtn2_stm32_command_writer.h), [tests](../reference/tests/test_stm32_command_writer.cpp). Evidence: [application semantics](../../original/reverse-engineering/stm32-application-semantics.md), [host event policy](../../original/reverse-engineering/stm32-host-event-policy.md).

## Layers

```mermaid
flowchart TB
    APP[Future caller - not implemented] --> W[CommandWriter - enable, permissions, version, spacing, relock]
    W --> RC[ReadOnlyClient - CMD5]
    W --> WT[StockWriterByteTransport - CMD2/3/4/8 filter, ACK/NACK]
    RC --> RT[StockReadOnlyByteTransport - CMD1/CMD5 only]
    RT --> B[ByteBus]
    WT --> B
```

The read-only transport and client are unchanged and still cannot send a writing command. There is no CMD6, CMD7, CMD9 or updater path.

## Gates

| Gate | Rule |
| --- | --- |
| Enable | Disabled by default; a disabled writer produces no bus traffic |
| `event_ack` | CMD2 and CMD8 |
| `config` | CMD3; also non-zero CMD2 pattern modes |
| `power` | CMD4; also CMD2 control bit 0x04 |
| `immediate_teardown` | Additionally required for CMD4(0) |
| Arguments | Modes 0–6, control bits 0x02/0x04 only, non-zero CMD3 press durations |
| Version | A valid CMD5 reply with version 8 read by this writer |
| Spacing | 500 ms by default between bus attempts, version reads included; `set_spacing_ms()` is for a single bus owner such as the [session controller](session-controller.md) |
| Relock | Any failed attempt, `set_enabled` or `relock()` requires a new version read |

Nothing is resent. `queued()` means ACK (and for CMD4 an exact echo), not applied. After `kTransport`, `kAckTimeout`, `kChecksum` or `kBadEcho` the request may have been queued.

## Intended sequence

1. After an STM32 reset: `relock()`, CMD5, CMD3, and CMD1 to read status. CMD3 thresholds are zero until sent.
2. After a CMD1 reply with press bits: CMD2 clear (keep the wanted modes and bit 0x04), confirm with CMD1 that the bits are clear, then CMD8.
3. While awake: renew CMD4 well before expiry.
4. CMD4(0) only for an intentional sleep, after events are drained and re-armed.

CMD1 stays with the read-only path. A caller must still provide: the bus session (`GpioByteBus` needs one), a single owner of spacing and relock across probe and writer, and the sequencing above.

The 500 ms default is inherited from the manual probe. It is much slower than the 20 ms `retryMs` of the host event policy and widens the window in which presses are lost. The [session controller](session-controller.md) replaces it with one shared, unmeasured minimum gap.

## Power open questions

- Static analysis suggests PA1 goes low at teardown. If PA1 supplies the ESP (assumed), firmware must send CMD4 early after every start and before any OTA, or power can be cut after roughly the default 180. A CMD4 echo does not prove it was applied. Never send CMD4(0) during an update. See [outputs at teardown](../../original/reverse-engineering/stm32-application-semantics.md).
- STM32 handlers do not check payload lengths; the fixed encoders are the only protection. This layer does not implement the stock 24 x `AA` resynchronization after a partial frame.
- Whether CMD4 counts in seconds; the tick scale (272) differs from the one used elsewhere (289) and no clock is measured.
- What teardown does physically: power removal, sleep or neither. The latch and wake circuit are unknown.
- Behaviour while status bit 0 (PB6, function unknown) is set; static code then skips the timeout teardown.
- Whether CMD3 values survive Stop mode, and what control bit 0x04 costs in battery life.
- How CMD4 renewal interacts with OTA and with a host crash or restart.

## Required hardware verification before activation

Use a recoverable unit with a documented restore path and owner approval.

- Wiring, SPI timing and CS behaviour with a logic trace; CMD5 returns 8.
- Framing of requests with a payload: the position of the 50 µs waits around payload and XOR is inferred, not captured.
- ACK/NACK behaviour and the CMD4 echo; effect of a lost or repeated request.
- CMD3 thresholds against real presses; CMD2 clear timing and CMD8 re-arm.
- LED outputs for each CMD2 mode and control bit effects.
- CMD4 duration, expiry behaviour, CMD4(0) and every wake source, with current measurements.
