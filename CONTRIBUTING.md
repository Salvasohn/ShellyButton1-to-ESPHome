# Contributing

Contributions to this independent project are welcome. Use English and review [AGENTS.md](AGENTS.md), [STATUS.md](STATUS.md) and the [license/notice](NOTICE.md).

## Evidence and reports

Report the exact model and logical HW revision, stock build, relevant hashes, test method, observed result and uncertainty. Distinguish an electrical measurement from static analysis or a synthetic test. Do not post serial/MAC/device IDs, IPs, WiFi keys, unfiltered logs or firmware binaries. Never post a private full-flash backup.

For new reverse-engineering analyses, add a small machine-verifiable audit, exact addresses/anchors, a source hash and tests with synthetic input. The [original file inventory](original/files/README.md) explains how to work locally.

## Changes and testing

- One coherent milestone per branch/PR; keep the history linear. Follow the repository's `VERSION` and immutable tag rules. Maintainers review and explicitly integrate, not agents.
- Add/update the relevant source, tests and English documentation. Keep STATUS.md compact; record milestones in CHANGELOG.md.
- Use [offline tests](original/reverse-engineering/README.md) and [ESPHome reference builds](esphome/reference/README.md). CI uses synthetic secrets and does not upload generated images.
- For hardware contributions, only test on a device you can recover, identify the model and revision, document limitations, and never describe speculative wiring as confirmed. No approval to flash is implied by a PR.
