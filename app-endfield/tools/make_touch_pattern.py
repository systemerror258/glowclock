"""Turn any picture into the replaceable touch pattern (触摸按钮图案).

The pairing dialog shows `img/touch-pattern.png`; to swap the picture:

    python app-endfield/tools/make_touch_pattern.py path/to/new-picture.png

It trims the margins, makes the white paper transparent (the lines keep their
anti-aliasing), pads to a square and writes a 640 px PNG. Keep the source as
`img/touch-pattern-source.webp` so the next person can regenerate from it.
"""

import sys
from pathlib import Path

from PIL import Image

OUT_SIZE = 640


def convert(source: Path, target: Path) -> None:
    image = Image.open(source).convert("L")
    # white paper -> fully transparent; strokes keep their anti-aliasing
    where = 232
    alpha = image.point(lambda value: 0 if value >= where else int((where - value) * 255 / where))
    # drop the near-white noise so the trim box hugs the drawing
    box = alpha.point(lambda value: 255 if value > 12 else 0).getbbox()
    if box is None:
        raise SystemExit("the picture is blank")
    ink = Image.new("L", image.size, 0)
    rgba = Image.merge("RGBA", (ink, ink, ink, alpha)).crop(box)

    side = max(rgba.size)
    pad = int(side * 0.04)
    canvas = Image.new("RGBA", (side + pad * 2, side + pad * 2), (0, 0, 0, 0))
    canvas.paste(rgba, ((canvas.width - rgba.width) // 2, (canvas.height - rgba.height) // 2))
    canvas = canvas.resize((OUT_SIZE, OUT_SIZE), Image.LANCZOS)
    canvas.save(target, optimize=True)


def main() -> None:
    here = Path(__file__).resolve().parent.parent
    source = Path(sys.argv[1]) if len(sys.argv) > 1 else here / "img" / "touch-pattern-source.webp"
    target = Path(sys.argv[2]) if len(sys.argv) > 2 else here / "img" / "touch-pattern.png"
    convert(source, target)
    print(target)


if __name__ == "__main__":
    main()
