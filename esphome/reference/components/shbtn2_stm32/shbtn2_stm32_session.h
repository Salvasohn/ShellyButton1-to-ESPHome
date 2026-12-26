#pragma once

// SHBTN-2 STM32 application session: the single owner of bus scheduling. Pure
// and host-tested; used by the shbtn2_button component. No GPIO, timers or
// Home Assistant code. Event handling ports the confirm-zero strategy of
// original/reverse-engineering/stm32_host_event_policy.mjs. Candidates are raw
// status bits, never verified button presses. Nothing is verified on hardware.
// Design: esphome/software-architecture/session-controller.md

#include "shbtn2_stm32_command_writer.h"

#include <stddef.h>
#include <stdint.h>

namespace shbtn2_stm32 {

// All durations are unmeasured assumptions. Out-of-range values are clamped.
struct SessionConfig {
  // No default: every CMD2 overwrites the whole control byte.
  explicit SessionConfig(bool wake) : periodic_wake(wake) {}

  bool periodic_wake;
  uint32_t min_gap_ms{20};          // Between any two transactions. 1..1000.
  uint32_t poll_interval_ms{50};    // Idle CMD1 polling.
  uint32_t retry_ms{20};            // Repeated CMD2 and CMD8.
  uint8_t cmd8_attempts{3};         // At least 1.
  uint16_t keep_awake_value{360};   // CMD4, nominal seconds. At least 180.
  uint32_t keep_awake_renew_ms{60000};  // At most 60000.
  uint32_t keep_awake_retry_ms{500};    // At most 5000.
  uint32_t backoff_initial_ms{100};     // 1..backoff_max_ms.
  uint32_t backoff_max_ms{2000};        // At most 10000.
  uint16_t period_min{0};           // CMD3.
  uint16_t multipress_ms{600};      // CMD3, non-zero.
  uint16_t longpress_ms{800};       // CMD3, non-zero.
};

enum class SessionAction : uint8_t {
  kNone,
  kReadVersion,  // CMD5
  kKeepAwake,    // CMD4
  kConfigure,    // CMD3
  kReadStatus,   // CMD1
  kClear,        // CMD2
  kRearm,        // CMD8
  kPatterns,     // CMD2 without clear
  kShutdown,     // CMD4(0)
};

struct Candidate {
  uint8_t flag{0};         // One of the kCandidate* masks.
  bool at_startup{false};  // Seen in the first valid reply of this run.
};

struct TickResult {
  SessionAction action{SessionAction::kNone};  // At most one transaction.
  bool ok{false};  // Reply valid, or request queued (not applied).
  ReadError read_error{ReadError::kNone};    // CMD1 and CMD5.
  WriteError write_error{WriteError::kNone};
  WriterGate gate{WriterGate::kAllowed};     // Not kAllowed: nothing was sent.
  bool version_mismatch{false};
  Status status{};                 // Valid for a successful CMD1 only.
  Candidate candidates[4]{};       // Hand off before the next tick.
  size_t candidate_count{0};
  uint8_t new_unknown_bits{0};     // Byte 0 bits 0x20/0x40/0x80 newly set.
  bool rearm_unconfirmed{false};   // All CMD8 attempts failed.
};

class Stm32Session {
 public:
  static constexpr uint16_t kMinKeepAwakeValue = 180;
  static constexpr uint32_t kMaxKeepAwakeRenewMs = 60000;
  static constexpr uint8_t kSuccessesToResetBackoff = 8;
  // No bus traffic right after CMD4(0): the supply is being removed.
  static constexpr uint32_t kShutdownQuietMs = 3000;

  Stm32Session(ReadOnlyTransport &reader, WriterTransport &writer,
               const SessionConfig &config)
      : client_(reader), writer_(reader, writer), config_(clamped(config)) {
    keep_value_ = config_.keep_awake_value;
    writer_.set_spacing_ms(config_.min_gap_ms);
  }

  // Disabled by default. Enabling starts a new run: event state is forgotten.
  void set_enabled(bool enabled) {
    if (enabled == enabled_) return;
    enabled_ = enabled;
    writer_.set_enabled(enabled);
    reset_run();
  }

  void set_permissions(const WriterPermissions &permissions) {
    permissions_ = permissions;
    writer_.set_permissions(permissions);
    drop_pending();
    configured_ = false;
  }

  // For an externally known STM32 reset. Event suppression is kept.
  void relock() {
    writer_.relock();
    drop_pending();
    configured_ = false;
    keep_awake_due_ = true;
  }

  // CMD2 pattern modes 0..6 for the three outputs (0 = leave unchanged).
  void request_patterns(uint8_t mode0, uint8_t mode1, uint8_t mode2) {
    patterns_[0] = mode0;
    patterns_[1] = mode1;
    patterns_[2] = mode2;
    pending_patterns_ = true;
  }

  // One CMD2 clear outside the event policy. Needs the event_ack permission.
  void request_clear() {
    if (may_clear()) pending_clear_ = true;
  }

  // Ends keep-awake renewal and requests CMD4(0) after pending CMD2/CMD8.
  // Needs the immediate_teardown permission. Without effect on external power
  // (the STM32 then never tears down).
  void request_shutdown() {
    if (shutdown_requested_) return;
    shutdown_requested_ = true;
    shutdown_queued_ = false;
  }
  void cancel_shutdown() {
    if (!shutdown_requested_) return;
    shutdown_requested_ = false;
    keep_awake_due_ = true;
  }
  // Changes the CMD4 value (at least 180) and sends it at the next opportunity.
  // Used before work that blocks ticking, such as an OTA write.
  void set_keep_awake(uint16_t value) {
    keep_value_ = value < kMinKeepAwakeValue ? kMinKeepAwakeValue : value;
    shutdown_requested_ = false;
    keep_awake_due_ = true;
    keep_awake_held_ = false;
  }
  bool keep_awake_pending() const { return keep_awake_due_; }

  bool shutdown_queued() const { return shutdown_requested_ && shutdown_queued_; }

  // True while a reported bit is not confirmed clear or a CMD8 is still due.
  // False does not mean that no press is pending. Without clear permission a
  // reported bit stays unconfirmed.
  bool has_unconfirmed() const { return latched_ != 0 || rearm_left_ > 0 || pending_rearm_; }

  TickResult tick(uint32_t now) {
    TickResult result{};
    if (!enabled_) return result;
    expire_timers(now);
    if (gap_active_) return result;
    if (shutdown_queued() && uint32_t(now - shutdown_ms_) < kShutdownQuietMs) return result;

    if (permissions_.power && keep_awake_due_ && !keep_awake_held_ &&
        !shutdown_requested_) {
      if (writer_.version_ok()) keep_awake(now, &result);
      else read_version(now, &result);
      // Failures on this path also delay only the next keep-awake attempt.
      if (result.action != SessionAction::kNone && !result.ok) {
        keep_awake_held_ = true;
        keep_awake_failed_ms_ = now;
      }
    } else if (backoff_active_) {
      return result;
    } else if (!writer_.version_ok()) {
      read_version(now, &result);
    } else if (permissions_.config && !configured_) {
      configure(now, &result);
    } else if (pending_clear_) {
      clear(now, &result);
    } else if (pending_rearm_) {
      rearm(now, &result);
    } else if (pending_patterns_) {
      patterns(now, &result);
    } else if (shutdown_requested_ && !shutdown_queued_) {
      shutdown(now, &result);
    } else if (poll_now_ || !polled_ ||
               uint32_t(now - polled_ms_) >= config_.poll_interval_ms) {
      read_status(now, &result);
    }
    return result;
  }

 private:
  static uint32_t clamp(uint32_t value, uint32_t low, uint32_t high) {
    return value < low ? low : value > high ? high : value;
  }
  static SessionConfig clamped(SessionConfig c) {
    c.min_gap_ms = clamp(c.min_gap_ms, 1, 1000);
    if (c.cmd8_attempts == 0) c.cmd8_attempts = 1;
    if (c.keep_awake_value < kMinKeepAwakeValue) c.keep_awake_value = kMinKeepAwakeValue;
    c.keep_awake_renew_ms = clamp(c.keep_awake_renew_ms, 1, kMaxKeepAwakeRenewMs);
    c.keep_awake_retry_ms = clamp(c.keep_awake_retry_ms, 1, 5000);
    c.backoff_max_ms = clamp(c.backoff_max_ms, 1, 10000);
    c.backoff_initial_ms = clamp(c.backoff_initial_ms, 1, c.backoff_max_ms);
    return c;
  }

  bool may_clear() const {
    return permissions_.event_ack && (permissions_.power || !config_.periodic_wake);
  }

  void reset_run() {
    gap_active_ = backoff_active_ = keep_awake_held_ = false;
    keep_awake_due_ = true;
    configured_ = polled_ = poll_now_ = false;
    pending_clear_ = pending_rearm_ = false;
    pending_patterns_ = shutdown_requested_ = shutdown_queued_ = false;
    backoff_ms_ = 0;
    successes_ = 0;
    latched_ = unknown_ = rearm_left_ = 0;
    clear_timed_ = rearm_timed_ = synced_ = false;
  }

  // Unsigned subtraction is safe across millis() wraparound; expired timers are
  // latched so that they cannot become active again later.
  void expire_timers(uint32_t now) {
    if (gap_active_ && uint32_t(now - last_ms_) >= config_.min_gap_ms)
      gap_active_ = false;
    if (backoff_active_ && uint32_t(now - failed_ms_) >= backoff_ms_)
      backoff_active_ = false;
    if (keep_awake_held_ &&
        uint32_t(now - keep_awake_failed_ms_) >= config_.keep_awake_retry_ms)
      keep_awake_held_ = false;
    if (!keep_awake_due_ &&
        uint32_t(now - kept_awake_ms_) >= config_.keep_awake_renew_ms)
      keep_awake_due_ = true;
  }

  void begin(SessionAction action, uint32_t now, TickResult *result) {
    result->action = action;
    gap_active_ = true;
    last_ms_ = now;
  }

  void succeeded(TickResult *result) {
    result->ok = true;
    if (successes_ < kSuccessesToResetBackoff) ++successes_;
    if (successes_ == kSuccessesToResetBackoff) backoff_ms_ = 0;
  }

  void failed(uint32_t now) {
    successes_ = 0;
    backoff_ms_ = backoff_ms_ == 0
                      ? config_.backoff_initial_ms
                      : clamp(backoff_ms_ * 2, 1, config_.backoff_max_ms);
    backoff_active_ = true;
    failed_ms_ = now;
    relock();
  }

  // Unsent requests are dropped; the next valid reply decides again.
  void drop_pending() {
    pending_clear_ = false;
    if (pending_rearm_) {  // Not sent: give the attempt back.
      pending_rearm_ = false;
      ++rearm_left_;
      rearm_timed_ = false;
    }
  }

  void read_version(uint32_t now, TickResult *result) {
    const WriterVersionResult r = writer_.read_version(now);
    result->gate = r.gate;
    if (r.gate != WriterGate::kAllowed) return;
    begin(SessionAction::kReadVersion, now, result);
    result->read_error = r.data.error;
    if (writer_.version_ok()) {
      succeeded(result);
    } else {
      result->version_mismatch = r.data.error == ReadError::kNone;
      failed(now);
    }
  }

  // Returns true if a request was sent and queued.
  bool finish_write(SessionAction action, const WriteResult &r, uint32_t now,
                    TickResult *result) {
    result->gate = r.gate;
    if (r.gate != WriterGate::kAllowed) return false;
    begin(action, now, result);
    result->write_error = r.error;
    if (r.queued()) {
      succeeded(result);
      return true;
    }
    failed(now);
    return false;
  }

  void keep_awake(uint32_t now, TickResult *result) {
    const WriteResult r = writer_.keep_awake(keep_value_, now);
    if (finish_write(SessionAction::kKeepAwake, r, now, result)) {
      keep_awake_due_ = false;
      kept_awake_ms_ = now;
    }
  }

  void configure(uint32_t now, TickResult *result) {
    const WriteResult r = writer_.configure_timing(
        config_.period_min, config_.multipress_ms, config_.longpress_ms, now);
    if (finish_write(SessionAction::kConfigure, r, now, result))
      configured_ = true;
    else if (r.gate == WriterGate::kInvalidArgument)
      configured_ = true;  // Reported once; it can never succeed.
  }

  void clear(uint32_t now, TickResult *result) {
    const uint8_t control = static_cast<uint8_t>(
        kControlClear | (config_.periodic_wake ? kControlPeriodicWake : 0));
    const WriteResult r = writer_.set_patterns_and_control(0, 0, 0, control, now);
    if (r.gate != WriterGate::kAllowed) {
      result->gate = r.gate;
      return;
    }
    pending_clear_ = false;
    if (finish_write(SessionAction::kClear, r, now, result)) poll_now_ = true;
  }

  void rearm(uint32_t now, TickResult *result) {
    const WriteResult r = writer_.rearm_input(now);
    if (r.gate != WriterGate::kAllowed) {
      result->gate = r.gate;
      return;
    }
    pending_rearm_ = false;
    if (finish_write(SessionAction::kRearm, r, now, result)) {
      rearm_left_ = 0;  // Queued; there is no readback.
      rearm_timed_ = false;
      poll_now_ = true;
    } else if (rearm_timed_ && rearm_left_ == 0) {
      result->rearm_unconfirmed = true;
      rearm_timed_ = false;
    }
  }

  void patterns(uint32_t now, TickResult *result) {
    const uint8_t control = static_cast<uint8_t>(
        config_.periodic_wake ? kControlPeriodicWake : 0);
    const WriteResult r = writer_.set_patterns_and_control(
        patterns_[0], patterns_[1], patterns_[2], control, now);
    if (r.gate == WriterGate::kCooldown || r.gate == WriterGate::kNeedVersion) {
      result->gate = r.gate;
      return;
    }
    pending_patterns_ = false;  // Sent once, or refused for good.
    finish_write(SessionAction::kPatterns, r, now, result);
  }

  void shutdown(uint32_t now, TickResult *result) {
    const WriteResult r = writer_.keep_awake(0, now);
    if (finish_write(SessionAction::kShutdown, r, now, result)) {
      shutdown_queued_ = true;
      shutdown_ms_ = now;
    }
  }

  void read_status(uint32_t now, TickResult *result) {
    begin(SessionAction::kReadStatus, now, result);
    polled_ = true;
    polled_ms_ = now;
    poll_now_ = false;
    const StatusResult r = client_.read_status();
    result->read_error = r.error;
    if (r.error != ReadError::kNone) {
      failed(now);  // Includes the all-zero start window.
      return;
    }
    succeeded(result);
    result->status = r.raw;
    apply_status(r.raw, now, result);
  }

  // confirm-zero, as in step() of the JS policy.
  void apply_status(const Status &status, uint32_t now, TickResult *result) {
    const uint8_t press = status.candidate_bits;
    const uint8_t unknown = status.raw[0] & 0xE0;
    result->new_unknown_bits = static_cast<uint8_t>(unknown & ~unknown_);
    unknown_ = unknown;

    const uint8_t fresh = static_cast<uint8_t>(press & ~latched_);
    // Priority order of the stock selector.
    const uint8_t order[4] = {kCandidateLong, kCandidateDouble, kCandidateMulti,
                              kCandidateSingle};
    for (uint8_t flag : order) {
      if ((fresh & flag) == 0) continue;
      Candidate &c = result->candidates[result->candidate_count++];
      c.flag = flag;
      c.at_startup = !synced_;
    }
    const bool first = !synced_;
    const bool had_latched = latched_ != 0;
    const bool fresh_events = fresh != 0 || result->new_unknown_bits != 0;
    const uint8_t events = static_cast<uint8_t>(press | unknown);
    synced_ = true;
    latched_ = events;

    if (events == 0) {
      clear_timed_ = false;
      if (had_latched || first) {
        rearm_left_ = config_.cmd8_attempts;
        rearm_timed_ = false;
      }
      if (!permissions_.event_ack) {
        rearm_left_ = 0;
      } else if (rearm_left_ != 0 &&
                 (!rearm_timed_ || uint32_t(now - rearm_ms_) >= config_.retry_ms)) {
        pending_rearm_ = true;
        --rearm_left_;
        rearm_timed_ = true;
        rearm_ms_ = now;
      }
      return;
    }
    // A new event shows the input was armed; CMD8 follows its own confirmation.
    rearm_left_ = 0;
    rearm_timed_ = false;
    if (may_clear() && (fresh_events || !clear_timed_ ||
                        uint32_t(now - clear_ms_) >= config_.retry_ms)) {
      pending_clear_ = true;
      clear_timed_ = true;
      clear_ms_ = now;
    }
  }

  ReadOnlyClient client_;
  CommandWriter writer_;
  const SessionConfig config_;
  WriterPermissions permissions_{};
  bool enabled_{false};

  // Scheduling.
  bool gap_active_{false};
  bool backoff_active_{false};
  bool keep_awake_held_{false};
  bool keep_awake_due_{true};
  bool configured_{false};
  bool polled_{false};
  bool poll_now_{false};
  bool pending_clear_{false};
  bool pending_rearm_{false};
  uint32_t last_ms_{0};
  uint32_t failed_ms_{0};
  uint32_t backoff_ms_{0};
  uint32_t keep_awake_failed_ms_{0};
  uint32_t kept_awake_ms_{0};
  uint32_t polled_ms_{0};
  uint8_t successes_{0};

  // Requests from the application.
  uint8_t patterns_[3]{};
  uint16_t keep_value_{0};
  bool pending_patterns_{false};
  bool shutdown_requested_{false};
  bool shutdown_queued_{false};
  uint32_t shutdown_ms_{0};

  // Event policy state.
  uint8_t latched_{0};  // Reported and not yet confirmed clear.
  uint8_t unknown_{0};
  uint8_t rearm_left_{0};
  bool clear_timed_{false};
  bool rearm_timed_{false};
  bool synced_{false};
  uint32_t clear_ms_{0};
  uint32_t rearm_ms_{0};
};

}  // namespace shbtn2_stm32
