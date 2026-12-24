#pragma once

#include "esphome/core/component.h"
#include "shbtn2_stm32_probe.h"
#include <string>

namespace esphome {
namespace shbtn2_spi_diag {

class ArduinoGpioOps final : public ::shbtn2_stm32::GpioOps {
 public:
  void input(uint8_t pin) override;
  void output(uint8_t pin, bool level) override;
  void write(uint8_t pin, bool level) override;
  bool read(uint8_t pin) override;
  void delay_us(uint32_t us) override;
};

class Shbtn2Stm32 : public Component {
 public:
  void set_allow_hardware_probe(bool enabled) {
    enabled_ = enabled;
    probe_.set_enabled(enabled);
  }
  void dump_config() override;
  std::string read_version();
  std::string read_status();
 private:
  ArduinoGpioOps io_;
  ::shbtn2_stm32::ManualProbe probe_{io_};
  bool enabled_{false};
};

} // namespace shbtn2_spi_diag
} // namespace esphome
