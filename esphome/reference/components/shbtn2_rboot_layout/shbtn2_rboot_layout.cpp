// SPDX-License-Identifier: Apache-2.0
// Derived from Free-Shelly OTA (15a03ed337d068e92f9122466a5b99295e706c3f).
// Copyright 2026 oxynatOr. Modified for SHBTN-2-only diagnostic layout;
// only RF calibration and read-only cache mapping wrappers are retained.
// See LICENSE and NOTICE. No OTA/confirmation/erase/write implementation.
#include <Arduino.h>
#include <cstdint>

extern "C" {

// ROM read routine, bound under a private name to avoid SDK declarations.
int shbtn2_rom_spi_read(uint32_t addr, void *dst, uint32_t size) __asm__("SPIRead");

// Keep the SDK RF calibration clear of the stock RF init sector.
// ESP8266 SDK itself may write calibration data; this is not a guarantee of
// a flash-write-free system, only absence of a component config/OTA writer.
uint32_t __real_user_rf_cal_sector_set(void);
uint32_t __wrap_user_rf_cal_sector_set(void) {
  __real_user_rf_cal_sector_set();
  return 0xFD;
}

// rBoot permits either 1 MiB window. SDK cache remapping uses an Espressif
// bootloader byte; read the actual rBoot layout once with the cache disabled.
// Original cache logic credited to andrewagner86 (Free-Shelly OTA issue #47).
void __real_Cache_Read_Enable(uint8_t map, uint8_t p, uint8_t v);
static uint8_t shbtn2_slot_mb = 0xFF;  // .data, not .bss; SDK clears only .bss.
void IRAM_ATTR __wrap_Cache_Read_Enable(uint8_t map, uint8_t p, uint8_t v) {
  (void) map;
  (void) p;
  if (shbtn2_slot_mb == 0xFF) {
    uint32_t words[5];
    uint8_t mb = 0;
    if (shbtn2_rom_spi_read(0x7000, words, sizeof(words)) == 0 &&
        (words[0] & 0xFFFF) == 0x01E1 &&
        words[3] == 0x8000 && words[4] == 0x108000) {
      uint32_t cur = (words[0] >> 24) & 0xFF;
      if (cur < 2) mb = words[3 + cur] >> 20;
    }
    // Same fallback as upstream; malformed layout defaults to MB0. This
    // cannot validate boot identity or integrity before the SDK starts.
    shbtn2_slot_mb = mb;
  }
  __real_Cache_Read_Enable(shbtn2_slot_mb & 1, shbtn2_slot_mb >> 1, v);
}

}  // extern "C"
