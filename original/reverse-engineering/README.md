# Reverse engineering

All scripts in this directory are project-authored analysis tools. They do not execute manufacturer firmware. Most work on the exact locally supplied RC archive or its extracted images; the HTTP probes are bounded, read-only local-network diagnostics.

## Evidence map

| Area | Technical notes | Reproducible tools |
| --- | --- | --- |
| Stock ZIP manifest and hashes | [Original files](../files/README.md) | [stock_bundle_audit.py](stock_bundle_audit.py) |
| Embedded STM firmware, GPIO and commands | [STM32](stm32.md) | [stm32_firmware_extract.py](stm32_firmware_extract.py), [stm32_gpio_audit.py](stm32_gpio_audit.py), [stm32_protocol_audit.py](stm32_protocol_audit.py), [stm32_protocol.py](stm32_protocol.py) |
| ESP SPI schema/defaults and application call path | [ESP8266 SPI](esp8266-spi.md) | [esp_spi_schema_audit.py](esp_spi_schema_audit.py), [esp_spi_defaults_audit.py](esp_spi_defaults_audit.py), [esp_stm_transport_audit.mjs](esp_stm_transport_audit.mjs) |
| STM32 status, event, LED, timing and power-command semantics | [Application semantics](stm32-application-semantics.md) | [CMD1](stm32_cmd1_audit.mjs), [CMD2/3](stm32_patterns_audit.mjs), [CMD4/6](stm32_power_cmd_audit.mjs), [ESP event consumer](esp_event_consumer_audit.mjs), [event lifecycle model](stm32_event_lifecycle_model.mjs), [input gate and stock sequence](stm32_rearm_audit.mjs), [host policy design](stm32-host-event-policy.md) |
| ESP reset/companion updater; STM GPIO and low-power lifecycle | [Boot and power interfaces](../../hardware/boot-power-interfaces.md) | [ESP control audit](esp_gpio_control_audit.mjs), [STM hardware audit](stm32_hardware_audit.mjs) |
| Stock filesystem and migration | [Factory FS inventory](stock-filesystem-inventory.md), [stock FS migration](../../recovery/stock-fs-migration.md) | [inventory](stock_fs_inventory.mjs), [migration](stock_fs_migration_audit.mjs), [flags](stock_rboot_flags_audit.mjs), [model](stock_fs_recovery_model.mjs) |
| Bootloader and stock update code | [rBoot recovery analysis](../../recovery/rboot-analysis.md) | [rboot_recovery_audit.mjs](rboot_recovery_audit.mjs) |
| Live stock behavior | [Original software architecture](../software-architecture/README.md) | [stock_readonly_probe.py](stock_readonly_probe.py), [shbtn2_stock_log_probe.py](shbtn2_stock_log_probe.py) |

## Run offline

Prerequisites: Python 3.10+ and Node.js 20+. Run from the repository root with the exact RC archive at `original/files/local/SHBTN-2.zip`:

```sh
python original/reverse-engineering/stock_bundle_audit.py original/files/local/SHBTN-2.zip
python original/reverse-engineering/stm32_firmware_extract.py original/files/local/SHBTN-2.zip
python original/reverse-engineering/stm32_protocol_audit.py original/files/local/SHBTN-2.zip
python original/reverse-engineering/stm32_gpio_audit.py original/files/local/SHBTN-2.zip
python original/reverse-engineering/esp_spi_schema_audit.py original/files/local/SHBTN-2.zip
python original/reverse-engineering/esp_spi_defaults_audit.py original/files/local/SHBTN-2.zip
```

Extract the specific ESP files locally using your ZIP tool (or `tar` with ZIP support, e.g. bsdtar):
```sh
cd original/files/local
tar -xf SHBTN-2.zip wifi-button2-1.0/rboot.bin wifi-button2-1.0/wifi-button2.bin wifi-button2-1.0/fs.bin
cd ../../..
node original/reverse-engineering/esp_stm_transport_audit.mjs original/files/local/wifi-button2-1.0/wifi-button2.bin
node original/reverse-engineering/rboot_recovery_audit.mjs original/files/local/wifi-button2-1.0/rboot.bin original/files/local/wifi-button2-1.0/wifi-button2.bin
node original/reverse-engineering/stock_rboot_flags_audit.mjs original/files/local/wifi-button2-1.0/rboot.bin original/files/local/wifi-button2-1.0/wifi-button2.bin
node original/reverse-engineering/stock_fs_migration_audit.mjs original/files/local/wifi-button2-1.0/wifi-button2.bin
node original/reverse-engineering/stock_fs_inventory.mjs original/files/local/wifi-button2-1.0/fs.bin
```

The exact-image audits reject mismatching SHA-256 values rather than treating offsets from one build as generic firmware signatures. Use the [inventory](../files/shbtn2-1.14.1-rc1.inventory.json) to validate provenance. Never post raw disassembly or binaries.

## Read the stock device (optional, no firmware change)

Connect your own stock Button1 to USB so it remains reachable. Substitute the local IPv4 address of your own device:
```sh
python original/reverse-engineering/stock_readonly_probe.py 192.168.1.50 --watch 30
python original/reverse-engineering/shbtn2_stock_log_probe.py --host 192.168.1.50
```

The first probe queries `/shelly`, `/status`, `/settings` and `/input/0` (falling back to `status.inputs[0]`). The second queries only `/debug/log` and `/debug/log1`, extracts SPI pin declarations and discards all other log text. No settings changes or reboots are needed to run either tool. Private logs, IPs, device IDs and passwords must not be shared. Missing SPI log entries do not disprove the static mapping.

## Test without binaries or a device

```sh
python -m unittest discover -s original/reverse-engineering/tests -v
node --test original/reverse-engineering/tests/*.mjs
```

CI uses synthetic fixtures, including a local mock HTTP server. Do not fetch firmware or contact a real device in automated tests.
