#include "ota_service.h"

#include <HTTPUpdate.h>
#include <WiFiClientSecure.h>

bool OtaService::start(const String& url) {
  if (url.isEmpty() || busy()) return false;
  _url = url;
  _pending = true;
  _startAt = millis() + 800; // let the BLE ACK go out first
  Serial.printf("[OTA] queued, %u bytes url\n", static_cast<unsigned>(_url.length()));
  return true;
}

void OtaService::loop() {
  if (!_pending || millis() < _startAt) return;

  _pending = false;
  _busy = true;
  Serial.println("[OTA] starting HTTP update");

  HTTPUpdate updater(600000); // slow Cloudreve links may need several minutes
  updater.rebootOnUpdate(true);
  updater.onProgress([](int current, int total) {
    if (total > 0 && (current == total || current % 102400 < 2048)) {
      Serial.printf("[OTA] %d / %d\n", current, total);
    }
  });

  auto configureRequest = [](HTTPClient* http) {
    http->setUserAgent("Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 "
                       "(KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 GlowClock/1.5.0");
    http->setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  };

  t_httpUpdate_return result;
  if (_url.startsWith("https://")) {
    WiFiClientSecure client;
    client.setInsecure();
    result = updater.update(client, _url, "", configureRequest);
  } else {
    WiFiClient client;
    result = updater.update(client, _url, "", configureRequest);
  }

  if (result == HTTP_UPDATE_OK) {
    Serial.println("[OTA] update OK, rebooting");
    return; // rebootOnUpdate handles it
  }

  Serial.printf("[OTA] failed: %s (%d)\n",
                updater.getLastErrorString().c_str(), updater.getLastError());
  _busy = false;
}
