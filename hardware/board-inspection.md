# Board inspection (photos of an opened unit)

Owner-opened SHBTN-2, 2026-12-25. Silkscreen `WifiButton_v0.2.0`, `B4223`. Part identification is visual, from the owner's photos ([component side](photos/shbtn2-pcb-component-side.jpg), [USB side](photos/shbtn2-pcb-usb-side.jpg), metadata removed). Only the header measurements below are electrical.

| Item | Observed | Meaning |
| --- | --- | --- |
| STM32 | 28-pin QFN marked `L031G6` | STM32L031G6: 32 KB flash, 8 KB RAM (matches the image's initial stack pointer 0x20002000), no USB peripheral |
| ESP8266 | QFN with Espressif logo, 26.0 MHz crystal | ESP8266, external flash |
| U8 | SOIC-8 next to the ESP | SPI flash (marking not legible; size not confirmed visually) |
| U6 | SOIC-8, marking reads like `TC4056A` | likely single-cell Li-ion charger |
| D8, D10 and a third small package | LED-like packages | candidates for the three STM32 pattern outputs |
| Front button | centre of the component side | main button, expected on PC15 |
| Second button (`SW3`) | other side, under the battery | candidate for the separately timed PB3 input |
| 6-pad through-hole header | unpopulated, traces lead towards the ESP8266 and elsewhere | **candidate programming header**; assignment unknown |
| Three test pads `J7`, `J8`, `J10` | USB side | unknown |

## Consequences

- A UART header would allow a full flash readback and restore, independent of OTA. It has to be identified by measurement first.
- The enclosure can be opened without apparent damage (owner report).

## Header measurements (owner, multimeter)

Pads are numbered 1–6 from the left on the component-side photo. Resistances with battery and USB disconnected; voltages with the battery connected and the device awake. Unlisted pairs were not reported.

| Pad | Measured | Reading |
| --- | --- | --- |
| 6 | continuity to GND | **GND** |
| 3 | supply rail; 7.8 kΩ to GND | **3.3 V** |
| 4 | 10 kΩ to VCC, 3.3 V; 68 kΩ to pad 6 | pulled-up signal (GPIO0, reset/enable or GPIO2 candidate) |
| 5 | 10 kΩ to VCC, 3.3 V | pulled-up signal (same candidates) |
| 1, 2 | 3.3 V; no resistance reported | UART TX/RX candidates |

Pads 4–5 read 20 kΩ and 3–4, 3–5 read 9 kΩ, consistent with two separate pull-ups of about 10 kΩ.

## UART0 transmit and boot log (owner, passive listening)

**Pad 1 is UART0 TX.** Adapter receive and ground only; nothing was sent to the device. ROM output (expected at 74880 baud) precedes a readable boot log at 115200 baud:

| Reported | Meaning |
| --- | --- |
| `rBoot v1.2.1-cesanta1` | installed bootloader matches the version identified in the RC image (version string only, not a hash) |
| `Flash Size: 16 Mbit`, DIO, 40 MHz, big flash | 2 MiB flash |
| `Booting rom 0 (0x8000)` | the running application is in **slot 0** at this time |
| `wifi-button2 1.0 (20231107-163903/v1.14.1-rc1-g0617c15)` | installed build matches the archived RC package |
| `root` partition at offset 765952 (0xBB000), 262144 bytes | filesystem 0 is mounted; 71535 bytes used |
| `Reset cause: 6 (sys reset)` | the SDK reports an external reset, not power-on; how the STM32 wakes the ESP is open |
| `Switching debug to UART-1` | later log output leaves UART0 and goes to UART1 (GPIO2) |

## Serial download mode and first full backup (owner, 2026-12-25)

| Pad | Function |
| --- | --- |
| 1 | UART0 TX (verified by boot log) |
| 2 | UART0 RX (verified by esptool communication) |
| 3 | 3.3 V |
| 4 | holding it to GND keeps the ESP silent; reset/enable candidate |
| 5 | GPIO0 (held low through a resistor at power-up gives download mode) |
| 6 | GND |

- esptool 5.0.2 identified an ESP8266EX with a 26 MHz crystal and 2 MiB flash (manufacturer 0x0B, device 0x4015). No auto-reset: use `--before no-reset --after no-reset-stub`.
- A single 2 MiB read repeatedly stopped mid-transfer on the owner's wiring. Sixteen 128 KiB reads with retry succeeded. Two complete reads were identical (2,097,152 bytes). The dumps contain credentials and stay with the owner; neither they nor their full hashes are stored here.

### What the dump confirms (hashes of code regions and 80 configuration bytes only)

| Region | Result |
| --- | --- |
| rBoot, bytes 4–2319 | **identical** to the archived RC package (the first four flash-parameter bytes differ) |
| slot 0 application, 571408 bytes | **identical** to the archived RC application (SHA-256 `dead9a7f…cfc2`) |
| slot 1, same length | a different image; not identified |
| configuration at `0x7000` | magic `E1`, version 1, mode 0, current 0, previous 1, count 2, unconfirmed 0, attempts 0, update 0, user_flags 0 |
| slot addresses / sizes | `0x8000` / `0x108000`, both `0x8B810`; filesystems `0xBB000` / `0x1BB000`, both `0x40000` |

The static analysis of rBoot and the running application therefore applies to this unit. Restore by writing the backup has not been exercised.
