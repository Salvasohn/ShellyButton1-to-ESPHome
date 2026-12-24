// SPDX-License-Identifier: MIT
#pragma once

#include <cstdint>

namespace shbtn2 {
namespace rboot {

// Review-only policy. No hardware, flash, timer, reboot or confirmation action.
// The evidence producer must use a unique session identifier and a monotonic
// 64-bit time base (never a raw wrapping millis() value). False means unknown
// or failed. Passing this policy is not proof of device safety.
constexpr std::uint64_t kMaxEvidenceAgeMs = 30000;
constexpr std::uint8_t kUnknownSlot = 0xff;

struct Evidence {
  bool verified = false;
  std::uint64_t session = 0;
  std::uint64_t observed_ms = 0;
};

struct SlotEvidence {
  Evidence evidence{};
  std::uint8_t slot = kUnknownSlot;
};

struct BootSnapshot {
  Evidence normal_config_read{};
  Evidence exact_bootloader_verified{};
  SlotEvidence executing_slot{};
  std::uint32_t real_flash_size = 0;
  std::uint32_t configured_flash_size = 0;
  std::uint32_t app0 = 0;
  std::uint32_t app1 = 0;
  std::uint32_t app0_size = 0;
  std::uint32_t app1_size = 0;
  std::uint32_t fs0 = 0;
  std::uint32_t fs1 = 0;
  std::uint32_t fs0_size = 0;
  std::uint32_t fs1_size = 0;
  std::uint8_t magic = 0;
  std::uint8_t version = 0;
  std::uint8_t mode = 0xff;
  std::uint8_t slot_count = 0;
  std::uint8_t current = kUnknownSlot;
  std::uint8_t previous = kUnknownSlot;
  std::uint8_t unconfirmed = 0xff;
  std::uint8_t attempts = 0xff;
  std::uint8_t stock_update = 0xff;
  std::uint32_t user_flags = 0xffffffffu;
};

struct ManualAuthorization {
  Evidence evidence{};
  std::uint8_t candidate = kUnknownSlot;
  std::uint8_t previous = kUnknownSlot;
};

struct TrialEvidence {
  std::uint64_t session = 0;
  std::uint64_t now_ms = 0;
  std::uint8_t intended_candidate = kUnknownSlot;
  std::uint8_t intended_previous = kUnknownSlot;
  BootSnapshot boot{};
  Evidence physical_recovery_path{};
  SlotEvidence previous_app{};
  SlotEvidence previous_fs{};
  Evidence wifi{};
  Evidence api{};
  Evidence validated_spi{};
  ManualAuthorization authorization{};
};

enum class ReviewResult {
  NoSession,
  BootEvidenceUnavailable,
  UnexpectedFlashSize,
  UnexpectedLayout,
  SlotMismatch,
  NotFirstUnconfirmedTrial,
  StockUpdateNotClear,
  StockUserFlagsNotClear,
  PhysicalRecoveryNotVerified,
  PreviousAppNotVerified,
  PreviousFsNotVerified,
  WifiNotVerified,
  ApiNotVerified,
  SpiNotVerified,
  AuthorizationNotVerified,
  AuthorizationSlotMismatch,
  EligibleForReview,
};

constexpr bool fresh(const Evidence &e, const TrialEvidence &trial) {
  return e.verified && trial.session != 0 && e.session == trial.session &&
         e.observed_ms <= trial.now_ms &&
         trial.now_ms - e.observed_ms <= kMaxEvidenceAgeMs;
}

constexpr bool valid_slot(std::uint8_t slot) { return slot <= 1; }

constexpr ReviewResult evaluate(const TrialEvidence &trial) {
  const auto &b = trial.boot;
  if (trial.session == 0) return ReviewResult::NoSession;
  if (!fresh(b.normal_config_read, trial) || !fresh(b.exact_bootloader_verified, trial) ||
      !fresh(b.executing_slot.evidence, trial))
    return ReviewResult::BootEvidenceUnavailable;
  if (b.real_flash_size != 0x200000 || b.configured_flash_size != 0x200000)
    return ReviewResult::UnexpectedFlashSize;
  if (b.magic != 0xe1 || b.version != 1 || b.mode != 0 || b.slot_count != 2 ||
      b.app0 != 0x8000 || b.app1 != 0x108000 ||
      b.app0_size == 0 || b.app0_size > 0xb2ff0 ||
      b.app1_size == 0 || b.app1_size > 0xb2ff0 || b.fs0 != 0xbb000 ||
      b.fs1 != 0x1bb000 || b.fs0_size != 0x40000 || b.fs1_size != 0x40000)
    return ReviewResult::UnexpectedLayout;
  if (!valid_slot(b.current) || !valid_slot(b.previous) || b.current == b.previous ||
      b.current != trial.intended_candidate || b.previous != trial.intended_previous ||
      b.executing_slot.slot != b.current)
    return ReviewResult::SlotMismatch;
  // The documented normal first trial enters the candidate with attempts=1.
  // After normal fallback the current/previous slots match and attempts=0.
  // Reject all other flag values; the policy does not generalize unknown states.
  if (b.unconfirmed != 1 || b.attempts != 1)
    return ReviewResult::NotFirstUnconfirmedTrial;
  // Conservative gate, not a claim about stock updater semantics: do not
  // review a trial if the separate stock-update flag is not demonstrably clear.
  if (b.stock_update != 0) return ReviewResult::StockUpdateNotClear;
  // Stock FS handler tests the entire user_flags word independently of byte 9.
  if (b.user_flags != 0) return ReviewResult::StockUserFlagsNotClear;
  if (!fresh(trial.physical_recovery_path, trial))
    return ReviewResult::PhysicalRecoveryNotVerified;
  if (!fresh(trial.previous_app.evidence, trial) || trial.previous_app.slot != b.previous)
    return ReviewResult::PreviousAppNotVerified;
  if (!fresh(trial.previous_fs.evidence, trial) || trial.previous_fs.slot != b.previous)
    return ReviewResult::PreviousFsNotVerified;
  if (!fresh(trial.wifi, trial)) return ReviewResult::WifiNotVerified;
  if (!fresh(trial.api, trial)) return ReviewResult::ApiNotVerified;
  if (!fresh(trial.validated_spi, trial)) return ReviewResult::SpiNotVerified;
  if (!fresh(trial.authorization.evidence, trial))
    return ReviewResult::AuthorizationNotVerified;
  if (trial.authorization.candidate != b.current || trial.authorization.previous != b.previous)
    return ReviewResult::AuthorizationSlotMismatch;
  return ReviewResult::EligibleForReview;
}

}  // namespace rboot
}  // namespace shbtn2
