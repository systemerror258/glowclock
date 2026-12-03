"use strict";

/* GlowClock BLE companion app (Web Bluetooth / PWA).
 * Works on Android Chrome/Edge and desktop Chrome. iOS Safari does not expose
 * Web Bluetooth; Bluefy is a possible third-party browser.
 */

const SERVICE_UUID = "6f1c0001-3c2a-4f7e-9b1d-8a5e2c7d4b10";
const RX_UUID = "6f1c0002-3c2a-4f7e-9b1d-8a5e2c7d4b10";
const TX_UUID = "6f1c0003-3c2a-4f7e-9b1d-8a5e2c7d4b10";
const WRITE_CHUNK = 20; // conservative: works even with the default 23-byte ATT MTU
const POLL_MS = 5000;

const $ = (selector) => document.querySelector(selector);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function escapeForLog(value) {
  if (value === undefined || value === null) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function sanitize(params) {
  if (!params || typeof params !== "object") return params;
  const copy = { ...params };
  if ("pin" in copy) copy.pin = "******";
  if ("pass" in copy) copy.pass = "******";
  if ("password" in copy) copy.password = "******";
  return copy;
}

class ClockBLE {
  constructor() {
    this.device = null;
    this.server = null;
    this.service = null;
    this.rx = null;
    this.tx = null;
    this.connected = false;
    this.info = null;
    this.authenticated = false;
    this.nextId = 1;
    this.pending = new Map();
    this.rxBuffer = "";
    this.decoder = new TextDecoder();
    this.encoder = new TextEncoder();
    this.writeLock = Promise.resolve();
    this.onEvent = null;
    this.onDisconnect = null;
    this.onLog = null;

    this._handleGattDisconnected = this._handleGattDisconnected.bind(this);
    this._handleNotification = this._handleNotification.bind(this);
  }

  log(direction, label, detail) {
    if (!this.onLog) return;
    const suffix = detail ? ` ${detail}` : "";
    this.onLog(`${direction} ${label}${suffix}`);
  }

  async connect() {
    if (!navigator.bluetooth) {
      throw new Error("此浏览器不支持 Web Bluetooth。请使用 Android Chrome / Edge，或 Bluefy。");
    }

    const device = await navigator.bluetooth.requestDevice({
      filters: [{ services: [SERVICE_UUID] }],
      optionalServices: [SERVICE_UUID],
    });

    return this.attach(device);
  }

  async attach(device) {
    if (this.connected) this.disconnect();

    this.device = device;
    this.device.addEventListener("gattserverdisconnected", this._handleGattDisconnected);

    try {
      this.server = await device.gatt.connect();
      this.service = await this.server.getPrimaryService(SERVICE_UUID);
      this.rx = await this.service.getCharacteristic(RX_UUID);
      this.tx = await this.service.getCharacteristic(TX_UUID);

      await this.tx.startNotifications();
      this.tx.addEventListener("characteristicvaluechanged", this._handleNotification);

      this.connected = true;
      this.rxBuffer = "";
      this.decoder = new TextDecoder();
      this.writeLock = Promise.resolve();

      const hello = await this.send("hello", {}, 8000);
      this.info = hello.data || {};
      this.authenticated = Boolean(this.info.authenticated);
      return this.info;
    } catch (error) {
      this._teardown(false);
      try {
        if (device.gatt.connected) device.gatt.disconnect();
      } catch {
        /* ignore */
      }
      throw error;
    }
  }

  async authenticate(pin) {
    const response = await this.send("auth", { pin }, 10000, true);
    this.authenticated = Boolean(response.data && response.data.authenticated);
    this.log("✓", "authenticated");
    return response;
  }

  disconnect() {
    const device = this.device;
    this._teardown(true);
    try {
      if (device && device.gatt.connected) device.gatt.disconnect();
    } catch {
      /* ignore */
    }
  }

  _teardown(notify) {
    this.connected = false;
    this.authenticated = false;
    this.rxBuffer = "";

    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error("蓝牙连接已断开"));
    }
    this.pending.clear();

    if (this.tx) {
      try {
        this.tx.removeEventListener("characteristicvaluechanged", this._handleNotification);
      } catch {
        /* ignore */
      }
    }
    this.server = null;
    this.service = null;
    this.rx = null;
    this.tx = null;

    if (notify && this.onDisconnect) this.onDisconnect();
  }

  _handleGattDisconnected() {
    const wasConnected = this.connected;
    this._teardown(false);
    if (wasConnected && this.onDisconnect) this.onDisconnect();
  }

  _handleNotification(event) {
    const value = event.target.value;
    this.rxBuffer += this.decoder.decode(value, { stream: true });
    if (this.rxBuffer.length > 32768) this.rxBuffer = "";

    let newline = this.rxBuffer.indexOf("\n");
    while (newline >= 0) {
      const line = this.rxBuffer.slice(0, newline).trim();
      this.rxBuffer = this.rxBuffer.slice(newline + 1);
      if (line) this._dispatch(line);
      newline = this.rxBuffer.indexOf("\n");
    }
  }

  _dispatch(line) {
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      this.log("!", "bad-json", line.slice(0, 160));
      return;
    }

    if (typeof message.id === "number" && this.pending.has(message.id)) {
      const entry = this.pending.get(message.id);
      this.pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.ok) {
        entry.resolve(message);
      } else {
        const error = new Error(message.message || message.error || "命令失败");
        error.code = message.error || "command_failed";
        entry.reject(error);
      }
      return;
    }

    if (message.event) {
      this.log("←", message.event, "");
      if (this.onEvent) this.onEvent(message);
      return;
    }

    this.log("←", "message", line.slice(0, 200));
  }

  async _writeText(text) {
    const task = this.writeLock.then(() => this._writeBytes(text));
    this.writeLock = task.catch(() => {});
    return task;
  }

  async _writeBytes(text) {
    if (!this.connected || !this.rx) throw new Error("蓝牙未连接");

    const bytes = this.encoder.encode(text);
    for (let offset = 0; offset < bytes.length; offset += WRITE_CHUNK) {
      if (!this.connected) throw new Error("蓝牙连接已断开");
      const chunk = bytes.slice(offset, offset + WRITE_CHUNK);
      if (this.rx.properties.write) {
        await this.rx.writeValue(chunk);
      } else if (this.rx.writeValueWithoutResponse) {
        await this.rx.writeValueWithoutResponse(chunk);
      } else {
        throw new Error("该 BLE 特征不支持写入");
      }
      if (offset + WRITE_CHUNK < bytes.length) await sleep(12);
    }
  }

  send(cmd, params = {}, timeout = 20000, quiet = false) {
    if (!this.connected) return Promise.reject(new Error("蓝牙未连接"));

    const id = this.nextId++;
    const payload = { id, cmd, ...params };
    const line = JSON.stringify(payload) + "\n";

    if (!quiet) this.log("→", cmd, escapeForLog(sanitize(params)));

    const promise = new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("命令超时，请重试"));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
    });

    this._writeText(line).catch((error) => {
      const entry = this.pending.get(id);
      if (!entry) return;
      this.pending.delete(id);
      clearTimeout(entry.timer);
      entry.reject(error);
    });

    return promise;
  }
}

/* ------------------------------------------------------------------------- */
/* UI                                                                        */
/* ------------------------------------------------------------------------- */

const ble = new ClockBLE();
const state = {
  info: null,
  status: null,
  config: null,
  scan: [],
  cal: null,
  boardCal: null,
  clockEpoch: null,
  clockTz: 480,
  clockFetched: 0,
};

let toastTimer = null;
let pollTimer = null;
let deferredInstall = null;

function toast(message, kind = "") {
  const element = $("#toast");
  element.textContent = message;
  element.className = `toast show ${kind}`.trim();
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    element.className = "toast";
  }, 3200);
}

function logLine(message) {
  const log = $("#log");
  if (!log) return;
  const time = new Date().toLocaleTimeString("zh-CN", { hour12: false });
  const line = `[${time}] ${message}`;
  log.textContent += `${line}\n`;
  const lines = log.textContent.split("\n");
  if (lines.length > 220) log.textContent = lines.slice(-220).join("\n");
  log.scrollTop = log.scrollHeight;
}

function setBusy(button, busy, text) {
  if (!button) return;
  if (busy) {
    if (!button.dataset.label) button.dataset.label = button.textContent;
    button.disabled = true;
    if (text) button.textContent = text;
  } else {
    button.disabled = false;
    if (button.dataset.label) {
      button.textContent = button.dataset.label;
      delete button.dataset.label;
    }
  }
}

function setConnectedUI(connected, detail = "") {
  const bar = $("#connBar");
  bar.classList.toggle("connected", connected);
  $("#connText").textContent = connected ? "蓝牙已连接" : "未连接";
  $("#connDetail").textContent = detail;
  $("#connectBtn").textContent = connected ? "断开" : "连接蓝牙";
}

function buildTimezoneOptions() {
  const select = $("#tzSelect");
  select.replaceChildren();
  const names = new Map([
    [480, "中国标准时间"],
    [0, "UTC"],
    [60, "中欧时间"],
    [-300, "美国东部"],
    [-480, "美国太平洋"],
    [540, "日本 / 韩国"],
    [570, "澳大利亚中部"],
    [345, "尼泊尔"],
  ]);

  for (let minutes = -720; minutes <= 840; minutes += 15) {
    const sign = minutes >= 0 ? "+" : "-";
    const absolute = Math.abs(minutes);
    const hh = String(Math.floor(absolute / 60)).padStart(2, "0");
    const mm = String(absolute % 60).padStart(2, "0");
    const option = document.createElement("option");
    option.value = String(minutes);
    option.textContent = `UTC${sign}${hh}:${mm}${names.has(minutes) ? ` · ${names.get(minutes)}` : ""}`;
    select.appendChild(option);
  }
  select.value = "480";
}

function tabTo(name) {
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.classList.toggle("active", tab.dataset.tab === name);
  });
  document.querySelectorAll(".panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `panel-${name}`);
  });
}

function friendlyError(error) {
  if (!error) return "未知错误";
  if (error.name === "NotFoundError") {
    return "未找到时钟。请确认已上电、蓝牙正在广播，并靠近设备。";
  }
  if (error.name === "SecurityError") {
    return "蓝牙被浏览器拦截。请通过 HTTPS 打开本页，并允许蓝牙权限。";
  }
  if (error.name === "NetworkError") {
    return "蓝牙连接中断，请重新连接。";
  }
  const map = {
    auth_required: "请先输入 PIN 解锁。",
    auth_failed: "PIN 不正确。",
    auth_locked: "PIN 错误次数过多，请等待 30 秒。",
    wifi_offline: "时钟还没有连上 WiFi。",
    save_failed: "保存失败，请重试。",
    scan_failed: "WiFi 扫描失败。",
    bad_wifi: "WiFi 名称或密码长度不正确。",
    bad_pattern: "测试图案必须是 8 位，只能包含 0-9 或 _。",
    bad_digit_map: "数字映射必须是 0-9 的一个排列。",
    bad_board_map: "板序映射必须是 0-7 的一个排列。",
  };
  if (error.code && map[error.code]) return map[error.code];
  return error.message || String(error);
}

async function askPin() {
  const dialog = $("#pinDialog");
  const input = $("#pinInput");
  if (dialog.open) dialog.close();
  input.value = "";

  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (dialog.open) dialog.close();
      resolve(value);
    };

    $("#pinSubmit").onclick = () => {
      const pin = input.value.trim();
      if (!/^\d{6}$/.test(pin)) {
        toast("请输入 6 位数字 PIN", "error");
        return;
      }
      finish(pin);
    };
    $("#pinCancel").onclick = () => finish(null);
    dialog.oncancel = (event) => {
      event.preventDefault();
      finish(null);
    };
    input.onkeydown = (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        $("#pinSubmit").click();
      }
    };

    dialog.showModal();
    setTimeout(() => input.focus(), 80);
  });
}

async function connectFlow() {
  if (!navigator.bluetooth) {
    toast("此浏览器不支持 Web Bluetooth。Android 请用 Chrome / Edge；iOS 可尝试 Bluefy。", "error");
    return;
  }

  const button = $("#connectBtn");
  setBusy(button, true, "连接中…");
  try {
    const info = await ble.connect();
    state.info = info;

    if (info.first_boot) {
      toast("首次上电：PIN 会显示在时钟上（12_34_56，约 20 秒），也可从串口查看");
    }

    if (!info.authenticated) {
      let authenticated = false;
      for (let attempt = 0; attempt < 3 && ble.connected; attempt += 1) {
        const pin = await askPin();
        if (!pin) break;
        try {
          await ble.authenticate(pin);
          authenticated = true;
          break;
        } catch (error) {
          toast(friendlyError(error), "error");
        }
      }
      if (!authenticated) {
        ble.disconnect();
        throw new Error("未解锁设备");
      }
    }

    setConnectedUI(true, `${info.name || "GlowClock"} · ${info.fw || ""}`);
    toast("蓝牙已连接");
    await refreshAll();
  } catch (error) {
    toast(friendlyError(error), "error");
    ble.disconnect();
  } finally {
    setBusy(button, false);
    setConnectedUI(ble.connected, ble.connected ? `${state.info?.name || "GlowClock"}` : "");
  }
}

async function refreshStatus(quiet = false) {
  if (!ble.connected) return;
  const response = await ble.send("status", {}, 12000, quiet);
  state.status = response.data || {};
  applyStatus();
}

async function refreshConfig(quiet = false) {
  if (!ble.connected) return;
  const response = await ble.send("config.get", {}, 12000, quiet);
  state.config = response.data || {};
  applyConfig();
}

async function refreshAll() {
  try {
    await refreshStatus();
    await refreshConfig();
  } catch (error) {
    if (ble.connected) toast(friendlyError(error), "error");
  }
}

function sourceLabel(source) {
  const map = { ntp: "NTP 自动校时", manual: "手机手动校准", none: "未校时" };
  return map[source] || source || "—";
}

function wifiStateLabel(stateName) {
  const map = {
    connected: "已连接",
    connecting: "连接中",
    failed: "连接失败",
    no_ssid: "找不到该网络",
    idle: "未配置",
  };
  return map[stateName] || stateName || "—";
}

function clearStatusUI() {
  state.clockEpoch = null;
  $("#wifiState").textContent = "—";
  $("#wifiSsid").textContent = "—";
  $("#wifiIp").textContent = "—";
  $("#wifiRssi").textContent = "—";
  $("#clockBig").textContent = "--:--:--";
  $("#clockSub").textContent = "未连接";
  $("#timeSource").textContent = "—";
  $("#syncAge").textContent = "—";
  $("#deviceTime").textContent = "—";
  $("#fwVersion").textContent = "—";
}

function tickClock() {
  if (!ble.connected || !state.status?.time?.synced || state.clockEpoch == null) return;
  const elapsed = Math.floor((Date.now() - state.clockFetched) / 1000);
  const date = new Date((state.clockEpoch + elapsed + state.clockTz * 60) * 1000);
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  $("#clockBig").textContent = `${hh}:${mm}:${ss}`;
}

function applyStatus() {
  const status = state.status;
  if (!status) return;
  const wifi = status.wifi || {};
  const time = status.time || {};

  $("#wifiState").textContent = wifiStateLabel(wifi.state);
  $("#wifiSsid").textContent = wifi.ssid || "—";
  $("#wifiIp").textContent = wifi.ip || "—";
  $("#wifiRssi").textContent = wifi.connected ? `${wifi.rssi} dBm` : "—";

  if (time.synced) {
    const epoch = Number(time.epoch);
    if (Number.isFinite(epoch) && epoch > 1700000000) {
      state.clockEpoch = epoch;
      state.clockTz = Number.isFinite(Number(time.tz_offset_min)) ? Number(time.tz_offset_min) : 480;
      state.clockFetched = Date.now();
    }
  }

  if (time.synced && time.local) {
    const parts = String(time.local).split(" ");
    $("#clockBig").textContent = parts[1] || "--:--:--";
    $("#clockSub").textContent = `${parts[0] || ""} · ${sourceLabel(time.source)}`;
    $("#deviceTime").textContent = time.local;
    tickClock();
  } else {
    $("#clockBig").textContent = "--:--:--";
    $("#clockSub").textContent = wifi.connected ? "等待 NTP 校时" : "等待联网";
    $("#deviceTime").textContent = "—";
  }

  $("#timeSource").textContent = sourceLabel(time.source);
  if (time.synced && Number.isFinite(time.sync_age_sec)) {
    const age = time.sync_age_sec;
    $("#syncAge").textContent = age < 90 ? `${age} 秒前` : `${Math.floor(age / 60)} 分钟前`;
  } else {
    $("#syncAge").textContent = "—";
  }
  $("#fwVersion").textContent = state.info?.fw || "—";

  $("#connDetail").textContent = state.info
    ? `${state.info.name || "GlowClock"}${time.synced ? " · 已校时" : ""}`
    : "";
}

function applyConfig() {
  const config = state.config;
  if (!config) return;

  if (config.tz_offset_min !== undefined) $("#tzSelect").value = String(config.tz_offset_min);
  $("#ntpInput").value = config.ntp || "";
  $("#nightEnabled").checked = Boolean(config.night?.enabled);
  $("#nightStart").value = config.night?.start || "23:00";
  $("#nightEnd").value = config.night?.end || "07:00";
  $("#deviceNameInput").value = config.device_name || "";

  if (!state.cal && !state.boardCal) {
    const step = $("#calStep");
    step.classList.toggle("active", !config.calibrated);
    step.textContent = config.calibrated
      ? "已校准。若某位数字不亮或错位，可重新校准。"
      : "未校准：建议先完成数字 → LED 校准。";
  }
}

function renderWifiList() {
  const list = $("#wifiList");
  list.replaceChildren();

  if (!state.scan.length) {
    const empty = document.createElement("p");
    empty.className = "muted";
    empty.textContent = "未发现网络。请确认路由器开启了 2.4 GHz，并靠近时钟。";
    list.appendChild(empty);
    return;
  }

  for (const network of state.scan) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "wifi-item";

    const bars = document.createElement("span");
    bars.className = "bars";
    const level = network.rssi >= -55 ? 4 : network.rssi >= -67 ? 3 : network.rssi >= -78 ? 2 : 1;
    for (let i = 0; i < 4; i += 1) {
      const bar = document.createElement("i");
      if (i < level) bar.className = "on";
      bars.appendChild(bar);
    }

    const name = document.createElement("span");
    name.className = "name";
    name.textContent = network.ssid;

    const meta = document.createElement("span");
    meta.className = "meta";
    meta.textContent = `${network.secure ? "加密" : "开放"} · ${network.rssi} dBm`;

    button.append(bars, name, meta);
    button.addEventListener("click", () => {
      $("#ssidInput").value = network.ssid;
      if (network.secure) $("#passInput").focus();
    });
    list.appendChild(button);
  }
}

function handleEvent(message) {
  if (message.event === "wifi.scan") {
    state.scan = Array.isArray(message.networks) ? message.networks : [];
    renderWifiList();
    return;
  }

  if (message.event === "wifi") {
    if (state.status) state.status.wifi = { ...state.status.wifi, ...message };
    applyStatus();
    if (message.connected) {
      toast(`WiFi 已连接：${message.ssid || ""}`);
      setTimeout(() => refreshAll().catch(() => {}), 1200);
    } else if (message.state === "failed" || message.state === "no_ssid") {
      toast(wifiStateLabel(message.state), "error");
    }
    return;
  }

  if (message.event === "time") {
    if (state.status) state.status.time = { ...state.status.time, ...message };
    applyStatus();
    if (message.synced) toast("已完成 NTP 校时");
    return;
  }
}

async function scanWifi() {
  if (!ble.connected) {
    toast("请先连接蓝牙", "error");
    return;
  }
  const button = $("#scanBtn");
  setBusy(button, true, "扫描中…");
  state.scan = [];
  $("#wifiList").replaceChildren();
  const loading = document.createElement("p");
  loading.className = "muted";
  loading.textContent = "正在扫描 2.4 GHz 网络…";
  $("#wifiList").appendChild(loading);

  try {
    await ble.send("wifi.scan", {}, 35000);
    if (!state.scan.length) renderWifiList();
  } catch (error) {
    toast(friendlyError(error), "error");
    renderWifiList();
  } finally {
    setBusy(button, false);
  }
}

async function saveWifi() {
  const ssid = $("#ssidInput").value.trim();
  const pass = $("#passInput").value;
  if (!ssid) {
    toast("请输入 WiFi 名称", "error");
    return;
  }

  const button = $("#saveWifiBtn");
  setBusy(button, true, "保存中…");
  try {
    await ble.send("wifi.set", { ssid, pass }, 15000);
    toast("已保存，正在连接 WiFi…");
    setTimeout(() => refreshStatus().catch(() => {}), 1800);
    setTimeout(() => refreshStatus().catch(() => {}), 6000);
  } catch (error) {
    toast(friendlyError(error), "error");
  } finally {
    setBusy(button, false);
  }
}

async function forgetWifi() {
  if (!window.confirm("确定让时钟忘记当前 WiFi 吗？")) return;
  try {
    await ble.send("wifi.forget");
    toast("已清除 WiFi");
    await refreshStatus();
  } catch (error) {
    toast(friendlyError(error), "error");
  }
}

async function syncNow() {
  if (!state.status?.wifi?.connected) {
    toast("时钟还没有连上 WiFi", "error");
    return;
  }
  const button = $("#syncNowBtn");
  setBusy(button, true, "校时中…");
  try {
    await ble.send("time.sync");
    toast("已请求 NTP 校时");
    setTimeout(() => refreshStatus().catch(() => {}), 2000);
    setTimeout(() => refreshStatus().catch(() => {}), 6000);
  } catch (error) {
    toast(friendlyError(error), "error");
  } finally {
    setBusy(button, false);
  }
}

async function setPhoneTime() {
  const epoch = Math.floor(Date.now() / 1000);
  try {
    await ble.send("time.set", { epoch });
    toast("已用手机时间校准");
    await refreshStatus();
  } catch (error) {
    toast(friendlyError(error), "error");
  }
}

async function saveTimeConfig() {
  const tz = Number($("#tzSelect").value);
  const ntp = $("#ntpInput").value.trim() || "ntp.aliyun.com";
  const button = $("#saveTimeBtn");
  setBusy(button, true, "保存中…");
  try {
    await ble.send("config.set", { tz_offset_min: tz, ntp });
    toast("时区 / NTP 已保存");
    await refreshConfig();
    await refreshStatus(true);
  } catch (error) {
    toast(friendlyError(error), "error");
  } finally {
    setBusy(button, false);
  }
}

async function saveNight() {
  const enabled = $("#nightEnabled").checked;
  const start = $("#nightStart").value || "23:00";
  const end = $("#nightEnd").value || "07:00";
  try {
    await ble.send("config.set", { night: { enabled, start, end } });
    toast("夜间设置已保存");
    await refreshConfig();
  } catch (error) {
    toast(friendlyError(error), "error");
  }
}

async function showTestPattern() {
  const pattern = $("#testPattern").value.trim();
  if (!/^[0-9_]{8}$/.test(pattern)) {
    toast("测试图案必须是 8 位，只能包含 0-9 或 _", "error");
    return;
  }
  try {
    await ble.send("display.test", { pattern });
    toast("测试图案已显示（30 秒后自动退出）");
  } catch (error) {
    toast(friendlyError(error), "error");
  }
}

async function cycleTest() {
  try {
    await ble.send("display.test", { mode: "cycle" });
    toast("循环测试已开始（30 秒）");
  } catch (error) {
    toast(friendlyError(error), "error");
  }
}

async function normalDisplay() {
  try {
    await ble.send("display.normal");
    toast("已恢复正常显示");
  } catch (error) {
    toast(friendlyError(error), "error");
  }
}

function buildCalibrationButtons() {
  const container = $("#calDigits");
  container.replaceChildren();

  for (let digit = 0; digit <= 9; digit += 1) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = String(digit);
    button.disabled = true;
    button.addEventListener("click", () => assignCalibrationDigit(digit));
    container.appendChild(button);
  }

  const skip = document.createElement("button");
  skip.type = "button";
  skip.className = "small";
  skip.textContent = "不亮 / 跳过";
  skip.disabled = true;
  skip.addEventListener("click", () => {
    if (!state.cal) return;
    state.cal.led += 1;
    nextCalibrationLed();
  });
  container.appendChild(skip);
}

function setCalibrationButtonsEnabled(enabled) {
  $("#calDigits").querySelectorAll("button").forEach((button) => {
    button.disabled = !enabled;
  });
}

async function startCalibration() {
  if (!ble.connected) {
    toast("请先连接蓝牙", "error");
    return;
  }
  state.cal = { map: Array(10).fill(null), led: 0 };
  $("#startCalBtn").disabled = true;
  $("#calStep").classList.add("active");
  $("#calStep").textContent = "准备点亮第 1 颗 LED…";
  buildCalibrationButtons();
  await nextCalibrationLed();
}

async function nextCalibrationLed() {
  if (!state.cal) return;
  if (state.cal.led >= 10) {
    await finishCalibration();
    return;
  }

  const index = state.cal.led;
  try {
    await ble.send("display.led", { index });
    $("#calStep").textContent =
      `第 ${index + 1} 颗 LED 已点亮（LED${index + 1}）。请选择实际亮起的数字：`;
    setCalibrationButtonsEnabled(true);
  } catch (error) {
    toast(friendlyError(error), "error");
    setCalibrationButtonsEnabled(false);
  }
}

async function assignCalibrationDigit(digit) {
  if (!state.cal) return;
  if (state.cal.map[digit] !== null) {
    toast(`数字 ${digit} 已经分配过了`, "error");
    return;
  }

  state.cal.map[digit] = state.cal.led;
  state.cal.led += 1;
  setCalibrationButtonsEnabled(false);
  await nextCalibrationLed();
}

async function finishCalibration() {
  if (!state.cal) return;
  const map = state.cal.map;

  if (map.some((value) => value === null) || new Set(map).size !== 10) {
    toast("还有数字没有分配，校准未保存", "error");
    state.cal = null;
    $("#startCalBtn").disabled = false;
    setCalibrationButtonsEnabled(false);
    $("#calStep").classList.remove("active");
    $("#calStep").textContent = "校准未完成，请重新开始。";
    return;
  }

  try {
    await ble.send("config.set", { digit_map: map });
    await ble.send("display.normal").catch(() => {});
    toast("数字映射已保存");
    $("#calStep").classList.remove("active");
    $("#calStep").textContent = `已保存：${map.join(", ")}`;
    state.cal = null;
    $("#startCalBtn").disabled = false;
    setCalibrationButtonsEnabled(false);
    await refreshConfig();
  } catch (error) {
    toast(friendlyError(error), "error");
    state.cal = null;
    $("#startCalBtn").disabled = false;
    setCalibrationButtonsEnabled(false);
    $("#calStep").classList.remove("active");
    $("#calStep").textContent = "保存失败，请重新校准。";
  }
}

function buildBoardButtons() {
  const container = $("#boardPositions");
  container.replaceChildren();

  for (let position = 0; position < 8; position += 1) {
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = String(position);
    button.disabled = true;
    button.addEventListener("click", () => assignBoardPosition(position));
    container.appendChild(button);
  }
}

function setBoardButtonsEnabled(enabled) {
  $("#boardPositions").querySelectorAll("button").forEach((button) => {
    button.disabled = !enabled;
  });
}

async function startBoardCalibration() {
  if (!ble.connected) {
    toast("请先连接蓝牙", "error");
    return;
  }
  state.boardCal = { map: Array(8).fill(null), phys: 0 };
  $("#startBoardCalBtn").disabled = true;
  $("#boardCalStep").classList.add("active");
  $("#boardCalStep").textContent = "准备点亮第 1 块物理板…";
  buildBoardButtons();
  await nextBoardCalibration();
}

async function nextBoardCalibration() {
  if (!state.boardCal) return;
  if (state.boardCal.phys >= 8) {
    await finishBoardCalibration();
    return;
  }

  const phys = state.boardCal.phys;
  try {
    await ble.send("display.board", { board: phys, led: 8 });
    $("#boardCalStep").textContent =
      `物理板 #${phys + 1}（数据链第 ${phys + 1} 块）已点亮。请选择它在整排中的位置（0 = 最左）：`;
    setBoardButtonsEnabled(true);
  } catch (error) {
    toast(friendlyError(error), "error");
    setBoardButtonsEnabled(false);
  }
}

async function assignBoardPosition(position) {
  if (!state.boardCal) return;
  if (state.boardCal.map[position] !== null) {
    toast(`位置 ${position} 已经分配过了`, "error");
    return;
  }

  state.boardCal.map[position] = state.boardCal.phys;
  state.boardCal.phys += 1;
  setBoardButtonsEnabled(false);
  await nextBoardCalibration();
}

async function finishBoardCalibration() {
  if (!state.boardCal) return;
  const map = state.boardCal.map;

  if (map.some((value) => value === null) || new Set(map).size !== 8) {
    toast("还有位置没有分配，板序未保存", "error");
    state.boardCal = null;
    $("#startBoardCalBtn").disabled = false;
    setBoardButtonsEnabled(false);
    $("#boardCalStep").classList.remove("active");
    $("#boardCalStep").textContent = "板序校准未完成，请重新开始。";
    return;
  }

  try {
    await ble.send("config.set", { board_map: map });
    await ble.send("display.normal").catch(() => {});
    toast("板序映射已保存");
    $("#boardCalStep").classList.remove("active");
    $("#boardCalStep").textContent = `已保存：${map.join(", ")}`;
    state.boardCal = null;
    $("#startBoardCalBtn").disabled = false;
    setBoardButtonsEnabled(false);
    await refreshConfig();
  } catch (error) {
    toast(friendlyError(error), "error");
    state.boardCal = null;
    $("#startBoardCalBtn").disabled = false;
    setBoardButtonsEnabled(false);
    $("#boardCalStep").classList.remove("active");
    $("#boardCalStep").textContent = "保存失败，请重新校准。";
  }
}

async function changePin() {
  const pin = $("#newPin").value.trim();
  if (!/^\d{6}$/.test(pin)) {
    toast("PIN 必须是 6 位数字", "error");
    return;
  }
  try {
    await ble.send("config.set", { pin });
    $("#newPin").value = "";
    toast("PIN 已修改，请牢记");
  } catch (error) {
    toast(friendlyError(error), "error");
  }
}

async function saveDeviceName() {
  const name = $("#deviceNameInput").value.trim();
  try {
    await ble.send("config.set", { device_name: name });
    toast("名称已保存，重启后生效");
  } catch (error) {
    toast(friendlyError(error), "error");
  }
}

async function rebootClock() {
  if (!window.confirm("确定重启时钟吗？")) return;
  try {
    await ble.send("reboot", {}, 5000);
  } catch {
    /* device may drop the link immediately */
  }
  toast("时钟正在重启");
  setTimeout(() => ble.disconnect(), 500);
}

async function factoryReset() {
  if (!window.confirm("恢复出厂设置会清除 WiFi、PIN、校准和时区。继续吗？")) return;
  if (!window.confirm("再次确认：此操作不可撤销。")) return;
  try {
    await ble.send("factory", {}, 5000);
  } catch {
    /* expected */
  }
  toast("已恢复出厂设置，正在重启");
  setTimeout(() => ble.disconnect(), 500);
}

function bindUI() {
  document.querySelectorAll(".tab").forEach((tab) => {
    tab.addEventListener("click", () => tabTo(tab.dataset.tab));
  });

  $("#connectBtn").addEventListener("click", () => {
    if (ble.connected) {
      ble.disconnect();
      toast("已断开蓝牙");
    } else {
      connectFlow();
    }
  });

  $("#scanBtn").addEventListener("click", scanWifi);
  $("#saveWifiBtn").addEventListener("click", saveWifi);
  $("#forgetBtn").addEventListener("click", forgetWifi);
  $("#syncNowBtn").addEventListener("click", syncNow);
  $("#phoneTimeBtn").addEventListener("click", setPhoneTime);
  $("#saveTimeBtn").addEventListener("click", saveTimeConfig);
  $("#testPatternBtn").addEventListener("click", showTestPattern);
  $("#cycleBtn").addEventListener("click", cycleTest);
  $("#normalBtn").addEventListener("click", normalDisplay);
  $("#saveNightBtn").addEventListener("click", saveNight);
  $("#startCalBtn").addEventListener("click", startCalibration);
  $("#startBoardCalBtn").addEventListener("click", startBoardCalibration);
  $("#changePinBtn").addEventListener("click", changePin);
  $("#saveNameBtn").addEventListener("click", saveDeviceName);
  $("#rebootBtn").addEventListener("click", rebootClock);
  $("#factoryBtn").addEventListener("click", factoryReset);

  $("#testPattern").addEventListener("input", (event) => {
    event.target.value = event.target.value.replace(/[^0-9_]/g, "").slice(0, 8);
  });
}

function init() {
  buildTimezoneOptions();
  bindUI();
  setConnectedUI(false);

  const pinForm = $("#pinDialog").querySelector("form");
  if (pinForm) pinForm.addEventListener("submit", (event) => event.preventDefault());

  ble.onEvent = handleEvent;
  ble.onDisconnect = () => {
    state.info = null;
    state.status = null;
    state.config = null;
    clearStatusUI();
    setConnectedUI(false);
    toast("蓝牙连接已断开");
  };
  ble.onLog = (message) => logLine(message);

  if (!navigator.bluetooth) {
    $("#connText").textContent = "此浏览器不支持 Web Bluetooth";
    $("#connDetail").textContent = "Android 请用 Chrome / Edge";
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstall = event;
    $("#installHint").textContent = "可安装到桌面";
    $("#installHint").style.cursor = "pointer";
  });

  $("#installHint").addEventListener("click", async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    await deferredInstall.userChoice;
    deferredInstall = null;
    $("#installHint").textContent = "";
  });

  pollTimer = setInterval(() => {
    if (ble.connected && document.visibilityState === "visible") {
      refreshStatus(true).catch(() => {});
    }
  }, POLL_MS);

  setInterval(tickClock, 1000);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && ble.connected) {
      refreshStatus(true).catch(() => {});
    }
  });
}

init();
