"""Synthetic Xtensa snippet tests; no proprietary firmware data in test fixtures."""
from pathlib import Path
import importlib.util
import unittest

SPEC = importlib.util.spec_from_file_location(
    'esp_spi_defaults_audit', Path(__file__).resolve().parents[1] / 'esp_spi_defaults_audit.py')
app = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(app)


class CompiledDefaultTests(unittest.TestCase):
    # Synthetic assembly of eight field stores, not copied from Shelly firmware.
    @staticmethod
    def generate(values):
        code = bytearray()
        for offset, val in enumerate(values):
            if val == -1:
                imm = 127
            else:
                if not 0 <= val <= 95:
                    raise ValueError('synthetic input unsupported')
                imm = val
            code.extend((0x0C | (imm & 0x70), 0x03 | ((imm & 0x0F) << 4)))
            code.extend((0x39, 0x02 | (offset << 4)))
        code.extend(b'\x0D\xF0')
        return bytes(code)

    def test_factory_snippet_is_reconstructed_from_instructions(self):
        code = bytes.fromhex('0C 13 39 02 39 12 0C C3 39 22 0C D3 39 32 '
                             '0C E3 39 42 0C F3 39 52 7C F3 39 62 39 72 0D F0')
        values = app.decode_compiled_defaults(code)
        self.assertEqual(values['miso_gpio'], 12)
        self.assertEqual(values['mosi_gpio'], 13)
        self.assertEqual(values['sclk_gpio'], 14)
        self.assertEqual(values['cs0_gpio'], 15)
        self.assertEqual(values['cs1_gpio'], -1)
        self.assertEqual(values['debug'], 1)

    def test_wrong_code_length_rejected(self):
        code = self.generate((1, 1, 12, 13, 14, 15, -1, -1))
        with self.assertRaisesRegex(ValueError, 'length'):
            app.decode_compiled_defaults(code)

    def test_missing_ret_rejected(self):
        code = bytearray(bytes.fromhex('0C 13 39 02 39 12 0C C3 39 22 0C D3 39 32 '
                                        '0C E3 39 42 0C F3 39 52 7C F3 39 62 39 72 0D F0'))
        code[-1] ^= 0x01
        with self.assertRaisesRegex(ValueError, 'RET.N'):
            app.decode_compiled_defaults(code)

    def test_wrong_gpio_number_rejected(self):
        code = bytearray(bytes.fromhex('0C 13 39 02 39 12 0C C3 39 22 0C D3 39 32 '
                                        '0C E3 39 42 0C F3 39 52 7C F3 39 62 39 72 0D F0'))
        code[7] = 0xB3
        with self.assertRaisesRegex(ValueError, 'defaults differ'):
            app.decode_compiled_defaults(code)
        self.assertEqual(app.decode_compiled_defaults(code, verify_known=False)['miso_gpio'], 11)

    def test_wrong_register_rejected(self):
        code = bytearray(bytes.fromhex('0C 13 39 02 39 12 0C C3 39 22 0C D3 39 32 '
                                        '0C E3 39 42 0C F3 39 52 7C F3 39 62 39 72 0D F0'))
        code[3] = 0x03
        with self.assertRaisesRegex(ValueError, 'unexpected register'):
            app.decode_compiled_defaults(code)

    def test_duplicate_offset_rejected(self):
        code = bytearray(bytes.fromhex('0C 13 39 02 39 12 0C C3 39 22 0C D3 39 32 '
                                        '0C E3 39 42 0C F3 39 52 7C F3 39 62 39 72 0D F0'))
        code[5] = 0x02
        with self.assertRaisesRegex(ValueError, 'duplicate'):
            app.decode_compiled_defaults(code)

    def test_synthetic_zip_is_not_accepted(self):
        with self.assertRaisesRegex(ValueError, 'hash mismatch'):
            app.inspect_stock(Path(__file__))


if __name__ == '__main__':
    unittest.main()
