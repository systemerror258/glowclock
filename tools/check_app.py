#!/usr/bin/env python3
"""Static consistency checks for the GlowClock web app and firmware UUIDs."""

from __future__ import annotations

import json
import re
import sys
from html.parser import HTMLParser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
APP = ROOT / "app"
FIRMWARE = ROOT / "firmware" / "src" / "config.h"


class IdParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.ids: list[str] = []
        self.refs: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        data = dict(attrs)
        if "id" in data and data["id"]:
            self.ids.append(data["id"])
        for key in ("src", "href"):
            value = data.get(key)
            if value and not value.startswith(("http:", "https:", "#", "data:")):
                self.refs.append(value)


def parse_js_uuids(text: str) -> dict[str, str]:
    result = {}
    for name, pattern in {
        "service": r'const SERVICE_UUID\s*=\s*"([0-9a-fA-F-]{36})"',
        "rx": r'const RX_UUID\s*=\s*"([0-9a-fA-F-]{36})"',
        "tx": r'const TX_UUID\s*=\s*"([0-9a-fA-F-]{36})"',
    }.items():
        match = re.search(pattern, text)
        if match:
            result[name] = match.group(1).lower()
    return result


def parse_cpp_uuids(text: str) -> dict[str, str]:
    result = {}
    for name, pattern in {
        "service": r'kServiceUuid\[\]\s*=\s*"([0-9a-fA-F-]{36})"',
        "rx": r'kRxCharUuid\[\]\s*=\s*"([0-9a-fA-F-]{36})"',
        "tx": r'kTxCharUuid\[\]\s*=\s*"([0-9a-fA-F-]{36})"',
    }.items():
        match = re.search(pattern, text)
        if match:
            result[name] = match.group(1).lower()
    return result


def main() -> int:
    errors: list[str] = []

    html = (APP / "index.html").read_text(encoding="utf-8")
    js = (APP / "app.js").read_text(encoding="utf-8")
    sw = (APP / "sw.js").read_text(encoding="utf-8")
    config = FIRMWARE.read_text(encoding="utf-8")

    parser = IdParser()
    parser.feed(html)

    duplicates = {value for value in parser.ids if parser.ids.count(value) > 1}
    if duplicates:
        errors.append(f"duplicate HTML ids: {sorted(duplicates)}")

    referenced = set(re.findall(r'\$\("#([A-Za-z0-9_-]+)"\)', js))
    missing = sorted(referenced - set(parser.ids))
    if missing:
        errors.append(f"JS references missing HTML ids: {missing}")

    assets = [APP / ref for ref in parser.refs]
    for asset in assets:
        if not asset.exists():
            errors.append(f"missing HTML asset: {asset.relative_to(ROOT)}")

    js_uuids = parse_js_uuids(js)
    cpp_uuids = parse_cpp_uuids(config)
    if js_uuids != cpp_uuids:
        errors.append(f"UUID mismatch: app={js_uuids} firmware={cpp_uuids}")

    for name, value in js_uuids.items():
        if not re.fullmatch(r"[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}", value):
            errors.append(f"invalid UUID {name}: {value}")

    manifest = json.loads((APP / "manifest.webmanifest").read_text(encoding="utf-8"))
    for icon in manifest.get("icons", []):
        icon_path = APP / icon["src"]
        if not icon_path.exists():
            errors.append(f"missing manifest icon: {icon['src']}")

    for match in re.finditer(r'"(\./[^" ]+)"', sw):
        asset = match.group(1)
        if asset == "./":
            continue
        asset_path = APP / asset[2:]
        if not asset_path.exists():
            errors.append(f"missing service-worker asset: {asset}")

    required_files = ["index.html", "app.js", "styles.css", "manifest.webmanifest", "sw.js", "icon.svg"]
    for name in required_files:
        if not (APP / name).exists():
            errors.append(f"missing app file: {name}")

    if errors:
        print("FAILED")
        for error in errors:
            print(f"  - {error}")
        return 1

    print("OK")
    print(f"  HTML ids: {len(parser.ids)}")
    print(f"  JS id references: {len(referenced)}")
    print(f"  UUIDs: {js_uuids}")
    print(f"  Manifest icons: {len(manifest.get('icons', []))}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
