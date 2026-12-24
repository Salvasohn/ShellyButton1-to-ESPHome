# Original rBoot and stock recovery analysis

The SHA-256-bound `rboot_recovery_audit.mjs` reads the exact RC bootloader (2,320 bytes) with SHA-256 `ff89425505fcf82e9ad12096d7747f89a5bff3e8cbe3849a0b963daa9a775c94` and the matching stock ESP application, validates E9 image structure/XOR, literal loads and instruction anchors. It produces a deliberately restricted RAM model of the normal boot branch. It never writes flash or contacts hardware.

## Layout

```text
0x000000  rBoot                           (0x1000 sector)
0x007000  rBoot config                    (0x1000 sector)
0x008000  App slot 0                      (0xB3000 capacity)
0x0BB000  Filesystem 0                    (0x40000)
0x108000  App slot 1                      (0xB3000 capacity)
0x1BB000  Filesystem 1                    (0x40000)
0x1FB000  RF calibration reservation
0x1FC000  Stock RF init/system parameters
0x200000  End of 2 MiB flash
```

The stock manifest and the bootloader's literal table (IRAM 0x4010008C–0x401000AC) agree; read/default stores at 0x40100268–0x401002E5. The bootloader identifies as rBoot v1.2.1-cesanta1. The uploaded image header contains a flash-size placeholder, not a live device header.

## Normal valid-slot selection

| Config byte | Role |
| --- | --- |
| 0/1 | Magic 0xE1/version 1 |
| 3 | Current slot |
| 5 | Slot count 2 |
| 6 | Previous slot |
| 7 | Unconfirmed flag |
| 8 | Attempt counter |
| 9 | Stock-update flag (fw_updated, separate) |
| 76 | 32-bit user_flags; stock updater sets bit 0 for FS migration |

```mermaid
flowchart TD
    Start[Normal valid-slot boot] --> U{Byte 7 nonzero?}
    U -->|No| C[Select current slot]
    U -->|Yes| A{Byte 8 zero?}
    A -->|Yes| F[Set attempts to 1; select current slot]
    A -->|No| R[Select previous slot; clear bytes 8 and 9]
    F --> W[Write config sector]
    R --> W
    W --> V[Separate image validity / load path]
    C --> V
```

The normal branch at 0x40100390 checks byte 7; 0x401003A1–0x401003B5 increments attempts from 0; 0x401003B8–0x401003D2 copies previous to current, resets bytes 8 and 9 **without clearing byte 7**. The actual config erase/write path appears at 0x4010058D–0x401005A3 (sector 7). The selected image must still pass separate checks; the model does not simulate invalid-image scanning, GPIO-selected boot or flash power loss.

For a valid trial in slot 1, previous slot 0, unconfirmed=1, attempts=0, first boot chooses 1 and sets attempts=1; next normal unconfirmed boot chooses 0 and clears attempts/update flag while leaving unconfirmed set. Both directions are tested. A confirmed but unreachable image does not enter this fallback branch simply because WiFi is missing.

## Stock application after fallback

The stock application reads byte 7 at 0x40249975–0x40249989 before the FS upgrade handler (call at 0x402753A1 → 0x402486D0). The handler also checks config offset 76, uses the previous FS slot and includes a previous-filesystem mount failure path. Separate OTA status logic checks byte 9 at 0x402488C4; config setter 0x40248948–0x40248965 writes bytes 7 and 9. The new [stock FS migration analysis](stock-fs-migration.md) establishes the nonzero user_flags test, previous-slot mount, copy filter, bit0-clear and sector-write behavior. The normal fallback leaves user_flags unchanged; clearing fw_updated is not equivalent to ruling out migration. Selecting the previous app does not by itself prove successful stock boot/FS recovery.

The pinned experimental backend normally confirms boot after 10 s regardless of functional SPI/API health. Its explicit revert logic checks the other image and clears the relevant flags, but relies on a reachable application and safe single-sector flash writes. This is demonstrated by upstream for other models, **not** our SHBTN-2. The former reference's 24 h delay only postponed automatic confirmation. Both current rBoot diagnostic builds use a [layout-only adapter](../esphome/reference/components/shbtn2_rboot_layout/) and do not compile the OTA receiver. The [review-only policy](trial-policy.md) rejects unknown physical recovery, app/FS or functional evidence.

## Reproduce

See [original reverse engineering](../original/reverse-engineering/README.md) for extraction and invocation of [rBoot audit](../original/reverse-engineering/rboot_recovery_audit.mjs). Both exact RC images and all six synthetic Node tests were reverified against the restricted, hash-matched original archive on 2026-12-24. No live device was contacted.

See the [recovery plan](README.md) for remaining gates; [upstream pinned rBoot backend](https://github.com/oxynatOr/free-shelly-ota/tree/15a03ed337d068e92f9122466a5b99295e706c3f/experimental/gen1) for its own limitations.
