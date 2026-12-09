"""Draw the PWA icons: eight boards on warm paper, one of them lit amber.

Same geometry as icon.svg. Run from anywhere:
    python app-endfield/tools/make_icons.py
"""

from pathlib import Path

from PIL import Image, ImageDraw

PAPER = (243, 241, 234, 255)
INK = (22, 22, 22, 255)
SIGNAL = (255, 179, 31, 255)

# x, top, height in the 512 grid
BARS = [
    (57, 254, 118),
    (109, 222, 150),
    (161, 276, 96),
    (213, 204, 168),  # the lit one
    (265, 244, 128),
    (317, 268, 104),
    (369, 214, 158),
    (421, 240, 132),
]


def draw(size: int) -> Image.Image:
    scale = size / 512
    img = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    draw = ImageDraw.Draw(img)
    draw.rectangle([0, 0, size, size], fill=PAPER)
    # bottom-right corner cut away, like every pressable block in the UI
    draw.polygon(
        [(size, 442 * scale), (size, size), (442 * scale, size)],
        fill=(0, 0, 0, 0),
    )
    for index, (x, top, height) in enumerate(BARS):
        draw.rectangle(
            [
                round(x * scale),
                round(top * scale),
                round((x + 34) * scale) - 1,
                round((top + height) * scale) - 1,
            ],
            fill=SIGNAL if index == 3 else INK,
        )
    return img


def main() -> None:
    here = Path(__file__).resolve().parent.parent
    for size in (192, 512):
        draw(size).save(here / f"icon-{size}.png", optimize=True)
        print(f"wrote icon-{size}.png")


if __name__ == "__main__":
    main()
