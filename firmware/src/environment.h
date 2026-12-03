#pragma once

#include <Arduino.h>
#include <ArduinoJson.h>
#include <IPAddress.h>

#include "config.h"

struct EnvironmentData {
  bool available = false;
  bool valid = false;
  float tempC = 0.0f;
  float humidity = 0.0f;
  int aqi = 0; // 0 = clean, 99 = poor
  char city[40] = {0};
  uint32_t lastReadMs = 0;
};

class EnvironmentSensor {
public:
  void begin(bool enabled);
  void configure(bool enabled, uint16_t refreshMin = 30);
  void loop() {}

  const EnvironmentData& data() const { return _data; }
  bool available() const { return _data.available; }

private:
  static void taskEntry(void* arg);
  void taskLoop();
  bool resolveLocation();
  bool fetchWeather();
  bool getJson(const String& url, JsonDocument& doc);

  EnvironmentData _data;
  volatile bool _enabled = true;
  volatile uint16_t _refreshMin = 30;
  bool _locationResolved = false;
  float _latitude = 0.0f;
  float _longitude = 0.0f;
  char _city[40] = {0};
  IPAddress _lastIp;
  uint32_t _lastLocationAttempt = 0;
  uint32_t _lastWeatherAttempt = 0;
  TaskHandle_t _task = nullptr;
};
