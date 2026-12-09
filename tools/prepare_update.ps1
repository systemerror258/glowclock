# Rebuild the GitHub Release assets:
#   release/GlowClock-UI-vX.Y.Z.apk       user build (WebView shell + endfield UI)
#   release/GlowClock-vX.Y.Z.apk          developer build (old native Java)
#   release/GlowClock-vX.Y.Z-app.bin      firmware OTA image
#   release/update.json                   manifest: ui / app / firmware
#
# Usage (from the repository root):
#   powershell -ExecutionPolicy Bypass -File tools\prepare_update.ps1
param(
    [string]$AppVersion,
    [string]$FirmwareVersion,
    [int]$VersionCode,
    [string]$Apk,
    [string]$Firmware,
    [string]$UiApk,
    [string]$UiVersion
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

# The user build is a separate package (com.glowclock.webui) with its own assets;
# its version comes from android-endfield/AndroidManifest.xml and it is published
# in the manifest's "ui" block. The native build in android/ (com.glowclock.app)
# stays as the developer-facing "app" block.
$UiManifest = Join-Path $Root "android-endfield\AndroidManifest.xml"
$UiVersionCode = 0
if (-not $UiVersion -and (Test-Path $UiManifest)) {
    $text = Get-Content $UiManifest -Raw
    if ($text -match 'android:versionName="([^"]+)"') { $UiVersion = $Matches[1] }
    if ($text -match 'android:versionCode="(\d+)"') { $UiVersionCode = [int]$Matches[1] }
}
if (-not $UiApk -and $UiVersion) {
    $UiApk = Join-Path $ReleaseDir "GlowClock-UI-v$UiVersion.apk"
}

if (-not (Test-Path $Apk)) { throw "APK not found: $Apk" }
if (-not (Test-Path $Firmware)) { throw "Firmware not found: $Firmware" }
if ($Firmware -notmatch '-app\.bin$') {
    throw "OTA firmware must be -app.bin, not -full.bin"
}

New-Item -ItemType Directory -Path $ReleaseDir -Force | Out-Null
$manifestArgs = @(
    "--apk", $Apk,
    "--firmware", $Firmware,
    "--version", $FirmwareVersion,
    "--version-code", $VersionCode,
    "--app-version", $AppVersion,
    "--firmware-version", $FirmwareVersion,
    "--out", (Join-Path $ReleaseDir "update.json")
)
if ($UiApk -and (Test-Path $UiApk)) {
    $manifestArgs += @("--ui-apk", $UiApk, "--ui-version", $UiVersion, "--ui-version-code", $UiVersionCode)
    Write-Host "user (ui):      $UiApk ($UiVersion)"
} else {
    Write-Host "user (ui):      skipped - no GlowClock-UI APK in release/"
}
Write-Host "developer (app): $Apk ($AppVersion)"
python (Join-Path $Root "tools\make_update_manifest.py") @manifestArgs

Get-ChildItem $ReleaseDir -File | Where-Object {
    ($_.Name -match '^GlowClock-v.*\.apk$' -or $_.Name -match '^GlowClock-v.*-app\.bin$') -and
    $_.Name -ne (Split-Path $Apk -Leaf) -and
    $_.Name -ne (Split-Path $Firmware -Leaf)
} | Remove-Item -Force
Get-ChildItem $ReleaseDir -File | Where-Object {
    $_.Name -match '^GlowClock-UI-.*\.apk$' -and $UiApk -and $_.Name -ne (Split-Path $UiApk -Leaf)
} | Remove-Item -Force

Get-ChildItem $ReleaseDir | Select-Object Name, Length
Get-Content (Join-Path $ReleaseDir "update.json")
