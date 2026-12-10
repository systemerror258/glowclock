// End-to-end test of the APK's web layer: a fake window.AndroidBLE that speaks
// the real firmware protocol plus the saved-device and update calls, so the
// picker, PIN dialog, auto-connect, remember/forget, self-update and the
// follow-the-phone theme all run without a device.
//
//   python -m http.server 8817 --bind 127.0.0.1
//   start Edge with --remote-debugging-port=9333
//   node android-endfield/tools/bridge-test.mjs [outDir]

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const PORT = Number(process.env.CDP_PORT || 9333);
const BASE = process.env.APP_URL || "http://127.0.0.1:8817/app-endfield/";
const OUT = path.resolve(process.argv[2] || "android-endfield/screenshots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const MOCK = `(() => {
  // Android WebView has no Web Bluetooth; hide Chrome's so the page takes the
  // same path it takes inside the APK.
  try {
    Object.defineProperty(Navigator.prototype, "bluetooth", { configurable: true, get: () => undefined });
  } catch (e) {}

  const SAVED_KEY = "__mock_saved";
  const readSaved = () => {
    try { return JSON.parse(localStorage.getItem(SAVED_KEY) || "null"); } catch (e) { return null; }
  };
  const writeSaved = (value) => {
    try {
      if (value) localStorage.setItem(SAVED_KEY, JSON.stringify(value));
      else localStorage.removeItem(SAVED_KEY);
    } catch (e) {}
  };

  window.__calls = {};
  // most of the flow assumes the first-run setup is already done; the onboarding
  // scenario asks for it explicitly with ?onboard=1
  try {
    if (!location.search.includes("onboard")) localStorage.setItem("onboarded", "1");
  } catch (e) {}
  const state = { authed: false, buffer: "" };
  const enc = (s) => btoa(unescape(encodeURIComponent(s)));
  const dec = (s) => decodeURIComponent(escape(atob(s)));
  const deliver = (msg) => {
    const send = () => {
      if (window.gcBle) window.gcBle.dispatch(JSON.stringify(msg));
      else setTimeout(send, 20);
    };
    send();
  };
  const reply = (obj) => deliver({ type: "notification", data: enc(JSON.stringify(obj) + "\\n") });

  const STATUS = {
    wifi: { state: "connected", connected: true, ssid: "Home-2.4G", ip: "192.168.1.42", rssi: -58 },
    time: {
      synced: true,
      epoch: Math.floor(Date.now() / 1000) - 120,
      tz_offset_min: 480,
      local: "2026.12.08 10:41:02",
      source: "ntp",
      sync_age_sec: 120
    },
    env: { available: true, valid: true, temp_c: 24, humidity: 51, aqi: 38, city: "上海" },
    calibrated: true
  };
  const CONFIG = {
    tz_offset_min: 480,
    ntp: "ntp.aliyun.com",
    device_name: "",
    calibrated: true,
    sensor_enabled: true,
    weather_refresh_min: 30,
    temp_offset_c: 0,
    humidity_offset: 0,
    aqi_offset: 0,
    night: { enabled: false, start: "23:00", end: "07:00" }
  };

  const handle = (line) => {
    let m;
    try { m = JSON.parse(line); } catch (e) { return; }
    const ok = (data) => reply({ id: m.id, ok: true, data: data || {} });
    switch (m.cmd) {
      case "hello":
        return ok({ name: "GlowClock-A1B2", fw: "1.6.5", authenticated: state.authed, first_boot: false });
      case "auth":
        if (m.pin === "123456") { state.authed = true; return ok({ authenticated: true }); }
        return reply({ id: m.id, ok: false, error: "auth_failed", message: "PIN 不正确。" });
      case "status":
        return ok(STATUS);
      case "config.get":
        return ok(CONFIG);
      case "wifi.scan":
        setTimeout(
          () =>
            deliver({
              type: "notification",
              data: enc(
                JSON.stringify({
                  event: "wifi.scan",
                  networks: [
                    { ssid: "Home-2.4G", rssi: -52, secure: true },
                    { ssid: "CMCC-8f2c", rssi: -67, secure: true },
                    { ssid: "GlowClock-A1B2", rssi: -74, secure: false }
                  ]
                }) + "\\n"
              )
            }),
          250
        );
        return ok({});
      case "config.set":
        window.__calls.configSet = m;
        return ok({ applied: Object.keys(m).filter((k) => k !== "id" && k !== "cmd") });
      case "wifi.set":
        window.__calls.wifiSet = m;
        return ok({});
      case "ota":
        window.__calls.ota = m.url;
        return ok({ state: "starting" });
      default:
        return ok({});
    }
  };

  window.AndroidBLE = {
    startScan() {
      setTimeout(() => deliver({ type: "device", address: "AA:BB:CC:DD:EE:01", name: "GlowClock-A1B2", rssi: -52 }), 120);
      setTimeout(() => deliver({ type: "device", address: "AA:BB:CC:DD:EE:02", name: "GlowClock-77C1", rssi: -71 }), 240);
      setTimeout(() => deliver({ type: "scanEnd" }), 460);
    },
    stopScan() {},
    connect(id) {
      setTimeout(() => deliver({ type: "connected", id, name: "GlowClock-A1B2", address: "AA:BB:CC:DD:EE:01" }), 200);
    },
    disconnect() {
      setTimeout(() => deliver({ type: "disconnected", reason: "测试断开" }), 60);
    },
    write(id, data) {
      state.buffer += dec(data);
      deliver({ type: "write", id, ok: true });
      let cut;
      while ((cut = state.buffer.indexOf("\\n")) >= 0) {
        const line = state.buffer.slice(0, cut);
        state.buffer = state.buffer.slice(cut + 1);
        if (line.trim()) setTimeout(() => handle(line), 25);
      }
    },
    setChrome(color, lightIcons) {
      window.__chrome = { color, light: lightIcons };
    },
    exit() {},

    /* saved device */
    savedDevice() {
      const saved = readSaved();
      return saved ? JSON.stringify(saved) : "";
    },
    rememberDevice(address, pin, name) {
      const previous = readSaved() || {};
      writeSaved({ address, pin, name, auto: previous.auto !== false });
      window.__calls.remember = { address, pin, name };
    },
    forgetDevice() {
      writeSaved(null);
      window.__calls.forget = true;
    },
    setAutoConnect(on) {
      const saved = readSaved() || {};
      saved.auto = Boolean(on);
      writeSaved(saved);
      window.__calls.auto = Boolean(on);
    },

    /* update */
    appVersion() {
      return "1.8.0";
    },
    checkUpdate(id) {
      window.__calls.checkUpdate = true;
      setTimeout(
        () =>
          deliver({
            type: "update",
            id,
            ok: true,
            current: "1.8.0",
            available: true,
            version: "1.9.0",
            url: "https://example.invalid/GlowClock-UI-v1.9.0.apk",
            md5: "0123456789abcdef0123456789abcdef",
            size: 380000,
            firmwareVersion: "1.6.6",
            firmwareFile: "GlowClock-v1.6.6-app.bin",
            firmwareUrl: "https://example.invalid/GlowClock-v1.6.6-app.bin"
          }),
        250
      );
    },
    installUpdate(id) {
      window.__calls.installUpdate = true;
      setTimeout(() => deliver({ type: "updateProgress", id, percent: 42 }), 150);
      setTimeout(() => deliver({ type: "updateProgress", id, percent: 100 }), 320);
      setTimeout(() => deliver({ type: "updateReady", id }), 460);
    }
  };
})();`;

const problems = [];
const pass = (msg) => console.log(`  ok   ${msg}`);
const fail = (msg) => {
  problems.push(msg);
  console.log(`  FAIL ${msg}`);
};

function client(wsUrl) {
  const ws = new WebSocket(wsUrl);
  let id = 0;
  const waiting = new Map();
  ws.addEventListener("message", (event) => {
    const msg = JSON.parse(event.data);
    const entry = msg.id && waiting.get(msg.id);
    if (!entry) return;
    waiting.delete(msg.id);
    clearTimeout(entry.timer);
    msg.error ? entry.reject(new Error(JSON.stringify(msg.error))) : entry.resolve(msg.result);
  });
  const ready = new Promise((resolve, reject) => {
    ws.addEventListener("open", resolve);
    ws.addEventListener("error", reject);
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const mid = ++id;
      const timer = setTimeout(() => {
        waiting.delete(mid);
        reject(new Error(`${method} timed out`));
      }, 15000);
      waiting.set(mid, { resolve, reject, timer });
      ws.send(JSON.stringify(sessionId ? { id: mid, method, params, sessionId } : { id: mid, method, params }));
    });
  return { ready, send, close: () => ws.close() };
}

async function main() {
  await mkdir(OUT, { recursive: true });
  let version = null;
  for (let i = 0; i < 40 && !version; i += 1) {
    try {
      version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
    } catch {
      await sleep(300);
    }
  }
  if (!version) throw new Error(`no DevTools endpoint on port ${PORT}`);
  console.log(`browser ${version.Browser}`);

  const browser = client(version.webSocketDebuggerUrl);
  await browser.ready;
  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const page = (method, params) => browser.send(method, params, sessionId);

  const evalJs = async (expression) => {
    const out = await page("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.text || "evaluate failed");
    return out.result.value;
  };
  const shot = async (name, height = 844) => {
    const png = await page("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: 390, height, scale: 1 },
    });
    await writeFile(path.join(OUT, `${name}.png`), Buffer.from(png.data, "base64"));
  };
  // the whole settings page, with the fixed bars moved into the flow
  const shotPage = async (name) => {
    await evalJs(`(() => {
      document.querySelector('.ef-tabbar').style.position = 'static';
      const top = document.querySelector('.gc-screen:not([hidden]) .ef-topbar');
      if (top) top.style.position = 'static';
    })()`);
    const height = Math.min(await evalJs("document.documentElement.scrollHeight"), 3400);
    const png = await page("Page.captureScreenshot", {
      format: "png",
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: 390, height, scale: 1 },
    });
    await writeFile(path.join(OUT, `${name}.png`), Buffer.from(png.data, "base64"));
    await evalJs(`(() => {
      document.querySelector('.ef-tabbar').style.position = '';
      const top = document.querySelector('.gc-screen:not([hidden]) .ef-topbar');
      if (top) top.style.position = '';
    })()`);
  };

  await page("Page.enable");
  await page("Runtime.enable");
  await page("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await page("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await page("Page.addScriptToEvaluateOnNewDocument", { source: MOCK });
  await page("Page.navigate", { url: BASE });
  await sleep(1500);
  await evalJs("localStorage.removeItem('__mock_saved'); localStorage.removeItem('theme')");

  console.log("bridge");
  (await evalJs("typeof window.AndroidBLE.connect")) === "function"
    ? pass("window.AndroidBLE present")
    : fail("window.AndroidBLE missing");
  (await evalJs("typeof navigator.bluetooth?.requestDevice")) === "function"
    ? pass("navigator.bluetooth polyfilled")
    : fail("navigator.bluetooth not polyfilled");
  (await evalJs("typeof window.GlowNative?.saved")) === "function"
    ? pass("window.GlowNative present")
    : fail("window.GlowNative missing");
  (await evalJs("!document.querySelector('#savedPanel').hidden && !document.querySelector('#updatePanel').hidden"))
    ? pass("saved-device and update panels are shown in the shell")
    : fail("shell panels are still hidden");

  console.log("first connect (manual)");
  await evalJs("document.querySelector('#connectBtn').click()");
  await sleep(500);
  (await evalJs("document.querySelectorAll('#deviceList li').length")) === 2
    ? pass("picker lists 2 devices")
    : fail("picker did not list 2 devices");
  await shot("apk-picker");
  await evalJs("document.querySelectorAll('#deviceList li button')[0].click()");
  await sleep(600);
  (await evalJs("document.querySelector('#pinDialog').open"))
    ? pass("PIN dialog opened")
    : fail("PIN dialog did not open");
  await evalJs("document.querySelector('#pinInput').value='123456'; document.querySelector('#pinFormDialog').requestSubmit()");
  await sleep(1600);

  const digits = await evalJs(
    "[...document.querySelectorAll('#boards .gc-cell b')].map((b) => b.textContent).join('')",
  );
  /^\d{6}$/.test(digits) ? pass(`boards show ${digits}`) : fail(`boards show "${digits}"`);
  const cmd = await evalJs("document.querySelector('#cmdState').textContent");
  cmd === "GlowClock-A1B2" ? pass("status bar shows the device") : fail(`status bar shows "${cmd}"`);
  await shot("apk-connected");

  console.log("remember");
  const remembered = await evalJs("JSON.stringify(window.__calls.remember || null)");
  const parsed = JSON.parse(remembered);
  parsed && parsed.address === "AA:BB:CC:DD:EE:01" && parsed.pin === "123456"
    ? pass("address and PIN remembered")
    : fail(`rememberDevice got ${remembered}`);
  await evalJs("document.querySelector('[data-tab=\"settings\"]').click()");
  await sleep(300);
  (await evalJs("document.querySelector('#savedName').textContent")) === "GlowClock-A1B2"
    ? pass("settings lists the saved clock")
    : fail("settings does not list the saved clock");
  (await evalJs("document.querySelector('#autoConnect').checked"))
    ? pass("auto-connect defaults to on")
    : fail("auto-connect is off");
  await evalJs("document.querySelector('#savedPanel').scrollIntoView({ block: 'center' })");
  await sleep(2600);
  await shotPage("apk-saved");

  console.log("auto-connect after a relaunch");
  await page("Page.reload");
  await sleep(2600);
  (await evalJs("document.querySelector('#deviceDialog').open"))
    ? fail("picker opened during auto-connect")
    : pass("no picker during auto-connect");
  (await evalJs("document.querySelector('#pinDialog').open"))
    ? fail("PIN was asked again on auto-connect")
    : pass("no PIN prompt on auto-connect");
  const autoCmd = await evalJs("document.querySelector('#cmdState').textContent");
  autoCmd === "GlowClock-A1B2" ? pass("auto-connected to the saved clock") : fail(`auto-connect left "${autoCmd}"`);

  console.log("forget");
  await evalJs("document.querySelector('[data-tab=\"settings\"]').click()");
  await sleep(200);
  await evalJs("document.querySelector('#forgetDeviceBtn').click()");
  await sleep(300);
  (await evalJs("document.querySelector('#confirmDialog').open"))
    ? pass("forget asks for confirmation")
    : fail("forget did not confirm");
  await evalJs("document.querySelector('#confirmOk').click()");
  await sleep(500);
  (await evalJs("document.querySelector('#savedBody').hidden && !document.querySelector('#savedEmpty').hidden"))
    ? pass("forgotten: empty state shown")
    : fail("forget did not clear the panel");
  (await evalJs("localStorage.getItem('__mock_saved')")) === null
    ? pass("saved device cleared from storage")
    : fail("saved device still in storage");

  console.log("self-update");
  await evalJs("document.querySelector('#checkUpdateBtn').click()");
  await sleep(800);
  (await evalJs("document.querySelector('#installUpdateBtn').hidden === false"))
    ? pass("update found: install button shown")
    : fail("update not offered");
  (await evalJs("document.querySelector('#updateLatest').textContent")) === "v1.9.0"
    ? pass("latest version reads v1.9.0")
    : fail("latest version not updated");
  await evalJs("document.querySelector('#installUpdateBtn').click()");
  await sleep(1200);
  (await evalJs("document.querySelector('#updatePct').textContent")) === "100%"
    ? pass("download progress reached 100%")
    : fail(`progress shows ${await evalJs("document.querySelector('#updatePct').textContent")}`);
  (await evalJs("window.__calls.installUpdate === true"))
    ? pass("native installer was invoked")
    : fail("installUpdate was never called");
  await evalJs("document.querySelector('#updateNote').scrollIntoView({ block: 'center' })");
  await sleep(2600);
  await shotPage("apk-update");

  console.log("environment settings");
  await evalJs("document.querySelector('[data-tab=\"display\"]').click()");
  await sleep(400);
  (await evalJs("document.querySelector('#envTemp').textContent")) === "24 °C"
    ? pass("temperature reading shown")
    : fail(`temperature reads ${await evalJs("document.querySelector('#envTemp').textContent")}`);
  (await evalJs("document.querySelector('#envCity').textContent")) === "上海"
    ? pass("city shown")
    : fail("city missing");
  (await evalJs("document.querySelector('#envRefresh').value")) === "30"
    ? pass("refresh interval loaded from the clock")
    : fail("refresh interval not loaded");
  await evalJs("document.querySelector('#envRefresh').value='45'; document.querySelector('#envForm').requestSubmit()");
  await sleep(700);
  const envSaved = JSON.parse(await evalJs("JSON.stringify(window.__calls.configSet || null)"));
  envSaved && envSaved.weather_refresh_min === 45 && envSaved.sensor_enabled === true && envSaved.temp_offset_c === 0
    ? pass("environment settings saved")
    : fail(`config.set got ${JSON.stringify(envSaved)}`);
  await shotPage("apk-environment");

  console.log("public NTP");
  await evalJs("document.querySelector('[data-tab=\"settings\"]').click()");
  await sleep(300);
  (await evalJs("document.querySelectorAll('#ntpChips .ef-chip').length")) === 8
    ? pass("8 public NTP servers offered")
    : fail(`${await evalJs("document.querySelectorAll('#ntpChips .ef-chip').length")} NTP chips`);
  await evalJs("document.querySelectorAll('#ntpChips .ef-chip')[4].click()");
  await sleep(200);
  (await evalJs("document.querySelector('#ntpInput').value")) === "time.cloudflare.com"
    ? pass("chip fills the server field")
    : fail(`field reads ${await evalJs("document.querySelector('#ntpInput').value")}`);
  (await evalJs("document.querySelectorAll('#ntpChips .ef-chip')[4].getAttribute('aria-pressed')")) === "true"
    ? pass("chip marked as the current server")
    : fail("chip not marked");

  console.log("firmware OTA");
  (await evalJs("document.querySelector('#firmwareBtn').hidden === false"))
    ? pass("firmware update offered")
    : fail("firmware update not offered");
  await evalJs("document.querySelector('#firmwareBtn').click()");
  await sleep(400);
  (await evalJs("document.querySelector('#confirmDialog').open"))
    ? pass("firmware upgrade asks for confirmation")
    : fail("firmware upgrade did not confirm");
  await evalJs("document.querySelector('#confirmOk').click()");
  await sleep(900);
  const otaUrl = await evalJs("window.__calls.ota || ''");
  otaUrl.includes("GlowClock-v1.6.6-app.bin")
    ? pass("ota command sent with the firmware url")
    : fail(`ota got "${otaUrl}"`);

  console.log("follow the phone (shell push)");
  await evalJs("localStorage.removeItem('theme')");
  await evalJs("document.querySelector('input[name=\"theme\"][value=\"system\"]').click()");
  await sleep(300);
  (await evalJs("document.querySelector('#themeState').textContent")) === "跟随系统"
    ? pass("system is the default mode")
    : fail(`mode reads ${await evalJs("document.querySelector('#themeState').textContent")}`);

  // WebView's prefers-color-scheme stays light here: only gcSetNight(true) may flip it
  await evalJs("window.gcSetNight(true)");
  await sleep(400);
  (await evalJs("document.documentElement.dataset.theme")) === "dark"
    ? pass("shell night mode turns the page dark")
    : fail(`page stayed ${await evalJs("document.documentElement.dataset.theme")}`);
  (await evalJs("getComputedStyle(document.querySelector('.ef')).backgroundColor")) === "rgb(27, 26, 23)"
    ? pass("dark palette actually applied")
    : fail(`background is ${await evalJs("getComputedStyle(document.querySelector('.ef')).backgroundColor")}`);
  (await evalJs("window.__chrome?.color")) === "#1B1A17"
    ? pass("status bar followed to the dark paper")
    : fail(`status bar colour is ${await evalJs("JSON.stringify(window.__chrome)")}`);

  await evalJs("window.gcSetNight(false)");
  await sleep(300);
  (await evalJs("document.documentElement.dataset.theme")) === "light"
    ? pass("shell day mode turns it back")
    : fail("page did not return to light");

  console.log("follow the phone (browser media query)");
  await evalJs("delete window.__gcSystemDark");
  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "dark" }] });
  await sleep(400);
  (await evalJs("document.documentElement.dataset.theme")) === "dark"
    ? pass("a plain browser follows prefers-color-scheme")
    : fail("browser did not follow the media query");

  await evalJs("document.querySelector('input[name=\"theme\"][value=\"dark\"]').click()");
  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: "light" }] });
  await sleep(400);
  (await evalJs("document.documentElement.dataset.theme")) === "dark"
    ? pass("a pinned dark choice survives a light phone")
    : fail("pinned dark choice was lost");

  await evalJs("document.querySelector('input[name=\"theme\"][value=\"system\"]').click()");
  await sleep(400);
  (await evalJs("document.documentElement.dataset.theme")) === "light"
    ? pass("back to following the phone")
    : fail("could not return to system mode");

  console.log("first-run setup");
  await evalJs("localStorage.removeItem('onboarded'); localStorage.removeItem('__mock_saved')");
  await page("Page.navigate", { url: `${BASE}?onboard=1` });
  await sleep(1500);
  (await evalJs("document.getElementById('scr-onboard').hidden")) === false
    ? pass("setup shows on a fresh install")
    : fail("setup did not show");
  (await evalJs("document.querySelector('#onboardSteps li[aria-current=\"step\"] b').textContent")) === "01"
    ? pass("starts on step 01")
    : fail("wrong first step");
  await shot("onboard-1");

  await evalJs("document.querySelector('#onboardConnectBtn').click()");
  await sleep(600);
  (await evalJs("document.querySelector('#deviceDialog').open"))
    ? pass("step 01 opens the device picker")
    : fail("picker did not open");
  await evalJs("document.querySelectorAll('#deviceList li button')[0].click()");
  await sleep(600);
  await evalJs("document.querySelector('#pinInput').value='123456'; document.querySelector('#pinFormDialog').requestSubmit()");
  await sleep(2000);
  (await evalJs("document.querySelector('#onboardSteps li[aria-current=\"step\"] b').textContent")) === "02"
    ? pass("connected: moved to step 02")
    : fail(`step reads ${await evalJs("document.querySelector('#onboardSteps li[aria-current=\"step\"] b').textContent")}`);
  await shot("onboard-2");

  await evalJs("document.querySelector('#onboardSsidSelect').value='__manual'; document.querySelector('#onboardSsidSelect').dispatchEvent(new Event('change'))");
  (await evalJs("document.querySelector('#onboardManualField').hidden")) === false
    ? pass("manual entry appears when asked for")
    : fail("manual field did not appear");

  await sleep(900);
  const options = await evalJs("document.querySelectorAll('#onboardSsidSelect option').length");
  options >= 4 ? pass(`picker lists ${options} options from the scan`) : fail(`picker lists ${options} options`);

  await evalJs(
    "document.querySelector('#onboardSsidSelect').value='Home-2.4G'; document.querySelector('#onboardSsidSelect').dispatchEvent(new Event('change'))",
  );
  await sleep(200);
  (await evalJs("document.querySelector('#onboardManualField').hidden")) === true
    ? pass("picking a network hides the manual field")
    : fail("manual field still visible");

  await evalJs("document.querySelector('#onboardPass').value='secret123'");
  await evalJs("document.querySelector('#onboardWifiForm').requestSubmit()");
  await sleep(1200);
  (await evalJs("document.querySelector('#onboardSteps li[aria-current=\"step\"] b').textContent")) === "03"
    ? pass("saved WiFi: moved to step 03")
    : fail("did not reach step 03");
  const sentSsid = await evalJs("(window.__calls.wifiSet || {}).ssid || ''");
  sentSsid === "Home-2.4G"
    ? pass("wifi.set carried the chosen SSID")
    : fail(`wifi.set got "${sentSsid}"`);
  (await evalJs("document.querySelector('#onboardDevice').textContent")) === "GlowClock-A1B2"
    ? pass("summary lists the clock")
    : fail("summary missing the clock");
  await shot("onboard-3");

  await evalJs("document.querySelector('#onboardFinishBtn').click()");
  await sleep(600);
  (await evalJs("document.getElementById('scr-overview').hidden")) === false
    ? pass("进入主页 shows the overview")
    : fail("overview is not shown after setup");
  (await evalJs("getComputedStyle(document.querySelector('.ef-tabbar')).display")) !== "none"
    ? pass("tab bar is back")
    : fail("tab bar is still hidden");
  (await evalJs("localStorage.getItem('onboarded')")) === "1"
    ? pass("setup is remembered")
    : fail("setup flag not stored");

  await browser.send("Target.closeTarget", { targetId }).catch(() => {});
  browser.close();
  console.log(problems.length ? `\n${problems.length} problem(s)` : "\nall bridge checks passed");
  process.exit(problems.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
