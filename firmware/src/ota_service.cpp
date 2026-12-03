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

  // Public GitHub accelerators.  Direct GitHub is always tried first.
  static const char* kGithubMirrors[] = {
      "https://gh-proxy.com/",
      "https://ghproxy.net/",
      "https://ghfast.top/"
  };

  String candidates[1 + sizeof(kGithubMirrors) / sizeof(kGithubMirrors[0])];
  size_t count = 0;
  candidates[count++] = _url;
  const bool isGithub = _url.indexOf("github.com/") >= 0 ||
                        _url.indexOf("githubusercontent.com/") >= 0;
  if (isGithub) {
    for (const char* prefix : kGithubMirrors) {
      candidates[count++] = String(prefix) + _url;
    }
  }

  auto configureRequest = [](HTTPClient* http) {
    http->setUserAgent("Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 "
                       "(KHTML, like Gecko) Chrome/120.0 Mobile Safari/537.36 GlowClock/1.5.0");
    http->setFollowRedirects(HTTPC_STRICT_FOLLOW_REDIRECTS);
  };

  for (size_t i = 0; i < count; ++i) {
    Serial.printf("[OTA] try %u/%u\n", static_cast<unsigned>(i + 1),
                  static_cast<unsigned>(count));
    HTTPUpdate updater(90000);
    updater.rebootOnUpdate(true);
    updater.onProgress([](int current, int total) {
      if (total > 0 && (current == total || current % 102400 < 2048)) {
        Serial.printf("[OTA] %d / %d\n", current, total);
      }
    });

    t_httpUpdate_return result;
    if (candidates[i].startsWith("https://")) {
      WiFiClientSecure client;
      client.setInsecure();
      result = updater.update(client, candidates[i], "", configureRequest);
    } else {
      WiFiClient client;
      result = updater.update(client, candidates[i], "", configureRequest);
    }

    if (result == HTTP_UPDATE_OK) {
      Serial.println("[OTA] update OK, rebooting");
      return; // rebootOnUpdate handles it
    }
    Serial.printf("[OTA] mirror failed: %s (%d)\n",
                  updater.getLastErrorString().c_str(), updater.getLastError());
  }

  Serial.println("[OTA] all mirrors failed");
  _busy = false;
}
