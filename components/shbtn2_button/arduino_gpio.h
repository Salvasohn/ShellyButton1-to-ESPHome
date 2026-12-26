#pragma once

#include "shbtn2_stm32_gpio_byte_bus.h"

#include <Arduino.h>

namespace esphome {
namespace shbtn2_button {

class ArduinoGpioOps final : public ::shbtn2_stm32::GpioOps {
 public:
  void input(uint8_t pin) override { ::pinMode(pin, INPUT); }
  void output(uint8_t pin, bool level) override {
    ::digitalWrite(pin, level ? HIGH : LOW);
    ::pinMode(pin, OUTPUT);
  }
  void write(uint8_t pin, bool level) override { ::digitalWrite(pin, level ? HIGH : LOW); }
  bool read(uint8_t pin) override { return ::digitalRead(pin) == HIGH; }
  void delay_us(uint32_t us) override { ::delayMicroseconds(us); }
};

}  // namespace shbtn2_button
}  // namespace esphome
