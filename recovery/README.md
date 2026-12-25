# ESPHome to Shelly Button1 — recovery

**Recovery is a release gate.** This project has not yet demonstrated wireless stock recovery on SHBTN-2, and the owner's device remains on its original application.

The stock ESP8266 uses Mongoose OS and rBoot with two application/filesystem locations. The [rBoot analysis](rboot-analysis.md) proves normal unconfirmed-slot selection in the exact bootloader, but the stock filesystem upgrade logic and electrical/power behavior can still prevent a successful restoration.

## Recovery options

| Route | Current evidence | Limit |
| --- | --- | --- |
| Stock updater keeps prior app/FS in other slot | Stock firmware manifest and rBoot code | Actual flash contents/active slot unknown; no first-install test |
| Automatic rBoot fallback | One unconfirmed trial, next boot selects previous slot | Flag 7 remains set; stock FS behavior not verified |
| Authenticated `gen1_ota` revert while ESPHome reachable | Pinned upstream implements explicit slot validation and config update | On SHBTN-2 untested; no guarantee if WiFi or power fails |
| UART recovery with private full flash backup | General ESP8266 recovery route | Access, correct pads/voltage/boot mode and a full private backup must be verified; case opening may be required |

The [read-only acquisition and verification plan](backup/README.md) specifies two independent exact 2 MiB readbacks, offline comparison and local private storage. No physical access or actual backup has been demonstrated.

The [serial trial runbook](serial-trial-runbook.md) covers an opened, backed-up unit.

The stock firmware ZIP alone is not a device backup. It does not contain current configuration, credentials or every flash sector. [Stock filesystem migration analysis](stock-fs-migration.md) proves that a nonzero independent user_flags word triggers the handler when invoked; file copying skips existing destinations and the stock config writer erases sector 7 but writes only 84 bytes. Preserve both personalized filesystems and the full config sector before considering hardware work.

## Reference candidate

The [combined reference build](../esphome/reference/diagnostic_stm32_spi_gen1ota.yaml) contains a protected fallback AP, a read-only slot/status diagnostic and the local layout-only adapter. Neither rBoot reference build includes the upstream confirmation timer, OTA receiver, revert operation or application-level config writer. SDK RF calibration remains a separate possible write; real recovery is not proven. The original bootloader is not intentionally replaced.

The pinned upstream source implements a password-authenticated `revert`, but it is intentionally absent from the current reference builds; a reachable wireless recovery path must be designed and verified separately. No operational upload/revert script or prebuilt flashable ZIP is distributed by this project.

## Restoration acceptance criteria

1. Confirm actual stock bootloader/header, flash size, active slot, alternate app and filesystem integrity.
2. Keep the manufacturer firmware and device-specific backup private and intact.
3. Prove a bounded trial: no permanent boot confirmation without validated WiFi, API and STM32 communication and explicit authorization; safe behavior for missing connections or crashes.
4. Verify restoration from each relevant starting slot; verify filesystem, network configuration, button input and STM32 version after return.
5. Exercise failed trial, power-loss and repeated-update scenarios on a recoverable lab unit before calling the procedure reliable.

Never flash or erase a boot/config sector based solely on a manifest or a successful CI build. The [review-only policy](trial-policy.md) and host tests now block missing boot/slot, recovery, functional health and authorization evidence. The policy cannot write or confirm. The next step is establishing the actual slot/bootloader and physical/stock-filesystem recovery route before considering any controlled trial. See [porting plan](../esphome/porting/README.md).
