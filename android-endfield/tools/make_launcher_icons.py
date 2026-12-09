"""Launcher icons for the APK: the same eight bars as app-endfield/icon-512.png."""

from pathlib import Path

from PIL import Image

SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}


def main() -> None:
    here = Path(__file__).resolve().parent.parent
    source = here.parent / "app-endfield" / "icon-512.png"
    art = Image.open(source).convert("RGBA")
    for density, size in SIZES.items():
        target = here / "res" / f"mipmap-{density}" / "ic_launcher.png"
        target.parent.mkdir(parents=True, exist_ok=True)
        art.resize((size, size), Image.LANCZOS).save(target, optimize=True)
        print(f"{target.relative_to(here)}  {size}x{size}")


if __name__ == "__main__":
    main()
