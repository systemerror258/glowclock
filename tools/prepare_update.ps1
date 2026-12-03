# Rebuild the three files needed by the Cloudreve OTA share:
#   update/GlowClock-vX.Y.Z.apk
#   update/GlowClock-vX.Y.Z-app.bin
#   update/update.json
#
# Usage (from the repository root):
#   powershell -ExecutionPolicy Bypass -File tools\prepare_update.ps1
param(
    [string]$Version,
    [int]$VersionCode,
    [string]$Apk,
    [string]$Firmware
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$UpdateDir = Join-Path $Root "update"

if (-not $Version) {
    $config = Get-Content (Join-Path $Root "firmware\src\config.h") -Raw
    if ($config -notmatch 'kFwVersion\[\]\s*=\s*"([^"]+)"') {
        throw "Cannot read kFwVersion"
    }
    $Version = $Matches[1]
}
if (-not $Apk) {
    $Apk = Join-Path $Root "android\GlowClock-v$Version.apk"
}
if (-not $Firmware) {
    $Firmware = Join-Path $Root "firmware\GlowClock-v$Version-app.bin"
}
if (-not $VersionCode) {
    $manifest = Get-Content (Join-Path $Root "android\AndroidManifest.xml") -Raw
    if ($manifest -notmatch 'android:versionCode="(\d+)"') {
        throw "Cannot read versionCode"
    }
    $VersionCode = [int]$Matches[1]
}

if (-not (Test-Path $Apk)) { throw "APK not found: $Apk" }
if (-not (Test-Path $Firmware)) { throw "Firmware not found: $Firmware" }
if ($Firmware -notmatch '-app\.bin$') {
    throw "OTA firmware must be -app.bin, not -full.bin"
}

New-Item -ItemType Directory -Path $UpdateDir -Force | Out-Null
Get-ChildItem $UpdateDir -File | Remove-Item -Force

python (Join-Path $Root "tools\make_update_manifest.py") `
    --apk $Apk `
    --firmware $Firmware `
    --version $Version `
    --version-code $VersionCode `
    --app-version $Version `
    --firmware-version $Version `
    --out (Join-Path $UpdateDir "update.json")

Copy-Item $Apk (Join-Path $UpdateDir (Split-Path $Apk -Leaf)) -Force
Copy-Item $Firmware (Join-Path $UpdateDir (Split-Path $Firmware -Leaf)) -Force

Get-ChildItem $UpdateDir | Select-Object Name, Length
Get-Content (Join-Path $UpdateDir "update.json")
