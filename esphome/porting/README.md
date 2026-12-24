# Porting plan

## Objective

Use the ESPHome ESP8266 application, retaining the STM32 companion firmware. Preserve the stock device's button action recognition, feedback, battery and wake behavior without relying on unsupported GPIO guesses.

## Stages

| Stage | Acceptance criteria | State |
| --- | --- | --- |
| 0 — Stock baseline | Record model/build, preserve inventory, obtain recovery evidence | Partial: stock HTTP and exact archive established; full private flash backup unavailable |
| 1 — Offline protocol | Reproduce frame and response lengths, verify checksums and transport | Passed for exact RC images and host tests |
| 2 — Reference build | Build manual CMD5/CMD1 driver and rBoot candidate within image size | Passed in predecessor CI |
| 3 — Recovery gate | Explicit review-only health gate, bounded rollback, verified stock slot, WLAN fallback, STM power/latch analysis | Partial: host policy and layout-only build; actual recovery/evidence providers open |
| 4 — Controlled lab trial | Verify pin wiring/clock and CMD5 version on a recoverable USB-powered unit | Open |
| 5 — Status correlation | Capture five raw bytes after no press, single, double, triple and long; check clearing | Open |
| 6 — Functional app | Verified actions, LED behavior, battery data and power controls, no false Home Assistant acknowledgement | Open |
| 7 — Battery + recovery | Wake, first-press handling, endurance, repeat OTA/revert and recovery tests | Open |

No progression from a passed source build to flashing is implied.

## Reference vs final application

The [reference configurations](../reference/README.md) deliberately expose diagnostics rather than implementing full button semantics. The legacy direct-GPIO experiment is retained only to capture desired application-level behavior; assumptions about its button input and independent RGB PWM outputs are superseded by the companion-MCU findings.

The normal ESPHome ESP8266 OTA backend uses eboot and cannot install directly onto the stock rBoot layout. The [rBoot recovery plan](../../recovery/README.md) must be satisfied before any hardware trial.

## Next engineering milestone

The reference no longer includes automatic boot confirmation or an OTA receiver. The [review-only policy](../../recovery/trial-policy.md) has strict synthetic tests and no write path. Establish actual installed bootloader, executing slot, alternate stock app and FS and a physical recovery route before connecting any functional evidence producer. Actual flash and stock filesystem behavior remain unverified.
