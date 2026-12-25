# Fail-closed rBoot trial policy (review only)

> Open risk (static analysis, unverified): the STM32 may cut ESP8266 power a few minutes after start unless CMD4 is sent or USB power is detected. On stock firmware, USB kept the device reachable for over six minutes and unplugging ended it at once ([observations](../hardware/observations.md#usb-removal)). Keep USB connected throughout; that this also holds for other firmware is assumed. Any trial or OTA must first establish a stable supply; see [outputs at teardown](../original/reverse-engineering/stm32-application-semantics.md).

## Evidence and decision

The exact stock loader's normal valid-slot path permits one unconfirmed boot, then selects the previous slot while leaving byte 7 set. See [rBoot analysis](rboot-analysis.md). The stock app may also inspect the previous FS and upgrade flags. No software-only proof of restoration follows from slot selection.

The pinned upstream Free-Shelly OTA `gen1_ota` component uses a positive time delay (default 10 s); its loop can clear bytes 7/8 and erase/rewrite the config sector independently of application health. A 24 h delay is not a disable option. The reference now uses the local [layout-only adapter](../esphome/reference/components/shbtn2_rboot_layout/): build/linker glue and RF/cache wrappers only; no receiver, OTA backend, timer, reboot action, revert or config writer. The SDK may still write system/RF sectors. Cache mapping falls back to bank 0 on invalid config as upstream did, which is not an independent proof of the actual running image.

## Review model

The dependency-free [policy](host/shbtn2_rboot_trial_policy.h) is intentionally not wired to a device writer or confirmation button. All missing, invalid or unknown evidence blocks review. The only possible positive result is `EligibleForReview`, **not authorization or execution of a flash operation**.

| Evidence | Required condition |
| --- | --- |
| Boot and layout | Independently verified exact loader, normal configuration read, actual executing slot, both 2 MiB sizes, magic/version/normal mode, app/FS addresses, nonzero bounded ROM sizes and expected FS sizes |
| Trial state | Candidate and previous distinct, both 0 or 1, equal intended slots; executing slot equals candidate; unconfirmed=1, attempts=1 |
| Stock update flag | Byte 9 demonstrably 0 (conservative gate, **not** an inferred necessary stock state) |
| Stock FS request | Full 32-bit user_flags at offset 76 demonstrably 0; stock handler tests any nonzero word ([evidence](stock-fs-migration.md)) |
| Recovery | Verified physical recovery route and previously validated alternate stock image and FS, evidence bound to previous slot |
| Functional health | WiFi, native API and validated STM32 exchange; passive/SPI-disabled diagnostics cannot qualify |
| Explicit authorization | Fresh, current-session decision bound to the exact candidate and previous slots |

Evidence is bound to an independently assigned nonzero boot-session identifier and a monotonic 64-bit time base; future timestamps, other sessions, and observations older than 30 s are rejected. The 30 s bound is an experimental review-policy rule, not a stock boot timeout. Physical recovery evidence may be re-attested for the session, never assumed from a past build. Real evidence producers and durable consent/rollback mechanisms are intentionally not implemented.

```mermaid
flowchart TD
    Start[Read evidence only] --> Valid{All exact boot invariants?}
    Valid -->|No| Block[Blocked]
    Valid -->|Yes| Recovery{Recovery route and alternate app/FS verified?}
    Recovery -->|No| Block
    Recovery -->|Yes| Health{Fresh WiFi/API/SPI and session-bound owner approval?}
    Health -->|No| Block
    Health -->|Yes| Review[Eligible for separate review only]
    Review --> NoWrite[No confirmation or write action]
```

[Host tests](../esphome/reference/tests/test_rboot_trial_policy.cpp) cover both slot directions, fallback state, malformed flags, missing/wrong/stale evidence, time boundaries and authorization mismatch. Real flash contents, physical recovery and stock FS upgrade behavior remain open. No automatic reboot is used to trigger fallback, and no new OTA route is introduced. CI compiles the two layout-only diagnostic targets, checks absence of the upstream receiver and its confirmation symbols, and converts offline with the pinned upstream conversion tool.
