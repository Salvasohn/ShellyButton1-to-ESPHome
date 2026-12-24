# Third-party material and attribution

This repository is an independent community research project, not affiliated with Shelly.

- The project's own code and documentation are available under the [MIT License](LICENSE).
- Shelly's original firmware, embedded STM32 image, stock filesystem, trademarks and any manufacturer artwork are **not relicensed** by this project. The original images are not distributed here. Acquire them independently through authorized channels; use the [original files inventory](original/files/README.md) to verify exact hashes and build identities.
- [ESPHome](https://github.com/esphome/esphome) is a separate project under its own license.
- The experimental rBoot backend is referenced at the exact revision [FreeShelly OTA, `15a03ed337d068e92f9122466a5b99295e706c3f`](https://github.com/oxynatOr/free-shelly-ota/tree/15a03ed337d068e92f9122466a5b99295e706c3f/experimental/gen1). The SHBTN-2 layout-only adapter incorporates adapted build glue and two RF/cache wrappers from that pinned revision; the adapted code retains [Apache-2.0 LICENSE](esphome/reference/components/shbtn2_rboot_layout/LICENSE) and [NOTICE](esphome/reference/components/shbtn2_rboot_layout/NOTICE). No upstream OTA receiver or GPL OTA backend is included. Respect upstream licenses and applicable licenses for built firmware.
- [Mongoose OS SPI](https://github.com/mongoose-os-libs/spi) and the [Shelly H&T Gen1 protocol research](https://github.com/oxynatOr/esphome-shelly_ht_gen1/blob/main/docs/stm-protocol.md) were useful references. Their licenses remain unchanged.

Build artifacts may include components under different licenses. The MIT license for this repository does not change those obligations.
