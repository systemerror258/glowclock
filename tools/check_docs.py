#!/usr/bin/env python3
"""Check relative links and image paths in README/docs."""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
FILES = [ROOT / "README.md", *sorted((ROOT / "docs").glob("*.md"))]
LINK = re.compile(r"!?\[[^\]]*\]\(([^)]+)\)")


def main() -> int:
    errors: list[str] = []
    checked = 0

    for markdown in FILES:
        text = markdown.read_text(encoding="utf-8")
        for raw in LINK.findall(text):
            target = raw.strip().split()[0].strip("<>")
            if target.startswith(("http://", "https://", "#", "mailto:")):
                continue
            target = target.split("#", 1)[0]
            if not target:
                continue
            checked += 1
            path = (markdown.parent / target).resolve()
            if not path.exists():
                errors.append(f"{markdown.relative_to(ROOT)} -> {target}")

    if errors:
        print("FAILED")
        for error in errors:
            print(f"  - {error}")
        return 1

    print(f"OK: {checked} relative links checked in {len(FILES)} files")
    return 0


if __name__ == "__main__":
    sys.exit(main())
