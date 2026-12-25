#!/usr/bin/env python3
"""Read-only STM32 firmware extraction from the verified original SHBTN-2 ZIP.

Targets the exact factory RC 1.14.1-rc1 Mongoose OS ZIP, not generic SPIFFS.
Never connects to a device. Without --output, only metadata is printed.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import struct
import sys
import zipfile

EXPECTED_ZIP_SHA256 = "e1ffebd6c27cec63e35f03ffddbc514eea8e4247d683451d92a39e73c7ffc480"
EXPECTED_BUILD = "20231107-163903/v1.14.1-rc1-g0617c15"
EXPECTED_STM_SHA256 = "54442844ae74a51dc9d4371a3c2b40d1cbb8e32ff57e3e22a211a9743835c7a6"
PAGE = 256
BLOCK = 4096
HEADER_BYTES = 5
INDEX_FLAG = 0xF8
DATA_FLAG = 0xFC
TARGET = b"sensor-btn.bin\0"


def extract_image(fs: bytes) -> tuple[bytes, dict]:
    """Recover the one sensor-btn.bin SPIFFS object and validate ARM vectors."""
    if len(fs) != 262144 or len(fs) % BLOCK:
        raise ValueError("unexpected stock SPIFFS partition size")
    entries = []
    for pos in range(0, len(fs), PAGE):
        if pos % BLOCK == 0:  # block lookup table, not a file page
            continue
        page = fs[pos:pos + PAGE]
        if page[4] != INDEX_FLAG or TARGET not in page[13:77]:
            continue
        obj = struct.unpack_from("<H", page)[0]
        span = struct.unpack_from("<H", page, 2)[0]
        if (obj & 0x8000) == 0 or span != 0 or not page[13:].startswith(TARGET):
            continue
        size = struct.unpack_from("<I", page, 8)[0]
        entries.append((pos, obj & 0x7FFF, size))
    if len(entries) != 1:
        raise ValueError(f"expected exactly one SPIFFS {TARGET!r} index, found {len(entries)}")
    idx_pos, obj_id, size = entries[0]
    if not 0 < size <= 100000:
        raise ValueError("unreasonable STM32 image length")
    expected_spans = (size + (PAGE - HEADER_BYTES) - 1) // (PAGE - HEADER_BYTES)
    pages = {}
    for pos in range(0, len(fs), PAGE):
        if pos % BLOCK == 0:
            continue
        page = fs[pos:pos + PAGE]
        if struct.unpack_from("<H", page)[0] != obj_id or page[4] != DATA_FLAG:
            continue
        span = struct.unpack_from("<H", page, 2)[0]
        if span >= expected_spans:
            raise ValueError(f"unexpected out-of-range SPIFFS span {span}")
        if span in pages:
            raise ValueError(f"duplicate SPIFFS data span {span}")
        pages[span] = page[HEADER_BYTES:]
    if sorted(pages) != list(range(expected_spans)):
        missing = sorted(set(range(expected_spans)) - set(pages))
        raise ValueError(f"missing SPIFFS data spans: {missing[:20]}")
    image = b"".join(pages[span] for span in range(expected_spans))[:size]
    if len(image) < 48:
        raise ValueError("STM32 image too small for ARM vector table")
    stack, reset, nmi, hard_fault = struct.unpack_from("<4I", image)
    if (stack & 3 or not (0x20000000 <= stack < 0x20010000)
            or not (0x08000001 <= reset < 0x08000000 + len(image) and reset & 1)
            or not (0x08000001 <= nmi < 0x08000000 + len(image) and nmi & 1)
            or not (0x08000001 <= hard_fault < 0x08000000 + len(image) and hard_fault & 1)):
        raise ValueError("extracted image does not have a plausible ARM Cortex-M vector table")
    detail = {
        "filename": TARGET[:-1].decode("ascii"),
        "spiffs_index_offset": idx_pos,
        "spiffs_object_id": obj_id,
        "page_data_bytes": PAGE - HEADER_BYTES,
        "page_count": expected_spans,
        "size_bytes": size,
        "sha256": hashlib.sha256(image).hexdigest(),
        "initial_sp": f"0x{stack:08X}",
        "reset_handler": f"0x{reset:08X}",
        "nmi_handler": f"0x{nmi:08X}",
        "hard_fault_handler": f"0x{hard_fault:08X}",
    }
    return image, detail


def inspect_stock(path: Path) -> tuple[bytes, dict]:
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    if digest != EXPECTED_ZIP_SHA256:
        raise ValueError("wrong stock ZIP SHA256; expected verified 1.14.1-rc1 original")
    with zipfile.ZipFile(path, "r") as archive:
        items = archive.infolist()
        if sum(item.file_size for item in items) > 8_000_000:
            raise ValueError("ZIP exceeds safe size limit")
        manifests = [entry.filename for entry in items
                     if entry.filename.endswith("/manifest.json")]
        if len(manifests) != 1:
            raise ValueError("expected one stock Mongoose OS manifest")
        base = manifests[0][:-len("manifest.json")]
        manifest = json.loads(archive.read(manifests[0]))
        if manifest.get("name") != "wifi-button2" or manifest.get("build_id") != EXPECTED_BUILD:
            raise ValueError("unexpected Shelly model/build")
        fs_part = manifest["parts"]["fs"]
        fs = archive.read(base + fs_part["src"])
        if hashlib.sha256(fs).hexdigest() != fs_part["cs_sha256"]:
            raise ValueError("original fs.bin checksum disagrees with stock manifest")
        image, detail = extract_image(fs)
    if detail["sha256"] != EXPECTED_STM_SHA256:
        raise ValueError("unexpected STM32 image checksum - do not use this extract")
    return image, {"stock_zip_sha256": digest,
                   "stock_build": EXPECTED_BUILD,
                   "stm32": detail,
                   "scope": "offline stock image only; no live SHBTN-2 STM32 interrogation"}


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stock_zip", type=Path,
                        help="original SHBTN-2.zip, not the ESPHome OTA candidate")
    parser.add_argument("--json", type=Path,
                        help="save extraction metadata without binary contents")
    parser.add_argument("--output", type=Path,
                        help="optional PRIVATE local sensor-btn.bin (do not commit/share)")
    args = parser.parse_args()
    try:
        image, result = inspect_stock(args.stock_zip)
    except (OSError, KeyError, ValueError, zipfile.BadZipFile,
            json.JSONDecodeError) as err:
        print(f"STOP: {err}", file=sys.stderr)
        return 2
    for key, value in result["stm32"].items():
        print(f"{key}: {value}")
    if args.json:
        args.json.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n",
                             encoding="utf-8")
        print(f"Metadata: {args.json}")
    if args.output:
        args.output.write_bytes(image)
        print(f"PRIVATE extracted STM32 binary: {args.output}")
    print("NO device access, upload or flashing performed.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
