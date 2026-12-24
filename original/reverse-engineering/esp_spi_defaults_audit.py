#!/usr/bin/env python3
"""Read-only inspection of compiled SPI defaults in verified Shelly SHBTN-2 stock RC.

The GPIO values are firmware-compiled defaults, NOT an electrical board pinout,
not a live configuration read, and not proof the SPI bus is the STM32 bus.
No device access, upload, or GPIO writes.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import sys
import zipfile

ZIP_SHA256 = 'e1ffebd6c27cec63e35f03ffddbc514eea8e4247d683451d92a39e73c7ffc480'
FW_SHA256 = 'dead9a7fa0fe647818f786f828060130f87fd2d5c527a32eb8823859cda0cfc2'
STOCK_BUILD = '20231107-163903/v1.14.1-rc1-g0617c15'
CODE_OFFSET = 0x486B4
CODE_LENGTH = 30
BASE_STRUCT_OFFSET = 0x3DC
FIELDS = ('enable', 'debug', 'miso_gpio', 'mosi_gpio', 'sclk_gpio',
          'cs0_gpio', 'cs1_gpio', 'cs2_gpio')
EXPECTED_VALUES = (1, 1, 12, 13, 14, 15, -1, -1)


def decode_compiled_defaults(code: bytes, verify_known: bool = True) -> dict:
    """Decode the specific Xtensa MOVI.N/S32I.N sequence; fail closed.

    This is not a general Xtensa disassembler. The start/stop and instructions
    must match the verified stock image before any values are trusted.
    """
    if len(code) != CODE_LENGTH or code[-2:] != b'\x0D\xF0':
        raise ValueError('unexpected compiled-default function length/RET.N')
    idx = 0
    reg_value: dict[int, int] = {}
    fields: dict[int, int] = {}
    while idx < len(code) - 2:
        x, y = code[idx], code[idx + 1]
        if x & 0x0F == 0x0C and x >> 4 < 8:  # MOVI.N: Xtensa RI7
            dest = y & 0x0F
            imm7 = ((x >> 4) << 4) | (y >> 4)
            value = imm7 - 128 if (imm7 >> 5) == 3 else imm7
            reg_value[dest] = value
        elif x & 0x0F == 0x09:  # S32I.N: Xtensa RRRN
            source = x >> 4
            base = y & 0x0F
            offset = (y >> 4) * 4
            if source not in reg_value or base != 2 or offset not in range(0, 32, 4):
                raise ValueError(f'unexpected register/base or offset at byte {idx}')
            if offset in fields:
                raise ValueError(f'duplicate config field offset {offset}')
            fields[offset] = reg_value[source]
        else:
            raise ValueError(f'unknown instruction 0x{x:02X} at byte {idx}')
        idx += 2
    if sorted(fields) != list(range(0, 32, 4)):
        raise ValueError('incomplete SPI config defaults sequence')
    values = tuple(fields[i] for i in range(0, 32, 4))
    if verify_known and values != EXPECTED_VALUES:
        raise ValueError(f'SPI defaults differ from verified factory code: {values}')
    return dict(zip(FIELDS, values))


def inspect_stock(path: Path) -> dict:
    package = path.read_bytes()
    if hashlib.sha256(package).hexdigest() != ZIP_SHA256:
        raise ValueError('original SHBTN-2 RC 1.14.1 ZIP hash mismatch')
    with zipfile.ZipFile(path) as archive:
        if sum(item.file_size for item in archive.infolist()) > 8_000_000:
            raise ValueError('stock package exceeds size limit')
        manifests = [name for name in archive.namelist() if name.endswith('/manifest.json')]
        if len(manifests) != 1:
            raise ValueError('expected exactly one nested manifest')
        manifest = json.loads(archive.read(manifests[0]))
        if manifest.get('build_id') != STOCK_BUILD or manifest.get('name') != 'wifi-button2':
            raise ValueError('unexpected stock model/build')
        path_prefix = manifests[0][:-len('manifest.json')]
        image = archive.read(path_prefix + manifest['parts']['fw']['src'])
        digest = hashlib.sha256(image).hexdigest()
        if digest != FW_SHA256 or digest != manifest['parts']['fw']['cs_sha256']:
            raise ValueError('original ESP8266 firmware hash mismatch')
    code = image[CODE_OFFSET:CODE_OFFSET + CODE_LENGTH]
    values = decode_compiled_defaults(code)
    return {
        'model': 'SHBTN-2', 'build_id': STOCK_BUILD,
        'stock_zip_sha256': ZIP_SHA256,
        'original_firmware_sha256': FW_SHA256,
        'xtensa_function_file_offset': f'0x{CODE_OFFSET:05X}',
        'xtensa_function_hex': code.hex(' ').upper(),
        'config_base_struct_offset': f'0x{BASE_STRUCT_OFFSET:X}',
        'compiled_spi_defaults': {
            'spi.' + name: {
                'compiled_value': value,
                'config_struct_offset': f'0x{BASE_STRUCT_OFFSET + n*4:X}',
            }
            for n, (name, value) in enumerate(values.items())
        },
        'hardware_verified': False,
        'spi_bus_to_stm32_verified': False,
        'device_settings_read': False,
        'device_modified': False,
    }


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument('stock_zip', type=Path, help='original SHBTN-2.zip, NOT the ESPHome OTA candidate')
    p.add_argument('--json', type=Path, help='save a report containing compiled defaults only')
    args = p.parse_args()
    try:
        report = inspect_stock(args.stock_zip)
    except (OSError, ValueError, KeyError, zipfile.BadZipFile, json.JSONDecodeError) as err:
        print(f'STOP: {err}', file=sys.stderr)
        return 2
    print('SHBTN-2 factory-compiled SPI defaults (NOT verified physical wiring):')
    for key, entry in report['compiled_spi_defaults'].items():
        print(f'  {key:<14} = {entry["compiled_value"]:>3}  [{entry["config_struct_offset"]}]')
    print('No network, SPI, GPIO, OTA, or firmware writing performed.')
    if args.json:
        args.json.write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
        print(f'Report: {args.json}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
