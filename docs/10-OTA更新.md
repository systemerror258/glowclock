# 10 · OTA 更新（GitHub Releases）

## 1. 流程

App 启动后自动请求 GitHub Releases 的最新清单：

```text
https://github.com/systemerror258/glowclock/releases/latest/download/update.json
```

1. 比较 `app.versionCode` 和手机已安装版本；
2. 比较 `firmware.version` 和时钟当前固件版本；
3. 更新 APP：App 下载 APK，校验 MD5，调用系统安装器；
4. 更新固件：App 通过 BLE 把 `-app.bin` 的 GitHub 地址发给时钟；
5. 时钟通过 WiFi 下载，写入 OTA 分区，自动重启；
6. 升级中手机显示常驻通知“请勿断电”。

固件只能 OTA 写 **`-app.bin`**。`-full.bin` 带 bootloader/分区表，只能 USB 整片烧录。

## 2. GitHub Release 资产

每个 Release 固定上传三个文件：

```text
update.json
GlowClock-vX.Y.Z.apk
GlowClock-vX.Y.Z-app.bin
```

`update.json` 示例：

```json
{
  "app": {
    "version": "1.6.5",
    "versionCode": 17,
    "file": "GlowClock-v1.6.5.apk",
    "md5": "APK 的 MD5"
  },
  "firmware": {
    "version": "1.6.6",
    "file": "GlowClock-v1.6.6-app.bin",
    "md5": "app.bin 的 MD5"
  }
}
```

- `versionCode` 必须大于当前 APK 的 versionCode；
- `file` 是 Release 资产文件名，不能带路径；
- App 会校验 APK 的 MD5；固件暂不校验 MD5；
- 资产必须公开可访问，不需要登录。

## 3. 生成清单

本地 `release/` 放当前 APK 和固件，然后运行：

```powershell
python tools/make_update_manifest.py `
  --apk release\GlowClock-v1.6.5.apk `
  --firmware release\GlowClock-v1.6.6-app.bin `
  --version 1.6.6 `
  --version-code 17 `
  --app-version 1.6.5 `
  --firmware-version 1.6.6 `
  --out release\update.json
```

脚本会自动填 MD5。

## 4. 发布

用 GitHub 网页创建 Release，标签例如 `v1.6.6`，上传：

```text
release/update.json
release/GlowClock-v1.6.5.apk
release/GlowClock-v1.6.6-app.bin
```

或者使用 `gh`：

```powershell
gh release create v1.6.6 `
  release\update.json `
  release\GlowClock-v1.6.5.apk `
  release\GlowClock-v1.6.6-app.bin `
  --title "GlowClock 1.6.6" `
  --notes "PIN display on firmware change; GitHub OTA mirrors"
```

## 5. GitHub 加速

App 和固件都按以下顺序尝试：

```text
直连 github.com
https://gh-proxy.com/ + 原始地址
https://ghproxy.net/ + 原始地址
https://ghfast.top/ + 原始地址
```

例如：

```text
https://gh-proxy.com/https://github.com/systemerror258/glowclock/releases/latest/download/GlowClock-v1.6.6-app.bin
```

直连失败会自动切换；全部失败才报错。

## 6. 常见问题

| 现象 | 检查 |
| --- | --- |
| 显示已是最新 | Release 是否为 `latest`，`versionCode`/`version` 是否大于当前 |
| 清单 404 | Release 资产名必须是 `update.json`，且不是草稿 |
| APP 下载失败 | 换加速器；确认 APK 资产完整 |
| 固件 `url_too_long` | GitHub 地址 + 加速前缀不超过 900 字符 |
| 固件一直失败 | 串口看 `[OTA] try` 和 `[OTA] mirror failed`；检查 WiFi |
| 升级后 PIN 不显示 | 1.6.5+ 会在固件版本变化/恢复出厂时显示 20 秒 |

## 7. 安全

- Release 是公开的，任何拿到地址的人都能下载 APK/固件；
- 不要把 GitHub Token、签名 keystore、WiFi 密码写进仓库；
- App 只校验 APK MD5，不校验固件签名；生产环境建议加固件签名校验。
