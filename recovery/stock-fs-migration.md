# Exact stock filesystem migration and rBoot configuration

## Scope and evidence

Exact SHBTN-2 RC stock application and bootloader SHA-256 verified against the restricted original archive; [factory FS inventory](../original/reverse-engineering/stock-filesystem-inventory.md) independently verifies the exact 262,144-byte image. All findings below describe the static binary, not a live flash readback. The comparison [historical rBoot header](https://github.com/cesanta/mongoose-os/blob/1236cde805bd6dfaee53b5a1e0116d3e837138a8/platforms/esp8266/rboot/rboot/rboot.h) names the fields; it is not proof of the exact source revision compiled by Shelly. [Historical normal boot source](https://github.com/cesanta/mongoose-os/blob/1236cde805bd6dfaee53b5a1e0116d3e837138a8/platforms/esp8266/rboot/rboot/rboot.c) agrees with observed branch anchors.

| Offset | Field (upstream name) | Exact stock evidence |
| --- | --- | --- |
| 3 / 6 | current_rom / previous_rom | slot selection, update and setter |
| 7 | is_first_boot | startup conditional and trial/fallback branch |
| 8 | boot_attempts | first attempt increment; fallback resets |
| 9 | fw_updated | status code reads this independently (0x402488C4) |
| 12 / 16 | ROM addresses | slot app addresses |
| 28 / 32 | roms_sizes | default 0xB2FF0 at 0x401000AC; stores at 0x401002D0/D2. Stock updater replaces target size; not the 0xB3000 partition capacity |
| 44 / 48 | fs_addresses | indexed previous mount selection |
| 60 / 64 | fs_sizes | indexed previous mount selection |
| 76 | user_flags (32-bit) | update preparation ORs bit 0; FS handler tests the whole word; clears only bit 0 on success |

## Flag transitions

- Stock update preparation 0x40247C5F–0x40247C9F writes target app/FS addresses and sizes from the updater request, current/previous slots, first_boot=1, attempts=0, fw_updated=1 and user_flags |= 1, then calls the config writer.
- Normal rBoot fallback 0x401003B8–0x401003D2 selects previous, clears attempts and fw_updated, **does not clear first_boot or user_flags**. The resulting current and previous config slots may be equal.
- Status translation at 0x402488AA reads fw_updated and reports the derived status, not proof of filesystem integrity.
- Setter 0x40248928 validates requested slot indices, writes current/previous, sets bytes 7 and 9 from request byte 4 XOR 1, clears attempts and the whole user_flags word, then writes config. Its commit caller 0x402487A0 preserves slots; revert caller 0x402488E0 selects the other current slot. Both are conditioned on status indicating an update. These are stock call paths, not a recommendation to invoke them.

## Filesystem migration handler

Caller 0x4027539C–0x402753BC invokes the handler at 0x402486D0 and aborts initialization on a negative result. At 0x402486DD–0x402486E7 it reads config and tests user_flags as a full word. A zero value returns 0 without mounting, copying or writing. Nonzero enters previous-FS handling.

```mermaid
flowchart TD
    Start[Handler invoked] --> Flags{user_flags nonzero?}
    Flags -->|No| Done[Return 0, skip]
    Flags -->|Yes| Mount[Mount previous slot as /old]
    Mount --> OK{Mount succeeds?}
    OK -->|No| Fail1[Return -1]
    OK -->|Yes| Copy[Enumerate and conditionally copy /old to root]
    Copy --> Success{Copy helper success?}
    Success -->|No| Fail2[Return -2]
    Success -->|Yes| Clear[Clear bit 0, write config]
    Clear --> Result[Return 0, writer result ignored]
```

- 0x402486ED–0x40248721: byte 6 previous slot selects FS address at config+44+4*previous and size at +60+4*previous. Mount helper 0x4025F41C constructs a flash partition on sfl0 and mounts oldroot at /old; return zero gives -1. VFS autodetect at 0x40279842–0x40279870 tries LFS and SPIFFS (block/erase 4096, page 256). No explicit format call observed on this path; driver side effects are unverified.
- 0x40248743 calls merge helper 0x40249E28 -> 0x402499A8. It enumerates /old, builds source/destination paths and selectively copies to root. The helper at 0x40276EF4 filters filenames containing schema.json, index.html, .png, js.class, js.js, index.css, ca.pem or chfw.json; names starting with log_ are skipped. The indexed literal table 0x40276ECC–0x40276EF0 and ROM strstr pointer at 0x402553F8 support these conditions. Other files are copied only when destination stat (0x40276FBE) returns nonzero. A stat failure is not proof of file absence.
- Copy helper 0x40250F30 opens source/destination and transfers in 128-byte chunks; errors fail. Existing destinations are skipped by the preceding filter, **not compared or JSON-merged**. Source mount is cleaned up after the helper. Copy-helper failure returns -2; on success 0x40248760–0x4024876B masks bit0 off user_flags and calls the config writer, without checking its return. High bits remain set; the handler tests any nonzero word.
- Stock factory FS contains passwd, cert.pem, sensor-btn.bin, index.html.gz and conf0.json, but is not a copy of personalized configuration. A fallback can select the same config slot for source and current; actual root mount/alias and driver behavior require live evidence.

## Sector-write hazard

Exact reader 0x40252DCC reads 80 bytes from 0x7000 and copies them without checking the read result. Exact writer 0x40252E00 copies the 80-byte configuration plus 0xFFFFFFFF, erases sector 7 and writes only 84 bytes at 0x7000. IRAM wrappers 0x401018AC and 0x40101B96 resolve to ROM erase/write, check return statuses, but no readback. Rest of the sector is not restored; whether any live tail data exists is unknown. A power cut or operation failure can leave config invalid. The stock migration caller returning zero does not establish persisted flags or functional recovery. The historical [rBoot API source](https://github.com/cesanta/mongoose-os/blob/1236cde805bd6dfaee53b5a1e0116d3e837138a8/platforms/esp8266/rboot/rboot/appcode/rboot-api.c) is useful comparison but its sector-tail preservation comment conflicts with the code and the observed binary.

## Consequences for ESPHome

- A clear fw_updated flag after fallback cannot exclude a pending migration. The review-only policy rejects any nonzero/unknown user_flags, nonstandard mode or out-of-bound ROM size. It does not write or clear anything.
- Never substitute the factory FS for a personalized slot or assume previous-slot validity. A recoverable lab setup must preserve and verify complete flash including both filesystems and the whole config sector; validate actual executing slot, device-specific configuration, existing/missing-copy cases, failure and power-loss behavior. No operational flash programmer/restore command is provided.
- [Bounded synthetic model](../original/reverse-engineering/stock_fs_recovery_model.mjs) and [migration](../original/reverse-engineering/stock_fs_migration_audit.mjs) / [flag audit](../original/reverse-engineering/stock_rboot_flags_audit.mjs) reproduce evidence anchors and control-path outcomes without hardware or original-image redistribution. An optional private 80-byte config slice is parsed read-only; it is not a full backup or proof of root mount state.
