#include "timekeeper.h"

#include <WiFi.h>

#include <cstdio>
#include <cstring>
#include <string.h>
#include <sys/time.h>

#include <esp_system.h>

using namespace glow;

void TimeKeeper::begin(Settings* settings) {
  _settings = settings;

  WiFi.persistent(false);

  char hostname[32];
  const uint64_t mac = ESP.getEfuseMac();
  snprintf(hostname, sizeof(hostname), "glowclock-%04X",
           static_cast<unsigned>(mac & 0xFFFF));

  if (_settings->wifiSsid()[0] != '\0') {
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    // ESP-IDF aborts when WiFi modem sleep is disabled while BLE is active.
    // Keep modem sleep enabled; this was the power-cycle boot loop.
    WiFi.setSleep(true);
    // Reduce the boot-time current spike on weak USB supplies.
    WiFi.setTxPower(WIFI_POWER_11dBm);
    WiFi.setHostname(hostname);
    startWifi();
  } else {
    // During first-boot BLE provisioning, keep the WiFi radio off.  This
    // removes WiFi/BLE coexistence as a cause of GATT 133 and reduces current.
    WiFi.mode(WIFI_OFF);
  }
}

void TimeKeeper::startWifi() {
  if (_settings == nullptr || _settings->wifiSsid()[0] == '\0') return;

  WiFi.mode(WIFI_STA);
  WiFi.disconnect(false, false);
  delay(30);
  if (_settings->wifiPass()[0] == '\0') {
    WiFi.begin(_settings->wifiSsid());
  } else {
    WiFi.begin(_settings->wifiSsid(), _settings->wifiPass());
  }
  _wifiStarted = true;
  _wifiConnected = false;
  _lastWifiAttempt = millis();
  _wifiBackoff = kWifiRetryMinMs;
}

void TimeKeeper::onWifiConnected() {
  _wifiConnected = true;
  _wifiBackoff = kWifiRetryMinMs;
  _lastWifiAttempt = millis();
  _ntpIndex = 0;

  if (_bootSyncPending) {
    // Always request a fresh SNTP sync on the first WiFi connection after
    // power-up, even if a stale clock value happened to exist.
    _bootSyncPending = false;
    _synced = false;
    _sntpPending = false;
    Serial.println("[TIME] WiFi connected, requesting SNTP sync");
  }
  startSntp();
}

void TimeKeeper::startSntp() {
  if (!_wifiConnected || _settings == nullptr) return;

  static const char* const kFallbackNtp[] = {
      "cn.pool.ntp.org",
      "pool.ntp.org",
      "time.cloudflare.com",
      "time.google.com",
      "ntp.ntsc.ac.cn",
      "ntp.tencent.com",
      "time.windows.com",
  };
  const uint8_t fallbackCount =
      static_cast<uint8_t>(sizeof(kFallbackNtp) / sizeof(kFallbackNtp[0]));

  const char* primary = _settings->ntpServer();
  if (primary == nullptr || primary[0] == '\0') primary = kDefaultNtp;

  const char* server = primary;
  if (_ntpIndex > 0) {
    server = kFallbackNtp[(_ntpIndex - 1) % fallbackCount];
  }

  // Arduino configTime accepts three servers, but cycling one server per retry
  // lets us use a longer public-server list without keeping stale sockets.
  configTime(0, 0, server);
  _lastSyncAttempt = millis();
  _sntpPending = true;
  _ntpIndex = static_cast<uint8_t>((_ntpIndex + 1) % (fallbackCount + 1));
}

void TimeKeeper::loop() {
  const uint32_t now = millis();
  const wl_status_t status = WiFi.status();

  if (status == WL_CONNECTED) {
    if (!_wifiConnected) onWifiConnected();
  } else {
    if (_wifiConnected) {
      _wifiConnected = false;
      _wifiBackoff = kWifiRetryMinMs;
    }
    if (_wifiStarted && (now - _lastWifiAttempt) >= _wifiBackoff) {
      WiFi.reconnect();
      _lastWifiAttempt = now;
      _wifiBackoff *= 2;
      if (_wifiBackoff > kWifiRetryMaxMs) _wifiBackoff = kWifiRetryMaxMs;
    }
  }

  if (!_wifiConnected) return;

  // A fresh SNTP request is retried until the clock becomes plausible.
  if (!_synced && !_sntpPending && (now - _lastSyncAttempt) >= kSntpRetryMs) {
    startSntp();
  }

  if (_sntpPending) {
    const time_t t = time(nullptr);
    if (t > kMinValidEpoch) {
      // Give SNTP a moment to settle, then accept the result.
      if (t != _lastSeenEpoch || (now - _lastSyncAttempt) > 3000) {
        _synced = true;
        _source = "ntp";
        _lastSyncMs = now;
        _lastSeenEpoch = t;
        _sntpPending = false;
        _ntpIndex = 0;
      }
    } else if ((now - _lastSyncAttempt) >= kSntpRetryMs) {
      // No reply (router blocking UDP 123, etc.).  Allow a later retry.
      _sntpPending = false;
    }
  }

  if (_synced && (now - _lastSyncAttempt) >= kSntpResyncMs) {
    startSntp();
  }
}

bool TimeKeeper::timeSynced() const {
  return _synced && time(nullptr) > kMinValidEpoch;
}

time_t TimeKeeper::utcNow() const {
  return time(nullptr);
}

bool TimeKeeper::localTime(struct tm& out) const {
  if (!timeSynced()) return false;
  const time_t local = utcNow() + static_cast<time_t>(_settings->tzOffsetMin()) * 60;
  gmtime_r(&local, &out);
  return true;
}

bool TimeKeeper::isNight(const NightMode& night) const {
  if (!night.enabled) return false;
  struct tm tmNow;
  if (!localTime(tmNow)) return false;
  const uint16_t minutes = static_cast<uint16_t>(tmNow.tm_hour * 60 + tmNow.tm_min);
  if (night.startMin < night.endMin) {
    return minutes >= night.startMin && minutes < night.endMin;
  }
  return minutes >= night.startMin || minutes < night.endMin;
}

const char* TimeKeeper::timeSource() const {
  return _source;
}

uint32_t TimeKeeper::lastSyncAgeSec() const {
  if (!_synced) return 0;
  return (millis() - _lastSyncMs) / 1000;
}

const char* TimeKeeper::wifiStateText() const {
  if (_wifiConnected) return "connected";
  if (!_wifiStarted) return "idle";
  switch (WiFi.status()) {
    case WL_NO_SSID_AVAIL: return "no_ssid";
    case WL_CONNECT_FAILED: return "failed";
    default: return "connecting";
  }
}

void TimeKeeper::setManualTime(time_t epoch) {
  if (epoch < kMinValidEpoch) return;
  struct timeval tv;
  tv.tv_sec = epoch;
  tv.tv_usec = 0;
  settimeofday(&tv, nullptr);

  _synced = true;
  _source = "manual";
  _sntpPending = false;
  _lastSyncMs = millis();
  _lastSeenEpoch = epoch;
}

void TimeKeeper::requestSync() {
  if (!_wifiConnected) return;
  _source = "ntp";
  _ntpIndex = 0;
  startSntp();
}

void TimeKeeper::connectWifi(const char* ssid, const char* pass) {
  if (ssid == nullptr || ssid[0] == '\0') return;

  WiFi.mode(WIFI_STA);
  WiFi.disconnect(false, false);
  delay(30);
  if (pass == nullptr || pass[0] == '\0') {
    WiFi.begin(ssid);
  } else {
    WiFi.begin(ssid, pass);
  }

  _wifiStarted = true;
  _wifiConnected = false;
  _lastWifiAttempt = millis();
  _wifiBackoff = kWifiRetryMinMs;
}

void TimeKeeper::forgetWifi() {
  WiFi.disconnect(true, true);
  WiFi.mode(WIFI_OFF);
  _wifiStarted = false;
  _wifiConnected = false;
  _sntpPending = false;
  if (_synced) _source = "manual";
}

void TimeKeeper::stopWifiForTest() {
  WiFi.disconnect(true, false);
  WiFi.mode(WIFI_OFF);
  _wifiStarted = false;
  _wifiConnected = false;
  _sntpPending = false;
}

void TimeKeeper::restartSavedWifi() {
  if (_settings != nullptr && _settings->wifiSsid()[0] != '\0') {
    startWifi();
  }
}

String TimeKeeper::ip() const {
  if (!_wifiConnected) return String();
  return WiFi.localIP().toString();
}

String TimeKeeper::ssid() const {
  if (_wifiConnected) return WiFi.SSID();
  return String(_settings != nullptr ? _settings->wifiSsid() : "");
}

int32_t TimeKeeper::rssi() const {
  if (!_wifiConnected) return -127;
  return WiFi.RSSI();
}

int TimeKeeper::scanNetworks(WifiScanItem* out, int maxItems) {
  if (out == nullptr || maxItems <= 0) return -1;

  if (WiFi.getMode() == WIFI_OFF) {
    WiFi.mode(WIFI_STA);
  }
  const int found = WiFi.scanNetworks();
  if (found < 0) {
    WiFi.scanDelete();
    return -1;
  }

  int count = 0;
  for (int i = 0; i < found; ++i) {
    const String ssidText = WiFi.SSID(i);
    if (ssidText.length() == 0) continue;

    const int8_t rssiValue = static_cast<int8_t>(WiFi.RSSI(i));
    const bool secure = WiFi.encryptionType(i) != WIFI_AUTH_OPEN;

    int existing = -1;
    for (int j = 0; j < count; ++j) {
      if (strcmp(out[j].ssid, ssidText.c_str()) == 0) {
        existing = j;
        break;
      }
    }
    if (existing >= 0) {
      if (rssiValue > out[existing].rssi) out[existing].rssi = rssiValue;
      continue;
    }
    if (count >= maxItems) continue;

    strlcpy(out[count].ssid, ssidText.c_str(), sizeof(out[count].ssid));
    out[count].rssi = rssiValue;
    out[count].secure = secure;
    ++count;
  }

  WiFi.scanDelete();

  // A scan can briefly drop the STA link; ask the stack to reconnect.
  if (_wifiStarted && WiFi.status() != WL_CONNECTED) {
    WiFi.reconnect();
    _lastWifiAttempt = millis();
    _wifiBackoff = kWifiRetryMinMs;
  } else if (!_wifiStarted) {
    // Not provisioned yet: go back to BLE-only to avoid coexistence.
    WiFi.mode(WIFI_OFF);
  }

  // Strongest first; insertion sort is fine for a short list.
  for (int i = 1; i < count; ++i) {
    const WifiScanItem key = out[i];
    int j = i - 1;
    while (j >= 0 && out[j].rssi < key.rssi) {
      out[j + 1] = out[j];
      --j;
    }
    out[j + 1] = key;
  }
  return count;
}
