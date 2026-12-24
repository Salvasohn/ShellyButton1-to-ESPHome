// SPDX-License-Identifier: MIT
#include "shbtn2_rboot_trial_policy.h"

#include <cassert>
#include <cstdint>
#include <limits>

using namespace shbtn2::rboot;

static_assert(evaluate(TrialEvidence{}) == ReviewResult::NoSession);

TrialEvidence complete_trial(std::uint8_t candidate = 1) {
  TrialEvidence t{};
  t.session = 42;
  t.now_ms = 100000;
  const Evidence good{true, t.session, t.now_ms - 1000};
  t.intended_candidate = candidate;
  t.intended_previous = static_cast<std::uint8_t>(1 - candidate);
  auto &b = t.boot;
  b.normal_config_read = good;
  b.exact_bootloader_verified = good;
  b.executing_slot = {good, t.intended_candidate};
  b.real_flash_size = b.configured_flash_size = 0x200000;
  b.app0 = 0x8000;
  b.app1 = 0x108000;
  b.app0_size = b.app1_size = 0xb2ff0;
  b.fs0 = 0xbb000;
  b.fs1 = 0x1bb000;
  b.fs0_size = b.fs1_size = 0x40000;
  b.magic = 0xe1;
  b.version = 1;
  b.mode = 0;
  b.slot_count = 2;
  b.current = t.intended_candidate;
  b.previous = t.intended_previous;
  b.unconfirmed = 1;
  b.attempts = 1;
  b.stock_update = 0;
  b.user_flags = 0;
  t.physical_recovery_path = good;
  t.previous_app = {good, b.previous};
  t.previous_fs = {good, b.previous};
  t.wifi = t.api = t.validated_spi = good;
  t.authorization = {good, b.current, b.previous};
  return t;
}

template <typename Modify>
void reject(ReviewResult expected, Modify modify) {
  auto t = complete_trial();
  modify(t);
  assert(expected != ReviewResult::EligibleForReview);
  assert(evaluate(t) == expected);
}

int main() {
  assert(evaluate(complete_trial(0)) == ReviewResult::EligibleForReview);
  assert(evaluate(complete_trial(1)) == ReviewResult::EligibleForReview);
  auto updated_size = complete_trial();
  updated_size.boot.app0_size = 571408;
  assert(evaluate(updated_size) == ReviewResult::EligibleForReview);

  reject(ReviewResult::NoSession, [](auto &t) { t.session = 0; });
  reject(ReviewResult::BootEvidenceUnavailable, [](auto &t) { t.boot.normal_config_read = {}; });
  reject(ReviewResult::BootEvidenceUnavailable, [](auto &t) { t.boot.exact_bootloader_verified = {}; });
  reject(ReviewResult::BootEvidenceUnavailable, [](auto &t) { t.boot.executing_slot.evidence = {}; });
  reject(ReviewResult::UnexpectedFlashSize, [](auto &t) { t.boot.real_flash_size = 0x400000; });
  reject(ReviewResult::UnexpectedFlashSize, [](auto &t) { t.boot.configured_flash_size = 0; });
  reject(ReviewResult::UnexpectedLayout, [](auto &t) { t.boot.magic = 0; });
  reject(ReviewResult::UnexpectedLayout, [](auto &t) { t.boot.version = 2; });
  reject(ReviewResult::UnexpectedLayout, [](auto &t) { t.boot.mode = 1; });
  reject(ReviewResult::UnexpectedLayout, [](auto &t) { t.boot.mode = 2; });
  reject(ReviewResult::UnexpectedLayout, [](auto &t) { t.boot.slot_count = 3; });
  reject(ReviewResult::UnexpectedLayout, [](auto &t) { t.boot.app0 = 0; });
  reject(ReviewResult::UnexpectedLayout, [](auto &t) { t.boot.app1 = 0; });
  reject(ReviewResult::UnexpectedLayout, [](auto &t) { t.boot.app0_size = 0xb3000; });
  reject(ReviewResult::UnexpectedLayout, [](auto &t) { t.boot.app1_size = 0; });
  reject(ReviewResult::UnexpectedLayout, [](auto &t) { t.boot.fs0 = 0; });
  reject(ReviewResult::UnexpectedLayout, [](auto &t) { t.boot.fs1 = 0; });
  reject(ReviewResult::UnexpectedLayout, [](auto &t) { t.boot.fs0_size = 0; });
  reject(ReviewResult::UnexpectedLayout, [](auto &t) { t.boot.fs1_size = 0; });

  reject(ReviewResult::SlotMismatch, [](auto &t) { t.boot.current = kUnknownSlot; });
  reject(ReviewResult::SlotMismatch, [](auto &t) { t.boot.previous = 2; });
  reject(ReviewResult::SlotMismatch, [](auto &t) { t.boot.executing_slot.slot = 0; });
  reject(ReviewResult::SlotMismatch, [](auto &t) { t.intended_candidate = kUnknownSlot; });
  reject(ReviewResult::SlotMismatch, [](auto &t) { t.intended_previous = 1; });
  // rBoot fallback leaves unconfirmed set but selects previous and clears attempts.
  reject(ReviewResult::SlotMismatch, [](auto &t) {
    t.boot.current = t.boot.previous;
    t.boot.executing_slot.slot = t.boot.previous;
    t.boot.attempts = 0;
  });
  reject(ReviewResult::NotFirstUnconfirmedTrial, [](auto &t) { t.boot.attempts = 0; });
  reject(ReviewResult::NotFirstUnconfirmedTrial, [](auto &t) { t.boot.attempts = 2; });
  reject(ReviewResult::NotFirstUnconfirmedTrial, [](auto &t) { t.boot.unconfirmed = 0; });
  reject(ReviewResult::NotFirstUnconfirmedTrial, [](auto &t) { t.boot.unconfirmed = 2; });
  reject(ReviewResult::StockUpdateNotClear, [](auto &t) { t.boot.stock_update = 1; });
  reject(ReviewResult::StockUpdateNotClear, [](auto &t) { t.boot.stock_update = 0xff; });
  reject(ReviewResult::StockUserFlagsNotClear, [](auto &t) { t.boot.user_flags = 1; });
  reject(ReviewResult::StockUserFlagsNotClear, [](auto &t) { t.boot.user_flags = 2; });
  reject(ReviewResult::StockUserFlagsNotClear, [](auto &t) { t.boot.user_flags = 0xffffffffu; });

  reject(ReviewResult::PhysicalRecoveryNotVerified, [](auto &t) { t.physical_recovery_path = {}; });
  reject(ReviewResult::PreviousAppNotVerified, [](auto &t) { t.previous_app.evidence = {}; });
  reject(ReviewResult::PreviousAppNotVerified, [](auto &t) { t.previous_app.slot = 1; });
  reject(ReviewResult::PreviousFsNotVerified, [](auto &t) { t.previous_fs.evidence = {}; });
  reject(ReviewResult::PreviousFsNotVerified, [](auto &t) { t.previous_fs.slot = 1; });

  reject(ReviewResult::WifiNotVerified, [](auto &t) { t.wifi = {}; });
  reject(ReviewResult::ApiNotVerified, [](auto &t) { t.api = {}; });
  // The passive candidate and SPI-disabled reference cannot pass this gate.
  reject(ReviewResult::SpiNotVerified, [](auto &t) { t.validated_spi = {}; });
  reject(ReviewResult::AuthorizationNotVerified, [](auto &t) { t.authorization = {}; });
  reject(ReviewResult::AuthorizationSlotMismatch, [](auto &t) { t.authorization.candidate = 0; });
  reject(ReviewResult::AuthorizationSlotMismatch, [](auto &t) { t.authorization.previous = 1; });

  reject(ReviewResult::BootEvidenceUnavailable, [](auto &t) { t.boot.normal_config_read.session = 41; });
  reject(ReviewResult::WifiNotVerified, [](auto &t) { t.wifi.session = 41; });
  reject(ReviewResult::ApiNotVerified, [](auto &t) { t.api.observed_ms = t.now_ms + 1; });
  reject(ReviewResult::SpiNotVerified, [](auto &t) { t.validated_spi.observed_ms = t.now_ms - kMaxEvidenceAgeMs - 1; });
  reject(ReviewResult::AuthorizationNotVerified, [](auto &t) { t.authorization.evidence.session = 41; });
  reject(ReviewResult::AuthorizationNotVerified, [](auto &t) { t.authorization.evidence.observed_ms = t.now_ms - kMaxEvidenceAgeMs - 1; });
  reject(ReviewResult::PreviousFsNotVerified, [](auto &t) { t.previous_fs.evidence.observed_ms = t.now_ms - kMaxEvidenceAgeMs - 1; });
  reject(ReviewResult::PhysicalRecoveryNotVerified, [](auto &t) { t.physical_recovery_path.session = 0; });

  auto t = complete_trial();
  t.wifi.observed_ms = t.now_ms - kMaxEvidenceAgeMs;
  assert(evaluate(t) == ReviewResult::EligibleForReview);
  ++t.now_ms;
  assert(evaluate(t) == ReviewResult::WifiNotVerified);
  t = complete_trial();
  t.now_ms = std::numeric_limits<std::uint64_t>::max();
  assert(evaluate(t) == ReviewResult::BootEvidenceUnavailable);
}
