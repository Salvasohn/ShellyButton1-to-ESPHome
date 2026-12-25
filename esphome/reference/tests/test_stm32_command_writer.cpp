#include "shbtn2_stm32_command_writer.h"
#include "shbtn2_stm32_probe.h"

#include <cassert>
#include <vector>

using namespace shbtn2_stm32;

static_assert(CommandWriter::kExpectedVersion == ManualProbe::kExpectedVersion,
              "version gate differs from ManualProbe");
static_assert(CommandWriter::kCooldownMs == ManualProbe::kCooldownMs,
              "spacing differs from ManualProbe");

using Bytes = std::vector<uint8_t>;

struct MockByteBus : ByteBus {
  Bytes incoming;
  std::vector<int> trace;  // 0..255 transfer bytes, 256+us delay markers
  size_t next{0};
  bool transfer_byte(uint8_t tx, uint8_t *rx) override {
    trace.push_back(tx);
    if (next >= incoming.size()) return false;
    *rx = incoming[next++];
    return true;
  }
  void delay_us(uint32_t us) override {
    trace.push_back(256 + static_cast<int>(us));
  }
  // Zeros while the request is clocked out, then the given tail.
  void script(size_t request_size, const Bytes &tail) {
    incoming.assign(request_size, 0);
    incoming.insert(incoming.end(), tail.begin(), tail.end());
    next = 0;
    trace.clear();
  }
  Bytes sent() const {
    Bytes out;
    for (int item : trace)
      if (item < 256) out.push_back(static_cast<uint8_t>(item));
    return out;
  }
};

struct MockReader : ReadOnlyTransport {
  uint8_t version{8};
  bool fail{false};
  bool bad_checksum{false};
  unsigned calls{0};
  bool exchange(const uint8_t *request, size_t size, uint8_t *reply,
                size_t capacity, size_t *reply_size) override {
    ++calls;
    assert(size == 5 && request[2] == 5 && capacity == 5);
    if (fail) return false;
    for (size_t i = 0; i < 4; ++i) reply[i] = 0;
    reply[3] = version;
    reply[4] = static_cast<uint8_t>(xor_checksum(reply, 4) ^ bad_checksum);
    *reply_size = 5;
    return true;
  }
};

// Transport that lies about its outcome.
struct MockWriter : WriterTransport {
  TransportResult outcome{};
  size_t size{0};
  unsigned calls{0};
  TransportResult exchange(const uint8_t *, size_t, uint8_t *, size_t,
                           size_t *reply_size) override {
    ++calls;
    *reply_size = size;
    return outcome;
  }
};

static WriterPermissions all_permissions() {
  WriterPermissions p;
  p.event_ack = p.config = p.power = p.immediate_teardown = true;
  return p;
}

static void expect_frame(const uint8_t *frame, size_t size, const Bytes &want) {
  assert(Bytes(frame, frame + size) == want);
}

static void test_encoders() {
  uint8_t f[kMaxWriteFrame];
  size_t n = 0;
  assert(encode_cmd2(0, 0, 0, kControlClear, f, sizeof(f), &n));
  expect_frame(f, n, {0xAA, 0x99, 2, 4, 0, 0, 0, 2, 0xFB});
  assert(encode_cmd2(6, 1, 3, 6, f, sizeof(f), &n));
  expect_frame(f, n, {0xAA, 0x99, 2, 4, 6, 1, 3, 6, 0xFB});
  assert(encode_cmd3(720, 600, 800, f, sizeof(f), &n));
  expect_frame(f, n, {0xAA, 0x99, 3, 6, 0x02, 0xD0, 0x02, 0x58, 0x03, 0x20,
                      static_cast<uint8_t>(0xFF ^ 3 ^ 6 ^ 0x02 ^ 0xD0 ^ 0x02 ^
                                           0x58 ^ 0x03 ^ 0x20)});
  assert(encode_cmd3(0, 1, 0xFFFF, f, sizeof(f), &n));
  assert(encode_cmd4(360, f, sizeof(f), &n));
  expect_frame(f, n, {0xAA, 0x99, 4, 2, 0x01, 0x68, 0x90});
  assert(encode_cmd8(f, sizeof(f), &n));
  expect_frame(f, n, {0xAA, 0x99, 8, 0, 0xF7});

  uint8_t untouched[kMaxWriteFrame] = {42};
  n = 99;
  assert(!encode_cmd2(7, 0, 0, 0, untouched, sizeof(untouched), &n));
  assert(!encode_cmd2(0, 7, 0, 0, untouched, sizeof(untouched), &n));
  assert(!encode_cmd2(0, 0, 7, 0, untouched, sizeof(untouched), &n));
  for (unsigned control = 0; control < 256; ++control) {
    const bool allowed = (control & ~unsigned(kControlAllowedMask)) == 0;
    assert(encode_cmd2(0, 0, 0, static_cast<uint8_t>(control), f, sizeof(f),
                       &n) == allowed);
  }
  n = 99;
  assert(!encode_cmd3(1, 0, 800, untouched, sizeof(untouched), &n));
  assert(!encode_cmd3(1, 600, 0, untouched, sizeof(untouched), &n));
  assert(!encode_cmd3(1, 600, 800, untouched, 10, &n));
  assert(!encode_cmd4(1, untouched, 6, &n));
  assert(!encode_cmd8(untouched, 4, &n));
  assert(n == 99 && untouched[0] == 42);
}

static void test_transport_restrictions() {
  MockByteBus bus;
  StockWriterByteTransport writer(bus);
  uint8_t reply[3]{};
  size_t count = 9;
  // Every command id with every core-valid zero payload: only 2, 4 and 8 pass
  // the filter (CMD3 needs non-zero durations).
  for (unsigned cmd = 0; cmd < 256; ++cmd) {
    uint8_t tx = 0, rx = 0;
    const bool known = command_lengths(static_cast<uint8_t>(cmd), &tx, &rx);
    uint8_t frame[kMaxWriteFrame] = {0xAA, 0x99, static_cast<uint8_t>(cmd), tx};
    frame[4 + tx] = static_cast<uint8_t>(0xFF ^ cmd ^ tx);
    const bool allowed = cmd == 2 || cmd == 4 || cmd == 8;
    assert(is_allowed_write_frame(frame, known ? tx + 5u : 5u) == allowed);
  }
  const Bytes forbidden[] = {
      {0xAA, 0x99, 1, 0, 0xFE},
      {0xAA, 0x99, 6, 0, 0xF9},
      {0xAA, 0x99, 9, 0, 0xF6},
      {0xAA, 0x99, 8, 0, 0},                       // bad XOR
      {0xAA, 0x98, 8, 0, 0xF7},                    // bad sync
      {0xAA, 0x99, 2, 4, 0, 0, 0, 1, 0xF8},        // control bit 0x01
      {0xAA, 0x99, 2, 4, 7, 0, 0, 0, 0xFE},        // mode 7
  };
  for (const Bytes &frame : forbidden) {
    const TransportResult r = writer.exchange(frame.data(), frame.size(), reply,
                                              sizeof(reply), &count);
    assert(r.error == WriteError::kRejected && !r.acked && count == 0);
  }
  const uint8_t cmd4[] = {0xAA, 0x99, 4, 2, 0x01, 0x68, 0x90};
  assert(writer.exchange(cmd4, sizeof(cmd4), reply, 2, &count).error ==
         WriteError::kRejected);
  assert(writer.exchange(nullptr, 5, reply, 3, &count).error ==
         WriteError::kRejected);
  assert(bus.trace.empty());

  // The read-only transport still refuses every writing command.
  StockReadOnlyByteTransport readonly(bus);
  uint8_t f[kMaxWriteFrame];
  size_t n = 0;
  uint8_t big[16]{};
  assert(encode_cmd2(0, 0, 0, 2, f, sizeof(f), &n));
  assert(!readonly.exchange(f, n, big, sizeof(big), &count));
  assert(encode_cmd3(1, 600, 800, f, sizeof(f), &n));
  assert(!readonly.exchange(f, n, big, sizeof(big), &count));
  assert(encode_cmd4(0, f, sizeof(f), &n));
  assert(!readonly.exchange(f, n, big, sizeof(big), &count));
  assert(encode_cmd8(f, sizeof(f), &n));
  assert(!readonly.exchange(f, n, big, sizeof(big), &count));
  assert(bus.trace.empty());
}

static void test_wire_bytes() {
  MockByteBus bus;
  MockReader reader;
  StockWriterByteTransport transport(bus);
  CommandWriter writer(reader, transport);
  writer.set_enabled(true);
  writer.set_permissions(all_permissions());
  assert(writer.read_version(0).data.version == 8);

  bus.script(11, {0, 0x79});
  WriteResult r = writer.configure_timing(1, 600, 800, 500);
  assert(r.queued() && r.acked);
  assert((bus.trace == std::vector<int>{0xAA, 0x99, 306, 3, 6, 306, 0, 1, 0x02,
                                        0x58, 0x03, 0x20, 0x82, 306, 0xAA,
                                        0xAA}));

  bus.script(9, {0x79});
  assert(writer.set_patterns_and_control(0, 0, 0, 2, 1000).queued());
  assert((bus.sent() == Bytes{0xAA, 0x99, 2, 4, 0, 0, 0, 2, 0xFB, 0xAA}));

  bus.script(5, {0x79});
  assert(writer.rearm_input(1500).queued());
  assert((bus.trace == std::vector<int>{0xAA, 0x99, 306, 8, 0, 306, 0xF7, 306,
                                        0xAA}));

  bus.script(7, {0x79, 0x01, 0x68, 0x96});
  assert(writer.keep_awake(360, 2000).queued());
  assert((bus.sent() == Bytes{0xAA, 0x99, 4, 2, 0x01, 0x68, 0x90, 0xAA, 0xAA,
                              0xAA, 0xAA}));

  bus.script(7, {0x79, 0, 0, 0xFF});
  assert(writer.keep_awake(0, 2500).queued());
  assert((bus.sent() == Bytes{0xAA, 0x99, 4, 2, 0, 0, 0xF9, 0xAA, 0xAA, 0xAA,
                              0xAA}));
  assert(reader.calls == 1);
}

static void test_gates() {
  MockByteBus bus;
  MockReader reader;
  StockWriterByteTransport transport(bus);
  CommandWriter writer(reader, transport);

  // Disabled by default: no output, even with every permission.
  writer.set_permissions(all_permissions());
  assert(writer.read_version(0).gate == WriterGate::kDisabled);
  assert(writer.set_patterns_and_control(0, 0, 0, 2, 0).gate ==
         WriterGate::kDisabled);
  assert(writer.configure_timing(1, 600, 800, 0).gate == WriterGate::kDisabled);
  assert(writer.keep_awake(360, 0).gate == WriterGate::kDisabled);
  assert(writer.rearm_input(0).gate == WriterGate::kDisabled);
  assert(!writer.rearm_input(0).queued());
  assert(bus.trace.empty() && reader.calls == 0);

  // Enabled without permissions.
  writer.set_enabled(true);
  writer.set_permissions(WriterPermissions{});
  assert(writer.read_version(0).data.version == 8);
  assert(writer.set_patterns_and_control(0, 0, 0, 2, 500).gate ==
         WriterGate::kNotPermitted);
  assert(writer.configure_timing(1, 600, 800, 500).gate ==
         WriterGate::kNotPermitted);
  assert(writer.keep_awake(360, 500).gate == WriterGate::kNotPermitted);
  assert(writer.rearm_input(500).gate == WriterGate::kNotPermitted);

  // Each family permission is independent.
  WriterPermissions p;
  p.config = p.power = p.immediate_teardown = true;
  writer.set_permissions(p);
  assert(writer.set_patterns_and_control(0, 0, 0, 2, 500).gate ==
         WriterGate::kNotPermitted);
  assert(writer.rearm_input(500).gate == WriterGate::kNotPermitted);
  p = WriterPermissions{};
  p.event_ack = true;
  writer.set_permissions(p);
  assert(writer.set_patterns_and_control(1, 0, 0, 2, 500).gate ==
         WriterGate::kNotPermitted);
  assert(writer.set_patterns_and_control(0, 1, 0, 2, 500).gate ==
         WriterGate::kNotPermitted);
  assert(writer.set_patterns_and_control(0, 0, 1, 2, 500).gate ==
         WriterGate::kNotPermitted);
  assert(writer.set_patterns_and_control(0, 0, 0, 6, 500).gate ==
         WriterGate::kNotPermitted);
  assert(writer.configure_timing(1, 600, 800, 500).gate ==
         WriterGate::kNotPermitted);
  assert(writer.keep_awake(360, 500).gate == WriterGate::kNotPermitted);
  p = WriterPermissions{};
  p.power = true;
  writer.set_permissions(p);
  assert(writer.keep_awake(0, 500).gate == WriterGate::kNotPermitted);
  p = WriterPermissions{};
  p.immediate_teardown = true;
  writer.set_permissions(p);
  assert(writer.keep_awake(0, 500).gate == WriterGate::kNotPermitted);

  // Bounds.
  writer.set_permissions(all_permissions());
  assert(writer.set_patterns_and_control(7, 0, 0, 0, 500).gate ==
         WriterGate::kInvalidArgument);
  assert(writer.set_patterns_and_control(0, 0, 0, 1, 500).gate ==
         WriterGate::kInvalidArgument);
  assert(writer.configure_timing(1, 0, 800, 500).gate ==
         WriterGate::kInvalidArgument);
  assert(writer.configure_timing(1, 600, 0, 500).gate ==
         WriterGate::kInvalidArgument);
  assert(bus.trace.empty());

  // Spacing covers version reads and writes, including across wraparound.
  assert(writer.rearm_input(499).gate == WriterGate::kCooldown);
  assert(writer.read_version(499).gate == WriterGate::kCooldown);
  assert(bus.trace.empty());
  bus.script(5, {0x79});
  assert(writer.rearm_input(0xFFFFFF00u).queued());
  bus.script(5, {0x79});
  assert(writer.rearm_input(0x000000F3u).gate == WriterGate::kCooldown);
  assert(bus.trace.empty());
  assert(writer.rearm_input(0x000000F4u).queued());

  // Disable or relock requires a new version read.
  writer.set_enabled(false);
  writer.set_enabled(true);
  assert(writer.rearm_input(5000).gate == WriterGate::kNeedVersion);
  assert(writer.read_version(5000).data.version == 8);
  writer.relock();
  assert(writer.rearm_input(5500).gate == WriterGate::kNeedVersion);

  // Wrong version, bad version checksum and reader failure stay locked.
  reader.version = 9;
  assert(writer.read_version(6000).data.version == 9);
  assert(writer.rearm_input(6500).gate == WriterGate::kNeedVersion);
  reader.version = 8;
  reader.bad_checksum = true;
  assert(writer.read_version(7000).data.error == ReadError::kChecksum);
  assert(writer.rearm_input(7500).gate == WriterGate::kNeedVersion);
  reader.bad_checksum = false;
  reader.fail = true;
  assert(writer.read_version(8000).data.error == ReadError::kTransport);
  assert(writer.rearm_input(8500).gate == WriterGate::kNeedVersion);
}

// One failing exchange: exact error, no resend, relock.
static void expect_failure(uint16_t value, const Bytes &tail, WriteError error,
                           bool acked, size_t clocked) {
  MockByteBus bus;
  MockReader reader;
  StockWriterByteTransport transport(bus);
  CommandWriter writer(reader, transport);
  writer.set_enabled(true);
  writer.set_permissions(all_permissions());
  assert(writer.read_version(0).data.version == 8);
  bus.script(7, tail);
  const WriteResult r = writer.keep_awake(value, 500);
  assert(r.gate == WriterGate::kAllowed && !r.queued());
  assert(r.error == error && r.acked == acked);
  assert(bus.sent().size() == clocked);
  bus.trace.clear();
  assert(writer.keep_awake(value, 1000).gate == WriterGate::kNeedVersion);
  assert(bus.trace.empty());
}

static void test_failures() {
  expect_failure(360, {0x1F}, WriteError::kNack, false, 8);
  expect_failure(360, {0, 0, 0, 0, 0, 0x79}, WriteError::kAckTimeout, false,
                 12);
  expect_failure(360, {}, WriteError::kTransport, false, 8);
  expect_failure(360, {0x79, 0x01}, WriteError::kTransport, true, 10);
  expect_failure(360, {0x79, 0x01, 0x68, 0}, WriteError::kChecksum, true, 11);
  // Valid XOR, wrong value in either byte.
  expect_failure(360, {0x79, 0x01, 0x69, 0x97}, WriteError::kBadEcho, true, 11);
  expect_failure(360, {0x79, 0x02, 0x68, 0x95}, WriteError::kBadEcho, true, 11);

  // Bus failure while the request is being clocked out.
  MockByteBus bus;
  MockReader reader;
  StockWriterByteTransport transport(bus);
  CommandWriter writer(reader, transport);
  writer.set_enabled(true);
  writer.set_permissions(all_permissions());
  for (size_t available = 0; available < 11; ++available) {
    const uint32_t now = static_cast<uint32_t>(available) * 1000;
    assert(writer.read_version(now).data.version == 8);
    bus.script(available, {});
    const WriteResult r = writer.configure_timing(1, 600, 800, now + 500);
    assert(r.error == WriteError::kTransport && !r.acked);
    assert(bus.sent().size() == available + 1);
  }

  // A transport that claims success without ACK or with a wrong size.
  MockWriter fake;
  CommandWriter strict(reader, fake);
  strict.set_enabled(true);
  strict.set_permissions(all_permissions());
  assert(strict.read_version(0).data.version == 8);
  fake.outcome.error = WriteError::kNone;
  assert(strict.rearm_input(500).error == WriteError::kTransport);
  assert(strict.read_version(1000).data.version == 8);
  fake.outcome.acked = true;
  fake.size = 2;
  assert(strict.keep_awake(360, 1500).error == WriteError::kUnexpectedLength);
  assert(fake.calls == 2);
}

int main() {
  test_encoders();
  test_transport_restrictions();
  test_wire_bytes();
  test_gates();
  test_failures();
}
