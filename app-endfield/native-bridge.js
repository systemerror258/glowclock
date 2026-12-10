"use strict";

/* Android shell bridge.
 *
 * Inside the APK the page is loaded in a WebView, where navigator.bluetooth does
 * not exist. `window.AndroidBLE` is injected by MainActivity; when it is present
 * this file installs the small slice of the Web Bluetooth API that app.js uses
 * (requestDevice / gatt.connect / getPrimaryService / getCharacteristic /
 * startNotifications / writeValue / characteristicvaluechanged) on top of the
 * native GATT client, and keeps the status bar colour in step with the page.
 *
 * In a normal browser window.AndroidBLE is absent and this file does nothing.
 */

(() => {
  const native = window.AndroidBLE;
  if (!native) return;

  const SERVICE_UUID = "6f1c0001-3c2a-4f7e-9b1d-8a5e2c7d4b10";
  const RX_UUID = "6f1c0002-3c2a-4f7e-9b1d-8a5e2c7d4b10";
  const TX_UUID = "6f1c0003-3c2a-4f7e-9b1d-8a5e2c7d4b10";
  const SCAN_MS = 12000;

  const $ = (sel) => document.querySelector(sel);

  /* ---------- base64 between JS bytes and the Java side ---------- */

  const toBase64 = (bytes) => {
    let text = "";
    for (let i = 0; i < bytes.length; i += 1) text += String.fromCharCode(bytes[i]);
    return btoa(text);
  };
  const fromBase64 = (text) => {
    const raw = atob(text);
    const out = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
    return out;
  };

  /* ---------- request/response channel ---------- */

  const waiters = new Map();
  let ticket = 0;

  function call(method, ...args) {
    return new Promise((resolve, reject) => {
      const id = ++ticket;
      const timer = setTimeout(() => {
        waiters.delete(id);
        reject(new Error("操作超时"));
      }, 25000);
      waiters.set(id, { resolve, reject, timer });
      try {
        native[method](id, ...args);
      } catch (error) {
        clearTimeout(timer);
        waiters.delete(id);
        reject(error);
      }
    });
  }

  function settle(id, ok, payload) {
    const waiter = waiters.get(id);
    if (!waiter) return;
    waiters.delete(id);
    clearTimeout(waiter.timer);
    if (ok) waiter.resolve(payload);
    else waiter.reject(new Error(payload || "蓝牙操作失败"));
  }

  /* ---------- the Web Bluetooth lookalike ---------- */

  let currentDevice = null;
  let nextDevice = null;
  const rxChar = new class extends EventTarget {
    constructor() {
      super();
      this.properties = { write: true, writeWithoutResponse: false, notify: false };
      this.value = null;
    }
    async writeValue(bytes) {
      await call("write", toBase64(bytes));
      return true;
    }
    async writeValueWithoutResponse(bytes) {
      await call("write", toBase64(bytes));
      return true;
    }
  }();
  const txChar = new class extends EventTarget {
    constructor() {
      super();
      this.properties = { notify: true, write: false };
      this.value = null;
    }
    async startNotifications() {
      return this;
    }
    async stopNotifications() {
      return this;
    }
  }();

  class NativeGatt {
    constructor(device) {
      this.device = device;
      this.connected = false;
    }
    async connect() {
      const info = await call("connect", this.device.id);
      this.connected = true;
      currentDevice = this.device;
      if (info && info.name) this.device.name = info.name;
      return new class {
        async getPrimaryService(uuid) {
          if (String(uuid).toLowerCase() !== SERVICE_UUID) throw new Error("没有这个蓝牙服务");
          return {
            async getCharacteristic(id) {
              const wanted = String(id).toLowerCase();
              if (wanted === RX_UUID) return rxChar;
              if (wanted === TX_UUID) return txChar;
              throw new Error("没有这个蓝牙特征");
            },
          };
        }
      }();
    }
    disconnect() {
      if (!this.connected) return;
      this.connected = false;
      try {
        native.disconnect();
      } catch {}
    }
  }

  class NativeDevice extends EventTarget {
    constructor(info) {
      super();
      this.id = info.address;
      this.name = info.name || "GlowClock";
      this.gatt = new NativeGatt(this);
    }
  }

  /* ---------- the picker sheet ---------- */

  const dialog = $("#deviceDialog");
  const list = $("#deviceList");
  const note = $("#deviceNote");
  let picker = null;
  let scanTimer = 0;
  let seen = new Map();

  function resetPicker() {
    list.replaceChildren();
    seen = new Map();
    note.hidden = false;
    note.textContent = "正在搜索附近的时钟…";
  }

  function addDevice(entry) {
    const existing = seen.get(entry.address);
    if (existing) {
      existing.rssi = entry.rssi;
      return;
    }
    const li = document.createElement("li");
    const row = document.createElement("button");
    row.type = "button";
    row.className = "ef-record ef-in-come";
    row.style.setProperty("--i", String(Math.min(seen.size, 6)));
    row.setAttribute("aria-label", `${entry.name}，信号 ${entry.rssi} dBm`);

    const tag = document.createElement("span");
    tag.className = "ef-tag";
    tag.textContent = String(entry.rssi);

    const name = document.createElement("span");
    name.className = "name ef-read";
    name.textContent = entry.name;

    const addr = document.createElement("span");
    addr.className = "ef-field";
    addr.textContent = entry.address;

    row.append(tag, name, addr);
    row.addEventListener("click", () => choose(entry));
    li.append(row);
    list.append(li);
    seen.set(entry.address, { ...entry, li });
  }

  function stopScan() {
    clearTimeout(scanTimer);
    try {
      native.stopScan();
    } catch {}
  }

  function choose(entry) {
    stopScan();
    const resolve = picker?.resolve;
    picker = null;
    dialog.close();
    if (resolve) resolve(entry);
  }

  function cancel() {
    stopScan();
    const reject = picker?.reject;
    picker = null;
    if (dialog.open) dialog.close();
    if (reject) {
      const error = new Error("已取消选择");
      error.name = "AbortError";
      reject(error);
    }
  }

  function pickDevice() {
    if (picker) cancel();
    resetPicker();
    if (!dialog.open) dialog.showModal();
    // keep the focus on the sheet itself: the first button would otherwise pick
    // up the hover/focus wipe and read as the main action
    try {
      dialog.focus();
    } catch {}
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      if (picker && seen.size === 0) {
        note.textContent = "还没找到时钟，确认它已上电后重试。";
      }
    }, SCAN_MS);
    return new Promise((resolve, reject) => {
      picker = { resolve, reject };
      try {
        native.startScan();
      } catch (error) {
        note.textContent = "无法启动扫描：" + (error.message || error);
      }
    });
  }

  $("#deviceCancel").addEventListener("click", cancel);
  dialog.addEventListener("cancel", (event) => {
    event.preventDefault();
    cancel();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) cancel();
  });

  /* ---------- messages from Java ---------- */

  const handlers = {
    device(msg) {
      if (picker) addDevice({ address: msg.address, name: msg.name || "未命名设备", rssi: msg.rssi ?? 0 });
    },
    scanEnd(msg) {
      if (!picker) return;
      clearTimeout(scanTimer);
      if (seen.size === 0) {
        note.textContent = msg && msg.message ? msg.message : "没有发现时钟，确认它已上电后重试。";
      } else {
        note.hidden = true;
      }
    },
    connected(msg) {
      settle(msg.id, true, { name: msg.name, address: msg.address });
    },
    error(msg) {
      if (typeof msg.id === "number" && msg.id > 0) settle(msg.id, false, msg.message);
      else if (picker) note.textContent = msg.message || "蓝牙出错";
    },
    write(msg) {
      settle(msg.id, Boolean(msg.ok), msg.message || "写入失败");
    },
    notification(msg) {
      if (!msg.data) return;
      try {
        txChar.value = new DataView(fromBase64(msg.data).buffer);
        txChar.dispatchEvent(new Event("characteristicvaluechanged"));
      } catch {}
    },
    disconnected(msg) {
      const device = currentDevice;
      currentDevice = null;
      if (!device) return;
      device.gatt.connected = false;
      device.dispatchEvent(new Event("gattserverdisconnected"));
      if (picker) note.textContent = msg && msg.reason ? msg.reason : "连接已断开";
    },
    update(msg) {
      settle(msg.id, msg.ok !== false, msg);
    },
    updateProgress(msg) {
      window.dispatchEvent(
        new CustomEvent("glowupdate", { detail: { state: "progress", percent: Number(msg.percent) || 0 } }),
      );
    },
    updateReady(msg) {
      window.dispatchEvent(new CustomEvent("glowupdate", { detail: { state: "installing" } }));
      settle(msg.id, true, msg);
    },
  };

  window.gcBle = {
    dispatch(raw) {
      let message;
      try {
        message = JSON.parse(raw);
      } catch {
        return;
      }
      const handler = handlers[message.type];
      if (handler) handler(message);
    },
  };

  /* ---------- navigator.bluetooth ---------- */

  if (!navigator.bluetooth) {
    Object.defineProperty(navigator, "bluetooth", {
      configurable: true,
      value: {
        async requestDevice() {
          // auto-connect: the saved clock is returned without the picker
          if (nextDevice) {
            const info = nextDevice;
            nextDevice = null;
            return new NativeDevice(info);
          }
          const info = await pickDevice();
          return new NativeDevice(info);
        },
        async getAvailability() {
          return true;
        },
      },
    });
  }

  /* ---------- the small native surface app.js uses ---------- */

  window.GlowNative = {
    saved() {
      try {
        const raw = native.savedDevice();
        return raw ? JSON.parse(raw) : null;
      } catch {
        return null;
      }
    },
    remember(address, pin, name) {
      try {
        native.rememberDevice(address || "", pin || "", name || "");
      } catch {}
    },
    forget() {
      try {
        native.forgetDevice();
      } catch {}
    },
    setAuto(on) {
      try {
        native.setAutoConnect(Boolean(on));
      } catch {}
    },
    appVersion() {
      try {
        return String(native.appVersion() || "");
      } catch {
        return "";
      }
    },
    checkUpdate() {
      return call("checkUpdate");
    },
    installUpdate(url, md5) {
      return call("installUpdate", url || "", md5 || "");
    },
    autoPick(info) {
      nextDevice = info;
    },
  };

  /* ---------- window chrome ---------- */

  const dark = () => document.documentElement.dataset.theme === "dark";

  /* WebView's prefers-color-scheme follows the app theme, not the phone, so the
   * shell reports the real night mode here (and again when it changes). */
  window.gcSetNight = (night) => {
    window.__gcSystemDark = Boolean(night);
    if (typeof window.gcNightChanged === "function") window.gcNightChanged();
  };

  function syncChrome() {
    const overview = !$("#scr-overview")?.hidden;
    const paper = dark() ? "#1B1A17" : "#F3F1EA";
    try {
      if (overview) native.setChrome("#161616", false);
      else native.setChrome(paper, !dark());
    } catch {}
  }

  new MutationObserver(syncChrome).observe(document.documentElement, {
    attributes: true,
    attributeFilter: ["data-theme"],
  });
  const overviewScreen = $("#scr-overview");
  if (overviewScreen) {
    new MutationObserver(syncChrome).observe(overviewScreen, { attributes: true, attributeFilter: ["hidden"] });
  }
  // the page says when the theme changed, including "follow the phone"
  window.addEventListener("glowtheme", syncChrome);

  /* The Android back key: close the sheet, go home, or let the shell exit. */
  window.gcBack = () => {
    if (picker) {
      cancel();
      return true;
    }
    // stay in the first-run flow rather than dropping the user into the app
    if (!$("#scr-onboard")?.hidden) return true;
    if (overviewScreen && !overviewScreen.hidden) return false;
    const home = document.querySelector('[data-tab="overview"]');
    if (home) home.click();
    return true;
  };

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", syncChrome, { once: true });
  } else {
    syncChrome();
  }
})();
