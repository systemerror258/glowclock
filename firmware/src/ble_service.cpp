#include "ble_service.h"

#include <NimBLE2904.h>

#include <cstdlib>

using namespace glow;

class GlowServerCallbacks : public NimBLEServerCallbacks {
public:
  explicit GlowServerCallbacks(BleService* owner) : _owner(owner) {}

  void onConnect(NimBLEServer* server, ble_gap_conn_desc* desc) override {
    (void)server;
    _owner->onConnect(desc != nullptr ? desc->conn_handle : 0xFFFF);
  }

  void onDisconnect(NimBLEServer* server, ble_gap_conn_desc* desc) override {
    (void)server;
    (void)desc;
    _owner->onDisconnect();
  }

  void onAuthenticationComplete(ble_gap_conn_desc* desc) override {
    if (desc != nullptr) {
      Serial.printf("[BLE] auth complete bonded=%d encrypted=%d\n",
                    desc->sec_state.bonded ? 1 : 0,
                    desc->sec_state.encrypted ? 1 : 0);
    }
  }

private:
  BleService* _owner;
};

class GlowRxCallbacks : public NimBLECharacteristicCallbacks {
public:
  explicit GlowRxCallbacks(BleService* owner) : _owner(owner) {}
  void onWrite(NimBLECharacteristic* characteristic) override {
    _owner->onWrite(characteristic);
  }

private:
  BleService* _owner;
};

void BleService::begin(const String& deviceName, uint32_t passkey, LineHandler handler) {
  _deviceName = deviceName;
  _handler = handler;
  _txMutex = xSemaphoreCreateMutex();

  NimBLEDevice::init(_deviceName.c_str());
  NimBLEDevice::setPower(ESP_PWR_LVL_P9);
  NimBLEDevice::setOwnAddrType(BLE_OWN_ADDR_PUBLIC);

  // Remove bonds left by a previous sketch.  The phone must also forget the
  // device; this only clears the ESP32 side.
  clearBonds();
  Serial.printf("[BLE] name=%s bonds=%d\n", _deviceName.c_str(), bondCount());

  // Static passkey: the same 6-digit PIN shown by the clock can be used if
  // Android insists on system pairing.  The app-level PIN remains the normal
  // authentication path.
  NimBLEDevice::setSecurityAuth(true, true, true);
  NimBLEDevice::setSecurityIOCap(BLE_HS_IO_DISPLAY_ONLY);
  NimBLEDevice::setSecurityInitKey(BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID);
  NimBLEDevice::setSecurityRespKey(BLE_SM_PAIR_KEY_DIST_ENC | BLE_SM_PAIR_KEY_DIST_ID);
  NimBLEDevice::setSecurityPasskey(passkey);

  _server = NimBLEDevice::createServer();
  _server->setCallbacks(new GlowServerCallbacks(this));

  NimBLEService* service = _server->createService(kServiceUuid);

  _tx = service->createCharacteristic(kTxCharUuid, NIMBLE_PROPERTY::NOTIFY);
  _rx = service->createCharacteristic(
      kRxCharUuid, NIMBLE_PROPERTY::WRITE | NIMBLE_PROPERTY::WRITE_NR);
  _rx->setCallbacks(new GlowRxCallbacks(this));

  service->start();

  NimBLEAdvertising* advertising = NimBLEDevice::getAdvertising();
  advertising->addServiceUUID(kServiceUuid);
  advertising->setScanResponse(true);
  advertising->setMinPreferred(0x06);
  advertising->setMinPreferred(0x12);
  _advertising = NimBLEDevice::startAdvertising();
  Serial.printf("[BLE] advertising started=%d\n", _advertising ? 1 : 0);

  _lastAdvertisingAttempt = millis();

  _rxBuffer.reserve(kRxLineMax);
}

void BleService::onConnect(uint16_t connId) {
  _connected = true;
  _connId = connId;
  _rxBuffer = "";
  _lastActivity = millis();
  _advertising = false;
  // NimBLE stops legacy advertising automatically when a link is established.
  Serial.printf("[BLE] central connected conn=%u\n", connId);
}

void BleService::onDisconnect() {
  _connected = false;
  _connId = 0xFFFF;
  _rxBuffer = "";
  Serial.println("[BLE] central disconnected");

  if (_disconnectHandler) _disconnectHandler();

  if (_txMutex != nullptr) {
    xSemaphoreTake(_txMutex, portMAX_DELAY);
    _txQueue.clear();
    xSemaphoreGive(_txMutex);
  }
  restartAdvertising();
}

void BleService::restartAdvertising() {
  if (_connected) return;
  _advertising = NimBLEDevice::startAdvertising();
  _lastAdvertisingAttempt = millis();
  Serial.printf("[BLE] advertising restart=%d\n", _advertising ? 1 : 0);
}

void BleService::onWrite(NimBLECharacteristic* characteristic) {
  if (characteristic == nullptr) return;

  _lastActivity = millis();
  const std::string value = characteristic->getValue();
  if (value.empty()) return;

  if (_rxBuffer.length() + value.size() > kRxLineMax) {
    _rxBuffer = "";
    return;
  }
  _rxBuffer += value.c_str();

  for (uint8_t processed = 0; processed < 4; ++processed) {
    const int newline = _rxBuffer.indexOf('\n');
    if (newline < 0) break;

    String line = _rxBuffer.substring(0, newline);
    _rxBuffer.remove(0, newline + 1);
    line.trim();
    if (line.length() > 0 && _handler) {
      _handler(line);
    }
  }
}

void BleService::send(const String& jsonLine) {
  if (!_connected || _txMutex == nullptr) return;

  xSemaphoreTake(_txMutex, pdMS_TO_TICKS(30));
  if (_txQueue.size() >= kTxQueueMax) {
    _txQueue.pop_front();
  }
  _txQueue.push_back(jsonLine);
  xSemaphoreGive(_txMutex);
}

void BleService::notifyLine(const String& line) {
  if (!_connected || _tx == nullptr) return;

  String payload = line;
  payload += '\n';

  uint16_t chunkSize = 20; // safe with the default ATT MTU 23
  size_t offset = 0;
  while (offset < payload.length() && _connected) {
    const size_t remaining = payload.length() - offset;
    const size_t length = remaining < chunkSize ? remaining : chunkSize;
    _tx->setValue(reinterpret_cast<const uint8_t*>(payload.c_str() + offset), length);
    _tx->notify();
    offset += length;
    if (offset < payload.length()) delay(6);
  }
}

void BleService::flush(uint32_t timeoutMs) {
  const uint32_t start = millis();
  while (_connected && (millis() - start) < timeoutMs) {
    String line;
    bool haveLine = false;
    if (_txMutex != nullptr) {
      xSemaphoreTake(_txMutex, pdMS_TO_TICKS(10));
      if (!_txQueue.empty()) {
        line = _txQueue.front();
        _txQueue.pop_front();
        haveLine = true;
      }
      xSemaphoreGive(_txMutex);
    }
    if (haveLine) {
      notifyLine(line);
    } else {
      delay(5);
    }
  }
}

void BleService::loop() {
  if (!_connected) {
    const uint32_t now = millis();
    if (!_advertising && (now - _lastAdvertisingAttempt) > 2000) {
      restartAdvertising();
    } else if (_advertising && (now - _lastAdvertisingAttempt) > 10000) {
      _advertising = NimBLEDevice::startAdvertising();
      _lastAdvertisingAttempt = now;
    }
    return;
  }

  if (_server != nullptr && (millis() - _lastActivity) > 20000) {
    // A phone can disappear while Android still thinks the GATT link is up.
    Serial.println("[BLE] idle connection watchdog");
    _server->disconnect(_connId);
    _lastActivity = millis();
    return;
  }

  String line;
  bool haveLine = false;
  if (_txMutex != nullptr) {
    xSemaphoreTake(_txMutex, pdMS_TO_TICKS(10));
    if (!_txQueue.empty()) {
      line = _txQueue.front();
      _txQueue.pop_front();
      haveLine = true;
    }
    xSemaphoreGive(_txMutex);
  }

  if (haveLine) notifyLine(line);
}

void BleService::clearBonds() {
  const int count = NimBLEDevice::getNumBonds();
  if (count > 0) {
    NimBLEDevice::deleteAllBonds();
    Serial.printf("[BLE] cleared %d stale bond(s)\n", count);
  }
}

int BleService::bondCount() const {
  return NimBLEDevice::getNumBonds();
}

void BleService::setPasskey(uint32_t passkey) {
  NimBLEDevice::setSecurityPasskey(passkey);
}
