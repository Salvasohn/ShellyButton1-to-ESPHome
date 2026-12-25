# Exact stock filesystem inventory

## Scope and reproducibility

The original SHBTN-2 1.14.1-rc1 OTA archive was checked offline against its recorded SHA-256, `e1ffebd6c27cec63e35f03ffddbc514eea8e4247d683451d92a39e73c7ffc480`. Its manifest describes `fs.bin` at `0x0BB000` / `0x1BB000`, size `0x40000` (262,144 B). The extracted member SHA-256 and manifest checksum both equal `34be921572c17ad7a7e0b35d7002cf656583c01c33a6c3e12cbc1d113c99f0e9`.

Use the existing original package audit to check the archive, and extract only its verified `fs.bin` member to an ignored local directory. Run `node stock_fs_inventory.mjs <local-fs.bin>` from the script directory; the tool checks the exact raw filesystem hash before interpreting any pages. It outputs only structure and metadata, not content. The printed ZIP digest is the expected package identity, not a second ZIP verification by this raw-image tool. No source-acquisition location or firmware bytes are published.

## Observed geometry and index validation

| Property | Exact RC image |
| --- | ---: |
| Blocks | 64 � 4,096 B |
| Pages | 1,024 � 256 B |
| Lookup-table pages | 64 (first page of each block) |
| Other page slots | 960 |
| Active data pages (`0xFC`) | 264 |
| Active index pages (`0xF8`) | 6 |
| Fully erased page slots (`0xFF`) | 689 |
| Stale/deleted index page (`0x78`, lookup ID zero) | 1 |

All active page header IDs match their block lookup-table entries. The five-byte common header gives a 251-byte data payload, matching the existing STM32 extraction audit. Root index pointers start at offset 70 (93 two-byte page references); continuation index pointers start at offset 8 (124 references). The references exactly resolve to active data page IDs and ascending spans, including the additional continuation index for the web asset. All expected spans are present; unused index pointers are `0xFFFF`. Lookup page trailing words `0x0429` / `0x0000` are uniform across blocks; this audit does not infer their meaning.

The stale root index at `0x5A00` has object ID `0x8004`, but the lookup table records ID zero; the active root for that object is `0x11E00`. Do not count the stale header as another live file. This is a restricted structural audit of the hash-bound image, not a general SPIFFS mount, recovery or integrity utility.

## Active files

| Object ID | Filename | Size (B) | Root index offset | Index/data pages | Classification |
| ---: | --- | ---: | ---: | ---: | --- |
| 1 | `passwd` | 46 | `0x00100` | 1 / 1 | Authentication-related name |
| 2 | `cert.pem` | 1,090 | `0x00300` | 1 / 5 | Certificate-related name |
| 3 | `sensor-btn.bin` | 18,592 | `0x00900` | 1 / 75 | Companion firmware asset |
| 4 | `index.html.gz` | 45,462 | `0x11E00` | 2 / 182 | Compressed web interface asset |
| 5 | `conf0.json` | 3 | `0x11F00` | 1 / 1 | Configuration-related name |

Two non-configuration asset digests were independently reconstructed through active index pointers:

- `sensor-btn.bin`: `54442844ae74a51dc9d4371a3c2b40d1cbb8e32ff57e3e22a211a9743835c7a6`, identical to the existing STM32 extractor result.
- `index.html.gz`: `1268db8c2537c6157a60fddae6b2875a847eda52cf3afa20833e2014c874872a`.

No contents or per-file digests are exposed for `passwd`, `cert.pem` or `conf0.json`. Their classifications follow the names, not an interpretation of their data. Eight synthetic tests cover root and continuation references, stale index exclusion, missing/duplicate spans, lookup/pointer corruption, erased page consistency, privacy of configuration/authentication metadata, and exact-image rejection.

## Recovery relevance and limitations

The OTA member is a **factory bundle filesystem**, not a readback of either physical slot. In particular, its three-byte `conf0.json` cannot establish the state of a configured device; the package does not provide a copy of personalized configuration from a live SHBTN-2. Copying a package filesystem image into a slot cannot be assumed to preserve live credentials, device configuration or filesystem state. A valid factory image does not prove that the previous stock filesystem is still present, mountable, or selected by the real firmware. Stock file selection/migration must be established separately from static ESP application code and eventual controlled hardware evidence. No hardware connection, readback, write, firmware execution, or physical recovery validation took place.
