# SHBTN-2 hardware

From one owner-opened unit, silkscreen `WifiButton_v0.2.0`, `B4223`. Part identification is visual; only the header was measured. The enclosure opens without apparent damage.

| Part | Observed | Meaning |
| --- | --- | --- |
| STM32 | 28-pin QFN `L031G6` | STM32L031G6: 32 KB flash, 8 KB RAM, no USB |
| ESP8266 | QFN with 26 MHz crystal | ESP8266EX |
| U8 | SOIC-8 | SPI flash, 2 MiB (manufacturer 0x0B, device 0x4015) |
| U6 | SOIC-8, reads like `TC4056A` | likely Li-ion charger |
| D8, D10 and one more | LED packages | probably the three STM32 LED outputs |
| Front button | component side | main button |
| `SW3` | other side, under the battery | probably the second input (STM32 PB3) |
| `J7`, `J8`, `J10` | USB side | unknown |

![Component side](photos/shbtn2-pcb-component-side.jpg)

![USB side](photos/shbtn2-pcb-usb-side.jpg)

## Programming header

Unpopulated 6-pad header, numbered from the left on the component-side photo.

| Pad | Function | Evidence |
| --- | --- | --- |
| 1 | UART0 TX | boot log |
| 2 | UART0 RX | esptool |
| 3 | 3.3 V | measured |
| 4 | holding it to GND keeps the ESP silent | probably reset/enable |
| 5 | GPIO0 | low at power-up gives download mode |
| 6 | GND | measured |

The ROM prints at 74880 baud, the stock bootloader and application at 115200. There is no automatic reset: use `--before no-reset --after no-reset-stub`. The Micro-USB port only charges; no USB device enumerates.

## ESP8266 pins

| GPIO | Use | Evidence |
| --- | --- | --- |
| 12, 13, 14, 15 | SPI to the STM32 (MISO, MOSI, SCLK, CS) | verified by communication |
| 16 | STM32 reset in the stock firmware (low 50 ms) | static; wiring not measured |
| 4 | STM32 boot select during a stock STM32 update | static; wiring not measured |

## STM32 pins (static analysis of its firmware)

| Port | Role |
| --- | --- |
| PC15 | main button |
| PB3 | second input |
| PB6 | external power |
| PA1 | output high while the ESP is in use; probably switches its supply |
| PA8, PA9, PA10 | LED outputs of CMD2 |
| PA4-PA7 | SPI1 |
| PA3 | on during an ADC reading |

## Stock flash layout

rBoot 1.2.1-cesanta1; boot configuration at `0x7000`; applications at `0x8000` and `0x108000`; filesystems at `0xBB000` and `0x1BB000`. This ESPHome port does not keep the layout: it replaces the bootloader and uses the plain ESPHome layout.
