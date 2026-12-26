#include "shbtn2_stm32_session.h"

#include <cassert>
#include <vector>

using namespace shbtn2_stm32;

// Host model of the statically derived STM32 behaviour. Time is nominal: one
// CMD4 unit is 1000 ms. Not a hardware model.
struct MockStm {
  enum class Fault { kNone, kLost, kNack, kLostAck };

  struct Sent {
    uint8_t cmd;
    uint32_t at;
    uint8_t arg;  // CMD2 control byte, CMD4 value low byte.
  };

  uint32_t now{0};
  uint8_t flags{0};      // Live status byte 0.
  uint8_t cache{0};      // What CMD1 returns.
  bool armed{true};      // PC15 gate.
  bool queued_clear{false};
  bool queued_rearm{false};
  uint32_t awake_from{0};
  uint32_t awake_ms{180000};
  bool powered_off{false};
  bool allow_requests{false};  // Patterns and CMD4(0).
  uint32_t version{8};
  Fault fault[9]{};
  int fault_count[9]{};
  std::vector<Sent> log;

  void fail(uint8_t cmd, Fault kind, int count) {
    fault[cmd] = kind;
    fault_count[cmd] = count;
  }
  Fault take(uint8_t cmd) {
    if (fault_count[cmd] == 0) return Fault::kNone;
    --fault_count[cmd];
    return fault[cmd];
  }
  // Main loop pass: drain the mailbox, rebuild the cache.
  void pass(uint32_t at) {
    now = at;
    if (uint32_t(now - awake_from) >= awake_ms) powered_off = true;
    if (queued_clear) flags &= 0x01;
    if (queued_rearm) armed = true;
    queued_clear = queued_rearm = false;
    cache = flags;
  }
  // A finalized PC15 event; ignored while disarmed.
  void press(uint8_t bit) {
    if (!armed) return;
    flags |= bit;
    armed = false;
  }
  size_t count(uint8_t cmd) const {
    size_t n = 0;
    for (const Sent &s : log) n += s.cmd == cmd;
    return n;
  }

  bool read(const uint8_t *request, uint8_t *reply, size_t *reply_size) {
    const uint8_t cmd = request[2];
    assert(cmd == 1 || cmd == 5);
    log.push_back({cmd, now, 0});
    if (take(cmd) != Fault::kNone) return false;
    const size_t n = cmd == 1 ? 5 : 4;
    for (size_t i = 0; i < n; ++i) reply[i] = 0;
    if (cmd == 1) reply[0] = cache;
    else reply[3] = static_cast<uint8_t>(version);
    reply[n] = xor_checksum(reply, n);
    *reply_size = n + 1;
    return true;
  }

  TransportResult write(const uint8_t *request, size_t size, uint8_t *reply,
                        size_t *reply_size) {
    assert(is_allowed_write_frame(request, size));
    const uint8_t cmd = request[2];
    uint8_t arg = 0;
    if (cmd == 2) {
      // Unrequested writes use pattern mode 0 and always clear.
      arg = request[7];
      if (!allow_requests) {
        assert(request[4] == 0 && request[5] == 0 && request[6] == 0);
        assert(arg & kControlClear);
      }
    }
    uint32_t value = 0;
    if (cmd == 4) {
      value = (uint32_t(request[4]) << 8) | request[5];
      assert(value != 0 || allow_requests);
      arg = request[5];
    }
    log.push_back({cmd, now, arg});
    const Fault f = take(cmd);
    TransportResult result{};
    result.error = WriteError::kTransport;
    if (f == Fault::kLost) return result;
    if (f == Fault::kNack) {
      result.error = WriteError::kNack;
      return result;
    }
    if (cmd == 2 && (request[7] & kControlClear)) queued_clear = true;
    if (cmd == 8) queued_rearm = true;
    if (cmd == 4) {
      awake_from = now;
      awake_ms = value * 1000;
    }
    if (f == Fault::kLostAck) {
      result.error = WriteError::kAckTimeout;
      return result;
    }
    *reply_size = 0;
    if (cmd == 4) {
      reply[0] = request[4];
      reply[1] = request[5];
      reply[2] = xor_checksum(reply, 2);
      *reply_size = 3;
    }
    result.error = WriteError::kNone;
    result.acked = true;
    return result;
  }

  // The two interfaces differ only in return type, so one class cannot be both.
  struct Reader : ReadOnlyTransport {
    explicit Reader(MockStm &s) : stm(s) {}
    bool exchange(const uint8_t *request, size_t, uint8_t *reply, size_t,
                  size_t *reply_size) override {
      return stm.read(request, reply, reply_size);
    }
    MockStm &stm;
  } reader{*this};
  struct Writer : WriterTransport {
    explicit Writer(MockStm &s) : stm(s) {}
    TransportResult exchange(const uint8_t *request, size_t size, uint8_t *reply,
                             size_t, size_t *reply_size) override {
      return stm.write(request, size, reply, reply_size);
    }
    MockStm &stm;
  } writer{*this};
};

static WriterPermissions permissions() {
  WriterPermissions p;
  p.event_ack = p.config = p.power = true;
  return p;
}

struct Rig {
  MockStm stm;
  SessionConfig config;
  Stm32Session session;
  uint32_t now;
  std::vector<Candidate> candidates;
  int unconfirmed{0};

  explicit Rig(uint32_t start = 0, SessionConfig c = SessionConfig(true),
               WriterPermissions p = permissions())
      : config(c), session(stm.reader, stm.writer, c), now(start) {
    stm.now = stm.awake_from = start;
    session.set_permissions(p);
    session.set_enabled(true);
  }
  TickResult step() {
    stm.pass(now);
    const size_t before = stm.log.size();
    const TickResult r = session.tick(now);
    assert(stm.log.size() - before == (r.action == SessionAction::kNone ? 0u : 1u));
    for (size_t i = 0; i < r.candidate_count; ++i)
      candidates.push_back(r.candidates[i]);
    unconfirmed += r.rearm_unconfirmed;
    ++now;
    return r;
  }
  void run(uint32_t ms) {
    for (uint32_t i = 0; i < ms; ++i) step();
  }
  void check_gap(uint32_t gap) const {
    for (size_t i = 1; i < stm.log.size(); ++i)
      assert(uint32_t(stm.log[i].at - stm.log[i - 1].at) >= gap);
  }
};

static void expect_order(const MockStm &stm, const std::vector<uint8_t> &want) {
  assert(stm.log.size() >= want.size());
  for (size_t i = 0; i < want.size(); ++i) assert(stm.log[i].cmd == want[i]);
}

static void test_disabled() {
  MockStm stm;
  Stm32Session session(stm.reader, stm.writer, SessionConfig(true));
  session.set_permissions(permissions());
  for (uint32_t t = 0; t < 5000; ++t)
    assert(session.tick(t).action == SessionAction::kNone);
  assert(stm.log.empty());

  Rig rig;
  rig.run(200);
  rig.session.set_enabled(false);
  const size_t before = rig.stm.log.size();
  rig.run(5000);
  assert(rig.stm.log.size() == before);
}

static void test_normal_and_repeat_press() {
  Rig rig;
  rig.run(200);
  expect_order(rig.stm, {5, 4, 3, 1, 8, 1});
  assert(rig.candidates.empty() && !rig.session.has_unconfirmed());

  const uint8_t bits[] = {kCandidateSingle, kCandidateSingle, kCandidateDouble,
                          kCandidateLong, kCandidateMulti, kCandidateSingle};
  size_t n = 0;
  for (uint8_t bit : bits) {
    const size_t from = rig.stm.log.size();
    rig.stm.press(bit);
    rig.run(300);
    assert(rig.candidates.size() == ++n);
    assert(rig.candidates.back().flag == bit && !rig.candidates.back().at_startup);
    assert(rig.stm.armed && rig.stm.flags == 0 && !rig.session.has_unconfirmed());
    // CMD1, CMD2, confirming CMD1, CMD8.
    std::vector<uint8_t> seq;
    for (size_t i = from; i < rig.stm.log.size(); ++i) {
      const uint8_t cmd = rig.stm.log[i].cmd;
      if (cmd == 1 && !seq.empty() && seq.back() == 1) continue;
      seq.push_back(cmd);
    }
    assert((seq == std::vector<uint8_t>{1, 2, 1, 8, 1}));
  }
  assert(rig.stm.count(2) == n && rig.stm.count(8) == n + 1);
  for (const auto &s : rig.stm.log)
    if (s.cmd == 2) assert(s.arg == (kControlClear | kControlPeriodicWake));
  rig.check_gap(20);

  Rig quiet(0, SessionConfig(false));
  quiet.run(100);
  quiet.stm.press(kCandidateSingle);
  quiet.run(200);
  for (const auto &s : quiet.stm.log)
    if (s.cmd == 2) assert(s.arg == kControlClear);
  assert(quiet.stm.count(2) == 1);
}

static void test_latent_press_at_wake() {
  Rig rig;
  rig.stm.flags = 0x01 | kCandidateDouble;  // Already finalized, input disarmed.
  rig.stm.armed = false;
  rig.run(300);
  assert(rig.candidates.size() == 1 && rig.candidates[0].at_startup);
  assert(rig.candidates[0].flag == kCandidateDouble);
  assert(rig.stm.armed && rig.stm.flags == 0x01);

  Rig disarmed;  // Restarted host, STM32 disarmed with nothing latched.
  disarmed.stm.armed = false;
  disarmed.run(200);
  assert(disarmed.stm.armed && disarmed.candidates.empty());
}

static void test_keep_awake_schedule_and_wraparound() {
  const uint32_t starts[] = {0, 0xFFFFFFFFu - 1000, 0xFFFFFFFFu - 70000};
  for (uint32_t start : starts) {
    Rig rig(start);
    rig.run(100);
    for (int i = 0; i < 4; ++i) {
      rig.stm.press(kCandidateSingle);
      rig.run(500);
    }
    rig.run(200000);
    assert(!rig.stm.powered_off && rig.candidates.size() == 4);
    assert(rig.stm.count(4) >= 4 && rig.stm.count(4) <= 5);
    uint32_t last = start;
    for (const auto &s : rig.stm.log) {
      if (s.cmd != 4) continue;
      assert(uint32_t(s.at - last) <= 60100);
      last = s.at;
    }
    rig.check_gap(20);
  }
  // Clamps: never CMD4(0), never a renewal slower than 60 s.
  SessionConfig c(true);
  c.keep_awake_value = 0;
  c.keep_awake_renew_ms = 0xFFFFFFFFu;
  WriterPermissions p = permissions();
  p.immediate_teardown = true;
  Rig rig(0, c, p);
  rig.run(130000);
  assert(rig.stm.count(4) == 3 && !rig.stm.powered_off);
  for (const auto &s : rig.stm.log)
    if (s.cmd == 4) assert(s.arg == Stm32Session::kMinKeepAwakeValue);
}

static void test_cmd1_failure_while_keep_awake_due() {
  Rig rig(0xFFFFF000u);
  rig.run(100);
  rig.stm.fail(1, MockStm::Fault::kLost, 1000000);
  rig.run(400000);
  assert(!rig.stm.powered_off);
  // Bounded backoff: about one CMD1 per two seconds, not one per gap.
  assert(rig.stm.count(1) < 230 && rig.stm.count(1) > 150);
  rig.stm.fail(1, MockStm::Fault::kNone, 0);
  rig.run(5000);
  rig.stm.press(kCandidateSingle);
  rig.run(500);
  assert(rig.candidates.size() == 1);
  rig.check_gap(20);
}

static void test_keep_awake_faults() {
  for (auto kind : {MockStm::Fault::kLost, MockStm::Fault::kNack,
                    MockStm::Fault::kLostAck}) {
    Rig rig;
    rig.stm.fail(4, kind, 20);
    rig.run(30000);
    assert(!rig.stm.powered_off && rig.stm.count(4) == 21);
    // Polling is not starved either.
    assert(rig.stm.count(1) > 100);
  }
  // Version read failures precede keep-awake and are retried quickly.
  Rig rig;
  rig.stm.fail(5, MockStm::Fault::kLost, 100);
  rig.run(120000);
  assert(!rig.stm.powered_off && rig.stm.count(4) >= 2);
}

static void test_event_faults() {
  for (uint8_t cmd : {uint8_t(1), uint8_t(2), uint8_t(3), uint8_t(8)}) {
    for (auto kind : {MockStm::Fault::kLost, MockStm::Fault::kNack,
                      MockStm::Fault::kLostAck}) {
      Rig rig;
      rig.run(100);
      rig.stm.fail(cmd, kind, 2);
      rig.session.relock();  // Makes CMD3 and CMD5 run again.
      rig.stm.press(kCandidateSingle);
      rig.run(3000);
      assert(rig.candidates.size() == 1);  // No duplicate, no loss.
      assert(rig.stm.armed && rig.stm.flags == 0);
      assert(!rig.session.has_unconfirmed() && !rig.stm.powered_off);
      rig.stm.press(kCandidateSingle);
      rig.run(500);
      assert(rig.candidates.size() == 2);
    }
  }
  // CMD8 is bounded and the failure is reported.
  Rig rig;
  rig.run(100);
  const size_t before = rig.stm.count(8);
  rig.stm.fail(8, MockStm::Fault::kNack, 1000);
  rig.stm.press(kCandidateSingle);
  rig.run(20000);
  assert(rig.stm.count(8) == before + 3 && rig.unconfirmed == 1);
  assert(!rig.stm.armed && !rig.session.has_unconfirmed());
  assert(rig.candidates.size() == 1);

  // A clear that keeps failing never repeats the candidate.
  Rig stuck;
  stuck.run(100);
  stuck.stm.fail(2, MockStm::Fault::kLost, 1000000);
  stuck.stm.press(kCandidateLong);
  stuck.run(200000);
  assert(stuck.candidates.size() == 1 && stuck.session.has_unconfirmed());
  assert(stuck.stm.count(2) < 200 && !stuck.stm.powered_off);
}

static void test_missing_permissions() {
  // Nothing granted: CMD5 and CMD1 only; a bit is reported once.
  Rig none(0, SessionConfig(true), WriterPermissions{});
  none.run(100);
  none.stm.press(kCandidateSingle);
  none.run(5000);
  assert(none.candidates.size() == 1);
  assert(none.stm.log.size() == none.stm.count(1) + none.stm.count(5));

  WriterPermissions p = permissions();
  p.event_ack = false;
  Rig no_ack(0, SessionConfig(true), p);
  no_ack.run(100);
  no_ack.stm.press(kCandidateSingle);
  no_ack.run(5000);
  assert(no_ack.candidates.size() == 1 && no_ack.session.has_unconfirmed());
  assert(no_ack.stm.count(2) == 0 && no_ack.stm.count(8) == 0);

  p = permissions();
  p.power = false;
  Rig no_power(0, SessionConfig(true), p);  // Clear would drop bit 0x04.
  no_power.run(100);
  no_power.stm.press(kCandidateSingle);
  no_power.run(5000);
  assert(no_power.stm.count(4) == 0 && no_power.stm.count(2) == 0);
  assert(no_power.candidates.size() == 1);
  Rig no_wake(0, SessionConfig(false), p);
  no_wake.run(100);
  no_wake.stm.press(kCandidateSingle);
  no_wake.run(500);
  assert(no_wake.stm.count(2) == 1 && no_wake.stm.count(4) == 0);

  p = permissions();
  p.config = false;
  Rig no_config(0, SessionConfig(true), p);
  no_config.run(100);
  assert(no_config.stm.count(3) == 0 && no_config.stm.count(1) > 0);
}

static void test_version_and_status_reporting() {
  Rig rig;
  rig.stm.version = 9;
  TickResult r = rig.step();
  assert(r.action == SessionAction::kReadVersion && !r.ok && r.version_mismatch);
  rig.run(20000);
  assert(rig.stm.log.size() == rig.stm.count(5) && rig.stm.count(5) < 60);

  Rig unknown;
  unknown.run(100);
  unknown.stm.flags = 0x20;
  int reports = 0;
  for (int i = 0; i < 500; ++i) reports += unknown.step().new_unknown_bits == 0x20;
  assert(reports == 1 && unknown.candidates.empty());

  SessionConfig bad(true);
  bad.multipress_ms = 0;
  Rig config(0, bad);
  config.run(500);
  assert(config.stm.count(3) == 0 && config.stm.count(1) > 0);
}

static void test_second_input_is_cleared() {
  Rig rig;
  rig.run(200);
  rig.stm.flags |= 0x80;  // PB3 release.
  rig.run(400);
  assert(rig.stm.flags == 0 && !rig.session.has_unconfirmed());
  assert(rig.candidates.empty());
}

static void test_patterns_request() {
  Rig rig;
  rig.stm.allow_requests = true;
  rig.run(200);
  const size_t before = rig.stm.count(2);
  rig.session.request_patterns(1, 2, 0);
  rig.run(300);
  assert(rig.stm.count(2) == before + 1);
}

static void test_shutdown_request() {
  WriterPermissions p = permissions();
  p.immediate_teardown = true;
  Rig rig(0, SessionConfig(false), p);
  rig.stm.allow_requests = true;
  rig.run(200);
  rig.stm.press(kCandidateSingle);
  rig.session.request_shutdown();
  rig.run(1000);
  assert(rig.session.shutdown_queued() && rig.stm.powered_off);
  assert(rig.candidates.size() <= 1);

  // The bus stays silent right after CMD4(0), then polling resumes.
  Rig quiet(0, SessionConfig(false), p);
  quiet.stm.allow_requests = true;
  quiet.run(200);
  quiet.session.request_shutdown();
  quiet.run(100);
  assert(quiet.session.shutdown_queued());
  const size_t polls = quiet.stm.count(1);
  quiet.run(2000);
  assert(quiet.stm.count(1) == polls);
  quiet.run(2000);
  assert(quiet.stm.count(1) > polls);

  // A requested clear sends one CMD2 even without a press.
  Rig once(0, SessionConfig(false), p);
  once.run(200);
  const size_t clears = once.stm.count(2);
  once.session.request_clear();
  once.run(500);
  assert(once.stm.count(2) == clears + 1);

  // Without the permission nothing is sent and keep-awake stays stopped.
  Rig denied(0, SessionConfig(false), permissions());
  denied.run(200);
  denied.session.request_shutdown();
  const size_t sent = denied.stm.count(4);
  denied.run(70000);
  assert(!denied.session.shutdown_queued() && denied.stm.count(4) == sent);
  denied.session.cancel_shutdown();
  denied.run(500);
  assert(denied.stm.count(4) == sent + 1);
}

static void test_long_keep_awake_for_blocking_work() {
  Rig rig;
  rig.run(200);
  const size_t sent = rig.stm.count(4);
  rig.session.set_keep_awake(600);
  rig.run(100);
  assert(!rig.session.keep_awake_pending() && rig.stm.count(4) == sent + 1);
  assert(rig.stm.awake_ms == 600000);
}

int main() {
  test_long_keep_awake_for_blocking_work();
  test_second_input_is_cleared();
  test_patterns_request();
  test_shutdown_request();
  test_disabled();
  test_normal_and_repeat_press();
  test_latent_press_at_wake();
  test_keep_awake_schedule_and_wraparound();
  test_cmd1_failure_while_keep_awake_due();
  test_keep_awake_faults();
  test_event_faults();
  test_missing_permissions();
  test_version_and_status_reporting();
}
