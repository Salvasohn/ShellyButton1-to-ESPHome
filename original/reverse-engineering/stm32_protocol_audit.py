#!/usr/bin/env python3
"""Offline-only STM32 evidence audit of ORIGINAL Shelly SHBTN-2 RC firmware ZIP.

Does not contact any Shelly, access GPIO, emit SPI traffic, or flash anything.
Only the manifest, binary string offsets and reference framing are reported.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import sys
import zipfile

EXPECTED_ZIP_SHA256 = "e1ffebd6c27cec63e35f03ffddbc514eea8e4247d683451d92a39e73c7ffc480"
EXPECTED_BUILD = "20231107-163903/v1.14.1-rc1-g0617c15"
MARKERS = {
    "device_code_paths": (
        "devices/wifi-button2/src/stm_esp_comm.c",
        "devices/wifi-button2/src/stm_spi_flash.c",
        "devices/wifi-button2/src/button.c",
    ),
    "stm32_communication_and_lifecycle": (
        "SPI transaction failed",
        "STM comms error: %d",
        "Reset STM32",
        "stop polling stm!",
        "STM set params failed!",
        "Cmd: go_to_sleep",
        "Cmd: remain_awake",
    ),
    "buttons_and_acknowledgements": (
        "BTN press ack",
        "keep awake for %d seconds",
        "Got %02x for cmd=%02x, resync...",
        "User btn press",
        "User btn double press",
        "User btn triple press",
    ),
    "generic_spi_config_labels_NOT_confirmed_pins": (
        "miso_gpio", "mosi_gpio", "sclk_gpio", "cs0_gpio",
    ),
}


def reference_frame(command: int, payload: bytes = b"") -> bytes:
    """H&T reference protocol ONLY; not a verified SHBTN-2 command exchange."""
    if not 0 <= command <= 255 or len(payload) > 255:
        raise ValueError("Invalid command or payload length")
    checksum = 0xFF ^ command ^ len(payload)
    for value in payload:
        checksum ^= value
    return bytes([0xAA, 0x99, command, len(payload)]) + payload + bytes([checksum])


def inspect_zip(path: Path) -> dict:
    zip_data = path.read_bytes()
    zip_digest = hashlib.sha256(zip_data).hexdigest()
    if zip_digest != EXPECTED_ZIP_SHA256:
        raise ValueError("Unexpected ZIP SHA256; expected the already-reviewed 1.14.1-rc1 RC package")
    with zipfile.ZipFile(path, "r") as archive:
        members = archive.infolist()
        if sum(item.file_size for item in members) > 8_000_000:
            raise ValueError("ZIP exceeds safe size limit")
        manifest_names = [item.filename for item in members
                          if item.filename == "manifest.json"
                          or item.filename.endswith("/manifest.json")]
        if len(manifest_names) != 1:
            raise ValueError("Expected exactly one manifest.json")
        manifest_name = manifest_names[0]
        manifest = json.loads(archive.read(manifest_name))
        if (manifest.get("name") != "wifi-button2"
                or manifest.get("build_id") != EXPECTED_BUILD):
            raise ValueError("Unexpected model or build ID")
        fw_name = manifest_name[:-len("manifest.json")] + manifest["parts"]["fw"]["src"]
        fw = archive.read(fw_name)
        fw_digest = hashlib.sha256(fw).hexdigest()
        if fw_digest != manifest["parts"]["fw"]["cs_sha256"]:
            raise ValueError("Firmware SHA256 mismatch with stock manifest")

    evidence = {}
    for category, markers in MARKERS.items():
        evidence[category] = [{
            "literal": marker,
            "binary_offset": fw.find(marker.encode("ascii")),
            "found": fw.find(marker.encode("ascii")) >= 0,
        } for marker in markers]
    return {
        "device": "Shelly Button1 / SHBTN-2",
        "source_build": manifest["build_id"],
        "stock_zip_sha256": zip_digest,
        "stock_image_sha256": fw_digest,
        "stock_image_bytes": len(fw),
        "literal_evidence_only": evidence,
        "shared_H_and_T_reference_unverified_on_SHBTN2": {
            "cmd5_version_no_payload": reference_frame(5).hex(" ").upper(),
            "cmd1_read_no_payload": reference_frame(1).hex(" ").upper(),
            "framing": "AA 99 cmd len payload XOR (0xFF initial value); ACK 0x79 / NACK 0x1F",
            "source": "oxynatOr/esphome-shelly_ht_gen1/docs/stm-protocol.md",
            "unknown": "SHBTN-2 wiring; status/LED payload format; wake/power-latch; exact command semantics",
        },
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stock_zip", type=Path)
    parser.add_argument("--json", type=Path)
    args = parser.parse_args()
    try:
        report = inspect_zip(args.stock_zip)
    except (OSError, ValueError, KeyError, zipfile.BadZipFile,
            json.JSONDecodeError) as err:
        print(f"STOP: {err}", file=sys.stderr)
        return 2
    print(f"SHBTN-2 {report['source_build']}")
    print(f"Stock firmware SHA256: {report['stock_image_sha256']}")
    for category, entries in report["literal_evidence_only"].items():
        print(f"\n{category}:")
        for entry in entries:
            status = "FOUND" if entry["found"] else "MISSING"
            print(f"  {status} @ {entry['binary_offset']:>6}: {entry['literal']}")
    print("\nH&T protocol examples (not measured on SHBTN-2):")
    for key in ("cmd5_version_no_payload", "cmd1_read_no_payload"):
        print(f"  {key}: {report['shared_H_and_T_reference_unverified_on_SHBTN2'][key]}")
    if args.json:
        args.json.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n",
                             encoding="utf-8")
        print(f"Report: {args.json}")
    print("NO device access / SPI / OTA / flash.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
