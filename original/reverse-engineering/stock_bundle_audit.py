#!/usr/bin/env python3
"""Read-only Shelly SHBTN-2 Mongoose OS ZIP manifest inspector. No flashing."""
import argparse
import hashlib
import json
from pathlib import Path
import sys
import zipfile


def integer(raw):
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, int):
        return raw
    for radix in (0, 10):
        try:
            return int(str(raw), radix)
        except ValueError:
            pass
    return None


def audit(path):
    if not path.is_file():
        raise ValueError(f"Missing ZIP: {path}")
    with zipfile.ZipFile(path) as archive:
        members = archive.infolist()
        if sum(m.file_size for m in members) > 64_000_000 or any(
                m.file_size > 16_000_000 for m in members):
            raise ValueError("ZIP exceeds safe size limits")
        names = {m.filename for m in members}
        manifests = [n for n in names
                     if n == "manifest.json" or n.endswith("/manifest.json")]
        if len(manifests) != 1:
            raise ValueError("Expected exactly one manifest.json")
        manifest_name = manifests[0]
        manifest = json.loads(archive.read(manifest_name))
        parts = manifest.get("parts", {})
        if isinstance(parts, dict):
            items = list(parts.items())
        elif isinstance(parts, list):
            items = [(p.get("name", str(i)), p) for i, p in enumerate(parts)
                     if isinstance(p, dict)]
        else:
            raise ValueError("Invalid manifest parts structure")
        prefix = manifest_name[:-len("manifest.json")]
        entries = []
        for name, part in items:
            if not isinstance(part, dict):
                continue
            src = part.get("src")
            real = src
            if isinstance(src, str) and src not in names and prefix + src in names:
                real = prefix + src
            data = archive.read(real) if real in names else None
            entries.append({
                "name": name, "type": part.get("type"),
                "addr": integer(part.get("addr")),
                "addr1": integer(part.get("addr1")),
                "size": integer(part.get("size")), "src": src,
                "bytes": len(data) if data is not None else None,
                "sha256": hashlib.sha256(data).hexdigest() if data is not None else None,
                "checksum_matches_manifest": (
                    hashlib.sha256(data).hexdigest() == part["cs_sha256"]
                    if data is not None and "cs_sha256" in part else None
                ),
            })
        return {
            "zip": str(path),
            "zip_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "name": manifest.get("name"),
            "platform": manifest.get("platform"),
            "version": manifest.get("version"),
            "build_id": manifest.get("build_id"),
            "parts": entries,
        }


def display(report):
    print(f"\n=== {report['zip']} ===")
    print(f"Name: {report['name']} | platform: {report['platform']}")
    print(f"Version: {report['version']} | build: {report['build_id']}")
    print(f"ZIP SHA256: {report['zip_sha256']}")
    print("Manifest-declared addresses; NOT actual device flash contents:")
    for part in report["parts"]:
        address = f"0x{part['addr']:06X}" if part["addr"] is not None else "n/a"
        alternate = f"0x{part['addr1']:06X}" if part["addr1"] is not None else "n/a"
        size = f"0x{part['size']:X}" if part["size"] is not None else "n/a"
        print(f"  {part['name']}: {part['type']}, addr={address}, "
              f"addr1={alternate}, declared_size={size}, "
              f"data_bytes={part['bytes']}, src={part['src']}, "
              f"checksum_ok={part['checksum_matches_manifest']}")
    print("This does NOT establish board GPIOs, the currently booted OTA slot or wake wiring.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("zip", nargs="+", type=Path)
    parser.add_argument("--json", type=Path)
    args = parser.parse_args()
    reports = []
    try:
        for path in args.zip:
            report = audit(path)
            display(report)
            reports.append(report)
    except (OSError, ValueError, zipfile.BadZipFile) as exc:
        print(f"Error: {exc}", file=sys.stderr)
        return 2
    if args.json:
        args.json.write_text(json.dumps(reports, indent=2) + "\n", encoding="utf-8")
        print(f"JSON report: {args.json}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
