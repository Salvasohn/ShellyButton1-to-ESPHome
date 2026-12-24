#!/usr/bin/env python3
"""Read-only Shelly Gen1 log probe for SPI initialization pin assignments.

Only HTTP GET /debug/log and GET /debug/log1 are sent. The program never
changes configuration, flashes firmware, invokes STM commands or writes logs.
Only matching SPI pin declarations are printed; other log data are discarded.
"""
from __future__ import annotations

import argparse
import ipaddress
import json
from pathlib import Path
import re
import urllib.error
import urllib.request

MAX_READ = 524288
LOG_ENDPOINTS = ('/debug/log', '/debug/log1')
PIN_PATTERN = re.compile(
    r'\bSPI(?:\s+GPIO|[0-9])?\s+init\s+ok\s*\('
    r'\s*MISO:\s*(-?\d+)\s*,\s*MOSI:\s*(-?\d+)\s*,\s*SCLK:\s*(-?\d+)'
    r'\s*;\s*CS0/1/2:\s*(-?\d+)\s*/\s*(-?\d+)\s*/\s*(-?\d+)\s*\)',
    flags=re.IGNORECASE,
)
LABELS = ('miso', 'mosi', 'sclk', 'cs0', 'cs1', 'cs2')


def clean_host(raw: str) -> str:
    """Only permit numeric private LAN IPv4 hosts, never URL injection."""
    try:
        address = ipaddress.IPv4Address(raw.strip())
    except ipaddress.AddressValueError as exc:
        raise ValueError('Host must be a numeric IPv4 address (for example 192.168.1.50)') from exc
    if not address.is_private or address.is_loopback or address.is_link_local or address.is_unspecified:
        raise ValueError('Host must be a private LAN IPv4 address, not loopback or link-local')
    return str(address)


def extract_pins(log_text: str, endpoint: str) -> list[dict]:
    """Discard all log text except plausible numeric SPI init declarations."""
    findings = []
    seen = set()
    for match in PIN_PATTERN.finditer(log_text):
        pins = tuple(int(x) for x in match.groups())
        if any(not -1 <= pin <= 16 for pin in pins):
            continue
        if pins in seen:
            continue
        seen.add(pins)
        findings.append({
            'endpoint': endpoint,
            'pins': dict(zip(LABELS, pins)),
            'meaning': 'SPI init log; not proof this bus connects ESP8266 and STM32',
        })
    return findings


def fetch_log(host: str, endpoint: str, timeout: float) -> str:
    request = urllib.request.Request(
        f'http://{host}{endpoint}',
        headers={'Accept': 'text/plain', 'User-Agent': 'SHBTN2-ReadOnly-SPI-LogProbe/1'},
        method='GET',
    )
    # Ignore ambient HTTP proxies when reaching the user's private LAN host.
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with opener.open(request, timeout=timeout) as response:
        payload = response.read(MAX_READ + 1)
    if len(payload) > MAX_READ:
        raise ValueError(f'{endpoint}: log exceeds bounded read limit {MAX_READ} bytes')
    return payload.decode('utf-8', errors='replace')


def probe(host: str, timeout: float) -> dict:
    report = {
        'host': clean_host(host),
        'protocol': 'http',
        'http_method': 'GET',
        'requested_paths': list(LOG_ENDPOINTS),
        'findings': [],
        'endpoint_results': [],
        'device_modified': False,
    }
    for endpoint in LOG_ENDPOINTS:
        try:
            data = fetch_log(report['host'], endpoint, timeout)
            pins = extract_pins(data, endpoint)
            report['findings'].extend(pins)
            report['endpoint_results'].append({
                'endpoint': endpoint, 'status': 'read', 'match_count': len(pins),
            })
        except urllib.error.HTTPError as error:
            report['endpoint_results'].append({
                'endpoint': endpoint, 'status': f'http_{error.code}',
            })
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as error:
            # Do not include full exceptions, which can expose request metadata.
            report['endpoint_results'].append({
                'endpoint': endpoint,
                'status': 'not_readable',
                'error_kind': type(error).__name__,
            })
    return report


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--host', required=True,
                        help='LAN IPv4 of user-owned Shelly Gen1 Button1')
    parser.add_argument('--timeout', type=float, default=3.0)
    parser.add_argument('--json', type=Path,
                        help='Save sanitized findings only (not the raw log)')
    args = parser.parse_args()
    if not 0.1 <= args.timeout <= 20:
        parser.error('--timeout must be between 0.1 and 20 seconds')
    try:
        report = probe(args.host, args.timeout)
    except ValueError as exc:
        parser.error(str(exc))
    for item in report['endpoint_results']:
        print(f"{item['endpoint']}: {item['status']}; SPI matches={item.get('match_count', 0)}")
    for result in report['findings']:
        pins = ', '.join(f'{key.upper()}={value}' for key, value in result['pins'].items())
        print(f"SPI declaration seen in {result['endpoint']}: {pins}")
    if not report['findings']:
        print('No SPI-init pin declarations in available log files; this does NOT identify the pins.')
    print('No changes: two GET requests maximum; no firmware upload, settings changes, or GPIO writes.')
    if args.json:
        args.json.write_text(json.dumps(report, indent=2, ensure_ascii=False) + '\n', encoding='utf-8')
        print(f'Sanitized report: {args.json}')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
