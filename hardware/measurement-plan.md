# Hardware measurement plan

**Status:** Stage A partly carried out ([observations](observations.md)): A1 covered, A3 done with minute resolution; A2 done with one-second `/status` polling: immediate loss after long USB operation; a 63 s delay after short operation remains partly unexplained (see [observations](observations.md#usb-removal)). A5 found no USB device with a data-capable cable; A4 is open. Stage B has not been carried out. Each stage needs the owner's explicit approval. The plan tests assumptions from static analysis of the exact stock images; see [application semantics](../original/reverse-engineering/stm32-application-semantics.md) and [boot and power interfaces](boot-power-interfaces.md).

## Stage A: closed enclosure, stock firmware, observation only

No settings change, no reboot request, no opening. The only actions are normal use (plugging USB, pressing the button) and read-only network observation: ping once per second, plus `GET /status` while the device is already awake. Record battery level, and whether USB is connected, with each run.

| Run | Action | Record | What it can show |
| --- | --- | --- | --- |
| A1 | USB connected for over 10 minutes | reachability, `uptime` | continuous operation beyond the assumed 180-unit timeout; consistent with PB6 blocking teardown, not proof |
| A2 | Unplug USB after A1 | seconds until unreachable | immediate loss fits an expired timeout or a stock shutdown request; a delay of minutes contradicts an expired timeout |
| A3 | On battery, one short press; repeat 3 times | seconds reachable | normal stock awake time (stock ends it itself, so this does **not** measure the STM32 timeout) |
| A4 | On battery, any normal-use state in which stock stays awake on its own, if one exists | seconds reachable | upper bound on the real timeout |
| A5 | PC USB port with a data cable, device running | whether a new USB or serial device appears | presence of a USB data path; absence is not proof (see the [existing procedure](boot-power-interfaces.md#access-and-power-keep-the-enclosure-closed)) |

Limits: reachability cannot separate removed ESP power from ESP deep sleep or a Wi-Fi drop, and says nothing about PA1 or SPI. Ping results carry about a second of uncertainty.

## Stage B: opened enclosure, passive probing (separate approval)

Only if Stage A and public information leave the decision blocked. High-impedance instruments only; nothing driven, no UART transmit, no programmer.

| Run | Measurement | Question |
| --- | --- | --- |
| B1 | Continuity, unpowered | Do STM32 PA1 and the ESP supply switch or regulator enable connect? Which STM32 part is fitted? |
| B2 | ESP 3.3 V rail and PA1 on a scope | Does the rail follow PA1 at teardown? Real timeout duration? |
| B3 | Logic capture of SPI during stock operation | Mode, byte timing, wait positions around payload, CMD4 values |
| B4 | GPIO4/GPIO16, ESP reset and UART0 pads, continuity only | Is there a verified route for backup and recovery? |

Identifying the STM32 pins needs the part and package first. Soldering to fine-pitch pins risks damaging the unit.

## Decision gates

| Question | Needed before |
| --- | --- |
| Is ESP power kept long enough to finish an OTA write (USB connected)? | any OTA trial |
| Is there a proven way to restore stock after a failed OTA? | any OTA trial |
| CMD5 version 8 and SPI timing match | enabling SPI in the reference |
| CMD2/3/4/8 behaviour matches | enabling the writer or session controller |

Keeping USB connected is the intended safeguard during any future flash, but it rests on the unverified assumption that PB6 senses USB power.
