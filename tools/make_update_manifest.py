#!/usr/bin/env python3
"""Build ota/update.json for the Cloudreve OTA share."""

import argparse
import hashlib
import json
from pathlib import Path


def md5(path: Path) -> str:
    digest = hashlib.md5()
    with path.open("rb") as handle:
        for chunk in iter(lambda: handle.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--apk", required=True)
    parser.add_argument("--firmware", required=True)
    parser.add_argument("--version", required=True)
    parser.add_argument("--app-version")
    parser.add_argument("--firmware-version")
    parser.add_argument("--version-code", required=True, type=int)
    parser.add_argument("--out", default="ota/update.json")
    args = parser.parse_args()

    apk = Path(args.apk)
    firmware = Path(args.firmware)
    if not apk.is_file():
        raise SystemExit(f"APK not found: {apk}")
    if not firmware.is_file():
        raise SystemExit(f"firmware not found: {firmware}")
    if not firmware.name.endswith("-app.bin"):
        raise SystemExit("OTA firmware must be the -app.bin image, not -full.bin")

    manifest = {
        "app": {
            "version": args.app_version or args.version,
            "versionCode": args.version_code,
            "file": apk.name,
            "md5": md5(apk),
        },
        "firmware": {
            "version": args.firmware_version or args.version,
            "file": firmware.name,
            "md5": md5(firmware),
        },
    }
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(out)


if __name__ == "__main__":
    main()
