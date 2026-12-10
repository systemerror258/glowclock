#include "command_router.h"

#include <cstdio>
#include <cstdlib>
#include <cstring>

#include "layout.h"
#include "led_codec.h"

using namespace glow;

namespace {

JsonObject okData(JsonDocument& doc, int id) {
  doc["id"] = id;
  doc["ok"] = true;
  return doc["data"].to<JsonObject>();
}

const char* safeString(const char* s) {
  return s == nullptr ? "" : s;
}

bool isSixDigits(const char* s) {
  if (s == nullptr || strlen(s) != 6) return false;
  for (uint8_t i = 0; i < 6; ++i) {
    if (s[i] < '0' || s[i] > '9') return false;
  }
  return true;
}

} // namespace

void CommandRouter::begin(Settings* settings, TimeKeeper* timekeeper, Display* display,
                          BleService* ble, EnvironmentSensor* environment, OtaService* ota) {
  _settings = settings;
  _time = timekeeper;
  _display = display;
  _ble = ble;
  _environment = environment;
  _ota = ota;
  resetAuth();
}

void CommandRouter::resetAuth() {
  _authenticated = false;
  _authFails = 0;
  _authLockUntil = 0;
}

void CommandRouter::sendDoc(JsonDocument& doc) {
  String output;
  serializeJson(doc, output);
  if (_fromSerial) Serial.println(output);
  if (_ble != nullptr) _ble->send(output);
}

void CommandRouter::sendOk(int id) {
  JsonDocument out;
  okData(out, id);
  sendDoc(out);
}

void CommandRouter::sendError(int id, const char* code, const char* message) {
  JsonDocument out;
  out["id"] = id;
  out["ok"] = false;
  out["error"] = code;
  if (message != nullptr && message[0] != '\0') out["message"] = message;
  sendDoc(out);
}

bool CommandRouter::requireAuth(int id) {
  if (_authenticated) return true;
  sendError(id, "auth_required", "Send auth with the 6-digit PIN first.");
  return false;
}

bool CommandRouter::parseHHMM(const char* text, uint16_t& minutes) const {
  if (text == nullptr || strlen(text) != 5 || text[2] != ':') return false;
  if (text[0] < '0' || text[0] > '9' || text[1] < '0' || text[1] > '9' ||
      text[3] < '0' || text[3] > '9' || text[4] < '0' || text[4] > '9') {
    return false;
  }
  const uint16_t h = static_cast<uint16_t>((text[0] - '0') * 10 + (text[1] - '0'));
  const uint16_t m = static_cast<uint16_t>((text[3] - '0') * 10 + (text[4] - '0'));
  if (h >= 24 || m >= 60) return false;
  minutes = static_cast<uint16_t>(h * 60 + m);
  return true;
}

void CommandRouter::handle(const String& line, bool fromSerial) {
  _fromSerial = fromSerial;

  JsonDocument doc;
  const DeserializationError error = deserializeJson(doc, line);
  if (error) {
    sendError(0, "bad_json", error.c_str());
    _fromSerial = false;
    return;
  }

  const int id = doc["id"] | 0;
  const char* cmd = doc["cmd"] | "";
  if (cmd == nullptr || cmd[0] == '\0') {
    sendError(id, "missing_cmd");
    _fromSerial = false;
    return;
  }

  if (strcmp(cmd, "hello") == 0) {
    JsonDocument out;
    JsonObject data = okData(out, id);
    data["name"] = _ble != nullptr ? _ble->deviceName() : "GlowClock";
    data["fw"] = kFwVersion;
    data["model"] = "GlowClock-8";
    data["board"] = kTargetBoard;
    data["layout"] = "HH_MM_SS";
    data["groups"] = kGroupCount;
    data["leds_per_board"] = kLedsPerBoard;
    data["auth_required"] = true;
    data["authenticated"] = _authenticated;
    data["paired"] = _settings->paired();
    data["pairing"] = _settings->pairingPending();
    data["first_boot"] = _settings->firstBoot();
    data["bonds"] = _ble != nullptr ? _ble->bondCount() : 0;
    data["uptime"] = static_cast<uint32_t>(millis() / 1000);
    sendDoc(out);
  } else if (strcmp(cmd, "pair.push") == 0) {
    if (_settings->paired()) {
      sendError(id, "already_paired", "This clock is already paired.");
    } else {
      const char* pin = doc["pin"] | "";
      if (!_settings->beginPairing(pin)) {
        sendError(id, "bad_pin", "PIN must be exactly 6 digits.");
      } else {
        JsonDocument out;
        JsonObject data = okData(out, id);
        data["pairing"] = true;
        data["expires_in"] = _settings->pairingRemainingSec();
        sendDoc(out);
      }
    }
  } else if (strcmp(cmd, "pair.status") == 0) {
    JsonDocument out;
    JsonObject data = okData(out, id);
    data["paired"] = _settings->paired();
    data["pairing"] = _settings->pairingPending();
    data["expires_in"] = _settings->pairingRemainingSec();
    sendDoc(out);
  } else if (strcmp(cmd, "auth") == 0) {
    if (_authenticated) {
      JsonDocument out;
      JsonObject data = okData(out, id);
      data["authenticated"] = true;
      sendDoc(out);
    } else if (!_settings->paired()) {
      sendError(id, "pair_required", "Push a PIN and touch the clock to pair.");
    } else if (static_cast<int32_t>(millis() - _authLockUntil) < 0) {
      sendError(id, "auth_locked", "Too many wrong PINs. Wait 30 seconds.");
    } else {
      const char* pin = doc["pin"] | "";
      if (isSixDigits(pin) && strcmp(pin, _settings->pin()) == 0) {
        _authenticated = true;
        _authFails = 0;
        JsonDocument out;
        JsonObject data = okData(out, id);
        data["authenticated"] = true;
        sendDoc(out);
      } else {
        ++_authFails;
        if (_authFails >= kAuthMaxFails) {
          _authFails = 0;
          _authLockUntil = millis() + kAuthLockMs;
          sendError(id, "auth_locked", "Too many wrong PINs. Wait 30 seconds.");
        } else {
          sendError(id, "auth_failed", "Wrong PIN.");
        }
      }
    }
  } else if (!requireAuth(id)) {
    // requireAuth already sent the error.
  } else if (strcmp(cmd, "status") == 0) {
    JsonDocument out;
    JsonObject data = okData(out, id);

    JsonObject wifi = data["wifi"].to<JsonObject>();
    wifi["connected"] = _time->wifiConnected();
    wifi["state"] = _time->wifiStateText();
    wifi["ssid"] = _time->ssid();
    wifi["ip"] = _time->ip();
    wifi["rssi"] = _time->rssi();

    JsonObject time = data["time"].to<JsonObject>();
    time["synced"] = _time->timeSynced();
    time["source"] = _time->timeSource();
    time["epoch"] = static_cast<uint32_t>(_time->utcNow());
    time["tz_offset_min"] = _settings->tzOffsetMin();
    time["sync_age_sec"] = _time->lastSyncAgeSec();

    struct tm local;
    if (_time->localTime(local)) {
      char buffer[32];
      strftime(buffer, sizeof(buffer), "%Y-%m-%d %H:%M:%S", &local);
      time["local"] = buffer;
    }

    JsonObject display = data["display"].to<JsonObject>();
    display["test"] = _display->testActive();
    display["night"] = _time->isNight(_settings->nightMode());
    display["layout"] = "HH_MM_SS";

    JsonObject env = data["env"].to<JsonObject>();
    if (_environment != nullptr) {
      const EnvironmentData& envData = _environment->data();
      env["available"] = envData.available;
      env["valid"] = envData.valid;
      env["temp_c"] = envData.tempC;
      env["humidity"] = envData.humidity;
      env["aqi"] = envData.aqi;
      env["city"] = envData.city;
    } else {
      env["available"] = false;
      env["valid"] = false;
    }

    data["heap_free"] = static_cast<uint32_t>(ESP.getFreeHeap());
    data["ble_bonds"] = _ble != nullptr ? _ble->bondCount() : 0;
    data["uptime"] = static_cast<uint32_t>(millis() / 1000);
    sendDoc(out);
  } else if (strcmp(cmd, "ota") == 0) {
    const char* url = doc["url"] | "";
    if (url[0] == '\0') {
      sendError(id, "bad_ota", "OTA url is required.");
    } else if (_ota == nullptr || _time == nullptr) {
      sendError(id, "ota_unavailable", "OTA is not available.");
    } else if (!_time->wifiConnected()) {
      sendError(id, "wifi_required", "Connect the clock to WiFi first.");
    } else if (_ota->busy()) {
      sendError(id, "ota_busy", "An OTA update is already running.");
    } else if (strlen(url) > 900) {
      sendError(id, "url_too_long", "OTA url is too long.");
    } else if (strncmp(url, "http://", 7) != 0 && strncmp(url, "https://", 8) != 0) {
      sendError(id, "bad_ota", "OTA url must be http(s).");
    } else if (!_ota->start(String(url))) {
      sendError(id, "ota_busy", "An OTA update is already running.");
    } else {
      JsonDocument out;
      JsonObject data = okData(out, id);
      data["state"] = "starting";
      sendDoc(out);
    }
  } else if (strcmp(cmd, "config.get") == 0) {
    JsonDocument out;
    JsonObject data = okData(out, id);
    data["ssid"] = _settings->wifiSsid();
    data["has_password"] = _settings->wifiPass()[0] != '\0';
    data["tz_offset_min"] = _settings->tzOffsetMin();
    data["ntp"] = _settings->ntpServer();
    data["device_name"] = _settings->deviceName();
    data["calibrated"] = _settings->calibrated();
    data["pin_set"] = true;

    JsonObject night = data["night"].to<JsonObject>();
    night["enabled"] = _settings->nightMode().enabled;
    char hhmm[6];
    snprintf(hhmm, sizeof(hhmm), "%02u:%02u", _settings->nightMode().startMin / 60,
             _settings->nightMode().startMin % 60);
    night["start"] = hhmm;
    snprintf(hhmm, sizeof(hhmm), "%02u:%02u", _settings->nightMode().endMin / 60,
             _settings->nightMode().endMin % 60);
    night["end"] = hhmm;

    JsonArray dmap = data["digit_map"].to<JsonArray>();
    for (uint8_t i = 0; i < 10; ++i) dmap.add(_settings->digitMap()[i]);

    JsonArray bmap = data["board_map"].to<JsonArray>();
    for (uint8_t i = 0; i < kBoardCount; ++i) bmap.add(_settings->boardMap()[i]);

    const InteractionSettings& interaction = _settings->interaction();
    data["touch_enabled"] = interaction.touchEnabled;
    data["touch_active_high"] = interaction.touchActiveHigh;
    data["long_press_ms"] = interaction.longPressMs;
    data["screen_timeout_sec"] = interaction.screenTimeoutSec;
    data["hourly_glitch"] = interaction.hourlyGlitch;
    data["glitch_duration_ms"] = interaction.glitchDurationMs;
    data["sensor_enabled"] = interaction.sensorEnabled;
    data["weather_refresh_min"] = interaction.weatherRefreshMin;
    data["temp_offset_c"] = interaction.tempOffset;
    data["humidity_offset"] = interaction.humidityOffset;
    data["aqi_offset"] = interaction.aqiOffset;

    sendDoc(out);
  } else if (strcmp(cmd, "config.set") == 0) {
    const bool hasTz = !doc["tz_offset_min"].isNull();
    int16_t tz = _settings->tzOffsetMin();
    if (hasTz) {
      if (!doc["tz_offset_min"].is<int>()) {
        sendError(id, "bad_tz", "tz_offset_min must be an integer number of minutes.");
        _fromSerial = false;
        return;
      }
      const int value = doc["tz_offset_min"].as<int>();
      if (value < -720 || value > 840) {
        sendError(id, "bad_tz", "tz_offset_min must be -720..840.");
        _fromSerial = false;
        return;
      }
      tz = static_cast<int16_t>(value);
    }

    const bool hasNtp = !doc["ntp"].isNull();
    const char* ntp = nullptr;
    if (hasNtp) {
      ntp = doc["ntp"] | "";
      const size_t len = strlen(ntp);
      if (len == 0 || len >= 64) {
        sendError(id, "bad_ntp", "ntp must be 1..63 characters.");
        _fromSerial = false;
        return;
      }
    }

    const bool hasNight = !doc["night"].isNull();
    bool nightEnabled = _settings->nightMode().enabled;
    uint16_t nightStart = _settings->nightMode().startMin;
    uint16_t nightEnd = _settings->nightMode().endMin;
    if (hasNight) {
      const JsonObjectConst night = doc["night"].as<JsonObjectConst>();
      if (night.isNull()) {
        sendError(id, "bad_night", "night must be an object.");
        _fromSerial = false;
        return;
      }
      if (!night["enabled"].isNull()) {
        if (!night["enabled"].is<bool>()) {
          sendError(id, "bad_night", "night.enabled must be boolean.");
          _fromSerial = false;
          return;
        }
        nightEnabled = night["enabled"].as<bool>();
      }
      if (!night["start"].isNull()) {
        if (!parseHHMM(night["start"] | "", nightStart)) {
          sendError(id, "bad_night", "night.start must be HH:MM.");
          _fromSerial = false;
          return;
        }
      }
      if (!night["end"].isNull()) {
        if (!parseHHMM(night["end"] | "", nightEnd)) {
          sendError(id, "bad_night", "night.end must be HH:MM.");
          _fromSerial = false;
          return;
        }
      }
    }

    const bool hasDmap = !doc["digit_map"].isNull();
    uint8_t dmap[10];
    memcpy(dmap, _settings->digitMap(), sizeof(dmap));
    if (hasDmap) {
      const JsonArrayConst arr = doc["digit_map"].as<JsonArrayConst>();
      if (arr.isNull() || arr.size() != 10) {
        sendError(id, "bad_digit_map", "digit_map must contain 10 unique values 0..9.");
        _fromSerial = false;
        return;
      }
      bool seen[10] = {false};
      uint8_t index = 0;
      for (JsonVariantConst value : arr) {
        if (!value.is<int>()) {
          sendError(id, "bad_digit_map", "digit_map values must be integers.");
          _fromSerial = false;
          return;
        }
        const int v = value.as<int>();
        if (v < 0 || v > 9 || seen[v]) {
          sendError(id, "bad_digit_map", "digit_map must contain 10 unique values 0..9.");
          _fromSerial = false;
          return;
        }
        seen[v] = true;
        dmap[index++] = static_cast<uint8_t>(v);
      }
    }

    const bool hasBmap = !doc["board_map"].isNull();
    uint8_t bmap[kBoardCount];
    memcpy(bmap, _settings->boardMap(), sizeof(bmap));
    if (hasBmap) {
      const JsonArrayConst arr = doc["board_map"].as<JsonArrayConst>();
      if (arr.isNull() || arr.size() != kBoardCount) {
        sendError(id, "bad_board_map", "board_map must contain 8 unique values 0..7.");
        _fromSerial = false;
        return;
      }
      bool seen[kBoardCount] = {false};
      uint8_t index = 0;
      for (JsonVariantConst value : arr) {
        if (!value.is<int>()) {
          sendError(id, "bad_board_map", "board_map values must be integers.");
          _fromSerial = false;
          return;
        }
        const int v = value.as<int>();
        if (v < 0 || v >= kBoardCount || seen[v]) {
          sendError(id, "bad_board_map", "board_map must contain 8 unique values 0..7.");
          _fromSerial = false;
          return;
        }
        seen[v] = true;
        bmap[index++] = static_cast<uint8_t>(v);
      }
    }

    const bool hasPin = !doc["pin"].isNull();
    const char* newPin = nullptr;
    if (hasPin) {
      newPin = doc["pin"] | "";
      if (!isSixDigits(newPin)) {
        sendError(id, "bad_pin", "pin must be exactly 6 digits.");
        _fromSerial = false;
        return;
      }
    }

    const bool hasName = !doc["device_name"].isNull();
    const char* newName = nullptr;
    if (hasName) {
      newName = doc["device_name"] | "";
      const size_t len = strlen(newName);
      if (len > 24) {
        sendError(id, "bad_name", "device_name must be at most 24 printable characters.");
        _fromSerial = false;
        return;
      }
      for (size_t i = 0; i < len; ++i) {
        const unsigned char c = static_cast<unsigned char>(newName[i]);
        if (c < 0x20 || c > 0x7E) {
          sendError(id, "bad_name", "device_name must be printable ASCII.");
          _fromSerial = false;
          return;
        }
      }
    }

    InteractionSettings interaction = _settings->interaction();
    const bool hasTouchEnabled = !doc["touch_enabled"].isNull();
    if (hasTouchEnabled) {
      if (!doc["touch_enabled"].is<bool>()) {
        sendError(id, "bad_touch", "touch_enabled must be boolean.");
        _fromSerial = false;
        return;
      }
      interaction.touchEnabled = doc["touch_enabled"].as<bool>();
    }

    const bool hasTouchActiveHigh = !doc["touch_active_high"].isNull();
    if (hasTouchActiveHigh) {
      if (!doc["touch_active_high"].is<bool>()) {
        sendError(id, "bad_touch", "touch_active_high must be boolean.");
        _fromSerial = false;
        return;
      }
      interaction.touchActiveHigh = doc["touch_active_high"].as<bool>();
    }

    const bool hasLongPress = !doc["long_press_ms"].isNull();
    if (hasLongPress) {
      if (!doc["long_press_ms"].is<int>() ||
          doc["long_press_ms"].as<int>() < 200 ||
          doc["long_press_ms"].as<int>() > 5000) {
        sendError(id, "bad_touch", "long_press_ms must be 200..5000.");
        _fromSerial = false;
        return;
      }
      interaction.longPressMs = static_cast<uint16_t>(doc["long_press_ms"].as<int>());
    }

    const bool hasScreenTimeout = !doc["screen_timeout_sec"].isNull();
    if (hasScreenTimeout) {
      if (!doc["screen_timeout_sec"].is<int>() ||
          doc["screen_timeout_sec"].as<int>() < 3 ||
          doc["screen_timeout_sec"].as<int>() > 300) {
        sendError(id, "bad_touch", "screen_timeout_sec must be 3..300.");
        _fromSerial = false;
        return;
      }
      interaction.screenTimeoutSec =
          static_cast<uint16_t>(doc["screen_timeout_sec"].as<int>());
    }

    const bool hasHourlyGlitch = !doc["hourly_glitch"].isNull();
    if (hasHourlyGlitch) {
      if (!doc["hourly_glitch"].is<bool>()) {
        sendError(id, "bad_glitch", "hourly_glitch must be boolean.");
        _fromSerial = false;
        return;
      }
      interaction.hourlyGlitch = doc["hourly_glitch"].as<bool>();
    }

    const bool hasGlitchDuration = !doc["glitch_duration_ms"].isNull();
    if (hasGlitchDuration) {
      if (!doc["glitch_duration_ms"].is<int>() ||
          doc["glitch_duration_ms"].as<int>() < 500 ||
          doc["glitch_duration_ms"].as<int>() > 10000) {
        sendError(id, "bad_glitch", "glitch_duration_ms must be 500..10000.");
        _fromSerial = false;
        return;
      }
      interaction.glitchDurationMs =
          static_cast<uint16_t>(doc["glitch_duration_ms"].as<int>());
    }

    const bool hasSensorEnabled = !doc["sensor_enabled"].isNull();
    if (hasSensorEnabled) {
      if (!doc["sensor_enabled"].is<bool>()) {
        sendError(id, "bad_sensor", "sensor_enabled must be boolean.");
        _fromSerial = false;
        return;
      }
      interaction.sensorEnabled = doc["sensor_enabled"].as<bool>();
    }

    const bool hasWeatherRefresh = !doc["weather_refresh_min"].isNull();
    if (hasWeatherRefresh) {
      if (!doc["weather_refresh_min"].is<int>() ||
          doc["weather_refresh_min"].as<int>() < 10 ||
          doc["weather_refresh_min"].as<int>() > 180) {
        sendError(id, "bad_sensor", "weather_refresh_min must be 10..180.");
        _fromSerial = false;
        return;
      }
      interaction.weatherRefreshMin =
          static_cast<uint16_t>(doc["weather_refresh_min"].as<int>());
    }

    const bool hasTempOffset = !doc["temp_offset_c"].isNull();
    if (hasTempOffset) {
      if (!doc["temp_offset_c"].is<int>() ||
          doc["temp_offset_c"].as<int>() < -20 ||
          doc["temp_offset_c"].as<int>() > 20) {
        sendError(id, "bad_sensor", "temp_offset_c must be -20..20.");
        _fromSerial = false;
        return;
      }
      interaction.tempOffset = static_cast<int8_t>(doc["temp_offset_c"].as<int>());
    }

    const bool hasHumidityOffset = !doc["humidity_offset"].isNull();
    if (hasHumidityOffset) {
      if (!doc["humidity_offset"].is<int>() ||
          doc["humidity_offset"].as<int>() < -30 ||
          doc["humidity_offset"].as<int>() > 30) {
        sendError(id, "bad_sensor", "humidity_offset must be -30..30.");
        _fromSerial = false;
        return;
      }
      interaction.humidityOffset = static_cast<int8_t>(doc["humidity_offset"].as<int>());
    }

    const bool hasAqiOffset = !doc["aqi_offset"].isNull();
    if (hasAqiOffset) {
      if (!doc["aqi_offset"].is<int>() ||
          doc["aqi_offset"].as<int>() < -50 ||
          doc["aqi_offset"].as<int>() > 50) {
        sendError(id, "bad_sensor", "aqi_offset must be -50..50.");
        _fromSerial = false;
        return;
      }
      interaction.aqiOffset = static_cast<int8_t>(doc["aqi_offset"].as<int>());
    }

    bool appliedOk = true;
    if (hasTz) appliedOk = appliedOk && _settings->setTzOffset(tz);
    if (hasNtp) appliedOk = appliedOk && _settings->setNtpServer(ntp);
    if (hasNight) appliedOk = appliedOk && _settings->setNightMode(nightEnabled, nightStart, nightEnd);
    if (hasDmap) appliedOk = appliedOk && _settings->setDigitMap(dmap);
    if (hasBmap) appliedOk = appliedOk && _settings->setBoardMap(bmap);
    if (hasPin) appliedOk = appliedOk && _settings->setPin(newPin);
    if (hasName) appliedOk = appliedOk && _settings->setDeviceName(newName);
    if (hasTouchEnabled || hasTouchActiveHigh || hasLongPress || hasScreenTimeout ||
        hasHourlyGlitch || hasGlitchDuration || hasSensorEnabled ||
        hasTempOffset || hasHumidityOffset || hasAqiOffset || hasWeatherRefresh) {
      appliedOk = appliedOk && _settings->setInteraction(interaction);
    }

    if (!appliedOk) {
      sendError(id, "save_failed", "NVS write failed.");
      _fromSerial = false;
      return;
    }

    // Apply display maps immediately; otherwise calibration would need a reboot.
    if (hasDmap) _display->setDigitMap(_settings->digitMap());
    if (hasBmap) _display->setBoardMap(_settings->boardMap());
    if (hasNtp && _time->wifiConnected()) _time->requestSync();
    if (hasPin && _ble != nullptr) {
      _ble->setPasskey(static_cast<uint32_t>(strtoul(newPin, nullptr, 10)));
    }

    JsonDocument out;
    JsonObject data = okData(out, id);
    JsonArray applied = data["applied"].to<JsonArray>();
    if (hasTz) applied.add("tz_offset_min");
    if (hasNtp) applied.add("ntp");
    if (hasNight) applied.add("night");
    if (hasDmap) applied.add("digit_map");
    if (hasBmap) applied.add("board_map");
    if (hasPin) applied.add("pin");
    if (hasName) applied.add("device_name");
    if (hasTouchEnabled) applied.add("touch_enabled");
    if (hasTouchActiveHigh) applied.add("touch_active_high");
    if (hasLongPress) applied.add("long_press_ms");
    if (hasScreenTimeout) applied.add("screen_timeout_sec");
    if (hasHourlyGlitch) applied.add("hourly_glitch");
    if (hasGlitchDuration) applied.add("glitch_duration_ms");
    if (hasSensorEnabled) applied.add("sensor_enabled");
    if (hasWeatherRefresh) applied.add("weather_refresh_min");
    if (hasTempOffset) applied.add("temp_offset_c");
    if (hasHumidityOffset) applied.add("humidity_offset");
    if (hasAqiOffset) applied.add("aqi_offset");
    data["calibrated"] = _settings->calibrated();
    sendDoc(out);
  } else if (strcmp(cmd, "wifi.set") == 0) {
    const char* ssid = doc["ssid"] | "";
    const char* pass = doc["pass"] | "";
    if (strlen(ssid) == 0 || strlen(ssid) > 32 || strlen(pass) > 64) {
      sendError(id, "bad_wifi", "ssid must be 1..32 and password at most 64 characters.");
    } else if (!_settings->saveWifi(ssid, pass)) {
      sendError(id, "save_failed", "Could not save WiFi credentials.");
    } else {
      _time->connectWifi(ssid, pass);
      JsonDocument out;
      JsonObject data = okData(out, id);
      data["connecting"] = true;
      data["ssid"] = ssid;
      sendDoc(out);
    }
  } else if (strcmp(cmd, "wifi.scan") == 0) {
    WifiScanItem items[16];
    const int count = _time->scanNetworks(items, 16);
    if (count < 0) {
      sendError(id, "scan_failed", "WiFi scan failed.");
    } else {
      JsonDocument eventDoc;
      eventDoc["event"] = "wifi.scan";
      JsonArray networks = eventDoc["networks"].to<JsonArray>();
      for (int i = 0; i < count; ++i) {
        JsonObject item = networks.add<JsonObject>();
        item["ssid"] = items[i].ssid;
        item["rssi"] = items[i].rssi;
        item["secure"] = items[i].secure;
      }
      sendDoc(eventDoc);

      JsonDocument out;
      JsonObject data = okData(out, id);
      data["count"] = count;
      sendDoc(out);
    }
  } else if (strcmp(cmd, "wifi.forget") == 0) {
    _settings->clearWifi();
    _time->forgetWifi();
    sendOk(id);
  } else if (strcmp(cmd, "time.set") == 0) {
    const uint32_t epoch = doc["epoch"] | 0;
    if (epoch < static_cast<uint32_t>(kMinValidEpoch)) {
      sendError(id, "bad_epoch", "epoch must be a Unix timestamp after 2023-11-14.");
    } else {
      _time->setManualTime(static_cast<time_t>(epoch));
      JsonDocument out;
      JsonObject data = okData(out, id);
      data["epoch"] = epoch;
      data["source"] = "manual";
      sendDoc(out);
    }
  } else if (strcmp(cmd, "time.sync") == 0) {
    if (!_time->wifiConnected()) {
      sendError(id, "wifi_offline", "Connect WiFi before requesting NTP sync.");
    } else {
      _time->requestSync();
      JsonDocument out;
      JsonObject data = okData(out, id);
      data["syncing"] = true;
      sendDoc(out);
    }
  } else if (strcmp(cmd, "display.test") == 0) {
    const char* pattern = doc["pattern"] | "";
    const char* mode = doc["mode"] | "";
    if (strcmp(mode, "cycle") == 0) {
      _display->startCycleTest();
      sendOk(id);
    } else {
      uint8_t groups[kGroupCount];
      if (strlen(pattern) != kGroupCount || !layout::parsePattern(pattern, groups)) {
        sendError(id, "bad_pattern", "pattern must be exactly 8 chars: 0-9 or _.");
      } else {
        _display->showTestPattern(pattern);
        sendOk(id);
      }
    }
  } else if (strcmp(cmd, "display.normal") == 0) {
    _display->stopTest();
    sendOk(id);
  } else if (strcmp(cmd, "display.led") == 0) {
    const int index = doc["index"] | -1;
    if (index < 0 || index >= kLedsPerBoard) {
      sendError(id, "bad_led", "index must be 0..9.");
    } else {
      _display->showAllLed(static_cast<uint8_t>(index));
      sendOk(id);
    }
  } else if (strcmp(cmd, "display.board") == 0) {
    const int board = doc["board"] | -1;
    const int ledIndex = doc["led"] | -1;
    if (board < 0 || board >= kBoardCount || ledIndex < 0 || ledIndex >= kLedsPerBoard) {
      sendError(id, "bad_board", "board must be 0..7 and led must be 0..9.");
    } else {
      _display->showBoardLed(static_cast<uint8_t>(board), static_cast<uint8_t>(ledIndex));
      sendOk(id);
    }
  } else if (strcmp(cmd, "ble.clear_bonds") == 0) {
    const int before = _ble != nullptr ? _ble->bondCount() : 0;
    if (_ble != nullptr) _ble->clearBonds();
    _settings->clearPairing();
    JsonDocument out;
    JsonObject data = okData(out, id);
    data["before"] = before;
    data["after"] = _ble != nullptr ? _ble->bondCount() : 0;
    data["paired"] = false;
    sendDoc(out);
  } else if (strcmp(cmd, "help") == 0) {
    JsonDocument out;
    JsonObject data = okData(out, id);
    JsonArray commands = data["commands"].to<JsonArray>();
    const char* list[] = {"hello",          "pair.push",   "pair.status",   "auth",
                          "status",         "config.get",
                          "config.set",     "wifi.scan",   "wifi.set",      "wifi.forget",
                          "time.set",       "time.sync",   "display.test",  "display.normal",
                          "display.led",    "display.board", "ble.clear_bonds", "ota", "reboot", "factory"};
    for (const char* item : list) commands.add(item);
    sendDoc(out);
  } else if (strcmp(cmd, "reboot") == 0) {
    sendOk(id);
    if (_ble != nullptr) _ble->flush(800);
    delay(200);
    ESP.restart();
  } else if (strcmp(cmd, "factory") == 0) {
    sendOk(id);
    if (_ble != nullptr) _ble->flush(800);
    delay(200);
    _settings->factoryReset();
    delay(100);
    ESP.restart();
  } else {
    sendError(id, "unknown_cmd", cmd);
  }

  _fromSerial = false;
}

void CommandRouter::sendWifiEvent() {
  JsonDocument out;
  out["event"] = "wifi";
  out["connected"] = _time->wifiConnected();
  out["state"] = _time->wifiStateText();
  out["ssid"] = _time->ssid();
  out["ip"] = _time->ip();
  out["rssi"] = _time->rssi();
  sendDoc(out);
}

void CommandRouter::sendTimeEvent() {
  JsonDocument out;
  out["event"] = "time";
  out["synced"] = _time->timeSynced();
  out["state"] = _time->timeSynced() ? "synced" : "lost";
  out["source"] = _time->timeSource();
  out["epoch"] = static_cast<uint32_t>(_time->utcNow());

  struct tm local;
  if (_time->localTime(local)) {
    char buffer[32];
    strftime(buffer, sizeof(buffer), "%Y-%m-%d %H:%M:%S", &local);
    out["local"] = buffer;
  }
  sendDoc(out);
}

void CommandRouter::loop() {
  if (_time == nullptr || _ble == nullptr) return;

  const bool wifiConnected = _time->wifiConnected();
  const String wifiState = _time->wifiStateText();
  const bool timeSynced = _time->timeSynced();

  if (_ble->connected()) {
    if (wifiConnected != _lastWifiConnected || wifiState != _lastWifiState) {
      sendWifiEvent();
    }
    if (timeSynced != _lastTimeSynced) sendTimeEvent();
  }
  _lastWifiConnected = wifiConnected;
  _lastWifiState = wifiState;
  _lastTimeSynced = timeSynced;
}
