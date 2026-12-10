"""GlowClock app-icon candidates.

Four marks, same palette as the app (paper / ink / one amber), drawn from the
product's own geometry: the seven-segment digit, the brand face, the eight
boards. No gradients, no glow, square corners, one accent.

Every candidate is written as SVG + 512/96/48 PNG, plus a contact sheet.

    python app-endfield/tools/make_icon_options.py
"""

from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

SIZE = 512
PAPER = (0xF3, 0xF1, 0xEA, 255)
INK = (0x16, 0x16, 0x16, 255)
SIGNAL = (0xFF, 0xB3, 0x1F, 255)
DARK = (0x1B, 0x1A, 0x17, 255)

HEX = {PAPER: "#F3F1EA", INK: "#161616", SIGNAL: "#FFB31F"}
FONT = Path(__file__).resolve().parent.parent / "fonts" / "Saira-Variable.ttf"


# --------------------------------------------------------------------------
# shapes: dicts, so one list draws to both PIL and SVG
# --------------------------------------------------------------------------

def rect(x, y, w, h, fill):
    return {"kind": "rect", "x": x, "y": y, "w": w, "h": h, "fill": fill}


def text8(box, fill):
    return {"kind": "text", "text": "8", "box": box, "fill": fill}


def seven_segment(x, y, w, h, t, ink, accent="", accent_bar="e"):
    """A blocky 7-segment 8 in a w x h box, stroke t, 7px gaps."""
    g = 7
    mid = y + h / 2
    top_v = (y + t + g, mid - t / 2 - g)
    low_v = (mid + t / 2 + g, y + h - t - g)
    bars = {
        "a": (x + t + g, y, w - 2 * (t + g), t),
        "f": (x, top_v[0], t, top_v[1] - top_v[0]),
        "b": (x + w - t, top_v[0], t, top_v[1] - top_v[0]),
        "g": (x + t + g, mid - t / 2, w - 2 * (t + g), t),
        "e": (x, low_v[0], t, low_v[1] - low_v[0]),
        "c": (x + w - t, low_v[0], t, low_v[1] - low_v[0]),
        "d": (x + t + g, y + h - t, w - 2 * (t + g), t),
    }
    return [
        rect(bx, by, bw, bh, accent if (accent and name == accent_bar) else ink)
        for name, (bx, by, bw, bh) in bars.items()
    ]


def mark_seg():
    """Seven-segment 8 on paper, amber cap, cut corner."""
    shapes = seven_segment(140, 56, 232, 384, 48, INK)
    shapes.append(rect(196, 448, 120, 24, SIGNAL))
    return PAPER, shapes, [(SIZE, 392), (SIZE, SIZE), (392, SIZE)]


def mark_plate():
    """Ink plate, paper 8, amber cap, cut corner - the hardware-label version.

    Everything stays inside the 80% maskable circle, so a round launcher mask
    never clips the amber cap.
    """
    shapes = [rect(0, 0, SIZE, SIZE, INK)]
    shapes += seven_segment(130, 62, 252, 336, 42, PAPER)
    shapes.append(rect(196, 420, 120, 24, SIGNAL))
    return INK, shapes, [(SIZE, 400), (SIZE, SIZE), (400, SIZE)]


def mark_type():
    """The brand face: Saira wide 800, an 8, an amber cap, a cut corner."""
    return PAPER, [text8((126, 62, 260, 372), INK), rect(196, 448, 120, 24, SIGNAL)], [
        (SIZE, 392),
        (SIZE, SIZE),
        (392, SIZE),
    ]


def mark_matrix():
    """Eight boards as a 4 x 2 matrix, one lit."""
    cell, gap = 76, 26
    total = cell * 4 + gap * 3
    x = (SIZE - total) / 2
    y = (SIZE - (cell * 2 + gap)) / 2
    shapes = []
    for index in range(8):
        row, column = divmod(index, 4)
        shapes.append(rect(x + column * (cell + gap), y + row * (cell + gap), cell, cell,
                           SIGNAL if index == 5 else INK))
    return PAPER, shapes, None


MARKS = {
    "seg": ("A · 七段数字", mark_seg),
    "plate": ("B · 墨牌反白", mark_plate),
    "type": ("C · 字体八字", mark_type),
    "matrix": ("D · 八格矩阵", mark_matrix),
}


# --------------------------------------------------------------------------
# the variable font, set wide and heavy
# --------------------------------------------------------------------------

def saira(size):
    font = ImageFont.truetype(str(FONT), size)
    values = []
    for axis in font.get_variation_axes():
        name = axis.get("name", b"")
        if isinstance(name, bytes):
            name = name.decode("utf-8", "ignore")
        if name.lower().startswith("width"):
            values.append(axis["maximum"])
        elif name.lower().startswith("weight"):
            values.append(axis["maximum"])
        else:
            values.append(axis["default"])
    try:
        font.set_variation_by_axes(values)
    except Exception:
        pass
    return font


def draw_text(draw, shape):
    box = shape["box"]
    text = shape["text"]
    font = saira(100)
    x0, y0, x1, y1 = font.getbbox(text)
    scale = min(box[2] / (x1 - x0), box[3] / (y1 - y0))
    font = saira(max(12, int(100 * scale)))
    x0, y0, x1, y1 = font.getbbox(text)
    x = box[0] + (box[2] - (x1 - x0)) / 2 - x0
    y = box[1] + (box[3] - (y1 - y0)) / 2 - y0
    draw.text((x, y), text, font=font, fill=shape["fill"])


# --------------------------------------------------------------------------
# renderers
# --------------------------------------------------------------------------

def to_png(mark, size=SIZE):
    bg, shapes, cut = mark
    image = Image.new("RGBA", (SIZE, SIZE), bg)
    draw = ImageDraw.Draw(image)
    for shape in shapes:
        if shape["kind"] == "rect":
            draw.rectangle(
                [shape["x"], shape["y"], shape["x"] + shape["w"] - 1, shape["y"] + shape["h"] - 1],
                fill=shape["fill"],
            )
        elif shape["kind"] == "text":
            draw_text(draw, shape)
    if cut:
        mask = Image.new("L", (SIZE, SIZE), 255)
        ImageDraw.Draw(mask).polygon(cut, fill=0)
        image.putalpha(Image.composite(image.getchannel("A"), Image.new("L", (SIZE, SIZE), 0), mask))
    if size != SIZE:
        image = image.resize((size, size), Image.LANCZOS)
    return image


def to_svg(mark):
    bg, shapes, cut = mark
    head = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">'
    body = []
    if cut:
        keep = "M0,0 H512 V392 L392,512 H0 Z"
        body.append('<defs><clipPath id="cut"><path d="%s"/></clipPath></defs>' % keep)

    shapes = list(shapes)
    if shapes and shapes[0].get("kind") == "rect" and shapes[0].get("w") == SIZE:
        body.append('<rect width="512" height="512" fill="#161616"/>')
        shapes = shapes[1:]
    else:
        body.append('<rect width="512" height="512" fill="#F3F1EA"/>')

    for shape in shapes:
        color = HEX[shape["fill"]]
        if shape["kind"] == "rect":
            body.append(
                '<rect x="%g" y="%g" width="%g" height="%g" fill="%s"/>'
                % (shape["x"], shape["y"], shape["w"], shape["h"], color)
            )
        elif shape["kind"] == "text":
            box = shape["box"]
            body.append(
                '<text x="%g" y="%g" font-family="Saira" font-weight="800" font-stretch="125%%" '
                'font-size="%g" text-anchor="middle" fill="%s">%s</text>'
                % (box[0] + box[2] / 2, box[1] + box[3] * 0.94, box[3], color, shape["text"])
            )

    inner = "\n  ".join(body)
    if cut:
        return '%s\n  <g clip-path="url(#cut)">\n  %s\n  </g>\n</svg>\n' % (head, inner)
    return "%s\n  %s\n</svg>\n" % (head, inner)


def font(size, bold=False):
    for name in ("msyhbd.ttc" if bold else "msyh.ttc", "arialbd.ttf" if bold else "arial.ttf"):
        path = Path("C:/Windows/Fonts") / name
        if path.exists():
            try:
                return ImageFont.truetype(str(path), size)
            except OSError:
                continue
    return ImageFont.load_default()


def sheet(built, out):
    sizes = [192, 96, 48]
    pad, label_w, gap = 28, 210, 24
    tile = 132
    width = pad * 2 + label_w + sum(sizes) + gap * len(sizes) + tile + 20
    row_h = 224
    height = pad * 2 + 96 + row_h * len(built)
    image = Image.new("RGB", (width, height), PAPER[:3])
    draw = ImageDraw.Draw(image)

    draw.text((pad, pad - 4), "辉光时钟 · 图标方案", font=font(30, True), fill=INK[:3])
    draw.text(
        (pad, pad + 38),
        "纸 #F3F1EA / 墨 #161616 / 琥珀 #FFB31F · 无渐变、无发光、直角 · 最后一格是深色启动器里的样子",
        font=font(15),
        fill=(0x5C, 0x5C, 0x5C),
    )

    top = pad + 92
    for index, (slug, (label, mark)) in enumerate(built.items()):
        y = top + index * row_h
        draw.text((pad, y + 12), label, font=font(21, True), fill=INK[:3])
        draw.text((pad, y + 44), slug + ".svg / .png", font=font(13), fill=(0x5C, 0x5C, 0x5C))

        icon = to_png(mark)
        x = pad + label_w
        for size in sizes:
            thumb = icon.resize((size, size), Image.LANCZOS)
            image.paste(thumb, (x, y + (row_h - size) // 2 - 8), thumb)
            x += size + gap

        tile_img = Image.new("RGB", (tile, tile), DARK[:3])
        mask = Image.new("L", (tile, tile), 0)
        ImageDraw.Draw(mask).rounded_rectangle([0, 0, tile - 1, tile - 1], radius=30, fill=255)
        image.paste(tile_img, (x, y + (row_h - tile) // 2 - 8), mask)
        dark_icon = icon.resize((96, 96), Image.LANCZOS)
        image.paste(dark_icon, (x + 18, y + (row_h - tile) // 2 + 10), dark_icon)

        draw.line([pad, y + row_h - 14, width - pad, y + row_h - 14], fill=(0xD9, 0xD9, 0xD6), width=1)

    image.save(out)


def main():
    here = Path(__file__).resolve().parent.parent
    out = here / "icon-options"
    out.mkdir(exist_ok=True)
    built = {}
    for slug, (label, factory) in MARKS.items():
        mark = factory()
        built[slug] = (label, mark)
        to_png(mark).save(out / f"{slug}-512.png", optimize=True)
        to_png(mark, 96).save(out / f"{slug}-96.png", optimize=True)
        to_png(mark, 48).save(out / f"{slug}-48.png", optimize=True)
        (out / f"{slug}.svg").write_text(to_svg(mark), encoding="utf-8")
        print(slug)
    sheet(built, out / "sheet.png")
    print(out / "sheet.png")


if __name__ == "__main__":
    main()
