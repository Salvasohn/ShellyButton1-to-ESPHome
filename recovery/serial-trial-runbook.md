# First serial trial: runbook

For an opened unit with the [verified header](../hardware/board-inspection.md). Image: [`lab_serial_first_boot.yaml`](../esphome/reference/lab_serial_first_boot.yaml). **Each write needs the owner's explicit approval.** Restore has not been executed on hardware yet.

## Preconditions

- Two identical 2 MiB backups exist, one of them on a second medium.
- Stable wiring (pads 1, 2, 6; pad 5 through a resistor to GND for download mode) and USB power on the button. On USB the unit stayed powered through several minutes of flash reads without any application traffic.

## Effect

The image is a plain ESPHome layout. Writing it at `0x0` replaces rBoot and the start of slot 0. Stock OTA and the stock app stop working until the backup is restored. The SDK may rewrite its parameter sectors at the end of flash.

## Write

Enter download mode (pad 5 low, apply power), then:

```powershell
python -m esptool --chip esp8266 --port COM4 --baud 115200 --before no-reset --after no-reset-stub write-flash 0x0 shelly-button1-lab.bin
```

`esptool` compares a digest after writing. On any error stay in download mode and repeat; do not restart the unit.

## Check

1. Release pad 5, disconnect and reconnect power.
2. Serial monitor at 115200 shows the ESPHome log.
3. Join `Shelly-Button1-Lab`, open `http://192.168.4.1`.
4. Press CMD5 (expected `STM version=8`), then CMD1. Both only read.

Stop and restore if: no log, repeated resets, the unit loses power while on USB, or it gets warm.

## Restore

Download mode, then write the backup back. With unstable wiring use the sixteen 128 KiB parts, which can be retried one by one:

```powershell
for ($o = 0; $o -lt 0x200000; $o += 0x20000) {
  $part = "C:\ShellyBackup\part-a-{0:x6}.bin" -f $o
  do { python -m esptool --chip esp8266 --port COM4 --baud 115200 --before no-reset --after no-reset-stub write-flash --flash-mode keep --flash-freq keep --flash-size keep $o $part } while ($LASTEXITCODE -ne 0)
}
```

Stop with Ctrl+C if a part keeps failing, fix the wiring and run it again. The ROM download mode does not depend on flash content.

## Trial results (owner)

### 2026-12-26, first write

- Writing the image succeeded. ESPHome 2026.12.2 booted, `setup()` completed, the access point appeared and accepted the password; a client received a DHCP lease.
- On battery the LEDs blinked blue for about 60 s; the image sends nothing to the STM32.
- `http://192.168.4.1` did not load from a phone with mobile data off. The cause is open. The DEBUG log is silent after setup by design (sensor values log at VERBOSE), so it does not show whether the loop keeps running; the image now logs a liveness line every 3 s.
- With the liveness line: the ESP ran more than 80 s without restart, about 44 KB free heap, one station associated. A phone could not load `/` or `/sensor/Uptime`. The cause is open. The image now also offers Improv Serial, so the button can join the home network and be tested from a wired host.

## Home Wi-Fi over UART

With the unit running normally (pad 5 free) and no other program on the port, run [`improv_wifi.py`](../esphome/tools/improv_wifi.py) with the adapter's port, e.g. `python improv_wifi.py COM4`. The credentials are typed locally and end up in the device flash; later flash dumps contain them.

### 2026-12-26, home network and first STM32 reads (owner)

- Improv Serial provisioning with `improv_wifi.py` worked. Over the home network the web page loads; the ESP ran more than 70 min without restart, without any command to the STM32 until the manual reads.
- HTTP over the device's own access point still fails; cause open.
- CMD5 returned version 8 and CMD1 returned `02 00 20 03 6C`, both with valid ACK and checksum, repeatedly. This confirms SPI on GPIO12-15 and the frame format on hardware.
- Reading of CMD1 per the [static analysis](../original/reverse-engineering/stm32-application-semantics.md): byte 0 `0x02` is the long-press flag (expected for any press while no CMD3 thresholds have been sent: inference), bit 0 (PB6) clear; byte 2 `0x20` is the initial-start reason; bytes 3-4 are a scaled ADC value (`0x036C`, unit unknown). The value did not change across further presses with no CMD2 clear.
- These reads were on battery only, consistent with byte 0 bit 0 (PB6) clear. A later read returned `03 00 20 02 E5` (bit 0 set); whether USB was connected then was not reported.

### 2026-12-26, power-off test on battery (owner)

- Adapter wires removed, no USB, nothing pressed: the first read after start was `00 00 20 03 91` (no flags, no external power).
- The web log stopped at uptime 178 s and the page no longer responded. A later page load showed a new boot (version had to be read again, `00 00 20 03 87`). How that boot was triggered is to be confirmed.
- This matches the predicted default keep-awake of 180 with no CMD4 (about three minutes), and supports PA1 controlling the ESP supply (observed behaviour; the net has not been measured).
- Unexplained: an earlier run stayed up for more than 70 min on battery with the adapter wires attached. Do not rely on automatic power-off while wires are connected.
