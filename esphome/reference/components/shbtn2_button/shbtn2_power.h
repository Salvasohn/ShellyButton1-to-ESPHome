#pragma once

// Pure power-off decision, host-tested. A wrong "true" here cuts the supply.
#include <stdint.h>

namespace shbtn2_power {

// A timestamp taken after `now` counts as zero elapsed, never as a huge value.
inline uint32_t elapsed(uint32_t now, uint32_t since) {
  const uint32_t d = now - since;
  return d > 0x7FFFFFFFu ? 0 : d;
}

struct State {
  uint32_t now{0};
  uint32_t awake_since{0};
  uint32_t activity{0};  // Last event, subscription or delivery.
  uint32_t idle_off{10000};
  uint32_t max_awake{60000};
  bool have_status{false};
  bool external_power{false};
  bool held{false};          // OTA.
  bool wake_pending{false};  // Waiting for a press to be finalized.
  bool listening{false};     // Home Assistant subscribed.
  bool queued{false};        // Undelivered events.
  bool setup{false};         // No stored Wi-Fi.
};

constexpr uint32_t kHardCapMs = 150000;
constexpr uint32_t kSetupCapMs = 300000;

inline bool power_off_due(const State &s) {
  if (!s.have_status || s.external_power || s.held || s.wake_pending) return false;
  const uint32_t awake = elapsed(s.now, s.awake_since);
  if (s.setup) return awake >= kSetupCapMs;
  if (awake >= kHardCapMs) return true;
  if (s.queued) return false;  // Already cleared in the STM32: keep trying.
  if (s.listening) return elapsed(s.now, s.activity) >= s.idle_off;
  return awake >= s.max_awake;
}

}  // namespace shbtn2_power
