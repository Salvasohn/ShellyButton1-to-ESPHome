# Original files

## Provenance and redistribution

The project records manufacturer firmware metadata, hashes and reproducible extraction tools, **not the original proprietary binary files**. Their redistribution rights have not been established. Store any acquired manufacturer package, extracted image, or private flash backup in the ignored `original/files/local/` directory. Do not commit flash dumps, ZIPs, or WiFi credentials.

The analyzed RC package was supplied locally. Original acquisition records are maintained separately in a restricted internal archive. All four binary hashes matched the package manifest; that establishes internal consistency, not a verified signature or cryptographic proof of publisher authenticity. Do not bypass TLS verification or use a file whose hash differs.

## Firmware packages

| Build | Recorded archive SHA-256 |
| --- | --- |
| 1.14.1-rc1, `20231107-163903/v1.14.1-rc1-g0617c15` | `e1ffebd6c27cec63e35f03ffddbc514eea8e4247d683451d92a39e73c7ffc480` |
| 1.14.0, `20230913-113105/v1.14.0-gcb84623` | `c62da284ec1fa256c713d1b7d358372d631beaea7097d602b2e72d533a077dc2` |

The RC is the baseline for exact instruction audits. The stable hash is historical metadata; matching bytes are not included here. Only the matching RC bytes are accepted by the hash-bound analyzers. The stable manifest had the same six primary addresses and declared sizes; alternate addresses were not captured in that earlier report.

## RC file inventory

| File / part | Primary | Alternate | Size |
| --- | --- | --- | ---: |
| `rboot.bin` | 0x000000 | — | 2,320 B |
| `boot_cfg` (fill; no file) | 0x007000 | — | 4,096 B |
| `wifi-button2.bin` | 0x008000 | 0x108000 | 571,408 B |
| `fs.bin` | 0x0BB000 | 0x1BB000 | 262,144 B |
| `rf_cal_data` (fill; no file) | 0x1FB000 | — | 4,096 B |
| `esp_init_data_default_v08.bin` | 0x1FC000 | — | 128 B |

See the [machine-readable inventory](shbtn2-1.14.1-rc1.inventory.json) for each SHA-256 and embedded file metadata. The archive is 838,193 bytes; it contains four binary files and a manifest. Its `boot.update=false` field excludes bootloader replacement by the intended stock-update mechanism; it is **not a full flash backup**.

The SPIFFS filesystem contains `sensor-btn.bin` (18,592 bytes), the companion MCU firmware. The extractor reconstructs it from 75 data pages, each with a 5-byte header and 251 payload bytes, and verifies its SHA-256. See [STM32 analysis](../reverse-engineering/stm32.md).

## Local preparation

From the repository root, place the authorized matching RC file at `original/files/local/SHBTN-2.zip`. For example, after independently acquiring an authorized matching package:

```sh
python original/reverse-engineering/stock_bundle_audit.py original/files/local/SHBTN-2.zip
python original/reverse-engineering/stm32_firmware_extract.py original/files/local/SHBTN-2.zip
```

The first command reports manifest address pairs, sizes and checksums; the second verifies and identifies the embedded STM firmware. Neither installs anything. An OTA bundle is not a live device dump and does not establish the active slot, installed bootloader, device-specific settings or physical pinout.
