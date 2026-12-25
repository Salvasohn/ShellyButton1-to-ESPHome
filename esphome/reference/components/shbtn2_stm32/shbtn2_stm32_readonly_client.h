#pragma once

// SHBTN-2 STM32 read-only client with an abstract transport.
// NO pins, GPIO, SPI, LED, sleep, firmware flashing, or network code.
// A real transport must validate the STM's ACK/NACK separately and deliver
// only payload+XOR-checksum to exchange()'s response buffer.
// CMD1 and CMD5 semantics are taken from the *stock ROM image* and still
// lack verification on the physical user's SHBTN-2 board.

#include "shbtn2_stm32_protocol_core.h"

#include <stddef.h>
#include <stdint.h>

namespace shbtn2_stm32 {

enum class ReadError : uint8_t {
  kNone,
  kTransport,
  kUnexpectedLength,
  kChecksum,
};

// Transport adapters are provided later *only after* hardware SPI mapping.
// This interface deliberately cannot address arbitrary STM commands.
// The transport owns its own ACK/NACK framing and returns the payload only.
class ReadOnlyTransport {
 public:
  virtual ~ReadOnlyTransport() = default;
  virtual bool exchange(const uint8_t *request, size_t request_size,
                        uint8_t *reply, size_t reply_capacity,
                        size_t *reply_size) = 0;
};

struct StatusResult {
  ReadError error{ReadError::kNone};
  Status raw{};
};

struct VersionResult {
  ReadError error{ReadError::kNone};
  uint32_t version{0};
};

class ReadOnlyClient {
 public:
  explicit ReadOnlyClient(ReadOnlyTransport &transport) : transport_(transport) {}

  // Returns an unmodified raw status snapshot. Candidate bits MUST NOT
  // be emitted as HA events before checking live STM acknowledgement rules.
  StatusResult read_status() {
    StatusResult result{};
    uint8_t reply[6]{};
    const ReadError error = read_only_command(1, reply, sizeof(reply));
    if (error != ReadError::kNone) {
      result.error = error;
    } else if (!decode_status(reply, sizeof(reply), &result.raw)) {
      result.error = ReadError::kChecksum;
    }
    return result;
  }

  VersionResult read_version() {
    VersionResult result{};
    uint8_t reply[5]{};
    const ReadError error = read_only_command(5, reply, sizeof(reply));
    if (error != ReadError::kNone) {
      result.error = error;
    } else if (!decode_version(reply, sizeof(reply), &result.version)) {
      result.error = ReadError::kChecksum;
    }
    return result;
  }

 private:
  ReadError read_only_command(uint8_t command, uint8_t *reply,
                              size_t expected_reply_size) {
    uint8_t request[5]{};
    size_t request_size = 0;
    if (!encode_request(command, nullptr, 0, request, sizeof(request),
                        &request_size))
      return ReadError::kTransport;
    size_t received = 0;
    if (!transport_.exchange(request, request_size, reply,
                             expected_reply_size, &received))
      return ReadError::kTransport;
    if (received != expected_reply_size)
      return ReadError::kUnexpectedLength;
    return ReadError::kNone;
  }

  ReadOnlyTransport &transport_;
};

} // namespace shbtn2_stm32
