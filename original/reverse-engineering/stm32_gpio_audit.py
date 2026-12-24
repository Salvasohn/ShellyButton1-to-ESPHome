#!/usr/bin/env python3
"""Read-only STM32 GPIO *code evidence* in SHBTN-2 stock RC 1.14.1.

The observations are STM-side register access sites in the exact factory
sensor-btn.bin ROM. They do NOT identify ESP8266-to-STM wiring, LEDs,
battery power, or the real state of hardware. No SPI/GPIO/OTA is performed.
"""
from __future__ import annotations

import argparse
import hashlib
import json
from dataclasses import dataclass
from pathlib import Path
import struct
import sys

STM_SHA256 = "54442844ae74a51dc9d4371a3c2b40d1cbb8e32ff57e3e22a211a9743835c7a6"

# Static Thumb disassembly of the verified STM32 image:
# 0x3338: ldr r3,[r0,#0x10] -> tst r3,r1 = GPIOx->IDR (input)
# 0x3346: r2!=0 -> str r1,[r0,#0x18] (BSRR / set high)
#         r2==0 -> str r1,[r0,#0x28] (BRR / reset low)
# All code signatures and literal-pool values are validated before use.
@dataclass(frozen=True)
class Site:
    offset: int
    site_hex: str
    setup_offset: int
    setup_hex: str
    port: str
    pin: int
    effect: str
    literal_offset: int | None
    literal_address: int | None
    note: str


SITES = (
    Site(0x0590, "02 f0 d9 fe", 0x058A, "00 22 01 21 22 48", "GPIOB", 0,
         "output_reset_low", 0x0618, 0x50000400, "BSRR/BRR helper 0x3346"),
    Site(0x094C, "02 f0 fb fc", 0x0946, "01 22 01 21 2c 48", "GPIOB", 0,
         "output_set_high", 0x09FC, 0x50000400, "BSRR/BRR helper 0x3346"),
    Site(0x05A0, "02 f0 d1 fe", 0x0594, "80 21 a0 25 ed 05 00 22 09 02 28 00", "GPIOA", 15,
         "output_reset_low", None, None, "GPIOA base is synthesized as 0xA0<<23"),
    Site(0x095C, "02 f0 f3 fc", 0x0950, "80 21 a0 25 ed 05 01 22 09 02 28 00", "GPIOA", 15,
         "output_set_high", None, None, "GPIOA base is synthesized as 0xA0<<23"),
    Site(0x05AA, "02 f0 cc fe", 0x05A4, "00 22 04 21 28 00", "GPIOA", 2,
         "output_reset_low", None, None, "r5 retained from preceding 0xA0<<23"),
    Site(0x0966, "02 f0 ee fc", 0x0960, "01 22 04 21 28 00", "GPIOA", 2,
         "output_set_high", None, None, "r5 retained from preceding 0xA0<<23"),
    Site(0x0644, "02 f0 78 fe", 0x063E, "80 21 09 02 4d 48", "GPIOC", 15,
         "read_input", 0x0778, 0x50000800, "IDR helper 0x3338"),
    Site(0x0786, "02 f0 d7 fd", 0x0782, "08 21 34 48", "GPIOB", 3,
         "read_input", 0x0858, 0x50000400, "IDR helper 0x3338"),
    Site(0x0B36, "02 f0 ff fb", 0x0B32, "40 21 40 48", "GPIOB", 6,
         "read_input", 0x0C38, 0x50000400, "IDR helper 0x3338"),
    Site(0x0BD6, "02 f0 af fb", 0x0BD2, "40 21 18 48", "GPIOB", 6,
         "read_input", 0x0C38, 0x50000400, "IDR helper 0x3338"),
)

# STM32L0-family register map, NOT a precise STM32L0 part number.
PERIPHERAL_LITERAL_OFFSETS = {
    "GPIOB": (0x50000400, (0x0618, 0x0858, 0x09FC, 0x0C38)),
    "GPIOC": (0x50000800, (0x0778,)),
    "GPIOH": (0x50001C00, (0x323C,)),
    "SPI1": (0x40013000, (0x1674,)),
    "RCC": (0x40021000, (0x0A08,)),
}


def audit(image: bytes, verify_sha256: bool = True) -> dict:
    """Verify binary signatures before reporting known STM-side code locations."""
    digest = hashlib.sha256(image).hexdigest()
    if verify_sha256 and digest != STM_SHA256:
        raise ValueError("unexpected STM image SHA256; refusing to infer model pins")
    if len(image) < 0x3350:
        raise ValueError("STM image too short for verified routine offsets")
    if image[0x3338:0x333C] != bytes.fromhex("03 69 0b 42"):
        raise ValueError("GPIO read helper opcode mismatch")
    if image[0x3346:0x3350] != bytes.fromhex("00 2a 01 d0 81 61 70 47 81 62"):
        raise ValueError("GPIO output helper opcode mismatch")
    for name, (value, positions) in PERIPHERAL_LITERAL_OFFSETS.items():
        for position in positions:
            if struct.unpack_from("<I", image, position)[0] != value:
                raise ValueError(f"{name} literal mismatch at 0x{position:04X}")
    observations = []
    for site in SITES:
        size = len(bytes.fromhex(site.site_hex))
        if image[site.offset:site.offset + size] != bytes.fromhex(site.site_hex):
            raise ValueError(f"call instruction mismatch at 0x{site.offset:04X}")
        setup_size = len(bytes.fromhex(site.setup_hex))
        if image[site.setup_offset:site.setup_offset + setup_size] != bytes.fromhex(site.setup_hex):
            raise ValueError(f"pin mask setup mismatch at 0x{site.setup_offset:04X}")
        if site.literal_offset is not None:
            if struct.unpack_from("<I", image, site.literal_offset)[0] != site.literal_address:
                raise ValueError(f"pin port literal mismatch at 0x{site.literal_offset:04X}")
        observations.append({
            "stm_pin": f"{site.port[4]}{site.pin}",
            "stm_gpio_port": site.port,
            "stm_gpio_pin": site.pin,
            "code_offset": f"0x{site.offset:04X}",
            "register_operation": site.effect,
            "note": site.note,
        })
    return {
        "image_sha256": digest,
        "reference_build": "20231107-163903/v1.14.1-rc1-g0617c15",
        "mcu_family_hypothesis": "STM32L0 (register address map; exact part unverified)",
        "stm32_spi_peripheral": "SPI1: 0x40013000 (literal in original ARM image)",
        "stm32_gpio_evidence": observations,
        "hardware_limits": [
            "These are STM32-side ARM code references, NOT ESP8266 GPIO wiring.",
            "Whether the referenced STM pins connect to an LED, a button, SPI, or power is not established.",
            "The firmware in the current physical STM32 was not queried.",
        ],
    }


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("stock_zip", type=Path, help="original verified SHBTN-2.zip")
    parser.add_argument("--json", type=Path, help="optional metadata report path")
    args = parser.parse_args()
    try:
        from stm32_firmware_extract import inspect_stock
        image, _ = inspect_stock(args.stock_zip)
        result = audit(image)
        print(result["mcu_family_hypothesis"])
        print(result["stm32_spi_peripheral"])
        for item in result["stm32_gpio_evidence"]:
            print(f"STM {item['stm_pin']:4} | {item['register_operation']:18} | ARM {item['code_offset']}")
        print("WARNING: STM GPIO references are NOT ESP8266↔STM32 wiring. No flashing or I/O.")
        if args.json:
            args.json.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
            print(f"Metadata: {args.json}")
        return 0
    except (OSError, ValueError, ImportError) as err:
        print(f"STOP: {err}", file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
