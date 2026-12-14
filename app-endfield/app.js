"use strict";

/* GlowClock BLE companion (Web Bluetooth / PWA), endfield-flavoured UI.
 * Works on Android Chrome/Edge and desktop Chrome. iOS Safari does not expose
 * Web Bluetooth; Bluefy is a possible third-party browser.
 *
 * The BLE transport and the command set are unchanged from app/app.js; this
 * file only rewrites what the screens look like and how the state is rendered.
 */

const SERVICE_UUID = "6f1c0001-3c2a-4f7e-9b1d-8a5e2c7d4b10";
const RX_UUID = "6f1c0002-3c2a-4f7e-9b1d-8a5e2c7d4b10";
const TX_UUID = "6f1c0003-3c2a-4f7e-9b1d-8a5e2c7d4b10";
const WRITE_CHUNK = 20; // conservative: works even with the default 23-byte ATT MTU
const POLL_MS = 5000;
const APP_VERSION = "1.8.2";
const SCREENS = ["overview", "network", "display", "calib", "settings"];

const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const pad2 = (n) => String(n).padStart(2, "0");

function sanitize(params) {
  if (!params || typeof params !== "object") return params || {};
  const copy = { ...params };
  for (const key of ["pin", "pass", "password"]) if (key in copy) copy[key] = "******";
  return copy;
}

/* ------------------------------------------------------------------------- */
/* BLE transport                                                             */
/* ------------------------------------------------------------------------- */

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

    this._handleGattDisconnected = this._handleGattDisconnected.bind(this);
    this._handleNotification = this._handleNotification.bind(this);
  }

  async connect() {
    if (!navigator.bluetooth) {
      throw new Error("此浏览器不支持 Web Bluetooth。请用 Android Chrome / Edge，或 Bluefy。");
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

      const hello = await this.send("hello", {}, 8000, true);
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
    this.rxBuffer += this.decoder.decode(event.target.value, { stream: true });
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
      return;
    }

    if (typeof message.id === "number" && this.pending.has(message.id)) {
      const entry = this.pending.get(message.id);
      this.pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.ok) entry.resolve(message);
      else {
        const error = new Error(message.message || message.error || "命令失败");
        error.code = message.error || "command_failed";
        entry.reject(error);
      }
      return;
    }

    if (message.event && this.onEvent) this.onEvent(message);
  }

  _writeText(text) {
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
      if (this.rx.properties.write) await this.rx.writeValue(chunk);
      else if (this.rx.writeValueWithoutResponse) await this.rx.writeValueWithoutResponse(chunk);
      else throw new Error("该 BLE 特征不支持写入");
      if (offset + WRITE_CHUNK < bytes.length) await sleep(12);
    }
  }

  send(cmd, params = {}, timeout = 20000, quiet = false) {
    if (!this.connected) return Promise.reject(new Error("蓝牙未连接"));

    const id = this.nextId++;
    const line = JSON.stringify({ id, cmd, ...params }) + "\n";
    void quiet;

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
/* state                                                                     */
/* ------------------------------------------------------------------------- */

const ble = new ClockBLE();
const state = {
  screen: "overview",
  info: null,
  status: null,
  config: null,
  scan: [],
  cal: null,
  boardCal: null,
  clockEpoch: null,
  clockTz: 480,
  clockFetched: 0,
  log: [],
  logSeq: 0,
  commands: 0,
  busy: false,
  update: null,
  otaUntil: 0,
};

const CMD_LABELS = {
  hello: "握手",
  auth: "解锁",
  status: "读取状态",
  "config.get": "读取配置",
  "config.set": "写入配置",
  "wifi.scan": "扫描 WiFi",
  "wifi.set": "写入 WiFi",
  "wifi.forget": "清除 WiFi",
  "time.sync": "NTP 校时",
  "time.set": "写入手机时间",
  "display.test": "显示测试图案",
  "display.led": "点亮 LED",
  "display.board": "点亮灯板",
  "display.normal": "恢复正常显示",
  reboot: "重启时钟",
  factory: "恢复出厂",
};

const labelFor = (cmd) => CMD_LABELS[cmd] || cmd;

/* The clock's own default plus the fallbacks it rotates through. */
const NTP_SERVERS = [
  { host: "ntp.aliyun.com", label: "阿里云" },
  { host: "ntp.tencent.com", label: "腾讯" },
  { host: "cn.pool.ntp.org", label: "中国池" },
  { host: "pool.ntp.org", label: "国际池" },
  { host: "time.cloudflare.com", label: "Cloudflare" },
  { host: "time.google.com", label: "Google" },
  { host: "ntp.ntsc.ac.cn", label: "国家授时" },
  { host: "time.windows.com", label: "Windows" },
];

function compareVersion(left, right) {
  const parse = (value) =>
    String(value || "")
      .split(/[^0-9]+/)
      .filter((part) => part !== "")
      .map(Number);
  const a = parse(left);
  const b = parse(right);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i] || 0;
    const y = b[i] || 0;
    if (x !== y) return x > y ? 1 : -1;
  }
  return 0;
}

/* ------------------------------------------------------------------------- */
/* small UI helpers                                                          */
/* ------------------------------------------------------------------------- */

function toast(text, ms = 2200) {
  const el = document.createElement("div");
  el.className = "ef-toast";
  el.setAttribute("role", "status");
  el.textContent = text;
  document.body.append(el);
  setTimeout(async () => {
    el.classList.add("is-closing");
    await settled(el);
    el.remove();
  }, ms);
  return el;
}

let noticeEl = null;
let noticeTimer = 0;
function notice(text, flag = "注意") {
  if (!text) return;
  const host = document.querySelector(".gc-screen:not([hidden]) .gc-content");
  if (!host) return;
  if (noticeEl) noticeEl.remove();
  clearTimeout(noticeTimer);
  const el = document.createElement("p");
  el.className = "ef-notice ef-in-wipe";
  el.dataset.flag = flag;
  el.textContent = text;
  host.prepend(el);
  noticeEl = el;
  noticeTimer = setTimeout(() => {
    el.classList.add("ef-out-wipe");
    setTimeout(() => el.remove(), 260);
    noticeEl = null;
  }, 8000);
}

const settled = (el) =>
  new Promise((done) => {
    if (reduced() || !el.getAnimations({ subtree: true }).length) return done();
    Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished)).then(() => done());
  });

async function closeDialog(dialog, value) {
  if (!dialog.open || dialog.classList.contains("is-closing")) return;
  dialog.classList.add("is-closing");
  await settled(dialog);
  dialog.classList.remove("is-closing");
  dialog.close(value);
}

function wireDialog(dialog) {
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    closeDialog(dialog);
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) closeDialog(dialog); // the backdrop
  });
}

let confirmResolve = null;
function confirmAsk({ title, text, ok = "确定", danger = false }) {
  const dialog = $("#confirmDialog");
  const okBtn = $("#confirmOk");
  $("#confirmTitle").textContent = title;
  $("#confirmText").textContent = text;
  okBtn.textContent = ok;
  okBtn.classList.toggle("danger", danger);
  if (dialog.open) dialog.close();
  dialog.showModal();
  return new Promise((resolve) => {
    confirmResolve = (value) => {
      confirmResolve = null;
      resolve(value);
    };
  });
}
function finishConfirm(value) {
  const resolve = confirmResolve;
  confirmResolve = null;
  closeDialog($("#confirmDialog"));
  if (resolve) resolve(value);
}

function setBusy(button, busy, text) {
  if (!button) return;
  if (busy) {
    if (!button.dataset.label) button.dataset.label = button.textContent;
    button.disabled = true;
    button.setAttribute("aria-busy", "true");
    if (text) button.textContent = text;
  } else {
    button.disabled = false;
    button.removeAttribute("aria-busy");
    if (button.dataset.label) {
      button.textContent = button.dataset.label;
      delete button.dataset.label;
    }
  }
}

function flashDone(button, label) {
  button.removeAttribute("aria-busy");
  button.classList.remove("is-done");
  void button.offsetWidth;
  button.classList.add("is-done");
  const restore = button.dataset.label || button.textContent;
  if (label) {
    button.textContent = label;
    setTimeout(() => (button.textContent = restore), 1100);
  }
  setTimeout(() => button.classList.remove("is-done"), 620);
}

function friendlyError(error) {
  if (!error) return "未知错误";
  if (error.name === "NotFoundError") return "没找到时钟。确认它已上电、蓝牙已打开。";
  if (error.name === "SecurityError") return "蓝牙被浏览器拦截。请用 HTTPS 打开本页，并允许蓝牙权限。";
  if (error.name === "NetworkError") return "蓝牙连接中断，请重新连接。";
  const map = {
    auth_required: "请先输入 PIN 解锁。",
    auth_failed: "PIN 不正确。",
    auth_locked: "PIN 错误次数过多，请等 30 秒再试。",
    wifi_offline: "时钟还没有连上 WiFi。",
    save_failed: "保存失败，请重试。",
    scan_failed: "WiFi 扫描失败。",
    bad_wifi: "WiFi 名称或密码长度不对。",
    bad_pattern: "测试图案必须是 8 位，只能有 0-9 或 _。",
    bad_digit_map: "数字映射必须是 0-9 的一个排列。",
    bad_board_map: "板序映射必须是 0-7 的一个排列。",
  };
  if (error.code && map[error.code]) return map[error.code];
  return error.message || String(error);
}

/* ------------------------------------------------------------------------- */
/* theme                                                                     */
/* ------------------------------------------------------------------------- */

const html = document.documentElement;
const systemDarkQuery = matchMedia("(prefers-color-scheme: dark)");
const THEME_KEY = "theme";

/* "system" (follow the phone), "light" or "dark" (a pinned choice).
 * The Android shell cannot be trusted for prefers-color-scheme inside a WebView,
 * so it passes the phone's night mode in as window.__gcSystemDark. */
const previewTheme = () => {
  try {
    const value = new URLSearchParams(location.search).get("theme");
    return value === "light" || value === "dark" ? value : null;
  } catch {
    return null;
  }
};

function themeMode() {
  const preview = previewTheme();
  if (preview) return preview;
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === "light" || saved === "dark") return saved;
  } catch {}
  return "system";
}

const systemDark = () =>
  typeof window.__gcSystemDark === "boolean" ? window.__gcSystemDark : systemDarkQuery.matches;

const isDark = () => html.dataset.theme === "dark";

function syncThemeControls() {
  const mode = themeMode();
  $$("[data-theme-toggle]").forEach((b) => b.setAttribute("aria-pressed", String(isDark())));
  $$('input[name="theme"]').forEach((radio) => {
    radio.checked = radio.value === mode;
  });
  const state = $("#themeState");
  if (state) state.textContent = { system: "跟随系统", light: "浅色", dark: "深色" }[mode];
}

function applyTheme() {
  const mode = themeMode();
  const dark = mode === "system" ? systemDark() : mode === "dark";
  // always an explicit attribute: one source of truth in every container
  html.dataset.theme = dark ? "dark" : "light";
  const meta = $("#themeColor");
  if (meta) meta.setAttribute("content", dark ? "#1b1a17" : "#f3f1ea");
  syncThemeControls();
  // the Android shell colours its status bar from this
  window.dispatchEvent(new Event("glowtheme"));
}

function setTheme(mode) {
  try {
    if (mode === "system") localStorage.removeItem(THEME_KEY);
    else localStorage.setItem(THEME_KEY, mode);
  } catch {}
  applyTheme();
}

function flipTheme() {
  setTheme(isDark() ? "light" : "dark");
}

/* the shell calls this when the phone's night mode changes */
window.gcNightChanged = () => {
  if (themeMode() === "system") applyTheme();
};

function wireTheme() {
  applyTheme();

  $$("[data-theme-toggle]").forEach((button) =>
    button.addEventListener("click", (event) => {
      if (reduced() || !document.startViewTransition) return flipTheme();
      try {
        const box = button.getBoundingClientRect();
        const x = event.clientX || box.left + box.width / 2;
        const y = event.clientY || box.top + box.height / 2;
        const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
        html.classList.add("ef-theming");
        const t = document.startViewTransition(flipTheme);
        t.ready.then(() =>
          html.animate(
            { clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] },
            {
              duration: Math.max(240, Math.min(600, r / 3)),
              easing: "cubic-bezier(0.7, 0, 0.2, 1)",
              pseudoElement: "::view-transition-new(root)",
            },
          ),
        );
        t.finished.finally(() => html.classList.remove("ef-theming"));
      } catch {
        flipTheme();
      }
    }),
  );

  $$('input[name="theme"]').forEach((radio) =>
    radio.addEventListener("change", () => {
      if (radio.checked) setTheme(radio.value);
    }),
  );

  // a browser follows the media query; the shell pushes window.__gcSystemDark
  systemDarkQuery.addEventListener("change", () => {
    if (themeMode() === "system") applyTheme();
  });
}

/* ------------------------------------------------------------------------- */
/* navigation                                                                */
/* ------------------------------------------------------------------------- */

function nav(name, { push = true, force = false } = {}) {
  if (onboard.active && !force) return;
  if (!SCREENS.includes(name)) name = "overview";
  state.screen = name;
  $$(".gc-screen").forEach((section) => (section.hidden = section.id !== `scr-${name}`));
  $$(".ef-tabbar a").forEach((a) => {
    if (a.dataset.tab === name) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  const titles = { overview: "总览", network: "配网", display: "显示", calib: "校准", settings: "设置" };
  document.title = `${titles[name]} · 辉光时钟`;
  if (push) history.replaceState(null, "", `#${name}`);
  window.scrollTo(0, 0);
  playEntrance();
}

function playEntrance() {
  if (reduced()) return;
  const screen = document.querySelector(".gc-screen:not([hidden])");
  if (!screen) return;
  screen.querySelectorAll(".ef-in-power").forEach((el, i) => {
    el.style.setProperty("--i", String(i));
    el.style.animation = "none";
    void el.offsetWidth;
    el.style.animation = "";
  });
}

/* ------------------------------------------------------------------------- */
/* log                                                                       */
/* ------------------------------------------------------------------------- */

function nowClock() {
  const d = new Date();
  return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
}

function addLog(name, ok, ms) {
  const entry = {
    n: ++state.logSeq,
    time: nowClock(),
    name: labelFor(name),
    ok,
    ms: Math.max(0, Math.round(ms || 0)),
  };
  state.log.unshift(entry);
  if (state.log.length > 40) state.log.pop();
  state.commands += 1;
  $("#figCmd").textContent = pad2(state.commands);
  $("#setCmd").textContent = `${state.commands} 条`;
  renderLog();
}

function renderLog() {
  const list = $("#ovLog");
  const full = $("#setLog");
  const rows = state.log;
  $("#ovLogEmpty").hidden = rows.length > 0;
  $("#setLogEmpty").hidden = rows.length > 0;

  const build = (li) => {
    const row = document.createElement("div");
    row.className = "ef-record";
    const tag = document.createElement("span");
    tag.className = "ef-tag";
    if (li.n === state.logSeq) tag.classList.add("is-current");
    tag.textContent = `No.${String(li.n).padStart(3, "0")}`;
    const time = document.createElement("time");
    time.className = "ef-field";
    time.textContent = li.time;
    const name = document.createElement("span");
    name.className = "name ef-read";
    name.textContent = li.name;
    const result = document.createElement("span");
    result.className = "ef-field";
    result.textContent = li.ok ? `${li.ms} ms` : "失败";
    row.append(tag, time, name, result);
    return row;
  };

  const paint = (container, limit) => {
    container.replaceChildren();
    for (const item of rows.slice(0, limit)) {
      const li = document.createElement("li");
      li.append(build(item));
      container.append(li);
    }
  };
  paint(list, 4);
  paint(full, 30);
}

/* ------------------------------------------------------------------------- */
/* the eight boards                                                          */
/* ------------------------------------------------------------------------- */

const OSC = ["–", "–", "", "–", "–", "", "–", "–"];
const LAYOUT = ["H", "H", "", "M", "M", "", "S", "S"];

function buildBoards(container, values) {
  container.replaceChildren();
  values.forEach((value, index) => {
    const cell = document.createElement("span");
    cell.className = "gc-cell";
    const blank = index === 2 || index === 5;
    if (blank) cell.classList.add("is-blank");
    const big = document.createElement("b");
    big.textContent = value || "";
    const idx = document.createElement("i");
    idx.textContent = pad2(index + 1);
    cell.append(big, idx);
    container.append(cell);
  });
}

function updateBoards(values) {
  const cells = $$("#boards .gc-cell");
  values.forEach((value, index) => {
    const big = cells[index]?.querySelector("b");
    if (big && big.textContent !== value) big.textContent = value;
  });
  $("#boards").setAttribute("aria-label", `8 组灯板当前读数 ${values.filter(Boolean).join(" ")}`);
}

function localParts(epoch, tzMin) {
  const d = new Date((epoch + tzMin * 60) * 1000);
  return {
    y: d.getUTCFullYear(),
    mo: pad2(d.getUTCMonth() + 1),
    d: pad2(d.getUTCDate()),
    hh: pad2(d.getUTCHours()),
    mi: pad2(d.getUTCMinutes()),
    ss: pad2(d.getUTCSeconds()),
    wd: "日一二三四五六"[d.getUTCDay()],
  };
}

function tzLabel(minutes) {
  const sign = minutes >= 0 ? "+" : "-";
  const abs = Math.abs(minutes);
  return `UTC${sign}${pad2(Math.floor(abs / 60))}:${pad2(abs % 60)}`;
}

/* ------------------------------------------------------------------------- */
/* rendering the device state                                                */
/* ------------------------------------------------------------------------- */

function sourceLabel(source) {
  return { ntp: "NTP 自动校时", manual: "手机手动校准", none: "未校时" }[source] || source || "未校时";
}

function wifiStateLabel(name) {
  return {
    connected: "已连接",
    connecting: "连接中",
    failed: "连接失败",
    no_ssid: "找不到该网络",
    idle: "未配置",
  }[name] || name || "未配置";
}

function clockStateChip(text, kind) {
  const chip = $("#clockState");
  chip.textContent = text;
  chip.classList.toggle("is-alert", kind === "alert");
  chip.classList.toggle("is-draft", kind === "draft");
}

function netStateChip(text, kind) {
  const chip = $("#netState");
  chip.textContent = text;
  chip.classList.toggle("is-alert", kind === "alert");
  chip.classList.toggle("is-draft", kind === "draft");
}

function syncAgeLabel(seconds) {
  if (!Number.isFinite(seconds)) return "—";
  if (seconds < 90) return `${Math.round(seconds)} 秒前`;
  if (seconds < 5400) return `${Math.round(seconds / 60)} 分钟前`;
  return `${(seconds / 3600).toFixed(1)} 小时前`;
}

function applyStatus() {
  const status = state.status;
  if (!status) return;
  const wifi = status.wifi || {};
  const time = status.time || {};

  const wifiText = wifiStateLabel(wifi.state);
  $("#ovWifi").textContent = wifiText;
  $("#netState").textContent = wifiText;
  netStateChip(wifiText, wifi.connected ? null : "alert");
  $("#ovSsid").textContent = wifi.ssid || "—";
  $("#netSsid").textContent = wifi.ssid || "—";
  $("#ovIp").textContent = wifi.ip || "—";
  $("#netIp").textContent = wifi.ip || "—";
  const rssi = wifi.connected && Number.isFinite(Number(wifi.rssi)) ? `${wifi.rssi}` : "—";
  $("#ovRssi").textContent = wifi.connected ? `${wifi.rssi} dBm` : "—";
  $("#netRssi").textContent = wifi.connected ? `${wifi.rssi} dBm` : "—";
  $("#figRssi").textContent = rssi;

  if (time.synced) {
    const epoch = Number(time.epoch);
    if (Number.isFinite(epoch) && epoch > 1700000000) {
      state.clockEpoch = epoch;
      state.clockTz = Number.isFinite(Number(time.tz_offset_min)) ? Number(time.tz_offset_min) : 480;
      state.clockFetched = Date.now();
    }
  }

  if (time.synced) {
    clockStateChip("已校时", null);
    $("#ovSync").textContent = "已校时";
    $("#ovSource").textContent = sourceLabel(time.source);
    $("#ovZone").textContent = tzLabel(state.clockTz);
    $("#ovTz").textContent = tzLabel(state.clockTz);
    const age = Number(time.sync_age_sec);
    $("#ovSyncAge").textContent = syncAgeLabel(age);
    $("#figAge").textContent = Number.isFinite(age) ? String(Math.max(0, Math.round(age / 60))) : "—";
    $("#ovDeviceTime").textContent = time.local || "—";
    tickClock();
  } else {
    clockStateChip(wifi.connected ? "等待校时" : "未校时", "alert");
    $("#ovSync").textContent = "未校时";
    $("#ovSource").textContent = "未校时";
    $("#ovSyncAge").textContent = "—";
    $("#figAge").textContent = "—";
    $("#ovDeviceTime").textContent = "—";
    paintOscillators();
  }

  if (state.info) {
    $("#setFw").textContent = `v${state.info.fw || "—"}`;
    $("#setName").textContent = state.info.name || "—";
    $("#fwNow").textContent = state.info.fw ? `v${state.info.fw}` : "—";
  }

  // environment reading shown on the boards
  const env = status.env || {};
  const ready = Boolean(env.available && env.valid);
  $("#envTemp").textContent = ready && Number.isFinite(Number(env.temp_c)) ? `${env.temp_c} °C` : "—";
  $("#envHum").textContent = ready && Number.isFinite(Number(env.humidity)) ? `${env.humidity} %` : "—";
  $("#envAqi").textContent = ready && Number.isFinite(Number(env.aqi)) ? String(env.aqi) : "—";
  $("#envCity").textContent = ready && env.city ? env.city : "—";
  if (state.config?.sensor_enabled === false) $("#envState").textContent = "未启用";
  else if (!env.available) $("#envState").textContent = "不可用";
  else $("#envState").textContent = ready ? "已更新" : "等待数据";
}

function applyConfig() {
  const config = state.config;
  if (!config) return;

  if (config.tz_offset_min !== undefined) {
    const value = String(config.tz_offset_min);
    if (![...$("#tzSelect").options].some((o) => o.value === value)) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = tzLabel(Number(config.tz_offset_min));
      $("#tzSelect").append(option);
    }
    $("#tzSelect").value = value;
  }
  $("#ntpInput").value = config.ntp || "";
  syncNtpChips();
  $("#nightEnabled").checked = Boolean(config.night?.enabled);
  $("#nightStart").value = config.night?.start || "23:00";
  $("#nightEnd").value = config.night?.end || "07:00";
  $("#deviceNameInput").value = config.device_name || "";
  $("#setName").textContent = config.device_name || state.info?.name || "—";

  // environment / weather display
  $("#envEnabled").checked = config.sensor_enabled !== false;
  $("#envRefresh").value = config.weather_refresh_min ?? 30;
  $("#envTempOffset").value = config.temp_offset_c ?? 0;
  $("#envHumOffset").value = config.humidity_offset ?? 0;
  $("#envAqiOffset").value = config.aqi_offset ?? 0;
  $("#envState").textContent = config.sensor_enabled === false ? "未启用" : "已启用";

  if (!state.cal) {
    const calibrated = Boolean(config.calibrated);
    const chip = $("#calState");
    chip.textContent = calibrated ? "已校准" : "未校准";
    chip.classList.toggle("is-alert", !calibrated);
    chip.classList.toggle("is-draft", false);
    if (!state.cal) {
      $("#calStep").textContent = calibrated
        ? "已校准。如果某一位不亮或错位，再校准一次就行。"
        : "还没校准。按提示做一次数字校准。";
    }
  }
}

function tickClock() {
  if (state.clockEpoch == null) return;
  const elapsed = Math.floor((Date.now() - state.clockFetched) / 1000);
  const p = localParts(state.clockEpoch + elapsed, state.clockTz);
  updateBoards([p.hh[0], p.hh[1], "", p.mi[0], p.mi[1], "", p.ss[0], p.ss[1]]);
  const date = `${p.y}.${p.mo}.${p.d}`;
  $("#ovDate").textContent = `${date} 周${p.wd}`;
  $("#ovDeviceTime").textContent = `${date} ${p.hh}:${p.mi}:${p.ss}`;
}

function paintOscillators() {
  updateBoards(OSC);
  $("#ovDate").textContent = "—";
  $("#ovDeviceTime").textContent = "—";
}

function setConnectedUI(connected) {
  $("#connectBtn").textContent = connected ? "断开蓝牙" : "连接蓝牙";
  $("#connectBtn").classList.toggle("go", !connected);
  $("#syncNowBtn").classList.toggle("go", connected);
  setOnboardChip("onboardBtState", connected ? "已连接" : "未连接", connected);
  const info = state.info;
  $("#cmdState").textContent = connected ? info?.name || "GlowClock" : "未连接";
  $("#cmdState").title = connected && info?.fw ? `固件 v${info.fw}` : "";
  if (!connected) {
    clockStateChip("未连接", "draft");
    netStateChip("未配置", "draft");
  }
}

function clearDeviceUI() {
  state.clockEpoch = null;
  paintOscillators();
  for (const id of ["ovWifi", "ovSsid", "ovIp", "ovRssi", "ovSource", "ovSyncAge", "ovZone", "netSsid", "netIp", "netRssi", "setFw", "setName"]) {
    $(`#${id}`).textContent = "—";
  }
  $("#ovWifi").textContent = "未配置";
  $("#netState").textContent = "未配置";
  $("#figRssi").textContent = "—";
  $("#figAge").textContent = "—";
  $("#ovSync").textContent = "未校时";
  $("#ovTz").textContent = tzLabel(state.clockTz);
  netStateChip("未配置", "draft");
  clockStateChip("未连接", "draft");
}

/* ------------------------------------------------------------------------- */
/* commands                                                                  */
/* ------------------------------------------------------------------------- */

async function cmd(name, params = {}, timeout = 20000) {
  const started = performance.now();
  try {
    const response = await ble.send(name, params, timeout);
    addLog(name, true, performance.now() - started);
    return response;
  } catch (error) {
    addLog(name, false, performance.now() - started);
    throw error;
  }
}

function guard() {
  if (ble.connected) return true;
  notice("还没有连接时钟。点总览里的“连接蓝牙”。");  return false;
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
    if (ble.connected) notice(friendlyError(error));
  }
}

/* ------------------------------------------------------------------------- */
/* connection                                                                */
/* ------------------------------------------------------------------------- */

let pinResolve = null;

function askPin() {
  const dialog = $("#pinDialog");
  const input = $("#pinInput");
  if (dialog.open) dialog.close();
  input.value = "";

  return new Promise((resolve) => {
    pinResolve = (value) => {
      pinResolve = null;
      resolve(value);
    };
    $("#pinFormDialog").onsubmit = (event) => {
      event.preventDefault();
      const pin = input.value.trim();
      if (!/^\d{6}$/.test(pin)) {
        notice("PIN 是 6 位数字。");
        return;
      }
      pinResolve?.(pin);
      closeDialog(dialog);
    };
    $("#pinCancel").onclick = () => {
      pinResolve?.(null);
      closeDialog(dialog);
    };
    dialog.oncancel = (event) => {
      event.preventDefault();
      pinResolve?.(null);
      closeDialog(dialog);
    };
    dialog.showModal();
    setTimeout(() => input.focus(), 90);
  });
}

let pairCancelled = false;

function randomPairPin() {
  const buf = new Uint32Array(1);
  if (window.crypto?.getRandomValues) {
    window.crypto.getRandomValues(buf);
    return String(100000 + (buf[0] % 900000));
  }
  return String(100000 + Math.floor(Math.random() * 900000));
}

async function pairWithClock() {
  const pin = randomPairPin();
  const dialog = $("#pairDialog");
  $("#pairPin").textContent = pin.replace(/(\d{2})(\d{2})(\d{2})/, "$1 $2 $3");
  pairCancelled = false;
  if (!dialog.open) {
    dialog.showModal();
    // keep the amber focus ring off 取消: the dialog itself holds focus
    dialog.focus();
  }

  try {
    await ble.send("pair.push", { pin }, 8000, true);
    const deadline = Date.now() + 60000;
    while (Date.now() < deadline) {
      if (pairCancelled || !ble.connected) throw new Error("已取消配对");
      await sleep(900);
      const status = await ble.send("pair.status", {}, 5000, true);
      if (status.data?.paired) return pin;
    }
    throw new Error("配对超时，请重新连接");
  } finally {
    if (dialog.open) await closeDialog(dialog);
  }
}

async function connectFlow({ auto = false, quiet = false } = {}) {
  if (!navigator.bluetooth) {
    notice("这个浏览器没有 Web Bluetooth。Android 用 Chrome / Edge，iOS 可以试 Bluefy。");
    return;
  }
  if (state.busy) return;
  state.busy = true;

  const button = $("#connectBtn");
  setBusy(button, true, auto ? "自动连接…" : "连接中…");
  try {
    const info = await ble.connect();
    state.info = info;
    addLog("hello", true, 0);
    let usedPin = null;
    if (!info.authenticated) {
      let authenticated = false;

      if (info.paired === false) {
        // First pairing: the phone pushes a PIN, the clock shows it, and the
        // user confirms with the physical touch key.
        const pin = await pairWithClock();
        addLog("pair", true, 0);
        await ble.authenticate(pin);
        addLog("auth", true, 0);
        authenticated = true;
        usedPin = pin;
      } else {
        // Already paired: use the remembered PIN, otherwise ask for it.
        const saved = auto ? window.GlowNative?.saved?.() : null;
        if (saved?.pin) {
          try {
            await ble.authenticate(saved.pin);
            addLog("auth", true, 0);
            authenticated = true;
            usedPin = saved.pin;
          } catch (error) {
            addLog("auth", false, 0);
          }
        }

        for (let attempt = 0; attempt < 3 && ble.connected && !authenticated; attempt += 1) {
          const pin = await askPin();
          if (!pin) break;
          try {
            await ble.authenticate(pin);
            addLog("auth", true, 0);
            authenticated = true;
            usedPin = pin;
            break;
          } catch (error) {
            addLog("auth", false, 0);
            notice(friendlyError(error));
          }
        }
      }
      if (!authenticated) {
        ble.disconnect();
        throw new Error("未解锁设备");
      }
    }

    if (usedPin) rememberDevice(usedPin);
    setConnectedUI(true);
    if (state.otaUntil) {
      const resumed = state.otaUntil > Date.now();
      state.otaUntil = 0;
      $("#fwNote").textContent =
        "固件由时钟自己通过 WiFi 下载，App 只把下载地址发给它。整个过程约 1 分钟，期间蓝牙会断开，升级完成后自动重连。";
      $("#firmwareBtn").hidden = true;
      if (resumed) toast("时钟回来了，固件版本见下方", 3600);
    }
    toast(auto ? "已自动连接记住的时钟" : "蓝牙已连接");
    await refreshAll();
    if (onboard.active && onboard.step === 1) showOnboardStep(2);
    playEntrance();
  } catch (error) {
    if (auto) {
      if (!quiet) toast("没能自动连接，点“连接蓝牙”可以重试", 3200);
    } else if (error?.name !== "AbortError") {
      notice(friendlyError(error));
    }
    ble.disconnect();
  } finally {
    state.busy = false;
    setBusy(button, false);
    setConnectedUI(ble.connected);
    if (!ble.connected) clearDeviceUI();
  }
}

/* ------------------------------------------------------------------------- */
/* the saved clock (Android shell only)                                      */
/* ------------------------------------------------------------------------- */

function rememberDevice(pin) {
  const host = window.GlowNative;
  if (!host || !pin) return;
  const address = ble.device?.id;
  if (!address) return;
  host.remember(address, pin, state.info?.name || "GlowClock");
  refreshSaved();
}

function refreshSaved() {
  const host = window.GlowNative;
  if (!host) return;
  const saved = host.saved();
  const has = Boolean(saved);
  $("#savedBody").hidden = !has;
  $("#savedEmpty").hidden = has;
  $("#savedState").hidden = !has;
  if (!has) return;
  $("#savedName").textContent = saved.name || "GlowClock";
  $("#savedAddress").textContent = saved.address;
  $("#autoConnect").checked = Boolean(saved.auto);
}

async function forgetSavedDevice() {
  const host = window.GlowNative;
  if (!host) return;
  const ok = await confirmAsk({
    title: "忘记这台时钟？",
    text: "设备和 PIN 会从这台手机上删掉，下次打开不会再自动连接。",
    ok: "忘记",
  });
  if (!ok) return;
  host.forget();
  refreshSaved();
  toast("已忘记记住的时钟");
}

async function autoConnectSaved() {
  const host = window.GlowNative;
  if (!host || ble.connected) return;
  const saved = host.saved();
  if (!saved || !saved.auto) return;
  host.autoPick(saved);
  await connectFlow({ auto: true });
}

/* ------------------------------------------------------------------------- */
/* GitHub updates (Android shell only)                                       */
/* ------------------------------------------------------------------------- */

async function checkForUpdate(manual = false) {
  const host = window.GlowNative;
  if (!host) return;
  const button = $("#checkUpdateBtn");
  setBusy(button, true, "检查中…");
  try {
    const info = await host.checkUpdate();
    state.update = info;
    if (info.current) {
      $("#updateCurrent").textContent = `v${info.current}`;
      $("#updateNow").textContent = `v${info.current}`;
    }
    $("#updateLatest").textContent = info.version ? `v${info.version}` : "—";
    if (info.available) {
      $("#updateNow").textContent = "可更新";
      $("#installUpdateBtn").hidden = false;
      $("#checkUpdateBtn").hidden = true;
      $("#updateNote").textContent = `有新版本 v${info.version}。下载完成后交给系统安装器，装完直接替换当前版本。`;
      if (!manual) toast(`有新版本 v${info.version}`, 3200);
    } else {
      $("#updateNow").textContent = "已最新";
      $("#installUpdateBtn").hidden = true;
      $("#checkUpdateBtn").hidden = false;
      $("#updateNote").textContent = info.message || "已经是最新版本。";
      if (manual) toast("已经是最新版本");
    }

    // the firmware is downloaded by the clock itself; the app only sends the URL
    const fwNow = state.info?.fw || "";
    const fwNew = info.firmwareVersion || "";
    $("#fwNow").textContent = fwNow ? `v${fwNow}` : "—";
    $("#fwLatest").textContent = fwNew ? `v${fwNew}` : "—";
    const canUpgrade = Boolean(fwNew && info.firmwareUrl) && (!fwNow || compareVersion(fwNew, fwNow) > 0);
    const fwButton = $("#firmwareBtn");
    fwButton.hidden = !canUpgrade;
    fwButton.dataset.url = info.firmwareUrl || "";
    fwButton.dataset.version = fwNew;
    if (canUpgrade && !manual) toast(`有新固件 v${fwNew}`, 3600);
  } catch (error) {
    notice(error?.message || "检查更新失败");
  } finally {
    setBusy(button, false);
  }
}

async function installUpdate() {
  const host = window.GlowNative;
  const info = state.update;
  if (!host || !info?.url) return;
  const button = $("#installUpdateBtn");
  setBusy(button, true, "下载中…");
  $("#updateProgress").hidden = false;
  $("#updateBar").style.setProperty("--p", "0");
  $("#updatePct").textContent = "000%";
  try {
    await host.installUpdate(info.url, info.md5 || "");
    $("#updateNote").textContent = "下载完成，按系统提示安装。";
  } catch (error) {
    notice(error?.message || "下载失败");
  } finally {
    setBusy(button, false);
  }
}

function onUpdateProgress(event) {
  const detail = event.detail || {};
  if (detail.state === "progress") {
    const percent = Math.max(0, Math.min(100, Number(detail.percent) || 0));
    $("#updatePct").textContent = `${String(Math.round(percent)).padStart(3, "0")}%`;
    $("#updateBar").style.setProperty("--p", String(percent / 100));
  } else if (detail.state === "installing") {
    $("#updateNote").textContent = "正在调起系统安装器…";
  }
}

async function upgradeFirmware() {
  if (!guard()) return;
  const button = $("#firmwareBtn");
  const url = button.dataset.url || "";
  const target = button.dataset.version || "";
  if (!url) {
    notice("更新清单里没有固件地址。");
    return;
  }
  if (!state.status?.wifi?.connected) {
    notice("时钟要先连上 WiFi，才能自己下载固件。");
    return;
  }

  const ok = await confirmAsk({
    title: `升级到固件${target ? ` v${target}` : "新版本"}？`,
    text: "时钟会通过 WiFi 下载固件并重启，大约 1 分钟。请保持供电，不要断电；期间蓝牙会断开，完成后会自动重连。",
    ok: "开始升级",
  });
  if (!ok) return;

  setBusy(button, true, "发送中…");
  try {
    await cmd("ota", { url }, 8000);
    toast("已开始下载固件，请勿断电", 4200);
    $("#fwNote").textContent = "固件下载中，时钟马上会重启。蓝牙断开是正常的，完成后会自动重连。";
    state.otaUntil = Date.now() + 180000;
  } catch (error) {
    notice(friendlyError(error));
  } finally {
    setBusy(button, false);
  }
}

/* ------------------------------------------------------------------------- */
/* first-run setup: 连接蓝牙 → 配置 WiFi → 进入主页                            */
/* ------------------------------------------------------------------------- */

const ONBOARD_KEY = "onboarded";
const ONBOARD_MANUAL = "__manual";
const onboard = { active: false, step: 0, scanning: false };

function onboardingNeeded() {
  try {
    if (localStorage.getItem(ONBOARD_KEY) === "1") return false;
  } catch {
    return false;
  }
  // someone who already has a clock remembered has clearly done this before
  return !window.GlowNative?.saved?.();
}

function setOnboardChip(id, text, done) {
  const chip = $(`#${id}`);
  if (!chip) return;
  chip.textContent = text;
  chip.className = done ? "ef-state" : "ef-state is-draft";
}

function showOnboardStep(step) {
  onboard.step = step;
  for (let index = 1; index <= 3; index += 1) {
    const panel = $(`#onboardStep${index}`);
    if (panel) panel.hidden = index !== step;
  }
  $$("#onboardSteps li").forEach((item, index) => {
    const number = index + 1;
    item.classList.toggle("is-done", number < step);
    if (number === step) item.setAttribute("aria-current", "step");
    else item.removeAttribute("aria-current");
  });
  if (step === 3) fillOnboardSummary();
  if (step === 2) {
    if (state.scan.length) renderOnboardNetworks();
    else scanOnboardWifi();
  }
  window.scrollTo(0, 0);
}

/* ---- step 02: pick the network from the scan ---- */

function updateOnboardManual() {
  const manual = $("#onboardSsidSelect").value === ONBOARD_MANUAL;
  $("#onboardManualField").hidden = !manual;
  if (manual) $("#onboardSsid").focus();
}

function renderOnboardNetworks() {
  const select = $("#onboardSsidSelect");
  const previous = select.value;
  select.replaceChildren();

  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = state.scan.length ? "选择 WiFi" : "没有找到网络";
  select.append(placeholder);

  for (const network of state.scan) {
    const option = document.createElement("option");
    option.value = network.ssid;
    option.textContent = `${network.ssid}${network.secure ? "" : "（开放）"}`;
    select.append(option);
  }

  const manual = document.createElement("option");
  manual.value = ONBOARD_MANUAL;
  manual.textContent = "其他网络（手动输入）";
  select.append(manual);

  select.disabled = false;
  if ([...select.options].some((option) => option.value === previous)) select.value = previous;
  $("#onboardScanHint").textContent = state.scan.length
    ? `找到 ${state.scan.length} 个网络`
    : "没扫到，选“其他网络”手动输入";
  updateOnboardManual();
}

async function scanOnboardWifi() {
  if (!ble.connected || onboard.scanning) return;
  const select = $("#onboardSsidSelect");
  const previous = select.value;

  select.disabled = true;
  select.replaceChildren(new Option("正在扫描…", ""));
  $("#onboardScanHint").textContent = "正在扫描附近网络…";
  onboard.scanning = true;
  try {
    await cmd("wifi.scan", {}, 35000);
    renderOnboardNetworks();
  } catch (error) {
    select.disabled = false;
    select.replaceChildren(new Option("扫描失败", ""));
    $("#onboardScanHint").textContent = "扫描失败，可以手动输入名称";
    notice(friendlyError(error));
  } finally {
    onboard.scanning = false;
    if (previous) select.value = previous;
  }
}

function onboardSsid() {
  const select = $("#onboardSsidSelect");
  if (select.value === ONBOARD_MANUAL) return $("#onboardSsid").value.trim();
  return select.value;
}

function fillOnboardSummary() {
  $("#onboardDevice").textContent = state.info?.name || "—";
  $("#onboardWifi").textContent = state.status?.wifi?.ssid || "—";
  $("#onboardTime").textContent = state.status?.time?.synced ? "已校时" : "等待校时";
}

function startOnboarding() {
  onboard.active = true;
  document.body.classList.add("is-onboarding");
  $$(".gc-screen").forEach((section) => (section.hidden = section.id !== "scr-onboard"));
  $("#scr-onboard").hidden = false;
  setOnboardChip("onboardBtState", ble.connected ? "已连接" : "未连接", ble.connected);
  showOnboardStep(ble.connected ? 2 : 1);
  if (ble.connected) refreshStatus(true).catch(() => {});
}

function endOnboarding() {
  onboard.active = false;
  try {
    localStorage.setItem(ONBOARD_KEY, "1");
  } catch {}
  document.body.classList.remove("is-onboarding");
  nav("overview", { push: false, force: true });
}

async function connectFromOnboard() {
  if (ble.connected) {
    showOnboardStep(2);
    return;
  }
  await connectFlow();
  if (ble.connected) showOnboardStep(2);
}

async function saveOnboardWifi() {
  if (!guard()) return;
  const ssid = onboardSsid();
  if (!ssid) {
    notice("先选一个 WiFi。");
    return;
  }
  const saved = await pushWifi(ssid, $("#onboardPass").value, $("#onboardWifiBtn"));
  if (!saved) return;
  setOnboardChip("onboardWifiState", "已保存", true);
  showOnboardStep(3);
  setTimeout(() => {
    refreshStatus(true)
      .then(() => {
        if (onboard.active) {
          fillOnboardSummary();
          if (state.status?.wifi?.connected) setOnboardChip("onboardWifiState", "已连接", true);
        }
      })
      .catch(() => {});
  }, 1800);
}

/* ------------------------------------------------------------------------- */
/* wifi                                                                      */
/* ------------------------------------------------------------------------- */

function renderWifiList() {
  const list = $("#wifiList");
  list.replaceChildren();
  $("#scanCount").textContent = `${state.scan.length} 个`;
  $("#wifiEmpty").hidden = state.scan.length > 0;

  state.scan.forEach((network, index) => {
    const li = document.createElement("li");
    const row = document.createElement("button");
    row.type = "button";
    row.className = "ef-record ef-in-come";
    row.style.setProperty("--i", String(Math.min(index, 6)));
    row.setAttribute("aria-label", `${network.ssid}，${network.secure ? "加密" : "开放"}，信号 ${network.rssi} dBm`);

    const tag = document.createElement("span");
    tag.className = "ef-tag";
    tag.textContent = network.secure ? "加密" : "开放";

    const name = document.createElement("span");
    name.className = "name ef-read";
    name.textContent = network.ssid;

    const meta = document.createElement("span");
    meta.className = "ef-field";
    const bars = document.createElement("span");
    bars.className = "gc-bars";
    bars.setAttribute("aria-hidden", "true");
    const level = network.rssi >= -55 ? 4 : network.rssi >= -67 ? 3 : network.rssi >= -78 ? 2 : 1;
    for (let i = 0; i < 4; i += 1) {
      const bar = document.createElement("i");
      bar.style.setProperty("--h", String(3 + i * 3));
      bar.style.opacity = i < level ? "1" : "0.25";
      bars.append(bar);
    }
    const dbm = document.createElement("span");
    dbm.textContent = `${network.rssi} dBm`;
    meta.append(bars, dbm);

    row.append(tag, name, meta);
    row.addEventListener("click", () => {
      $("#ssidInput").value = network.ssid;
      if (network.secure) $("#passInput").focus();
      else $("#saveWifiBtn").focus();
    });
    li.append(row);
    list.append(li);
  });
}

async function scanWifi() {
  if (!guard()) return;
  const button = $("#scanBtn");
  setBusy(button, true, "扫描中");
  state.scan = [];
  renderWifiList();
  $("#wifiEmpty").hidden = true;
  $("#wifiList").innerHTML =
    '<li><div class="ef-record"><span class="ef-skeleton line" style="grid-column: 1 / -1; width: 100%"></span></div></li>';
  try {
    await cmd("wifi.scan", {}, 35000);
    if (!state.scan.length) renderWifiList();
  } catch (error) {
    notice(friendlyError(error));
    renderWifiList();
  } finally {
    setBusy(button, false);
    renderWifiList();
  }
}

async function pushWifi(ssid, pass, button) {
  if (!ssid) {
    notice("先填 WiFi 名称。");
    return false;
  }
  setBusy(button, true, "保存中…");
  try {
    await cmd("wifi.set", { ssid, pass }, 15000);
    setBusy(button, false);
    flashDone(button, "已保存");
    toast("已写入，时钟正在连接 WiFi");
    setTimeout(() => refreshStatus(true).catch(() => {}), 1800);
    setTimeout(() => refreshStatus(true).catch(() => {}), 6000);
    return true;
  } catch (error) {
    notice(friendlyError(error));
    return false;
  } finally {
    setBusy(button, false);
  }
}

async function saveWifi() {
  if (!guard()) return;
  const saved = await pushWifi($("#ssidInput").value.trim(), $("#passInput").value, $("#saveWifiBtn"));
  if (saved && onboard.active) {
    await refreshStatus(true).catch(() => {});
    showOnboardStep(3);
  }
}

async function forgetWifi() {
  if (!guard()) return;
  const ok = await confirmAsk({
    title: "让时钟忘记这个网络？",
    text: "保存的 WiFi 名称和密码会被清掉，需要重新填一次。",
    ok: "忘记",
  });
  if (!ok) return;
  try {
    await cmd("wifi.forget");
    toast("已清除 WiFi");
    await refreshStatus();
  } catch (error) {
    notice(friendlyError(error));
  }
}

/* ------------------------------------------------------------------------- */
/* time                                                                      */
/* ------------------------------------------------------------------------- */

async function syncNow() {
  if (!guard()) return;
  if (!state.status?.wifi?.connected) {
    notice("时钟还没连上 WiFi，NTP 校时需要先联网。");
    return;
  }
  const button = $("#syncNowBtn");
  setBusy(button, true, "校时中");
  try {
    await cmd("time.sync");
    toast("已请求 NTP 校时");
    setTimeout(() => refreshStatus(true).catch(() => {}), 2000);
    setTimeout(() => refreshStatus(true).catch(() => {}), 6000);
  } catch (error) {
    notice(friendlyError(error));
  } finally {
    setBusy(button, false);
  }
}

async function setPhoneTime() {
  if (!guard()) return;
  const epoch = Math.floor(Date.now() / 1000);
  try {
    await cmd("time.set", { epoch });
    toast("已写入手机时间");
    await refreshStatus();
  } catch (error) {
    notice(friendlyError(error));
  }
}

function renderNtpChips() {
  const box = $("#ntpChips");
  box.replaceChildren();
  for (const server of NTP_SERVERS) {
    const chip = document.createElement("button");
    chip.type = "button";
    chip.className = "ef-chip";
    chip.dataset.host = server.host;
    chip.title = server.host;
    chip.setAttribute("aria-label", `使用 ${server.host}`);
    chip.textContent = server.label;
    chip.addEventListener("click", () => {
      $("#ntpInput").value = server.host;
      syncNtpChips();
    });
    box.append(chip);
  }
}

function syncNtpChips() {
  const current = ($("#ntpInput")?.value || "").trim().toLowerCase();
  $$("#ntpChips .ef-chip").forEach((chip) => {
    chip.setAttribute("aria-pressed", String(chip.dataset.host === current));
  });
}

async function saveTimeConfig() {
  if (!guard()) return;
  const tz = Number($("#tzSelect").value);
  const ntp = $("#ntpInput").value.trim() || "ntp.aliyun.com";
  const button = $("#saveTimeBtn");
  setBusy(button, true, "保存中…");
  try {
    await cmd("config.set", { tz_offset_min: tz, ntp });
    setBusy(button, false);
    flashDone(button, "已保存");
    await refreshConfig();
    await refreshStatus(true);
  } catch (error) {
    notice(friendlyError(error));
  } finally {
    setBusy(button, false);
  }
}

/* ------------------------------------------------------------------------- */
/* display                                                                   */
/* ------------------------------------------------------------------------- */

async function showTestPattern() {
  if (!guard()) return;
  const pattern = $("#testPattern").value.trim();
  if (!/^[0-9_]{8}$/.test(pattern)) {
    notice("测试图案必须是 8 位，只能有 0-9 或 _。");
    return;
  }
  try {
    await cmd("display.test", { pattern });
    toast("测试图案已显示，30 秒后自动恢复");
  } catch (error) {
    notice(friendlyError(error));
  }
}

async function cycleTest() {
  if (!guard()) return;
  try {
    await cmd("display.test", { mode: "cycle" });
    toast("循环测试开始，30 秒");
  } catch (error) {
    notice(friendlyError(error));
  }
}

async function normalDisplay() {
  if (!guard()) return;
  try {
    await cmd("display.normal");
    toast("已恢复正常显示");
  } catch (error) {
    notice(friendlyError(error));
  }
}

async function saveNight() {
  if (!guard()) return;
  const enabled = $("#nightEnabled").checked;
  const start = $("#nightStart").value || "23:00";
  const end = $("#nightEnd").value || "07:00";
  const button = $("#saveNightBtn");
  setBusy(button, true, "保存中…");
  try {
    await cmd("config.set", { night: { enabled, start, end } });
    setBusy(button, false);
    flashDone(button, "已保存");
    await refreshConfig();
  } catch (error) {
    notice(friendlyError(error));
  } finally {
    setBusy(button, false);
  }
}

/* ------------------------------------------------------------------------- */
/* environment                                                               */
/* ------------------------------------------------------------------------- */

function numberIn(id, min, max) {
  const raw = $(`#${id}`).value.trim();
  const value = raw === "" ? 0 : Number(raw);
  if (!Number.isFinite(value) || value < min || value > max) return null;
  return Math.round(value);
}

async function saveEnv() {
  if (!guard()) return;

  const refresh = numberIn("envRefresh", 10, 180);
  if (refresh === null) {
    notice("刷新间隔要在 10–180 分钟之间。");
    return;
  }
  const temp = numberIn("envTempOffset", -20, 20);
  if (temp === null) {
    notice("温度偏移要在 -20–20 °C 之间。");
    return;
  }
  const humidity = numberIn("envHumOffset", -30, 30);
  if (humidity === null) {
    notice("湿度偏移要在 -30–30 % 之间。");
    return;
  }
  const aqi = numberIn("envAqiOffset", -50, 50);
  if (aqi === null) {
    notice("空气偏移要在 -50–50 之间。");
    return;
  }

  const button = $("#saveEnvBtn");
  setBusy(button, true, "保存中…");
  try {
    await cmd("config.set", {
      sensor_enabled: $("#envEnabled").checked,
      weather_refresh_min: refresh,
      temp_offset_c: temp,
      humidity_offset: humidity,
      aqi_offset: aqi,
    });
    setBusy(button, false);
    flashDone(button, "已保存");
    await refreshConfig();
    await refreshStatus(true);
  } catch (error) {
    notice(friendlyError(error));
  } finally {
    setBusy(button, false);
  }
}

/* ------------------------------------------------------------------------- */
/* calibration                                                               */
/* ------------------------------------------------------------------------- */

function paintProgress(barId, countId, progressId, value, total) {
  const ratio = total ? value / total : 0;
  $(`#${barId}`).style.setProperty("--p", String(ratio));
  $(`#${countId}`).textContent = `${pad2(value)} / ${pad2(total)}`;
  const progress = $(`#${progressId}`);
  progress.setAttribute("aria-valuenow", String(value));
  progress.setAttribute("aria-valuemax", String(total));
}

function buildDigits() {
  const container = $("#calDigits");
  container.replaceChildren();
  for (let digit = 0; digit <= 9; digit += 1) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ef-chip";
    button.textContent = String(digit);
    button.disabled = true;
    button.addEventListener("click", () => assignDigit(digit));
    container.append(button);
  }
  const skip = document.createElement("button");
  skip.type = "button";
  skip.className = "ef-btn gc-skip";
  skip.textContent = "这颗不亮，跳过";
  skip.disabled = true;
  skip.addEventListener("click", () => {
    if (!state.cal) return;
    state.cal.led += 1;
    nextLed();
  });
  container.append(skip);
}

function setDigitsEnabled(enabled) {
  $$("#calDigits > *").forEach((button) => {
    button.disabled = !enabled || button.classList.contains("is-taken");
  });
}

function calStateChip(text, kind) {
  const chip = $("#calState");
  chip.textContent = text;
  chip.classList.toggle("is-alert", kind === "alert");
  chip.classList.toggle("is-draft", kind === "draft");
}

async function startCalibration() {
  if (!guard()) return;
  state.cal = { map: Array(10).fill(null), led: 0 };
  $("#startCalBtn").hidden = true;
  $("#calStatus").textContent = "校准中";
  calStateChip("校准中", "alert");
  buildDigits();
  paintProgress("calBar", "calCount", "calProgress", 0, 10);
  $("#calLedBig").textContent = "01";
  await nextLed();
}

async function nextLed() {
  if (!state.cal) return;
  if (state.cal.led >= 10) {
    await finishCalibration();
    return;
  }
  const index = state.cal.led;
  paintProgress("calBar", "calCount", "calProgress", index, 10);
  $("#calLedBig").textContent = pad2(index + 1);
  $("#calStep").textContent = `第 ${index + 1} 颗 LED 已点亮。它实际照亮的是哪个数字？`;
  try {
    await cmd("display.led", { index });
    setDigitsEnabled(true);
  } catch (error) {
    notice(friendlyError(error));
    setDigitsEnabled(false);
  }
}

async function assignDigit(digit) {
  if (!state.cal) return;
  if (state.cal.map[digit] !== null) {
    notice(`数字 ${digit} 已经分配过了。`);
    return;
  }
  state.cal.map[digit] = state.cal.led;
  const buttons = $$("#calDigits > button");
  const index = Number(buttons[digit]?.textContent);
  if (Number.isFinite(index)) buttons[digit].classList.add("is-taken");
  state.cal.led += 1;
  setDigitsEnabled(false);
  await nextLed();
}

async function finishCalibration() {
  if (!state.cal) return;
  const map = state.cal.map;
  paintProgress("calBar", "calCount", "calProgress", 10, 10);

  const reset = () => {
    state.cal = null;
    $("#startCalBtn").hidden = false;
    $("#startCalBtn").disabled = false;
    $("#startCalBtn").textContent = "重新校准";
    setDigitsEnabled(false);
  };

  if (map.some((value) => value === null) || new Set(map).size !== 10) {
    notice("还有数字没有分配，这次校准没有保存。");
    reset();
    calStateChip("未校准", "alert");
    $("#calStatus").textContent = "未完成";
    $("#calStep").textContent = "校准没走完。重新开始时，会从第 1 颗 LED 再来一遍。";
    return;
  }

  try {
    await cmd("config.set", { digit_map: map });
    await ble.send("display.normal").catch(() => {});
    toast("数字映射已保存");
    calStateChip("已校准", null);
    $("#calStatus").textContent = "已完成";
    $("#calStep").textContent = `已保存：${map.join(", ")}`;
    reset();
    await refreshConfig();
  } catch (error) {
    notice(friendlyError(error));
    reset();
    calStateChip("未校准", "alert");
    $("#calStatus").textContent = "保存失败";
    $("#calStep").textContent = "保存失败了，重新校准一次。";
  }
}

function buildBoardButtons() {
  const container = $("#boardPositions");
  container.replaceChildren();
  for (let position = 0; position < 8; position += 1) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "ef-chip";
    button.textContent = String(position);
    button.disabled = true;
    button.addEventListener("click", () => assignBoard(position));
    container.append(button);
  }
}

function setBoardButtonsEnabled(enabled) {
  $$("#boardPositions > *").forEach((button) => {
    button.disabled = !enabled || button.classList.contains("is-taken");
  });
}

async function startBoardCalibration() {
  if (!guard()) return;
  state.boardCal = { map: Array(8).fill(null), phys: 0 };
  $("#startBoardCalBtn").hidden = true;
  buildBoardButtons();
  paintProgress("boardBar", "boardCount", "boardProgress", 0, 8);
  $("#boardBig").textContent = "01";
  await nextBoard();
}

async function nextBoard() {
  if (!state.boardCal) return;
  if (state.boardCal.phys >= 8) {
    await finishBoardCalibration();
    return;
  }
  const phys = state.boardCal.phys;
  paintProgress("boardBar", "boardCount", "boardProgress", phys, 8);
  $("#boardBig").textContent = pad2(phys + 1);
  $("#boardStep").textContent = `物理板 #${phys + 1} 已点亮。它从左边数是第几块？`;
  try {
    await cmd("display.board", { board: phys, led: 8 });
    setBoardButtonsEnabled(true);
  } catch (error) {
    notice(friendlyError(error));
    setBoardButtonsEnabled(false);
  }
}

async function assignBoard(position) {
  if (!state.boardCal) return;
  if (state.boardCal.map[position] !== null) {
    notice(`位置 ${position} 已经分配过了。`);
    return;
  }
  state.boardCal.map[position] = state.boardCal.phys;
  $$("#boardPositions > button")[position]?.classList.add("is-taken");
  state.boardCal.phys += 1;
  setBoardButtonsEnabled(false);
  await nextBoard();
}

async function finishBoardCalibration() {
  if (!state.boardCal) return;
  const map = state.boardCal.map;
  paintProgress("boardBar", "boardCount", "boardProgress", 8, 8);

  const reset = () => {
    state.boardCal = null;
    $("#startBoardCalBtn").hidden = false;
    $("#startBoardCalBtn").disabled = false;
    $("#startBoardCalBtn").textContent = "重新校准板序";
    setBoardButtonsEnabled(false);
  };

  if (map.some((value) => value === null) || new Set(map).size !== 8) {
    notice("还有位置没有分配，这次没有保存。");
    reset();
    $("#boardStep").textContent = "校准没走完。重新开始会从第 1 块板再来一遍。";
    return;
  }

  try {
    await cmd("config.set", { board_map: map });
    await ble.send("display.normal").catch(() => {});
    toast("板序映射已保存");
    $("#boardStep").textContent = `已保存：${map.join(", ")}`;
    reset();
    await refreshConfig();
  } catch (error) {
    notice(friendlyError(error));
    reset();
    $("#boardStep").textContent = "保存失败了，重新校准一次。";
  }
}

/* ------------------------------------------------------------------------- */
/* device settings                                                           */
/* ------------------------------------------------------------------------- */

async function changePin() {
  if (!guard()) return;
  const pin = $("#newPin").value.trim();
  if (!/^\d{6}$/.test(pin)) {
    notice("PIN 必须是 6 位数字。");
    return;
  }
  const button = $("#changePinBtn");
  setBusy(button, true, "保存中…");
  try {
    await cmd("config.set", { pin });
    $("#newPin").value = "";
    setBusy(button, false);
    flashDone(button, "已修改");
  } catch (error) {
    notice(friendlyError(error));
  } finally {
    setBusy(button, false);
  }
}

async function saveDeviceName() {
  if (!guard()) return;
  const name = $("#deviceNameInput").value.trim();
  const button = $("#saveNameBtn");
  setBusy(button, true, "保存中…");
  try {
    await cmd("config.set", { device_name: name });
    setBusy(button, false);
    flashDone(button, "已保存");
    toast("名称已保存，重启后生效");
    await refreshConfig();
  } catch (error) {
    notice(friendlyError(error));
  } finally {
    setBusy(button, false);
  }
}

async function rebootClock() {
  if (!guard()) return;
  const ok = await confirmAsk({
    title: "重启时钟？",
    text: "灯板会熄灭几秒，然后重新广播蓝牙。当前连接会断开。",
    ok: "重启",
  });
  if (!ok) return;
  try {
    await cmd("reboot", {}, 5000);
  } catch {
    /* the device may drop the link immediately */
  }
  toast("时钟正在重启");
  setTimeout(() => ble.disconnect(), 500);
}

async function factoryReset() {
  if (!guard()) return;
  const ok = await confirmAsk({
    title: "恢复出厂设置？",
    text: "WiFi、PIN、校准和时区都会清掉，PIN 会重新生成。这一步不能撤销。",
    ok: "恢复出厂",
    danger: true,
  });
  if (!ok) return;
  try {
    await cmd("factory", {}, 5000);
  } catch {
    /* expected */
  }
  toast("已恢复出厂，时钟正在重启");
  setTimeout(() => ble.disconnect(), 500);
}

/* ------------------------------------------------------------------------- */
/* events from the device                                                    */
/* ------------------------------------------------------------------------- */

function handleEvent(message) {
  if (message.event === "wifi.scan") {
    state.scan = Array.isArray(message.networks) ? message.networks : [];
    renderWifiList();
    // the first-run flow has its own picker waiting for the same list
    if (onboard.active && onboard.step === 2) renderOnboardNetworks();
    return;
  }

  if (message.event === "wifi") {
    if (state.status) state.status.wifi = { ...state.status.wifi, ...message };
    applyStatus();
    if (message.connected) {
      toast(`WiFi 已连接：${message.ssid || ""}`);
      setTimeout(() => refreshAll().catch(() => {}), 1200);
    } else if (message.state === "failed" || message.state === "no_ssid") {
      notice(wifiStateLabel(message.state));
    }
    return;
  }

  if (message.event === "time") {
    if (state.status) state.status.time = { ...state.status.time, ...message };
    applyStatus();
    if (message.synced) toast("已完成 NTP 校时");
  }
}

/* ------------------------------------------------------------------------- */
/* boot                                                                      */
/* ------------------------------------------------------------------------- */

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
    const option = document.createElement("option");
    option.value = String(minutes);
    option.textContent = `${tzLabel(minutes)}${names.has(minutes) ? ` · ${names.get(minutes)}` : ""}`;
    select.append(option);
  }
  select.value = "480";
}

function bindUI() {
  $$("[data-tab], [data-nav]").forEach((link) => {
    link.addEventListener("click", (event) => {
      event.preventDefault();
      nav(link.dataset.tab || link.dataset.nav);
    });
  });

  $("#connectBtn").addEventListener("click", () => {
    if (ble.connected) {
      ble.disconnect();
      toast("蓝牙已断开");
    } else {
      connectFlow();
    }
  });

  $("#scanBtn").addEventListener("click", scanWifi);
  $("#wifiForm").addEventListener("submit", (event) => {
    event.preventDefault();
    saveWifi();
  });
  $("#forgetBtn").addEventListener("click", forgetWifi);

  $("#syncNowBtn").addEventListener("click", syncNow);
  $("#phoneTimeBtn").addEventListener("click", setPhoneTime);
  $("#timeForm").addEventListener("submit", (event) => {
    event.preventDefault();
    saveTimeConfig();
  });

  $("#testForm").addEventListener("submit", (event) => {
    event.preventDefault();
    showTestPattern();
  });
  $("#cycleBtn").addEventListener("click", cycleTest);
  $("#normalBtn").addEventListener("click", normalDisplay);
  $("#nightForm").addEventListener("submit", (event) => {
    event.preventDefault();
    saveNight();
  });

  $("#startCalBtn").addEventListener("click", startCalibration);
  $("#startBoardCalBtn").addEventListener("click", startBoardCalibration);

  $("#pinForm").addEventListener("submit", (event) => {
    event.preventDefault();
    changePin();
  });
  $("#nameForm").addEventListener("submit", (event) => {
    event.preventDefault();
    saveDeviceName();
  });
  $("#rebootBtn").addEventListener("click", rebootClock);
  $("#factoryBtn").addEventListener("click", factoryReset);

  // Android shell only: the saved clock and the GitHub update
  $("#autoConnect").addEventListener("change", (event) => {
    window.GlowNative?.setAuto?.(event.target.checked);
    refreshSaved();
  });
  $("#forgetDeviceBtn").addEventListener("click", forgetSavedDevice);
  $("#checkUpdateBtn").addEventListener("click", () => checkForUpdate(true));
  $("#installUpdateBtn").addEventListener("click", installUpdate);
  $("#firmwareBtn").addEventListener("click", upgradeFirmware);

  $("#envForm").addEventListener("submit", (event) => {
    event.preventDefault();
    saveEnv();
  });
  $("#ntpInput").addEventListener("input", syncNtpChips);

  // first-run setup
  $("#onboardConnectBtn").addEventListener("click", connectFromOnboard);
  $("#onboardWifiForm").addEventListener("submit", (event) => {
    event.preventDefault();
    saveOnboardWifi();
  });
  $("#onboardSsidSelect").addEventListener("change", updateOnboardManual);
  $("#onboardRescanBtn").addEventListener("click", scanOnboardWifi);
  $("#onboardWifiSkip").addEventListener("click", () => showOnboardStep(3));
  $("#onboardSkip").addEventListener("click", endOnboarding);
  $("#onboardFinishBtn").addEventListener("click", endOnboarding);
  $("#replayOnboardBtn").addEventListener("click", () => startOnboarding());

  $("#clearLogBtn").addEventListener("click", () => {
    state.log = [];
    state.logSeq = 0;
    state.commands = 0;
    $("#figCmd").textContent = "00";
    $("#setCmd").textContent = "0 条";
    renderLog();
  });

  $("#testPattern").addEventListener("input", (event) => {
    event.target.value = event.target.value.replace(/[^0-9_]/g, "").slice(0, 8);
  });

  $("#confirmOk").addEventListener("click", () => finishConfirm(true));
  $("#confirmCancel").addEventListener("click", () => finishConfirm(false));
  // any other way out (Esc, the backdrop) resolves as "no"
  $("#confirmDialog").addEventListener("close", () => {
    if (confirmResolve) finishConfirm(false);
  });
  $("#pinDialog").addEventListener("close", () => {
    if (pinResolve) pinResolve(null);
  });
  $("#pairCancel").addEventListener("click", () => {
    pairCancelled = true;
    closeDialog($("#pairDialog"));
  });
  $("#pairDialog").addEventListener("close", () => {
    pairCancelled = true;
  });
  wireDialog($("#pairDialog"));

  wireDialog($("#pinDialog"));
  wireDialog($("#confirmDialog"));
}

function init() {
  buildTimezoneOptions();
  buildBoards($("#boards"), OSC);
  buildBoards($("#layoutBoards"), LAYOUT);
  renderNtpChips();
  renderLog();
  wireTheme();
  bindUI();
  setConnectedUI(false);
  clearDeviceUI();
  $("#pwaVersion").textContent = `v${APP_VERSION}`;

  ble.onEvent = handleEvent;
  ble.onDisconnect = () => {
    state.info = null;
    state.status = null;
    state.config = null;
    setConnectedUI(false);
    clearDeviceUI();
    toast("蓝牙连接已断开");
  };

  if (!navigator.bluetooth) {
    $("#cmdState").textContent = "这个浏览器不支持蓝牙";
  }

  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  let deferredInstall = null;
  window.addEventListener("beforeinstallprompt", (event) => {
    event.preventDefault();
    deferredInstall = event;
    $("#installBtn").hidden = false;
  });
  $("#installBtn").addEventListener("click", async () => {
    if (!deferredInstall) return;
    deferredInstall.prompt();
    await deferredInstall.userChoice;
    deferredInstall = null;
    $("#installBtn").hidden = true;
  });

  setInterval(() => {
    if (ble.connected && document.visibilityState === "visible") refreshStatus(true).catch(() => {});
    // the clock reboots for a firmware update; keep trying the saved device
    if (state.otaUntil) {
      if (Date.now() > state.otaUntil) {
        state.otaUntil = 0;
      } else if (!ble.connected && !state.busy) {
        const saved = window.GlowNative?.saved?.();
        if (saved) {
          window.GlowNative.autoPick(saved);
          connectFlow({ auto: true, quiet: true });
        }
      }
    }
  }, POLL_MS);

  setInterval(tickClock, 1000);

  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && ble.connected) refreshStatus(true).catch(() => {});
  });

  window.addEventListener("glowupdate", onUpdateProgress);

  initNative();

  const initial = (location.hash || "").replace("#", "");
  nav(SCREENS.includes(initial) ? initial : "overview", { push: false });

  // first run: connect → WiFi → home. Skipped for a clock that is already remembered.
  if (onboardingNeeded()) setTimeout(startOnboarding, 0);
}

/* the Android shell adds these panels and the saved-device / update calls */
function initNative() {
  const host = window.GlowNative;
  if (!host) return;
  $("#savedPanel").hidden = false;
  $("#updatePanel").hidden = false;

  const version = host.appVersion?.() || "";
  if (version) {
    $("#pwaVersion").textContent = `v${version}`;
    $("#updateCurrent").textContent = `v${version}`;
  }
  refreshSaved();

  // a silent check on launch; the panel shows the result either way
  setTimeout(() => checkForUpdate(false).catch(() => {}), 2500);

  const saved = host.saved();
  if (saved && saved.auto) setTimeout(() => autoConnectSaved().catch(() => {}), 700);
}

init();

