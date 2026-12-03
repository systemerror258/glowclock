#include "environment.h"

#include <HTTPClient.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>

using namespace glow;

namespace {
constexpr char kUserAgent[] = "GlowClock/1.6.0";
}

void EnvironmentSensor::begin(bool enabled) {
  _enabled = enabled;
  _data.available = enabled;
  _data.valid = false;
  _lastLocationAttempt = 0;
  _lastWeatherAttempt = 0;
  Serial.println("[WX] weather service ready (IP geolocation + Open-Meteo)");

  // TLS + HTTPClient + ArduinoJson need more stack than loopTask normally has.
  if (xTaskCreatePinnedToCore(taskEntry, "weather", 16384, this, 1, &_task, 0) != pdPASS) {
    Serial.println("[WX] weather task creation failed");
    _task = nullptr;
  }
}

void EnvironmentSensor::configure(bool enabled, uint16_t refreshMin) {
  _refreshMin = refreshMin < 10 ? 10 : refreshMin;
  if (_enabled == enabled) return;
  _enabled = enabled;
  _data.available = enabled;
  if (!enabled) {
    _data.valid = false;
    return;
  }
  _lastLocationAttempt = 0;
  _lastWeatherAttempt = 0;
}

void EnvironmentSensor::taskEntry(void* arg) {
  static_cast<EnvironmentSensor*>(arg)->taskLoop();
}

void EnvironmentSensor::taskLoop() {
  // Let WiFi/BLE settle after power-on before starting TLS.
  vTaskDelay(pdMS_TO_TICKS(5000));

  for (;;) {
    if (!_enabled) {
      vTaskDelay(pdMS_TO_TICKS(1000));
      continue;
    }
    if (WiFi.status() != WL_CONNECTED) {
      vTaskDelay(pdMS_TO_TICKS(2000));
      continue;
    }

    const IPAddress currentIp = WiFi.localIP();
    if (currentIp != _lastIp) {
      _lastIp = currentIp;
      _locationResolved = false;
      _data.valid = false;
      _lastLocationAttempt = 0;
      _lastWeatherAttempt = 0;
    }

    const uint32_t now = millis();
    if (!_locationResolved) {
      if (_lastLocationAttempt == 0 || (now - _lastLocationAttempt) > 60000) {
        resolveLocation();
      }
      vTaskDelay(pdMS_TO_TICKS(1000));
      continue;
    }

    const uint32_t interval = static_cast<uint32_t>(_refreshMin) * 60000UL;
    if (_lastWeatherAttempt == 0 || (now - _lastWeatherAttempt) > interval) {
      fetchWeather();
    }
    vTaskDelay(pdMS_TO_TICKS(1000));
  }
}

bool EnvironmentSensor::getJson(const String& url, JsonDocument& doc) {
  HTTPClient http;
  http.setTimeout(10000);
  http.setUserAgent(kUserAgent);
  http.setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);

  bool ok = false;
  if (url.startsWith("https://")) {
    WiFiClientSecure client;
    client.setInsecure();
    if (http.begin(client, url)) {
      const int code = http.GET();
      if (code == HTTP_CODE_OK) {
        ok = deserializeJson(doc, http.getString()) == DeserializationError::Ok;
      } else {
        Serial.printf("[WX] HTTP %d for %s\n", code, url.c_str());
      }
    }
  } else {
    WiFiClient client;
    if (http.begin(client, url)) {
      const int code = http.GET();
      if (code == HTTP_CODE_OK) {
        ok = deserializeJson(doc, http.getString()) == DeserializationError::Ok;
      } else {
        Serial.printf("[WX] HTTP %d for %s\n", code, url.c_str());
      }
    }
  }
  http.end();
  return ok;
}

bool EnvironmentSensor::resolveLocation() {
  _lastLocationAttempt = millis();

  JsonDocument doc;
  if (getJson("https://ipwho.is/", doc)) {
    const bool success = doc["success"] | false;
    const float lat = doc["latitude"] | 999.0f;
    const float lon = doc["longitude"] | 999.0f;
    if (success && lat >= -90.0f && lat <= 90.0f && lon >= -180.0f && lon <= 180.0f) {
      _latitude = lat;
      _longitude = lon;
      strlcpy(_city, doc["city"] | "", sizeof(_city));
      _locationResolved = true;
      Serial.printf("[WX] location %s (%.4f, %.4f)\n", _city, _latitude, _longitude);
      return true;
    }
  }

  JsonDocument fallback;
  if (getJson("http://ip-api.com/json/?fields=status,country,city,lat,lon", fallback)) {
    const char* status = fallback["status"] | "";
    const float lat = fallback["lat"] | 999.0f;
    const float lon = fallback["lon"] | 999.0f;
    if (strcmp(status, "success") == 0 && lat >= -90.0f && lat <= 90.0f &&
        lon >= -180.0f && lon <= 180.0f) {
      _latitude = lat;
      _longitude = lon;
      strlcpy(_city, fallback["city"] | "", sizeof(_city));
      _locationResolved = true;
      Serial.printf("[WX] location fallback %s (%.4f, %.4f)\n", _city, _latitude, _longitude);
      return true;
    }
  }

  Serial.println("[WX] location lookup failed");
  return false;
}

bool EnvironmentSensor::fetchWeather() {
  _lastWeatherAttempt = millis();

  char url[256];
  snprintf(url, sizeof(url),
           "https://api.open-meteo.com/v1/forecast?latitude=%.4f&longitude=%.4f"
           "&current=temperature_2m,relative_humidity_2m,weather_code&timezone=auto",
           _latitude, _longitude);

  JsonDocument weather;
  if (!getJson(url, weather)) {
    Serial.println("[WX] weather fetch failed");
    return false;
  }

  JsonObject current = weather["current"].as<JsonObject>();
  if (current.isNull() || !current["temperature_2m"].is<float>()) {
    Serial.println("[WX] weather payload missing current.temperature_2m");
    return false;
  }

  _data.tempC = current["temperature_2m"] | 0.0f;
  _data.humidity = current["relative_humidity_2m"] | 0.0f;
  _data.aqi = 0;
  _data.available = true;
  _data.valid = true;
  strlcpy(_data.city, _city, sizeof(_data.city));
  _data.lastReadMs = millis();

  snprintf(url, sizeof(url),
           "https://air-quality-api.open-meteo.com/v1/air-quality?latitude=%.4f&longitude=%.4f"
           "&current=us_aqi,european_aqi,pm2_5",
           _latitude, _longitude);
  JsonDocument air;
  if (getJson(url, air)) {
    JsonObject airCurrent = air["current"].as<JsonObject>();
    if (!airCurrent.isNull()) {
      int aqi = 0;
      if (airCurrent["european_aqi"].is<int>()) {
        aqi = airCurrent["european_aqi"] | 0;
      } else if (airCurrent["us_aqi"].is<int>()) {
        aqi = ((airCurrent["us_aqi"] | 0) * 99 + 250) / 500;
      } else if (airCurrent["pm2_5"].is<float>()) {
        aqi = static_cast<int>((airCurrent["pm2_5"] | 0.0f) * 4.0f + 0.5f);
      }
      _data.aqi = constrain(aqi, 0, 99);
    }
  } else {
    Serial.println("[WX] air quality fetch failed");
  }

  Serial.printf("[WX] %.1f C, %.0f%%, AQI %d, %s\n",
                _data.tempC, _data.humidity, _data.aqi, _data.city);
  return true;
}
