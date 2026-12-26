#include "shbtn2_button.h"

#include "esphome/components/api/api_server.h"
#include "esphome/components/wifi/wifi_component.h"
#include "esphome/core/log.h"

#include <Arduino.h>
#include <cstdio>
#include <string>

namespace esphome {
namespace shbtn2_button {

static const char *const TAG = "shbtn2_button";

void Shbtn2Button::setup() {
  proto::SessionConfig config(false);  // No periodic wake.
  config.poll_interval_ms = 100;
  config.keep_awake_value = proto::Stm32Session::kMinKeepAwakeValue;
  config.multipress_ms = static_cast<uint16_t>(multipress_ms_);
  config.longpress_ms = static_cast<uint16_t>(longpress_ms_);
  session_.reset(new proto::Stm32Session(reader_, writer_, config));
  proto::WriterPermissions permissions;
  permissions.event_ack = permissions.config = true;
  permissions.power = permissions.immediate_teardown = true;
  session_->set_permissions(permissions);
  session_->set_enabled(true);
  activity_ms_ = awake_since_ms_ = millis();
}

void Shbtn2Button::dump_config() {
  ESP_LOGCONFIG(TAG, "SHBTN-2 button: multipress %u ms, longpress %u ms, idle off %u ms, max awake %u ms",
                (unsigned) multipress_ms_, (unsigned) longpress_ms_, (unsigned) idle_off_ms_,
                (unsigned) max_awake_ms_);
}

void Shbtn2Button::loop() {
  const uint32_t now = millis();
  const proto::TickResult result = session_->tick(now);
  bus_.release();

  if (result.version_mismatch) ESP_LOGW(TAG, "Unexpected STM32 version");
  if (result.action == proto::SessionAction::kReadVersion && result.ok && !version_->has_state())
    version_->publish_state("8");
  if (result.rearm_unconfirmed) ESP_LOGW(TAG, "Input re-arm (CMD8) not acknowledged");
  if (result.action == proto::SessionAction::kShutdown)
    ESP_LOGI(TAG, "Power-off request (CMD4 0): %s", result.ok ? "acknowledged" : "failed");

  if (result.action == proto::SessionAction::kReadStatus && result.ok)
    publish_status(result.status);

  for (size_t i = 0; i < result.candidate_count; ++i) {
    const uint8_t flag = result.candidates[i].flag;
    wake_candidate_ = false;
    // After a cold start the thresholds may still have been zero, which makes
    // every press "long": do not claim a press type then.
    if (result.candidates[i].at_startup && flag == proto::kCandidateLong && (boot_reason_ & 0x20)) {
      queue_event("wake");
      continue;
    }
    queue_event(flag == proto::kCandidateLong     ? "long"
                : flag == proto::kCandidateDouble ? "double"
                : flag == proto::kCandidateMulti  ? "triple"
                                                  : "single");
  }
  // Second input (PB3): 0x80 is its release; 0x20/0x40 are its thresholds.
  if (result.new_unknown_bits & 0x80) {
    wake_candidate_ = false;
    queue_event("button2");
  }
  // A press is finalized only after the multi-press window, so wait for it.
  if (wake_candidate_ && uint32_t(now - wake_since_ms_) >= kWakeDelayMs) {
    wake_candidate_ = false;
    queue_event("wake");
  }

  publish_pending(now);
  manage_power(now);
}

void Shbtn2Button::publish_status(const proto::Status &status) {
  const bool external = (status.raw[0] & 0x01) != 0;
  if (!have_status_) {
    const uint8_t reason = status.raw[2];
    boot_reason_ = reason;
    std::string text;
    const auto add = [&text](const char *name) {
      if (!text.empty()) text += ",";
      text += name;
    };
    if (reason & 0x01) add("button");
    if (reason & 0x10) add("periodic");
    if (reason & 0x20) add("poweron");
    if (reason & 0x40) add("ext_power");
    if (reason & 0x80) add("button2");
    wake_reason_->publish_state(text.empty() ? "none" : text.c_str());
    // Woken on battery without any press flag: report that honestly.
    // Not after a software restart (OTA, Restart button).
    const uint32_t cause = ESP.getResetInfoPtr()->reason;
    if (!external && (status.raw[0] & 0xFE) == 0 &&
        (cause == REASON_DEFAULT_RST || cause == REASON_EXT_SYS_RST)) {
      wake_candidate_ = true;
      wake_since_ms_ = millis();
    }
  }
  if (!have_status_ || external != external_) {
    external_power_->publish_state(external);
    // Unplugging starts a fresh awake period.
    activity_ms_ = awake_since_ms_ = millis();
  }
  external_ = external;

  bool changed = !have_status_;
  for (size_t i = 0; i < 5; ++i) {
    // The measured value jitters; publish it only with another change.
    if (i < 3 && status.raw[i] != last_raw_[i]) changed = true;
    last_raw_[i] = status.raw[i];
  }
  if (changed) {
    char text[16];
    std::snprintf(text, sizeof(text), "%02X %02X %02X %02X %02X", status.raw[0], status.raw[1],
                  status.raw[2], status.raw[3], status.raw[4]);
    status_->publish_state(text);
    status_value_->publish_state(status.raw_u16_be);
  }
  have_status_ = true;
}

void Shbtn2Button::queue_event(const char *type) {
  ESP_LOGI(TAG, "Event: %s", type);
  if (queued_ < kQueue) queue_[queued_++] = type;
  activity_ms_ = millis();
}

// Events are held until Home Assistant listens.
void Shbtn2Button::publish_pending(uint32_t now) {
  const bool listening = api::global_api_server != nullptr &&
                         api::global_api_server->is_connected_with_state_subscription();
  if (!listening) {
    subscribed_ = false;
    return;
  }
  if (!subscribed_) {
    subscribed_ = true;
    subscribed_ms_ = now;
    activity_ms_ = now;
  }
  if (queued_ == 0 || uint32_t(now - subscribed_ms_) < 500) return;
  for (uint8_t i = 0; i < queued_; ++i) {
    event_->trigger(queue_[i]);
    last_event_->publish_state(queue_[i]);
  }
  queued_ = 0;
  activity_ms_ = now;
}

void Shbtn2Button::manage_power(uint32_t now) {
  // An aborted or stuck update must not keep the radio on forever.
  if (held_ && uint32_t(now - held_since_ms_) >= kMaxHoldMs) hold_awake(false);
  if (held_ || !have_status_ || external_ || wake_candidate_) {
    session_->cancel_shutdown();
    return;
  }
  const uint32_t awake = now - awake_since_ms_;
  // Without stored Wi-Fi the owner needs time to set the device up.
  const bool setup = wifi::global_wifi_component != nullptr && !wifi::global_wifi_component->has_sta();
  const bool delivered = subscribed_ && queued_ == 0 &&
                         uint32_t(now - activity_ms_) >= idle_off_ms_;
  // Queued events are already cleared in the STM32, so wait longer for them.
  const bool give_up = !subscribed_ && queued_ == 0 && awake >= max_awake_ms_;
  const uint32_t cap = setup ? kSetupCapMs : kHardCapMs;
  if (awake >= cap || (!setup && (delivered || give_up))) session_->request_shutdown();
}

// Sends CMD4 before returning: an OTA write blocks loop() for a long time.
void Shbtn2Button::send_keep_awake(uint16_t value) {
  session_->set_keep_awake(value);
  for (int i = 0; i < 100 && session_->keep_awake_pending(); ++i) {
    session_->tick(millis());
    bus_.release();
    delay(5);
  }
  if (session_->keep_awake_pending()) ESP_LOGW(TAG, "Keep-awake (CMD4) not acknowledged");
}

void Shbtn2Button::hold_awake(bool hold) {
  held_ = hold;
  activity_ms_ = awake_since_ms_ = held_since_ms_ = millis();
  if (session_) send_keep_awake(hold ? kHoldSeconds : proto::Stm32Session::kMinKeepAwakeValue);
}

void Shbtn2Button::set_led(uint8_t output, uint8_t mode) {
  if (output > 2 || mode > proto::kMaxPatternMode || !session_) return;
  uint8_t modes[3] = {0, 0, 0};
  modes[output] = mode;
  session_->request_patterns(modes[0], modes[1], modes[2]);
  activity_ms_ = millis();
}

}  // namespace shbtn2_button
}  // namespace esphome
