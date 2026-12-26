# Changelog

## 00.00.32 — 2026-12-26

- Remove the web server and web OTA from the application.
- Add `stay_awake` to trace the measurement: no power-off, value reported every minute. Static analysis: the STM32 samples at start and then at most about once per hour. Not verified on hardware.

## 00.00.31 — 2026-12-26

- Owner observation: 00.00.30 ended the restart loop on battery.
- Show the project version tag in Home Assistant; remove the restart button and the `button2` event.
- Handle OTA hold-awake inside the component instead of YAML hooks.
- Faster delivery: static IP from three new secrets, shorter wait after Home Assistant subscribes. Effect not measured.

## 00.00.30 — 2026-12-26

- Countermeasures for the restart about every 14 s on battery: keep GPIO16 an input, switch Wi-Fi off before CMD4(0), stay off the bus afterwards, retry after 5 s. Static analysis points to a reset of the STM32 after power-off; cause unproven, not verified on hardware.
- Clear the STM32 startup reason once per boot and publish the ESP reset reason, to tell an ESP-only restart from an STM32 reset.

## 00.00.29 — 2026-12-26

- Remove the `wake` event. Record the owner's observation that on battery the unit now connects but restarts about every 14 s; cause open.

## 00.00.28 — 2026-12-26

- Fix an application defect that powered the unit off right after boot on battery (timestamps newer than the loop clock underflowed); move the decision into a host-tested function.
- Owner feedback: remove LED mode numbers and "Last press", make external power, wake reason and restart diagnostic, use the owner's device and secret names. Not yet verified on hardware.

## 00.00.27 — 2026-12-26

- Add a single-file configuration that loads the components from the 00.00.26 tag; built from an empty directory.

## 00.00.26 — 2026-12-26

- Add the Home Assistant application (`shbtn2_button`, `shelly_button1.yaml`), session support for power-off, LED patterns and OTA keep-awake, and the list of incompletely reverse-engineered features. Power and event logic reviewed by a second agent; not yet run on hardware.

## 00.00.25 — 2026-12-26

- Record the battery power-off observation (about 3 min without CMD4) and the open exception with adapter wires attached.

## 00.00.24 — 2026-12-26

- Record the first successful STM32 communication from ESPHome on hardware (CMD5, CMD1) and the working web page on the home network.

## 00.00.23 — 2026-12-26

- Add a small Improv Serial client to send home Wi-Fi credentials from the owner's computer; its frame is accepted by the parser used in the image (host check).

## 00.00.22 — 2026-12-26

- Add Improv Serial and a connection flag to the lab image; record that HTTP over the access point fails while the ESP stays alive.

## 00.00.21 — 2026-12-26

- Record the owner's first ESPHome boot on hardware and add a liveness log line to the lab image for the unresolved web page problem.

## 00.00.20 — 2026-12-25

- Add the first serial trial image configuration (access point, web page, OTA, manual read-only STM32 probe), its runbook with restore, and a CI build. Built offline; not written to any device.

## 00.00.19 — 2026-12-25

- Record owner-performed serial download mode, the verified header assignment, two identical full backups and the match of bootloader and running application with the archived RC. No firmware write.

## 00.00.18 — 2026-12-25

- Record the owner-observed UART0 boot log: TX pad, bootloader, flash size, running slot and installed build. No identifiers recorded; no write to the device.

## 00.00.17 — 2026-12-25

- Add the owner's board photos (metadata removed) and record multimeter measurements of the 6-pad header. No device access by the assistant.

## 00.00.16 — 2026-12-25

- Record the photo-based board inspection of an opened unit (MCU STM32L031G6, candidate programming header, second button). No electrical measurement, no device access by the assistant.

## 00.00.15 — 2026-12-25

- Record the owner-performed USB enumeration check: no device on a PC with a data-capable cable; no closed-enclosure flash access over USB found. No runtime change.

## 00.00.14 — 2026-12-25

- Record the owner-performed one-second polling run: immediate loss of the stock device on USB removal after long operation, matching the static prediction. No runtime change.

## 00.00.13 — 2026-12-25

- Record an unexplained 63 s delay after USB removal; audit the stock 1 s shutdown timer, sleep conditions and STM32 deadline reload. No device access by the assistant.

## 00.00.12 — 2026-12-25

- Record owner-performed stock API observations (fresh boot per battery press, wake press reported, USB wake reason) without device identifiers.
- Audit CMD7 backup registers, `event_cnt` persistence and the wake-reason table (rearm audit now 67 STM and 44 ESP ranges); correct the CMD3 resend advice.

## 00.00.11 — 2026-12-25

- Add a pure, default-disabled STM32 session controller (keep-awake first, confirm-zero events, CMD8 re-arm, one shared minimum gap) with host tests; the command writer gains a spacing setter with an unchanged 500 ms default. Not connected to the component.
- Add an unexecuted, staged hardware measurement plan. A public-source search found no citable teardown or flashing report for this model. No device access.

## 00.00.10 — 2026-12-25

- Add a pure, default-disabled CMD2/3/4/8 command writer with host tests; not connected to the ESPHome component.
- Audit wire format, parser limits and output states at teardown/sleep (rearm audit now 63 STM and 35 ESP ranges); record the unverified power-loss risk for OTA and recovery. No device access.

## 00.00.09 — 2026-12-25

- Audit the PC15 input gate, CMD8/CMD9 and the stock startup/event/shutdown command sequence (34 STM and 30 ESP ranges, 8 tests).
- Add a host event-policy design with CMD8 re-arming and bounded exhaustive interleaving tests; extend the lifecycle model with the input gate. Design and host tests only; no runtime change, no device access.

## 00.00.08 — 2026-12-25

- Add a review-only CMD1/CMD2 event-lifecycle host model with hash-bound anchors (29 ranges, 6 RAM literals) and 12 synthetic tests covering duplicate, erased and overwritten requests, merged events and the start window. No runtime change, no device access.

## 00.00.07 — 2026-12-25

- Add exact-image audits of STM32 application semantics: CMD1 caching and conditional clear, CMD2 pin patterns, CMD3 timing, CMD4 keep-awake echo, CMD6 and the stock ESP event selector (62 anchored ranges, 14 synthetic tests). Static evidence only; runtime reference unchanged.
- Document the semantics and replace the earlier candidate-bit table.
- Add Claude Code entry points (`CLAUDE.md` imports of `AGENTS.md`) and subagent role definitions.

## 00.00.06 — 2026-12-24

- Reconstruct stock GPIO4/16 reset and companion bootloader-entry call chain, timing arguments and distinct updater SPI mode field; compare against ST bootloader documentation without assuming actual BOOT0/reset wiring.
- Audit embedded STM32 SPI lifecycle, pin modes, status-snapshot pulse, ADC-related output, CMD2 descriptors and Stop-mode-style PWR/SLEEPDEEP/WFI path; do not assign physical latch, switch or LED nets from code alone.
- Document USB/ROM access constraints, candidate FCC exhibit metadata and non-invasive owner-approved observation path. Two exact-image audits and six synthetic tests passed locally. No hardware connection, readback or runtime changes.

## 00.00.05 — 2026-12-24

- Specify an owner-approved future read-only ESP8266 acquisition using pinned esptool, two independent complete 2 MiB readbacks and private local storage.
- Add offline full-region verification and default fingerprint redaction, exact RC factory-prefix/FS comparisons and bounded rBoot-layout checks; recovery remains blocked independently of capture matching.
- Add seven synthetic tests, including CLI and same-file rejection. No hardware access, acquisition or firmware changes.

## 00.00.04 — 2026-12-24

- Reconstruct stock user_flags producer, migration, commit/revert and exact 80-byte read / 84-byte config-write operations; distinguish app ROM default size from slot capacity.
- Audit factory SPIFFS geometry, live/stale page index and five files; retain configuration/authentication values privately, not in reports.
- Add hash-bound instruction/FS audits and synthetic preflight model; add review gate and read-only diagnostic user_flags/ROM-size checks. No new writer or OTA receiver, no hardware action.

## 00.00.03 — 2026-12-24

- Reproduce the exact stock rBoot audit against hash-matched original images (six Node tests).
- Replace both diagnostic rBoot receiver configurations with a fixed, layout-only adapter, preserving upstream Apache-2.0 attribution and mandatory RF/cache wrappers; remove the unconditional confirmation timer and OTA/revert receiver.
- Add a pure fail-closed trial review policy and strict mock tests (both slot directions, fresh session-bound evidence, prior app/FS, health and owner authorization); no runtime confirmation or write.
- Add CI rejection tests for wrong layout/OTA and inspect the linked images for wrappers and absence of receiver symbols. Physical recovery remains unverified.

All version numbers in this repository follow `XX.XX.XX`; source-project version ranges below are historical provenance, not tags in this repository.

## 00.00.02 — 2026-12-24

- Import and reorganize the completed HomeAssistant research through version 00.00.79 in an independent English-language repository.
- Preserve Python/Node/C++ analysis and tests; translate documentation and ESPHome UI labels; require an explicit private host in stock log probe.
- Document hardware, stock software architecture, porting strategy, reference application and rBoot recovery. Record original-file hashes and build IDs, not third-party binaries or acquisition locations; retain acquisition records only in the restricted internal archive.
- Add MIT license for project-authored material, attribution, compact status and agent rules, PR-only compile/test checks and immutable version-tag workflow.
- Consolidate the unreleased bootstrap into one clean feature commit; no hardware installation, new physical test or confirmed recovery.

### Prior engineering milestones (2026-12-23/24; predecessor 00.00.68–00.00.79)

- Inspected stock Mongoose ZIP manifests and built a model-specific experimental rBoot configuration.
- Reconstructed the embedded STM firmware and command lengths; identified candidate press masks, then prepared transport-independent protocol core and restricted client.
- Established STM-side GPIO register operations, ESP stock configuration schema and compiled SPI defaults; correlated the active stock STM software SPI path and reset references.
- Added injected GPIO byte bus, manual ESPHome probe and strict mock tests (00.00.78); verified both ordinary diagnostic build targets.
- Verified original rBoot fallback branch and stock FS upgrade concern, built combined rBoot/SPI trial candidate (00.00.79), converted image 380,672 bytes and size check passed. Details in [rBoot analysis](recovery/rboot-analysis.md).
