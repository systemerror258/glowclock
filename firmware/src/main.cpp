#include <Arduino.h>

#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string.h>

#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>

#include <esp_system.h>

#include "ble_service.h"
#include "command_router.h"
#include "config.h"
#include "display.h"
#include "environment.h"
#include "layout.h"
#include "ota_service.h"
#include "settings.h"
#include "timekeeper.h"
#include "touch_button.h"

using namespace glow;

namespace {

struct CommandMessage {
  char line[kRxLineMax + 1];
};

Settings settings;
Display display;
TimeKeeper timekeeper;
EnvironmentSensor environment;
TouchButton touchButton;
BleService ble;
CommandRouter router;
OtaService ota;

QueueHandle_t commandQueue = nullptr;
String serialLine;
bool pinShowActive = false;
uint32_t pinShowUntil = 0;
bool pinRevealUntilAuth = false;

enum class ScreenMode : uint8_t { Time = 0, Date, Sensor };
ScreenMode screenMode = ScreenMode::Time;
uint32_t screenDeadline = 0;
uint32_t glitchUntil = 0;
uint32_t glitchFrameAt = 0;
uint32_t lastGlitchHourKey = 0;

String makeDeviceName() {
  if (settings.deviceName()[0] != '\0') return String(settings.deviceName());

  const uint64_t mac = ESP.getEfuseMac();
  char name[32];
  snprintf(name, sizeof(name), "%s%04X", kDevicePrefix,
           static_cast<unsigned>(mac & 0xFFFF));
  return String(name);
}

void applyDisplayConfig() {
  display.setDigitMap(settings.digitMap());
  display.setBoardMap(settings.boardMap());
}

void onBleLine(const String& line) {
  if (commandQueue == nullptr) return;

  CommandMessage message;
  strlcpy(message.line, line.c_str(), sizeof(message.line));
  xQueueSend(commandQueue, &message, 0);
}

void processBleQueue() {
  if (commandQueue == nullptr) return;

  CommandMessage message;
  while (xQueueReceive(commandQueue, &message, 0) == pdTRUE) {
    router.handle(String(message.line), false);
  }
}

void pollSerial() {
  while (Serial.available() > 0) {
    const int value = Serial.read();
    if (value < 0) break;
    const char c = static_cast<char>(value);

    if (c == '\n' || c == '\r') {
      serialLine.trim();
      if (serialLine.length() > 0) {
        if (serialLine == "pin") {
          Serial.printf("PIN=%s\n", settings.pin());
        } else if (serialLine == "reboot") {
          Serial.println("rebooting");
          delay(100);
          ESP.restart();
        } else if (serialLine == "factory") {
          Serial.println("factory reset, restarting");
          ble.clearBonds();
          settings.factoryReset();
          delay(100);
          ESP.restart();
        } else if (serialLine == "bleclear") {
          const int before = ble.bondCount();
          ble.clearBonds();
          Serial.printf("BLE bonds cleared: %d -> %d\n", before, ble.bondCount());
        } else if (serialLine == "bleinfo") {
          Serial.printf("BLE bonds: %d\n", ble.bondCount());
        } else if (serialLine == "wifioff") {
          timekeeper.stopWifiForTest();
          Serial.println("WiFi off (diagnostic)");
        } else if (serialLine == "wifion") {
          timekeeper.restartSavedWifi();
          Serial.println("WiFi restart requested");
        } else if (serialLine == "help") {
          Serial.println("Serial: pin | bleinfo | bleclear | wifioff | wifion | reboot | factory | help | <JSON command>");
          Serial.println("Example: {\"cmd\":\"auth\",\"pin\":\"123456\"}");
        } else {
          router.handle(serialLine, true);
        }
      }
      serialLine = "";
    } else if (c == '\t' || (c >= 0x20 && c <= 0x7E)) {
      if (serialLine.length() < kRxLineMax) serialLine += c;
    }
  }
}

int clamp99(int value) {
  if (value < 0) return 0;
  if (value > 99) return 99;
  return value;
}

void startGlitch(uint16_t durationMs) {
  const uint16_t duration = durationMs < 500 ? 500 : durationMs;
  glitchUntil = millis() + duration;
  glitchFrameAt = 0;
  screenMode = ScreenMode::Time;
  screenDeadline = 0;
  Serial.printf("[UI] glitch %u ms\n", duration);
}

void cycleScreen() {
  if (glitchUntil != 0) return;

  switch (screenMode) {
    case ScreenMode::Time: screenMode = ScreenMode::Date; break;
    case ScreenMode::Date: screenMode = ScreenMode::Sensor; break;
    case ScreenMode::Sensor: screenMode = ScreenMode::Time; break;
  }
  screenDeadline = millis() +
      static_cast<uint32_t>(settings.interaction().screenTimeoutSec) * 1000UL;
  Serial.printf("[UI] screen mode=%u\n", static_cast<unsigned>(screenMode));
}

void handleTouch() {
  const TouchEvent event = touchButton.loop();
  if (pinRevealUntilAuth && !settings.pairingPending()) return;
  if (event == TouchEvent::Click) {
    if (settings.pairingPending()) {
      const char* pin = settings.pendingPin();
      if (settings.confirmPairing()) {
        ble.setPasskey(static_cast<uint32_t>(strtoul(pin, nullptr, 10)));
        pinShowActive = false;
        Serial.printf("[PAIR] confirmed PIN=%s\n", pin);
        if (ble.connected()) ble.send("{\"event\":\"paired\"}");
      } else {
        Serial.println("[PAIR] confirm failed");
      }
      return;
    }
    cycleScreen();
  } else if (event == TouchEvent::LongPress) {
    startGlitch(settings.interaction().glitchDurationMs);
  }
}

void updateScreenAutomation() {
  const uint32_t now = millis();

  if (glitchUntil != 0 && static_cast<int32_t>(now - glitchUntil) >= 0) {
    glitchUntil = 0;
    screenMode = ScreenMode::Time;
    screenDeadline = 0;
    display.blank();
  }

  if (screenMode != ScreenMode::Time && screenDeadline != 0 &&
      static_cast<int32_t>(now - screenDeadline) >= 0) {
    screenMode = ScreenMode::Time;
    screenDeadline = 0;
  }

  if (!timekeeper.timeSynced() || !settings.interaction().hourlyGlitch) return;

  struct tm local;
  if (!timekeeper.localTime(local)) return;

  const uint32_t hourKey = static_cast<uint32_t>(timekeeper.utcNow() / 3600);
  if (local.tm_min == 0 && local.tm_sec < 3 && hourKey != lastGlitchHourKey) {
    lastGlitchHourKey = hourKey;
    startGlitch(settings.interaction().glitchDurationMs);
  }
}

void showDateScreen() {
  struct tm local;
  if (!timekeeper.localTime(local)) {
    display.blank();
    return;
  }

  const int year = (local.tm_year + 1900) % 100;
  const int month = local.tm_mon + 1;
  const int day = local.tm_mday;
  uint8_t groups[kGroupCount] = {
      static_cast<uint8_t>(year / 10),
      static_cast<uint8_t>(year % 10),
      kBlank,
      static_cast<uint8_t>(month / 10),
      static_cast<uint8_t>(month % 10),
      kBlank,
      static_cast<uint8_t>(day / 10),
      static_cast<uint8_t>(day % 10),
  };
  display.showGroups(groups);
}

void showSensorScreen() {
  const EnvironmentData& data = environment.data();
  if (!data.available || !data.valid) {
    display.blank();
    return;
  }

  const InteractionSettings& interaction = settings.interaction();
  const int temp = clamp99(static_cast<int>(lroundf(data.tempC + interaction.tempOffset)));
  const int humidity = clamp99(static_cast<int>(lroundf(data.humidity + interaction.humidityOffset)));
  const int aqi = clamp99(data.aqi + interaction.aqiOffset);

  uint8_t groups[kGroupCount] = {
      static_cast<uint8_t>(temp / 10),
      static_cast<uint8_t>(temp % 10),
      kBlank,
      static_cast<uint8_t>(humidity / 10),
      static_cast<uint8_t>(humidity % 10),
      kBlank,
      static_cast<uint8_t>(aqi / 10),
      static_cast<uint8_t>(aqi % 10),
  };
  display.showGroups(groups);
}

void updateDisplay() {
  if (display.testActive()) return;

  auto showPin = [](const char* pin) {
    // 8 groups: blank, six digits, blank.  The hardware has digit layers
    // 0-9 only, so the requested leading/trailing "-" is represented by the
    // two end groups being dark.
    uint8_t groups[kGroupCount] = {kBlank, kBlank, kBlank, kBlank,
                                   kBlank, kBlank, kBlank, kBlank};
    for (uint8_t i = 0; i < 6; ++i) {
      groups[i + 1] = static_cast<uint8_t>(pin[i] - '0');
    }
    display.showGroups(groups);
  };

  if (settings.pairingPending()) {
    showPin(settings.pendingPin());
    return;
  }

  if (pinRevealUntilAuth) {
    if (router.isAuthenticated()) {
      pinRevealUntilAuth = false;
      pinShowActive = false;
      pinShowUntil = 0;
    } else {
      // Boot-time touch long-press recovery: keep the current PIN visible
      // until an App or serial client successfully authenticates.
      showPin(settings.pin());
      return;
    }
  }

  if (!settings.paired()) {
    pinShowActive = true;
    pinShowUntil = 0;
  }

  if (pinShowActive) {
    // pinShowUntil == 0 means "keep showing until the first successful pairing".
    if (settings.paired() && pinShowUntil == 0) {
      pinShowActive = false;
    } else if (pinShowUntil == 0 ||
               static_cast<int32_t>(millis() - pinShowUntil) < 0) {
      showPin(settings.pin());
      return;
    } else {
      pinShowActive = false;
      display.blank();
    }
  }

  if (glitchUntil != 0) {
    const uint32_t now = millis();
    if (static_cast<int32_t>(now - glitchUntil) >= 0) {
      glitchUntil = 0;
      screenMode = ScreenMode::Time;
      screenDeadline = 0;
      display.blank();
      return;
    }

    if (glitchFrameAt == 0 || (now - glitchFrameAt) >= 60) {
      glitchFrameAt = now;
      uint8_t groups[kGroupCount];
      const uint32_t mode = esp_random() % 12;
      if (mode == 0) {
        const uint8_t value = static_cast<uint8_t>(esp_random() % 10);
        for (uint8_t i = 0; i < kGroupCount; ++i) groups[i] = value;
      } else if (mode == 1) {
        for (uint8_t i = 0; i < kGroupCount; ++i) groups[i] = kBlank;
      } else {
        for (uint8_t i = 0; i < kGroupCount; ++i) {
          const uint32_t roll = esp_random() % 12;
          groups[i] = roll < 2 ? kBlank : static_cast<uint8_t>((roll - 2) % 10);
        }
      }
      display.showGroups(groups);
    }
    return;
  }

  if (screenMode == ScreenMode::Sensor) {
    showSensorScreen();
    return;
  }

  if (!timekeeper.timeSynced()) {
    display.blank();
    return;
  }

  if (screenMode == ScreenMode::Date) {
    showDateScreen();
    return;
  }
  if (screenMode == ScreenMode::Time && timekeeper.isNight(settings.nightMode())) {
    display.blank();
    return;
  }

  struct tm local;
  if (!timekeeper.localTime(local)) {
    display.blank();
    return;
  }

  uint8_t groups[kGroupCount];
  layout::buildTimeGroups(local.tm_hour, local.tm_min, local.tm_sec, groups);
  display.showGroups(groups);
}

void applyInteractionSettings() {
  const InteractionSettings& interaction = settings.interaction();
  // Pairing confirmation must work even if normal touch interaction is disabled.
  touchButton.configure(interaction.touchEnabled || settings.pairingPending(),
                        interaction.touchActiveHigh, interaction.longPressMs);
  environment.configure(interaction.sensorEnabled, interaction.weatherRefreshMin);
}

void updateStatusLed() {
  if (kStatusLedType == kStatusLedNone) return;

  static uint32_t lastUpdate = 0;
  static int lastMode = -1;
  const uint32_t now = millis();

  // 1 = provisioning, 2 = WiFi connected but no time, 3 = synced
  int mode = 1;
  if (timekeeper.timeSynced()) {
    mode = 3;
  } else if (timekeeper.wifiConnected()) {
    mode = 2;
  }

  if (mode == lastMode && (now - lastUpdate) < 100) return;
  lastUpdate = now;
  lastMode = mode;

  if (kStatusLedType == kStatusLedRgb) {
    uint8_t red = 0;
    uint8_t green = 0;
    uint8_t blue = 0;
    if (mode == 1) {
      if ((now % 2000) < 100) {
        red = 24;
        green = 8;
      }
    } else if (mode == 2) {
      if ((now % 1000) < 500) blue = 32;
    } else {
      green = 20;
      blue = 6;
    }
    neopixelWrite(kPinStatusLed, red, green, blue);
    return;
  }

  bool on = false;
  if (mode == 3) {
    on = true;
  } else if (mode == 2) {
    on = (now % 1000) < 500;
  } else {
    on = (now % 2000) < 100;
  }
  const uint8_t level = kStatusLedActiveHigh ? (on ? HIGH : LOW) : (on ? LOW : HIGH);
  digitalWrite(kPinStatusLed, level);
}

void factoryResetOnBootHold() {
  pinMode(kPinBoot, INPUT_PULLUP);
  if (digitalRead(kPinBoot) != LOW) return;

  const uint32_t start = millis();
  while (digitalRead(kPinBoot) == LOW && (millis() - start) < kFactoryResetHoldMs) {
    delay(10);
  }
  if (digitalRead(kPinBoot) == LOW) {
    Serial.println("[boot] BOOT held: erasing settings");
    settings.factoryReset();
    delay(200);
    ESP.restart();
  }
}

} // namespace

void setup() {
  Serial.begin(kSerialBaud);
  delay(200);

  if (kStatusLedType == kStatusLedGpio) {
    pinMode(kPinStatusLed, OUTPUT);
    digitalWrite(kPinStatusLed, kStatusLedActiveHigh ? LOW : HIGH);
  } else if (kStatusLedType == kStatusLedRgb) {
    neopixelWrite(kPinStatusLed, 0, 0, 0);
  }

  settings.begin();
  factoryResetOnBootHold();
  const bool showVersionPin = settings.firmwareVersionChanged();

  Serial.println();
  Serial.println("==============================================");
  Serial.printf(" %s %s\n", kFwName, kFwVersion);
  Serial.printf("[boot] reset_reason=%d free_heap=%u\n",
                static_cast<int>(esp_reset_reason()),
                static_cast<unsigned>(ESP.getFreeHeap()));
  Serial.println(" 8 x LED_UNIT / 74HC595 / HH_MM_SS");
  Serial.println("==============================================");

  display.begin();
  applyDisplayConfig();
  display.blank();

  const InteractionSettings& interaction = settings.interaction();
  environment.begin(interaction.sensorEnabled);
  touchButton.begin(interaction.touchEnabled, interaction.touchActiveHigh,
                    interaction.longPressMs);

  // Recovery: hold the touch key while powering on for 1.5 s.  The clock then
  // keeps showing the current PIN until an App/serial client authenticates,
  // even if the clock is already paired.
  if (touchButton.isPressed()) {
    const uint32_t holdStart = millis();
    while (touchButton.isPressed() && (millis() - holdStart) < 1500) {
      delay(10);
    }
    if (touchButton.isPressed()) {
      pinRevealUntilAuth = true;
      touchButton.begin(interaction.touchEnabled, interaction.touchActiveHigh,
                        interaction.longPressMs);
      Serial.println("[boot] touch hold: PIN visible until authentication");
    }
  }

  commandQueue = xQueueCreate(6, sizeof(CommandMessage));

  const String deviceName = makeDeviceName();
  const uint32_t blePasskey = static_cast<uint32_t>(strtoul(settings.pin(), nullptr, 10));
  ble.begin(deviceName, blePasskey, onBleLine);
  ble.setDisconnectHandler([]() { router.resetAuth(); });

  timekeeper.begin(&settings);
  router.begin(&settings, &timekeeper, &display, &ble, &environment, &ota);

  Serial.printf("BLE name: %s\n", deviceName.c_str());
  Serial.printf("BLE service: %s\n", kServiceUuid);
  if (!settings.paired()) {
    Serial.printf("UNPAIRED PIN: %s (shown until the app pairs)\n", settings.pin());
  } else if (showVersionPin) {
    Serial.printf("FIRMWARE CHANGED PIN: %s (shown for 20 s)\n", settings.pin());
  }
  settings.printSummary(Serial, !settings.paired() || showVersionPin);
  Serial.println("Ready. Send JSON commands over BLE or serial.");

  display.selfTest();
  display.blank();

  if (pinRevealUntilAuth) {
    pinShowActive = false;
    pinShowUntil = 0;
  } else if (!settings.paired()) {
    // Keep the PIN on screen until the first successful app authentication.
    pinShowActive = true;
    pinShowUntil = 0;
  } else if (showVersionPin) {
    pinShowActive = true;
    pinShowUntil = millis() + kFirstBootPinShowMs;
  }
}

void loop() {
  timekeeper.loop();
  processBleQueue();
  pollSerial();
  applyInteractionSettings();
  environment.loop();
  handleTouch();
  updateScreenAutomation();
  router.loop();
  display.loop();
  ble.loop();
  ota.loop();
  updateDisplay();
  updateStatusLed();
  delay(2);
}
