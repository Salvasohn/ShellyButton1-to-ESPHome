# Read-only flash backup and verification

**Status: offline acquisition plan only. No device has been opened, connected, reset or read.** This is not a restore procedure. A flash backup is a necessary but insufficient recovery gate.

## 1. Establish physical access separately

The stock image documents a 2 MiB ESP8266 arrangement, not the size or state of an installed chip. The SHBTN-2 has a second MCU, battery and power management whose actual electrical interface remains unverified. Micro-USB must not be assumed to provide UART. Do not guess test pads, strap levels, ground, power supply or reset wiring. Establish the exact PCB revision, verified UART/boot/reset and ground connections, compatible 3.3 V logic, stable power/latch operation, and absence of conflicting supplies or backfeeding before attempting this plan. No live HTTP endpoint has been established to return a complete raw flash image.

Owner authorization for a separate, controlled physical read-only session is required, including any case opening and manual entry into download mode. Stop if the electrical interface, battery/power behavior or download mode is ambiguous. Do not connect a 5 V UART, use adapter power by default, or wire its DTR/RTS reset lines. Port drivers can assert those lines when opening a serial port even with esptool automatic resets disabled.

## 2. Acquire two independent full reads (future authorized session)

Pinned reference: [esptool v5.0.2 source](https://github.com/espressif/esptool/tree/605c80b8461e801f8c988a28636e8b76f9f47bfd), GPL-2.0, not included in this repository. See the [ESP8266 serial connection](https://docs.espressif.com/projects/esptool/en/latest/esp8266/esptool/serial-connection.html) and [basic commands](https://docs.espressif.com/projects/esptool/en/latest/esp8266/esptool/basic-commands.html). The source of truth for the command semantics below is the pinned release.

Prepare an encrypted, access-controlled local directory **outside every repository and synchronized folder**. Preserve both raw files, tool version, physical device/revision and acquisition notes privately. esptool may print device identifiers such as MAC addresses; keep terminal output local. Never upload captures, logs, private reports or personalized filesystem data to either project repository or a chat.

Only after the approved device has been placed manually in the verified ESP8266 serial download mode, use a dedicated environment with `esptool==5.0.2`. These commands are examples for Windows; replace `COMx` and the private directory with verified local values. Use fresh filenames; never overwrite a prior capture.

```powershell
python -m esptool --chip esp8266 --port COMx --baud 115200 --before no-reset --after no-reset-stub flash-id
```

Check that the reported flash capacity is exactly 2 MiB (2,097,152 bytes). Abort for any unknown/different capacity, communication failure, power instability or unexpected behavior. Do not choose a smaller region or extrapolate a dump.

```powershell
python -m esptool --chip esp8266 --port COMx --baud 115200 --before no-reset --after no-reset-stub read-flash 0x0 0x200000 "X:\private-backup\read-a.bin"
python -m esptool --chip esp8266 --port COMx --baud 115200 --before no-reset --after no-reset-stub read-flash 0x0 0x200000 "X:\private-backup\read-b.bin"
```

Each invocation must perform a genuine read from the same powered device. Do not manufacture the second file by copying the first. Keep the device in download/stub mode between captures, not booting the stock application. If a capture fails, preserve it separately and investigate; do not silently substitute bytes. esptool validates a device-provided MD5 at the end of each stub read. The host verifier independently compares all bytes of the two files and computes SHA-256.

On ESP8266 the ROM-only read routine is not implemented; **do not use `--no-stub`** for this procedure. The flasher stub is uploaded into volatile RAM and flash attachment/configuration can change volatile state; the listed commands do not intentionally program or erase flash. This is not a claim that the device is electrically safe or that its state is unchanged. In the pinned release, `--after no-reset` can soft-reset the running stub to the ROM loader, whereas `--after no-reset-stub` leaves it in the stub. Returning to normal stock boot is a separate owner-approved operation, not part of this acquisition. Do not execute erase, write, OTA, revert or restoration commands.

## 3. Offline verification

Run from the project checkout with Node.js 22 or later. No hardware connection is opened.

```powershell
node recovery/backup/verify_flash_backup.mjs "X:\private-backup\read-a.bin" "X:\private-backup\read-b.bin"
node recovery/backup/verify_flash_backup.mjs --private-report "X:\private-backup\read-a.bin" "X:\private-backup\read-b.bin"
```

The default report excludes device-specific SHA-256 fingerprints. The optional private report includes the full-capture and per-region hashes for local integrity checking; keep it in the protected backup directory. Both reports contain limited configuration metadata, not raw flash contents, credentials, file names from the filesystem or identifiers. Review before sharing. Neither mode creates or modifies a file.

| Result | Meaning |
| --- | --- |
| Exit 0 | Exact-sized, nonuniform pair is byte-identical; rBoot config matches the supported layout and flag bounds. **Not authorization or proof of recovery.** |
| Exit 2 | Capture/usage blocked: lengths, trivial fill, mismatch, same underlying file, unreadable/changed input or invalid invocation. |
| Exit 3 | Pair matches but rBoot layout or flag fields are not supported. Preserve both files, stop and investigate. |

Different files are necessary, not proof of two independent device reads. A correct-length identical capture can still be wrong or incomplete in provenance. A readback cannot identify the app that was executing before entering download mode. No physical or runtime evidence is produced by this tool. Nonzero user_flags are a possible stock FS migration request (including unknown bits); restoration is not approved.

The report covers the complete fixed map (half-open intervals), including the gaps, full 4 KiB config sector, both app/FS slots, RF reservation and system tail. Each region is classified erased (all FF), zero-filled or unclassified. Bootloader and application classifications compare the exact known RC factory file **prefix only**; a match says nothing about bytes after that prefix, and a mismatch does not prove corruption or identify another version. Each FS classification compares the complete fixed 256 KiB region against the factory filesystem. A personalized FS is expected to differ; unclassified is not proof of integrity or corruption. The config tail is classified without exposing raw bytes. Region hashes cover the full intervals, not just factory prefixes.

The verifier uses the existing bounded [rBoot config parser](../../original/reverse-engineering/stock_fs_recovery_model.mjs) and known [factory inventory](../../original/files/shbtn2-1.14.1-rc1.inventory.json). `recoveryReady` is always false, including when all hashes match. Independently validate the previous/executing application, personalized FS integrity, physical recovery route, power/transport health and explicit authorization before any trial. No restore command is implemented.

## Regression tests

```sh
node --test original/reverse-engineering/tests/test_flash_backup.mjs
```

The tests use only synthetic images and temporary local files. They cover exact size, byte mismatch, trivial fill, complete map/hash coverage, both configured slots, malformed layout/flags, migration flags, redaction and CLI/same-file handling. No stock or device-specific image is required in CI.
