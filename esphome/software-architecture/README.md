# ESPHome software architecture

The reference component separates transport-independent protocol code from an injectable byte bus and the ESP8266-specific adapter.

```mermaid
flowchart TB
    HA[ESPHome native API / diagnostic buttons] --> C[Shbtn2Stm32 Component]
    C --> G[ManualProbe - enable/version/cooldown gates]
    G --> R[ReadOnlyClient - CMD1/CMD5]
    R --> P[Protocol core - encode/decode/XOR]
    R --> T[StockReadOnlyByteTransport - ACK/NACK, stage waits]
    T --> B[GpioByteBus - mode 3, CS per byte]
    B --> IO[GpioOps interface]
    IO --> A[ArduinoGpioOps - ESP8266]
    IO -. host testing .-> MOCK[Mock GPIO]
    A <--> STM[STM32 companion]
    L[Build-only rBoot layout adapter] -. Link / RF and cache wrappers .-> E[ESP8266 flash]
    RBOOT[Pure trial review policy - host tests] -. no runtime writer .-> Review[Blocked or eligible for review]
```

## Component boundaries

| Layer | Source | Responsibility |
| --- | --- | --- |
| Protocol | [protocol core](../reference/components/shbtn2_stm32/shbtn2_stm32_protocol_core.h) | Request lengths, framing, checksum, pure status/version decoder |
| Commands | [read-only client](../reference/components/shbtn2_stm32/shbtn2_stm32_readonly_client.h) | CMD5 and CMD1 only; transport abstraction; result/error types |
| Byte framing | [byte transport](../reference/components/shbtn2_stm32/shbtn2_stm32_byte_transport.h) | Individual byte exchanges, three 50 µs waits, up to 5 ACK reads; no command resend |
| GPIO | [GPIO byte bus](../reference/components/shbtn2_stm32/shbtn2_stm32_gpio_byte_bus.h) | Fixed GPIO12–15, MSB mode 3, 5 µs experimental half-period, RAII bus release |
| Gate | [manual probe](../reference/components/shbtn2_stm32/shbtn2_stm32_probe.h) | Default disabled, valid version 8 before CMD1, 500 ms spacing, relock on failure |
| ESPHome | [component](../reference/components/shbtn2_stm32/shbtn2_stm32.cpp) | Calls the pure layers and reports diagnostic strings; no startup GPIO operations |

Compile-time Python schema restricts usage to ESP8266 Arduino. An output latch is preloaded before setting output mode, MISO stays input, CS returns HIGH at each byte and is released last at end. GPIO4/16 are untouched.

## State model

```mermaid
stateDiagram-v2
    [*] --> Disabled
    Disabled --> AwaitVersion: explicitly enable at build
    AwaitVersion --> VersionAccepted: valid CMD5 / version 8
    AwaitVersion --> AwaitVersion: invalid response or other version
    VersionAccepted --> VersionAccepted: valid CMD1 / display raw bytes
    VersionAccepted --> AwaitVersion: transport or checksum failure
```

Calls closer than 500 ms are blocked. The status field is raw, not a Home Assistant action. The component does not schedule polling. Tests instantiate the pure C++ layers and injected mock GPIO rather than guessing hardware. Mock tests check bit order, CS, ACK, lengths, checksums, authorization gates and cleanup.

## Future architecture

The final application should add an explicit hardware-abstraction layer for verified button events, LED commands, battery/charging and power state. It must handle event acknowledgement and first wake press reliably. CMD1 returns a cached snapshot without an event ID and CMD2 only queues a conditional clear ([application semantics](../../original/reverse-engineering/stm32-application-semantics.md)), so the design cannot assume exactly-once delivery. The host must also send CMD3 after an STM32 reset and CMD8 after each PC15 event; neither is in the read-only reference. The [host policy design](../../original/reverse-engineering/stm32-host-event-policy.md) is not wired into the component. The [review-only recovery policy](../../recovery/trial-policy.md) remains independent of the runtime driver and does not invoke a writer. Neither an API connection alone nor a successful compile is a health check.

## Writing layers (not connected)

The [command writer](command-writer.md) and the [session controller](session-controller.md) are pure, host-tested designs. The component includes neither.
