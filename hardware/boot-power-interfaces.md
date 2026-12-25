# Boot selection, GPIO lifecycle and non-invasive access

**Scope:** the exact original RC ESP8266 and embedded STM32 images recorded in the [inventory](../original/files/shbtn2-1.14.1-rc1.inventory.json), not the electrical netlist of the owner's device. GPIO statements below describe executed code paths or static configuration. No GPIO was driven and no device was connected. Do not copy updater sequences into the reference application.

## ESP8266 GPIO4 and GPIO16

The [GPIO control audit](../original/reverse-engineering/esp_gpio_control_audit.mjs) binds the analysis to the exact stock image and checks the relevant function calls and arguments. These paths are separate from regular application SPI.

| Stock path | Image address | Statically established behavior |
| --- | --- | --- |
| Common STM reset routine | 0x40286C10 | GPIO16 output LOW for nominal 50 ms, HIGH for nominal 10 µs, then input. Timing arguments are not electrical measurements. |
| Normal reset wrapper | 0x40280CB8 | Invoke common reset, configure GPIO4 as input, call pull helper with GPIO16, configure GPIO16 as input again. The pull helper rejects GPIO values above 15 (0x40106A60); do not infer an internal pull-up from this call. |
| STM updater entry | 0x40280CF0 | Configure GPIO4 and GPIO16 as outputs; GPIO16 LOW, 10 µs delay, GPIO4 HIGH, common reset, 100 ms delay, boot SPI synchronization/ACK, store result, GPIO4 LOW. |
| Updater byte transaction | 0x4025F650 | A zero-initialized transaction structure, one byte, no application mode-3 store (mode field 0). |
| ACK helper | 0x4028ACB4 | Polls, recognizes 0x79/0x1F, echoes ACK and returns success/failure. |

The synchronization value 0x5A and acknowledge behavior agree with the general [STM32 bootloader SPI application note AN4286](https://www.st.com/resource/en/application_note/an4286-how-to-use-spi-protocol-in-bootloader-on-stm32-mcus-stmicroelectronics.pdf#page=6), Rev 16 p.6. [AN2606](https://www.st.com/resource/en/application_note/cd00167594-stm32-microcontroller-system-memory%20%20-boot-mode-stmicroelectronics.pdf#page=44) documents SPI bootloaders for multiple STM32L0 subfamilies. The exact STM device, boot option bytes, actual connection of GPIO4 to BOOT0 (or intervening circuitry), reset net, power sequencing and electrical chip-select behavior are **unverified**. This is strong evidence for an updater boot-select function rather than a generic GPIO4 output, but not proof of the physical BOOT0 connection.

A bounded scan of direct calls and literal references to the updater command helper found no GET-ID call through that helper; it does not rule out another path. The exact STM product ID is therefore not established.

Do not conflate stock application SPI mode 3 with the updater transaction's mode field 0. Keep GPIO4/16 untouched and exclude updater/bootloader transactions from normal ESPHome diagnostics. An accidental companion-MCU boot-mode transition could interrupt the application and its power control; no new STM flash path is implemented.

## STM32 GPIO and communication lifecycle

Cross-reference the [STM32 GPIO lifecycle audit](../original/reverse-engineering/stm32_hardware_audit.mjs) and [STM32 protocol evidence](../original/reverse-engineering/stm32.md). Historical comparison source: [STM32L0 HAL v1.10.2 GPIO header](https://github.com/STMicroelectronics/stm32l0xx-hal-driver/blob/b6be1fcf863fe05224b0b858ee091f3376d80d0c/Inc/stm32l0xx_hal_gpio.h). This 2020 header uses the same mode values as the recovered configuration; it is not proof of the compiled library revision.

| STM port(s) | Recovered role/operation | Anchors (image offsets) |
| --- | --- | --- |
| PA1 | Push-pull/no-pull output; initial HIGH, HIGH at communication-phase initialization before SPI1 start, LOW at teardown before SPI1 stop. Candidate enable/power-related signal only. | 0xCAA, 0xCF6, 0x5F0–0x604, 0x88E–0x89A |
| PA4–PA7 | AF0 push-pull/no pull, speed value 3, configured in SPI1 init. Exact package pin/net mapping unmeasured. | 0x1578, 0x15D2, 0x15EA, 0x1600, 0x1616 |
| PC14 | Initially input; status snapshot routine changes it to output after setting its output latch HIGH, clears it LOW and returns to input/no pull. Possible notification signal, not verified wiring. | 0xCCE, 0x17BC, 0x180C–0x1836 |
| PC15, PB3 | Input with falling-edge interrupt; low input checks associated with timed state paths. | 0xCE4, 0xD3C, 0x628, 0x786 |
| PB6 | Input with rising-edge interrupt; observed transition handling changes raw status bit 0 and may request lifecycle start. | 0xD4E, 0xC18 |
| PB7 | Input, no pull. | 0xD5E |
| PA3 | Output asserted during an ADC routine and deasserted at the common exit. Candidate measurement enable, not confirmed voltage divider. | 0xF94, 0xFEC, 0xFB8 |
| PA8, PA9, PA10 | Individual output descriptors selected by bounded CMD2 pattern bytes; not yet mapped to physical ring colors. | 0xA3E–0xA54, 0x546/0x550/0x55A |
| PB1, PA13 | Analog mode. | 0xD18, 0xD2A |

The initialization latch writes PA1 HIGH and PA2/3/8/9/10/15 and PB0 LOW; this establishes software latch values, not the physical active polarity. The CMD2 descriptor table (0x46D4) has no-action, high, low and four timed cases with divisors 450/200/50/1000; the actual units and physical LED/color mapping are unverified. No CMD2 transaction is added to the reference application.

### Low-power CPU path

The main idle path at 0xC1E invokes the low-power transition at 0x938. The transition raises PB0/PA15/PA2, conditionally ends the active SPI phase (0x9E4), masks IRQs (0x9BE) and invokes the helper at 0x3384 (call 0x9C4). That helper clears PWR_CR bits 0–1, sets bit 0, sets SCB SCR SLEEPDEEP, executes WFI (0x33B2), then clears SLEEPDEEP. The caller follows with reinitialization calls (0x9C8–0x9D0) and IRQ enable (0x9D4). In the [STM32L0x2 reference manual RM0376](https://www.st.com/resource/en/reference_manual/dm00108281.pdf#page=161), PDDS clear with SLEEPDEEP identifies a Stop-mode-style entry; this is comparison evidence, not proof of the exact part, current draw, regulator or physical wake source. A WFI path may return without a physical low-power interval. The reference ESPHome candidate must not assume a generic ESP deep-sleep call replaces companion-managed wake/sleep.

PA1 is correlated with the SPI lifecycle; power-rail/latch polarity, signal direction on the PCB, regulators, the exact source of the ESP wake/reset and current consumption remain unknown. A software state flag is not an electrical measurement. PC14 latch changes do not prove a specific voltage on the pin. The exact STM device and package are not identified by the register map or generic AF0 name.

## Access and power: keep the enclosure closed

The [Shelly knowledge base](https://kb.shelly.cloud/knowledge-base/shelly-button-1) identifies Micro-USB as the power input; the [Gen1 Button1 API](https://shelly-api-docs.shelly.cloud/gen1/#shelly-button1) describes continuous Wi-Fi on external power and battery-mode wake/sleep; the prior stock API observation included external-power wake. These sources establish distinct operating modes, not the latch circuitry. The documentation does not establish a USB data bridge or a ROM programming interface. 

The public FCC exhibit index for [2BDC6-SHELLYBUT1](https://fccid.io/2bdc6shellybut1) contains [internal photos, document 7175484](https://fccid.io/2BDC6-SHELLYBUT1/Internal-Photos/Internal-Photos-7175484) for a 2024 grant. Only metadata was accessible in this investigation. The image bytes and board markings have not been independently inspected; no evidence links this certified specimen to the owner's logical revision prod-2020-10. Treat it as a candidate for comparison, not a pinout source. Do not infer the contents of non-public schematic exhibits.

Distinguish two interfaces:

| Interface | Known evidence | Unknown |
| --- | --- | --- |
| ESP8266 ROM download | Espressif documents 3.3 V UART, UART0 and boot straps; existing [readback plan](../recovery/backup/README.md) is prepared. | PCB access, USB bridge, physical reset/strap nets, safe stable power. |
| Companion STM update | Exact stock image manipulates GPIO4/16 and uses a distinct SPI bootloader-style exchange. | Physical BOOT0/reset/CS nets, exact chip, boot config and recovery. Does not provide a raw ESP flash backup. |

Optional non-invasive observation, only if the owner agrees: With stock firmware still installed, use a known data-capable Micro-USB cable and observe Windows Device Manager before/after connecting the normally operating device to an ordinary PC USB port. Note whether a new USB device/COM port appears; do not open the port or issue commands. Preserve identifiers locally, report only device/port presence and class. USB connection can wake the unit. Do not change settings, reset it, open the enclosure, attach UART wires, or issue updater commands during this observation. A missing enumeration does not prove D+/D− are unconnected; cable, driver, bridge and USB mode can affect the result. A new COM port is not proof of safe bootloader access.

[Observed](observations.md#usb-enumeration): the running stock device does not enumerate on a PC, so Micro-USB currently offers no way to back up or restore flash with the enclosure closed.

The owner prefers an OTA path without opening the unit. Continue stock-only/software work until a safe recovery route is demonstrated. An actual full readback is still pending and no trial is approved from static evidence alone.

## Reproduce the offline evidence checks

With the exact locally acquired ESP image and extracted STM image, run:

```sh
node original/reverse-engineering/esp_gpio_control_audit.mjs /private/local/wifi-button2.bin
node original/reverse-engineering/stm32_hardware_audit.mjs /private/local/sensor-btn.bin
node --test original/reverse-engineering/tests/test_esp_gpio_control_audit.mjs original/reverse-engineering/tests/test_stm32_hardware_audit.mjs
```

The STM audit verifies 24 reviewed code-range hashes and the exact full extracted image. It records conclusions from manual disassembly, not a generic GPIO disassembler. The ESP audit verifies exact call/argument anchors and a bounded raw scan. Both reject nonmatching images and perform no device access. CI uses synthetic tests only; private original files are not included.
