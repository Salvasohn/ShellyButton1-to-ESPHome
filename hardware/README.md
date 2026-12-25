# Hardware architecture

## Scope and evidence levels

The physical device was identified through the stock API as **SHBTN-2 / Gen1**, revision string `prod-2020-10`, batch 1, running `20231107-163903/v1.14.1-rc1-g0617c15`. These are logical identification fields, not proof of a PCB revision or physical pinout. SHBTN-1 and other Shelly products are not assumed compatible.

- **Observed:** stock API behavior on one device; short, double, triple and long presses, USB charging.
- **Statically established:** values, branches or register operations in exact, hash-verified stock images.
- **Hypothesis:** inferred physical wiring, electrical behavior or command semantics.
- **Unverified:** no PCB inspection, oscilloscope/logic-analyzer trace, custom firmware boot or battery-mode test on the SHBTN-2 has been completed.

## Functional block view

```mermaid
flowchart LR
    USB[Micro-USB charging] --> P[Battery and power management]
    BAT[3.7 V battery - nominal 400 mAh] --> P
    P -. power and wake wiring unverified .-> E[ESP8266 WiFi MCU]
    P -. wiring unverified .-> S[STM32 companion MCU]
    E <-->|SPI: stock code evidence| S
    S -. role inferred from stock code .-> LED[RGB status ring]
    BTN[Physical push button] -. role inferred .-> S
    E --> F[2 MiB SPI flash]
    E <-->|2.4 GHz WiFi| HA[Home Assistant / network clients]
```

The Micro-USB port is a charging connection, not a demonstrated UART programming interface. The low-power latch and wake mechanism are not yet established. See the [boot, power and access investigation](boot-power-interfaces.md) for precise reset/update paths, STM32 lifecycle evidence and a non-invasive access checklist. Do not apply 5 V to MCU pins.

## ESP8266-side lines

The stock application's compiled defaults and actual call chain establish the following **software mapping** (see [ESP8266 SPI evidence](../original/reverse-engineering/esp8266-spi.md)):

| ESP8266 GPIO | Stock code role | Confidence |
| --- | --- | --- |
| 12 | MISO, input | Static; PCB unmeasured |
| 13 | MOSI, output | Static; PCB unmeasured |
| 14 | SCLK, idle HIGH | Static; PCB unmeasured |
| 15 | CS0, active LOW per byte | Static; PCB unmeasured; boot strap |
| 16 | STM reset path, nominal 50 ms LOW, 10 µs HIGH, then input | Static; physical wiring unverified |
| 4 | Input after normal reset; asserted HIGH before STM updater reset, LOW after ACK helper | Static updater boot-select candidate, physical BOOT0 net unknown |
| 6–11 | ESP8266 flash bus | Excluded from GPIO experiments |

GPIO15 is a bootstrapping pin. Do not assume its behavior after the diagnostic releases it. GPIO4/16 are deliberately untouched by the current SPI diagnostic.

## STM32-side evidence

The firmware image's address layout matches the STM32L0 family, but the exact part number is unknown. The following register operations were reconstructed:

| Port | Operation in stock firmware | Image offsets |
| --- | --- | --- |
| PA2 | Set/clear output bit | 0x05AA, 0x0966 |
| PA15 | Set/clear output bit | 0x05A0, 0x095C |
| PB0 | Set/clear output bit | 0x0590, 0x094C |
| PB3 | Read input | 0x0786 |
| PB6 | Read input | 0x0B36, 0x0BD6 |
| PC15 | Read input | 0x0644 |

Further analysis establishes PA1 as a lifecycle-correlated output, PA4–PA7 as SPI1 AF0 configuration and PC14 as a status-snapshot pulse/release path. See [boot and power evidence](boot-power-interfaces.md) for the full pin-role evidence. These are STM port identifiers, not ESP GPIO numbers. Button, LED, SPI1, power switch/latch, reset and charging paths cannot be assigned physically from these operations alone. See [STM32 evidence](../original/reverse-engineering/stm32.md).

## Flash

Stock RC manifest and bootloader literals agree on the dual-slot layout: 2 MiB, boot config at 0x7000, apps at 0x8000 / 0x108000, filesystems at 0xBB000 / 0x1BB000. Detailed inventory: [original files](../original/files/README.md); slot behavior: [recovery](../recovery/README.md).

## Hardware work still required

1. Confirm SPI pins and timing electrically on an identified board.
2. Identify GPIO4, reset wiring, STM32 exact part, button and LED/power circuitry.
3. Validate supply and wake behavior on USB and battery, without risking an unrecoverable device.
4. Correlate STM32 status bytes against real presses and determine event clearing.

References: [Shelly Button1 knowledge base](https://kb.shelly.cloud/knowledge-base/shelly-button-1), [Gen1 HTTP API](https://shelly-api-docs.shelly.cloud/gen1/#shelly-button1).

The unexecuted [measurement plan](measurement-plan.md) lists the observations that would test the power and SPI assumptions; each stage needs owner approval.

[Stock-device observations](observations.md) records what the unmodified device reported through its API.

[Board inspection](board-inspection.md) records the parts visible on an opened unit.
