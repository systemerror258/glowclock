# 辉光时钟 · 用户版界面（app-endfield）

这是**面向用户**的界面：同一套 BLE 协议、同一个命令集，按 **终末地风味** 重做。
装到手机上用 [android-endfield](../android-endfield/README.md) 打出的 APK
（`com.glowclock.webui`）；旧的原生版 `android/` 和 PWA `app/` 是开发者版/回退，
两者可以同时安装。

原有的 `app/` 目录**一行都没动**，留作对照和回退；改动前还打包了一份
`backup/app-before-endfield-2026-12-08.zip`。

- 用户版：`app-endfield/`（本目录）+ `android-endfield/`
- 开发者版：`app/` + `android/`

## 变体卡

```text
变体：工地（amber #FFB31F / warm #F3F1EA / standard 切角 / hatch 底纹 / standard 密度 / full 动效）
主视觉：8 块灯板的实时读数——每格一块真实灯板，第 3、6 格是分隔板
页面类型：总览为控制台，配网 / 显示 / 校准 / 设置为阅读
```

六个维度写在 `index.html` 的 `<html data-ef-variant="site" data-ef-cut="standard">` 上，
只在这一处设置；颜色、切角、底纹全部来自 `kit/endfield.css` 的变量。

## 五个页面

底部标签栏五项，一级导航一级页；所有修改项都在各自页面里，不在总览里直接改。

| 页面 | 回答的问题 | 放什么 |
| --- | --- | --- |
| 首次设置 `SETUP` | 第一次打开怎么开始 | 三步走：连接蓝牙 → 配置 WiFi（自动扫描、下拉选 SSID）→ 进入主页；步骤条 01/02/03，可跳过，设置过一次就不再出现 |
| 总览 `OVERVIEW` | 时钟现在对不对 | 深色状态条 + 三色条，8 灯板读数、信号 / 上次校时 / 本次命令、网络与时间的键值、最近 4 条命令 |
| 配网 `NETWORK` | 连的是哪个网 | 当前网络、扫描结果（点一行填进表单）、SSID / 密码表单 |
| 显示 `DISPLAY` | 灯板在显示什么 | 8 组布局图、测试图案、夜间熄灭、环境信息（读数 + 开关 + 刷新间隔 + 三个偏移） |
| 校准 `CALIB` | 数字和灯对不上怎么办 | 数字 → LED 校准、板序校准，分段进度 + 大号灯序号 |
| 设置 `CONFIG` | 设备怎么配 | 外观（跟随系统 / 浅色 / 深色）、时区与 NTP（含 8 个公共服务器）、配对 PIN、蓝牙名称、设备信息、命令记录；装成 APK 后还有「记住的时钟」和「版本与更新（含固件升级）」 |

深浅有三档：**默认跟随系统**——页面按手机当前的深浅色渲染（APK 里由壳把手机的夜间模式传进来，
不依赖 WebView 的媒体查询）；顶栏的「深浅」按钮是临时切换，会记成浅色或深色，随时能切回跟随系统。

品牌与署名：顶栏左侧是 `G` 徽记 + **GlowClock**，下面一行小字 `DESIGNED BY LOUISADOLPH`
（其余页面在标题栏右侧同款小字）。页面标题、PWA 清单名、APK 桌面名都用英文 `GlowClock`。

第一次打开会先进「首次设置」：连接蓝牙 → 配置 WiFi → 进入主页，三步都有进度条，随时可跳过。
连上蓝牙后第二步会自动扫描附近网络，SSID 从下拉菜单里选（也能手动输入），选完填密码就行。
设过一次就记住（APK 里已经有记住的时钟时直接跳过）；想再看一遍，设置页底部有「重新看引导」。

数据全部来自设备：板上数字是设备时间按设备时区算出来的（每秒走），
信号、IP、校时来源、命令条数都是 `status` / `config.get` 的真实回包，
没有一条是编的。没连上蓝牙时这些位置显示 `—`，按钮会提示先连接。

## 和旧版、和参考模板的差别

1. **主视觉**是这个产品自己的东西：8 格灯板条。每一格底下标着 `01`–`08` 的板号，
   两个分隔板铺斜线纹表示「真实存在但常灭」，接上设备后数字按秒走动。
   没有用模板里的字标、圆盘或占位内容。
2. **信息层级**按设备状态重排：旧版是「配网 / 时钟 / 显示 / 校准 / 高级」五个功能页，
   每页从零填；新版先给一块「时钟现在怎么样」的总览，再按事情分页（配网、显示、校准、设置），
   校时放在总览的时间区。
3. **校准页**用分段进度条（10 格 / 8 格，真实的第几颗）+ 大号灯序号 + 数字块，
   点过的数字变灰并保留序号，进度和操作一一对应。
4. **扫描结果**是一行一条、整行可点，点完直接填进下面的表单；每行右边是四根信号竖线和 dBm。
5. **配色**不是默认黄：琥珀色只出现在当前标签、主按钮、需要注意的状态块和校时按钮上。

## 文件

```text
app-endfield/
  index.html            五个页面的结构（单文件、无框架）
  app.js                BLE 收发（与旧版一致）+ 界面状态渲染
  app.css               灯板条、状态条、校准网格等本产品自己的样式
  native-bridge.js      只有装进 APK 才生效：原生蓝牙、记住设备、自动连接、自更新、状态栏
  kit/endfield.css      样式套件（来自 endfield-ui skill）
  kit/variant.js        按 <html data-ef-variant> 决定六个变体维度
  kit/contours/         等高线底纹（本项目用 hatch 底纹，这两个文件备用）
  fonts/Saira-Variable.ttf  自托管 Saira，含宽度轴；许可证在同目录
  manifest.webmanifest  PWA 清单（纸色底、纸色状态栏，名字 GlowClock）
  sw.js                 离线缓存，列出上面所有资源
  icon.svg / icon-192.png / icon-512.png   墨底 + 纸色七段 8 + 琥珀条 + 右下切角（方案 B）
  img/touch-pattern.png        配对时显示的触摸按钮图案（透明底、640 见方，可直接替换这个文件）
  img/touch-pattern-source.webp  原图；用 tools/make_touch_pattern.py 从它重出上面那张
  screenshots/          390×844、2 倍像素的浅色 / 深色截图，以及整页长图
  tools/make_icons.py   生成图标（候选方案见 icon-options/）
  tools/make_touch_pattern.py  把任意一张图处理成触摸图案（去白底、裁边、缩到 640）
  tools/shoot.mjs       无头浏览器截图（验收用，不打包）
  tools/smoke.mjs       冒烟测试：导航、拦截提示、对话框、深浅、三种宽度、图案加载
```

### 换触摸图案

配对对话框里那张图（「点击图案（触摸按钮）完成配对」）只有一个入口：

```powershell
# 直接替换文件（透明底、方形、≥ 400px 最好）
Replace-Item app-endfield\img\touch-pattern.png 新图.png
# 或者换原图后重出一遍（自动去白底、裁边、缩到 640 见方）
python app-endfield\tools\make_touch_pattern.py 新图.png
```

- 透明底的线稿在两个主题下都好看：浅色直接用，深色靠 CSS `filter: invert(1)` 自动翻成浅线；
- 如果换的是**白底**图，浅色主题用 `mix-blend-mode: multiply` 把白底吃掉，深色主题会显示成深色方块；
- 尺寸和间距在 `app.css` 的 `.gc-touch` 里，换图不用动 HTML；
- 脚本会把原图存成 `img/touch-pattern-source.webp`，方便下次再改。

## 运行

蓝牙需要安全上下文，`file://` 打不开蓝牙；本地就用 localhost：

```powershell
python -m http.server 8817 --bind 127.0.0.1
# 打开 http://127.0.0.1:8817/app-endfield/
```

手机上要么部署到 HTTPS（例如 GitHub Pages 的 `/app-endfield/`），
要么用 Android Chrome / Edge 直接打开同一个地址。iOS Safari 不支持 Web Bluetooth。

想在手机上直接装 App：[android-endfield](../android-endfield/README.md) 把这个界面包成 APK，
用原生 GATT 顶替 Web Bluetooth，界面代码不用改。

地址参数：`?theme=dark` 直接开深色，`#network` / `#display` / `#calib` / `#settings` 直接进某个页面。

## 验收

- 390×844 与 360 宽、430 宽，浅色和深色都过了一遍：没有横向滚动、没有文字压到切角。
- 五个页面都能切换，当前项整格琥珀色加右下切角，`aria-current` 跟着走。
- 深色是另一套完整配色（纸 `#1B1A17`、板 `#24221E`），不是把浅色反过来。
- 系统「减少动态效果」打开时，入场和切换全部静止，内容完整。
- 控制台（`tools/smoke.mjs`）跑通：8 格灯板、5 个标签、Saira 已加载、
  五个页面切换、离线时的提示、PIN 对话框开合、深浅切换、360/390/430 无溢出、无页面报错。
- 深浅三档：跟随系统为默认；手机换深色页面跟着换（浏览器走媒体查询，APK 走壳传入的夜间模式）；
  浅色/深色固定后不受手机影响。
- APK 里的壳功能（自动连接、记住设备、自更新、状态栏跟随）由
  [android-endfield/tools/bridge-test.mjs](../android-endfield/tools/bridge-test.mjs) 用假原生桥验证。
- 还没在真机上装过：BLE 部分沿用旧版逻辑，但新版界面本身没连过真实时钟。

## 许可

- `fonts/Saira-Variable.ttf`：Saira（SIL OFL 1.1），许可证见 `fonts/Saira-OFL.txt`。
- `kit/endfield.css`、`kit/variant.js`、`kit/contours/`：来自 [hhikr/endfield-ui-skill](https://github.com/hhikr/endfield-ui-skill)。
- 其余 HTML / CSS / JS / 图标：本仓库代码，与 `app/` 同许可（见根目录 `LICENSE`）。
- 没有使用任何游戏官方素材：字体、标志、图标、立绘、截图、文案都没有。
