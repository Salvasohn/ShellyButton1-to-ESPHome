#!/usr/bin/env python3
"""Read-only ESP8266 SPI *schema* audit for stock SHBTN-2 RC 1.14.1.

Uses exactly the SHA256-reviewed firmware ZIP and static pointer references.
Schema member offsets are NOT the GPIO values configured on the device.
No network, GPIO, SPI, boot or flash operations are used.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import struct
import sys
import zipfile

ZIP_SHA = 'e1ffebd6c27cec63e35f03ffddbc514eea8e4247d683451d92a39e73c7ffc480'
FW_SHA = 'dead9a7fa0fe647818f786f828060130f87fd2d5c527a32eb8823859cda0cfc2'
BUILD = '20231107-163903/v1.14.1-rc1-g0617c15'
FW_LEN = 571408
IROM_DELTA = 0x40208000
# ESP8266 factory image pointers mapped from flash offsets to 0x4020xxxx.
# Each schema descriptor contains 12 bytes: string pointer, struct offset, and raw flags.
SCHEMA_START = 0x7C78
SCHEMA_SPEC = (
    ('spi', 0x803DC),  # object descriptor, not a GPIO value
    ('enable', 0x3DC),
    ('debug', 0x3E0),
    ('miso_gpio', 0x3E4),
    ('mosi_gpio', 0x3E8),
    ('sclk_gpio', 0x3EC),
    ('cs0_gpio', 0x3F0),
    ('cs1_gpio', 0x3F4),
    ('cs2_gpio', 0x3F8),
)
FS_SIZE = 262144
PAGE = 256
BLOCK = 4096


def inspect_spi_schema(binary: bytes) -> dict:
    if len(binary) != FW_LEN or hashlib.sha256(binary).hexdigest() != FW_SHA:
        raise ValueError('SHBTN-2 original ESP8266 firmware SHA256 mismatch')
    entries = []
    for i, (name, expected_offset) in enumerate(SCHEMA_SPEC):
        at = SCHEMA_START + i * 12
        ptr, offset, raw_flags = struct.unpack_from('<III', binary, at)
        off = ptr - IROM_DELTA
        if not (0 <= off < len(binary)):
            raise ValueError(f'{name}: pointer outside mapped firmware')
        raw_name = binary[off:off+64].split(b'\x00', 1)[0]
        if raw_name != name.encode('ascii') or offset != expected_offset:
            raise ValueError(f'{name}: unexpected schema name or structure offset')
        entries.append({
            'name': f'spi.{name}' if name != 'spi' else name,
            'descriptor_file_offset': f'0x{at:05X}',
            'string_file_offset': f'0x{off:05X}',
            'mapped_string_pointer': f'0x{ptr:08X}',
            'config_struct_offset': f'0x{offset:X}',
            'raw_flags': raw_flags,
            'runtime_gpio_number': None,
        })
    for literal in (b'/deps/spi/src/common_gpio/mgos_spi_gpio.c',
                    b'SPI GPIO init ok (MISO: %d, MOSI: %d, SCLK: %d;'):
        # The real path has a longer prefix and can match via suffix.
        if literal not in binary:
            raise ValueError(f'Mongoose SPI software GPIO signature not found: {literal!r}')
    return {
        'original_image_sha256': FW_SHA,
        'mapped_irom_delta': f'0x{IROM_DELTA:08X}',
        'spi_config_descriptor_entries': entries,
        'known_software_spi_implementation': 'mongoose-os-libs/spi src/common_gpio/mgos_spi_gpio.c',
        'validated': 'schema member offsets and compiled driver strings in original SHBTN-2 firmware',
        'not_validated': [
            'The numeric GPIO assignments (MISO/MOSI/SCLK/CS) at runtime or in compiled defaults',
            'Whether spi.enable is true on this model or which SPI instance talks to STM',
            'Physical ESP8266-to-STM wiring, GPIO reset/wake and LED pins',
        ],
    }


def extract_stock_conf0(fs: bytes) -> dict:
    if len(fs) != FS_SIZE:
        raise ValueError('unexpected factory SPIFFS fs.bin size')
    indexed = []
    for off in range(0, len(fs), PAGE):
        if off % BLOCK == 0:
            continue
        p = fs[off:off+PAGE]
        if p[4] == 0xF8 and p[13:].startswith(b'conf0.json\x00'):
            obj = struct.unpack_from('<H', p)[0]
            span = struct.unpack_from('<H', p, 2)[0]
            size = struct.unpack_from('<I', p, 8)[0]
            if obj & 0x8000 and span == 0 and size <= 250:
                indexed.append((off, obj & 0x7FFF, size))
    if len(indexed) != 1:
        raise ValueError('expected exactly one conf0.json index')
    index_off, obj_id, size = indexed[0]
    data_pages = []
    for off in range(0, len(fs), PAGE):
        if off % BLOCK == 0:
            continue
        p = fs[off:off+PAGE]
        if struct.unpack_from('<H', p)[0] == obj_id and p[4] == 0xFC:
            data_pages.append((struct.unpack_from('<H', p, 2)[0], p[5:]))
    if len(data_pages) != 1 or data_pages[0][0] != 0:
        raise ValueError('unexpected conf0.json data layout')
    data = data_pages[0][1][:size]
    result = json.loads(data)
    if not isinstance(result, dict):
        raise ValueError('conf0.json must be JSON object')
    return {
        'spi_config_file': 'conf0.json',
        'factory_json': result,
        'spi_gpio_values_in_this_file': result.get('spi'),
        'spiffs_index_offset': f'0x{index_off:X}',
        'bytes': size,
        'critical_note': 'This is ONLY the conf0.json member of the ZIP; runtime/config defaults can exist elsewhere.',
    }


def inspect_stock(path: Path) -> dict:
    file_bytes = path.read_bytes()
    if hashlib.sha256(file_bytes).hexdigest() != ZIP_SHA:
        raise ValueError('Unexpected ZIP SHA256; expected verified RC 1.14.1 package')
    with zipfile.ZipFile(path) as archive:
        members = archive.infolist()
        if sum(m.file_size for m in members) > 8_000_000:
            raise ValueError('ZIP exceeds safety cap')
        manifests = [n for n in archive.namelist() if n.endswith('/manifest.json')]
        if len(manifests) != 1:
            raise ValueError('expected one nested manifest.json')
        manifest_path = manifests[0]
        manifest = json.loads(archive.read(manifest_path))
        if manifest.get('name') != 'wifi-button2' or manifest.get('build_id') != BUILD:
            raise ValueError('unexpected device/build')
        prefix = manifest_path[:-len('manifest.json')]
        images = {}
        for part in ('fw', 'fs'):
            p = manifest['parts'][part]
            b = archive.read(prefix + p['src'])
            if hashlib.sha256(b).hexdigest() != p['cs_sha256']:
                raise ValueError(f'firmware manifest checksum mismatch: {part}')
            images[part] = b
    return {
        'device': 'SHBTN-2 / wifi-button2',
        'stock_build': BUILD,
        'zip_sha256': ZIP_SHA,
        'esp8266_firmware': inspect_spi_schema(images['fw']),
        'factory_filesystem': extract_stock_conf0(images['fs']),
        'device_accessed': False,
    }


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('stock_zip', type=Path)
    p.add_argument('--json', type=Path)
    args = p.parse_args()
    try:
        result = inspect_stock(args.stock_zip)
    except (OSError, KeyError, ValueError, zipfile.BadZipFile) as exc:
        print(f'STOP: {exc}', file=sys.stderr)
        return 2
    print('SHBTN-2 SPI schema embedded in stock ESP8266 firmware:')
    for item in result['esp8266_firmware']['spi_config_descriptor_entries']:
        print(f"  {item['name']:<16} config-struct offset={item['config_struct_offset']} "
              f"(NOT a GPIO pin number)")
    factory = result['factory_filesystem']
    print(f"Factory conf0.json: {factory['factory_json']}, {factory['bytes']} bytes")
    print('Live/default SPI GPIO numbers: UNKNOWN. No device I/O or OTA performed.')
    if args.json:
        args.json.write_text(json.dumps(result, indent=2, ensure_ascii=False)+'\n', encoding='utf-8')
        print(f'Metadata: {args.json}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
