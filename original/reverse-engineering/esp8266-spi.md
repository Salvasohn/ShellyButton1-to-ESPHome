# ESP8266 stock SPI and STM32 transport

The evidence below comes from the exact 571,408-byte `wifi-button2.bin` in the analyzed RC package; SHA-256 `dead9a7fa0fe647818f786f828060130f87fd2d5c527a32eb8823859cda0cfc2`. It distinguishes stock code behavior from physical board wiring.

## Schema and compiled defaults

The Mongoose OS configuration schema starts at file offset 0x7C78, 12-byte descriptors. `conf0.json` in SPIFFS contains only `{}` plus newline (3 bytes; index page 0x11F00, data 0x12100). Configuration offsets are not pin numbers; default values are independently established by the Xtensa instruction sequence at file offsets 0x486B4–0x486D1.

| Field | Schema file offset | RAM configuration offset | Compiled default |
| --- | --- | --- | --- |
| spi.enable | 0x7C84 | 0x3DC | 1 |
| spi.debug | 0x7C90 | 0x3E0 | 1 |
| spi.miso_gpio | 0x7C9C | 0x3E4 | 12 |
| spi.mosi_gpio | 0x7CA8 | 0x3E8 | 13 |
| spi.sclk_gpio | 0x7CB4 | 0x3EC | 14 |
| spi.cs0_gpio | 0x7CC0 | 0x3F0 | 15 |
| spi.cs1_gpio | 0x7CCC | 0x3F4 | -1 |
| spi.cs2_gpio | 0x7CD8 | 0x3F8 | -1 |

The included driver path `mgos_spi_gpio.c` implements GPIO bit banging, rather than forcing a hardware SPI peripheral. Actual persistent configuration could theoretically override the compiled defaults. A live log check on the stock device (including debug-enabled testing) returned no SPI initialization match; the secondary log returned 404. This is negative evidence only, not a conflicting assignment. Debug was disabled again.

References: [Mongoose SPI GPIO driver](https://github.com/mongoose-os-libs/spi/blob/master/src/common_gpio/mgos_spi_gpio.c), [Mongoose schema](https://github.com/mongoose-os-libs/spi/blob/master/mos.yml).

## Actual stock application call chain

Addresses below are virtual Xtensa addresses. IROM file offset = virtual address - 0x40208000.

- 0x402503EC → 0x402506B4: default setter targeting configuration +0x3DC.
- 0x402776B0/B9/BC: enable check, same SPI substructure, GPIO driver initialization 0x402775F8. Stored handle 0x3FFE932C at 0x402776C2.
- 0x4025F5E4: device-specific single-byte routine referring to `stm_esp_comm.c`. Retrieves that exact handle via 0x4025F5F3 → 0x40277680, calls software SPI transaction 0x402776F0 at 0x4025F61B.
- 0x4025F605: mode 3, zeroed structure selects CS0. 0x4027770C reads CS index; 0x40277722 asserts LOW and 0x40277A5F releases HIGH per byte. 0x40277956/69 shifts MOSI MSB-first.
- 0x402862B4: higher-level frame; 0x402862F6 / 0x40286308 synchronize with AA/99, then command, length and XOR via the byte function. `ets_delay_us @0x40002ECC` gets 50 µs at 0x40286311/23/49 after synchronization, command/length and checksum. 0x4028634F clocks dummy AA for ACK/NACK, 0x402861D1 clocks reply bytes. Up to five ACK reads (first plus four).
- Reset log at 0x4028681B → 0x40280CB8 → 0x40286C10 uses GPIO16 as output LOW/HIGH then input. Nominal reset timings are 50 ms LOW, 10 µs HIGH, then input; GPIO4 enters input after normal reset, but is asserted before updater reset and cleared after the boot SPI ACK helper. Updater transaction mode field 0 is separate from application mode 3. See [boot/power evidence](../../hardware/boot-power-interfaces.md) and [audit](esp_gpio_control_audit.mjs); physical BOOT0/reset wiring remains unknown.

The [Node transport audit](esp_stm_transport_audit.mjs) checks the source hash, 16 CALL0 edges, L32R literal references and instruction anchors. The [schema](esp_spi_schema_audit.py) and [defaults audit](esp_spi_defaults_audit.py) validate the earlier configuration evidence.

## Timing

Stock bit delay at 0x4027768B calls a pointer in RAM 0x3FFEE718 initialized at 0x40251238–0x40251240 to IRAM 0x40107114. The argument 18 controls a NOP loop at 0x40107114–0x40107132; it is **not** a delay of 18 µs.

The prototype uses a conservative experimental 5 µs half-period (roughly at most 100 kHz before overhead) and retains the three substantiated 50 µs stage waits. No physical timing trace is available.

## Summary

| Property | Statically established |
| --- | --- |
| MISO/MOSI/SCLK/CS | GPIO12/13/14/15 |
| Mode | 3: CPOL=1, CPHA=1 |
| Bit order | MSB first |
| Chip select | CS0 LOW/HIGH per byte |
| ACK/NACK | 0x79 / 0x1F; up to five reads |
| Dummy | 0xAA |
| Stage dwell | 50 µs |
| Exact bit timing, PCB, power-latch | Unknown |

All findings are based on the stock binary, not a PCB trace. The manual ESPHome adapter is intentionally disabled by default.

## Application-level use of the transport

The stock wrappers above this transport (CMD1 polling followed by CMD6, CMD2 acknowledgement, CMD3 configuration, CMD4 keep-awake echo check) and the event selector are documented in [STM32 application semantics](stm32-application-semantics.md). The ESPHome reference deliberately sends only CMD5 and CMD1.
