#pragma once

// Experimental software SPI for SHBTN-2 (stock compiled GPIO defaults).
// Physical wiring and timing are NOT verified. Never used at boot.
#include "shbtn2_stm32_byte_transport.h"

namespace shbtn2_stm32 {

class GpioOps {
 public:
  virtual ~GpioOps() = default;
  virtual void input(uint8_t pin) = 0;
  // Preload output latch before enabling the output driver.
  virtual void output(uint8_t pin, bool level) = 0;
  virtual void write(uint8_t pin, bool level) = 0;
  virtual bool read(uint8_t pin) = 0;
  virtual void delay_us(uint32_t us) = 0;
};

class GpioByteBus final : public ByteBus {
 public:
  explicit GpioByteBus(GpioOps &io) : io_(io) {}
  GpioByteBus(const GpioByteBus &) = delete;
  GpioByteBus &operator=(const GpioByteBus &) = delete;

  static constexpr uint8_t kMiso = 12, kMosi = 13, kClock = 14, kCs = 15;
  // NOT the stock "18": that argument is a CPU-dependent NOP loop count.
  // Conservative starting point, subject to physical measurement.
  static constexpr uint32_t kHalfPeriodUs = 5;

  bool begin() {
    if (active_) return false;
    io_.input(kMiso);
    io_.output(kCs, true);
    io_.output(kClock, true);
    io_.output(kMosi, false);
    active_ = true;
    io_.delay_us(kHalfPeriodUs);
    return true;
  }

  void end() {
    if (!active_) return;
    io_.write(kCs, true);
    io_.write(kClock, true);
    io_.input(kMosi);
    io_.input(kClock);
    io_.input(kCs);  // GPIO15 is a boot strap; leave no output driven.
    active_ = false;
  }

  bool transfer_byte(uint8_t tx, uint8_t *rx) override {
    if (!active_ || rx == nullptr) return false;
    uint8_t value = 0;
    io_.write(kCs, false);
    io_.delay_us(kHalfPeriodUs);
    // Mode 3: idle high, falling edge changes data, rising edge samples.
    for (unsigned bit = 0; bit < 8; ++bit) {
      io_.write(kClock, false);
      io_.write(kMosi, (tx & (0x80u >> bit)) != 0);
      io_.delay_us(kHalfPeriodUs);
      io_.write(kClock, true);
      value = static_cast<uint8_t>((value << 1) | (io_.read(kMiso) ? 1u : 0u));
      io_.delay_us(kHalfPeriodUs);
    }
    io_.write(kCs, true);
    io_.delay_us(kHalfPeriodUs);
    *rx = value;
    return true;
  }

  void delay_us(uint32_t us) override {
    if (active_) io_.delay_us(us);
  }

 private:
  GpioOps &io_;
  bool active_{false};
};

// Stack scope: all exits, including bad ACK/checksum, release the bus.
class ScopedBusSession {
 public:
  explicit ScopedBusSession(GpioByteBus &bus) : bus_(bus), active_(bus.begin()) {}
  ~ScopedBusSession() { if (active_) bus_.end(); }
  ScopedBusSession(const ScopedBusSession &) = delete;
  ScopedBusSession &operator=(const ScopedBusSession &) = delete;
  bool active() const { return active_; }
 private:
  GpioByteBus &bus_;
  bool active_;
};

} // namespace shbtn2_stm32
