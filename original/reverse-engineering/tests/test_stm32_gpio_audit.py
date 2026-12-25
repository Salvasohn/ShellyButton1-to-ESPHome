"""Synthetic STM register mapping tests; no proprietary Shelly firmware."""
from pathlib import Path
import sys
import struct
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import stm32_gpio_audit as audit


class StaticPinEvidenceTests(unittest.TestCase):
    @staticmethod
    def fixture():
        image = bytearray(b"\x00" * 0x4000)
        image[0x3338:0x333C] = bytes.fromhex("03 69 0b 42")
        image[0x3346:0x3350] = bytes.fromhex("00 2a 01 d0 81 61 70 47 81 62")
        for _, (value, positions) in audit.PERIPHERAL_LITERAL_OFFSETS.items():
            for position in positions:
                struct.pack_into("<I", image, position, value)
        for site in audit.SITES:
            setup = bytes.fromhex(site.setup_hex)
            image[site.setup_offset:site.setup_offset+len(setup)] = setup
            call = bytes.fromhex(site.site_hex)
            image[site.offset:site.offset+len(call)] = call
        return image

    def test_decodes_only_proven_stm_pin_operations(self):
        report = audit.audit(self.fixture(), verify_sha256=False)
        actual = {(x["stm_pin"], x["register_operation"])
                  for x in report["stm32_gpio_evidence"]}
        self.assertIn(("B0", "output_set_high"), actual)
        self.assertIn(("B0", "output_reset_low"), actual)
        self.assertIn(("A2", "output_set_high"), actual)
        self.assertIn(("A15", "output_reset_low"), actual)
        self.assertIn(("C15", "read_input"), actual)
        self.assertIn(("B3", "read_input"), actual)
        self.assertIn(("B6", "read_input"), actual)
        self.assertEqual(len(report["stm32_gpio_evidence"]), 10)
        self.assertIn("NOT ESP8266", report["hardware_limits"][0])

    def test_mutated_literal_rejected(self):
        image = self.fixture()
        image[0x778] ^= 0x80
        with self.assertRaisesRegex(ValueError, "literal mismatch"):
            audit.audit(image, verify_sha256=False)

    def test_mutated_instruction_rejected(self):
        image = self.fixture()
        image[0x786] ^= 0xFF
        with self.assertRaisesRegex(ValueError, "call instruction mismatch"):
            audit.audit(image, verify_sha256=False)

    def test_wrong_rom_hash_rejected(self):
        with self.assertRaisesRegex(ValueError, "unexpected STM image SHA256"):
            audit.audit(self.fixture())

    def test_truncated_firmware_rejected(self):
        with self.assertRaisesRegex(ValueError, "too short"):
            audit.audit(bytes(200), verify_sha256=False)


if __name__ == "__main__":
    unittest.main()
