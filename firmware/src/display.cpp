#include "display.h"

#include <cstring>

#include "led_codec.h"
#include "layout.h"

using namespace glow;

void Display::begin() {
  pinMode(kPinSer, OUTPUT);
  pinMode(kPinSrclk, OUTPUT);
  pinMode(kPinRclk, OUTPUT);
  digitalWrite(kPinSer, LOW);
  digitalWrite(kPinSrclk, LOW);
  digitalWrite(kPinRclk, LOW);

  _frameValid = false;
  blank();
}

void Display::setDigitMap(const uint8_t map[10]) {
  memcpy(_digitMap, map, 10);
}

void Display::setBoardMap(const uint8_t map[kBoardCount]) {
  memcpy(_boardMap, map, kBoardCount);
}

void Display::writePhysical(const uint8_t physical[kBoardCount]) {
  if (_frameValid && memcmp(_frame, physical, kBoardCount) == 0) return;

  // The first LED_UNIT is closest to the ESP32.  Bytes shifted out first travel
  // furthest down the chain, so send the last physical board first.
  digitalWrite(kPinRclk, LOW);
  for (int8_t i = static_cast<int8_t>(kBoardCount) - 1; i >= 0; --i) {
    shiftOut(kPinSer, kPinSrclk, MSBFIRST, physical[i]);
  }
  digitalWrite(kPinRclk, HIGH);

  memcpy(_frame, physical, kBoardCount);
  _frameValid = true;
}

void Display::showGroups(const uint8_t groups[kGroupCount]) {
  uint8_t physical[kBoardCount];
  for (uint8_t i = 0; i < kBoardCount; ++i) physical[i] = led::kBlankByte;

  for (uint8_t i = 0; i < kGroupCount; ++i) {
    if (groups[i] == kBlank) continue;
    const uint8_t board = _boardMap[i];
    if (board >= kBoardCount) continue;
    physical[board] = led::encodeDigit(groups[i], _digitMap);
  }
  writePhysical(physical);
}

void Display::blank() {
  uint8_t physical[kBoardCount];
  for (uint8_t i = 0; i < kBoardCount; ++i) physical[i] = led::kBlankByte;
  writePhysical(physical);
}

void Display::applySingleLed(uint8_t board, uint8_t ledIndex) {
  uint8_t physical[kBoardCount];
  for (uint8_t i = 0; i < kBoardCount; ++i) physical[i] = led::kBlankByte;
  if (board < kBoardCount) physical[board] = led::encodeLedIndex(ledIndex);
  writePhysical(physical);
}

void Display::showAllLed(uint8_t ledIndex) {
  uint8_t physical[kBoardCount];
  const uint8_t code = led::encodeLedIndex(ledIndex);
  for (uint8_t i = 0; i < kBoardCount; ++i) physical[i] = code;
  writePhysical(physical);

  _testMode = kSingle;
  _testUntil = millis() + glow::kTestModeTimeoutMs;
}

void Display::showBoardLed(uint8_t board, uint8_t ledIndex) {
  applySingleLed(board, ledIndex);
  _testMode = kSingle;
  _testUntil = millis() + glow::kTestModeTimeoutMs;
}

void Display::showTestPattern(const char* pattern) {
  uint8_t groups[kGroupCount];
  if (!layout::parsePattern(pattern, groups)) return;
  showGroups(groups);
  _testMode = kPattern;
  _testUntil = millis() + glow::kTestModeTimeoutMs;
}

void Display::selfTest() {
  _testMode = kNone;
  uint8_t groups[kGroupCount];
  for (uint8_t digit = 0; digit < 10; ++digit) {
    for (uint8_t i = 0; i < kGroupCount; ++i) groups[i] = digit;
    showGroups(groups);
    delay(120);
  }
  blank();
}

void Display::startCycleTest() {
  _testMode = kCycle;
  _testUntil = millis() + glow::kTestModeTimeoutMs;
  _cycleLast = 0;
  _cycleDigit = 0;
}

void Display::stopTest() {
  _testMode = kNone;
}

bool Display::testActive() const {
  return _testMode != kNone;
}

void Display::loop() {
  if (_testMode == kNone) return;

  const uint32_t now = millis();
  if (static_cast<int32_t>(now - _testUntil) >= 0) {
    stopTest();
    blank();
    return;
  }

  if (_testMode == kCycle && (now - _cycleLast) >= 250) {
    _cycleLast = now;
    uint8_t groups[kGroupCount];
    for (uint8_t i = 0; i < kGroupCount; ++i) groups[i] = _cycleDigit;
    showGroups(groups);
    _cycleDigit = static_cast<uint8_t>((_cycleDigit + 1) % 10);
  }
}
