#include "../components/shbtn2_button/shbtn2_power.h"

#include <cassert>

using shbtn2_power::State;
using shbtn2_power::elapsed;
using shbtn2_power::power_off_due;

static State battery(uint32_t now) {
  State s;
  s.have_status = true;
  s.now = s.awake_since = s.activity = now;
  return s;
}

int main() {
  // Regression: timestamps taken after `now` powered the unit off at boot.
  State s = battery(1000);
  s.awake_since = s.activity = 1005;
  assert(!power_off_due(s));
  s.listening = true;
  assert(!power_off_due(s));
  assert(elapsed(1000, 1005) == 0 && elapsed(5, 0xFFFFFFFFu) == 6);

  s = battery(1000);
  s.now = 60999;
  assert(!power_off_due(s));
  s.now = 61000;
  assert(power_off_due(s));  // Home Assistant never connected.
  s.queued = true;
  assert(!power_off_due(s));
  s.now = 151000;
  assert(power_off_due(s));

  s = battery(1000);
  s.listening = true;
  s.now = 10999;
  assert(!power_off_due(s));
  s.now = 11000;
  assert(power_off_due(s));

  s.external_power = true;
  assert(!power_off_due(s));
  s.external_power = false;
  s.held = true;
  assert(!power_off_due(s));
  s.held = false;
  s.wake_pending = true;
  assert(!power_off_due(s));
  s.wake_pending = false;
  s.have_status = false;
  assert(!power_off_due(s));

  s = battery(0);
  s.setup = true;
  s.now = 299999;
  assert(!power_off_due(s));
  s.now = 300000;
  assert(power_off_due(s));
}
