# Regression checks for the deployment gate. HTTP responses are fixtures here;
# verify-live.ps1 itself performs the separate real-production check.
$ErrorActionPreference = 'Stop'
$repoDir = (Resolve-Path (Join-Path $PSScriptRoot '..\..\..')).Path
$subject = Join-Path $PSScriptRoot '..\verify-live.ps1'
$fixtureDir = Join-Path $repoDir '.local\android-verification-tests'
New-Item -ItemType Directory -Path $fixtureDir -Force | Out-Null
$fixtureApk = Join-Path $fixtureDir 'fixture.apk'
$sourceLinks = Get-Content (Join-Path $repoDir 'artifacts\mockup-sandbox\public\.well-known\assetlinks.json') -Raw | ConvertFrom-Json
$fingerprint = @($sourceLinks.target.sha256_cert_fingerprints)[0]
if (-not $fingerprint) { throw 'Prepared signing fingerprint missing.' }
$passed = 0

function Test-DeploymentGate([string]$Scenario, [string]$ExpectedError = '') {
    [IO.File]::WriteAllText($fixtureApk, 'Test fixture, not an Android binary.')
    $metadata = @{
        applicationId = 'com.gothoslabs.elogbook.dev'
        website = 'https://www.elogbookgothos.in'
        signingFingerprint = $fingerprint
        apkSha256 = (Get-FileHash $fixtureApk -Algorithm SHA256).Hash
    }
    if ($Scenario -eq 'different-key') { $metadata.signingFingerprint = ((1..32 | ForEach-Object { 'AA' }) -join ':') }
    if ($Scenario -eq 'wrong-app-id') { $metadata.applicationId = 'other.app' }
    if ($Scenario -eq 'invalid-fingerprint') { $metadata.signingFingerprint = 'not-a-fingerprint' }
    $infoPath = [IO.Path]::ChangeExtension($fixtureApk, '.json')
    [IO.File]::WriteAllText($infoPath, (ConvertTo-Json $metadata))
    if ($Scenario -eq 'missing-metadata') { [IO.File]::Delete($infoPath) }
    if ($Scenario -eq 'tampered-apk') { [IO.File]::WriteAllText($fixtureApk, 'Changed after signing verification.') }
    $requests = New-Object 'System.Collections.Generic.List[string]'
    function Invoke-WebRequest {
        param([switch]$UseBasicParsing, [string]$Uri, [int]$MaximumRedirection, [int]$TimeoutSec)
        if ($MaximumRedirection -ne 0 -or $TimeoutSec -ne 30) { throw 'Unsafe HTTP verification settings.' }
        $requests.Add($Uri)
        if ($Scenario -eq 'network-failure') { throw 'Fixture network failure.' }
        $status = 200
        if ($Scenario -eq 'non-200') { $status = 202 }
        if ($Uri -eq 'https://www.elogbookgothos.in/site.webmanifest') {
            $mime = 'application/manifest+json'
            $manifest = @{ start_url='/'; scope='/'; display='standalone' }
            if ($Scenario -eq 'wrong-scope') { $manifest.scope = '/demo/' }
            if ($Scenario -eq 'wrong-display') { $manifest.display = 'browser' }
            $content = ConvertTo-Json $manifest
            if ($Scenario -eq 'html-manifest') { $mime='text/html'; $content='<!DOCTYPE html>' }
            if ($Scenario -eq 'invalid-json') { $content='{ invalid' }
        } elseif ($Uri -eq 'https://www.elogbookgothos.in/.well-known/assetlinks.json') {
            $mime='application/json'
            $entry = @{
                relation=@('delegate_permission/common.handle_all_urls')
                target=@{namespace='android_app'; package_name='com.gothoslabs.elogbook.dev'; sha256_cert_fingerprints=@($fingerprint)}
            }
            if ($Scenario -eq 'wrong-package') { $entry.target.package_name='other.app' }
            if ($Scenario -eq 'wrong-relation') { $entry.relation=@('other-relation') }
            if ($Scenario -eq 'wrong-live-key') { $entry.target.sha256_cert_fingerprints=@('BB') }
            $content=ConvertTo-Json -InputObject @($entry) -Depth 8
            if ($Scenario -eq 'empty-links') { $content='[]' }
            if ($Scenario -eq 'html-links') { $mime='text/html'; $content='<!DOCTYPE html>' }
        } else { throw "Unexpected verification request: $Uri" }
        if ($Scenario -eq 'byte-response') { $content=[Text.Encoding]::UTF8.GetBytes($content) }
        return [pscustomobject]@{StatusCode=$status; Headers=@{'Content-Type'=$mime}; Content=$content}
    }
    $caught = ''
    $site='https://www.elogbookgothos.in'
    if ($Scenario -eq 'wrong-domain') { $site='https://example.invalid' }
    try { & $subject -ApkPath $fixtureApk -Site $site | Out-Null } catch { $caught=$_.Exception.Message }
    if ($ExpectedError) {
        if ($caught -notlike "*$ExpectedError*") { throw "$Scenario expected '$ExpectedError'; received '$caught'." }
    } elseif ($caught) { throw "$Scenario unexpectedly failed: $caught" }
    elseif ($requests.Count -ne 2) { throw "$Scenario did not check both production URLs." }
    Write-Host "PASS $Scenario"
    $script:passed++
}

Test-DeploymentGate 'matching-build'
Test-DeploymentGate 'byte-response'
Test-DeploymentGate 'tampered-apk' 'APK has changed'
Test-DeploymentGate 'different-key' 'prepared Asset Links file does not authorize'
Test-DeploymentGate 'wrong-app-id' 'Invalid signed-build metadata'
Test-DeploymentGate 'missing-metadata' 'signed-build metadata is required'
Test-DeploymentGate 'wrong-domain' 'configured for https://www.elogbookgothos.in'
Test-DeploymentGate 'invalid-fingerprint' 'Invalid signed-build metadata'
Test-DeploymentGate 'html-manifest' 'non-JSON content type'
Test-DeploymentGate 'html-links' 'not an HTML fallback'
Test-DeploymentGate 'non-200' 'requires HTTP 200'
Test-DeploymentGate 'wrong-scope' 'Unexpected website manifest'
Test-DeploymentGate 'wrong-display' 'Unexpected website manifest'
Test-DeploymentGate 'wrong-package' 'does not authorize this Android package'
Test-DeploymentGate 'wrong-relation' 'does not authorize this Android package'
Test-DeploymentGate 'wrong-live-key' 'does not authorize the signing certificate'
Test-DeploymentGate 'empty-links' 'does not authorize this Android package'
Test-DeploymentGate 'network-failure' 'Fixture network failure'
# JSON parser error wording differs across PowerShell versions.
Test-DeploymentGate 'invalid-json' 'invalid'

$tokens=$null; $parseErrors=$null
$ast=[Management.Automation.Language.Parser]::ParseFile((Join-Path $PSScriptRoot '..\build.ps1'),[ref]$tokens,[ref]$parseErrors)
if ($parseErrors.Count) { throw 'Build helper does not parse.' }
$jdkFunction=$ast.Find({param($node) $node -is [Management.Automation.Language.FunctionDefinitionAst] -and $node.Name -eq 'Test-CompatibleJdk'},$true)
. ([scriptblock]::Create($jdkFunction.Extent.Text))
foreach ($major in 16,17,21,24,25) {
    $jdk=Join-Path $fixtureDir "jdk-$major"
    New-Item -ItemType Directory -Path (Join-Path $jdk 'bin') -Force | Out-Null
    [IO.File]::WriteAllText((Join-Path $jdk 'bin\java.exe'), '')
    [IO.File]::WriteAllText((Join-Path $jdk 'release'), ('JAVA_VERSION="' + $major + '.0.1"'))
    $expected=$major -ge 17 -and $major -le 24
    if ((Test-CompatibleJdk $jdk) -ne $expected) { throw "Incorrect JDK compatibility decision: $major" }
    Write-Host "PASS JDK $major compatibility"
    $passed++
}
if (Test-CompatibleJdk (Join-Path $fixtureDir 'missing-jdk')) { throw 'Missing JDK was accepted.' }
$passed++
Write-Host "$passed regression checks passed. HTTP fixtures do not prove the production deployment is ready."
