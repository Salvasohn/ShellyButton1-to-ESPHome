"""Offline tests: synthetic SPIFFS sectors and SHBTN-2 STM command frames."""
from pathlib import Path
import sys
import struct
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import stm32_firmware_extract as fw
import stm32_protocol as stm


class ExtractorTests(unittest.TestCase):
    def fixture(self):
        image = bytearray(b"\x00" * 500)
        struct.pack_into("<4I", image, 0,
                         0x20002000, 0x08000041, 0x08000043, 0x08000045)
        fs = bytearray(b"\xff" * 262144)
        index = 0x100
        struct.pack_into("<HHB", fs, index, 0x8003, 0, fw.INDEX_FLAG)
        struct.pack_into("<I", fs, index + 8, len(image))
        fs[index + 13:index + 13 + len(fw.TARGET)] = fw.TARGET
        for i in range(2):
            pos = 0x200 + i * 0x100
            struct.pack_into("<HHB", fs, pos, 3, i, fw.DATA_FLAG)
            piece = image[i*251:(i+1)*251]
            fs[pos + 5:pos + 5 + len(piece)] = piece
        return fs, bytes(image)

    def test_extract_synthetic(self):
        fs, expected = self.fixture()
        found, meta = fw.extract_image(bytes(fs))
        self.assertEqual(found, expected)
        self.assertEqual(meta["size_bytes"], 500)
        self.assertEqual(meta["page_count"], 2)

    def test_missing_span(self):
        fs, _ = self.fixture()
        fs[0x300:0x305] = b"\xff" * 5
        with self.assertRaisesRegex(ValueError, "missing SPIFFS"):
            fw.extract_image(bytes(fs))

    def test_wrong_vector(self):
        fs, _ = self.fixture()
        fs[0x205:0x209] = b"\0" * 4
        with self.assertRaisesRegex(ValueError, "vector table"):
            fw.extract_image(bytes(fs))


class ProtocolTests(unittest.TestCase):
    def test_cmd1_reference_request(self):
        self.assertEqual(stm.encode_request(1).hex().upper(), "AA990100FE")

    def test_cmd5_reference_request(self):
        self.assertEqual(stm.encode_request(5).hex().upper(), "AA990500FA")

    def test_cmd2_four_fields(self):
        request = stm.encode_request(2, b"\x01\x02\x03\x04")
        self.assertEqual(stm.decode_request(request)["command"], 2)
        with self.assertRaises(ValueError):
            stm.encode_request(2, b"\x01")

    def test_cmd1_unknown_fields(self):
        raw = bytes([0x12, 0x34, 0x56, 0x78, 0x9A])
        decoded = stm.decode_response(1, raw + bytes([stm.xor_checksum(raw)]))
        self.assertEqual(decoded["raw_bytes"], [0x12, 0x34, 0x56])
        self.assertEqual(decoded["raw_u16_be"], 0x789A)
        self.assertIn("NOT verified", decoded["warning"])

    def test_cmd1_press_count_flags_statically_inferred(self):
        expected = {
            0x02: "long_press_candidate",
            0x04: "single_press_candidate",
            0x08: "double_press_candidate",
            0x10: "triple_or_more_candidate",
        }
        for bit, name in expected.items():
            with self.subTest(bit=bit):
                decoded = stm.interpret_cmd1_status_flag_byte(bit)
                self.assertEqual(decoded["event_candidates"][0]["name"], name)
                self.assertEqual(decoded["undecoded_bits_hex"], "0x00")
                self.assertFalse(decoded["verified_on_real_SHBTN2"])

    def test_cmd1_flags_can_accumulate_and_unknown_bits_are_preserved(self):
        flags = stm.interpret_cmd1_status_flag_byte(0x9E)
        self.assertEqual(len(flags["event_candidates"]), 4)
        self.assertEqual(flags["undecoded_bits_hex"], "0x80")
        # CMD1 reply: five payload bytes, then initial-0xFF XOR.
        raw = bytes([0x9E, 0xAA, 0x55, 0x12, 0x34])
        reply = stm.decode_response(1, raw + bytes([stm.xor_checksum(raw)]))
        self.assertEqual(reply["status_flag_hypotheses"], flags)
        self.assertEqual(reply["raw_u16_be"], 0x1234)
        self.assertIn("+0x29", reply["field_provenance"])

    def test_cmd2_statically_verified_limits_for_first_three_values(self):
        request = stm.encode_request(2, bytes([6, 0, 6, 255]))
        self.assertEqual(stm.decode_request(request)["command"], 2)
        with self.assertRaisesRegex(ValueError, "first three"):
            stm.encode_request(2, bytes([7, 0, 0, 1]))
        invalid_frame = bytes.fromhex("AA 99 02 04 07 00 00 01")
        invalid_frame += bytes([stm.xor_checksum(invalid_frame[2:])])
        with self.assertRaisesRegex(ValueError, "first-three"):
            stm.decode_request(invalid_frame)

    def test_cmd1_no_event_flag_does_not_invent_an_event(self):
        for flags in (0x00, 0x01, 0x20, 0x40, 0x80, 0xE1):
            with self.subTest(flags=flags):
                result = stm.interpret_cmd1_status_flag_byte(flags)
                self.assertEqual(result["event_candidates"], [])
                self.assertEqual(result["undecoded_bits_hex"], f"0x{flags:02X}")

    def test_cmd1_flag_bad_values(self):
        for value in (True, None, -1, 256, "0x04"):
            with self.subTest(value=value):
                with self.assertRaises(ValueError):
                    stm.interpret_cmd1_status_flag_byte(value)

    def test_cmd5_version_statically_inferred(self):
        raw = b"\x00\x00\x00\x08"
        decoded = stm.decode_response(5, raw + bytes([stm.xor_checksum(raw)]))
        self.assertEqual(decoded["stm_version_raw"], 8)

    def test_invalid_checksums_and_length(self):
        with self.assertRaisesRegex(ValueError, "checksum"):
            stm.decode_response(5, bytes.fromhex("00 00 00 08 00"))
        with self.assertRaisesRegex(ValueError, "checksum"):
            stm.decode_request(bytes.fromhex("AA 99 05 00 FF"))
        with self.assertRaisesRegex(ValueError, "needs 6"):
            stm.decode_response(1, bytes.fromhex("00 00 00 00 00"))

    def test_no_unknown_commands(self):
        with self.assertRaises(ValueError):
            stm.encode_request(10)
        with self.assertRaises(ValueError):
            stm.decode_response(0, b"")


if __name__ == "__main__":
    unittest.main()
