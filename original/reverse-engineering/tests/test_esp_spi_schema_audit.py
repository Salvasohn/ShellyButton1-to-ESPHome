"""Synthetic only: never copy Shelly proprietary binaries into test fixtures."""
import hashlib
from pathlib import Path
import struct
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import esp_spi_schema_audit as audit


class TestESP8266SPISchema(unittest.TestCase):
    @staticmethod
    def synthetic_fw():
        blob = bytearray(b'\x00' * audit.FW_LEN)
        for i, (name, field_offset) in enumerate(audit.SCHEMA_SPEC):
            at = audit.SCHEMA_START + i * 12
            string_off = 0xD000 + 32 * i
            struct.pack_into('<III', blob, at, audit.IROM_DELTA + string_off,
                             field_offset, 0)
            blob[string_off:string_off+len(name)+1] = name.encode('ascii') + b'\x00'
        blob[0x11000:0x11000+len(b'/deps/spi/src/common_gpio/mgos_spi_gpio.c')] = (
            b'/deps/spi/src/common_gpio/mgos_spi_gpio.c')
        driver = b'SPI GPIO init ok (MISO: %d, MOSI: %d, SCLK: %d;'
        blob[0x11200:0x11200+len(driver)] = driver
        return blob

    @staticmethod
    def synthetic_fs():
        blob = bytearray(b'\xFF' * audit.FS_SIZE)
        idx = 0x11F00
        struct.pack_into('<HHB', blob, idx, 0x8005, 0, 0xF8)
        struct.pack_into('<I', blob, idx+8, 3)
        blob[idx+13:idx+24] = b'conf0.json\x00'
        data = 0x12100
        struct.pack_into('<HHB', blob, data, 5, 0, 0xFC)
        blob[data+5:data+8] = b'{}\n'
        return blob

    def test_reads_synthetic_schema_as_offsets_not_pin_values(self):
        binary = self.synthetic_fw()
        with patch.object(audit, 'FW_SHA', hashlib.sha256(binary).hexdigest()):
            r = audit.inspect_spi_schema(bytes(binary))
        entries = r['spi_config_descriptor_entries']
        self.assertEqual(len(entries), 9)
        self.assertEqual(entries[3]['name'], 'spi.miso_gpio')
        self.assertEqual(entries[3]['config_struct_offset'], '0x3E4')
        self.assertIsNone(entries[3]['runtime_gpio_number'])
        self.assertEqual(entries[8]['config_struct_offset'], '0x3F8')

    def test_schema_mutation_is_rejected(self):
        binary = self.synthetic_fw()
        pos = audit.SCHEMA_START + 3*12 + 4
        binary[pos] ^= 0x10
        with patch.object(audit, 'FW_SHA', hashlib.sha256(binary).hexdigest()):
            with self.assertRaisesRegex(ValueError, 'unexpected schema'):
                audit.inspect_spi_schema(bytes(binary))

    def test_pointer_mutation_is_rejected(self):
        binary = self.synthetic_fw()
        pos = audit.SCHEMA_START + 6*12
        struct.pack_into('<I', binary, pos, 0x1234)
        with patch.object(audit, 'FW_SHA', hashlib.sha256(binary).hexdigest()):
            with self.assertRaisesRegex(ValueError, 'outside mapped firmware'):
                audit.inspect_spi_schema(bytes(binary))

    def test_wrong_rom_hash_is_rejected(self):
        with self.assertRaisesRegex(ValueError, 'SHA256 mismatch'):
            audit.inspect_spi_schema(bytes(self.synthetic_fw()))

    def test_factory_config_contains_no_spi_values(self):
        x = audit.extract_stock_conf0(bytes(self.synthetic_fs()))
        self.assertEqual(x['factory_json'], {})
        self.assertIsNone(x['spi_gpio_values_in_this_file'])
        self.assertEqual(x['bytes'], 3)

    def test_duplicate_conf0_rejected(self):
        fs = self.synthetic_fs()
        fs[0x12200:0x12300] = fs[0x11F00:0x12000]
        with self.assertRaisesRegex(ValueError, 'exactly one'):
            audit.extract_stock_conf0(bytes(fs))


if __name__ == '__main__':
    unittest.main()
