#include "settings.h"

#include <cstdio>
#include <cstring>
#include <string.h>

#include <esp_system.h>

using namespace glow;

namespace {
constexpr uint8_t kSettingsVersion = 1;

void copyString(char* dst, size_t dstSize, const String& src) {
  if (dstSize == 0) return;
  strlcpy(dst, src.c_str(), dstSize);
}
} // namespace

bool Settings::begin() {
  _opened = _prefs.begin("glow", false);
  if (!_opened) {
    loadDefaults();
    return false;
  }

  _firstBoot = !_prefs.isKey("ver");
  if (_firstBoot) {
    loadDefaults();
    saveAll();
  } else if (!load()) {
    loadDefaults();
    saveAll();
    _firstBoot = true; // settings were rebuilt; show the new PIN
  }
  if (!_firstBoot && _fwChanged) {
    // Persist the new version once; the PIN is shown for this boot only.
    saveAll();
  }
  return true;
}

void Settings::loadDefaults() {
  _ssid[0] = '\0';
  _pass[0] = '\0';
  strlcpy(_ntp, kDefaultNtp, sizeof(_ntp));
  _tzOffsetMin = kDefaultTzOffsetMin;
  _night.enabled = false;
  _night.startMin = kDefaultNightStartMin;
  _night.endMin = kDefaultNightEndMin;
  _interaction = InteractionSettings();
  memcpy(_digitMap, kDefaultDigitMap, sizeof(_digitMap));
  for (uint8_t i = 0; i < kBoardCount; ++i) _boardMap[i] = i;
  _calibrated = false;
  _deviceName[0] = '\0';
  _fwChanged = true;
  _paired = false;
  _pendingPin[0] = '\0';
  _pairDeadline = 0;

  // A random PIN is generated on first boot and shown on the clock / serial.
  snprintf(_pin, sizeof(_pin), "%06u", static_cast<unsigned>(100000u + (esp_random() % 900000u)));
}

bool Settings::load() {
  const uint8_t version = _prefs.getUChar("ver", 0);
  if (version != kSettingsVersion) return false;

  copyString(_ssid, sizeof(_ssid), _prefs.getString("ssid", ""));
  copyString(_pass, sizeof(_pass), _prefs.getString("pass", ""));
  copyString(_ntp, sizeof(_ntp), _prefs.getString("ntp", kDefaultNtp));
  copyString(_pin, sizeof(_pin), _prefs.getString("pin", ""));
  copyString(_deviceName, sizeof(_deviceName), _prefs.getString("name", ""));

  _tzOffsetMin = _prefs.getShort("tz", kDefaultTzOffsetMin);
  if (_tzOffsetMin < -720 || _tzOffsetMin > 840) _tzOffsetMin = kDefaultTzOffsetMin;

  _night.enabled = _prefs.getBool("night", false);
  _night.startMin = _prefs.getUShort("nstart", kDefaultNightStartMin);
  _night.endMin = _prefs.getUShort("nend", kDefaultNightEndMin);
  if (_night.startMin >= 1440 || _night.endMin >= 1440 ||
      _night.startMin == _night.endMin) {
    _night.enabled = false;
  }

  _interaction.touchEnabled = _prefs.getBool("tchEn", true);
  _interaction.touchActiveHigh = _prefs.getBool("tchHi", true);
  _interaction.longPressMs = _prefs.getUShort("lpMs", kDefaultLongPressMs);
  _interaction.screenTimeoutSec = _prefs.getUShort("scrSec", kDefaultScreenTimeoutSec);
  _interaction.hourlyGlitch = _prefs.getBool("hGl", true);
  _interaction.glitchDurationMs = _prefs.getUShort("glMs", kDefaultGlitchDurationMs);
  _interaction.sensorEnabled = _prefs.getBool("senEn", true);
  _interaction.weatherRefreshMin = _prefs.getUShort("wxMin", 30);
  _interaction.tempOffset = _prefs.getChar("tOff", 0);
  _interaction.humidityOffset = _prefs.getChar("hOff", 0);
  _interaction.aqiOffset = _prefs.getChar("aOff", 0);

  if (_interaction.longPressMs < 200 || _interaction.longPressMs > 5000) {
    _interaction.longPressMs = kDefaultLongPressMs;
  }
  if (_interaction.screenTimeoutSec < 3 || _interaction.screenTimeoutSec > 300) {
    _interaction.screenTimeoutSec = kDefaultScreenTimeoutSec;
  }
  if (_interaction.glitchDurationMs < 500 || _interaction.glitchDurationMs > 10000) {
    _interaction.glitchDurationMs = kDefaultGlitchDurationMs;
  }
  if (_interaction.weatherRefreshMin < 10 || _interaction.weatherRefreshMin > 180) {
    _interaction.weatherRefreshMin = 30;
  }
  if (_interaction.tempOffset < -20 || _interaction.tempOffset > 20) {
    _interaction.tempOffset = 0;
  }
  if (_interaction.humidityOffset < -30 || _interaction.humidityOffset > 30) {
    _interaction.humidityOffset = 0;
  }
  if (_interaction.aqiOffset < -50 || _interaction.aqiOffset > 50) {
    _interaction.aqiOffset = 0;
  }

  if (!isSixDigits(_pin)) {
    snprintf(_pin, sizeof(_pin), "%06u", static_cast<unsigned>(100000u + (esp_random() % 900000u)));
  }

  // dmap2 is the new default-order generation.  Old dmap values are ignored
  // so existing boards pick up the LED1..5 / LED6..10 wiring.
  memcpy(_digitMap, kDefaultDigitMap, sizeof(_digitMap));
  if (_prefs.getBytesLength("dmap2") == sizeof(_digitMap)) {
    _prefs.getBytes("dmap2", _digitMap, sizeof(_digitMap));
  }
  if (!isPermutation10(_digitMap)) {
    memcpy(_digitMap, kDefaultDigitMap, sizeof(_digitMap));
    _calibrated = false;
  }

  if (_prefs.getBytesLength("bmap") == sizeof(_boardMap)) {
    _prefs.getBytes("bmap", _boardMap, sizeof(_boardMap));
  }
  if (!isPermutation8(_boardMap)) {
    for (uint8_t i = 0; i < kBoardCount; ++i) _boardMap[i] = i;
  }

  _calibrated = _prefs.getBool("cal", false) && isPermutation10(_digitMap);
  _fwChanged = _prefs.getString("fwver", "") != kFwVersion;
  _paired = _prefs.getBool("paired", false);
  _pendingPin[0] = '\0';
  _pairDeadline = 0;
  return true;
}

bool Settings::saveAll() {
  if (!_opened) return false;
  _prefs.putUChar("ver", kSettingsVersion);
  _prefs.putString("ssid", _ssid);
  _prefs.putString("pass", _pass);
  _prefs.putString("ntp", _ntp);
  _prefs.putString("pin", _pin);
  _prefs.putString("name", _deviceName);
  _prefs.putShort("tz", _tzOffsetMin);
  _prefs.putBool("night", _night.enabled);
  _prefs.putUShort("nstart", _night.startMin);
  _prefs.putUShort("nend", _night.endMin);
  _prefs.putBool("tchEn", _interaction.touchEnabled);
  _prefs.putBool("tchHi", _interaction.touchActiveHigh);
  _prefs.putUShort("lpMs", _interaction.longPressMs);
  _prefs.putUShort("scrSec", _interaction.screenTimeoutSec);
  _prefs.putBool("hGl", _interaction.hourlyGlitch);
  _prefs.putUShort("glMs", _interaction.glitchDurationMs);
  _prefs.putBool("senEn", _interaction.sensorEnabled);
  _prefs.putUShort("wxMin", _interaction.weatherRefreshMin);
  _prefs.putChar("tOff", _interaction.tempOffset);
  _prefs.putChar("hOff", _interaction.humidityOffset);
  _prefs.putChar("aOff", _interaction.aqiOffset);
  _prefs.putBytes("dmap2", _digitMap, sizeof(_digitMap));
  _prefs.remove("dmap");
  _prefs.putBytes("bmap", _boardMap, sizeof(_boardMap));
  _prefs.putBool("cal", _calibrated);
  _prefs.putBool("paired", _paired);
  _prefs.putString("fwver", kFwVersion);
  return true;
}

bool Settings::markPaired() {
  if (_paired) return true;
  _paired = true;
  return saveAll();
}

bool Settings::clearPairing() {
  if (!_paired) return true;
  _paired = false;
  return saveAll();
}

bool Settings::beginPairing(const char* pin) {
  if (_paired || pin == nullptr || strlen(pin) != 6) return false;
  for (uint8_t i = 0; i < 6; ++i) {
    if (pin[i] < '0' || pin[i] > '9') return false;
  }
  memcpy(_pendingPin, pin, 6);
  _pendingPin[6] = '\0';
  _pairDeadline = millis() + 120000;
  return true;
}

bool Settings::pairingPending() {
  if (_pairDeadline == 0 || _pendingPin[0] == '\0') return false;
  if (static_cast<int32_t>(millis() - _pairDeadline) >= 0) {
    cancelPairing();
    return false;
  }
  return true;
}

uint32_t Settings::pairingRemainingSec() const {
  if (_pairDeadline == 0) return 0;
  const int32_t left = static_cast<int32_t>(_pairDeadline - millis());
  return left > 0 ? static_cast<uint32_t>(left / 1000) : 0;
}

void Settings::cancelPairing() {
  _pendingPin[0] = '\0';
  _pairDeadline = 0;
}

bool Settings::confirmPairing() {
  if (!pairingPending()) return false;
  if (!setPin(_pendingPin)) return false;
  _paired = true;
  cancelPairing();
  return saveAll();
}

bool Settings::saveWifi(const char* ssid, const char* pass) {
  if (ssid == nullptr || pass == nullptr) return false;
  const size_t ssidLen = strlen(ssid);
  const size_t passLen = strlen(pass);
  if (ssidLen == 0 || ssidLen > 32 || passLen > 64) return false;

  strlcpy(_ssid, ssid, sizeof(_ssid));
  strlcpy(_pass, pass, sizeof(_pass));
  return saveAll();
}

bool Settings::clearWifi() {
  _ssid[0] = '\0';
  _pass[0] = '\0';
  if (!_opened) return true;
  _prefs.remove("ssid");
  _prefs.remove("pass");
  return true;
}

bool Settings::setTzOffset(int16_t minutes) {
  if (minutes < -720 || minutes > 840) return false;
  _tzOffsetMin = minutes;
  return saveAll();
}

bool Settings::setNtpServer(const char* server) {
  if (server == nullptr) return false;
  const size_t len = strlen(server);
  if (len == 0 || len >= sizeof(_ntp)) return false;
  strlcpy(_ntp, server, sizeof(_ntp));
  return saveAll();
}

bool Settings::setNightMode(bool enabled, uint16_t startMin, uint16_t endMin) {
  if (startMin >= 1440 || endMin >= 1440) return false;
  if (startMin == endMin) enabled = false;
  _night.enabled = enabled;
  _night.startMin = startMin;
  _night.endMin = endMin;
  return saveAll();
}

bool Settings::setInteraction(const InteractionSettings& interaction) {
  if (interaction.longPressMs < 200 || interaction.longPressMs > 5000) return false;
  if (interaction.screenTimeoutSec < 3 || interaction.screenTimeoutSec > 300) return false;
  if (interaction.glitchDurationMs < 500 || interaction.glitchDurationMs > 10000) return false;
  if (interaction.weatherRefreshMin < 10 || interaction.weatherRefreshMin > 180) return false;
  if (interaction.tempOffset < -20 || interaction.tempOffset > 20) return false;
  if (interaction.humidityOffset < -30 || interaction.humidityOffset > 30) return false;
  if (interaction.aqiOffset < -50 || interaction.aqiOffset > 50) return false;
  _interaction = interaction;
  return saveAll();
}

bool Settings::setDigitMap(const uint8_t map[10]) {
  if (map == nullptr || !isPermutation10(map)) return false;
  memcpy(_digitMap, map, sizeof(_digitMap));
  _calibrated = true;
  return saveAll();
}

bool Settings::setBoardMap(const uint8_t map[kBoardCount]) {
  if (map == nullptr || !isPermutation8(map)) return false;
  memcpy(_boardMap, map, sizeof(_boardMap));
  return saveAll();
}

bool Settings::setPin(const char* pin) {
  if (!isSixDigits(pin)) return false;
  strlcpy(_pin, pin, sizeof(_pin));
  return saveAll();
}

bool Settings::setDeviceName(const char* name) {
  if (name == nullptr) return false;
  const size_t len = strlen(name);
  if (len > sizeof(_deviceName) - 1) return false;
  for (size_t i = 0; i < len; ++i) {
    const unsigned char c = static_cast<unsigned char>(name[i]);
    if (c < 0x20 || c > 0x7E) return false;
  }
  strlcpy(_deviceName, name, sizeof(_deviceName));
  return saveAll();
}

bool Settings::setCalibrated(bool value) {
  _calibrated = value;
  return saveAll();
}

void Settings::factoryReset() {
  if (_opened) {
    _prefs.clear();
    _prefs.end();
    _opened = false;
  }
}

void Settings::printSummary(Stream& out, bool includePin) const {
  char line[160];
  snprintf(line, sizeof(line), "[settings] ssid='%s' tz=%d min ntp='%s' calibrated=%d\n",
           _ssid, static_cast<int>(_tzOffsetMin), _ntp, _calibrated ? 1 : 0);
  out.print(line);
  if (includePin) {
    snprintf(line, sizeof(line), "[settings] BLE PIN=%s\n", _pin);
    out.print(line);
  }
}

bool Settings::isPermutation10(const uint8_t map[10]) {
  bool seen[10] = {false};
  for (uint8_t i = 0; i < 10; ++i) {
    if (map[i] >= 10 || seen[map[i]]) return false;
    seen[map[i]] = true;
  }
  return true;
}

bool Settings::isPermutation8(const uint8_t map[kBoardCount]) {
  bool seen[kBoardCount] = {false};
  for (uint8_t i = 0; i < kBoardCount; ++i) {
    if (map[i] >= kBoardCount || seen[map[i]]) return false;
    seen[map[i]] = true;
  }
  return true;
}

bool Settings::isSixDigits(const char* s) {
  if (s == nullptr || strlen(s) != 6) return false;
  for (uint8_t i = 0; i < 6; ++i) {
    if (s[i] < '0' || s[i] > '9') return false;
  }
  return true;
}
