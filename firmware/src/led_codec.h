#pragma once

#include <stdint.h>

#include "config.h"

namespace glow {
namespace led {

// One LED_UNIT board contains one 74HC595 wired as follows:
//
//   QA..QE (bits 0..4) -> COL0..COL4  (LED anode side, active high)
//   QF     (bit 5)     -> not connected
//   QG     (bit 6)     -> ROW0 driver -> 68R -> common cathodes of LED1..LED5
//   QH     (bit 7)     -> ROW1 driver -> 68R -> common cathodes of LED6..LED10
//
// A row is active low.  The inactive row is driven high so that only one row
// can conduct.  With one column high and one row low exactly one LED lights.
constexpr uint8_t kBlankByte = 0xC0; // QG=1, QH=1, all columns 0

// LED index 0..9 maps to LED1..LED10 on the schematic:
//   0..4 -> row 0 (LED1..LED5)
//   5..9 -> row 1 (LED6..LED10)
inline uint8_t encodeLedIndex(uint8_t index) {
  if (index >= kLedsPerBoard) return kBlankByte;
  const uint8_t col = static_cast<uint8_t>(index % 5);
  const uint8_t row = static_cast<uint8_t>(index / 5);
  if (row == 0) {
    // QH high (row 1 off), QG low (row 0 on)
    return static_cast<uint8_t>(0x80 | (1u << col));
  }
  // QG high (row 0 off), QH low (row 1 on)
  return static_cast<uint8_t>(0x40 | (1u << col));
}

// digitMap[digit] = LED index (0..9), or 0xFF for "not fitted".
inline uint8_t encodeDigit(uint8_t digit, const uint8_t digitMap[10]) {
  if (digit > 9) return kBlankByte;
  return encodeLedIndex(digitMap[digit]);
}

} // namespace led
} // namespace glow
