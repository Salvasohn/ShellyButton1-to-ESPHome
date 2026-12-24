#include "shbtn2_stm32_protocol_core.h"

#include <assert.h>
#include <stdint.h>
#include <string.h>

using namespace shbtn2_stm32;

static void test_commands() {
  uint8_t tx = 9, rx = 9;
  assert(command_lengths(1, &tx, &rx) && tx == 0 && rx == 6);
  assert(command_lengths(2, &tx, &rx) && tx == 4 && rx == 0);
  assert(command_lengths(3, &tx, &rx) && tx == 6 && rx == 0);
  assert(command_lengths(4, &tx, &rx) && tx == 2 && rx == 3);
  assert(command_lengths(5, &tx, &rx) && tx == 0 && rx == 5);
  assert(command_lengths(6, &tx, &rx) && tx == 0 && rx == 0);
  assert(command_lengths(7, &tx, &rx) && tx == 5 && rx == 5);
  assert(command_lengths(8, &tx, &rx) && tx == 0 && rx == 0);
  assert(command_lengths(9, &tx, &rx) && tx == 0 && rx == 0);
  assert(!command_lengths(0, &tx, &rx));
  assert(!command_lengths(10, &tx, &rx));
  assert(!command_lengths(1, nullptr, &rx));
}

static void test_encode_and_validation() {
  uint8_t out[16]{};
  size_t count = 0;
  assert(encode_request(1, nullptr, 0, out, sizeof(out), &count));
  const uint8_t expected[] = {0xAA, 0x99, 1, 0, 0xFE};
  assert(count == sizeof(expected) && !memcmp(out, expected, count));
  assert(encode_request(5, nullptr, 0, out, sizeof(out), &count));
  assert(out[4] == 0xFA && count == 5);
  const uint8_t setup[] = {1, 2, 6, 255};
  assert(encode_request(2, setup, sizeof(setup), out, sizeof(out), &count));
  assert(count == 9 && out[4] == 1 && out[7] == 255);
  const uint8_t invalid[] = {1, 2, 7, 0};
  const uint8_t sentinel = out[0];
  assert(!encode_request(2, invalid, 4, out, sizeof(out), &count));
  assert(out[0] == sentinel);  // no output write on failure
  assert(!encode_request(2, nullptr, 4, out, sizeof(out), &count));
  assert(!encode_request(1, nullptr, 0, out, 4, &count));
  assert(!encode_request(0, nullptr, 0, out, sizeof(out), &count));
  assert(!encode_request(1, nullptr, 0, out, sizeof(out), nullptr));
}

static void test_status_and_unknown_fields() {
  const uint8_t payload[] = {0x9E, 0xAA, 0x55, 0x12, 0x34};
  uint8_t response[6];
  memcpy(response, payload, 5);
  response[5] = xor_checksum(payload, 5);
  Status s{};
  assert(decode_status(response, sizeof(response), &s));
  assert(s.candidate_bits == kCandidateMask);
  assert(s.undecoded_bits == 0x80);
  assert(s.raw_u16_be == 0x1234);
  assert(s.raw[1] == 0xAA && s.raw[2] == 0x55);
  response[5] ^= 0x01;
  Status unchanged = s;
  assert(!decode_status(response, sizeof(response), &s));
  assert(!memcmp(&s, &unchanged, sizeof(Status)));  // no overwrite on invalid reply
  assert(!decode_status(response, 5, &s));
  assert(!decode_status(nullptr, 6, &s));
  assert(!decode_status(response, 6, nullptr));
}

static void test_version() {
  const uint8_t v[] = {0, 0, 0, 8, 0xF7};
  uint32_t version = 0;
  assert(decode_version(v, 5, &version) && version == 8);
  uint8_t invalid[] = {0, 0, 0, 8, 0};
  assert(!decode_version(invalid, 5, &version));
  assert(version == 8);
}

int main() {
  test_commands();
  test_encode_and_validation();
  test_status_and_unknown_fields();
  test_version();
  return 0;
}
