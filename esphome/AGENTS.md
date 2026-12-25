# ESPHome engineering workflow

Follow root AGENTS.md and STATUS.md. Read only the relevant reference configuration, driver layer and tests. Preserve pure protocol/transport boundaries. Use dependency injection for hardware tests; do not activate unverified command families or drive pins on startup.

The reference applications are experimental; keep SPI disabled by default, omit destructive reset/flash/sleep operations, separate ordinary eboot and rBoot build targets. Keep version/ACK/checksum gates and output release. Do not translate hypotheses into Home Assistant events until live correlation. Compile the target and use strict host tests; a passed build never constitutes flash permission.
