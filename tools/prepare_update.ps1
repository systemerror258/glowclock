# Rebuild the OTA payload and the GitHub Release assets.
#
# Produces two copies of the same set:
#   update/                              what you upload (local, gitignored)
#     update.json
#     GlowClock-UI-vX.Y.Z.apk            user build (WebView shell + endfield UI)
#     GlowClock-vX.Y.Z.apk               developer build (old native Java)
#     GlowClock-vX.Y.Z-app.bin           firmware OTA image
#     GlowClock-vX.Y.Z-full.bin          full-flash image (USB only, not OTA)
#   release/                             the committed copy of the same files
#
# Usage (from the repository root):
#   powershell -ExecutionPolicy Bypass -File tools\prepare_update.ps1
param(
    [string]$AppVersion,
    [string]$FirmwareVersion,
    [int]$VersionCode,
    [string]$Apk,
    [string]$Firmware,
    [string]$FullBin,
    [string]$UiApk,
    [string]$UiVersion
)

$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent (Split-Path -Parent $MyInvocation.MyCommand.Path)
$ReleaseDir = Join-Path $Root "release"
$UpdateDir = Join-Path $Root "update"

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
if (-not $FullBin) {
    $FullBin = Join-Path $ReleaseDir "GlowClock-v$FirmwareVersion-full.bin"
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

New-Item -ItemType Directory -Path $UpdateDir -Force | Out-Null
New-Item -ItemType Directory -Path $ReleaseDir -Force | Out-Null

$manifestArgs = @(
    "--apk", $Apk,
    "--firmware", $Firmware,
    "--version", $FirmwareVersion,
    "--version-code", $VersionCode,
    "--app-version", $AppVersion,
    "--firmware-version", $FirmwareVersion,
    "--out", (Join-Path $UpdateDir "update.json")
)
if ($UiApk -and (Test-Path $UiApk)) {
    $manifestArgs += @("--ui-apk", $UiApk, "--ui-version", $UiVersion, "--ui-version-code", $UiVersionCode)
    Write-Host "user (ui):       $UiApk ($UiVersion)"
} else {
    Write-Host "user (ui):       skipped - no GlowClock-UI APK in release/"
}
Write-Host "developer (app): $Apk ($AppVersion)"
Write-Host "firmware:        $Firmware ($FirmwareVersion)"

python (Join-Path $Root "tools\make_update_manifest.py") @manifestArgs

# the upload folder: manifest + the four assets, nothing else
$assets = @($Apk, $Firmware)
if ($UiApk -and (Test-Path $UiApk)) { $assets += $UiApk }
if (Test-Path $FullBin) { $assets += $FullBin }
$names = @($assets | ForEach-Object { Split-Path $_ -Leaf })

foreach ($file in $assets) {
    Copy-Item $file $UpdateDir -Force
}
Get-ChildItem $UpdateDir -File | Where-Object {
    $_.Name -ne "update.json" -and $_.Name -notin $names
} | Remove-Item -Force

# keep the committed copy in release/ in sync with what will be uploaded
function Test-SamePath([string]$left, [string]$right) {
    if (-not (Test-Path $left) -or -not (Test-Path $right)) { return $false }
    return (Resolve-Path -LiteralPath $left).Path -eq (Resolve-Path -LiteralPath $right).Path
}

foreach ($file in $assets) {
    $target = Join-Path $ReleaseDir (Split-Path $file -Leaf)
    if (-not (Test-SamePath $file $target)) {
        Copy-Item $file $target -Force
    }
}
Copy-Item (Join-Path $UpdateDir "update.json") (Join-Path $ReleaseDir "update.json") -Force
Get-ChildItem $ReleaseDir -File | Where-Object {
    ($_.Name -match '^GlowClock-v.*\.(apk|bin)$' -or $_.Name -match '^GlowClock-UI-.*\.apk$') -and
    $_.Name -notin $names
} | Remove-Item -Force

Write-Host ""
Write-Host "update/ (upload these):"
Get-ChildItem $UpdateDir | Select-Object Name, Length
Write-Host ""
Write-Host "release/ (committed):"
Get-ChildItem $ReleaseDir | Select-Object Name, Length
Write-Host ""
Get-Content (Join-Path $ReleaseDir "update.json")
