# Build the GlowClock WebView APK (endfield UI) with the Android command-line tools.
#
# Prerequisites:
#   - JDK 17
#   - Android SDK platform 34 and build-tools 34.0.0
#
# The page lives in ../app-endfield and is copied into assets/www on every run,
# so there is a single copy of the UI. sw.js is deliberately left out: the APK
# ships its assets inside the package and must never serve a stale cache.
#
# Example:
#   .\build_apk.ps1 -Sdk "D:\AndroidDev\sdk" -Jdk "D:\AndroidDev\jdk-17"

param(
    [string]$Sdk = "D:\AndroidDev\sdk",
    [string]$Jdk = "D:\AndroidDev\jdk-17",
    [string]$Output = "GlowClock-UI-v1.8.5.apk"
)

$ErrorActionPreference = "Stop"
$OriginalProject = Split-Path -Parent $MyInvocation.MyCommand.Path
$WebSource = Join-Path (Split-Path -Parent $OriginalProject) "app-endfield"

$BuildTools = Join-Path $Sdk "build-tools\34.0.0"
$AndroidJar = Join-Path $Sdk "platforms\android-34\android.jar"
$Aapt2 = Join-Path $BuildTools "aapt2.exe"
$D8 = Join-Path $BuildTools "d8.bat"
$ZipAlign = Join-Path $BuildTools "zipalign.exe"
$ApkSigner = Join-Path $BuildTools "apksigner.bat"
$Javac = Join-Path $Jdk "bin\javac.exe"
$Keytool = Join-Path $Jdk "bin\keytool.exe"

foreach ($tool in @($Aapt2, $D8, $ZipAlign, $ApkSigner, $Javac, $Keytool, $AndroidJar)) {
    if (-not (Test-Path $tool)) { throw "Missing tool: $tool" }
}
if (-not (Test-Path (Join-Path $WebSource "index.html"))) {
    throw "Missing web app: $WebSource"
}

# aapt2 on Windows does not accept non-ASCII paths, and this project lives under
# a Chinese path - always stage an ASCII copy of the Android sources in %TEMP%.
$StageRoot = Join-Path $env:TEMP "GlowClockWebApk"
if (Test-Path $StageRoot) { Remove-Item $StageRoot -Recurse -Force }
New-Item -ItemType Directory -Force -Path $StageRoot | Out-Null
Copy-Item "$OriginalProject\java" "$StageRoot\java" -Recurse -Force
Copy-Item "$OriginalProject\res" "$StageRoot\res" -Recurse -Force
Copy-Item "$OriginalProject\AndroidManifest.xml" "$StageRoot\AndroidManifest.xml" -Force
$Keystore = Join-Path $OriginalProject "debug.keystore"
Copy-Item $Keystore (Join-Path $StageRoot "debug.keystore") -Force

$Project = $StageRoot
$Assets = Join-Path $Project "assets\www"
New-Item -ItemType Directory -Force -Path $Assets | Out-Null

Write-Host "1/7 copy web app"
foreach ($file in @("index.html", "app.css", "app.js", "native-bridge.js", "manifest.webmanifest",
        "icon.svg", "icon-192.png", "icon-512.png")) {
    Copy-Item (Join-Path $WebSource $file) (Join-Path $Assets $file) -Force
}
foreach ($dir in @("kit", "fonts", "img")) {
    Copy-Item (Join-Path $WebSource $dir) (Join-Path $Assets $dir) -Recurse -Force
}
# the original art is for developers; only the rendered pattern ships
Get-ChildItem (Join-Path $Assets "img") -Filter "*-source.*" -ErrorAction SilentlyContinue | Remove-Item -Force
$assetCount = (Get-ChildItem $Assets -Recurse -File | Measure-Object).Count
Write-Host "    $assetCount files"

$Build = Join-Path $Project "build"
if (Test-Path $Build) { Remove-Item $Build -Recurse -Force }
New-Item -ItemType Directory -Force -Path $Build, "$Build\gen", "$Build\classes", "$Build\dex" | Out-Null

$env:JAVA_HOME = $Jdk
$env:ANDROID_HOME = $Sdk
$env:ANDROID_SDK_ROOT = $Sdk
$env:PATH = "$Jdk\bin;$BuildTools;$env:PATH"

Write-Host "2/7 compile resources"
& $Aapt2 compile --dir "$Project\res" -o "$Build\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

Write-Host "3/7 link resources + assets"
& $Aapt2 link `
    -o "$Build\app-unsigned.apk" `
    -I $AndroidJar `
    --manifest "$Project\AndroidManifest.xml" `
    -R "$Build\res.zip" `
    -A "$Project\assets" `
    --auto-add-overlay `
    --java "$Build\gen" `
    --min-sdk-version 23 `
    --target-sdk-version 34 `
    --version-code 7 `
    --version-name 1.8.5
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

Write-Host "4/7 compile java"
$JavaSources = @("$Build\gen\com\glowclock\webui\R.java") + @(
    Get-ChildItem "$Project\java" -Recurse -Filter *.java | ForEach-Object { $_.FullName }
)
& $Javac `
    -encoding UTF-8 `
    -source 8 `
    -target 8 `
    -Xlint:-options `
    -classpath $AndroidJar `
    -d "$Build\classes" `
    $JavaSources
if ($LASTEXITCODE -ne 0) { throw "javac failed" }

Write-Host "5/7 dex"
$classes = Get-ChildItem "$Build\classes" -Recurse -Filter *.class | ForEach-Object { $_.FullName }
& $D8 --lib $AndroidJar --min-api 23 --output "$Build\dex" $classes
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

Write-Host "6/7 package + align"
Copy-Item "$Build\app-unsigned.apk" "$Build\app-with-dex.apk" -Force
python -c "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],'a',zipfile.ZIP_DEFLATED); z.write(sys.argv[2],'classes.dex'); z.close()" "$Build\app-with-dex.apk" "$Build\dex\classes.dex"
if ($LASTEXITCODE -ne 0) { throw "failed to add classes.dex" }

& $ZipAlign -f 4 "$Build\app-with-dex.apk" "$Build\app-aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

Write-Host "7/7 sign"
& $ApkSigner sign `
    --ks "$Project\debug.keystore" `
    --ks-key-alias androiddebugkey `
    --ks-pass pass:android `
    --key-pass pass:android `
    --out "$Build\app-signed.apk" `
    "$Build\app-aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }

& $ApkSigner verify --verbose "$Build\app-signed.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed" }

$outPath = Join-Path $OriginalProject $Output
Copy-Item "$Build\app-signed.apk" $outPath -Force

Get-Item $outPath | Select-Object FullName, Length, LastWriteTime | Format-List
Write-Host "APK ready: $outPath"

