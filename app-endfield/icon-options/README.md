# 图标方案（四个候选）

> **已选定：B · 墨牌反白（`plate`）**，已落到 `app-endfield/icon.svg`、`icon-192/512.png`
> 和 `android-endfield/res/mipmap-*`（APK 1.8.4 起）。其余三个留在这里备查。

`endfield-ui` 定调子：纸 / 墨 / 一种强调色、直角、只用填充不铺面积；这次再加上视频里
那几套 skill 的方法——`canvas-design` 的"先立一个视觉主张，再用最少的形表达"，
`impeccable` 的"图标必须是画出来的、线宽一致、不靠特效装技术感"，
`brand` 的"图标只做单色可辨、留足最小尺寸与安全区"。

四个方案都是 512×512、直角、无渐变无发光，只用三个颜色：

```text
纸  #F3F1EA
墨  #161616
琥珀 #FFB31F
```

## 四个候选

| | 记号 | 一句话 | 适合 |
| --- | --- | --- | --- |
| **A** | `seg` | 七段数字的 8，下面垫一条琥珀，右下切角 | 最"数字时钟"，放大看是灯板笔画 |
| **B** | `plate` | 墨色底 + 纸色 8 + 琥珀条，右下切角 | 最醒目，桌面上像一个硬件铭牌 |
| **C** | `type` | 界面同款 Saira 宽体 800 的 8 + 琥珀条 | 最像品牌字标，48px 下最清楚 |
| **D** | `matrix` | 4×2 八格，一格点亮 | 最抽象，对应"8 块灯板" |

A / B / C 是同一套做法（数字 + 下方琥珀条 + 切角）的三种面：数字由笔画拼、反白、字体；
D 换了个结构，用八格表达"八块板"。

## 文件

```text
icon-options/
  sheet.png          四个方案 × 192/96/48px × 深色启动器，一张对比图
  {seg,plate,type,matrix}.svg        512 矢量（type 的 8 是文字，需要 Saira 字体）
  {seg,plate,type,matrix}-512.png    512 位图
  {seg,plate,type,matrix}-96.png     96（xxhdpi 启动器）
  {seg,plate,type,matrix}-48.png     48（mdpi 启动器）
  tools 在 ../tools/make_icon_options.py，改一个参数就能重出全套
```

## 尺寸与安全区

- 图案落在 512 画布里 384×384 的范围内（四周留 64），Android 自适应图标裁成圆形或
  圆角方形时不会被切到；
- 48px 下四个都试过：C 最清楚，B 靠明暗对比也站得住，A 的笔画会略微糊，D 变成点阵。

## 定下来之后

选一个，说一声就行，我会把它落到：

- `app-endfield/icon.svg`、`icon-192.png`、`icon-512.png`（PWA / manifest）
- `android-endfield/res/mipmap-*/ic_launcher.png`（五档密度，APK 桌面图标）
- 重新出 APK 和 `update/` 里的清单

界面本身一个字不改。
