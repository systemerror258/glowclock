#pragma once

#include <Arduino.h>
#include <time.h>

#include "settings.h"

struct WifiScanItem {
  char ssid[33];
  int8_t rssi;
  bool secure;
};

class TimeKeeper {
public:
  void begin(Settings* settings);
  void loop();

  bool wifiConnected() const { return _wifiConnected; }
  bool timeSynced() const;
  time_t utcNow() const;
  bool localTime(struct tm& out) const;
  bool isNight(const NightMode& night) const;

  const char* timeSource() const;
  uint32_t lastSyncAgeSec() const;
  const char* wifiStateText() const;

  void setManualTime(time_t epoch);
  void requestSync();
  void connectWifi(const char* ssid, const char* pass);
  void forgetWifi();
  void stopWifiForTest();
  void restartSavedWifi();

  String ip() const;
  String ssid() const;
  int32_t rssi() const;

  // Returns number of networks (strongest first), or -1 on failure.
  int scanNetworks(WifiScanItem* out, int maxItems);

private:
  void startWifi();
  void startSntp();
  void onWifiConnected();

  Settings* _settings = nullptr;

  bool _wifiStarted = false;
  bool _wifiConnected = false;
  bool _synced = false;
  bool _sntpPending = false;
  bool _bootSyncPending = true;
  const char* _source = "none";

  uint32_t _lastWifiAttempt = 0;
  uint32_t _wifiBackoff = glow::kWifiRetryMinMs;
  uint32_t _lastSyncAttempt = 0;
  uint32_t _lastSyncMs = 0;
  time_t _lastSeenEpoch = 0;
  uint8_t _ntpIndex = 0;
};
