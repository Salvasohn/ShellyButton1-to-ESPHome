# STM32 application semantics

Static analysis of exactly these two images. Nothing on this page has been measured on hardware, and no offset may be applied to another build.

| Image | Bytes | SHA-256 |
| --- | ---: | --- |
| `sensor-btn.bin` (extracted STM32 firmware) | 18592 | `54442844ae74a51dc9d4371a3c2b40d1cbb8e32ff57e3e22a211a9743835c7a6` |
| `wifi-button2.bin` (stock ESP8266 application) | 571408 | `dead9a7fa0fe647818f786f828060130f87fd2d5c527a32eb8823859cda0cfc2` |

Offsets starting `0x402` are ESP linked addresses; other code addresses are STM32 image offsets. `state+N` is an offset into an STM32 firmware structure, not an MCU register.

## Audits and their limits

| Area | Audit | Anchored ranges | Synthetic tests |
| --- | --- | ---: | ---: |
| CMD1 cache, events, CMD2 clear | [stm32_cmd1_audit.mjs](stm32_cmd1_audit.mjs) | 13 | 4 |
| CMD2 patterns, CMD3 timing | [stm32_patterns_audit.mjs](stm32_patterns_audit.mjs) | 18 | 3 |
| CMD4 keep-awake, CMD6 | [stm32_power_cmd_audit.mjs](stm32_power_cmd_audit.mjs) | 14 STM + 8 ESP | 4 |
| Stock event consumer | [esp_event_consumer_audit.mjs](esp_event_consumer_audit.mjs) | 9 | 3 |
| PC15 gate, CMD8/CMD9, stock sequence | [stm32_rearm_audit.mjs](stm32_rearm_audit.mjs) | 73 STM + 49 ESP, 8 caller sets | 16 |
| Event lifecycle model | [stm32_event_lifecycle_model.mjs](stm32_event_lifecycle_model.mjs) | 33 + 6 RAM literals | 16 |

An audit verifies that hash-bound instruction ranges are unchanged and that pure models behave as written. It does **not** prove that the interpretation of those instructions is correct. Ranges are not necessarily distinct between audits.

```sh
node original/reverse-engineering/stm32_cmd1_audit.mjs <sensor-btn.bin>
node original/reverse-engineering/stm32_patterns_audit.mjs <sensor-btn.bin> <wifi-button2.bin>
node original/reverse-engineering/stm32_power_cmd_audit.mjs <sensor-btn.bin> <wifi-button2.bin>
node original/reverse-engineering/esp_event_consumer_audit.mjs <wifi-button2.bin>
node original/reverse-engineering/stm32_event_lifecycle_model.mjs <sensor-btn.bin>
node original/reverse-engineering/stm32_rearm_audit.mjs <sensor-btn.bin> <wifi-button2.bin>
```

Extract `sensor-btn.bin` with [stm32_firmware_extract.py](stm32_firmware_extract.py) (`--output`).

## CMD1: cached status

The handler at 0x12BA–0x12C6 copies six bytes (five data bytes and XOR) from a cache at RAM 0x2000020C. It does not clear anything, so consecutive reads can return identical flags.

The cache is built at 0x17BC–0x17FE: at SPI start (0x5FC), and from the main loop when `state+0x2E` mask 0x04 is set (0x3E0–0x3FA, which then clears that bit only). The main loop consumes pending commands (0xB2A) before refreshing the snapshot (0xB2E).

| Response | Source | Static content |
| --- | --- | --- |
| byte 0 | `state+0x29` | input level and press flags |
| byte 1 | `state+0x2A` | bit 2 reflects RCC+0x50 bit 29; a CMD2 clear leaves this byte unchanged |
| byte 2 | `state+0x42` | lifecycle reason flags |
| bytes 3–4 | `state+0x2C`, big-endian | scaled ADC value |

### Byte 0

| Bit | Static source |
| --- | --- |
| 0x01 | current PB6 input level (0xB36–0xB60, 0xC26) |
| 0x02 | PC15 sequence exceeded the long-press threshold, set on the high transition |
| 0x04 | PC15 sequence count == 1 |
| 0x08 | PC15 sequence count == 2 |
| 0x10 | PC15 sequence count > 2 |
| 0x20, 0x40 | thresholds of the separately timed PB3 input (0x780–0x854) |
| 0x80 | PB3 release |

The timed count increments at 0x6DC–0x6E0. Sequence timeout and press duration compare strictly greater than `state+0x3C` and `state+0x3E`. The physical function of PB3, PB6 and PC15 is unknown.

### Byte 2

Reason bits are OR-ed with the lifecycle start argument at 0x5B0–0x5B6. They are cleared by a conditional CMD2 clear or by lifecycle teardown.

| Value | Set at | Static source |
| --- | --- | --- |
| 0x01 | 0x68A | PC15 |
| 0x10 | 0xBC6 | periodic path |
| 0x20 | 0xADA | initial start |
| 0x40 | 0xC16 | PB6 |
| 0x80 | 0x7BA | PB3 |

The electrical wake mechanisms behind these flags are unknown.

### Bytes 3–4

0x10A0–0x10BE computes `uint16((floor(3072 * uint16[0x1FF80078] / uint16(second ADC)) * uint16(first ADC)) / 4095)` using the unsigned division helper at 0x11C; it is stored via 0x434 → 0x404, which also marks the cache dirty. Units, divider and calibration are unknown. The idle loop (0x0B14 → 0x0440) samples again only after more than 0xFE00F ticks (about one hour at the assumed 289 Hz); start-up samples once (0x0AA6).

## CMD2: LED patterns and control byte

### Pattern bytes 1–3

Each is limited to 0–6 and drives one descriptor for PA8, PA9 and PA10.

| Mode | Target output |
| ---: | --- |
| 0 | no operation |
| 1 | high |
| 2 | low |
| 3, 4, 5, 6 | alternate, nominal half-period divisor 450, 200, 50, 1000 |

The phase is `floor(uint32(tickDelta * 1000) / 289) / divisor`; even is high, odd is low. Output is written only if the global byte at 0x20000000 is nonzero (0x234). Repeating a mode keeps its time origin; changing it stores a new timestamp (0x338–0x340). Colours, external LED polarity and clock rate are unknown.

### Control byte 4

| Mask | Static effect |
| --- | --- |
| 0x01 | unknown |
| 0x02 | requests a conditional clear (0x4AA–0x4E0) |
| 0x04 | gates the periodic wake path |

Conditional clear: if `(status0 & 0xFE) != 0` or a reason flag is set, only bit 0 of byte 0 is kept, reasons are zeroed, control bit 1 is cleared and the cache is marked dirty. Otherwise the stored control bit 1 stays set.

Consequences:

- A CMD2 ACK means the request was queued. It does not prove that the clear was applied or that the cache was republished.
- CMD1 has no event ID or generation counter. Comparison, deduplication and ACK cannot give exactly-once delivery.
- A stored control bit 1 is inert: it is tested only on a newly received CMD2 (0x49A–0x4A8) and does not clear later events.
- The PB6 transition branches (0xB56–0xB5E, 0xBF6–0xBFE) clear only bit 0 of `state+0x29`; they do not touch the control byte. An earlier reading that they overwrite control bits was wrong: the index register holds 1 before `0x28` is added.

## Event lifecycle: review findings

An independent disassembly review produced the findings below. The [lifecycle model](stm32_event_lifecycle_model.mjs) reproduces the CMD1 cache, CMD2 queueing and clear, pass order, start and stop behaviour and the PC15 gate as a pure host model with hash-bound anchors. Findings about PB3 latching, the long-press decision, RTC reason restore, boot-time thresholds, debounce and interrupt masking are **not modelled and not yet hash-anchored**. The model is for review only: it does not emit events or change the runtime gates.

Additional model details: a start while already active only adds the reason flag; during a fresh start the link is enabled after the cache is zeroed and before it is rebuilt, so a read in that window gets an invalid all-zero reply; the pass that stops the link still samples the inputs.

- The CMD1 copy and the CMD2 queueing run in the SPI interrupt; state changes run in the main loop. The cache write (0x17EE–0x17FE) and the mailbox drain (0x177A–0x17AA) mask that interrupt.
- One active loop pass drains and applies commands, rebuilds the cache, then samples PB6, the stop condition, PC15 and PB3. An event generated in one pass is therefore published in the next, after that pass's drain.
- A CMD2 that is still queued when an event is generated clears it before it is ever published.
- A second CMD2 before the drain overwrites the first, so an ACKed clear request can be lost. A request ACKed after the last drain before teardown is also lost.
- The clear is not selective: it removes all event and reason bits present at drain time, including unread ones.
- Events of the same type merge without a counter; different types accumulate. Event bits survive teardown and a new lifecycle; only the CMD2 clear or the boot memset removes them.
- The long flag is decided at release and discards the click count. PB3 thresholds are latched separately (RAM 0x20000090) and merged into byte 0 at release.
- After a PC15 event is finalized, further PC15 input is ignored until CMD8, sleep entry or boot.
- Reason flags can be restored from an RTC backup register at start, so reasons cleared by CMD2 may reappear after an MCU reset.
- Press thresholds are zero after boot until CMD3 arrives.
- No software debounce exists in the PC15 and PB3 paths.

## PC15 input gate, CMD8 and CMD9

PC15 is sampled only while `state+0x41 == 0` and `state+0x40 != 0` (0x628–0x63E). PB3 and PB6 are not gated.

| Event | Effect |
| --- | --- |
| any finalized PC15 event | clears `state+0x40`: further PC15 input is ignored (0x6B4) |
| boot, CMD8, sleep entry | set `state+0x40` again (0xAA4, 0x560–0x566, 0x970) |
| CMD9 | sets `state+0x41`: PC15 muted (0x52A–0x534) |
| teardown or boot | clears the CMD9 mute; CMD8 does not |
| teardown alone, CMD2 clear | do not re-arm |

While PB6 is high there is no timeout teardown, so without CMD8 only one PC15 event is delivered. A press held while a sequence finalizes and released while disarmed can produce a stale long event after CMD8. Presses made while disarmed are lost.

## Stock host sequence

Direct calls in the stock ESP application; computed indirect calls were not traced.

- **Startup:** CMD5, CMD7 (read), CMD1, CMD6, CMD2, then CMD3 (0x40275224), CMD2.
- **CMD8:** one path after an event: CMD2 clear, a delivery step (100 ms and 1000 ms timers), then CMD8 (0x4028A4D8) and a CMD2 without clear. The delivery-timeout branch does not send it, and its result is ignored. That the delivery flag means "delivered" is an interpretation.
- **CMD9:** one path in the non-USB shutdown helper (0x40280792), followed later by CMD4 with 0.
- **CMD3 again:** after an STM reflash, on a settings signal and on connection-failure shutdown. No direct resend was found after the communication-error STM reset.

CMD3 thresholds are written only by CMD3 and the boot memset. Sleep uses Stop mode, so they survive it if Stop retains RAM. With zero thresholds, short presses are reported as long.

## Stock ESP event handling

The CMD1 wrapper (0x40285F5C) copies three raw bytes and the big-endian value into a structure at offset 52 of the application context, then sends CMD6 (0x4028607E). The poll routine (0x402868F9) saves the previous valid flag before the read and, on the valid branch, calls 0x4027EE20, which ORs control bit 1 into CMD2 when requested and clears its local copy afterwards. A mode-2 branch (0x40286AA5–0x40286ABF) sends that acknowledgement and bypasses event selection.

The selector at 0x4027D694 uses byte 0 with first-match priority:

| Priority | Mask | Internal enum | API code |
| ---: | --- | ---: | --- |
| 1 | 0x02 | 4 | `L` |
| 2 | 0x08 | 2 | `SS` |
| 3 | 0x10 | 3 | `SSS` |
| 4 | 0x04 | 1 | `S` |
| — | none of these | — | no press event |

The enum is stored at context offset 88. The selector then requests the CMD2 acknowledgement (0x4027D784) without checking its result at that call site and increments the 32-bit event counter at offset 92 (0x4027D7A5–0x4027D7AE). The serializer at 0x40256EDF–0x40256F04 converts the enum through the table at 0x40208024 into `inputs[].event` and `event_cnt`.

This establishes the static correspondence between byte 0 bits and the stock API codes. It does not verify live timing, uniqueness or the physical button path, so the ESPHome reference still emits no events from these bits.

## CMD3: timing configuration

Three big-endian `uint16` values: wake period in minutes, multi-press window in milliseconds, long-press duration in milliseconds. The ESP wrapper (0x4027EEC4, framing 0x40286501–0x40286527) takes the period from state+0x0E (720 or 0, stored at 0x402575D7) and the two durations from the `multipush_time_between_pushes_ms.max` and `longpush_duration_ms.max` settings.

The STM32 queues the values (0x12F8–0x1322) and applies them to `state+0`, `+0x3C`, `+0x3E` (0x510–0x522). The period test compares ticks since SPI teardown with `17340 * minutes` (0xBAC–0xBBA) and requires control bit 2. A period of 0 skips the comparison; it does not mean immediate wake. Press timings use `floor(uint32(delta * 1000) / 289)`, strictly greater.

## CMD4: keep-awake request

Request and response are one big-endian `uint16`; the response is an echo plus XOR, not a timer readback (0x1324–0x134C). The mailbox consumer (0x536–0x572, 0x468) stores the current tick at `state+0x38` and a threshold of `n * 272` at `state+0x44`. The main loop (0xAFE–0xB76) calls teardown (0x86C) when `state+0x29` bit 0 is clear and the elapsed time has reached the threshold. The initial value is 180 (48960 ticks).

The stock ESP requires an exact echo and logs `keep awake for %d seconds`, so seconds are the intended unit. The four verified call sites send 0 (0x402567DE, 0x4025B482) or 360 when status bit 0 is clear (0x402577AA, 0x4025781E). Note the different tick scales (272 here, 289 elsewhere); no clock has been measured. A value of 0 makes the next eligible loop pass tear down; it does not demonstrate immediate power removal or sleep.

## CMD6

The handler (0x1368–0x1374) sets mailbox flag 0x40 and ACKs without payload. The mailbox consumer (0x484) does not test that flag, and its only direct caller discards the return value. No action is established. The stock ESP sends CMD6 after processing CMD1 successfully; this is not evidence that it clears flags or starts sleep, and the ESPHome reference does not send it.

## Wire format and parser limits

- Request: `99 cmd len payload chk`; a leading `AA` is ignored. `chk` is the inverted XOR of command, length and payload (0x126C). Replies are ACK `79` or NACK `1F`; CMD4 appends `hi lo chk` echoing the request.
- The handlers do **not** check payload lengths, so a wrong length with a valid checksum is ACKed. A host must hard-code 4, 6, 2 and 0 bytes for CMD2, CMD3, CMD4 and CMD8.
- Lengths above 21 are rejected (0x1496), except that 0xFD and 0xFE wrap and overrun the receive buffer. Never send them.
- Only the CMD2 pattern modes are range-checked. A bad checksum is NACKed and queues nothing.
- A partial frame has no timeout. Stock sends 24 `AA` bytes to resynchronize (0x402863D3); a frame lacking only its checksum could still be accepted.

## Outputs at teardown and sleep

| Output | Link start | Teardown | Sleep entry |
| --- | --- | --- | --- |
| PA1 | high | low (0x88E) | stays low |
| PA2, PA15, PB0 | low | unchanged | high |
| PC14 | pulses on cache rebuild | no change | analog |

PC15 low, PB3 low, PB6 high or the periodic timer restart the link and raise PA1. PB6 high blocks the timeout teardown; the stock ESP reports that bit as USB power. The stock application does not renew CMD4 in normal operation and sends 360 only from its update callback.

**Assumption, not verified:** PA1 enables the ESP8266 supply, so CMD4 expiry or CMD4(0) cuts power to a running ESP. The tick is consistent with LSI/128 (about 289 Hz at 37 kHz); with LSI tolerance, the default 180 is very roughly two to four minutes. On battery, firmware that sends no CMD4 (crashed, in a bootloader, or in a long OTA) could therefore lose power during a flash write. Only measurements can decide this.

## CMD7: backup registers, event counter

Request (5 bytes): register number, ORed with 0x80 to write, then a big-endian `uint32` (zero for reads). The response is the value read back plus checksum; registers above 4 are NACKed (0x1386, 0x25C4).

| Register | Stock use |
| ---: | --- |
| 0 | ESP shutdown marker `F0F1F2F3` (0x4028078F) |
| 1 | `event_cnt`: read at boot (0x4026437C), written per event (0x4027D7B4), zeroed on factory reset (0x40256AD5) |
| 2, 3 | no use found |
| 4 | STM32 reason flags, tagged `A5A5A5xx` (0x5CC) |

The values are assumed to survive STM32 sleep and pin reset but not loss of all supply. The command writer deliberately does not send CMD7.

## Wake reasons

CMD1 byte 2 is ORed into the ESP context (0x402869EE) and printed as `act_reasons` (0x40264CF8).

| Bit | String | STM32 source |
| --- | --- | --- |
| 0x01 | `button` | PC15 |
| 0x04 | `battery` | none found |
| 0x08 | `sensor` | none found |
| 0x10 | `periodic` | timer |
| 0x20 | `poweron` | boot without a valid register 4 |
| 0x40 | `ext_power` | PB6 |
| 0x80 | not printed | PB3 |

With 0x20 set and the shutdown marker present, stock reports `periodic` instead (0x402869A5). `charger` is CMD1 byte 0 bit 0 (PB6 level). [Stock observations](../../hardware/observations.md) match `button`/PC15 and `ext_power`/PB6.

A warm STM32 reset restores old reasons while CMD3 thresholds are zero, so reason 0x20 is not a reliable resend trigger: send CMD3 on every ESP boot and after every host-triggered STM32 reset. No CMD1 field that reliably reveals other STM32 resets was found.

## Shutdown after external power is lost

The STM32 deadline is reloaded only by CMD4 and by a link start from inactive (0x468, called at 0x56E and 0x60E). The PB6 interrupt is rising-edge only; a low level is found by polling, and an expired deadline then stops the link in the same pass. The stock ESP runs a 1 s timer from boot (0x40258D8F, 0x402807C0) and from tick 51 requests shutdown (CMD2, CMD7, CMD9, CMD4(0)) once sleep is allowed (0x4025BEA4). External power blocks sleep; boot reasons 0x20 and 0x80 block it until 165 s uptime. No 60 s unplug timer was found. [Observed](../../hardware/observations.md#usb-removal): immediate loss after long USB operation, as predicted; a 63 s delay after short USB operation is only partly explained.

## Open questions

- Live correlation of byte 0 with real presses, and the timing of clear versus new events.
- Physical roles of PB3, PB6, PC15 and PA8–PA10; power and wake circuit.
- Actual STM32 tick frequency and the version installed on a real device.
