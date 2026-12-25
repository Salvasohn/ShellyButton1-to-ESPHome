#!/usr/bin/env python3
"""Read-only Shelly Button1 (SHBTN-2/Gen1) HTTP diagnostics.

Uses GET /shelly, GET /status, GET /settings and GET /input/0 on a private IPv4 address.
No firmware writes, configuration changes or resets are performed.
"""
from __future__ import annotations

import argparse
import ipaddress
import json
import sys
import time
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen


def read_endpoint(ip: str, endpoint: str) -> dict:
    url = f"http://{ip}/{endpoint}"
    request = Request(url, method="GET", headers={"Accept": "application/json"})
    try:
        with urlopen(request, timeout=4) as response:
            value = json.load(response)
    except (HTTPError, URLError, TimeoutError, ValueError) as exc:
        raise RuntimeError(f"GET /{endpoint}: {exc}") from exc
    if not isinstance(value, dict):
        raise RuntimeError(f"GET /{endpoint}: expected a JSON object")
    return value


def get_button_status(ip: str, status: dict | None = None) -> dict:
    """Get event data; fall back to /status.inputs[0] when necessary."""
    try:
        button = read_endpoint(ip, "input/0")
    except RuntimeError:
        button = {}
    if button.get("event_cnt") is not None:
        return button
    if status is None:
        status = read_endpoint(ip, "status")
    inputs = status.get("inputs", [])
    if isinstance(inputs, list) and inputs and isinstance(inputs[0], dict):
        return inputs[0]
    return button


def show(key: str, value: object) -> None:
    if value is not None:
        print(f"{key:20}: {value}")


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("ip", help="Private IPv4 address of the Shelly Button1")
    parser.add_argument("--watch", type=int, default=0,
                        metavar="SECONDS", help="Poll events once per second")
    args = parser.parse_args()
    try:
        address = ipaddress.IPv4Address(args.ip)
    except ipaddress.AddressValueError:
        parser.error("Use a numerical private IPv4 address, not a URL or hostname.")
    if not address.is_private or address.is_loopback or address.is_link_local:
        parser.error("Only a local private IPv4 address is supported.")
    if not 0 <= args.watch <= 300:
        parser.error("--watch must be between 0 and 300 seconds.")

    ip = str(address)
    try:
        identity = read_endpoint(ip, "shelly")
        status = read_endpoint(ip, "status")
        button = get_button_status(ip, status)
    except RuntimeError as exc:
        print(f"Error: {exc}", file=sys.stderr)
        print("If running on battery, attach USB power and retry.", file=sys.stderr)
        return 1

    # /settings may be password-protected even when /shelly is public.
    try:
        settings = read_endpoint(ip, "settings")
    except RuntimeError as exc:
        settings = {}
        print(f"Info: /settings not readable ({exc})", file=sys.stderr)

    print("SHBTN-2 / Gen1 – READ ONLY")
    show("Model", identity.get("type"))
    show("Firmware", identity.get("fw"))
    # Deliberately omit the device identifier in console reports.
    hwinfo = settings.get("hwinfo", {})
    if isinstance(hwinfo, dict):
        show("HW revision", hwinfo.get("hw_revision"))
        show("HW batch", hwinfo.get("batch_id"))
    sleep = settings.get("sleep_mode", {})
    if isinstance(sleep, dict):
        show("Sleep period", f"{sleep.get('period')} {sleep.get('unit')}"
             if sleep.get("period") is not None else None)
    show("LED status disabled", settings.get("led_status_disable"))
    show("Firmware update", status.get("update", {}).get("status")
         if isinstance(status.get("update"), dict) else None)
    bat = status.get("bat", {})
    if isinstance(bat, dict):
        show("Battery %", bat.get("value"))
        show("Battery V", bat.get("voltage"))
    show("USB/charging", status.get("charger"))
    show("Wake reason", ", ".join(status.get("act_reasons", []))
         if isinstance(status.get("act_reasons"), list) else None)
    show("Uptime s", status.get("uptime"))
    show("Free RAM bytes", status.get("ram_free"))
    show("WiFi retries", status.get("connect_retries"))
    show("Input event", button.get("event") or "none (no recent press)")
    show("Input event count", button.get("event_cnt"))

    if args.watch:
        print(f"\nObserving events for {args.watch}s (1s polling)...")
        count = button.get("event_cnt")
        deadline = time.monotonic() + args.watch
        while time.monotonic() < deadline:
            time.sleep(min(1.0, max(0.0, deadline - time.monotonic())))
            try:
                new = get_button_status(ip)
            except RuntimeError as exc:
                print(f"Connection error: {exc}")
                continue
            if new.get("event_cnt") != count:
                count = new.get("event_cnt")
                print(f"event={new.get('event')} count={count}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
