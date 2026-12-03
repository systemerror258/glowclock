#pragma once

#include <Arduino.h>

#include "config.h"

class Display {
public:
  void begin();

  void setDigitMap(const uint8_t map[10]);
  void setBoardMap(const uint8_t map[8]);

  // groups[i] is a digit 0..9 or glow::kBlank.  Applies the digit map and the
  // logical-group -> physical-board map, then shifts the 64-bit frame.
  void showGroups(const uint8_t groups[glow::kGroupCount]);

  void blank();

  // Debug / calibration helpers.  They bypass the digit map on purpose.
  void showAllLed(uint8_t ledIndex);
  void showBoardLed(uint8_t board, uint8_t ledIndex);
  void showTestPattern(const char* pattern);
  void selfTest();
  void startCycleTest();
  void stopTest();
  bool testActive() const;

  void loop();

private:
  enum TestMode : uint8_t { kNone = 0, kPattern, kCycle, kSingle };

  void writePhysical(const uint8_t physical[glow::kBoardCount]);
  void applySingleLed(uint8_t board, uint8_t ledIndex);

  uint8_t _digitMap[10] = {0, 1, 2, 3, 4, 5, 6, 7, 8, 9};
  uint8_t _boardMap[glow::kBoardCount] = {0, 1, 2, 3, 4, 5, 6, 7};
  uint8_t _frame[glow::kBoardCount] = {0, 0, 0, 0, 0, 0, 0, 0};
  bool _frameValid = false;

  TestMode _testMode = kNone;
  uint32_t _testUntil = 0;
  uint32_t _cycleLast = 0;
  uint8_t _cycleDigit = 0;
};
