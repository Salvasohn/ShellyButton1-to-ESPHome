# Board inspection (photos of an opened unit)

Owner-opened SHBTN-2, 2026-12-25. Silkscreen `WifiButton_v0.2.0`, `B4223`. Visual identification from two photos only; **no electrical measurement has been made**, so no net or pinout below is verified.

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
