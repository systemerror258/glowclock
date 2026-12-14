# 辉光时钟 · GlowClock

基于现有 **LED_UNIT** 灯板原理图设计的 8 组亚克力数字时钟主控程序：

- **ESP32-S3 主控固件**：64 位 74HC595 级联、HH _ MM _ SS 时钟布局、WiFi、SNTP 自动校时、BLE 配网与配置。
- **用户版 App**：终末地工业风界面，WebView 壳 + 原生蓝牙，跟随手机深浅色，装到手机即可配网/校时/校准。
- **开发者版 App**：旧的原生 Java 实现，保留作调试、对照和回退。
- **完整文档**：接线、电源评审、BLE 协议、烧录配网、测试验收。

> 当前硬件：8 块 `LED_UNIT` 灯板（每块 1 片 TM74HC595 + 10 颗橙光 LED，5 列 × 2 行），
> 通过 H1/H2 的 5 针连接器级联。主控使用 **ESP32-S3-DevKitC-1（8 MB Flash）**。

<p align="center">
  <img src="app-endfield/screenshots/overview-connected.png" width="30%" alt="总览" />
  <img src="app-endfield/screenshots/display.png" width="30%" alt="显示" />
  <img src="app-endfield/screenshots/settings.png" width="30%" alt="设置" />
</p>

## 两个 App：用户版 / 开发者版

| | 用户版（推荐日常使用） | 开发者版 |
| --- | --- | --- |
| 面向 | 拿到时钟的人：配网、校时、显示、校准 | 开发/调试：改原生 Java、对照界面、出问题时的回退 |
| 界面 | 终末地工业风，五个页面，跟随手机深浅色 | 原生 Java 单 Activity |
| 包名 | `com.glowclock.webui` | `com.glowclock.app` |
| 安装包 | [GlowClock-UI-v1.8.5.apk](release/GlowClock-UI-v1.8.5.apk) | [GlowClock-v1.6.6.apk](release/GlowClock-v1.6.6.apk) |
| 源码 | `app-endfield/` + `android-endfield/` | `app/` + `android/` |
| OTA 清单块 | `ui`（`audience: user`） | `app`（`audience: developer`） |

两个包名不同，可以同时安装；OTA 也各走各的块，互不覆盖。日常只用用户版，
开发者版只在需要动原生代码或排查问题时才装。

## 时钟布局

8 块板从左到右固定为：

```
位置:   0    1    2    3    4    5    6    7
内容:  H十  H个  空   M十  M个  空   S十  S个
示例:   1    5    ·    0    4    ·    0    9
```

- 第 2、5 号位置（从 0 开始）是**真实存在的灯板**，只是保持熄灭，用作分隔。
- 小时、分钟、秒都是两位，前导零保留：`09 _ 05 _ 03`。
- 每块板同一时刻只点亮 1 颗 LED，因此不需要扫描刷新，无闪烁。

![8 组布局](docs/clock-layout.png)

## 目录

```
firmware/                 ESP32-S3 固件（PlatformIO）
  platformio.ini
  src/
    config.h              引脚、UUID、默认参数
    layout.h              HH_MM_SS 布局（纯逻辑）
    led_codec.h           74HC595 位编码（纯逻辑）
    display.*             64 位级联帧输出
    settings.*            NVS 配置、随机 PIN
    timekeeper.*          WiFi + SNTP + 时区 + 夜间模式
    ble_service.*         BLE GATT 服务与分片收发
    command_router.*      JSON 命令处理
    main.cpp              启动、主循环、串口
android/                  开发者版 App（原生 Java，无 Gradle 依赖）
android-endfield/         用户版 APK 壳（WebView + 原生 GATT，无 Gradle 依赖）
app/                      旧版 PWA（Web Bluetooth，调试/回退）
app-endfield/             用户版界面（PWA + APK 共用同一份页面）
docs/                     设计、接线、协议、烧录、测试文档
hardware/                 原理图与硬件资料
release/                  发布目录：APK、固件、update.json
tools/                    纯逻辑验证、清单生成、发布脚本
backup/                   界面重做前的 PWA 快照
```

## 快速开始

1. **接线**：按 [接线与硬件检查](docs/02-接线与硬件检查.md) 连接 ESP32、8 块灯板和电源。**先阅读 3.3 V / 5 V 评审**，现有灯板推荐使用 3.3 V 供电。
2. **烧录**：安装 PlatformIO，执行 `pio run -t upload`；也可以直接烧 `release/GlowClock-v1.7.0-full.bin`（偏移 `0x0`）。若中文路径编译报 `cannot open map file`，改用 `firmware\build.ps1`。详见 [编译、烧录与配网](docs/04-编译烧录与配网.md)。
3. **安装 App**：把 [GlowClock-UI-v1.8.5.apk](release/GlowClock-UI-v1.8.5.apk)（用户版）传到手机安装；打开后扫描 `GlowClock-XXXX`。界面说明见 [用户版 App](android-endfield/README.md)。
4. **首次配对**：App 连接后生成 6 位 PIN 并推送到时钟；时钟显示该 PIN；点击时钟的触摸按键确认；App 随后自动解锁。
5. **连接**：App → 扫描蓝牙 → 选择时钟 → 手机推送 PIN → 时钟显示 PIN → 点击触摸按键 → 配网 → 等待自动校时。
6. **忘记 PIN 且串口不可用**：上电时按住触摸按键约 1.5 秒，时钟会持续显示当前 PIN，直到手机或串口成功认证。
7. **校准**：进入“校准”，逐个点亮 LED 并选择实际数字，保存。首次组装强烈建议做一次。

开发者版 App 的安装与界面说明见 [原生 Android App](docs/08-原生Android-App.md)（同样的 BLE 协议，包名不同，可共存）。

## 已实现的功能

| 需求 | 实现 |
| --- | --- |
| 手机 App 蓝牙连接 | NimBLE 自定义 GATT，JSON 行协议，应用层 PIN + 静态 BLE passkey，断线自动重新广播 |
| 记住设备自动连接 | 两个 App 都保存上次设备地址/PIN，启动自动连接并自动解锁；可一键忘记 |
| 主页只做预览 | 大号时间 + WiFi/环境/触摸/校准摘要；所有修改项进入各自子页面 |
| 统一按钮与动效 | 所有按钮使用主题色，按下变暗/涟漪/缩放；子页面淡入展开 |
| 用户版界面 | 总览 / 配网 / 显示 / 校准 / 设置五页，8 格灯板实时读数，跟随系统深浅色 |
| 自定义 App 主题 | 开发者版高级设置可改主题色/背景色；用户版用固定的终末地配色 |
| GitHub OTA | 用户版检查 `ui` 块，开发者版检查 `app` 块；固件由时钟 WiFi 下载并重启 |
| 版本清单 | GitHub Releases 的 `update.json` + 两个 APK + `-app.bin`，工具自动生成 MD5 |
| GitHub 加速 | App 和固件内置 `gh-proxy.com`、`ghproxy.net`、`ghfast.top`，直连失败自动切换 |
| 设置开发板 WiFi | App 扫描 2.4 GHz 网络，写入 SSID/密码到 NVS，自动重连 |
| 连 WiFi 后自动校时 | SNTP，阿里云主服务器 + 7 个公共服务器轮换，联网即同步，每 6 小时重同步 |
| 亚克力 0-9 数字 | 每板 10 颗 LED，数字→LED 映射可在 App 中校准并保存 |
| 8 块板一组、排成一排 | 8 × 74HC595 = 64 位级联，一次锁存整排 |
| 两个小时空两个分钟空两个秒 | `HH _ MM _ SS`，两个空白组保持熄灭 |
| TTP223 触摸交互 | 单击日期 → 天气 → 时间；长按手动乱码；超时自动回时间 |
| 联网天气显示 | 公网 IP 定位 → Open-Meteo 温度/湿度/空气质量，显示为 `TT_HH_AQ` |
| 固件升级提醒 | 升级中常驻通知“请勿断电”，完成后通知结果 |
| 整点乱码动画 | 每小时整点随机乱码 2 秒，像世界线变动仪；App 可开关/调时长 |

## 重要硬件提醒

现有 `LED_UNIT` 原理图标称 5 V，但：

- 74HC595 的输入高电平门槛在 5 V 供电时约为 3.5 V，ESP32 的 3.3 V GPIO 不能稳定驱动；
- 68 Ω 行限流电阻在 5 V 下会让单颗 LED 电流接近或超过 20 mA 额定值。

因此**推荐把灯板的“5V”网络实际接 3.3 V**：逻辑电平直接兼容，单颗 LED 电流回到约 7–14 mA，无需电平转换。代价是亮度略低。若坚持 5 V，需要加 74HCT245/74HCT125 电平转换，并建议把 68 Ω 改为 100–120 Ω。详见 [接线与硬件检查](docs/02-接线与硬件检查.md)。

## OTA 发布

OTA 统一走 GitHub Releases。`latest` 里固定放这五个文件（清单 + 四个资产）：

```text
update.json
GlowClock-UI-vX.Y.Z.apk      用户版 APK（ui 块，面向用户）
GlowClock-vX.Y.Z.apk         开发者版 APK（app 块，面向开发者）
GlowClock-vX.Y.Z-app.bin     固件 OTA 镜像（两个 App 共用）
GlowClock-vX.Y.Z-full.bin    整片镜像（配 USB 烧录用，不参与 OTA）
```

`update.json` 把两个 App 分开写，并带上 `audience` 说明用途：

```json
{
  "schema": 2,
  "ui": {
    "audience": "user",
    "label": "辉光时钟",
    "package": "com.glowclock.webui",
    "version": "1.8.5",
    "versionCode": 7,
    "file": "GlowClock-UI-v1.8.5.apk",
    "md5": "...",
    "size": 485229
  },
  "app": {
    "audience": "developer",
    "label": "辉光时钟 · 开发者版",
    "package": "com.glowclock.app",
    "version": "1.6.6",
    "versionCode": 18,
    "file": "GlowClock-v1.6.6.apk",
    "md5": "..."
  },
  "firmware": {
    "version": "1.7.0",
    "file": "GlowClock-v1.7.0-app.bin",
    "md5": "..."
  }
}
```

- 用户版只读 `ui` 块，开发者版只读 `app` 块；`app` 这个键名从 1.6.x 一直沿用，老版本 App 升级不受影响。
- 固件块两个 App 都会比对，由时钟自己通过 WiFi 下载，App 不占流量。

把两个 APK 和固件放进 `release/`，再运行：

```powershell
powershell -ExecutionPolicy Bypass -File tools\prepare_update.ps1
```

脚本会从两个 `AndroidManifest.xml` 读版本号、重新计算 MD5/大小，生成上传目录 `update/`（本地生成，已 gitignore），并把同一份清单和资产同步到 `release/` 供提交。然后把 `update/` 里的五个文件作为 **Release assets** 上传：

```powershell
gh release create v1.8.5 `
  update\update.json `
  update\GlowClock-UI-v1.8.5.apk `
  update\GlowClock-v1.6.6.apk `
  update\GlowClock-v1.7.0-app.bin `
  update\GlowClock-v1.7.0-full.bin `
  --title "GlowClock 1.8.5" `
  --notes "用户版：终末地界面；开发者版：原生 Java。固件 1.7.0。"
```

App 会优先直连 GitHub；失败后依次尝试 `gh-proxy.com`、`ghproxy.net`、`ghfast.top`。固件收到 GitHub 地址后也会按同样顺序重试。

## 文档

- [系统方案与需求映射](docs/01-系统方案.md)
- [接线、电源与硬件评审](docs/02-接线与硬件检查.md)
- [BLE 协议](docs/03-BLE协议.md)
- [编译、烧录与配网](docs/04-编译烧录与配网.md)
- [测试与验收](docs/05-测试与验收.md)
- [PWA 备用版使用说明](docs/06-手机App使用说明.md)
- [原理图核对记录](docs/07-原理图核对.md)
- [开发者版原生 Android App](docs/08-原生Android-App.md)
- [TTP223 触摸与环境显示](docs/09-触摸与环境显示.md)
- [OTA 更新（GitHub Releases）](docs/10-OTA更新.md)
- [用户版 App（壳与界面）](android-endfield/README.md)
- [用户版界面源码与 PWA](app-endfield/README.md)

## 验证状态

- 固件：PlatformIO `esp32s3` **编译通过**（ESP32-S3-DevKitC-1，8 MB Flash，
  Arduino core 2.0.17 / ArduinoJson 7.4.3 / NimBLE-Arduino 1.4.3）。
  RAM 16.1%（52,828 B / 327,680 B），Flash 33.2%（1,111,065 B / 3,342,336 B），产物
  `firmware/.pio/build/esp32s3/firmware.bin`。
- 分发镜像：`release/GlowClock-v1.7.0-full.bin`（S3 整片，偏移 `0x0`）和
  `release/GlowClock-v1.7.0-app.bin`，MD5 见 `release/update.json`。
- 纯逻辑：`python tools/test_frame.py` 验证 74HC595 链顺序、位编码、时间布局，全部通过。
- 用户版 App：`android-endfield/build_apk.ps1` 编译通过，`apksigner verify` v1/v2/v3 全过；
  `tools/bridge-test.mjs`（假原生桥 + 真 JSON 协议）36 项全过，
  `app-endfield/tools/smoke.mjs` 界面回归通过。
- 开发者版 App：原生 APK 构建通过 `apksigner verify`（v1/v2/v3）；PWA 的 `node --check`
  与 `python tools/check_app.py`（59 个 HTML ID、52 个 JS 引用、3 个 BLE UUID）通过。
- 文档：`python tools/check_docs.py` 检查相对链接/图片，全部存在。
- **尚未在真机安装 APK**（本机没有 Android 设备），也**尚未**在真实 8 板样机上验证；
  首次安装/上电请按测试文档逐项检查。

## 已知限制

- 两个 App 都只有 Android（APK，debug 签名）；iOS 没有原生版本，PWA 在 iOS Safari 也不支持 Web Bluetooth。
- APK 适合自用/小范围分发；上架应用商店需要换正式签名并补齐隐私政策。
- 没有环境光传感器，也没有保留 PWM 调光；夜间只能整体关闭。若需要调光，需要把 74HC595 的 `/OE` 从 GND 改接到 ESP32 PWM 引脚。
- 没有电池 RTC；断电后需要重新联网校时。若需要断电走时，可加 DS3231。
- 时区使用固定偏移（如 UTC+08:00），不自动处理夏令时；有 DST 的地区需要手动切换或扩展 POSIX TZ。
- BLE 使用 NimBLE + 静态 passkey（设备 PIN），启用 bonding/MITM/SC；App 内还有一层应用层 PIN。仍不建议把设备暴露在完全不受控的环境。
- App 记住的 PIN 存在应用私有 `SharedPreferences` 中（未额外加密）；手机被 root 时可被读取。需要更高安全可改用 Android Keystore 加密。




