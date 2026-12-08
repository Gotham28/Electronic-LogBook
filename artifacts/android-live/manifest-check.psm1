function Assert-TwaManifest {
    param([Parameter(Mandatory=$true)][xml]$Manifest)
    $androidNs = 'http://schemas.android.com/apk/res/android'
    $ns = New-Object Xml.XmlNamespaceManager($Manifest.NameTable)
    $ns.AddNamespace('android', $androidNs)
    $manageClass = 'com.google.androidbrowserhelper.trusted.ManageDataLauncherActivity'
    $app = $Manifest.SelectSingleNode('/manifest/application')
    if (-not $app -or $app.GetAttribute('manageSpaceActivity', $androidNs) -ne $manageClass) {
        throw 'TWA application must declare the Browser Helper manageSpaceActivity.'
    }
    $manage = $app.SelectSingleNode("activity[@android:name='$manageClass']", $ns)
    if (-not $manage) {
        throw 'Required ManageDataLauncherActivity is missing; Browser Helper would crash at launch.'
    }
    if ($manage.GetAttribute('exported', $androidNs) -ne 'false') {
        throw 'Browser Helper settings activity must not be exported.'
    }
    $spaceUrl = $manage.SelectSingleNode("meta-data[@android:name='android.support.customtabs.trusted.MANAGE_SPACE_URL']", $ns)
    if (-not $spaceUrl -or $spaceUrl.GetAttribute('value', $androidNs) -ne 'https://www.elogbookgothos.in/') {
        throw 'Browser Helper settings activity must use the production website URL.'
    }
    $focus = $app.SelectSingleNode("activity[@android:name='com.google.androidbrowserhelper.trusted.FocusActivity']", $ns)
    if (-not $focus) { throw 'Browser Helper FocusActivity is missing.' }
    $launch = $app.SelectSingleNode("activity[@android:name='.LaunchActivity' or @android:name='com.gothoslabs.elogbook.dev.LaunchActivity']", $ns)
    if (-not $launch) { throw 'Live site launcher activity is missing.' }
    $launchUrl = $launch.SelectSingleNode("meta-data[@android:name='android.support.customtabs.trusted.DEFAULT_URL']", $ns)
    if (-not $launchUrl -or $launchUrl.GetAttribute('value', $androidNs) -ne 'https://www.elogbookgothos.in/') {
        throw 'Launcher must use the production website URL.'
    }
}
Export-ModuleMember -Function Assert-TwaManifest
