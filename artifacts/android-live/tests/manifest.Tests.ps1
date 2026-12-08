$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot '..\manifest-check.psm1') -Force
$path = Join-Path $PSScriptRoot '..\app\src\main\AndroidManifest.xml'
$text = Get-Content $path -Raw
$androidNs = 'http://schemas.android.com/apk/res/android'
$manageClass = 'com.google.androidbrowserhelper.trusted.ManageDataLauncherActivity'
$passed = 0
foreach ($scenario in 'complete','missing-component','missing-manage-link','exported-settings','wrong-settings-url','missing-focus','wrong-launch-url') {
    [xml]$manifest = $text
    $ns = New-Object Xml.XmlNamespaceManager($manifest.NameTable)
    $ns.AddNamespace('android', $androidNs)
    $app = $manifest.SelectSingleNode('/manifest/application')
    $activity = $app.SelectSingleNode("activity[@android:name='$manageClass']", $ns)
    switch ($scenario) {
        'missing-component' { $app.RemoveChild($activity) | Out-Null }
        'missing-manage-link' { $app.RemoveAttribute('manageSpaceActivity', $androidNs) }
        'exported-settings' { $activity.SetAttribute('exported', $androidNs, 'true') | Out-Null }
        'wrong-settings-url' { $activity.SelectSingleNode('meta-data').SetAttribute('value', $androidNs, 'http://localhost/') | Out-Null }
        'missing-focus' { $app.RemoveChild($app.SelectSingleNode("activity[@android:name='com.google.androidbrowserhelper.trusted.FocusActivity']", $ns)) | Out-Null }
        'wrong-launch-url' { $app.SelectSingleNode("activity[@android:name='.LaunchActivity']/meta-data[@android:name='android.support.customtabs.trusted.DEFAULT_URL']", $ns).SetAttribute('value', $androidNs, 'http://localhost/') | Out-Null }
    }
    $failed = $false
    try { Assert-TwaManifest $manifest } catch { $failed = $true }
    if (($scenario -eq 'complete' -and $failed) -or ($scenario -ne 'complete' -and -not $failed)) {
        throw "Incorrect manifest validation result: $scenario"
    }
    Write-Host "PASS $scenario"
    $passed++
}
Write-Host "$passed manifest regression checks passed."
