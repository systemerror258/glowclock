#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>

#include "ble_service.h"
#include "display.h"
#include "environment.h"
#include "ota_service.h"
#include "settings.h"
#include "timekeeper.h"

class CommandRouter {
public:
  void begin(Settings* settings, TimeKeeper* timekeeper, Display* display,
             BleService* ble, EnvironmentSensor* environment, OtaService* ota);

  // Called from the main loop with one complete JSON line.
  void handle(const String& line, bool fromSerial = false);

  // Emits asynchronous wifi/time events when state changes.
  void loop();

  void resetAuth();
  bool isAuthenticated() const { return _authenticated; }

private:
  void sendDoc(JsonDocument& doc);
  void sendOk(int id);
  void sendError(int id, const char* code, const char* message = nullptr);
  void sendWifiEvent();
  void sendTimeEvent();
  bool requireAuth(int id);
  bool parseHHMM(const char* text, uint16_t& minutes) const;

  Settings* _settings = nullptr;
  TimeKeeper* _time = nullptr;
  Display* _display = nullptr;
  BleService* _ble = nullptr;
  EnvironmentSensor* _environment = nullptr;
  OtaService* _ota = nullptr;

  bool _authenticated = false;
  uint8_t _authFails = 0;
  uint32_t _authLockUntil = 0;
  bool _fromSerial = false;

  bool _lastWifiConnected = false;
  String _lastWifiState;
  bool _lastTimeSynced = false;
};
