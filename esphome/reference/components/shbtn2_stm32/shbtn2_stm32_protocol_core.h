#pragma once

// Safe, transport-agnostic SHBTN-2 STM32 protocol core.
// Evidence: sha256-verified sensor-btn.bin from SHBTN-2 1.14.1-rc1.
// No GPIO, SPI, radio, sleep, LED or flash operations in this header.
// STM32 pinout and event timing are NOT tested on real SHBTN-2 hardware.

#include <stddef.h>
#include <stdint.h>

namespace shbtn2_stm32 {

constexpr uint8_t kSyncFirst = 0xAA;
constexpr uint8_t kSyncSecond = 0x99;
constexpr uint8_t kAck = 0x79;
constexpr uint8_t kNack = 0x1F;
constexpr uint8_t kCandidateLong = 0x02;
constexpr uint8_t kCandidateSingle = 0x04;
constexpr uint8_t kCandidateDouble = 0x08;
constexpr uint8_t kCandidateMulti = 0x10;
constexpr uint8_t kCandidateMask =
    kCandidateLong | kCandidateSingle | kCandidateDouble | kCandidateMulti;

// Status bytes come from STM RAM offsets +0x29, +0x2A, +0x42, +0x2C.
// Unknown flags and fields must be retained for later hardware correlation.
struct Status {
  uint8_t raw[5]{};
  uint8_t candidate_bits{0};
  uint8_t undecoded_bits{0};
  uint16_t raw_u16_be{0};
};

inline uint8_t xor_checksum(const uint8_t *payload, size_t count) {
  uint8_t checksum = 0xFF;
  for (size_t i = 0; i < count; ++i) checksum ^= payload[i];
  return checksum;
}

// Only the command data sizes from the SHBTN-2 stock STM32 image.
// Replies include their final XOR byte. 0 indicates no reply payload.
inline bool command_lengths(uint8_t command, uint8_t *tx, uint8_t *rx) {
  if (tx == nullptr || rx == nullptr) return false;
  switch (command) {
    case 1: *tx = 0; *rx = 6; return true;
    case 2: *tx = 4; *rx = 0; return true;
    case 3: *tx = 6; *rx = 0; return true;
    case 4: *tx = 2; *rx = 3; return true;
    case 5: *tx = 0; *rx = 5; return true;
    case 6: *tx = 0; *rx = 0; return true;
    case 7: *tx = 5; *rx = 5; return true;
    case 8: *tx = 0; *rx = 0; return true;
    case 9: *tx = 0; *rx = 0; return true;
    default: return false;
  }
}

// Builds a frame only in RAM. Does NOT send it. Rejects unknown command,
// wrong lengths, nullptr, insufficient buffer and invalid CMD2 values.
// Writes to output only after every validation succeeds.
inline bool encode_request(uint8_t cmd, const uint8_t *payload,
                           size_t payload_size, uint8_t *output,
                           size_t output_capacity, size_t *written) {
  uint8_t tx = 0, rx = 0;
  if (!command_lengths(cmd, &tx, &rx) || payload_size != tx ||
      (payload_size && payload == nullptr) || output == nullptr ||
      written == nullptr || output_capacity < payload_size + 5)
    return false;
  if (cmd == 2 && (payload[0] > 6 || payload[1] > 6 || payload[2] > 6))
    return false;
  output[0] = kSyncFirst;
  output[1] = kSyncSecond;
  output[2] = cmd;
  output[3] = tx;
  uint8_t cs = 0xFF ^ cmd ^ tx;
  for (size_t i = 0; i < payload_size; ++i) {
    output[4 + i] = payload[i];
    cs ^= payload[i];
  }
  output[4 + payload_size] = cs;
  *written = payload_size + 5;
  return true;
}

// The 0x79 ACK (if present) belongs to the transport layer and must be
// stripped BEFORE passing the five CMD1 bytes + trailing checksum.
// A successful decode NEVER asserts that a real button event occurred.
inline bool decode_status(const uint8_t *response, size_t length,
                          Status *status) {
  if (response == nullptr || status == nullptr || length != 6 ||
      xor_checksum(response, 5) != response[5])
    return false;
  Status tmp{};
  for (size_t i = 0; i < 5; ++i) tmp.raw[i] = response[i];
  tmp.candidate_bits = tmp.raw[0] & kCandidateMask;
  tmp.undecoded_bits = tmp.raw[0] & static_cast<uint8_t>(~kCandidateMask);
  tmp.raw_u16_be =
      static_cast<uint16_t>((uint16_t(tmp.raw[3]) << 8) | tmp.raw[4]);
  *status = tmp;
  return true;
}

inline bool decode_version(const uint8_t *response, size_t length,
                           uint32_t *version) {
  if (response == nullptr || version == nullptr || length != 5 ||
      xor_checksum(response, 4) != response[4])
    return false;
  *version = (uint32_t(response[0]) << 24) | (uint32_t(response[1]) << 16) |
             (uint32_t(response[2]) << 8) | uint32_t(response[3]);
  return true;
}

}  // namespace shbtn2_stm32
