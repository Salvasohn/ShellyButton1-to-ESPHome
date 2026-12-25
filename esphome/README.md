# Shelly Button1 to ESPHome

The goal is to replace the ESP8266 stock application while retaining the existing hardware and the companion MCU. ESPHome should eventually expose button events, LED feedback, battery information and low-power behavior through its native Home Assistant integration.

## Workstreams

- [Porting plan](porting/README.md): staged requirements, boot verification and hardware acceptance.
- [Reference ESPHome application](reference/README.md): runnable offline builds and diagnostics, including the restricted STM32 SPI driver.
- [Software architecture](software-architecture/README.md): layers and safety gates.
- [Recovery](../recovery/README.md): restoring the original application is part of the design, not an optional afterthought.

**No full functional port yet.** The current reference code is an offline-compiled experiment. The stock device has not been flashed.
