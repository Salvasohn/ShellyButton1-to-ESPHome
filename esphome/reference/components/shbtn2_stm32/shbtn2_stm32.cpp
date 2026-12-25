#include "shbtn2_stm32.h"
#include "esphome/core/log.h"
#include <Arduino.h>
#include <cstdio>

namespace esphome {
namespace shbtn2_spi_diag {
namespace proto = ::shbtn2_stm32;
static const char *const TAG = "shbtn2_stm32";

void ArduinoGpioOps::input(uint8_t pin) { ::pinMode(pin, INPUT); }
void ArduinoGpioOps::output(uint8_t pin, bool level) {
  ::digitalWrite(pin, level ? HIGH : LOW);
  ::pinMode(pin, OUTPUT);
}
void ArduinoGpioOps::write(uint8_t pin, bool level) { ::digitalWrite(pin, level ? HIGH : LOW); }
bool ArduinoGpioOps::read(uint8_t pin) { return ::digitalRead(pin) == HIGH; }
void ArduinoGpioOps::delay_us(uint32_t us) { ::delayMicroseconds(us); }

static const char *gate_text(proto::ProbeGate gate) {
  switch (gate) {
    case proto::ProbeGate::kAllowed: return "OK";
    case proto::ProbeGate::kDisabled: return "BLOCKED: hardware probe disabled";
    case proto::ProbeGate::kNeedVersion: return "BLOCKED: read valid STM version 8 first";
    case proto::ProbeGate::kBusy: return "BLOCKED: SPI bus busy";
    case proto::ProbeGate::kCooldown: return "BLOCKED: wait 500 ms";
  }
  return "BLOCKED: unknown";
}

static const char *error_text(proto::ReadError error) {
  switch (error) {
    case proto::ReadError::kNone: return "OK";
    case proto::ReadError::kTransport: return "ERROR: transport / ACK";
    case proto::ReadError::kUnexpectedLength: return "ERROR: response length";
    case proto::ReadError::kChecksum: return "ERROR: XOR checksum";
  }
  return "ERROR: unknown";
}

static std::string report(const std::string &message) {
  ESP_LOGI(TAG, "%s", message.c_str());
  return message;
}

void Shbtn2Stm32::dump_config() {
  ESP_LOGCONFIG(TAG, "Experimental manual SHBTN-2 SPI diagnostic (no startup IO)");
  ESP_LOGCONFIG(TAG, "  Hardware probe: %s", enabled_ ? "enabled, MANUAL ONLY" : "disabled");
  ESP_LOGCONFIG(TAG, "  MISO 12, MOSI 13, SCLK 14, CS 15");
}

std::string Shbtn2Stm32::read_version() {
  const auto result = probe_.read_version(::millis());
  if (result.gate != proto::ProbeGate::kAllowed) return report(gate_text(result.gate));
  if (result.data.error != proto::ReadError::kNone) return report(error_text(result.data.error));
  char message[100];
  std::snprintf(message, sizeof(message), "STM version=%lu; %s",
                static_cast<unsigned long>(result.data.version),
                result.data.version == proto::ManualProbe::kExpectedVersion
                    ? "XOR OK; status enabled" : "XOR OK; status BLOCKED");
  return report(message);
}

std::string Shbtn2Stm32::read_status() {
  const auto result = probe_.read_status(::millis());
  if (result.gate != proto::ProbeGate::kAllowed) return report(gate_text(result.gate));
  if (result.data.error != proto::ReadError::kNone) return report(error_text(result.data.error));
  const auto &raw = result.data.raw.raw;
  char message[80];
  std::snprintf(message, sizeof(message), "CMD1 raw=%02X %02X %02X %02X %02X; XOR OK",
                unsigned(raw[0]), unsigned(raw[1]), unsigned(raw[2]),
                unsigned(raw[3]), unsigned(raw[4]));
  return report(message);
}

} // namespace shbtn2_spi_diag
} // namespace esphome
