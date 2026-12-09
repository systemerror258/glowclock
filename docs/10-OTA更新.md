# 10 · OTA 更新（GitHub Releases）

## 1. 两个 App，两个清单块

发布目录里有两个 Android 包，面向不同的人：

| App | 包名 | 面向 | 清单块 |
| --- | --- | --- | --- |
| 用户版（终末地界面） | `com.glowclock.webui` | 日常使用 | `ui`（`audience: user`） |
| 开发者版（原生 Java） | `com.glowclock.app` | 开发/调试/回退 | `app`（`audience: developer`） |

两个包名不同，可以同时安装；各自只读自己的块，互不覆盖。固件块 `firmware` 两个 App 共用。

> `app` 这个键名从 1.6.x 一直沿用，已安装的老版本 App 仍然读它，所以不要改名。
> 新增的 `audience` / `label` / `package` 只是给人看的元数据，App 会忽略未知字段。

## 2. 流程

App 启动后自动请求 GitHub Releases 的最新清单：

```text
https://github.com/systemerror258/glowclock/releases/latest/download/update.json
```

1. 用户版比较 `ui.version`，开发者版比较 `app.version` / `versionCode`；
2. 两个 App 都比较 `firmware.version`；
3. 更新 APP：App 下载 APK，校验 MD5，调用系统安装器；
4. 更新固件：App 通过 BLE 把 `-app.bin` 的 GitHub 地址发给时钟；
5. 时钟通过 WiFi 下载，写入 OTA 分区，自动重启；
6. 升级中手机显示常驻通知“请勿断电”。

固件只能 OTA 写 **`-app.bin`**。`-full.bin` 带 bootloader/分区表，只能 USB 整片烧录。

## 3. GitHub Release 资产

每个 Release 固定上传五个文件（清单 + 四个资产）：

```text
update.json
GlowClock-UI-vX.Y.Z.apk     用户版 APK
GlowClock-vX.Y.Z.apk        开发者版 APK
GlowClock-vX.Y.Z-app.bin    固件 OTA 镜像
GlowClock-vX.Y.Z-full.bin   整片镜像（USB 烧录用，不参与 OTA）
```

前四个是 OTA 必需资产；`-full.bin` 只是方便整片烧录，App 不会下载它。

`update.json` 示例：

```json
{
  "schema": 2,
  "ui": {
    "audience": "user",
    "label": "辉光时钟",
    "package": "com.glowclock.webui",
    "version": "1.8.1",
    "versionCode": 3,
    "file": "GlowClock-UI-v1.8.1.apk",
    "md5": "APK 的 MD5",
    "size": 378655
  },
  "app": {
    "audience": "developer",
    "label": "辉光时钟 · 开发者版",
    "package": "com.glowclock.app",
    "version": "1.6.5",
    "versionCode": 17,
    "file": "GlowClock-v1.6.5.apk",
    "md5": "APK 的 MD5"
  },
  "firmware": {
    "version": "1.6.7",
    "file": "GlowClock-v1.6.7-app.bin",
    "md5": "app.bin 的 MD5"
  }
}
```

- `versionCode` 必须大于当前 APK 的 versionCode（开发者版）；用户版按 `version` 比较；
- `file` 是 Release 资产文件名，不能带路径，必须与实际资产完全一致；
- App 会校验 APK 的 MD5；固件暂不校验 MD5；
- 资产必须公开可访问，不需要登录。

## 4. 生成清单

把当前两个 APK 和固件放进 `release/`，然后运行：

```powershell
powershell -ExecutionPolicy Bypass -File tools\prepare_update.ps1
```

脚本会：

- 从 `firmware/src/config.h` 读固件版本；
- 从 `android/AndroidManifest.xml` 读开发者版版本；
- 从 `android-endfield/AndroidManifest.xml` 读用户版版本；
- 计算 MD5 与大小，写出 `update/update.json`（`ui` + `app` + `firmware`），
  并把清单和四个资产原样复制一份到 `release/`；
- 清理 `update/` 和 `release/` 里旧版本的文件。

`update/` 就是上传用的文件夹（本地生成，已写进 `.gitignore`），内容固定为五个文件：

```text
update/
  update.json
  GlowClock-UI-vX.Y.Z.apk
  GlowClock-vX.Y.Z.apk
  GlowClock-vX.Y.Z-app.bin
  GlowClock-vX.Y.Z-full.bin
```

`release/` 是同一份内容的提交副本，方便看仓库里当前发布的是哪个版本。

也可以直接调用 Python 工具：

```powershell
python tools\make_update_manifest.py `
  --apk release\GlowClock-v1.6.5.apk `
  --ui-apk release\GlowClock-UI-v1.8.1.apk `
  --firmware release\GlowClock-v1.6.7-app.bin `
  --version 1.6.7 `
  --version-code 17 `
  --app-version 1.6.5 `
  --ui-version 1.8.1 `
  --ui-version-code 3 `
  --firmware-version 1.6.7 `
  --out update\update.json
```

工具只负责写清单；`update\` 里还要自己放四个资产文件，并同步一份到 `release\`。
日常直接用 `prepare_update.ps1` 更省事。清单不手写：`update/` 是上传副本，
`release/` 是提交副本，两者内容一致（以前的 `ota/update.json` 已删除）。

## 5. 发布

用 GitHub 网页创建 Release，标签例如 `v1.8.1`，上传 `update/` 里的五个文件；或使用 `gh`：

```powershell
gh release create v1.8.1 `
  update\update.json `
  update\GlowClock-UI-v1.8.1.apk `
  update\GlowClock-v1.6.5.apk `
  update\GlowClock-v1.6.7-app.bin `
  update\GlowClock-v1.6.7-full.bin `
  --title "GlowClock 1.8.1" `
  --notes "用户版：终末地界面（ui）；开发者版：原生 Java（app）；固件 1.6.7。"
```

更新已有 Release：在网页上删除旧资产后重新上传，或新建一个版本号更大的 Release。
`releases/latest/download/` 永远指向最新一个**非草稿、非预发布**的 Release。

## 6. GitHub 加速

App 和固件都按以下顺序尝试：

```text
直连 github.com
https://gh-proxy.com/ + 原始地址
https://ghproxy.net/ + 原始地址
https://ghfast.top/ + 原始地址
```

例如：

```text
https://gh-proxy.com/https://github.com/systemerror258/glowclock/releases/latest/download/GlowClock-v1.6.7-app.bin
```

直连失败会自动切换；全部失败才报错。

## 7. 常见问题

| 现象 | 检查 |
| --- | --- |
| 显示已是最新 | Release 是否为 `latest`，`versionCode`/`version` 是否大于当前 |
| 用户版提示“暂时只能手动安装” | 清单里没有 `ui` 块，或 Release 没上传 `GlowClock-UI-*.apk` |
| 清单 404 | Release 资产名必须是 `update.json`，且不是草稿 |
| APP 下载失败 | 换加速器；确认 APK 资产完整；`file` 与资产名一致 |
| 固件 `url_too_long` | GitHub 地址 + 加速前缀不超过 900 字符 |
| 固件一直失败 | 串口看 `[OTA] try` 和 `[OTA] mirror failed`；检查 WiFi |
| 未配对时不显示 PIN | 1.6.7+ 未配对会持续显示；配对成功后自动恢复时间 |

## 8. 安全

- Release 是公开的，任何拿到地址的人都能下载 APK/固件；
- 不要把 GitHub Token、签名 keystore、WiFi 密码写进仓库；
- App 只校验 APK MD5，不校验固件签名；生产环境建议加固件签名校验。

