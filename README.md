# 辉光时钟 · GlowClock

基于现有 **LED_UNIT** 灯板原理图设计的 8 组亚克力数字时钟主控程序，包含：

- **ESP32-S3 主控固件**：64 位 74HC595 级联、HH _ MM _ SS 时钟布局、WiFi、SNTP 自动校时、BLE 配网与配置。
- **原生 Android APK**：Java 实现的 BLE 配网/校时/校准 App，无需 Web Bluetooth、无需浏览器；桌面图标为像素风 IN-18 辉光管。
- **PWA 备用**：同一套 BLE 协议的网页版，适合桌面调试或没有 APK 的环境。
- **完整文档**：接线、电源评审、BLE 协议、烧录配网、测试验收。

> 当前硬件：8 块 `LED_UNIT` 灯板（每块 1 片 TM74HC595 + 10 颗橙光 LED，5 列 × 2 行），
> 通过 H1/H2 的 5 针连接器级联。主控使用 **ESP32-S3-DevKitC-1（8 MB Flash）**。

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
android/                  原生 Android App（Java，无 AndroidX/Gradle 依赖）
  AndroidManifest.xml
  java/com/glowclock/app/MainActivity.java
  res/
  build_apk.ps1
app/                      PWA 备用（无需构建）
docs/                     设计、接线、协议、烧录、测试文档
tools/                    纯逻辑验证脚本
```

## 快速开始

1. **接线**：按 [接线与硬件检查](docs/02-接线与硬件检查.md) 连接 ESP32、8 块灯板和电源。**先阅读 3.3 V / 5 V 评审**，现有灯板推荐使用 3.3 V 供电。
2. **烧录**：安装 PlatformIO，执行 `pio run -t upload`；也可以直接烧 `release/GlowClock-v1.6.6-full.bin`（偏移 `0x0`）。若中文路径编译报 `cannot open map file`，改用 `firmware\build.ps1`。详见 [编译、烧录与配网](docs/04-编译烧录与配网.md)。
3. **安装 APK**：把 [GlowClock-v1.6.5.apk](release/GlowClock-v1.6.5.apk) 传到手机安装；打开后扫描 `GlowClock-XXXX`。详见 [原生 Android App](docs/08-原生Android-App.md)。
4. **首次上电**：串口 115200 会打印 6 位 PIN；时钟也会尝试显示 PIN（格式 `12_34_56`，约 20 秒）。如果显示的数字与实际不符，以串口为准。
5. **连接**：APK → 扫描蓝牙 → 选择时钟 → 输入 PIN → 配网 → 等待自动校时。
6. **校准**：进入“校准”，逐个点亮 LED 并选择实际数字，保存。首次组装强烈建议做一次。

## 已实现的功能

| 需求 | 实现 |
| --- | --- |
| 手机 App 蓝牙连接 | NimBLE 自定义 GATT，JSON 行协议，应用层 PIN + 静态 BLE passkey，断线自动重新广播 |
| 记住设备自动连接 | APK 保存上次设备地址/PIN，启动自动连接并自动解锁；可一键忘记 |
| 主页只做预览 | 大号时间 + WiFi/环境/触摸/校准摘要；所有修改项进入各自子页面 |
| 统一按钮与动效 | 所有按钮使用主题色，按下变暗/涟漪/缩放；子页面淡入展开 |
| 自定义 App 主题 | 高级设置可改主题色/背景色，应用到文字、输入框、按钮、卡片和页面 |
| GitHub OTA | App 启动自动检查 APK/固件版本；APP 直接下载安装，固件由时钟 WiFi 下载并重启 |
| 版本清单 | GitHub Releases 的 `update.json` + APK + `-app.bin`，工具自动生成 MD5 |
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

OTA 统一走 GitHub Releases：

```text
https://github.com/systemerror258/glowclock/releases/latest/download/update.json
https://github.com/systemerror258/glowclock/releases/latest/download/GlowClock-vX.Y.Z.apk
https://github.com/systemerror258/glowclock/releases/latest/download/GlowClock-vX.Y.Z-app.bin
```

每个 GitHub Release 固定上传三个资产：

```text
update.json
GlowClock-vX.Y.Z.apk
GlowClock-vX.Y.Z-app.bin
```

本地 `release/` 是当前版本的发布目录。发版时运行：

```powershell
powershell -ExecutionPolicy Bypass -File tools\prepare_update.ps1
```

生成清单后，把 `release/` 里的三个文件作为 **Release assets** 上传即可。
App 会优先直连 GitHub；失败后依次尝试 `gh-proxy.com`、`ghproxy.net`、`ghfast.top`。
固件收到 GitHub 地址后也会按同样顺序重试。

## 文档

- [系统方案与需求映射](docs/01-系统方案.md)
- [接线、电源与硬件评审](docs/02-接线与硬件检查.md)
- [BLE 协议](docs/03-BLE协议.md)
- [编译、烧录与配网](docs/04-编译烧录与配网.md)
- [测试与验收](docs/05-测试与验收.md)
- [手机 App 使用说明](docs/06-手机App使用说明.md)
- [原理图核对记录](docs/07-原理图核对.md)
- [原生 Android App](docs/08-原生Android-App.md)
- [TTP223 触摸与环境显示](docs/09-触摸与环境显示.md)
- [OTA 更新（GitHub Releases）](docs/10-OTA更新.md)

## 验证状态

- 固件：PlatformIO `esp32s3` **编译通过**（ESP32-S3-DevKitC-1，8 MB Flash，
  Arduino core 2.0.17 / ArduinoJson 7.4.3 / NimBLE-Arduino 1.4.3）。
  RAM 16.1%（52,796 B / 327,680 B），Flash 33.2%（1,108,741 B / 3,342,336 B），产物
  `firmware/.pio/build/esp32s3/firmware.bin`。
- 分发镜像：`release/GlowClock-v1.6.6-full.bin`（S3 整片，偏移 `0x0`）和
  `release/GlowClock-v1.6.6-app.bin`，MD5 见 `release/update.json`。
- 纯逻辑：`python tools/test_frame.py` 验证 74HC595 链顺序、位编码、时间布局，全部通过。
- App：原生 APK 构建通过 `apksigner verify`（v1/v2/v3）；PWA 的 `node --check` 与
  `python tools/check_app.py`（59 个 HTML ID、52 个 JS 引用、3 个 BLE UUID）通过。
- 文档：`python tools/check_docs.py` 检查相对链接/图片，全部存在。
- **尚未在真机安装 APK**（本机没有 Android 设备），也**尚未**在真实 8 板样机上验证；
  首次安装/上电请按测试文档逐项检查。

## 已知限制

- 原生 App 仅 Android（APK，debug 签名）；iOS 没有原生版本，PWA 在 iOS Safari 也不支持 Web Bluetooth。
- APK 适合自用/小范围分发；上架应用商店需要换正式签名并补齐隐私政策。
- 没有环境光传感器，也没有保留 PWM 调光；夜间只能整体关闭。若需要调光，需要把 74HC595 的 `/OE` 从 GND 改接到 ESP32 PWM 引脚。
- 没有电池 RTC；断电后需要重新联网校时。若需要断电走时，可加 DS3231。
- 时区使用固定偏移（如 UTC+08:00），不自动处理夏令时；有 DST 的地区需要手动切换或扩展 POSIX TZ。
- BLE 使用 NimBLE + 静态 passkey（设备 PIN），启用 bonding/MITM/SC；App 内还有一层应用层 PIN。仍不建议把设备暴露在完全不受控的环境。
- App 记住的 PIN 存在应用私有 `SharedPreferences` 中（未额外加密）；手机被 root 时可被读取。需要更高安全可改用 Android Keystore 加密。
















