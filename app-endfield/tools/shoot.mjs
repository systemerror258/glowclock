// Screenshot the PWA in real mobile emulation (390x844, DPR 2, touch) over CDP.
// Design aid only; not part of the app.
//
//   1. python -m http.server 8817 --bind 127.0.0.1     (from the repo root)
//   2. start Edge headless with --remote-debugging-port=9333, then
//   3. node app-endfield/tools/shoot.mjs <outDir>
//
// Edge must be started by the caller: when the browser is spawned from Node the
// page sessions open but never answer CDP commands. Commands go through the
// browser endpoint with Target.attachToTarget {flatten:true}.
// SHOT_WIDTH=360 renders a small phone; default 390.

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

const PORT = Number(process.env.CDP_PORT || 9333);
const BASE = process.env.APP_URL || "http://127.0.0.1:8817/app-endfield/";
const OUT = path.resolve(process.argv[2] || "app-endfield/screenshots");
const WIDTH = Number(process.env.SHOT_WIDTH || 390);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* A shot may carry a `before` script that fills the screen with sample values
   so the review screenshots show populated rows. The shipped app never does. */

const SHOTS = [
  { name: "overview-light", url: BASE },
  { name: "overview-dark", url: `${BASE}?theme=dark` },
  {
    name: "overview-connected",
    url: BASE,
    before: `(() => {
      const digits = ['1','2','','0','4','','0','9'];
      [...document.querySelectorAll('#boards .gc-cell b')].forEach((b, i) => (b.textContent = digits[i]));
      document.querySelector('#ovDate').textContent = '2026.12.08 周一';
      document.querySelector('#ovSync').textContent = '已校时';
      document.querySelector('#ovTz').textContent = 'UTC+08:00';
      document.querySelector('#ovDeviceTime').textContent = '2026.12.08 09:41:02';
      document.querySelector('#ovSource').textContent = 'NTP 自动校时';
      document.querySelector('#ovSyncAge').textContent = '12 分钟前';
      document.querySelector('#ovZone').textContent = 'UTC+08:00';
      document.querySelector('#figRssi').textContent = '-58';
      document.querySelector('#figAge').textContent = '12';
      document.querySelector('#figCmd').textContent = '07';
      document.querySelector('#clockState').textContent = '已校时';
      document.querySelector('#clockState').className = 'ef-state';
      document.querySelector('#cmdState').textContent = 'GlowClock-A1B2';
      document.querySelector('#connectBtn').textContent = '断开蓝牙';
      document.querySelector('#connectBtn').className = 'ef-btn gc-wide';
      document.querySelector('#syncNowBtn').className = 'ef-btn go';
      const led = { ovWifi: '已连接', ovSsid: 'Home-2.4G', ovIp: '192.168.1.42', ovRssi: '-58 dBm' };
      for (const [id, v] of Object.entries(led)) document.querySelector('#' + id).textContent = v;
      const log = [
        ['No.007', '09:41:02', '读取状态', '182 ms'],
        ['No.006', '09:41:01', '读取配置', '204 ms'],
        ['No.005', '09:40:58', 'NTP 校时', '1260 ms'],
        ['No.004', '09:40:41', '解锁', '96 ms'],
      ];
      document.querySelector('#ovLogEmpty').hidden = true;
      document.querySelector('#ovLog').innerHTML = log
        .map(([t, time, name, ms], i) =>
          '<li><div class="ef-record"><span class="ef-tag' +
          (i === 0 ? ' is-current' : '') + '">' + t +
          '</span><time class="ef-field">' + time +
          '</time><span class="name ef-read">' + name +
          '</span><span class="ef-field">' + ms + '</span></div></li>')
        .join('');
    })()`,
  },
  {
    name: "network-scan",
    url: `${BASE}#network`,
    before: `(() => {
      const rows = [
        ['加密', 4, 'Home-2.4G', '-52'],
        ['加密', 3, 'CMCC-8f2c', '-67'],
        ['开放', 2, 'GlowClock-A1B2', '-74'],
        ['加密', 1, 'Xiaomi_5G', '-86'],
      ];
      document.querySelector('#wifiEmpty').hidden = true;
      document.querySelector('#scanCount').textContent = '4 个';
      document.querySelector('#wifiList').innerHTML = rows
        .map(([tag, level, name, dbm], i) =>
          '<li><div class="ef-record ef-in-come" style="--i:' + i + '"><span class="ef-tag">' + tag +
          '</span><span class="name ef-read">' + name + '</span><span class="ef-field">' +
          '<span class="gc-bars" aria-hidden="true">' +
          [0,1,2,3].map((n) => '<i style="--h:' + (3 + n * 3) + ';opacity:' + (n < level ? 1 : 0.25) + '"></i>').join('') +
          '</span><span>' + dbm + ' dBm</span></span></div></li>')
        .join('');
      document.querySelector('#ssidInput').value = 'Home-2.4G';
      document.querySelector('#netState').textContent = '已连接';
      document.querySelector('#netState').className = 'ef-state';
      document.querySelector('#netSsid').textContent = 'Home-2.4G';
      document.querySelector('#netIp').textContent = '192.168.1.42';
      document.querySelector('#netRssi').textContent = '-58 dBm';
    })()`,
  },
  { name: "display", url: `${BASE}#display` },
  { name: "calib", url: `${BASE}#calib` },
  {
    name: "calib-running",
    url: `${BASE}#calib`,
    before: `(() => {
      const c = document.querySelector('#calDigits');
      c.innerHTML = '';
      for (let d = 0; d <= 9; d += 1) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ef-chip' + (d < 2 ? ' is-taken' : '');
        b.textContent = String(d);
        b.disabled = d < 2;
        c.append(b);
      }
      const skip = document.createElement('button');
      skip.type = 'button';
      skip.className = 'ef-btn gc-skip';
      skip.textContent = '这颗不亮，跳过';
      c.append(skip);
      document.querySelector('#calState').textContent = '校准中';
      document.querySelector('#calState').className = 'ef-state is-alert';
      document.querySelector('#calStatus').textContent = '校准中';
      document.querySelector('#calCount').textContent = '02 / 10';
      document.querySelector('#calBar').style.setProperty('--p', '0.2');
      document.querySelector('#calProgress').setAttribute('aria-valuenow', '2');
      document.querySelector('#calLedBig').textContent = '03';
      document.querySelector('#calStep').textContent = '第 3 颗 LED 已点亮。它实际照亮的是哪个数字？';
      document.querySelector('#startCalBtn').hidden = true;
    })()`,
  },
  { name: "settings", url: `${BASE}#settings` },
  { name: "settings-dark", url: `${BASE}?theme=dark#settings` },
  {
    name: "pin-dialog",
    url: `${BASE}#overview`,
    before: `document.querySelector('#pinDialog').showModal()`,
  },
  {
    name: "toast",
    url: `${BASE}#network`,
    before: `(() => {
      const el = document.createElement('div');
      el.className = 'ef-toast';
      el.setAttribute('role', 'status');
      el.textContent = '已写入，时钟正在连接 WiFi';
      document.body.append(el);
    })()`,
  },
];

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

  for (const shot of SHOTS) {
    console.log(`-> ${shot.name}`);
    const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
    const page = (method, params) => browser.send(method, params, sessionId);
    try {
      await page("Page.enable");
      await page("Runtime.enable");
      await page("Emulation.setDeviceMetricsOverride", { width: WIDTH, height: 844, deviceScaleFactor: 2, mobile: true });
      await page("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      await page("Page.navigate", { url: shot.url });
      await sleep(1500);
      // a clean profile shows the first-run setup; dismiss it so the tabs render
      await page("Runtime.evaluate", {
        expression:
          "(() => { const s = document.getElementById('scr-onboard'); if (s && !s.hidden) document.querySelector('#onboardSkip').click(); })()",
        awaitPromise: true,
      });
      await sleep(400);
      if (shot.before) await page("Runtime.evaluate", { expression: shot.before, awaitPromise: true });
      await sleep(800);

      const metrics = await page("Page.getLayoutMetrics");
      const full = Math.min(metrics.cssContentSize.height, 3200);
      const probe = await page("Runtime.evaluate", {
        expression:
          "JSON.stringify({w: innerWidth, sw: document.documentElement.scrollWidth, fonts: document.fonts.status, hoverNone: matchMedia('(hover: none)').matches})",
        returnByValue: true,
      });
      const info = JSON.parse(probe.result.value);
      if (info.sw > info.w) console.log(`  ! horizontal overflow ${info.sw} > ${info.w}`);

      // the phone as you hold it, then the whole page for review.
      // DPR is 2 already, so clip.scale stays 1 and the files come out at 2x.
      for (const [suffix, height] of [["", 844], ["-full", full]]) {
        if (suffix) {
          // a fixed bar has no place in the middle of a full-page shot
          await page("Runtime.evaluate", {
            expression: "document.querySelector('.ef-tabbar').style.position='static'",
          });
        }
        const png = await page("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: height > 844,
          clip: { x: 0, y: 0, width: WIDTH, height, scale: 1 },
        });
        await writeFile(path.join(OUT, `${shot.name}${suffix}.png`), Buffer.from(png.data, "base64"));
        if (suffix) {
          await page("Runtime.evaluate", {
            expression: "document.querySelector('.ef-tabbar').style.position=''",
          });
        }
      }
      console.log(`  ok ${WIDTH}x844 + ${WIDTH}x${Math.round(full)} @2x fonts=${info.fonts} hover-none=${info.hoverNone}`);
    } catch (error) {
      console.log(`  ! ${error.message}`);
    } finally {
      await browser.send("Target.closeTarget", { targetId }).catch(() => {});
    }
  }

  browser.close();
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
