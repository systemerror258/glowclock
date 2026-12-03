# Build the ESP32-S3 firmware through an ASCII staging directory.
#
# The Xtensa linker can fail with "cannot open map file" when the project path
# contains non-ASCII characters.  Source lives in D:\辉光; this script copies it
# to %TEMP%\GlowClockFwBuild, builds there, and copies the images back.
$ErrorActionPreference = "Stop"

$Source = Split-Path -Parent $MyInvocation.MyCommand.Path
$Stage = Join-Path $env:TEMP "GlowClockFwBuild"

if (Test-Path $Stage) { Remove-Item $Stage -Recurse -Force }
New-Item -ItemType Directory -Path $Stage | Out-Null
Copy-Item (Join-Path $Source "src") $Stage -Recurse
Copy-Item (Join-Path $Source "platformio.ini") $Stage

Push-Location $Stage
try {
    python -m platformio run
    if ($LASTEXITCODE -ne 0) { throw "PlatformIO build failed" }
} finally {
    Pop-Location
}

$Build = Join-Path $Stage ".pio\build\esp32s3"
$Config = Get-Content (Join-Path $Source "src\config.h") -Raw
if ($Config -notmatch 'kFwVersion\[\]\s*=\s*"([^"]+)"') {
    throw "Cannot read kFwVersion from config.h"
}
$Version = $Matches[1]

$AppImage = Join-Path $Source "GlowClock-v$Version-app.bin"
$FullImage = Join-Path $Source "GlowClock-v$Version-full.bin"
Copy-Item (Join-Path $Build "firmware.bin") $AppImage -Force

$Esptool = Join-Path $env:USERPROFILE ".platformio\packages\tool-esptoolpy\esptool.py"
python $Esptool --chip esp32s3 merge_bin -o $FullImage `
    --flash_mode dio --flash_freq 80m --flash_size 8MB `
    0x0 (Join-Path $Build "bootloader.bin") `
    0x8000 (Join-Path $Build "partitions.bin") `
    0x10000 (Join-Path $Build "firmware.bin")
if ($LASTEXITCODE -ne 0) { throw "merge_bin failed" }

Get-ChildItem $AppImage, $FullImage | Select-Object Name, Length
