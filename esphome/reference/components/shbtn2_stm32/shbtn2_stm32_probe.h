#pragma once

#include "shbtn2_stm32_gpio_byte_bus.h"

namespace shbtn2_stm32 {

enum class ProbeGate : uint8_t { kAllowed, kDisabled, kNeedVersion, kBusy, kCooldown };

template<typename Result> struct ProbeResult {
  ProbeGate gate{ProbeGate::kAllowed};
  Result data{};
};

// Manual requests only. No setup, recurring requests, GPIO reset or retries.
class ManualProbe {
 public:
  static constexpr uint32_t kExpectedVersion = 8;
  static constexpr uint32_t kCooldownMs = 500;

  explicit ManualProbe(GpioOps &io) : bus_(io), transport_(bus_), client_(transport_) {}
  void set_enabled(bool enabled) { enabled_ = enabled; version_ok_ = false; }

  ProbeResult<VersionResult> read_version(uint32_t now) {
    ProbeResult<VersionResult> result{};
    result.gate = check(false, now);
    if (result.gate != ProbeGate::kAllowed) return result;
    version_ok_ = false;
    ScopedBusSession session(bus_);
    if (!session.active()) { result.gate = ProbeGate::kBusy; return result; }
    mark_attempt(now);
    result.data = client_.read_version();
    version_ok_ = result.data.error == ReadError::kNone &&
                  result.data.version == kExpectedVersion;
    return result;
  }

  ProbeResult<StatusResult> read_status(uint32_t now) {
    ProbeResult<StatusResult> result{};
    result.gate = check(true, now);
    if (result.gate != ProbeGate::kAllowed) return result;
    ScopedBusSession session(bus_);
    if (!session.active()) { result.gate = ProbeGate::kBusy; return result; }
    mark_attempt(now);
    result.data = client_.read_status();
    if (result.data.error != ReadError::kNone) version_ok_ = false;
    return result;
  }

 private:
  ProbeGate check(bool status, uint32_t now) const {
    if (!enabled_) return ProbeGate::kDisabled;
    if (status && !version_ok_) return ProbeGate::kNeedVersion;
    if (attempted_ && uint32_t(now - last_ms_) < kCooldownMs)
      return ProbeGate::kCooldown;
    return ProbeGate::kAllowed;
  }
  void mark_attempt(uint32_t now) { attempted_ = true; last_ms_ = now; }
  GpioByteBus bus_;
  StockReadOnlyByteTransport transport_;
  ReadOnlyClient client_;
  bool enabled_{false};
  bool version_ok_{false};
  bool attempted_{false};
  uint32_t last_ms_{0};
};

} // namespace shbtn2_stm32
