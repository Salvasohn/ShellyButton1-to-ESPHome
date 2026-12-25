# Stock-device observations

Owner-performed, closed enclosure, stock firmware 1.14.1-rc1, read-only `/status` requests (2026-12-25). Network and device identifiers are not recorded. These are stock API observations, not electrical measurements.

| Situation | Reported | Note |
| --- | --- | --- |
| USB connected | `uptime` 223 s, `charger` true, `act_reasons` `ext_power`, `event_cnt` 8, battery 100 % / 4.15 V | |
| USB removed, then one short press about 2 minutes later | `uptime` 5 s, `charger` false, `button`, event `S`, count 9 | fresh ESP boot |
| Next press, about 1 minute later | `uptime` 3 s, `button`, `S`, count 10 | fresh ESP boot |
| Next press, about 1 minute later | `uptime` 2 s, `button`, `S`, count 11 | fresh ESP boot |

An earlier observation on USB power reported an `uptime` of 585 s.

## What this supports

- On battery the ESP is off or in a reset-causing sleep between presses; the two cannot be distinguished.
- The press that wakes the device is reported as an event.
- The counter survives the ESP restart, matching the static finding that the stock application keeps it in an STM32 backup register.
- `button` and `ext_power` match the static mapping to PC15 and PB6, so PC15 is very likely the button and PB6 external power.
- 585 s on USB exceeds the estimated default keep-awake range, consistent with PB6 blocking the timeout.

## What it does not show

PA1 as the ESP power switch, the STM32 timeout duration (stock ends its own awake phase), how soon after USB removal the device went off, SPI wiring or timing.
