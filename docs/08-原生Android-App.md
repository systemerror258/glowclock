# 08 · 原生 Android App（开发者版）

> 这是**开发者版**：原生 Java 实现，保留作调试、对照和回退。
> 日常使用请装 **用户版**（终末地界面，包名 `com.glowclock.webui`），
> 说明见 [用户版 App](../android-endfield/README.md)。

## 1. 特点

- 纯 Java + Android 原生 BLE API，不依赖 Web Bluetooth、Chrome 或 HTTPS；
- 桌面图标为像素风 **IN-18 辉光管**；
- 不需要 Gradle/AndroidX，`build_apk.ps1` 用 `aapt2 + javac + d8 + zipalign + apksigner` 直接出 APK；
- 与 ESP32-S3 固件使用同一套 BLE JSON 协议；
- 支持：扫描/连接、记住设备 PIN、启动自动连接、PIN 解锁、WiFi 扫描与配网、NTP/手机校时、时区、夜间模式、显示测试、数字校准、板序校准、改 PIN、改名、重启、恢复出厂、日志。
- v1.5.0 起可记住上次设备；下次打开 App 自动连接并用保存的 PIN 解锁。
- NTP 服务器下拉内置多个公共服务器。
- **主页只保留状态预览**；WiFi、时钟/NTP、显示、触摸/环境、校准、高级都放在各自的子页面，点“修改/进入”打开。
- 触摸/环境有默认值，子页面提供“恢复默认值”。
- 所有按钮统一使用主题色，带按下变暗、涟漪和缩放动效。
- 子页面使用淡入 + 缩放展开动画。
- 高级设置内可自定义 **主题色/背景色**，应用到文字、输入框、勾选、Spinner、按钮、卡片和页面背景。
- 高级设置内可检查 GitHub Releases 上的 APP/固件更新；启动 2.5 秒后自动检查一次。
- APP 更新会下载 APK 并调起系统安装器；固件更新由时钟通过 WiFi 下载并重启。
- 固件升级中会发常驻通知“固件升级中，请勿断电”；重连确认版本后发升级完成/状态未知通知。
- 具体清单格式见 [OTA 更新](10-OTA更新.md)。

APK 位置：

```
release/GlowClock-v1.6.6.apk
```

版本与 MD5 见 `release/update.json` 的 `app` 块（`audience: developer`）。

## 2. 安装

1. 把 APK 传到手机；
2. 点击安装，允许“安装未知来源应用”；
3. 打开 **辉光时钟**；
4. 授予“附近的设备”/蓝牙权限（Android 12+）；
   Android 11 及以下授予定位权限（BLE 扫描需要）。

> APK 使用 `debug.keystore` 签名，适合自用。若以后换签名重新安装，
> 需要先卸载旧版，否则会提示“应用未安装/签名不一致”。

要求：Android 6.0（API 23）及以上；支持 BLE 4.0+。

> 当前 APK 已完成编译、打包和 `apksigner` 签名验证，但尚未在真实手机上安装测试。
> 首次安装如遇闪退，请把 `adb logcat` 日志发我，我按实际机型修。

### 特别注意：优先从 App 连接

本项目的 BLE 有**两层 PIN**：

1. App 内的 JSON `auth` PIN；
2. v1.5.0 起 NimBLE 的**静态 BLE passkey**，数值等于同一个设备 PIN。

因此：

- 正常使用：打开 APK → 扫描 → 选择设备 → 在 App 弹窗输入 PIN；
- 如果 Android 系统坚持配对：也可以输入时钟上显示的 6 位 PIN，
  v1.5.0 的静态 passkey 会接受它；
- 但不要依赖系统设置配对，App 内连接更稳定。

如果之前刷过别的 BLE 固件，手机和 ESP32 都可能残留旧 bond：

1. 设置 → 蓝牙 → 找到 `GlowClock-XXXX` → **取消配对/忘记此设备**；
2. 关闭再打开手机蓝牙；
3. v1.5.0 固件每次启动会自动清除 ESP32 侧旧 bond；
4. 也可以 USB 串口发送 `bleclear`；
5. 再不行就 `factory` 恢复出厂并重启。

## 3. 界面

### 主页与子页面

主页只显示：

- 连接状态；
- 大号时间预览；
- WiFi、环境、触摸、显示、校准、设备摘要；
- 六个入口按钮：WiFi 配网、时钟/NTP、显示/夜间、触摸/环境、校准、高级/连接。

所有输入框、开关和保存按钮都在对应子页面中。
“返回”按钮在页面底部，与保存按钮同宽居中，避免和标题抢占顶部空间。
触摸/环境子页面提供“恢复默认值”按钮。

### 按钮与动画

- 所有按钮统一使用当前主题色；
- 按下时颜色变暗、出现涟漪，并有轻微缩放；
- 子页面打开时淡入 + 从 92% 放大到 100%，关闭时淡出缩小。

### 自定义主题

高级设置 → “App 主题”：

- 主题色：`#RRGGBB`，或点色块快速填入；
- 背景色：`#RRGGBB`，或点色块；
- “应用主题”立即重建主页并保存；
- “恢复默认主题”回到橙色 + 深色背景；
- 文字颜色根据背景自动切换深/浅，保证可读性；
- 主题应用到按钮、输入框、勾选、Spinner、卡片、页面背景和状态栏。

主题保存在手机 App 私有 `SharedPreferences`，不写入时钟。

### 蓝牙连接

- 点右上角 **连接**；
- 列表出现 `GlowClock-XXXX`，点它连接；
- 首次连接弹出 PIN 输入框；
- 连接成功后显示 `已连接 · GlowClock-XXXX`。

v1.5.0 的“记住此设备，启动时自动连接”：

- 默认开启；成功解锁后保存设备地址和 PIN；
- 下次打开 App 会自动连接上次设备，并用保存的 PIN 解锁；
- 如果保存的 PIN 失效（时钟恢复出厂/改 PIN），会自动清除并提示手动输入；
- 点“忘记记住的设备 / PIN”可清除；
- PIN 保存在 App 私有的 `SharedPreferences` 中，不写日志。

PIN 来源：

- 串口 115200 的 `FIRST BOOT PIN`；
- 时钟显示的 `12_34_56`（约 20 秒）；
- 串口发送 `pin` 随时查看。

### WiFi 配网

- 点 **扫描附近 WiFi**；
- 选择 2.4 GHz SSID；
- 输入密码，点 **保存并连接**；
- 状态变为“已连接”并显示 IP。

只支持 2.4 GHz；企业认证/网页认证网络通常不可用。

### 时钟

- 大号时间每秒刷新；
- 时间来源：NTP / 手机手动 / 未校时；
- **立即 NTP 校时**：要求已连 WiFi；
- **用手机时间校准**：使用手机当前 UTC 时间；
- 时区 Spinner：中国选 `UTC+08:00 · 中国`；
- “常用公共 NTP”下拉可直接选：
  `ntp.aliyun.com`、`ntp.tencent.com`、`cn.pool.ntp.org`、`pool.ntp.org`、
  `time.cloudflare.com`、`time.google.com`、`ntp.ntsc.ac.cn`、`time.windows.com`；
- 也可以手动输入自定义 NTP 服务器；
- 固件在失败时会每 30 秒自动轮换这些公共服务器。

### 显示

- 8 位测试图案，例如 `01234567`、`12_34_56`；
- 循环 0-9；
- 恢复正常；
- 夜间关闭开始/结束时间。

### 校准

**数字 → LED 校准**：

1. 点“数字 → LED 校准”；
2. 第 1 颗 LED 点亮，选择实际看到的数字；
3. 重复 10 次；
4. 自动保存 `digit_map`。

**板序校准**：

1. 点“板序校准”；
2. 第 1 块物理板点亮，选择它在整排中的位置；
3. 重复 8 次；
4. 自动保存 `board_map`。

默认接线（ESP32-S3 → 第 1 块 → 第 2 块 …）不需要板序校准。
整排显示反过来时做一次即可。

### 高级

- 修改 6 位 PIN；
- 修改蓝牙名称（重启生效）；
- 重启时钟；
- 恢复出厂（会清除 WiFi/PIN/校准/时区，并生成新 PIN）；
- 日志：显示 BLE 收发命令，PIN/密码不会写入日志。

## 4. 权限说明

| Android 版本 | 权限 |
| --- | --- |
| 12+（API 31+） | `BLUETOOTH_SCAN`、`BLUETOOTH_CONNECT`（附近的设备） |
| 6–11（API 23–30） | `ACCESS_FINE_LOCATION`（BLE 扫描）+ 蓝牙 |

如果扫描不到设备：

- 确认手机蓝牙已打开；
- 确认“附近的设备”权限已允许；
- Android 11 及以下确认定位服务已打开；
- 关闭其他正在连接 BLE 的 App；
- 重启时钟。

## 5. 自己编译 APK

### 依赖

- JDK 17；
- Android SDK Platform 34；
- Android SDK Build-Tools 34.0.0。

安装 Android SDK 的参考命令（Windows）：

```powershell
# 1. 解压 JDK 17 到 D:\AndroidDev\jdk-17
# 2. 解压 commandlinetools 到 D:\AndroidDev\sdk\cmdline-tools\latest
$env:JAVA_HOME = "D:\AndroidDev\jdk-17"
$env:ANDROID_HOME = "D:\AndroidDev\sdk"
$env:ANDROID_SDK_ROOT = "D:\AndroidDev\sdk"
$env:PATH = "$env:JAVA_HOME\bin;D:\AndroidDev\sdk\cmdline-tools\latest\bin;$env:PATH"

sdkmanager --licenses
sdkmanager "platform-tools" "platforms;android-34" "build-tools;34.0.0"
```

### 命令

```powershell
cd D:\辉光\android
.\build_apk.ps1 -Sdk "D:\AndroidDev\sdk" -Jdk "D:\AndroidDev\jdk-17"
```

> aapt2 在 Windows 上不能直接处理中文路径。脚本检测到 `D:\辉光\...`
> 时会自动复制到 `%TEMP%\GlowClockAppBuild` 构建，再把 APK 和 keystore 复制回来。

脚本流程：

1. `aapt2 compile` 资源；
2. `aapt2 link` 生成 APK + `R.java`；
3. `javac` 编译 `MainActivity.java`；
4. `d8` 生成 `classes.dex`；
5. 把 dex 加入 APK，`zipalign` 对齐；
6. `apksigner` 签名并验证。

输出：

```
android/GlowClock-v1.6.6.apk
```

发版时把它复制成 `release/GlowClock-v1.6.6.apk`，再运行 `tools/prepare_update.ps1`。

### 目录

```
android/
  AndroidManifest.xml
  java/com/glowclock/app/MainActivity.java
  res/values/strings.xml
  res/values/colors.xml
  res/values/styles.xml
  res/mipmap-*/ic_launcher.png
  build_apk.ps1
  debug.keystore        # 首次构建时生成
```

### 代码结构

`MainActivity.java` 单文件实现：

- 程序化 UI（无 XML 布局）；
- BLE 扫描/GATT/CCCD 订阅；
- 20 字节分片写入、换行 JSON 解析；
- 请求/响应 `id` 与超时；
- 认证、配网、校时、显示、校准、配置；
- 日志与错误提示。

## 6. 常见问题

| 问题 | 处理 |
| --- | --- |
| 安装提示“应用未安装” | 先卸载旧签名版本，再安装 |
| 扫描不到设备 | 权限、蓝牙开关、其他 App 占用、重启时钟 |
| App 报 `GATT=133` | Android 通用连接失败。v1.5.0 会自动重试 2 次：停扫描 400 ms、连接后延后 500 ms 发现服务。仍失败时取消手机配对、靠近设备、关开蓝牙、重启时钟；串口看是否有 `[BLE] central connected` |
| 手机设置配对提示“PIN 或密钥错误” | 先取消手机里的旧配对；v1.5.0 固件会清 ESP32 旧 bond。系统坚持配对时输入设备 6 位 PIN（静态 passkey）；正常仍建议从 App 连接。串口可发 `bleclear` |
| 连接后没有 PIN 弹窗 | 确认固件是 v1.5.0；看 App 日志是否收到 `hello`；串口看是否有 BLE 连接日志 |
| PIN 一直错 | 串口 `pin` 查看；时钟显示可能因未校准不准 |
| WiFi 列表为空 | 只支持 2.4 GHz；路由器太远；定位服务未开（Android 11-） |
| 配网后时间不更新 | 路由器屏蔽 UDP 123；换 NTP 或手机校时 |
| 命令超时 | 靠近时钟；关闭其他 BLE 连接；重连 |
| 修改 PIN 后连不上 | 用新 PIN；忘记则串口 `pin` 或恢复出厂 |

## 7. 安全

- PIN 默认只在内存；勾选“记住此设备”后会保存在应用私有 `SharedPreferences`；
- 日志不打印 PIN/密码；
- APK 使用 debug 签名，不适合直接上架；
- BLE 链路未加密，协议层 PIN 认证；详见 [BLE 协议](03-BLE协议.md)。









