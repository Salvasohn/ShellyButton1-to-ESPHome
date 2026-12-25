#pragma once

// Gated SHBTN-2 STM32 writing command layer: CMD2, CMD3, CMD4 and CMD8 only.
// Pure and host-tested; NOT connected to the ESPHome component. No GPIO,
// scheduling or retries. Semantics come from static analysis of the stock
// images and are NOT verified on hardware.
// Design: esphome/software-architecture/command-writer.md

#include "shbtn2_stm32_byte_transport.h"

#include <stddef.h>
#include <stdint.h>

namespace shbtn2_stm32 {

constexpr uint8_t kControlClear = 0x02;
constexpr uint8_t kControlPeriodicWake = 0x04;
constexpr uint8_t kControlAllowedMask = kControlClear | kControlPeriodicWake;
constexpr uint8_t kMaxPatternMode = 6;
constexpr size_t kMaxWriteFrame = 11;  // CMD3: six payload bytes plus framing.
constexpr size_t kCmd4ReplySize = 3;

namespace writer_detail {
inline void put_be16(uint8_t *out, uint16_t value) {
  out[0] = static_cast<uint8_t>(value >> 8);
  out[1] = static_cast<uint8_t>(value & 0xFF);
}
}  // namespace writer_detail

// Encoders only build frames in RAM. They write nothing on failure.
inline bool encode_cmd2(uint8_t mode0, uint8_t mode1, uint8_t mode2,
                        uint8_t control, uint8_t *output, size_t capacity,
                        size_t *written) {
  if (mode0 > kMaxPatternMode || mode1 > kMaxPatternMode ||
      mode2 > kMaxPatternMode ||
      (control & static_cast<uint8_t>(~kControlAllowedMask)) != 0)
    return false;
  const uint8_t payload[4] = {mode0, mode1, mode2, control};
  return encode_request(2, payload, sizeof(payload), output, capacity, written);
}

// A zero period is valid (the STM32 skips the periodic comparison). Zero press
// durations are rejected: with them short presses are reported as long.
inline bool encode_cmd3(uint16_t period_min, uint16_t multipress_ms,
                        uint16_t longpress_ms, uint8_t *output,
                        size_t capacity, size_t *written) {
  if (multipress_ms == 0 || longpress_ms == 0) return false;
  uint8_t payload[6];
  writer_detail::put_be16(payload, period_min);
  writer_detail::put_be16(payload + 2, multipress_ms);
  writer_detail::put_be16(payload + 4, longpress_ms);
  return encode_request(3, payload, sizeof(payload), output, capacity, written);
}

// Value 0 requests immediate teardown. The permission for it is enforced by
// CommandWriter, not by this encoder.
inline bool encode_cmd4(uint16_t value, uint8_t *output, size_t capacity,
                        size_t *written) {
  uint8_t payload[2];
  writer_detail::put_be16(payload, value);
  return encode_request(4, payload, sizeof(payload), output, capacity, written);
}

inline bool encode_cmd8(uint8_t *output, size_t capacity, size_t *written) {
  return encode_request(8, nullptr, 0, output, capacity, written);
}

enum class WriteError : uint8_t {
  kNone,
  kRejected,          // Malformed or forbidden request; nothing was sent.
  kTransport,         // Byte bus failure; the request may have been queued.
  kNack,
  kAckTimeout,        // The request may have been queued.
  kUnexpectedLength,  // Transport returned a wrong reply size.
  kChecksum,          // CMD4 reply XOR mismatch.
  kBadEcho,           // CMD4 reply does not echo the request.
};

struct TransportResult {
  WriteError error{WriteError::kRejected};
  bool acked{false};  // True if 0x79 was seen, even if the reply then failed.
};

// Implementations must reject everything except well-formed CMD2/3/4/8.
class WriterTransport {
 public:
  virtual ~WriterTransport() = default;
  virtual TransportResult exchange(const uint8_t *request, size_t request_size,
                                   uint8_t *reply, size_t reply_capacity,
                                   size_t *reply_size) = 0;
};

// Rebuilds the frame through the restricted encoders and requires an exact
// match, so no other command id, length or value can pass.
inline bool is_allowed_write_frame(const uint8_t *request, size_t size) {
  if (request == nullptr || size < 5 || size > kMaxWriteFrame) return false;
  uint8_t expected[kMaxWriteFrame]{};
  size_t written = 0;
  bool ok = false;
  const uint8_t *p = request + 4;
  const auto be16 = [](const uint8_t *b) {
    return static_cast<uint16_t>((uint16_t(b[0]) << 8) | b[1]);
  };
  switch (request[2]) {
    case 2:
      ok = size == 9 && encode_cmd2(p[0], p[1], p[2], p[3], expected,
                                    sizeof(expected), &written);
      break;
    case 3:
      ok = size == 11 && encode_cmd3(be16(p), be16(p + 2), be16(p + 4),
                                     expected, sizeof(expected), &written);
      break;
    case 4:
      ok = size == 7 &&
           encode_cmd4(be16(p), expected, sizeof(expected), &written);
      break;
    case 8:
      ok = size == 5 && encode_cmd8(expected, sizeof(expected), &written);
      break;
    default:
      return false;
  }
  if (!ok || written != size) return false;
  for (size_t i = 0; i < size; ++i)
    if (request[i] != expected[i]) return false;
  return true;
}

// Separate from StockReadOnlyByteTransport, which stays CMD1/CMD5 only.
// Same stage waits and bounded ACK polling; never resends.
class StockWriterByteTransport final : public WriterTransport {
 public:
  explicit StockWriterByteTransport(ByteBus &bus) : bus_(bus) {}

  TransportResult exchange(const uint8_t *request, size_t request_size,
                           uint8_t *reply, size_t reply_capacity,
                           size_t *reply_size) override {
    TransportResult result{};
    if (reply_size == nullptr) return result;
    *reply_size = 0;
    if (!is_allowed_write_frame(request, request_size)) return result;
    const size_t expected = request[2] == 4 ? kCmd4ReplySize : 0;
    if (expected && (reply == nullptr || reply_capacity < expected))
      return result;

    result.error = WriteError::kTransport;
    if (!send(request, 2)) return result;
    bus_.delay_us(StockReadOnlyByteTransport::kStageDelayUs);
    if (!send(request + 2, 2)) return result;
    bus_.delay_us(StockReadOnlyByteTransport::kStageDelayUs);
    // Payload followed by XOR. No wait is assumed between the two.
    if (!send(request + 4, request_size - 4)) return result;
    bus_.delay_us(StockReadOnlyByteTransport::kStageDelayUs);

    for (size_t i = 0; i < StockReadOnlyByteTransport::kAckPollLimit; ++i) {
      uint8_t rx = 0;
      if (!bus_.transfer_byte(kSyncFirst, &rx)) return result;
      if (rx == kNack) {
        result.error = WriteError::kNack;
        return result;
      }
      if (rx == kAck) {
        result.acked = true;
        break;
      }
    }
    if (!result.acked) {
      result.error = WriteError::kAckTimeout;
      return result;
    }

    uint8_t pending[kCmd4ReplySize]{};
    for (size_t i = 0; i < expected; ++i)
      if (!bus_.transfer_byte(kSyncFirst, &pending[i])) return result;
    for (size_t i = 0; i < expected; ++i) reply[i] = pending[i];
    *reply_size = expected;
    result.error = WriteError::kNone;
    return result;
  }

 private:
  bool send(const uint8_t *data, size_t count) {
    uint8_t ignored = 0;
    for (size_t i = 0; i < count; ++i)
      if (!bus_.transfer_byte(data[i], &ignored)) return false;
    return true;
  }

  ByteBus &bus_;
};

// All false by default.
struct WriterPermissions {
  bool event_ack{false};           // CMD2 and CMD8.
  bool config{false};              // CMD3, and non-zero CMD2 pattern modes.
  bool power{false};               // CMD4, and CMD2 control bit 0x04.
  bool immediate_teardown{false};  // Additionally required for CMD4(0).
};

enum class WriterGate : uint8_t {
  kAllowed,
  kDisabled,
  kNotPermitted,
  kInvalidArgument,
  kNeedVersion,
  kCooldown,
};

struct WriteResult {
  WriterGate gate{WriterGate::kAllowed};
  WriteError error{WriteError::kNone};
  bool acked{false};
  // ACKed (and, for CMD4, correctly echoed). This means queued only, never
  // applied: there is no readback.
  bool queued() const {
    return gate == WriterGate::kAllowed && error == WriteError::kNone && acked;
  }
};

struct WriterVersionResult {
  WriterGate gate{WriterGate::kAllowed};
  VersionResult data{};
};

// Same gating model as ManualProbe: default disabled, a valid CMD5 version 8
// first, 500 ms between bus attempts (unless set_spacing_ms() changes it),
// relock on any failure. One call makes at most one attempt. The caller owns the bus session and any retry decision.
class CommandWriter {
 public:
  static constexpr uint32_t kExpectedVersion = 8;
  static constexpr uint32_t kCooldownMs = 500;

  CommandWriter(ReadOnlyTransport &reader, WriterTransport &writer)
      : client_(reader), writer_(writer) {}

  void set_enabled(bool enabled) {
    enabled_ = enabled;
    version_ok_ = false;
  }
  void set_permissions(const WriterPermissions &permissions) {
    permissions_ = permissions;
  }
  // Only for an owner that schedules all bus traffic itself (Stm32Session).
  void set_spacing_ms(uint32_t spacing_ms) { spacing_ms_ = spacing_ms; }
  bool version_ok() const { return version_ok_; }
  // Call after an STM32 reset or any bus failure seen by another user.
  void relock() { version_ok_ = false; }

  WriterVersionResult read_version(uint32_t now) {
    WriterVersionResult result{};
    if (!enabled_) {
      result.gate = WriterGate::kDisabled;
    } else if (cooling(now)) {
      result.gate = WriterGate::kCooldown;
    } else {
      mark_attempt(now);
      result.data = client_.read_version();
      version_ok_ = result.data.error == ReadError::kNone &&
                    result.data.version == kExpectedVersion;
    }
    return result;
  }

  // CMD2. It overwrites the whole control byte: omitting 0x04 drops the
  // periodic wake request.
  WriteResult set_patterns_and_control(uint8_t mode0, uint8_t mode1,
                                       uint8_t mode2, uint8_t control,
                                       uint32_t now) {
    uint8_t frame[kMaxWriteFrame]{};
    size_t size = 0;
    const bool permitted =
        permissions_.event_ack &&
        (permissions_.config || (mode0 == 0 && mode1 == 0 && mode2 == 0)) &&
        (permissions_.power || (control & kControlPeriodicWake) == 0);
    const bool valid = encode_cmd2(mode0, mode1, mode2, control, frame,
                                   sizeof(frame), &size);
    return send(permitted, valid, frame, size, now);
  }

  // CMD3.
  WriteResult configure_timing(uint16_t period_min, uint16_t multipress_ms,
                               uint16_t longpress_ms, uint32_t now) {
    uint8_t frame[kMaxWriteFrame]{};
    size_t size = 0;
    const bool valid = encode_cmd3(period_min, multipress_ms, longpress_ms,
                                   frame, sizeof(frame), &size);
    return send(permissions_.config, valid, frame, size, now);
  }

  // CMD4.
  WriteResult keep_awake(uint16_t value, uint32_t now) {
    uint8_t frame[kMaxWriteFrame]{};
    size_t size = 0;
    const bool permitted = permissions_.power &&
                           (value != 0 || permissions_.immediate_teardown);
    const bool valid = encode_cmd4(value, frame, sizeof(frame), &size);
    return send(permitted, valid, frame, size, now);
  }

  // CMD8.
  WriteResult rearm_input(uint32_t now) {
    uint8_t frame[kMaxWriteFrame]{};
    size_t size = 0;
    const bool valid = encode_cmd8(frame, sizeof(frame), &size);
    return send(permissions_.event_ack, valid, frame, size, now);
  }

 private:
  bool cooling(uint32_t now) const {
    return attempted_ && uint32_t(now - last_ms_) < spacing_ms_;
  }
  void mark_attempt(uint32_t now) {
    attempted_ = true;
    last_ms_ = now;
  }

  WriteResult send(bool permitted, bool valid, const uint8_t *frame,
                   size_t size, uint32_t now) {
    WriteResult result{};
    if (!enabled_) result.gate = WriterGate::kDisabled;
    else if (!permitted) result.gate = WriterGate::kNotPermitted;
    else if (!valid) result.gate = WriterGate::kInvalidArgument;
    else if (!version_ok_) result.gate = WriterGate::kNeedVersion;
    else if (cooling(now)) result.gate = WriterGate::kCooldown;
    if (result.gate != WriterGate::kAllowed) return result;

    mark_attempt(now);
    uint8_t reply[kCmd4ReplySize]{};
    const size_t expected = frame[2] == 4 ? kCmd4ReplySize : 0;
    size_t received = 0;
    const TransportResult sent =
        writer_.exchange(frame, size, reply, sizeof(reply), &received);
    result.error = sent.error;
    result.acked = sent.acked;
    if (result.error == WriteError::kNone) {
      // A transport claiming success without an ACK is not trusted.
      if (!sent.acked) result.error = WriteError::kTransport;
      else if (received != expected) result.error = WriteError::kUnexpectedLength;
      else if (expected) {
        if (xor_checksum(reply, 2) != reply[2])
          result.error = WriteError::kChecksum;
        else if (reply[0] != frame[4] || reply[1] != frame[5])
          result.error = WriteError::kBadEcho;
      }
    }
    if (result.error != WriteError::kNone) version_ok_ = false;
    return result;
  }

  ReadOnlyClient client_;
  WriterTransport &writer_;
  WriterPermissions permissions_{};
  bool enabled_{false};
  bool version_ok_{false};
  bool attempted_{false};
  uint32_t last_ms_{0};
  uint32_t spacing_ms_{kCooldownMs};
};

}  // namespace shbtn2_stm32
