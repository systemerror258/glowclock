#pragma once

#include <Arduino.h>
#include <Preferences.h>

#include "config.h"

struct NightMode {
  bool enabled = false;
  uint16_t startMin = glow::kDefaultNightStartMin;
  uint16_t endMin = glow::kDefaultNightEndMin;
};

struct InteractionSettings {
  bool touchEnabled = true;
  bool touchActiveHigh = true;
  uint16_t longPressMs = glow::kDefaultLongPressMs;
  uint16_t screenTimeoutSec = glow::kDefaultScreenTimeoutSec;
  bool hourlyGlitch = true;
  uint16_t glitchDurationMs = glow::kDefaultGlitchDurationMs;
  bool sensorEnabled = true;
  uint16_t weatherRefreshMin = 30;
  int8_t tempOffset = 0;
  int8_t humidityOffset = 0;
  int8_t aqiOffset = 0;
};

class Settings {
public:
  // Returns false only if NVS could not be opened; defaults are still usable.
  bool begin();
  bool firstBoot() const { return _firstBoot; }
  bool firmwareVersionChanged() const { return _fwChanged; }
  // App-level pairing: true after the first successful PIN authentication.
  // It is cleared by factory reset and by ble.clear_bonds.
  bool paired() const { return _paired; }
  bool markPaired();
  bool clearPairing();

  // First-pair handshake: the phone pushes a candidate PIN, the clock shows it,
  // and a touch confirms it. The candidate lives only in RAM.
  bool beginPairing(const char* pin);
  bool pairingPending();
  const char* pendingPin() const { return _pendingPin; }
  uint32_t pairingRemainingSec() const;
  void cancelPairing();
  bool confirmPairing();

  const char* wifiSsid() const { return _ssid; }
  const char* wifiPass() const { return _pass; }
  const char* ntpServer() const { return _ntp; }
  const char* pin() const { return _pin; }
  const char* deviceName() const { return _deviceName; }
  int16_t tzOffsetMin() const { return _tzOffsetMin; }
  const NightMode& nightMode() const { return _night; }
  const InteractionSettings& interaction() const { return _interaction; }
  const uint8_t* digitMap() const { return _digitMap; }
  const uint8_t* boardMap() const { return _boardMap; }
  bool calibrated() const { return _calibrated; }

  bool saveWifi(const char* ssid, const char* pass);
  bool clearWifi();
  bool setTzOffset(int16_t minutes);
  bool setNtpServer(const char* server);
  bool setNightMode(bool enabled, uint16_t startMin, uint16_t endMin);
  bool setInteraction(const InteractionSettings& interaction);
  bool setDigitMap(const uint8_t map[10]);
  bool setBoardMap(const uint8_t map[glow::kBoardCount]);
  bool setPin(const char* pin);
  bool setDeviceName(const char* name);
  bool setCalibrated(bool value);

  void factoryReset();
  void printSummary(Stream& out, bool includePin = false) const;

private:
  void loadDefaults();
  bool load();
  bool saveAll();
  static bool isPermutation10(const uint8_t map[10]);
  static bool isPermutation8(const uint8_t map[glow::kBoardCount]);
  static bool isSixDigits(const char* s);

  Preferences _prefs;
  bool _opened = false;
  bool _firstBoot = false;
  bool _fwChanged = false;
  bool _paired = false;
  char _pendingPin[7] = {0};
  uint32_t _pairDeadline = 0;

  char _ssid[33] = {0};
  char _pass[65] = {0};
  char _ntp[64] = {0};
  char _pin[8] = {0};
  char _deviceName[25] = {0};
  int16_t _tzOffsetMin = glow::kDefaultTzOffsetMin;
  NightMode _night;
  InteractionSettings _interaction;
  uint8_t _digitMap[10] = {0, 5, 1, 6, 2, 7, 3, 8, 4, 9};
  uint8_t _boardMap[glow::kBoardCount] = {0, 1, 2, 3, 4, 5, 6, 7};
  bool _calibrated = false;
};
