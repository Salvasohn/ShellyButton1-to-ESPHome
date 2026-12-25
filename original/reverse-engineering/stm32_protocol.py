#!/usr/bin/env python3
"""Offline SHBTN-2 STM32 SPI reference frame parser (NOT a GPIO driver).

Command lengths are inferred from static disassembly of the 18,592-byte
sensor-btn.bin in the verified stock RC firmware. No command was sent to
an SHBTN-2; meanings of button flags / LED fields remain unverified.
"""
from __future__ import annotations

import argparse
import json
from dataclasses import dataclass
from typing import Final

SYNC: Final[bytes] = bytes.fromhex("AA 99")
ACK = 0x79
NACK = 0x1F


@dataclass(frozen=True)
class Command:
    tx_bytes: int
    rx_bytes_with_checksum: int
    note: str


# From static STM32 Thumb jump table at image offsets 0x4704..0x4728.
# rx_bytes includes 1-byte XOR check when nonzero. Commands 0 and >9 invalid.
COMMANDS: Final[dict[int, Command]] = {
    1: Command(0, 6, "5 raw status bytes + XOR; field semantics not yet decoded"),
    2: Command(4, 0, "4 setup bytes, first three range 0..6"),
    3: Command(6, 0, "3 big-endian uint16 parameter fields"),
    4: Command(2, 3, "2-byte value echoed with checksum (keep-awake candidate)"),
    5: Command(0, 5, "4-byte version, STM firmware builds 0x00000008"),
    6: Command(0, 0, "sets STM internal flag 0x40; sleep candidate"),
    7: Command(5, 5, "register operation and 4-byte result"),
    8: Command(0, 0, "sets STM internal flag 0x80; meaning unknown"),
    9: Command(0, 0, "sets STM internal flag 0x01; meaning unknown"),
}


# Static branches in the exact SHA256-verified SHBTN-2 STM32 firmware
# sensor-btn.bin (RC 1.14.1-rc1). These are not measurements of the
# connected STM on the actual user's device. State byte 0 is copied from
# STM RAM offset +0x29 into the CMD1 reply by code at image offset 0x17BC.
# Code around 0x073A tests press count ==1/==2/>2, then ORs the flags
# shown below at 0x0758, 0x0764 and 0x074A. Code at 0x06A2 sets 0x02
# in the timer/held-button branch (long press hypothesis).
BUTTON_FLAG_EVIDENCE: Final[dict[int, tuple[str, str]]] = {
    0x02: ("long_press_candidate", "0x06A2: timed held-press branch"),
    0x04: ("single_press_candidate", "0x0758: press count == 1"),
    0x08: ("double_press_candidate", "0x0764: press count == 2"),
    0x10: ("triple_or_more_candidate", "0x074A: press count > 2"),
}
BUTTON_INTERPRETED_MASK = sum(BUTTON_FLAG_EVIDENCE)


def interpret_cmd1_status_flag_byte(raw: int) -> dict:
    """Annotate suspected events, preserving unknown bits as uninterpreted.

    This cannot decode a live button without a valid STM32 SPI reply.
    Multiple flags may be set simultaneously: these are candidate events,
    *not* a mutually exclusive or deduplicated action.
    """
    if not isinstance(raw, int) or isinstance(raw, bool) or not 0 <= raw <= 255:
        raise ValueError("CMD1 status flag must be one byte")
    return {
        "flag_byte_hex": f"0x{raw:02X}",
        "event_candidates": [
            {"name": label, "static_code_evidence": proof}
            for bit, (label, proof) in BUTTON_FLAG_EVIDENCE.items() if raw & bit
        ],
        "undecoded_bits_hex": f"0x{raw & ~BUTTON_INTERPRETED_MASK:02X}",
        "verified_on_real_SHBTN2": False,
    }


def xor_checksum(data: bytes) -> int:
    result = 0xFF
    for item in data:
        result ^= item
    return result


def encode_request(cmd: int, payload: bytes = b"") -> bytes:
    if cmd not in COMMANDS:
        raise ValueError(f"unsupported SHBTN-2 command {cmd}")
    if len(payload) != COMMANDS[cmd].tx_bytes:
        raise ValueError(f"command {cmd} expects {COMMANDS[cmd].tx_bytes} payload bytes")
    # The stock STM's CMD2 handler at 0x12C8/0x12D2/0x12DA
    # rejects values above 6 in the first three slots.
    if cmd == 2 and any(value > 6 for value in payload[:3]):
        raise ValueError("command 2 requires its first three values to be 0..6")
    contents = bytes((cmd, len(payload))) + payload
    return SYNC + contents + bytes((xor_checksum(contents),))


def decode_request(raw: bytes) -> dict:
    if len(raw) < 5 or raw[:2] != SYNC:
        raise ValueError("missing AA 99 sync")
    command, declared_len = raw[2], raw[3]
    if len(raw) != 5 + declared_len:
        raise ValueError("request length mismatch")
    if raw[-1] != xor_checksum(raw[2:-1]):
        raise ValueError("bad request XOR checksum")
    if command not in COMMANDS:
        raise ValueError(f"unsupported command {command}")
    if declared_len != COMMANDS[command].tx_bytes:
        raise ValueError("payload length is not valid for this command")
    if command == 2 and any(value > 6 for value in raw[4:7]):
        raise ValueError("command 2 contains an invalid first-three value")
    return {"command": command, "payload_hex": raw[4:-1].hex(" ").upper(),
            "description": COMMANDS[command].note}


def decode_response(cmd: int, response: bytes) -> dict:
    if cmd not in COMMANDS:
        raise ValueError(f"unsupported command {cmd}")
    expected_length = COMMANDS[cmd].rx_bytes_with_checksum
    if len(response) != expected_length:
        raise ValueError(
            f"command {cmd} response needs {expected_length} byte(s), got {len(response)}")
    if not expected_length:
        return {"command": cmd, "payload_hex": "", "checksum_ok": None}
    if response[-1] != xor_checksum(response[:-1]):
        raise ValueError("bad response XOR checksum")
    payload = response[:-1]
    result = {"command": cmd, "payload_hex": payload.hex(" ").upper(),
              "checksum_ok": True}
    if cmd == 1:
        result["raw_bytes"] = list(payload[:3])
        result["raw_u16_be"] = int.from_bytes(payload[3:5], "big")
        result["status_flag_hypotheses"] = interpret_cmd1_status_flag_byte(payload[0])
        result["field_provenance"] = (
            "From stock STM sensor-btn.bin @0x17BC: "
            "state[+0x29], state[+0x2A], state[+0x42], "
            "state[+0x2C] as big-endian uint16"
        )
        result["warning"] = "Field semantics NOT verified on SHBTN-2 hardware"
    if cmd == 5:
        result["stm_version_raw"] = int.from_bytes(payload, "big")
    return result


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cmd", type=int, required=True, help="STM command number 1..9")
    parser.add_argument("--payload", default="", help="hexadecimal command data")
    parser.add_argument("--response", help="hexadecimal response without ACK (includes checksum)")
    args = parser.parse_args()
    try:
        request = encode_request(args.cmd, bytes.fromhex(args.payload))
        print("Reference request (NOT transmitted):", request.hex(" ").upper())
        if args.response is not None:
            print(json.dumps(decode_response(args.cmd, bytes.fromhex(args.response)), indent=2))
    except ValueError as exc:
        parser.error(str(exc))
    print("No GPIO, network, OTA or flash operations.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
