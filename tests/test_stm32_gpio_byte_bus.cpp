#include "shbtn2_stm32_gpio_byte_bus.h"
#include <cassert>
#include <initializer_list>
#include <vector>

using namespace shbtn2_stm32;

struct MockGpio final : GpioOps {
  bool outputs[17]{};
  bool levels[17]{};
  unsigned operations{0};
  unsigned pulses{0};
  unsigned bits{0};
  unsigned samples{0};
  uint8_t sent{0};
  std::vector<uint8_t> tx;
  std::vector<uint8_t> rx;
  size_t reply_index{0};
  std::vector<uint32_t> waits;

  void valid(uint8_t pin) { assert(pin >= 12 && pin <= 15); ++operations; }
  void input(uint8_t pin) override { valid(pin); outputs[pin] = false; }
  void output(uint8_t pin, bool level) override {
    valid(pin); assert(pin != 12);
    if (pin == 15 || pin == 14) assert(level);
    levels[pin] = level;
    outputs[pin] = true;
  }
  void write(uint8_t pin, bool level) override {
    valid(pin); assert(pin != 12 && outputs[pin]);
    if (pin == 15 && !level) {
      assert(levels[14] && levels[15]);
      ++pulses; bits = 0; sent = 0;
    }
    if (pin == 15 && level && !levels[15]) {
      assert(levels[14] && bits == 8);
      tx.push_back(sent);
    }
    if (pin == 13) assert(!levels[14] && !levels[15]);
    if (pin == 14 && level && !levels[14]) {
      assert(!levels[15]);
      sent = static_cast<uint8_t>((sent << 1) | levels[13]);
      ++bits;
    }
    levels[pin] = level;
  }
  bool read(uint8_t pin) override {
    valid(pin);
    assert(pin == 12 && !outputs[pin] && levels[14] && !levels[15]);
    assert(bits >= 1 && bits <= 8 && reply_index < rx.size());
    const bool value = (rx[reply_index] & (0x80u >> (bits - 1))) != 0;
    ++samples;
    if (bits == 8) ++reply_index;
    return value;
  }
  void delay_us(uint32_t us) override { waits.push_back(us); ++operations; }
  void replies(std::initializer_list<uint8_t> list) {
    rx.assign(list.begin(), list.end()); reply_index = 0;
  }
  void released() const {
    for (unsigned pin = 12; pin <= 15; ++pin) assert(!outputs[pin]);
    assert(levels[14] && levels[15]);
  }
};

int main() {
  MockGpio direct;
  {
    GpioByteBus bus(direct);
    uint8_t value = 0;
    assert(!bus.transfer_byte(0xAA, &value) && direct.operations == 0);
    {
      ScopedBusSession session(bus);
      assert(session.active());
      ScopedBusSession nested(bus);
      assert(!nested.active());
      direct.replies({0x3C, 0xA5});
      assert(!bus.transfer_byte(1, nullptr));
      assert(bus.transfer_byte(0x96, &value) && value == 0x3C);
      assert(bus.transfer_byte(0x21, &value) && value == 0xA5);
      assert(direct.pulses == 2 && direct.samples == 16);
      assert((direct.tx == std::vector<uint8_t>{0x96, 0x21}));
      assert(direct.waits.size() == 37);
      for (uint32_t wait : direct.waits) assert(wait == 5);
    }
    direct.released();
  }
}
