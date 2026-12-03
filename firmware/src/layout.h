#pragma once

#include <stdint.h>

#include "config.h"

namespace glow {
namespace layout {

// Fixed 8-group layout requested for the clock:
//
//   group : 0  1  2  3  4  5  6  7
//   value : Ht Ho -- Mt Mo -- St So
//
// The groups at index 2 and 5 stay dark.  They are physical LED_UNIT boards in
// the chain, not gaps, so all eight 74HC595 stages are still clocked.
inline void buildTimeGroups(int hour, int minute, int second, uint8_t out[8]) {
  if (hour < 0) hour = 0;
  if (hour > 99) hour = 99;
  if (minute < 0) minute = 0;
  if (minute > 99) minute = 99;
  if (second < 0) second = 0;
  if (second > 99) second = 99;

  out[0] = static_cast<uint8_t>(hour / 10);
  out[1] = static_cast<uint8_t>(hour % 10);
  out[2] = kBlank;
  out[3] = static_cast<uint8_t>(minute / 10);
  out[4] = static_cast<uint8_t>(minute % 10);
  out[5] = kBlank;
  out[6] = static_cast<uint8_t>(second / 10);
  out[7] = static_cast<uint8_t>(second % 10);
}

// Parse an 8-character test pattern.  Digits 0-9 select a digit, '_' or ' '
// keeps the group dark.  Returns false on an invalid character.
inline bool parsePattern(const char* pattern, uint8_t out[8]) {
  if (pattern == nullptr) return false;
  for (uint8_t i = 0; i < kGroupCount; ++i) {
    const char c = pattern[i];
    if (c == '\0') return false;
    if (c == '_' || c == ' ' || c == '-') {
      out[i] = kBlank;
    } else if (c >= '0' && c <= '9') {
      out[i] = static_cast<uint8_t>(c - '0');
    } else {
      return false;
    }
  }
  return pattern[kGroupCount] == '\0';
}

} // namespace layout
} // namespace glow
