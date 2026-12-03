# Rebuild the three GitHub Release assets:
#   release/GlowClock-vX.Y.Z.apk
#   release/GlowClock-vX.Y.Z-app.bin
#   release/update.json
#
# Usage (from the repository root):
#   powershell -ExecutionPolicy Bypass -File tools\prepare_update.ps1
param(
    [string]$AppVersion,
    [string]$FirmwareVersion,
    [int]$VersionCode,
    [string]$Apk,
    [string]$Firmware
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$ReleaseDir = Join-Path $Root "release"

if (-not $FirmwareVersion) {
    $config = Get-Content (Join-Path $Root "firmware\src\config.h") -Raw
    if ($config -notmatch 'kFwVersion\[\]\s*=\s*"([^"]+)"') {
        throw "Cannot read kFwVersion"
    }
    $FirmwareVersion = $Matches[1]
}
if (-not $AppVersion) {
    $manifest = Get-Content (Join-Path $Root "android\AndroidManifest.xml") -Raw
    if ($manifest -notmatch 'android:versionName="([^"]+)"') {
        throw "Cannot read versionName"
    }
    $AppVersion = $Matches[1]
}
if (-not $VersionCode) {
    $manifest = Get-Content (Join-Path $Root "android\AndroidManifest.xml") -Raw
    if ($manifest -notmatch 'android:versionCode="(\d+)"') {
        throw "Cannot read versionCode"
    }
    $VersionCode = [int]$Matches[1]
}
if (-not $Apk) {
    $Apk = Join-Path $ReleaseDir "GlowClock-v$AppVersion.apk"
}
if (-not $Firmware) {
    $Firmware = Join-Path $ReleaseDir "GlowClock-v$FirmwareVersion-app.bin"
}

if (-not (Test-Path $Apk)) { throw "APK not found: $Apk" }
if (-not (Test-Path $Firmware)) { throw "Firmware not found: $Firmware" }
if ($Firmware -notmatch '-app\.bin$') {
    throw "OTA firmware must be -app.bin, not -full.bin"
}

New-Item -ItemType Directory -Path $ReleaseDir -Force | Out-Null
python (Join-Path $Root "tools\make_update_manifest.py") `
    --apk $Apk `
    --firmware $Firmware `
    --version $FirmwareVersion `
    --version-code $VersionCode `
    --app-version $AppVersion `
    --firmware-version $FirmwareVersion `
    --out (Join-Path $ReleaseDir "update.json")

Get-ChildItem $ReleaseDir -File | Where-Object {
    ($_.Name -match '^GlowClock-v.*\.apk$' -or $_.Name -match '^GlowClock-v.*-app\.bin$') -and
    $_.Name -ne (Split-Path $Apk -Leaf) -and
    $_.Name -ne (Split-Path $Firmware -Leaf)
} | Remove-Item -Force

Get-ChildItem $ReleaseDir | Select-Object Name, Length
Get-Content (Join-Path $ReleaseDir "update.json")
