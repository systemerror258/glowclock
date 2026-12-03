#pragma once

#include <Arduino.h>
#include <NimBLEDevice.h>
#include <NimBLECharacteristic.h>

#include <deque>
#include <functional>
#include <utility>

#include <freertos/FreeRTOS.h>
#include <freertos/semphr.h>

#include "config.h"

class BleService;
class GlowServerCallbacks;
class GlowRxCallbacks;

class BleService {
public:
  using LineHandler = std::function<void(const String&)>;

  void begin(const String& deviceName, uint32_t passkey, LineHandler handler);
  void loop();

  bool connected() const { return _connected; }
  const String& deviceName() const { return _deviceName; }
  void send(const String& jsonLine);
  void flush(uint32_t timeoutMs);
  void setDisconnectHandler(std::function<void()> handler) { _disconnectHandler = std::move(handler); }

  // Remove stale NimBLE bond records.  The app-level PIN still works without
  // pairing, but the static passkey below also makes Android's system pairing
  // usable when the phone insists on bonding.
  void clearBonds();
  int bondCount() const;

  void setPasskey(uint32_t passkey);

private:
  friend class GlowServerCallbacks;
  friend class GlowRxCallbacks;

  void onConnect(uint16_t connId);
  void onDisconnect();
  void onWrite(NimBLECharacteristic* characteristic);
  void restartAdvertising();
  void notifyLine(const String& line);

  NimBLEServer* _server = nullptr;
  NimBLECharacteristic* _tx = nullptr;
  NimBLECharacteristic* _rx = nullptr;
  LineHandler _handler;
  std::function<void()> _disconnectHandler;

  String _deviceName;
  String _rxBuffer;
  std::deque<String> _txQueue;
  SemaphoreHandle_t _txMutex = nullptr;

  bool _connected = false;
  bool _advertising = false;
  uint16_t _connId = 0xFFFF;
  uint32_t _lastAdvertisingAttempt = 0;
  uint32_t _lastActivity = 0;
};
