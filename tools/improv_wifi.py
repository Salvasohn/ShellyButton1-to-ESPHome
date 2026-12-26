#!/usr/bin/env python3
"""Send home Wi-Fi credentials to an ESPHome device via Improv Serial.

Runs on the owner's computer; the credentials are prompted locally and are
neither stored nor printed. Usage: python improv_wifi.py COM4
"""
import getpass
import sys
import time

HEADER = b"IMPROV\x01"
TYPE_STATE, TYPE_ERROR, TYPE_RPC, TYPE_RESULT = 1, 2, 3, 4
CMD_WIFI_SETTINGS = 1
ERRORS = {1: "invalid packet", 2: "unknown command", 3: "could not connect", 255: "unknown error"}


def wifi_frame(ssid: str, password: str) -> bytes:
    s, p = ssid.encode("utf-8"), password.encode("utf-8")
    if not 1 <= len(s) <= 32 or len(p) > 64:
        raise ValueError("SSID must be 1-32 bytes, password at most 64 bytes")
    strings = bytes([len(s)]) + s + bytes([len(p)]) + p
    data = bytes([CMD_WIFI_SETTINGS, len(strings)]) + strings
    frame = HEADER + bytes([TYPE_RPC, len(data)]) + data
    return frame + bytes([sum(frame) & 0xFF]) + b"\n"


def frames(buffer: bytearray):
    """Yield (type, data) for complete frames with a valid checksum."""
    while True:
        start = buffer.find(HEADER)
        if start < 0:
            del buffer[:-len(HEADER)]
            return
        del buffer[:start]
        if len(buffer) < 9 or len(buffer) < 10 + buffer[8]:
            return
        end = 9 + buffer[8]
        if sum(buffer[:end]) & 0xFF == buffer[end]:
            yield buffer[7], bytes(buffer[9:end])
            del buffer[:end + 1]
        else:
            del buffer[:1]


def main() -> int:
    if len(sys.argv) != 2:
        print(__doc__)
        return 2
    import serial  # pyserial

    ssid = input("Wi-Fi name (2.4 GHz): ")
    frame = wifi_frame(ssid, getpass.getpass("Wi-Fi password (hidden): "))
    with serial.Serial(sys.argv[1], 115200, timeout=0.2) as port:
        time.sleep(1)
        port.reset_input_buffer()
        port.write(frame)
        print("Sent. Waiting up to 60 s ...")
        buffer, deadline = bytearray(), time.monotonic() + 60
        while time.monotonic() < deadline:
            buffer += port.read(256)
            for kind, data in frames(buffer):
                if kind == TYPE_ERROR and data and data[0]:
                    print("Device reports:", ERRORS.get(data[0], data[0]))
                    return 1
                if kind == TYPE_STATE and data == b"\x03":
                    print("Device is connecting ...")
                if kind == TYPE_RESULT:
                    print("Connected.")
                    pos = 2
                    while pos < len(data):
                        print("Web page:", data[pos + 1:pos + 1 + data[pos]].decode("utf-8", "replace"))
                        pos += 1 + data[pos]
                    return 0
    print("No answer. Is the button powered and running, and no other terminal open?")
    return 1


if __name__ == "__main__":
    sys.exit(main())
