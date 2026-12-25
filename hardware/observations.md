# Stock-device observations

Owner-performed, closed enclosure, stock firmware 1.14.1-rc1, read-only `/status` requests (2026-12-25). Network and device identifiers are not recorded. These are stock API observations, not electrical measurements.

| Situation | Reported | Note |
| --- | --- | --- |
| USB connected | `uptime` 223 s, `charger` true, `act_reasons` `ext_power`, `event_cnt` 8, battery 100 % / 4.15 V | |
| USB removed, then one short press about 2 minutes later | `uptime` 5 s, `charger` false, `button`, event `S`, count 9 | fresh ESP boot |
| Next press, about 1 minute later | `uptime` 3 s, `button`, `S`, count 10 | fresh ESP boot |
| Next press, about 1 minute later | `uptime` 2 s, `button`, `S`, count 11 | fresh ESP boot |

## USB removal

**After long USB operation:** polled once per second, the device answered until `uptime` 389 s with `act_reasons` `ext_power`, and was unreachable from the next request after unplugging, without any further reply. This matches the static prediction: USB keeps the device on well past the default deadline, and once external power is gone an expired deadline or the stock shutdown request ends the awake phase at once. PB6 therefore does not stay high for long in this case. The `charger` value was not captured.

**After short USB operation (partly unexplained):** in a separate run with USB connected for less than 3 minutes, the device stayed reachable for about 63 s after unplugging. `uptime` at unplugging was not recorded.

Stock runs a 1 s timer from boot that requests shutdown from tick 51 once external power is gone (boot reasons `poweron` and PB3 wait until 165 s uptime), and an expired STM32 deadline stops the link as soon as PB6 is low. A boot that blocked sleep until 165 s, or PB6 bounce restarting the link, would fit; `uptime` was not recorded, so neither is verified.

An earlier observation on USB power reported an `uptime` of 585 s.

## USB enumeration

A Windows PC listed no new present device about 20 seconds after connecting the button. A control run with the same cable (through a Micro-USB to USB-C adapter) listed a phone, so the cable carries data. No USB-serial bridge or other USB function appeared on the running stock device. This is strong evidence that there is no usable USB programming path in normal operation. It does not prove that the data lines are unconnected: a function that only appears in a boot mode, or an effect of the adapter orientation, is not excluded.

## What this supports

- On battery the ESP is off or in a reset-causing sleep between presses; the two cannot be distinguished.
- The press that wakes the device is reported as an event.
- The counter survives the ESP restart, matching the static finding that the stock application keeps it in an STM32 backup register.
- `button` and `ext_power` match the static mapping to PC15 and PB6, so PC15 is very likely the button and PB6 external power.
- 585 s on USB exceeds the estimated default keep-awake range, consistent with PB6 blocking the timeout.

## What it does not show

PA1 as the ESP power switch, the STM32 timeout duration (stock ends its own awake phase), how soon after USB removal the device went off, SPI wiring or timing.
