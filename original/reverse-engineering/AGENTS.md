# Reverse-engineering workflow

Follow root AGENTS.md. Read STATUS.md first, then the specific evidence note and script. Keep original images local. Verify exact package/image hash before trusting an offset. Distinguish string references from executable data flow and real PCB measurements.

Use automated parsers and targeted address ranges, verify code anchors in small bounded reports, and add synthetic fixtures for normal and failure paths. Prefer documenting a concise evidence table with addresses and hashes over storing disassembly. Never execute, redistribute, or modify original firmware. Stock HTTP probes must be explicit, bounded and read-only; CI uses no real devices.

If independently useful and authorized, one focused analyst can inspect an isolated code path while another task verifies synthetic tests; do not duplicate scans or share irrelevant chat/tool output. Report finding, confidence, exact evidence paths/offsets and remaining unknowns.
