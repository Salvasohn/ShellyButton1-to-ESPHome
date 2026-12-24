# Shelly Button1 to ESPHome

Independent open-source research and engineering project for the **Shelly Button1 Gen1, model SHBTN-2** (ESP8266 with an STM32 companion controller).

> **Experimental — not ready to flash.** The current reference firmware builds, and the stock protocol and rBoot layout have been reconstructed from the analyzed firmware images. The physical board, wake/power-latch behavior and a successful wireless recovery have not been verified. Do not upload a generic ESPHome binary or a candidate OTA package to the stock device.

## Project scope

| Area | Contents |
| --- | --- |
| [Hardware architecture](hardware/README.md) | Device variant, MCU roles, reconstructed SPI wiring, power and unknown connections |
| [Original Shelly application](original/README.md) | Stock firmware inventory, software architecture, reverse-engineering evidence and reproducible analysis tools |
| [Shelly Button1 → ESPHome](esphome/README.md) | Porting strategy, reference ESPHome configurations, driver and software architecture |
| [ESPHome → Shelly Button1](recovery/README.md) | rBoot slot selection, recovery design, acceptance criteria and limitations |
| [Development status](STATUS.md) | Compact source of truth for current work, evidence and next milestone |
| [Contributing](CONTRIBUTING.md) | Reproducible tests, reports and development workflow |

## Current capabilities

- Read-only diagnostics of a stock device via documented Gen1 HTTP endpoints.
- SHA-256-bound analysis of stock ESP8266 and embedded STM32 firmware, without publishing manufacturer images.
- Reconstructed software SPI transport: GPIO12/13/14/15, mode 3, MSB first, active-low chip select per byte.
- C++ protocol core, restricted CMD5/CMD1 client, and a manually armed GPIO SPI adapter.
- Separate rBoot-layout-only diagnostics with protected fallback WiFi and read-only boot configuration display; no OTA receiver or automatic confirmation.
- Host-tested fail-closed recovery review policy, with no confirmation or flash action.
- Offline tests and CI builds; **no actual SHBTN-2 flash or electrical measurement yet**.

## Start with research, not installation

Use the [original files inventory](original/files/README.md) to verify a matching authorized firmware package acquired independently. Run the [offline audit tools](original/reverse-engineering/README.md) and review the [hardware evidence](hardware/README.md). If you have a stock device, its HTTP API can be inspected without installing custom firmware.

For developers: the [reference application](esphome/reference/README.md) provides reproducible build instructions; the [recovery design](recovery/README.md) describes the remaining blockers.

## License and project history

Project-authored code and documentation: [MIT](LICENSE). Manufacturer images and dependencies retain their respective rights; see [NOTICE](NOTICE.md).

This repository starts its publication-oriented development history at version `00.00.02`, importing the engineering baseline developed through version `00.00.79` of the predecessor HomeAssistant project (24 December 2026). See [CHANGELOG.md](CHANGELOG.md) for milestones.
