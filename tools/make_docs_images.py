#!/usr/bin/env python3
"""Generate the two explanatory images used in docs/."""

from __future__ import annotations

from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter, ImageFont

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
FONT_REGULAR = "C:/Windows/Fonts/msyh.ttc"
FONT_BOLD = "C:/Windows/Fonts/msyhbd.ttc"

BG = (11, 13, 16)
CARD = (20, 26, 33)
CARD_2 = (24, 32, 41)
LINE = (38, 48, 59)
TEXT = (244, 239, 231)
MUTED = (154, 166, 178)
DIM = (110, 123, 136)
AMBER = (255, 154, 77)
AMBER_2 = (255, 193, 122)
GREEN = (88, 214, 141)
BLUE = (104, 168, 255)


def font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont:
    return ImageFont.truetype(FONT_BOLD if bold else FONT_REGULAR, size)


def rounded(draw: ImageDraw.ImageDraw, box, radius, fill, outline=None, width=1):
    draw.rounded_rectangle(box, radius=radius, fill=fill, outline=outline, width=width)


def center_text(draw, box, text, fnt, fill):
    left, top, right, bottom = box
    bbox = draw.textbbox((0, 0), text, font=fnt)
    x = left + (right - left - (bbox[2] - bbox[0])) / 2
    y = top + (bottom - top - (bbox[3] - bbox[1])) / 2 - bbox[1]
    draw.text((x, y), text, font=fnt, fill=fill)


def arrow(draw, start, end, color=AMBER, width=4):
    draw.line([start, end], fill=color, width=width)
    x1, y1 = start
    x2, y2 = end
    import math

    angle = math.atan2(y2 - y1, x2 - x1)
    size = 16
    left = (x2 - size * math.cos(angle - 0.45), y2 - size * math.sin(angle - 0.45))
    right = (x2 - size * math.cos(angle + 0.45), y2 - size * math.sin(angle + 0.45))
    draw.polygon([ (x2, y2), left, right ], fill=color)


def make_clock_layout():
    img = Image.new("RGB", (1600, 780), BG)
    draw = ImageDraw.Draw(img)

    draw.text((80, 52), "辉光时钟 · 8 组布局", font=font(46, True), fill=TEXT)
    draw.text((82, 118), "8 块 LED_UNIT 排成一排，每块显示一位数字；两个空白组用于分隔。",
              font=font(22), fill=MUTED)

    digits = ["1", "5", "", "0", "4", "", "0", "9"]
    labels = ["H 十位", "H 个位", "空白", "M 十位", "M 个位", "空白", "S 十位", "S 个位"]
    x0, y0, w, h, gap = 80, 220, 160, 280, 24

    glow = Image.new("RGB", img.size, BG)
    gd = ImageDraw.Draw(glow)

    for index, digit in enumerate(digits):
        x = x0 + index * (w + gap)
        blank = digit == ""
        fill = (15, 20, 26) if blank else (27, 22, 19)
        outline = LINE if blank else (120, 74, 40)
        rounded(draw, (x, y0, x + w, y0 + h), 24, fill, outline, 2 if blank else 3)

        if blank:
            center_text(draw, (x, y0, x + w, y0 + h), "·", font(110), (55, 63, 72))
        else:
            # Glow is drawn on a separate layer then blurred.
            bbox = gd.textbbox((0, 0), digit, font=font(170, True))
            tx = x + (w - (bbox[2] - bbox[0])) / 2
            ty = y0 + (h - (bbox[3] - bbox[1])) / 2 - bbox[1]
            gd.text((tx, ty), digit, font=font(170, True), fill=AMBER)
            center_text(draw, (x, y0, x + w, y0 + h), digit, font(170, True), AMBER_2)

        center_text(draw, (x, y0 + h + 14, x + w, y0 + h + 50), labels[index],
                    font(20), DIM if blank else MUTED)

    glow = glow.filter(ImageFilter.GaussianBlur(18))
    img = Image.blend(img, glow, 0.32)
    draw = ImageDraw.Draw(img)
    # Re-draw the crisp digits and labels after the blend.
    for index, digit in enumerate(digits):
        x = x0 + index * (w + gap)
        if digit:
            center_text(draw, (x, y0, x + w, y0 + h), digit, font(170, True), AMBER_2)
        center_text(draw, (x, y0 + h + 14, x + w, y0 + h + 50), labels[index],
                    font(20), DIM if digit == "" else MUTED)

    draw.text((80, 610), "示例 15:04:09  →  1 5 _ 0 4 _ 0 9", font=font(28, True), fill=TEXT)
    draw.text((80, 662), "第 3、6 组保持熄灭；它们仍然是数据链中的真实灯板，不是空隙。",
              font=font(20), fill=MUTED)
    draw.text((80, 704), "每块板同一时刻只点亮 1 颗 LED，静态保持，无扫描闪烁。",
              font=font(20), fill=MUTED)

    img.save(DOCS / "clock-layout.png")
    print("wrote docs/clock-layout.png")


def make_architecture():
    img = Image.new("RGB", (1500, 900), BG)
    draw = ImageDraw.Draw(img)

    draw.text((70, 44), "系统结构", font=font(44, True), fill=TEXT)
    draw.text((72, 108), "手机通过 BLE 配网；ESP32 连接 WiFi 后访问 NTP；64 位数据链驱动 8 块灯板。",
              font=font(21), fill=MUTED)

    # Phone
    rounded(draw, (60, 200, 360, 400), 26, CARD, LINE, 2)
    draw.text((88, 224), "Android APK", font=font(28, True), fill=TEXT)
    draw.text((88, 270), "原生 BLE / Java", font=font(18), fill=MUTED)
    draw.text((88, 310), "配网 · 校时 · 校准", font=font(18), fill=MUTED)
    draw.text((88, 350), "PIN 认证", font=font(18), fill=MUTED)

    # ESP32
    rounded(draw, (540, 180, 940, 430), 28, CARD_2, (120, 74, 40), 3)
    draw.text((574, 208), "ESP32-S3-DevKitC-1", font=font(28, True), fill=AMBER_2)
    draw.text((574, 258), "BLE GATT  ·  WiFi STA", font=font(19), fill=TEXT)
    draw.text((574, 296), "SNTP  ·  NVS  ·  JSON 命令", font=font(19), fill=TEXT)
    draw.text((574, 334), "64 位 74HC595 帧", font=font(19), fill=TEXT)
    draw.text((574, 372), "3.3 V / GND / SER / SCK / RCK", font=font(17), fill=MUTED)

    # Router
    rounded(draw, (1110, 150, 1420, 300), 24, CARD, LINE, 2)
    draw.text((1138, 176), "路由器", font=font(27, True), fill=TEXT)
    draw.text((1138, 218), "2.4 GHz WiFi", font=font(18), fill=MUTED)
    draw.text((1138, 252), "DHCP", font=font(18), fill=MUTED)

    # NTP
    rounded(draw, (1110, 360, 1420, 510), 24, CARD, LINE, 2)
    draw.text((1138, 386), "NTP 服务器", font=font(27, True), fill=TEXT)
    draw.text((1138, 428), "ntp.aliyun.com", font=font(17), fill=MUTED)
    draw.text((1138, 462), "cn.pool.ntp.org", font=font(17), fill=MUTED)

    # BLE arrow
    arrow(draw, (360, 300), (540, 300), AMBER)
    draw.text((380, 260), "BLE", font=font(18, True), fill=AMBER)
    draw.text((380, 322), "JSON 行", font=font(16), fill=MUTED)

    # WiFi arrow
    arrow(draw, (940, 255), (1110, 255), GREEN)
    draw.text((964, 216), "WiFi", font=font(18, True), fill=GREEN)
    draw.text((964, 280), "2.4 GHz", font=font(16), fill=MUTED)

    # NTP arrow
    arrow(draw, (1110, 430), (940, 380), BLUE)
    draw.text((972, 392), "SNTP/UDP 123", font=font(16), fill=BLUE)

    start_x, y, w, h, gap = 88, 590, 150, 150, 18

    # ESP32 to board 0; route the cable below/left of the label.
    draw.line([(600, 430), (600, 455), (40, 455), (40, 560),
               (start_x + w / 2, 560), (start_x + w / 2, 590)],
              fill=AMBER, width=4)
    arrow(draw, (start_x + w / 2, 570), (start_x + w / 2, 590), AMBER)

    # Chain label
    draw.text((70, 508), "8 × LED_UNIT 数据链（H2 → H1，3 根信号 + 3.3 V + GND）",
              font=font(24, True), fill=TEXT)

    # Boards
    for index in range(8):
        x = start_x + index * (w + gap)
        blank = index in (2, 5)
        fill = (18, 23, 29) if blank else CARD
        outline = LINE if blank else (120, 74, 40)
        rounded(draw, (x, y, x + w, y + h), 18, fill, outline, 2)
        label = ["H十", "H个", "空", "M十", "M个", "空", "S十", "S个"][index]
        center_text(draw, (x, y + 18, x + w, y + 66), label, font(22, True),
                    DIM if blank else AMBER_2)
        center_text(draw, (x, y + 72, x + w, y + 128), f"#{index}", font(18), MUTED)
        if index < 7:
            arrow(draw, (x + w + 2, y + h / 2), (x + w + gap - 2, y + h / 2), (120, 74, 40), 3)

    draw.text((70, 800), "3.3 V 推荐供电：逻辑电平直接兼容，单颗 LED 约 7–14 mA。",
              font=font(19), fill=MUTED)
    draw.text((70, 836), "若使用 5 V，需要 74HCT245/74HCT125 电平转换，并建议把 68 Ω 改为 100–120 Ω。",
              font=font(19), fill=MUTED)

    img.save(DOCS / "system-architecture.png")
    print("wrote docs/system-architecture.png")


if __name__ == "__main__":
    DOCS.mkdir(exist_ok=True)
    make_clock_layout()
    make_architecture()
