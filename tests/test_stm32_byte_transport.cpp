#include "shbtn2_stm32_byte_transport.h"
#include <cassert>
#include <vector>

using namespace shbtn2_stm32;

struct MockByteBus : ByteBus {
  std::vector<uint8_t> incoming;
  std::vector<int> trace;  // 0..255 transfer bytes, 256+us delay markers
  size_t next{0};
  bool transfer_byte(uint8_t tx, uint8_t *rx) override {
    trace.push_back(tx);
    if (next >= incoming.size()) return false;
    *rx = incoming[next++];
    return true;
  }
  void delay_us(uint32_t us) override { trace.push_back(256 + static_cast<int>(us)); }
};

int main() {
  // Synthetic version response: 00 00 00 08 checksum F7.
  MockByteBus version;
  version.incoming = {0,0,0,0,0, 0,0x79, 0,0,0,8,0xF7};
  StockReadOnlyByteTransport transport(version);
  ReadOnlyClient client(transport);
  const auto v = client.read_version();
  assert(v.error == ReadError::kNone && v.version == 8);
  assert((version.trace == std::vector<int>{
    0xAA,0x99,306,5,0,306,0xFA,306,0xAA,0xAA,
    0xAA,0xAA,0xAA,0xAA,0xAA}));

  MockByteBus status;
  status.incoming = {0,0,0,0,0, 0x79, 4,0,0,0,0,0xFB};
  StockReadOnlyByteTransport transport2(status);
  ReadOnlyClient client2(transport2);
  const auto s = client2.read_status();
  assert(s.error == ReadError::kNone && s.raw.candidate_bits == kCandidateSingle);

  MockByteBus fail;
  fail.incoming = {0,0,0,0,0, 0x1F};
  StockReadOnlyByteTransport transport3(fail);
  ReadOnlyClient client3(transport3);
  assert(client3.read_version().error == ReadError::kTransport);
  assert(fail.next == 6);

  MockByteBus timeout;
  timeout.incoming = {0,0,0,0,0, 0,0,0,0,0};
  StockReadOnlyByteTransport transport4(timeout);
  ReadOnlyClient client4(transport4);
  assert(client4.read_version().error == ReadError::kTransport);
  assert(timeout.next == 10);  // no second request or unbounded polling

  MockByteBus short_rx;
  short_rx.incoming = {0,0,0,0,0, 0x79,0,0};
  StockReadOnlyByteTransport transport5(short_rx);
  const uint8_t req[5] = {0xAA,0x99,5,0,0xFA};
  uint8_t reply[5] = {42,42,42,42,42};
  size_t count = 9;
  assert(!transport5.exchange(req, 5, reply, sizeof(reply), &count));
  assert(count == 0 && reply[0] == 42 && reply[4] == 42);

  MockByteBus reject;
  StockReadOnlyByteTransport transport6(reject);
  const uint8_t forbidden[5] = {0xAA,0x99,6,0,0xF9};
  assert(!transport6.exchange(forbidden, 5, reply, sizeof(reply), &count));
  assert(reject.trace.empty() && count == 0);
  assert(!transport6.exchange(req, 5, reply, 4, &count));
  assert(reject.trace.empty());
  const uint8_t malformed[5] = {0xAA,0x99,5,0,0};
  assert(!transport6.exchange(malformed, 5, reply, 5, &count));
  assert(reject.trace.empty());

  MockByteBus checksum;
  checksum.incoming = {0,0,0,0,0, 0x79,0,0,0,8,0};
  StockReadOnlyByteTransport transport7(checksum);
  ReadOnlyClient client7(transport7);
  assert(client7.read_version().error == ReadError::kChecksum);
}
