param(
    [string]$Site = 'https://www.elogbookgothos.in',
    [ValidateSet('Debug', 'Release')][string]$Variant = 'Debug',
    [string]$ApkPath
)
$ErrorActionPreference = 'Stop'
$expectedOrigin = 'https://www.elogbookgothos.in'
if ($Site.TrimEnd('/') -ne $expectedOrigin) { throw "This APK is configured for $expectedOrigin." }
$repoDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
if (-not $ApkPath) {
    $ApkPath = Join-Path $repoDir ('.local\releases\GOTHOS-Elogbook-live-' + $Variant.ToLowerInvariant() + '.apk')
}
$infoPath = [IO.Path]::ChangeExtension($ApkPath, '.json')
if (-not (Test-Path $ApkPath) -or -not (Test-Path $infoPath)) {
    throw 'Build this APK with build.ps1 first; its signed-build metadata is required for verification.'
}
$info = Get-Content $infoPath -Raw | ConvertFrom-Json
if ($info.applicationId -ne 'com.gothoslabs.elogbook.dev' -or $info.website -ne $expectedOrigin -or
        $info.signingFingerprint -notmatch '^([A-F0-9]{2}:){31}[A-F0-9]{2}$' -or
        $info.apkSha256 -notmatch '^[A-F0-9]{64}$') { throw 'Invalid signed-build metadata.' }
if ((Get-FileHash -Algorithm SHA256 -LiteralPath $ApkPath).Hash -ne $info.apkSha256) {
    throw 'The APK has changed since its signature was verified. Rebuild it before distribution.'
}
function Read-ResponseJson($Response) {
    if ([int]$Response.StatusCode -ne 200) { throw 'Website verification requires HTTP 200.' }
    $body = $Response.Content
    if ($body -is [byte[]]) { $body = [Text.Encoding]::UTF8.GetString($body) }
    try { return $body | ConvertFrom-Json } catch { throw 'Website returned invalid JSON.' }
}
$manifestResponse = Invoke-WebRequest -UseBasicParsing -Uri "$expectedOrigin/site.webmanifest" -MaximumRedirection 0 -TimeoutSec 30
if ($manifestResponse.Headers['Content-Type'] -notmatch 'json|manifest') { throw 'Manifest URL returned a non-JSON content type.' }
$manifest = Read-ResponseJson $manifestResponse
if ($manifest.start_url -ne '/' -or $manifest.scope -ne '/' -or $manifest.display -ne 'standalone') {
    throw 'Unexpected website manifest scope, start URL or display mode.'
}
$response = Invoke-WebRequest -UseBasicParsing -Uri "$expectedOrigin/.well-known/assetlinks.json" -MaximumRedirection 0 -TimeoutSec 30
if ($response.Headers['Content-Type'] -notmatch 'application/json') { throw 'assetlinks.json must be served as application/json, not an HTML fallback.' }
$deployed = Read-ResponseJson $response
$localPath = Join-Path $PSScriptRoot '..\mockup-sandbox\public\.well-known\assetlinks.json'
$local = Get-Content $localPath -Raw | ConvertFrom-Json
$wanted = @($local | Where-Object { $_.target.package_name -eq 'com.gothoslabs.elogbook.dev' })
if (-not $wanted.Count -or $wanted.target.sha256_cert_fingerprints -notcontains $info.signingFingerprint) {
    throw 'The prepared Asset Links file does not authorize the APK you are sharing. Use the original signing key or deliberately prepare and deploy the new certificate.'
}
$actual = @($deployed | Where-Object {
    $_.target.package_name -eq 'com.gothoslabs.elogbook.dev' -and
    $_.target.namespace -eq 'android_app' -and
    $_.relation -contains 'delegate_permission/common.handle_all_urls'
})
if (-not $actual.Count) { throw 'The deployed file does not authorize this Android package.' }
if ($actual.target.sha256_cert_fingerprints -notcontains $info.signingFingerprint) {
    throw 'The live website does not authorize the signing certificate of this APK.'
}
foreach ($fingerprint in $wanted.target.sha256_cert_fingerprints) {
    if ($actual.target.sha256_cert_fingerprints -notcontains $fingerprint) { throw 'The deployed file is missing a signing fingerprint from the prepared file.' }
}
Write-Host 'Live manifest and Digital Asset Links match this app.'
Write-Host 'Phone verification remains necessary: no address bar, login, voice, uploads, PDF downloads and Back.'
