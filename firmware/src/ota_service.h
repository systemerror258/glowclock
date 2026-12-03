#pragma once

#include <Arduino.h>

class OtaService {
public:
  bool start(const String& url);
  void loop();
  bool busy() const { return _busy || _pending; }

private:
  String _url;
  uint32_t _startAt = 0;
  bool _pending = false;
  bool _busy = false;
};
