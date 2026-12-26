# Current engineering status

Repository baseline: `00.00.02` (import from predecessor HomeAssistant `00.00.79`, 2026-12-24). Current version: [VERSION](VERSION). CI/PR status lives in GitHub; do not duplicate long logs here.

## Verified baseline

- Model SHBTN-2 Gen1; stock HTTP single/double/triple/long press events; logical revision prod-2020-10, batch 1. No physical PCB inspection.
- Exact RC package build `20231107-163903/v1.14.1-rc1-g0617c15`; archive, ESP and embedded STM hashes: [inventory](original/files/shbtn2-1.14.1-rc1.inventory.json).
- Stock ESP code uses Mongoose GPIO SPI: GPIO12 MISO, 13 MOSI, 14 SCLK, 15 CS0; mode 3, MSB, CS LOW per byte; dummy AA, ACK 79/NACK 1F, up to 5 ACK reads, three 50 µs waits. GPIO16 reset path; GPIO4 asserted before companion updater reset, released after ACK, strong boot-select candidate. [Evidence](original/reverse-engineering/esp8266-spi.md).
- STM32L0-compatible register map; exact part, electrical nets unverified. Embedded CMD5 version 8; CMD1 five raw bytes plus checksum; CMD1 returns a cached, non-clearing snapshot. [Evidence](original/reverse-engineering/stm32.md).
- [Application semantics](original/reverse-engineering/stm32-application-semantics.md) (static, not live): stock maps byte 0 bits 02/08/10/04 to L/SS/SSS/S by priority; CMD2 = three pin patterns plus conditional clear (ACK means queued only; a queued clear can erase an unpublished event, a second CMD2 can overwrite it); CMD3 = period/multi-press/long-press; CMD4 = keep-awake echo (nominal seconds); CMD6 has no established action; one PC15 event disarms PC15 until CMD8, sleep or boot; thresholds are zero until CMD3.
- **Power risk (assumed, unmeasured):** PA1 falls at teardown; without CMD4 or PB6/USB the ESP may lose power after roughly 2–4 minutes, including during OTA. A pure gated [command writer](esphome/software-architecture/command-writer.md) exists, not connected. No event ID, so exactly-once is not established.
- [ESPHome reference](esphome/reference/README.md): strict host-tested pure protocol/client/byte/GPIO layers, fixed pin set, 5 µs experimental half-period, default disabled SPI, CMD5 gate for CMD1, 500 ms interval; no LED/reset/sleep or HA events.
- Original rBoot config 0x7000, dual app/FS slots. One unconfirmed trial then previous slot; byte 7 remains set and stock checks it. [Evidence](recovery/rboot-analysis.md).
- Predecessor build: 380,672 B combined rBoot-SPI image versus 425,984 B limit; passive rBoot 380,912 B. Migrated English-label builds measured 380,672 B (STM32 SPI) and 380,880 B (passive GPIO); check current CI for subsequent sizes.
- Both rBoot diagnostic builds now use the fixed [layout-only adapter](esphome/reference/components/shbtn2_rboot_layout/); no automatic confirmation, OTA/revert receiver or application-level config writer. SDK RF/system writes remain possible.
- Stock FS migration: offset 76 user_flags bit0 set by updater; fallback leaves it unchanged; handler tests entire word, mounts previous FS, filters filenames/skips existing destinations, clears bit0 only and ignores config-writer result. Config writer erases sector 7 and writes 84 B; no tail restoration/readback. [Evidence](recovery/stock-fs-migration.md).
- Exact factory FS has five active files, 264 active data pages, six active index pages; not a personalized backup. [Inventory](original/reverse-engineering/stock-filesystem-inventory.md).
- [Review-only trial policy](recovery/trial-policy.md) requires exact slot/layout/flags, physical recovery, alternate app/FS, fresh session-bound WiFi/API/SPI and scoped manual authorization; requires zero user_flags and bounded ROM sizes. Mock tested; no runtime evidence provider or write action.

- [Private readback plan and offline verifier](recovery/backup/README.md): two exact 2 MiB captures, full map and config sector, bound layout/flags, factory comparison and redacted report. Local synthetic tests pass; no actual device capture. Recovery-ready remains false.

- [Boot/power interfaces](hardware/boot-power-interfaces.md): stock GPIO16 nominal reset timing; GPIO4 updater phase; STM32 PA1 SPI lifecycle, PA4–PA7 AF0, PC14 status pulse, other GPIO mode evidence and STM32 low-power PWR/SLEEPDEEP/WFI path. Physical nets/exact MCU/USB data interface remain unverified; FCC 2024 exhibit metadata only.

## Open blockers and next milestone

Offline event model, host policy, command writer and [session controller](esphome/software-architecture/session-controller.md) are done. [Stock observations](hardware/observations.md): each battery press boots the ESP fresh and is reported; PC15=button and PB6=external power are strongly supported, PA1 as power switch is not shown. [USB removal](hardware/observations.md#usb-removal) after long operation ends the awake phase at once, so any OTA needs USB connected throughout. [Board inspection](hardware/board-inspection.md): serial download mode works and two identical 2 MiB backups exist with the owner. rBoot and the slot 0 application are identical to the archived RC; configuration is stable (current 0, previous 1, user_flags 0). Restore by writing is untested. The lab image was written over serial: ESPHome boots and the access point works, but the web page does not load (open, [runbook](recovery/serial-trial-runbook.md)). On the home network the web page works and CMD5 (version 8) and CMD1 succeed on hardware; HTTP over the device AP still fails. On battery without wires the unit powered off after about 3 min, matching the default keep-awake. Application `shelly_button1.yaml` runs on the owner's unit: events reach Home Assistant on battery and it stays off after power-off (owner observation, 00.00.30); [open items](original/reverse-engineering/open-items.md). No USB device enumerates. A partly explained 63 s shutdown delay after short USB operation remains.

1. Preserve enclosure-closed/OTA preference. Establish whether non-invasive USB data access exists, verify PCB UART/boot/power-access evidence and obtain explicit owner approval for any full-flash reads; preserve device data privately. Determine actual installed bootloader, executing slot, alternate stock app and personalized FS validity. The offline verifier/review policy cannot approve a write.
2. Design a recoverable, separately authorized runtime confirmation/recovery mechanism only after the hardware/stock evidence is established; power-loss and stock FS behavior remain unverified.
3. Only in an approved recoverable lab trial: confirm SPI electrical timing and live CMD5 version, correlate CMD1 on real presses/acknowledgement.
4. Verify LED/battery/power commands, wake/cold-start and restore/repeat-update behavior before declaring a functional port.

## Working rules

[AGENTS.md](AGENTS.md); evidence belongs in technical notes and reproducible tools. No hardware flashed. No manufacturer files, acquisition locators, private settings or generated firmware in Git. Original source records and bytes are archived separately with restricted access.
