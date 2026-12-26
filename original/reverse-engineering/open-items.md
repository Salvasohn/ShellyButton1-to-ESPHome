# Incompletely reverse-engineered features

State of 2026-12-26. "Static" means derived from the exact stock images only.

| Feature | Known | Open |
| --- | --- | --- |
| Button wake | a press powers the ESP; stock reports the press | one read after a button wake showed `00 00 20` (no press, initial start): whether the waking press is reliably available |
| Power-off by CMD4(0) | the application's request is followed by an immediate restart on battery (owner observation, about every 14 s) | static: teardown ends in Stop mode and no wake source reports 0x20, so an STM32 reset (which always powers the ESP) is likely; its cause, the GPIO16 wiring and whether radio-off prevents it are unproven |
| Press types (CMD3, CMD1 byte 0) | static; CMD1 verified on hardware | thresholds, single/double/triple/long not verified on hardware |
| Event clear and re-arm (CMD2, CMD8) | static, host-tested | not verified on hardware |
| Power-off and keep-awake (CMD4, PA1) | off after about 3 min without CMD4 observed | CMD4 effect not verified; one run stayed up over 70 min with adapter wires attached |
| Battery level | scaled ADC value in CMD1 bytes 3-4 | unit, divider, conversion to volts or percent |
| External power / charging | PB6 as external power, consistent with observation | charging versus full; charger status signal |
| LEDs (CMD2 patterns) | three outputs, modes 0-6; press feedback appears without any ESP command (owner observation) | colour and polarity of each output; the STM32's own LED logic |
| Second button (PB3) | separate flags and thresholds | physical button, meaning of bits 0x20/0x40 |
| Periodic wake | static: CMD2 bit 0x04 and CMD3 period | unused; no heartbeat while asleep |
| CMD6, CMD7, CMD9 | partly static | not used (no stock event counter, no input mute) |
| STM32 firmware | stock firmware stays; update path via GPIO4/16 seen statically | not reimplemented, never dumped from the device |
| Device access point | DHCP works | HTTP fails, cause unknown |
| Installation and restore | serial install works | restore by writing the backup never exercised; OTA from stock not analysed |
