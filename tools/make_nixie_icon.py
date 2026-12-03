#!/usr/bin/env python3
"""Generate the pixel-art IN-18 nixie launcher icon."""

from pathlib import Path
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
GRID = 64
SCALE = 8
W = GRID * SCALE

BG = (11, 13, 16, 255)
GLASS_DARK = (13, 22, 29, 255)
GLASS = (52, 76, 94, 255)
GLASS_HI = (150, 186, 208, 255)
GRID_LINE = (66, 86, 100, 255)
BASE = (24, 24, 24, 255)
BASE_HI = (70, 62, 50, 255)
PIN = (201, 162, 90, 255)
ORANGE = (255, 126, 35, 255)
ORANGE_HI = (255, 196, 110, 255)
ORANGE_DIM = (86, 38, 12, 255)
ORANGE_GLOW = (150, 64, 18, 255)

img = Image.new("RGBA", (GRID, GRID), BG)
d = ImageDraw.Draw(img)


def px(x, y, color):
    if 0 <= x < GRID and 0 <= y < GRID:
        d.point((x, y), fill=color)


def rect(x0, y0, x1, y1, color):
    for y in range(y0, y1 + 1):
        for x in range(x0, x1 + 1):
            px(x, y, color)


def outline_rect(x0, y0, x1, y1, color):
    for x in range(x0, x1 + 1):
        px(x, y0, color)
        px(x, y1, color)
    for y in range(y0, y1 + 1):
        px(x0, y, color)
        px(x1, y, color)

# subtle case / background inset
outline_rect(1, 1, 62, 62, (24, 30, 36, 255))
for y in range(4, 60, 4):
    for x in range(4, 60, 4):
        px(x, y, (18, 23, 28, 255))

# glass dome + body
for y in range(5, 14):
    half = 8 + (y - 5) * 2
    x0 = 32 - half
    x1 = 31 + half
    for x in range(x0, x1 + 1):
        px(x, y, GLASS)
    for x in range(x0 + 1, x1):
        px(x, y, GLASS_DARK)
rect(18, 13, 46, 48, GLASS_DARK)
outline_rect(18, 13, 46, 48, GLASS)
# glass highlights
for y in range(14, 47):
    px(21, y, GLASS_HI)
for y in range(9, 13):
    px(28, y, GLASS_HI)
px(29, 8, GLASS_HI)
# right shade
for y in range(14, 47):
    px(44, y, (30, 48, 60, 255))

# internal anode grid
for x in range(21, 45):
    px(x, 9, GRID_LINE)
for x in range(23, 43):
    px(x, 12, (38, 54, 66, 255))
for x in (27, 36):
    for y in range(6, 13):
        px(x, y, GRID_LINE)
for x in (24, 32, 40):
    for y in range(13, 17):
        px(x, y, (40, 56, 68, 255))

# cathode stack near bottom
for y in range(42, 47):
    for x in range(22, 43):
        if (x + y) % 3 != 0:
            px(x, y, (88, 70, 48, 255))
for x in range(23, 42, 3):
    px(x, 41, (120, 96, 62, 255))

# orange "8" formed from 7-segment bars
segments = [
    (26, 16, 38, 17),  # top
    (26, 27, 38, 28),  # middle
    (26, 38, 38, 39),  # bottom
    (24, 18, 25, 27),  # upper left
    (39, 18, 40, 27),  # upper right
    (24, 29, 25, 38),  # lower left
    (39, 29, 40, 38),  # lower right
]
# glow pass
for x0, y0, x1, y1 in segments:
    rect(max(0, x0 - 1), max(0, y0 - 1), min(GRID - 1, x1 + 1), min(GRID - 1, y1 + 1), ORANGE_DIM)
# brighter halo
for x0, y0, x1, y1 in segments:
    for x in range(x0, x1 + 1):
        for y in range(y0, y1 + 1):
            for dx, dy in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                if 0 <= x + dx < GRID and 0 <= y + dy < GRID:
                    if img.getpixel((x + dx, y + dy)) not in (ORANGE_DIM,):
                        continue
                    px(x + dx, y + dy, ORANGE_GLOW)
# solid segments
for x0, y0, x1, y1 in segments:
    rect(x0, y0, x1, y1, ORANGE)
# top highlight pixels on each segment
for x0, y0, x1, y1 in segments:
    for x in range(x0, x1 + 1):
        px(x, y0, ORANGE_HI)
    for y in range(y0, y1 + 1):
        px(x0, y, ORANGE_HI)

# base and pins
rect(22, 48, 42, 55, BASE)
outline_rect(22, 48, 42, 55, BASE_HI)
for x in range(24, 42, 2):
    px(x, 50, (42, 42, 42, 255))
for x in (24, 28, 32, 36, 40):
    rect(x, 56, x + 1, 61, PIN)
    px(x, 61, (120, 90, 45, 255))

# corner nixie glow reflection
for x, y in [(23, 18), (41, 20), (24, 37), (41, 36)]:
    px(x, y, ORANGE_HI)

# nearest-neighbor upscale
big = img.resize((W, W), Image.Resampling.NEAREST)
big.save(ROOT / "app" / "icon-512.png")
big.resize((192, 192), Image.Resampling.NEAREST).save(ROOT / "app" / "icon-192.png")

mipmap_sizes = {
    "mdpi": 48,
    "hdpi": 72,
    "xhdpi": 96,
    "xxhdpi": 144,
    "xxxhdpi": 192,
}
for folder, size in mipmap_sizes.items():
    out = ROOT / "android" / "res" / f"mipmap-{folder}" / "ic_launcher.png"
    big.resize((size, size), Image.Resampling.NEAREST).save(out)

print("wrote pixel IN-18 icons")
