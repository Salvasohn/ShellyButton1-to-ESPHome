#pragma once

// Connects the host-tested STM32 session to Home Assistant entities and decides
// when to power off. Status bit meanings come from static analysis; see
// original/reverse-engineering/stm32-application-semantics.md.
#include "esphome/components/binary_sensor/binary_sensor.h"
#include "esphome/components/event/event.h"
#include "esphome/components/sensor/sensor.h"
#include "esphome/components/shbtn2_stm32/shbtn2_stm32.h"
#include "esphome/components/shbtn2_stm32/shbtn2_stm32_session.h"
#include "esphome/components/text_sensor/text_sensor.h"
#include "esphome/components/ota/ota_backend.h"
#include "esphome/core/component.h"
#include "shbtn2_power.h"

#include <memory>

namespace esphome {
namespace shbtn2_button {

namespace proto = ::shbtn2_stm32;

// Takes the GPIOs only for loop passes that actually transfer bytes.
class LazyBus final : public proto::ByteBus {
 public:
  explicit LazyBus(proto::GpioByteBus &bus) : bus_(bus) {}
  bool transfer_byte(uint8_t tx, uint8_t *rx) override {
    if (!open_) open_ = bus_.begin();
    return open_ && bus_.transfer_byte(tx, rx);
  }
  void delay_us(uint32_t us) override { bus_.delay_us(us); }
  void release() {
    if (open_) bus_.end();
    open_ = false;
  }

 private:
  proto::GpioByteBus &bus_;
  bool open_{false};
};

class Shbtn2Button : public Component, public ota::OTAGlobalStateListener {
 public:
  void set_event(event::Event *v) { event_ = v; }
  void set_external_power(binary_sensor::BinarySensor *v) { external_power_ = v; }
  void set_status_value(sensor::Sensor *v) { status_value_ = v; }
  void set_version(text_sensor::TextSensor *v) { version_ = v; }
  void set_status(text_sensor::TextSensor *v) { status_ = v; }
  void set_wake_reason(text_sensor::TextSensor *v) { wake_reason_ = v; }
  void set_timings(uint32_t multipress, uint32_t longpress, uint32_t idle_off,
                   uint32_t max_awake) {
    multipress_ms_ = multipress;
    longpress_ms_ = longpress;
    idle_off_ms_ = idle_off;
    max_awake_ms_ = max_awake;
  }

  // Never power off and report the measurement every minute (battery tracing).
  void set_stay_awake(bool v) { stay_awake_ = v; }

  void setup() override;
  void loop() override;
  void dump_config() override;

  // An update takes longer than the battery awake time.
  void on_ota_global_state(ota::OTAState state, float progress, uint8_t error, ota::OTAComponent *component) override;

 private:
  void queue_event(const char *type);
  void hold_awake(bool hold);
  void publish_status(const proto::Status &status);
  void publish_pending(uint32_t now);
  void manage_power(uint32_t now);
  void send_keep_awake(uint16_t value);

  shbtn2_spi_diag::ArduinoGpioOps io_;
  proto::GpioByteBus gpio_bus_{io_};
  LazyBus bus_{gpio_bus_};
  proto::StockReadOnlyByteTransport reader_{bus_};
  proto::StockWriterByteTransport writer_{bus_};
  std::unique_ptr<proto::Stm32Session> session_;

  event::Event *event_{nullptr};
  binary_sensor::BinarySensor *external_power_{nullptr};
  sensor::Sensor *status_value_{nullptr};
  text_sensor::TextSensor *version_{nullptr};
  text_sensor::TextSensor *status_{nullptr};
  text_sensor::TextSensor *wake_reason_{nullptr};

  uint32_t multipress_ms_{600}, longpress_ms_{800};
  uint32_t idle_off_ms_{10000}, max_awake_ms_{60000};

  static constexpr uint8_t kQueue = 8;
  const char *queue_[kQueue]{};
  uint8_t queued_{0};

  bool have_status_{false};
  bool stay_awake_{false};
  uint32_t value_ms_{0};
  bool external_{false};
  bool held_{false};
  uint32_t held_since_ms_{0};
  static constexpr uint32_t kMaxHoldMs = 600000;
  // Radio off before CMD4(0); back on if the supply was not removed.
  static constexpr uint32_t kRadioOffMs = 100, kPowerOffTimeoutMs = 5000;
  bool powering_off_{false};
  uint32_t powering_off_ms_{0};
  static constexpr uint16_t kHoldSeconds = 600;
  uint8_t last_raw_[5]{};
  uint32_t activity_ms_{0};
  uint32_t awake_since_ms_{0};
  uint32_t subscribed_ms_{0};
  bool subscribed_{false};
};

}  // namespace shbtn2_button
}  // namespace esphome
