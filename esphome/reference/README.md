# Reference ESPHome application

> **Diagnostics only. Never upload these builds to a stock SHBTN-2 as-is** (the lab image only follows its runbook). They establish buildability and testable driver behavior, not hardware compatibility.

## Configurations

| YAML | Purpose |
| --- | --- |
| [diagnostic_gpio.yaml](diagnostic_gpio.yaml) | Passive GPIO scan, no outputs from scan code, no deep sleep. Normal ESPHome eboot configuration, not stock OTA. |
| [diagnostic_gpio_gen1ota.yaml](diagnostic_gpio_gen1ota.yaml) | Passive GPIO diagnostic with build-only SHBTN-2 rBoot layout; no OTA receiver or confirmation. |
| [diagnostic_stm32_spi.yaml](diagnostic_stm32_spi.yaml) | Manual restricted SPI probe, no OTA. |
| [diagnostic_stm32_spi_gen1ota.yaml](diagnostic_stm32_spi_gen1ota.yaml) | Combined rBoot/SPI diagnostic, protected fallback AP and read-only boot config display; no OTA receiver or confirmation. |
| [shelly_button1.yaml](shelly_button1.yaml) | **Application** with Home Assistant entities, [shbtn2_button](components/shbtn2_button/) component. Built and host-tested; not yet verified on hardware. |
| [shelly_button1_standalone.yaml](shelly_button1_standalone.yaml) | The application as a **single file** for an ESPHome installation: components come from a pinned tag of this repository (credentials needed while it is private). |
| [lab_serial_first_boot.yaml](lab_serial_first_boot.yaml) | First serial trial on an opened, backed-up unit: access point, web page, OTA, manual STM32 reads. See the [runbook](../../recovery/serial-trial-runbook.md). |
| [legacy_direct_gpio.yaml](legacy_direct_gpio.yaml) | Historical application concept (synthetic GPIO schema check only); incorrect assumptions must not be used on stock hardware. |

## Build locally (no upload)

Install ESPHome 2026.12.2 in a suitable Python environment. Copy `secrets.example.yaml` to an ignored `secrets.yaml`, insert your own local WiFi and API credentials. Keep all physical GPIO placeholders invalid (the current SPI reference uses the fixed compiled defaults instead); a generic schema fixture for the legacy example exists only in CI.

```sh
cd esphome/reference
esphome config diagnostic_stm32_spi.yaml
esphome compile diagnostic_stm32_spi.yaml
esphome config diagnostic_stm32_spi_gen1ota.yaml
esphome --toolchain platformio compile diagnostic_stm32_spi_gen1ota.yaml
```

The rBoot configurations use the [local layout-only adapter](components/shbtn2_rboot_layout/) derived from the pinned [FreeShelly OTA Gen1 linker and wrappers](https://github.com/oxynatOr/free-shelly-ota/tree/15a03ed337d068e92f9122466a5b99295e706c3f/experimental/gen1), with Apache-2.0 license/notice preserved. The adapter rejects other partition layouts and any OTA backend. CI checks the linked wrappers and absence of the receiver, converts an image offline with the pinned conversion tool, validates its structure and checks 425,984 bytes maximum. It never uploads or publishes firmware artifacts.

The predecessor combined rBoot/SPI build was **380,672 bytes** (45,312 bytes below the limit); passive rBoot GPIO image 380,912 bytes. Names and repository paths have since been translated or reorganized; use current CI for new build sizes.

## Diagnostic behavior

The reference component [shbtn2_stm32](components/shbtn2_stm32/) does not initialize its GPIO outputs or communicate at boot, and the YAML default `allow_hardware_probe: false` disables the probe entirely. It is not a hardware-test authorization.

When a later approved lab build explicitly enables the probe, the following actions are defined:

- **Read STM32 Version (CMD5):** validate ACK, reply length and XOR, show version.
- **Read STM32 Raw Status (CMD1):** only after successful version 8; output five raw hexadecimal bytes. A failure relocks status. Minimum 500 ms between attempts.
- **Read rBoot Status** (combined build): manually reads 80 bytes from 0x7000, checks flash size, magic, normal mode, app/FS addresses, bounded ROM sizes and FS sizes; publishes only current/previous/unconfirmed/attempts/update and user_flags fields. It performs no flash write.

The GPIO bus releases its temporary outputs after each attempt. No automatic polling, no STM reset or flash, no LED control, no deep sleep or Home Assistant press events. The layout-only adapter has no application-level rBoot flash writer, update/revert receiver or time-based confirmation. The ESP8266 SDK itself may write RF calibration or system data; the reference is not guaranteed entirely flash-write-free. See [trial review policy](../../recovery/trial-policy.md).

The expected version value 8 is statically established by the embedded STM firmware, not measured on the board. CMD1 may change event flags.

## Legacy concept: application-level behavior

The historical direct-GPIO example illustrates single/double/long events, 25 ms debounce, LED feedback (white/green/red/blue), a bounded API wait (8 s), and an optional disabled-by-default battery/sleep mode. It is **not** a verified implementation of the physical button, LED or wake mechanism. The STM32 transport replaces these hardware assumptions.

See [software architecture](../software-architecture/README.md) and [recovery criteria](../../recovery/README.md).

## Application behaviour

Entities: button event (`single`, `double`, `triple`, `long`, `button2`, `wake`), external power, wake reason, last press, raw STM32 status and measurement, version, three LED mode numbers, network diagnostics. On battery the unit powers off 10 s after delivering to Home Assistant, after 60 s if Home Assistant never connects, and at the latest after 150 s (5 min without stored Wi-Fi). On external power it stays on; use that for updates. Events not delivered before power-off are lost. Open points: [open items](../../original/reverse-engineering/open-items.md).
