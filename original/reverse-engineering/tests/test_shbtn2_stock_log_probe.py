"""Local-only tests for safe Shelly Gen1 log probing."""
import importlib.util
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import threading
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / 'shbtn2_stock_log_probe.py'
SPEC = importlib.util.spec_from_file_location('shbtn2_stock_log_probe', SCRIPT)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class ParseTests(unittest.TestCase):
    def test_extract_realistic_source_line(self):
        example = ('wifi password DO_NOT_ECHO\n'
                   'mgos_spi_gpio.c:72 SPI GPIO init ok (MISO: 12, MOSI: 13, '
                   'SCLK: 14; CS0/1/2: 15/-1/-1)\n')
        result = MODULE.extract_pins(example, '/debug/log')
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]['pins'], {
            'miso': 12, 'mosi': 13, 'sclk': 14, 'cs0': 15,
            'cs1': -1, 'cs2': -1,
        })
        self.assertNotIn('DO_NOT_ECHO', str(result))

    def test_no_invented_values(self):
        self.assertEqual(MODULE.extract_pins('SPI init error MISO: 12', '/debug/log'), [])

    def test_out_of_range_ignored(self):
        text = 'SPI GPIO init ok (MISO: 100, MOSI: 13, SCLK: 14; CS0/1/2: 15/-1/-1)'
        self.assertEqual(MODULE.extract_pins(text, '/debug/log'), [])

    def test_deduplicates_same_log_entry(self):
        line = 'SPI GPIO init ok (MISO: 4, MOSI: 5, SCLK: 14; CS0/1/2: 15/-1/-1)'
        self.assertEqual(len(MODULE.extract_pins(line + '\n' + line, '/debug/log')), 1)

    def test_rejects_external_hosts(self):
        for host in ('http://192.168.1.50', '8.8.8.8', 'evil.com', '127.0.0.1', '::1'):
            with self.subTest(host=host):
                with self.assertRaises(ValueError):
                    MODULE.clean_host(host)

    def test_only_two_readonly_gets(self):
        requested = []

        class Stub(BaseHTTPRequestHandler):
            def do_GET(self):
                requested.append(('GET', self.path))
                body = b'mgos_spi_gpio.c SPI GPIO init ok (MISO: 12, MOSI: 13, SCLK: 14; CS0/1/2: 15/0/0)'
                self.send_response(200)
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, fmt, *args):
                return

        server = ThreadingHTTPServer(('127.0.0.1', 0), Stub)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        original = MODULE.urllib.request.build_opener(MODULE.urllib.request.ProxyHandler({}))

        class LocalOpener:
            def open(self, req, timeout):
                req.full_url = f'http://127.0.0.1:{server.server_port}' + req.selector
                return original.open(req, timeout=timeout)

        try:
            with patch.object(MODULE.urllib.request, 'build_opener', return_value=LocalOpener()):
                report = MODULE.probe('192.168.1.50', 1)
            self.assertEqual(requested, [('GET', '/debug/log'), ('GET', '/debug/log1')])
            self.assertEqual(len(report['findings']), 2)
            self.assertFalse(report['device_modified'])
        finally:
            server.shutdown()
            thread.join(timeout=2)
            server.server_close()


if __name__ == '__main__':
    unittest.main()
