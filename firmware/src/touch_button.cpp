#include "touch_button.h"

using namespace glow;

void TouchButton::begin(bool enabled, bool activeHigh, uint16_t longPressMs) {
  _enabled = enabled;
  _activeHigh = activeHigh;
  _longPressMs = longPressMs;

  pinMode(kPinTouch, _activeHigh ? INPUT_PULLDOWN : INPUT_PULLUP);
  const bool pressed = readPressed();
  _rawPressed = pressed;
  _stablePressed = pressed;
  _longFired = false;
  _lastRawChange = millis();
  _pressStart = pressed ? millis() : 0;
}

void TouchButton::configure(bool enabled, bool activeHigh, uint16_t longPressMs) {
  if (_enabled == enabled && _activeHigh == activeHigh && _longPressMs == longPressMs) {
    return;
  }

  _enabled = enabled;
  _activeHigh = activeHigh;
  _longPressMs = longPressMs;
  if (!_enabled) {
    _rawPressed = false;
    _stablePressed = false;
    _longFired = false;
    return;
  }

  pinMode(kPinTouch, _activeHigh ? INPUT_PULLDOWN : INPUT_PULLUP);
  _rawPressed = readPressed();
  _stablePressed = _rawPressed;
  _longFired = false;
  _lastRawChange = millis();
  _pressStart = _rawPressed ? millis() : 0;
}

bool TouchButton::readPressed() const {
  const int level = digitalRead(kPinTouch);
  return _activeHigh ? level == HIGH : level == LOW;
}

TouchEvent TouchButton::loop() {
  if (!_enabled) return TouchEvent::None;

  const uint32_t now = millis();
  const bool raw = readPressed();

  if (raw != _rawPressed) {
    _rawPressed = raw;
    _lastRawChange = now;
  }

  if ((now - _lastRawChange) >= kTouchDebounceMs && _stablePressed != _rawPressed) {
    _stablePressed = _rawPressed;
    if (_stablePressed) {
      _pressStart = now;
      _longFired = false;
    } else {
      const uint32_t duration = now - _pressStart;
      if (!_longFired && duration >= 40 && duration < _longPressMs) {
        return TouchEvent::Click;
      }
    }
  }

  if (_stablePressed && !_longFired && (now - _pressStart) >= _longPressMs) {
    _longFired = true;
    return TouchEvent::LongPress;
  }

  return TouchEvent::None;
}
