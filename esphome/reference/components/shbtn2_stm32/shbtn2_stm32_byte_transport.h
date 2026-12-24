#pragma once

// Stock-inspired byte-level CMD1/CMD5 transport. NO physical GPIO/SPI implementation.
// Original RC ESP8266 code statically identifies software SPI, mode 3, CS0 low,
// individual one-byte transfers, 50 us stage waits and AA dummy reply clocks.
// Physical pin wiring/timing and CMD1 side effects remain unverified.

#include "shbtn2_stm32_readonly_client.h"

namespace shbtn2_stm32 {

class ByteBus {
 public:
  virtual ~ByteBus() = default;
  // A future physical implementation must assert/deassert CS for EVERY byte.
  // Mode 3, MSB first, active-low CS0. Do not initialize/drive pins here.
  virtual bool transfer_byte(uint8_t tx, uint8_t *rx) = 0;
  virtual void delay_us(uint32_t us) = 0;
};

class StockReadOnlyByteTransport final : public ReadOnlyTransport {
 public:
  explicit StockReadOnlyByteTransport(ByteBus &bus) : bus_(bus) {}

  bool exchange(const uint8_t *request, size_t request_size,
                uint8_t *reply, size_t reply_capacity,
                size_t *reply_size) override {
    if (reply_size == nullptr) return false;
    *reply_size = 0;
    if (request == nullptr || reply == nullptr || request_size != 5 ||
        request[0] != kSyncFirst || request[1] != kSyncSecond ||
        (request[2] != 1 && request[2] != 5) || request[3] != 0 ||
        request[4] != static_cast<uint8_t>(0xFF ^ request[2])) return false;
    const size_t expected = request[2] == 1 ? 6 : 5;
    if (reply_capacity < expected) return false;

    uint8_t ignored = 0;
    if (!bus_.transfer_byte(request[0], &ignored) ||
        !bus_.transfer_byte(request[1], &ignored)) return false;
    bus_.delay_us(kStageDelayUs);
    if (!bus_.transfer_byte(request[2], &ignored) ||
        !bus_.transfer_byte(request[3], &ignored)) return false;
    bus_.delay_us(kStageDelayUs);
    if (!bus_.transfer_byte(request[4], &ignored)) return false;
    bus_.delay_us(kStageDelayUs);

    // Poll up to five times, like the stock reply-wait branch. Deliberately
    // no command retransmission, reset, resync burst or power/flash operations.
    bool ack = false;
    for (size_t i = 0; i < kAckPollLimit; ++i) {
      uint8_t rx = 0;
      if (!bus_.transfer_byte(kSyncFirst, &rx) || rx == kNack) return false;
      if (rx == kAck) { ack = true; break; }
    }
    if (!ack) return false;

    uint8_t pending[6]{};
    for (size_t i = 0; i < expected; ++i) {
      if (!bus_.transfer_byte(kSyncFirst, &pending[i])) return false;
    }
    // ReadOnlyClient already validates the response XOR. Never expose a partial response.
    for (size_t i = 0; i < expected; ++i) reply[i] = pending[i];
    *reply_size = expected;
    return true;
  }

  static constexpr uint32_t kStageDelayUs = 50;
  static constexpr size_t kAckPollLimit = 5;
 private:
  ByteBus &bus_;
};

} // namespace shbtn2_stm32
