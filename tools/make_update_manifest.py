#!/usr/bin/env python3
"""Build release/update.json, the GitHub Releases OTA manifest.

The release carries two Android builds that can be installed side by side:

  "ui"   GlowClock（用户版）    WebView shell + endfield UI, package com.glowclock.webui
  "app"  GlowClock（开发者版）  old native Java build,      package com.glowclock.app

"audience" is metadata for humans (the apps ignore unknown keys); "app" keeps
its original key so already-installed 1.6.x clients can still update. Firmware
is shared by both builds.
"""

import argparse
import hashlib
import json
from pathlib import Path

USER_APP = {
    "audience": "user",
    "label": "辉光时钟",
    "package": "com.glowclock.webui",
}
DEV_APP = {
    "audience": "developer",
    "label": "辉光时钟 · 开发者版",
    "package": "com.glowclock.app",
}


def md5(path: Path) -> str:
    digest = hashlib.md5()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--apk", required=True, help="developer build (native Java)")
    parser.add_argument("--firmware", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--app-version")
    parser.add_argument("--firmware-version")
    parser.add_argument("--version-code", required=True, type=int)
    parser.add_argument("--ui-apk", help="user build (WebView shell + endfield UI)")
    parser.add_argument("--ui-version")
    parser.add_argument("--ui-version-code", type=int, default=0)
    parser.add_argument("--out", default="release/update.json")
    args = parser.parse_args()

    apk = Path(args.apk)
    firmware = Path(args.firmware)
    if not apk.is_file():
        raise SystemExit(f"APK not found: {apk}")
    if not firmware.is_file():
        raise SystemExit(f"firmware not found: {firmware}")
    if not firmware.name.endswith("-app.bin"):
        raise SystemExit("OTA firmware must be the -app.bin image, not -full.bin")

    manifest = {"schema": 2}

    if args.ui_apk:
        ui = Path(args.ui_apk)
        if not ui.is_file():
            raise SystemExit(f"UI APK not found: {ui}")
        manifest["ui"] = {
            **USER_APP,
            "version": args.ui_version or args.app_version or args.version,
            "versionCode": args.ui_version_code,
            "file": ui.name,
            "md5": md5(ui),
            "size": ui.stat().st_size,
        }

    manifest["app"] = {
        **DEV_APP,
        "version": args.app_version or args.version,
        "versionCode": args.version_code,
        "file": apk.name,
        "md5": md5(apk),
    }
    manifest["firmware"] = {
        "version": args.firmware_version or args.version,
        "file": firmware.name,
        "md5": md5(firmware),
    }

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(out)


if __name__ == "__main__":
    main()
