# STM32 companion firmware and protocol

Evidence baseline: the [exact RC package inventory](../files/shbtn2-1.14.1-rc1.inventory.json). All addresses below are offsets in the extracted `sensor-btn.bin` unless explicitly stated. No physical STM bus trace or electrical measurements are available.

## Extraction and image identity

The original SPIFFS `fs.bin` contains object 3 `sensor-btn.bin` at index page 0x900. The extractor reads 75 ordered 256-byte data pages (5-byte header, 251-byte payload), reconstructs exactly 18,592 bytes, and verifies the manifest, original package/hash and image hash. Initial SP 0x20002000, Reset Handler 0x08003559 (Thumb). The firmware matches a Cortex-M architecture.

The source image SHA-256 is `54442844ae74a51dc9d4371a3c2b40d1cbb8e32ff57e3e22a211a9743835c7a6`. The real STM may run a different firmware revision.

## Peripheral evidence

| Address | STM32L0 peripheral | Example image offset |
| --- | --- | --- |
| 0x50000000 | GPIOA | Synthesized by shift |
| 0x50000400 | GPIOB | 0x0618, 0x0858, 0x09FC, 0x0C38 |
| 0x50000800 | GPIOC | 0x0778 |
| 0x50001C00 | GPIOH | 0x323C |
| 0x40013000 | SPI1 | 0x1674 |
| 0x40021000 | RCC | 0x0A08 |

The GPIO layout is consistent with STM32L0, not STM32F0. The GPIO read helper at 0x3338 uses IDR (+0x10); the set/clear helper at 0x3346 uses BSRR (+0x18) and BRR (+0x28). Ten GPIO code references establish PA2, PA15, PB0 output operations and PB3, PB6, PC15 input operations (see [hardware](../../hardware/README.md)). GPIO operations do not establish the PCB netlist.

Reference: [STM32L0 Zephyr device tree](https://github.com/zephyrproject-rtos/zephyr/blob/main/dts/arm/st/l0/stm32l0.dtsi).

## Frame format

Request: `AA 99 | command | payload length | payload | XOR`, initialized at 0xFF and XORed over command, length and payload. The transport handles ACK 0x79 / NACK 0x1F separately. Response: payload with final XOR (seed 0xFF).

The stock dispatcher at 0x12A4 uses a jump table at 0x4704; protocol parser at 0x1428. Response lengths below include the XOR byte when present.

| CMD | Request payload | Response | Static interpretation | Handler offset |
| ---: | ---: | ---: | --- | --- |
| 1 | 0 | 6 | Cached status, five data bytes; reading does not clear | 0x12BA |
| 2 | 4 | 0 | Three pattern modes 0–6 (PA8–PA10) and a control byte | 0x12C8 |
| 3 | 6 | 0 | Wake period (min), multi-press window (ms), long-press duration (ms) | 0x12F8 |
| 4 | 2 | 3 | Keep-awake request (nominal seconds), echoed | 0x1324 |
| 5 | 0 | 5 | Embedded image version 8 (`00 00 00 08 F7`) | 0x134E |
| 6 | 0 | 0 | Sets mailbox flag 0x40; no consumer action established | 0x1368 |
| 7 | 5 | 5 | Register/value operation, side effects unknown | 0x1386 |
| 8 | 0 | 0 | Re-arms PC15 event input | 0x1376 |
| 9 | 0 | 0 | Mutes PC15 input until teardown | 0x13EA |

CMD2–CMD6 behaviour is detailed in [application semantics](stm32-application-semantics.md). The CMD2 descriptors do **not** establish a colour or RGB mapping. Do not send unknown commands to hardware. The current ESPHome transport accepts only CMD5/CMD1.

## CMD1 status fields

The response generation at 0x17BC and instructions 0x17C0–0x17DA show:

| Response bytes | Source offset | Meaning |
| --- | --- | --- |
| 0 | state + 0x29 | Flags and press-event candidates |
| 1 | state + 0x2A | Raw status |
| 2 | state + 0x42 | Raw status |
| 3–4 | state + 0x2C | Big-endian 16-bit raw value |
| 5 | — | XOR checksum |

Byte 0 bits used by the stock ESP selector (static correspondence, not live verified):

| Bit | STM32 source | Stock API code |
| --- | --- | --- |
| 0x02 | PC15 long-press threshold | `L` |
| 0x04 | PC15 count == 1 | `S` |
| 0x08 | PC15 count == 2 | `SS` |
| 0x10 | PC15 count > 2 | `SSS` |

Bit 0x01 follows the PB6 input level and bits 0x20/0x40/0x80 belong to the PB3 path. Multiple bits can coexist. CMD1 reads do not clear flags; clearing is requested through CMD2 and applied asynchronously. There is no event ID, so exactly-once delivery is not established. Do not emit Home Assistant events from these bits until correlated with live presses. Details: [application semantics](stm32-application-semantics.md).

Synthetic examples:
```sh
python original/reverse-engineering/stm32_protocol.py --cmd 5 --response "00 00 00 08 F7"
python original/reverse-engineering/stm32_protocol.py --cmd 1 --response "04 00 00 00 00 FB"
```

Both examples decode data in RAM only; they are not real button events.

Related: [ESP8266 stock transport](esp8266-spi.md), [ESPHome driver architecture](../../esphome/software-architecture/README.md). Protocol framing comparison: [Shelly H&T Gen1 research](https://github.com/oxynatOr/esphome-shelly_ht_gen1/blob/main/docs/stm-protocol.md) (different model-specific payloads).

## Additional GPIO lifecycle evidence

The [boot/power investigation](../../hardware/boot-power-interfaces.md) and its hash-bound STM32 audit establish PA1 communication-lifecycle output, PA4–PA7 AF0, PC14 status-snapshot pulse/release, EXTI input modes individual CMD2 descriptors and the STM32 low-power PWR/SLEEPDEEP/WFI path. These are instruction-level effects, not assignments to physical latch, button, RGB color or charger nets.
