// Functional smoke test over CDP: navigation, guard notices, theme switch,
// layout width on three phone sizes, and no page errors.
// Edge must already be running with --remote-debugging-port=9333.
//
//   node app-endfield/tools/smoke.mjs

const PORT = Number(process.env.CDP_PORT || 9333);
const BASE = process.env.APP_URL || "http://127.0.0.1:8817/app-endfield/";
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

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
  let version = null;
  for (let i = 0; i < 40 && !version; i += 1) {
    try {
      version = await (await fetch(`http://127.0.0.1:${PORT}/json/version`)).json();
    } catch {
      await sleep(300);
    }
  }
  if (!version) throw new Error(`no DevTools endpoint on port ${PORT}`);

  const browser = client(version.webSocketDebuggerUrl);
  await browser.ready;

  const { targetId } = await browser.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await browser.send("Target.attachToTarget", { targetId, flatten: true });
  const page = (method, params) => browser.send(method, params, sessionId);
  const errors = [];

  await page("Runtime.enable");
  await page("Page.enable");

  const evalJs = async (expression) => {
    const out = await page("Runtime.evaluate", { expression, returnByValue: true, awaitPromise: true });
    if (out.exceptionDetails) throw new Error(out.exceptionDetails.text || "evaluate failed");
    return out.result.value;
  };

  // collect page errors by polling the console through a page-side hook
  const installErrorHook = () =>
    evalJs(`(() => {
    window.__errs = [];
    addEventListener('error', (e) => window.__errs.push(String(e.message)));
    addEventListener('unhandledrejection', (e) => window.__errs.push('rejection: ' + String(e.reason)));
  })()`);

  await page("Emulation.setDeviceMetricsOverride", { width: 390, height: 844, deviceScaleFactor: 2, mobile: true });
  await page("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  await page("Page.navigate", { url: BASE });
  await sleep(1500);
  await installErrorHook();

  console.log("structure");
  (await evalJs("document.querySelectorAll('#boards .gc-cell').length")) === 8
    ? pass("8 board cells")
    : fail("board strip did not render 8 cells");
  (await evalJs("document.querySelectorAll('#layoutBoards .gc-cell').length")) === 8
    ? pass("8 layout cells")
    : fail("layout strip did not render 8 cells");
  (await evalJs("document.querySelectorAll('.ef-tabbar a').length")) === 5
    ? pass("5 tabs")
    : fail("tab bar does not have 5 items");
  (await evalJs("document.fonts.check('16px Saira')")) ? pass("Saira loaded") : fail("Saira is not available");
  (await evalJs("(() => { const i = document.querySelector('.gc-touch img'); return i && i.complete && i.naturalWidth > 0; })()"))
    ? pass("touch pattern image loads")
    : fail("touch pattern image did not load");
  (await evalJs("document.querySelector('#pairDialog .gc-touch figcaption')?.textContent || ''")).includes("点击图案")
    ? pass("pairing step names the pattern as the touch button")
    : fail("pairing caption does not name the pattern");

  // a fresh profile opens the first-run setup; dismiss it before the tab checks
  if (!(await evalJs("document.getElementById('scr-onboard').hidden"))) {
    await evalJs("document.querySelector('#onboardSkip').click()");
    await sleep(400);
    pass("first-run setup dismissed");
  }

  console.log("navigation");
  for (const name of ["network", "display", "calib", "settings", "overview"]) {
    await evalJs(`document.querySelector('[data-tab="${name}"]').click()`);
    await sleep(120);
    const shown = await evalJs(`[...document.querySelectorAll('.gc-screen')].filter((s) => !s.hidden).map((s) => s.id).join(',')`);
    shown === `scr-${name}` ? pass(`tab ${name} shows scr-${name}`) : fail(`tab ${name} shows ${shown}`);
    const current = await evalJs(`document.querySelector('.ef-tabbar [aria-current="page"]')?.dataset.tab`);
    current === name ? pass(`aria-current on ${name}`) : fail(`aria-current is ${current} on ${name}`);
  }
  await evalJs("history.replaceState(null, '', '#overview')");

  console.log("guards and dialogs");
  await evalJs("document.querySelector('#connectBtn').click()");
  await sleep(250);
  const noBt = await evalJs("document.querySelector('.gc-content .ef-notice')?.textContent || ''");
  noBt.includes("蓝牙") ? pass(`connect without a device says: ${noBt}`) : fail(`connect notice: "${noBt}"`);

  await evalJs("document.querySelector('[data-tab=\"network\"]').click()");
  await sleep(120);
  await evalJs("document.querySelector('#saveWifiBtn').click()");
  await sleep(250);
  const guard = await evalJs("document.querySelector('.gc-content .ef-notice')?.textContent || ''");
  guard.includes("还没有连接时钟") ? pass("wifi save is guarded when offline") : fail(`guard notice: "${guard}"`);

  await evalJs("document.querySelector('#pinDialog').showModal(); document.querySelector('#pinInput').value='123456'");
  const open = await evalJs("document.querySelector('#pinDialog').open");
  open ? pass("pin dialog opens") : fail("pin dialog did not open");
  await evalJs("document.querySelector('#pinFormDialog').requestSubmit()");
  await sleep(400);
  const closed = await evalJs("!document.querySelector('#pinDialog').open");
  closed ? pass("pin dialog closes on submit") : fail("pin dialog stayed open");

  console.log("theme");
  const before = await evalJs("document.documentElement.dataset.theme || 'system'");
  await evalJs("document.querySelector('[data-theme-toggle]').click()");
  await sleep(500);
  const after = await evalJs("document.documentElement.dataset.theme");
  after && after !== before ? pass(`theme flips to ${after}`) : fail(`theme stayed ${before}`);
  await evalJs("localStorage.removeItem('theme'); document.documentElement.dataset.theme='light'");

  console.log("widths");
  for (const width of [360, 390, 430]) {
    await page("Emulation.setDeviceMetricsOverride", { width, height: 844, deviceScaleFactor: 2, mobile: true });
    await sleep(150);
    for (const name of ["overview", "network", "display", "calib", "settings"]) {
      await evalJs(`document.querySelector('[data-tab="${name}"]').click()`);
      await sleep(80);
      const overflow = await evalJs("document.documentElement.scrollWidth - innerWidth");
      if (overflow > 0) fail(`${width}px / ${name}: overflows by ${overflow}px`);
    }
  }
  pass("no horizontal overflow at 360 / 390 / 430 on any screen");

  const pageErrors = await evalJs("(window.__errs || []).join(' | ')");
  pageErrors ? fail(`page errors: ${pageErrors}`) : pass("no page errors");

  console.log("reduced motion");
  await page("Emulation.setEmulatedMedia", { features: [{ name: "prefers-reduced-motion", value: "reduce" }] });
  await page("Page.navigate", { url: BASE });
  await sleep(1200);
  const opacity = await evalJs("getComputedStyle(document.querySelector('.gc-hero')).opacity");
  opacity === "1" ? pass("content visible with motion off") : fail(`panel opacity is ${opacity}`);
  const running = await evalJs("document.getAnimations().length");
  running === 0 ? pass("nothing is animating") : fail(`${running} animations still running`);
  await page("Emulation.setEmulatedMedia", { features: [] });

  await browser.send("Target.closeTarget", { targetId }).catch(() => {});
  browser.close();
  console.log(problems.length ? `\n${problems.length} problem(s)` : "\nall checks passed");
  process.exit(problems.length ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
