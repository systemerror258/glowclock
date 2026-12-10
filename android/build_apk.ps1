# Build the GlowClock native Android APK with the Android command-line tools.
#
# Prerequisites:
#   - JDK 17
#   - Android SDK platform 34 and build-tools 34.0.0
#
# Example:
#   .\build_apk.ps1 -Sdk "D:\AndroidDev\sdk" -Jdk "D:\AndroidDev\jdk-17"
#
# The script intentionally avoids Gradle/AndroidX so it can run with only
# aapt2 + javac + d8 + zipalign + apksigner.

param(
    [string]$Sdk = "D:\AndroidDev\sdk",
    [string]$Jdk = "D:\AndroidDev\jdk-17",
    [string]$Output = "GlowClock-v1.6.6.apk"
)

$ErrorActionPreference = "Stop"
$OriginalProject = Split-Path -Parent $MyInvocation.MyCommand.Path

# aapt2 on Windows does not accept non-ASCII paths.  If this project lives in
# a Chinese path (for example D:\辉光\android), build from an ASCII staging copy.
$Project = $OriginalProject
$StageRoot = $null
if ($Project -match "[^\x00-\x7F]") {
    $StageRoot = Join-Path $env:TEMP "GlowClockAppBuild"
    if (Test-Path $StageRoot) { Remove-Item $StageRoot -Recurse -Force }
    New-Item -ItemType Directory -Force -Path $StageRoot | Out-Null
    Copy-Item "$OriginalProject\java" "$StageRoot\java" -Recurse -Force
    Copy-Item "$OriginalProject\res" "$StageRoot\res" -Recurse -Force
    Copy-Item "$OriginalProject\AndroidManifest.xml" "$StageRoot\AndroidManifest.xml" -Force
    if (Test-Path "$OriginalProject\debug.keystore") {
        Copy-Item "$OriginalProject\debug.keystore" "$StageRoot\debug.keystore" -Force
    }
    $Project = $StageRoot
    Write-Host "Non-ASCII project path detected; staging in $StageRoot"
}

$Build = Join-Path $Project "build"
$BuildTools = Join-Path $Sdk "build-tools\34.0.0"
$AndroidJar = Join-Path $Sdk "platforms\android-34\android.jar"
$Aapt2 = Join-Path $BuildTools "aapt2.exe"
$D8 = Join-Path $BuildTools "d8.bat"
$ZipAlign = Join-Path $BuildTools "zipalign.exe"
$ApkSigner = Join-Path $BuildTools "apksigner.bat"
$Javac = Join-Path $Jdk "bin\javac.exe"
$Keytool = Join-Path $Jdk "bin\keytool.exe"
$Keystore = Join-Path $Project "debug.keystore"

foreach ($tool in @($Aapt2, $D8, $ZipAlign, $ApkSigner, $Javac, $Keytool, $AndroidJar)) {
    if (-not (Test-Path $tool)) {
        throw "Missing tool: $tool"
    }
}

$env:JAVA_HOME = $Jdk
$env:ANDROID_HOME = $Sdk
$env:ANDROID_SDK_ROOT = $Sdk
$env:PATH = "$Jdk\bin;$BuildTools;$env:PATH"

if (Test-Path $Build) { Remove-Item $Build -Recurse -Force }
New-Item -ItemType Directory -Force -Path $Build, "$Build\gen", "$Build\classes", "$Build\dex" | Out-Null

Write-Host "1/6 compile resources"
& $Aapt2 compile --dir "$Project\res" -o "$Build\res.zip"
if ($LASTEXITCODE -ne 0) { throw "aapt2 compile failed" }

Write-Host "2/6 link resources"
& $Aapt2 link `
    -o "$Build\app-unsigned.apk" `
    -I $AndroidJar `
    --manifest "$Project\AndroidManifest.xml" `
    -R "$Build\res.zip" `
    --auto-add-overlay `
    --java "$Build\gen" `
    --min-sdk-version 23 `
    --target-sdk-version 34 `
    --version-code 18 `
    --version-name 1.6.6
if ($LASTEXITCODE -ne 0) { throw "aapt2 link failed" }

Write-Host "3/6 compile java"
$JavaSources = @("$Build\gen\com\glowclock\app\R.java") + @(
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

Write-Host "4/6 dex"
$classes = Get-ChildItem "$Build\classes" -Recurse -Filter *.class | ForEach-Object { $_.FullName }
& $D8 --lib $AndroidJar --min-api 23 --output "$Build\dex" $classes
if ($LASTEXITCODE -ne 0) { throw "d8 failed" }

Write-Host "5/6 package + align"
Copy-Item "$Build\app-unsigned.apk" "$Build\app-with-dex.apk" -Force
python -c "import zipfile,sys; z=zipfile.ZipFile(sys.argv[1],'a',zipfile.ZIP_DEFLATED); z.write(sys.argv[2],'classes.dex'); z.close()" "$Build\app-with-dex.apk" "$Build\dex\classes.dex"
if ($LASTEXITCODE -ne 0) { throw "failed to add classes.dex" }

& $ZipAlign -f 4 "$Build\app-with-dex.apk" "$Build\app-aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "zipalign failed" }

Write-Host "6/6 sign"
if (-not (Test-Path $Keystore)) {
    & $Keytool -genkeypair -v `
        -keystore $Keystore `
        -storepass android `
        -alias androiddebugkey `
        -keypass android `
        -keyalg RSA `
        -keysize 2048 `
        -validity 10000 `
        -dname "CN=Android Debug,O=Android,C=US"
    if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
}

$outPath = Join-Path $Project $Output
& $ApkSigner sign `
    --ks $Keystore `
    --ks-key-alias androiddebugkey `
    --ks-pass pass:android `
    --key-pass pass:android `
    --out $outPath `
    "$Build\app-aligned.apk"
if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }

& $ApkSigner verify --verbose $outPath
if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed" }

if ($StageRoot -ne $null) {
    $finalApk = Join-Path $OriginalProject $Output
    Copy-Item $outPath $finalApk -Force
    if (Test-Path (Join-Path $Project "debug.keystore")) {
        Copy-Item (Join-Path $Project "debug.keystore") (Join-Path $OriginalProject "debug.keystore") -Force
    }
    $outPath = $finalApk
}

Get-Item $outPath | Select-Object FullName, Length, LastWriteTime | Format-List
Write-Host "APK ready: $outPath"













