# 10 · OTA 更新（Cloudreve）

## 1. 工作方式

App 启动后自动请求 Cloudreve 分享目录里的 `update.json`：

1. 比较 `app.versionCode` 和手机已安装版本；
2. 比较 `firmware.version` 和时钟当前固件版本；
3. 有更新时弹窗；
4. 更新 APP：手机下载 APK 并调起系统安装器；
5. 更新固件：App 通过 BLE 把 Cloudreve 的临时下载地址发给时钟，
   时钟自己用 WiFi 下载 `-app.bin`，写入 OTA 分区后重启。

固件更新期间蓝牙会断开，App 会在约 25 秒后尝试重连。

## 2. Cloudreve 目录要求

分享链接：

```text
https://file.adolphadolph.top/s/J2um
```

分享根目录必须至少有：

```text
update.json
GlowClock-v1.6.4.apk
GlowClock-v1.6.5-app.bin
```

注意：**固件必须上传 `-app.bin`，不要上传 `-full.bin`**。
`-full.bin` 带 bootloader/分区表，只能 USB 整片烧录；OTA 只能写 app 分区。

`update.json` 示例见 [release/update.json](../release/update.json)：

```json
{
  "app": {
    "version": "1.6.4",
    "versionCode": 16,
    "file": "GlowClock-v1.6.4.apk",
    "md5": "apk 的 MD5（用 tools/make_update_manifest.py 生成）"
  },
  "firmware": {
    "version": "1.6.5",
    "file": "GlowClock-v1.6.5-app.bin",
    "md5": "app.bin 的 MD5"
  }
}
```

- `versionCode` 必须大于当前 APK 的 versionCode；
- 以后每次发版递增；
- `file` 是分享根目录下的文件名，不能带路径；
- `app`/`firmware` 也可以加 `"url": "https://..."` 指向更快的直链，App 会优先用它；
- 分享必须是公开可访问，不能需要登录或密码；
- App 只校验 APK 的 MD5；固件走 HTTPS 下载，但 HTTPUpdate 目前不做 MD5 校验。

## 3. 生成清单

```powershell
python tools/make_update_manifest.py `
  --apk release\GlowClock-v1.6.4.apk `
  --firmware release\GlowClock-v1.6.5-app.bin `
  --version 1.6.5 `
  --version-code 16 `
  --app-version 1.6.4 `
  --firmware-version 1.6.5 `
  --out ota\update.json
```

脚本会自动填 MD5。

## 4. 上传

每次发版后先运行：

```powershell
powershell -ExecutionPolicy Bypass -File tools\prepare_update.ps1
```

根目录 `update/` 会生成/替换三个文件：

- `update.json`
- `GlowClock-vX.Y.Z.apk`
- `GlowClock-vX.Y.Z-app.bin`

把 `update/` 里的三个文件直接上传到 Cloudreve 分享根目录，不要放进子文件夹；
App 只读分享根目录。

## 5. App 内操作

高级设置 → 软件更新：

- **检查更新**：手动拉取 `update.json`；
- **打开分享页**：浏览器打开 Cloudreve；
- 启动 App 2.5 秒后会自动检查一次；
- 连接时钟后，如果已拉到清单且固件有更新，会再次提示。

更新 APP 时，Android 可能要求：

- 允许“安装未知应用”；
- 允许 App 安装 APK。

更新固件时：

- 时钟必须先连上 WiFi；
- 下载约 1 MB，通常几秒到几十秒；
- 期间不要断电；
- 完成后时钟重启，App 自动重连。

## 6. 故障排查

| 现象 | 处理 |
| --- | --- |
| 检查更新失败 | 确认分享是公开的；`update.json` 在根目录；服务器可从手机访问 |
| 显示已是最新 | 检查 `versionCode`/`version` 是否大于当前 |
| APP 下载失败 | Cloudreve 直链过期；重试检查更新 |
| 固件更新启动失败 `wifi_required` | 先给时钟配网 |
| 固件更新启动失败 `url_too_long` | Cloudreve 直链超过 900 字符，改用更短的分享域名或对象存储 |
| 固件下载后没重启 | 看串口 `[OTA] failed`，确认上传的是 `-app.bin` |
| 更新后版本没变 | 检查清单里的 `firmware.file` 是否指向新文件 |

## 7. 实测记录（2026-11-26/27）

- `share/info/J2um`、`share/list/J2um` 正常；
- `PUT /share/download/J2um?path=/update.json` 能返回签名直链；
- `GET /share/content/J2um?path=/update.json` 更稳定，App 优先用它读取清单；
- `update.json` 能下载并解析；
- **直连（中国网络）**：APK 70,574 B 经常超时；固件 1,138,224 B
  只有约 0.1–1 KB/s，60–300 秒都未完成；
- **走本地代理 127.0.0.1:7890（韩国方向）**：
  - APK 70,574 B：约 3 秒，23 KB/s，MD5 校验通过；
  - 固件 1,138,224 B：约 2.3 秒，**497 KB/s**，MD5 校验通过。

**结论：Cloudreve 服务器本身正常，问题是中国直连到这台韩国服务器的链路被限速/不稳定。**
- 手机如果配置了系统代理/VPN，APP 更新和固件下载都会很快；
- ESP32 不支持 HTTP 代理；固件 OTA 需要路由器级代理/VPN，或把 `-app.bin`
  放到国内可快速访问的直链，并在清单里用 `firmware.url` 指向它。

## 8. 安全说明

- Cloudreve 分享必须是公开链接；任何拿到链接的人都能下载固件/APK；
- 固件 OTA 使用 `WiFiClientSecure::setInsecure()`，不校验证书链；
- App 更新会校验 APK MD5，但 MD5 不是签名校验；
- 正式分发建议改用 HTTPS + 签名校验 + 固定证书。










