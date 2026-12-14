#pragma once

#include <Arduino.h>
#include <time.h>

// ---------------------------------------------------------------------------
// GlowClock main controller - compile-time configuration
//
// Target board : ESP32-S3-DevKitC-1 (8 MB flash; BLE + WiFi)
// LED boards   : 8 x "LED_UNIT" (74HC595 + 5 x 2 orange LED matrix)
// Clock layout : H H _ M M _ S S   (8 groups, two groups are blank)
// ---------------------------------------------------------------------------

namespace glow {

constexpr char kFwVersion[] = "1.7.0";
constexpr char kFwName[] = "GlowClock";
constexpr char kTargetBoard[] = "ESP32-S3-DevKitC-1";

// ----- LED chain -----------------------------------------------------------
constexpr uint8_t kBoardCount = 8;       // one 74HC595 per board -> 64 bits
constexpr uint8_t kLedsPerBoard = 10;    // 5 columns x 2 rows
constexpr uint8_t kBlank = 0xFF;         // logical "no digit"

// ESP32-S3 -> first LED_UNIT H1 connector.
// GPIO4/5/6 are on the DevKitC-1 headers and do not conflict with flash,
// PSRAM, USB (19/20), UART0 (43/44) or JTAG (3).
constexpr uint8_t kPinSer = 4;           // H1.3  SER / DS
constexpr uint8_t kPinSrclk = 5;         // H1.4  SRCLK / SHCP
constexpr uint8_t kPinRclk = 6;          // H1.5  RCLK / STCP

// ESP32-S3-DevKitC-1 has an addressable RGB LED on GPIO48.
// Set to kStatusLedNone if your board does not have it.
enum StatusLedType : uint8_t { kStatusLedNone = 0, kStatusLedGpio = 1, kStatusLedRgb = 2 };
constexpr StatusLedType kStatusLedType = kStatusLedRgb;
constexpr uint8_t kPinStatusLed = 48;
constexpr bool kStatusLedActiveHigh = true;

// TTP223 touch sensor (OUT) and BME680 I2C sensor.
constexpr uint8_t kPinTouch = 7;

// Physical LED order on the current boards:
// LED1..5 = digits 0,2,4,6,8; LED6..10 = digits 1,3,5,7,9.
constexpr uint8_t kDefaultDigitMap[10] = {0, 5, 1, 6, 2, 7, 3, 8, 4, 9};
constexpr uint8_t kPinI2cSda = 8;
constexpr uint8_t kPinI2cScl = 9;
constexpr uint8_t kTouchDebounceMs = 30;
constexpr uint16_t kDefaultLongPressMs = 800;
constexpr uint16_t kDefaultScreenTimeoutSec = 15;
constexpr uint16_t kDefaultGlitchDurationMs = 2000;
constexpr uint32_t kSensorReadIntervalMs = 2000;

// Hold BOOT (GPIO0) low for this long at power-on to erase settings.
constexpr uint8_t kPinBoot = 0;
constexpr uint32_t kFactoryResetHoldMs = 3000;

// ----- Clock layout --------------------------------------------------------
// Group index : 0 1 2 3 4 5 6 7
// Content     : H H _ M M _ S S
constexpr uint8_t kGroupCount = 8;

// ----- Defaults ------------------------------------------------------------
constexpr int16_t kDefaultTzOffsetMin = 480;   // UTC+08:00, Asia/Shanghai
constexpr char kDefaultNtp[] = "ntp.aliyun.com";
constexpr char kFallbackNtp1[] = "cn.pool.ntp.org";
constexpr char kFallbackNtp2[] = "pool.ntp.org";
constexpr uint16_t kDefaultNightStartMin = 23 * 60;
constexpr uint16_t kDefaultNightEndMin = 7 * 60;

constexpr uint32_t kSerialBaud = 115200;
constexpr uint32_t kWifiConnectTimeoutMs = 20000;
constexpr uint32_t kWifiRetryMinMs = 5000;
constexpr uint32_t kWifiRetryMaxMs = 60000;
constexpr uint32_t kSntpRetryMs = 30000;
constexpr uint32_t kSntpResyncMs = 6UL * 60UL * 60UL * 1000UL; // 6 h
constexpr uint32_t kDisplayRefreshMs = 200;
constexpr uint32_t kFirstBootPinShowMs = 20000;
constexpr uint32_t kTestModeTimeoutMs = 30000;
constexpr uint32_t kConfigSaveDelayMs = 200;

// ----- BLE -----------------------------------------------------------------
constexpr char kDevicePrefix[] = "GlowClock-";
constexpr char kServiceUuid[] = "6f1c0001-3c2a-4f7e-9b1d-8a5e2c7d4b10";
constexpr char kRxCharUuid[] = "6f1c0002-3c2a-4f7e-9b1d-8a5e2c7d4b10";
constexpr char kTxCharUuid[] = "6f1c0003-3c2a-4f7e-9b1d-8a5e2c7d4b10";
constexpr uint16_t kPreferredMtu = 517;
constexpr uint16_t kTxChunkMax = 180;       // safe for MTU >= 183
constexpr size_t kRxLineMax = 1024;         // one JSON command line
constexpr size_t kTxQueueMax = 24;
constexpr uint8_t kAuthMaxFails = 5;
constexpr uint32_t kAuthLockMs = 30000;

// ----- Misc ----------------------------------------------------------------
constexpr time_t kMinValidEpoch = 1700000000; // 2023-11-14, sanity check
constexpr char kApFallbackNote[] = "BLE provisioning only";

} // namespace glow












