# Reconstructed stock software architecture

This is a conceptual software reconstruction from exact stock images and API observations, not the original source code. Only the observed paths and hash-bound instruction anchors are treated as evidence.

```mermaid
flowchart TB
    B[rBoot bootloader] --> E[ESP8266 stock application - Mongoose OS]
    E --> API[Gen1 HTTP API and network events]
    E --> CFG[Configuration and OTA / SPIFFS]
    E --> C[STM command transport - stm_esp_comm.c]
    C --> SPI[Mongoose GPIO software SPI]
    SPI <-->|AA 99 framed commands, ACK and XOR| STM[Embedded STM32 firmware]
    STM --> STATE[Cached status and press flags]
    STM -. static analysis only .-> LED[Pin patterns PA8-PA10 / low-power lifecycle]
    E -->|Reset/flash path exists in stock code| STM
```

## ESP8266

- Mongoose OS firmware package name: `wifi-button2`.
- Gen1 HTTP endpoints expose identity, settings, button events, battery and wake reasons.
- `stm_esp_comm.c` references the Mongoose software SPI handle initialized from compiled configuration defaults. It sends individually selected bytes and waits between frame stages.
- `stm_spi_flash.c` and reset paths indicate the ESP application can communicate with and update the STM companion; the actual flash operation is not part of this project's reference application.
- rBoot selects app slots and stock update code handles associated SPIFFS data and upgrade flags. See [recovery](../../recovery/README.md).

## STM32

The embedded `sensor-btn.bin` contains a Cortex-M vector table, a jump-table command dispatcher for IDs 0–9, SPI framing, status generation, press-count branches and GPIO helpers. Register constants fit STM32L0. Exact device type, installed version, LED semantics and low-power circuit operation are not established.

The embedded image's CMD5 response contains version 8. This does not prove that the real device's STM32 currently runs version 8. See [command protocol](../reverse-engineering/stm32.md).

## Event and command flow (static)

```mermaid
sequenceDiagram
    participant S as STM32
    participant E as ESP8266 stock application
    participant A as Stock API
    E->>S: CMD1
    S-->>E: cached status (not cleared by reading)
    E->>S: CMD6 (no STM32 action established)
    E->>E: select L, SS, SSS or S by priority
    E->>S: CMD2 with control bit 1 (request clear)
    S-->>E: ACK (queued only)
    E->>A: event code and event counter
    S->>S: main loop applies clear and rebuilds cache
    E->>S: CMD8 after event delivery (re-arm PC15 input)
```

Without CMD8 the STM32 ignores further PC15 input until sleep or boot. At startup the stock application also sends CMD3 (press thresholds). The stock order is derived from [application semantics](../reverse-engineering/stm32-application-semantics.md). It was not captured on a device.

## Stock behavior observed via API

With USB attached, one tested device reported `ext_power`, revision `prod-2020-10`, batch 1, 86% battery / 4.08 V, and 12 h sleep configuration. Four press types were distinguished by the stock API:

| Reported event code | Observed action |
| --- | --- |
| S | Single press |
| SS | Double press |
| SSS | Triple press |
| L | Long press |

Event counters advanced for each action. These results validate the original application, not the mapping of STM status bits or ESPHome event behavior.
