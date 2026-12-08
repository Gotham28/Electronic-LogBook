param(
    [ValidateSet('Debug', 'Release')][string]$Variant = 'Debug',
    [string]$SdkPath = (Join-Path $env:USERPROFILE 'AppData\Local\Android\Sdk'),
    [switch]$WriteAssetLinks,
    [switch]$Offline
)
$ErrorActionPreference = 'Stop'
$projectDir = $PSScriptRoot
$repoDir = (Resolve-Path (Join-Path $projectDir '..\..')).Path
$privateDir = Join-Path $repoDir '.local'
Import-Module (Join-Path $projectDir 'manifest-check.psm1') -Force
Assert-TwaManifest ([xml](Get-Content (Join-Path $projectDir 'app\src\main\AndroidManifest.xml') -Raw))
function Test-CompatibleJdk([string]$Path) {
    if (-not $Path -or -not (Test-Path (Join-Path $Path 'bin\java.exe')) -or
            -not (Test-Path (Join-Path $Path 'release'))) { return $false }
    $version = Select-String -LiteralPath (Join-Path $Path 'release') -Pattern '^JAVA_VERSION="(\d+)'
    if (-not $version) { return $false }
    $major = [int]$version.Matches[0].Groups[1].Value
    return $major -ge 17 -and $major -le 24
}
$jdk = $env:JAVA_HOME
if (-not (Test-CompatibleJdk $jdk)) {
    $jdk = $null
    $installedJdk = Get-ChildItem (Join-Path $env:USERPROFILE '.jdks') -Directory -ErrorAction SilentlyContinue |
        Where-Object { $_.Name -match '21' -and (Test-CompatibleJdk $_.FullName) } |
        Select-Object -First 1
    if ($installedJdk) { $jdk = $installedJdk.FullName }
}
if (-not $jdk) { $jdk = Join-Path $env:ProgramFiles 'Android\Android Studio\jbr' }
if (-not (Test-CompatibleJdk $jdk)) {
    throw 'Gradle 8.14.3 requires JDK 17-24. Install JDK 21 in Studio or set JAVA_HOME to JDK 21; JDK 25 is unsupported.'
}
if (-not (Test-Path (Join-Path $SdkPath 'platforms\android-36\android.jar'))) {
    throw 'Install Android SDK Platform 36 in Studio SDK Manager, or provide -SdkPath.'
}
if ($Variant -eq 'Release') {
    foreach ($key in 'ELOGBOOK_KEYSTORE','ELOGBOOK_STORE_PASSWORD','ELOGBOOK_KEY_ALIAS','ELOGBOOK_KEY_PASSWORD') {
        if (-not [Environment]::GetEnvironmentVariable($key)) { throw "Set $key privately before a release build." }
    }
}
$env:JAVA_HOME = $jdk
$env:ANDROID_HOME = $SdkPath
$env:ANDROID_SDK_ROOT = $SdkPath
$env:ANDROID_USER_HOME = Join-Path $privateDir 'android-user'
New-Item -ItemType Directory -Path $env:ANDROID_USER_HOME -Force | Out-Null
if ($Variant -eq 'Debug' -and -not $env:ELOGBOOK_DEBUG_KEYSTORE) {
    $keyDir = Join-Path $privateDir 'android-signing'
    New-Item -ItemType Directory -Path $keyDir -Force | Out-Null
    $privateKey = Join-Path $keyDir 'debug.keystore'
    $existingKey = Join-Path $env:USERPROFILE '.android\debug.keystore'
    if (-not (Test-Path $privateKey) -and (Test-Path $existingKey)) {
        Copy-Item -LiteralPath $existingKey -Destination $privateKey
    }
    $env:ELOGBOOK_DEBUG_KEYSTORE = $privateKey
}
$env:PATH = (Join-Path $jdk 'bin') + ';' + $env:PATH
$gradleHome = Join-Path $privateDir 'android-gradle'
$env:GRADLE_USER_HOME = $gradleHome
# Reuse the dependency cache read-only; all new downloads/output stay in the repo.
$sharedModules = Join-Path $env:USERPROFILE '.gradle\caches\modules-2'
if (Test-Path $sharedModules) { $env:GRADLE_RO_DEP_CACHE = Split-Path $sharedModules }
$gradleBin = Join-Path $projectDir 'gradlew.bat'
$cachedDist = Join-Path $env:USERPROFILE '.gradle\wrapper\dists\gradle-8.14.3-all'
if (Test-Path $cachedDist) {
    $cachedGradle = Get-ChildItem $cachedDist -Recurse -Filter gradle.bat -File | Select-Object -First 1
    if ($cachedGradle) { $gradleBin = $cachedGradle.FullName }
}
$arguments = @('-p', $projectDir, '--no-daemon', '--console=plain', '--init-script', (Join-Path $projectDir 'network.init.gradle'), "assemble$Variant")
if ($Offline) { $arguments += '--offline' }
& $gradleBin @arguments
if ($LASTEXITCODE -ne 0) { throw 'Android build failed. See Gradle output above.' }
$variantDir = $Variant.ToLowerInvariant()
$mergedManifest = Get-ChildItem (Join-Path $projectDir "app\build\intermediates\merged_manifests\$variantDir") -Recurse -Filter AndroidManifest.xml -File |
    Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $mergedManifest) { throw 'The built Android manifest is missing.' }
Assert-TwaManifest ([xml](Get-Content $mergedManifest.FullName -Raw))
$apk = Join-Path $projectDir "app\build\outputs\apk\$variantDir\app-$variantDir.apk"
if (-not (Test-Path $apk)) { throw 'A signed APK was not produced.' }
$buildTools = Get-ChildItem (Join-Path $SdkPath 'build-tools') -Directory |
    Where-Object { $_.Name -match '^\d+\.\d+\.\d+$' } |
    Sort-Object { [version]$_.Name } -Descending | Select-Object -First 1
$signer = Join-Path $buildTools.FullName 'apksigner.bat'
$certificate = & $signer verify --print-certs $apk
if ($LASTEXITCODE -ne 0) { throw 'APK signature verification failed.' }
$digestLine = $certificate | Where-Object { $_ -match '^Signer #1 certificate SHA-256 digest:' } | Select-Object -First 1
$digest = ($digestLine -replace '^.*digest:\s*', '').Trim()
if ($digest -notmatch '^[a-fA-F0-9]{64}$') { throw 'Could not extract the APK signing fingerprint.' }
$fingerprint = ([regex]::Matches($digest.ToUpperInvariant(), '..') | ForEach-Object { $_.Value }) -join ':'
$links = @(@{
    relation = @('delegate_permission/common.handle_all_urls')
    target = @{
        namespace = 'android_app'
        package_name = 'com.gothoslabs.elogbook.dev'
        sha256_cert_fingerprints = @($fingerprint)
    }
})
$releaseDir = Join-Path $privateDir 'releases'
New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
$outputApk = Join-Path $releaseDir "GOTHOS-Elogbook-live-$variantDir.apk"
Copy-Item -LiteralPath $apk -Destination $outputApk -Force
$utf8 = New-Object System.Text.UTF8Encoding($false)
$metadata = Get-Content (Join-Path (Split-Path $apk) 'output-metadata.json') -Raw | ConvertFrom-Json
$apkHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $outputApk).Hash
$buildInfo = @{
    applicationId = $metadata.applicationId
    versionCode = $metadata.elements[0].versionCode
    website = 'https://www.elogbookgothos.in'
    signingFingerprint = $fingerprint
    apkSha256 = $apkHash
}
[IO.File]::WriteAllText((Join-Path $releaseDir "GOTHOS-Elogbook-live-$variantDir.json"), (ConvertTo-Json $buildInfo) + "`n", $utf8)
[IO.File]::WriteAllText((Join-Path $releaseDir "GOTHOS-Elogbook-live-$variantDir.sha256"), $apkHash + '  ' + (Split-Path $outputApk -Leaf) + "`n", $utf8)
$linksJson = ConvertTo-Json -InputObject $links -Depth 8
[IO.File]::WriteAllText((Join-Path $releaseDir 'assetlinks.json'), $linksJson + "`n", $utf8)
if ($WriteAssetLinks) {
    $linksPath = Join-Path $repoDir 'artifacts\mockup-sandbox\public\.well-known\assetlinks.json'
    New-Item -ItemType Directory -Path (Split-Path $linksPath) -Force | Out-Null
    # Keep previous authorized signing certificates when adding a new build.
    if (Test-Path $linksPath) {
        $existing = Get-Content $linksPath -Raw | ConvertFrom-Json
        foreach ($entry in $existing) {
            if ($entry.target.package_name -eq 'com.gothoslabs.elogbook.dev') {
                $links[0].target.sha256_cert_fingerprints += @($entry.target.sha256_cert_fingerprints)
            }
        }
        $links[0].target.sha256_cert_fingerprints = @($links[0].target.sha256_cert_fingerprints | Sort-Object -Unique)
    }
    [IO.File]::WriteAllText($linksPath, (ConvertTo-Json -InputObject $links -Depth 8) + "`n", $utf8)
    Write-Host 'Prepared public/.well-known/assetlinks.json for deployment.'
}
Write-Host "Verified signed APK: $outputApk"
Write-Host "Public signing fingerprint: $fingerprint"
Write-Host 'Deploy the matching assetlinks.json before distributing this APK.'
