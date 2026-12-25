"""Offline-only tests for stm32_protocol_audit.py. No Shelly or vendor binary required."""
import importlib.util
from pathlib import Path
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "stm32_protocol_audit.py"
SPEC = importlib.util.spec_from_file_location("stm32_protocol_audit", SCRIPT)
audit = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(audit)


class FrameTests(unittest.TestCase):
    def test_reference_version_command(self):
        self.assertEqual(audit.reference_frame(5), bytes.fromhex("AA 99 05 00 FA"))

    def test_reference_read_command(self):
        self.assertEqual(audit.reference_frame(1), bytes.fromhex("AA 99 01 00 FE"))

    def test_reference_payload_xor(self):
        self.assertEqual(audit.reference_frame(2, bytes([1, 4])),
                         bytes.fromhex("AA 99 02 02 01 04 FA"))

    def test_invalid_command(self):
        with self.assertRaises(ValueError):
            audit.reference_frame(256)


if __name__ == "__main__":
    unittest.main()
