#include "shbtn2_stm32_readonly_client.h"
#include <assert.h>
#include <stdint.h>
#include <string.h>

using namespace shbtn2_stm32;

// NO GPIO implementation. A deterministic mock is the only implementor.
class MockTransport : public ReadOnlyTransport {
 public:
  uint8_t reply[6]{};
  size_t reply_length{0};
  bool success{true};
  unsigned calls{0};
  uint8_t last_request[8]{};
  size_t last_request_length{0};

  bool exchange(const uint8_t *request, size_t request_size,
                uint8_t *output, size_t capacity,
                size_t *received) override {
    ++calls;
    last_request_length = request_size;
    memcpy(last_request, request, request_size);
    if (!success) return false;
    if (reply_length <= capacity) memcpy(output, reply, reply_length);
    *received = reply_length;
    return true;
  }
  void response(const uint8_t *payload, size_t payload_size) {
    assert(payload_size < sizeof(reply));
    memcpy(reply, payload, payload_size);
    reply[payload_size] = xor_checksum(payload, payload_size);
    reply_length = payload_size + 1;
  }
};

static void test_status() {
  MockTransport mock;
  ReadOnlyClient client(mock);
  const uint8_t payload[] = {0x8E, 0x55, 0xAA, 0x12, 0x34};
  mock.response(payload, sizeof(payload));
  const auto status = client.read_status();
  assert(status.error == ReadError::kNone);
  assert(status.raw.candidate_bits == 0x0E); // candidates; NOT HA events
  assert(status.raw.undecoded_bits == 0x80);
  assert(status.raw.raw_u16_be == 0x1234);
  const uint8_t request[] = {0xAA, 0x99, 0x01, 0x00, 0xFE};
  assert(mock.calls == 1 && mock.last_request_length == sizeof(request));
  assert(!memcmp(mock.last_request, request, sizeof(request)));
  // Repeated snapshots do NOT create automatic events or additional traffic.
  const auto again = client.read_status();
  assert(again.error == ReadError::kNone && again.raw.candidate_bits == 0x0E);
  assert(mock.calls == 2);
}

static void test_version() {
  MockTransport mock;
  ReadOnlyClient client(mock);
  const uint8_t payload[] = {0, 0, 0, 8};
  mock.response(payload, sizeof(payload));
  auto version = client.read_version();
  assert(version.error == ReadError::kNone && version.version == 8);
  const uint8_t req[] = {0xAA, 0x99, 0x05, 0x00, 0xFA};
  assert(!memcmp(mock.last_request, req, sizeof(req)));
}

static void test_error_paths() {
  MockTransport mock;
  ReadOnlyClient client(mock);
  mock.success = false;
  assert(client.read_status().error == ReadError::kTransport);
  assert(mock.calls == 1); // no automatic retries
  mock.success = true;
  const uint8_t payload[] = {0, 0, 0, 0, 0};
  mock.response(payload, sizeof(payload));
  mock.reply[5] ^= 0x40;
  assert(client.read_status().error == ReadError::kChecksum);
  mock.reply_length = 5;
  assert(client.read_status().error == ReadError::kUnexpectedLength);
  // A reply bigger than the caller's buffer returns a size error,
  // never an out-of-bounds write in the mock.
  mock.reply_length = 6;
  assert(client.read_version().error == ReadError::kUnexpectedLength);
}

int main() {
  test_status();
  test_version();
  test_error_paths();
  return 0;
}
