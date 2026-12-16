# 辉光时钟 · 用户版 APK（WebView 壳 + 原生蓝牙）

这是**面向用户**的版本。把 [app-endfield](../app-endfield/) 的界面装进 APK。
界面只有一份代码：`app-endfield/` 是唯一来源，构建时拷进 `assets/www`（`kit/`、`fonts/`、`img/`：
图片只拷 `img/touch-pattern.png`，原图 `*-source.*` 不进包）。

> 旧的 `android/`（`com.glowclock.app`）保留为**开发者版**，用于调试原生实现和回退。

WebView 没有 Web Bluetooth，所以本工程补了一个原生 GATT 客户端，并通过
`app-endfield/native-bridge.js` 补上页面用到的那一小段 `navigator.bluetooth`、以及
记住设备、自动连接、自更新和状态栏这些「壳」才有的能力。`app.js` 里没有为本工程写死任何东西：
浏览器里没有 `window.GlowNative` 时，这些功能整段不出现。

产物：`GlowClock-UI-v1.8.6.apk`（485 KB，debug 签名，包名 `com.glowclock.webui`，minSdk 23 / target 34）。

> 包名和旧的 `android/`（`com.glowclock.app`）不同，两个可以同时装。
> 两个图标都叫「GlowClock」（用户版桌面名，1.8.6 起从「辉光时钟」改成英文）；日常只用这个用户版，开发者版不用可以不装。

## 这版加的能力

### 1. 记住设备 / PIN，启动自动连接

- 解锁成功后，页面把 **设备地址 + PIN + 名称** 交给原生，存进 `SharedPreferences`（`glowclock_ui`）。
  比放 localStorage 稳，清站点数据也不会丢。
- 下次打开 App：主流程延迟 700 ms 自动连接上次那台，**不弹设备列表、不弹 PIN**，
  直接用记住的 PIN 解锁；PIN 错了才回到手动输入。
- 设置页「记住的时钟」：显示设备/地址、一个「启动时自动连接」开关、一个「忘记这台时钟」（带确认）。
- 失败（时钟没上电）只弹一条提示，不会挡住手动连接。

### 2. GitHub Releases 自更新

- 启动后 2.5 s 静默检查一次，设置页「版本与更新」显示当前/最新版本；有新版时按钮变成「下载并安装」。
- 读的是 `release/update.json` 里的 **`ui` 块**（`audience: user`）；
  `app` 块（`audience: developer`）属于旧原生包，互不干扰：

  ```json
  "ui": { "version": "1.8.6", "versionCode": 8,
          "file": "GlowClock-UI-v1.8.6.apk", "md5": "...", "size": 485229 }
  ```

- 下载走 GitHub 直连，失败依次换 `gh-proxy.com`、`ghproxy.net`、`ghfast.top`；
  下载到 `files/update/`，**校验 MD5** 后用 `ApkProvider`（自己写的 minimal FileProvider）
  交给系统安装器。没开「安装未知应用」时先跳到那个设置页并提示。
- 进度用 24 格分段进度条显示百分比，下载完按钮恢复。

### 3. 跟随手机深浅色（默认）

- **默认就是跟随系统**：不写任何主题偏好时，页面按手机当前的深浅色渲染。
  这一版还做了一次性迁移，把以前点过「深浅」留下的偏好清掉，升级后默认回到跟随系统。
- 设置页「外观」三档：跟随系统 / 浅色 / 深色；顶栏「深浅」按钮是临时切换，会记成浅色或深色。
- **WebView 里的 `prefers-color-scheme` 不可信**（它跟的是 App 主题，不是手机），所以：
  - 加载时把手机的夜间模式作为 `?night=1|0` 附在地址上，页面首帧就是对的，不会闪一下；
  - 页面里以 `window.__gcSystemDark` 为准，`matchMedia` 只作为浏览器里的兜底；
  - 系统切换时原生 `onConfigurationChanged` 调用 `gcSetNight(true|false)`，页面即时换色；
  - 顺手关掉 WebView 的自动暗化（`forceDarkAllowed=false`、`setAlgorithmicDarkeningAllowed(false)`），
    避免平台在页面自己的深色上再叠一层。
- 主题现在**始终是显式的 `data-theme`**，不再依赖媒体查询分支——只有一处真相，
  浏览器和 WebView 行为一致；`<meta name="theme-color">` 也跟着换。

### 4. 环境（天气）设置

灯板上的 `TT_HH_AQ` 那组读数以前只能看、不能调，现在在「显示 → 环境信息」里补齐：

- 当前读数：温度、湿度、空气质量、定位城市（`status.env`，真实数据）。
- 开关「在灯板上显示环境信息」（`sensor_enabled`）。
- 刷新间隔 10–180 分钟（`weather_refresh_min`）。
- 三个偏移：温度 -20–20 °C、湿度 -30–30 %、空气 -50–50
  （`temp_offset_c` / `humidity_offset` / `aqi_offset`），用来对齐本地体感。
- 保存走 `config.set`，范围和固件端校验一致，越界会先提示再拦下，不会发出去。

### 5. 公共 NTP 补全

「时区与校时」的 NTP 输入框下面补了 8 个公共服务器，点一下填进去，当前用的那个是琥珀色：

```text
ntp.aliyun.com（默认）  ntp.tencent.com   cn.pool.ntp.org   pool.ntp.org
time.cloudflare.com     time.google.com   ntp.ntsc.ac.cn    time.windows.com
```

这份列表和固件 `timekeeper.cpp` 里的默认 + 轮换列表一致：主服务器不通时，时钟会按这个顺序换着重试。

### 6. 固件 OTA

- 更新清单里的 `firmware` 块（版本 + 文件名）会一起拿来比对：设备当前固件来自 `hello`，
  有更新时「版本与更新」出现 `// FIRMWARE` 段和「升级固件」按钮。
- 点下去先确认（提示保持供电、约 1 分钟、蓝牙会断），确认后只发一条 `ota {url}` 给时钟；
  **固件由时钟自己通过 WiFi 下载**，App 不下载、不占流量。
- 发送成功后进入等待：每 5 秒用记住的设备尝试重连，最多 3 分钟。
  连回来会提示「时钟回来了」，固件版本自动刷新成新的。
- 前置条件检查：没连时钟、没解锁、时钟没连 WiFi 都会先拦下并说明原因。

## 怎么跑

```powershell
# 需要 JDK 17 + Android SDK platform 34 + build-tools 34.0.0
cd android-endfield
powershell -ExecutionPolicy Bypass -File .\build_apk.ps1
```

`aapt2` 不认中文路径，脚本会自己把 java / res / manifest / assets 复制到
`%TEMP%\GlowClockWebApk` 再编译，最后把 APK 拷回本目录。

装到手机：`adb install -r GlowClock-UI-v1.8.6.apk`，或者把 APK 传到手机点开安装
（需要允许「安装未知来源应用」）。

## 发版（自更新要能真的用上）

`prepare_update.ps1` 会生成 `update/` 作为**上传目录**（本地生成，已 gitignore），
并把同一份内容同步进 `release/` 供提交：

```text
update/（上传这五个）
  update.json                 schema 2：ui / app / firmware
  GlowClock-UI-vX.Y.Z.apk     这个壳（用户版，ui 块，audience: user）
  GlowClock-vX.Y.Z.apk        旧原生包（开发者版，app 块，audience: developer）
  GlowClock-vX.Y.Z-app.bin    固件 OTA 镜像（两个 App 共用）
  GlowClock-vX.Y.Z-full.bin   整片镜像（USB 烧录用，App 不下）
```

```powershell
# 1. 构建用户版，产物拷进 release/
cd android-endfield; .\build_apk.ps1
Copy-Item .\GlowClock-UI-v1.8.6.apk ..\release\
# 2. 生成 update/ 和清单（自动带上 ui 块的 MD5/size）
cd ..; powershell -ExecutionPolicy Bypass -File tools\prepare_update.ps1
# 3. 把 update/ 里的五个文件拖进 GitHub Release
```

`prepare_update.ps1` 会从 `android-endfield/AndroidManifest.xml` 读这个壳的版本号；
`release/` 里没有 UI 包时这一段自动跳过（清单里就没有 `ui` 块，App 会提示"暂时只能手动安装"）。
`app` 块从 `android/AndroidManifest.xml` 读开发者版版本号，动作一样。

## 壳里做了什么

| 部分 | 做法 |
| --- | --- |
| 页面来源 | `https://appassets.androidplatform.net/assets/www/`，由 `shouldInterceptRequest` 从 `assets` 直接读，给页面一个正常的安全源（localStorage、hash 路由都正常），不依赖服务器也不走 `file://` |
| 页面缓存 | 故意不打包 `sw.js`：APK 自带资源，绝不能再被旧的 Service Worker 缓存挡住 |
| 蓝牙 | `MainActivity` 里的 GATT 客户端：按服务 UUID 过滤扫描、连上后 500 ms 再发现服务、写 CCCD 订阅、20 字节分片写、收到的数据按行切分 |
| 页面 ↔ 原生 | Java 调 `gcBle.dispatch(json)`；页面调 `AndroidBLE.*`（扫描/连接/写入/状态栏/退出） |
| 页面 ↔ 壳能力 | `window.GlowNative`：`saved()` / `remember()` / `forget()` / `setAuto()` / `checkUpdate()` / `installUpdate()` / `appVersion()` / `autoPick()` |
| 自更新 | `UpdateClient`：取清单、比版本、多镜像下载、MD5 校验、`ApkProvider` + 系统安装器 |
| 记住设备 | `SharedPreferences`（`glowclock_ui`），页面启动时同步读出来 |
| 状态栏 | 页面按当前页面和深浅主题调 `setChrome(颜色, 是否深色图标)`；总览是深色条，其余跟主题 |
| 返回键 | 先关面板，再回总览，都不是才退出 App |
| 权限 | Android 12+ 要 `BLUETOOTH_SCAN` / `BLUETOOTH_CONNECT`，12 以下回落到定位；首次点「连接蓝牙」时申请；自更新要 `REQUEST_INSTALL_PACKAGES` |

协议消息（Java → 页面）：

```text
{type:'device', address, name, rssi}
{type:'scanEnd', message?}
{type:'connected', id, name, address}
{type:'error', id?, message}
{type:'write', id, ok, message?}
{type:'notification', data(base64, 一行 JSON + \n)}
{type:'disconnected', reason?}
{type:'update', id, ok, available, version, url, md5, message?}
{type:'updateProgress', id, percent}
{type:'updateReady', id}
```

## 文件

```text
android-endfield/
  AndroidManifest.xml         包名、权限、单 Activity（竖屏）、ApkProvider
  java/com/glowclock/webui/
    MainActivity.java         WebView 壳 + GATT 客户端 + JS 桥
    UpdateClient.java         检查 / 下载 / 校验 / 调起安装
    ApkProvider.java          自更新 APK 的 minimal FileProvider
  res/                        主题、字符串、5 个密度图标
  build_apk.ps1               aapt2 / javac / d8 / zipalign / apksigner 一条龙
  debug.keystore              debug 签名（和 android/ 同一把，方便覆盖安装）
  tools/make_launcher_icons.py
  tools/bridge-test.mjs       假原生桥，把整条链路跑一遍（不需要手机）
  screenshots/                APK 里的面板、连上以后的总览、设置页
```

## 验证过的

- `build_apk.ps1` 编译通过，`apksigner verify` v1 / v2 / v3 全过；
- `aapt2 dump badging`：`com.glowclock.webui`、versionCode 8 / versionName 1.8.6、
  label「GlowClock」、启动 Activity、`REQUEST_INSTALL_PACKAGES`、minSdk 23 / targetSdk 34；
- APK 里 25 个条目齐全，dex 里能查到 `MainActivity`、`UpdateClient`、`ApkProvider`、
  `savedDevice`、`checkUpdate`、`installUpdate`；
- `update/` 与 `release/` 里是同一份五个文件，`update.json` 的 `ui.md5` 与刚构建的 APK 一致；
- `tools/bridge-test.mjs`（假原生桥，真固件 JSON 协议）**52 项全过**：
  选设备 → PIN → 连上 → 记住地址和 PIN → 设置页显示 → **重载页面后自动连接（不弹列表、不弹 PIN）**
  → 忘记（带确认）→ 检查更新 → 下载进度 100% → 调起安装
  → **环境读数 + 保存环境设置** → **8 个公共 NTP、点选填入** → **固件升级（确认 → 发 ota 地址）**
  → **跟随系统：模拟 WebView 只调 `gcSetNight(true)`（媒体查询仍是浅色）→ 页面与状态栏都变深**
  → 浏览器媒体查询路径 → 固定深色不受亮色手机影响 → 切回跟随系统
  → **首次设置：连接蓝牙 →（自动扫描、下拉选 SSID）配置 WiFi → 进入主页（步骤条 01→02→03、跳过后记住不再出现）**；
- 网页版回归（`app-endfield/tools/smoke.mjs`）仍然全过。

## 没验证的 / 缺的

- **没在真手机上装过**：本机没有 Android 设备。蓝牙、状态栏、安装器都是按旧版跑通过的流程写的，
  但真机上的 133、配对残留、安装未知应用这些只有实机能验证。
- 自更新只在假的桥里跑通过（清单解析、版本比较、进度、安装调用）；真实下载与安装没跑过，
  因为那需要真实发布一个 Release。固件 OTA 同理：只验证到"命令和地址发出去"，
  时钟真的下载重启没跑过。
- 按需求明确不做的：触摸参数设置（TTP223 阈值、长按时长、整点乱码时长）、主题色自定义。
  固件里的这些参数仍保持默认值。
