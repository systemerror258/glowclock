#pragma once

#include <Arduino.h>

#include "config.h"

enum class TouchEvent : uint8_t {
  None = 0,
  Click,
  LongPress,
};

class TouchButton {
public:
  void begin(bool enabled, bool activeHigh, uint16_t longPressMs);
  void configure(bool enabled, bool activeHigh, uint16_t longPressMs);
  TouchEvent loop();
  bool isPressed() const { return readPressed(); }

private:
  bool readPressed() const;

  bool _enabled = true;
  bool _activeHigh = true;
  uint16_t _longPressMs = glow::kDefaultLongPressMs;

  bool _rawPressed = false;
  bool _stablePressed = false;
  bool _longFired = false;
  uint32_t _lastRawChange = 0;
  uint32_t _pressStart = 0;
};
