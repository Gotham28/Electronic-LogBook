# GOTHOS Elogbook live Android app

The project in `artifacts/android-live` is a Trusted Web Activity (TWA), implemented
with Google's Android Browser Helper. It opens **https://www.elogbookgothos.in/**.
There is no Vite build, localhost URL, copied React bundle, demo-mode setting or
separate API base inside the APK. The website supplies its mobile UI and API calls.
The old `artifacts/mockup-sandbox/android` directory is an ignored local Capacitor
export and is not the project to open or distribute.

## Everyday updates

After an approved change reaches `main` and the production website successfully
deploys, installed apps load that website version on their next full-page load
or reload. Switching screens inside the already-loaded React app or merely
resuming its browser task can keep the current page in memory. An already-open
page is not forcibly replaced mid-task.
This depends on the hosting service actually deploying `main`; merely pushing
Git commits does not publish a website. No extra APK work is needed for ordinary
UI, forms, validation or backend changes.

An APK update is needed for native wrapper changes, signing changes, domain
changes, the launcher icon/name, permissions and required Android platform updates.
The local owl intro is native wrapper code: the owl arrives from below, the name
fades in after landing, and then stays fully visible for about 2 seconds. The
previous intro atlas was recovered read-only from the existing work stash.
Routine website changes do not change that native intro.

## Build the APK (Windows PowerShell)

Run from the repository root. Install Android SDK Platform 36 and build tools
through Android Studio's SDK Manager. Use **JDK 21** (Gradle 8.14.3 does not support
the JDK 25 bundled with some newer Android Studio installations).

```powershell
cd C:\Users\user\Downloads\Electronic-LogBook
.\artifacts\android-live\build.ps1
```

The script uses `JAVA_HOME`, or discovers a JDK 21 under the user's `.jdks` directory.
If necessary set `JAVA_HOME` to your local JDK 21 directory before the command.
The default SDK directory is `%USERPROFILE%\AppData\Local\Android\Sdk`; pass
`-SdkPath` for another installation. Build output and new Gradle caches stay in
the ignored `.local` directory or project `build` directories. Android Studio can
also open `artifacts/android-live`; select JDK 21 under Gradle settings.
The helper privately copies the existing test keystore from the user's `.android`
directory into `.local/android-signing` so Gradle does not need to write outside
the checkout. It never changes the original key or prints its contents. Preserve
that private copy if future test APK updates are built from another computer.

Output: `.local/releases/GOTHOS-Elogbook-live-debug.apk`. This is a **debug-signed
test APK**, matching the type of APK already shared. It keeps package
`com.gothoslabs.elogbook.dev` and uses version code 4, version name `1.1.2-live`.
This includes the native startup fix; people with versions 1-3 can install it as
an update when the signing key matches. A debug key
differs between computers; another developer's debug APK may not update an
existing installation and will not be trusted by the website unless its signing
certificate has been deliberately authorized there.

Never commit signing keys or passwords. Release builds use these private process
environment variables: `ELOGBOOK_KEYSTORE` (absolute path), `ELOGBOOK_STORE_PASSWORD`,
`ELOGBOOK_KEY_ALIAS`, `ELOGBOOK_KEY_PASSWORD`. Run `build.ps1 -Variant Release` only
after setting them securely. A different signing certificate normally requires
uninstalling the old test app; for Play use a separately planned release identity
and Play App Signing. Website verification must authorize the **app signing**
certificate distributed by Play, not just its upload certificate.

## One-time website deployment

The public verification file is `artifacts/mockup-sandbox/public/.well-known/assetlinks.json`.
It is generated from the signed APK's actual public certificate. The website must
publish it as JSON at the exact URL below, with HTTP 200 and no redirect or login:

`https://www.elogbookgothos.in/.well-known/assetlinks.json`

When deliberately preparing another signing certificate, run:

```powershell
.\artifacts\android-live\build.ps1 -WriteAssetLinks
# Or -Variant Release -WriteAssetLinks for the release signing identity.
```

This adds that certificate to the prepared website file while retaining previously
authorized certificates. Review the resulting file; do not authorize arbitrary
developer debug keys in production. The fingerprint is public, the keystore is not.

Commit the TWA project, website manifest/icons, verification file, Vercel config,
this guide and `.gitignore`. Merge through the normal workflow to `main` and wait
for production deployment.

For this checkout, create a feature branch and stage only these files:

```powershell
git switch -c feat/android-live-site
git add -- .gitignore artifacts/android-live artifacts/mockup-sandbox/index.html artifacts/mockup-sandbox/vercel.json artifacts/mockup-sandbox/public/site.webmanifest artifacts/mockup-sandbox/public/favicon-512x512.png artifacts/mockup-sandbox/public/.well-known/assetlinks.json docs/ANDROID_LIVE_APP.md
git diff --cached --stat
git commit -m "Add Android app that opens the live Elogbook website"
git push -u origin HEAD
```

Create a PR from this branch into `main`, merge it through your usual review flow,
and wait for the website deployment. Check the deployed files with:

```powershell
.\artifacts\android-live\verify-live.ps1
```

This checks the live manifest and compares the deployed signing fingerprints with
both the prepared file and the particular APK being shared. The helper creates
a JSON sidecar and SHA-256 checksum beside each signed APK; the deployment check
rejects a changed APK, missing build metadata, a different signing key, HTML
fallbacks, non-200 responses and redirects. Use `-Variant Release` to check a
release build, or `-ApkPath` when the APK and its matching JSON sidecar are moved
together. Vercel configuration explicitly serves the manifest and
verification JSON ahead of the SPA fallback, and revalidates the launch HTML.
There is no service worker that pins an old web bundle or caches medical records.

Do not distribute an unverified build as a finished full-screen app. Before the
Digital Asset Links file is live and recognized by the browser, Android Browser
Helper falls back to a Custom Tab with browser controls. Verification can be cached
by the browser; a previous failure may take time to clear after deployment.

## Phone check and distribution

After deployment checks pass, copy the signed APK to a phone and install it over
the old app. Keep the same signing certificate; do not uninstall first. Old local
WebView sessions are not migrated to the browser's website storage, so signing in
again may be necessary. Server-side records remain on the server.

Check the intro, lack of address bar on the verified domain, login for each role,
voice microphone permission, file/image selection, PDF download and Android Back.
External payment/login/help domains may show browser controls because they are
not owned/verified by this app. TWA web features use browser permissions and APIs,
not Capacitor plugins. This is an online app: a working network and a compatible
up-to-date browser such as Chrome are required.

If USB debugging is enabled, installation can also use `adb install -r` followed by
the APK path. A connected phone and Android Studio are not required just to build
or distribute the APK. Share the APK after this one-time phone check. Recipients
install it once; ordinary website deployments then need no APK reinstall.

## Repeatable checks

The deployment-gate regression suite uses isolated HTTP fixtures and temporary
files in `.local/android-verification-tests`; it does not alter public files or
connect to user accounts:

```powershell
.\artifacts\android-live\tests\verify-live.Tests.ps1
.\artifacts\android-live\tests\manifest.Tests.ps1
```

These fixture checks are distinct from the real production check in
`verify-live.ps1`. The build helper checks JDK compatibility before invoking
Gradle; JDK 25 is rejected in favor of an installed JDK 21 when available.

The build helper checks the source and compiled merged manifest for required
Browser Helper components. In particular, `ManageDataLauncherActivity`, its
production `MANAGE_SPACE_URL`, and the application's `manageSpaceActivity`
declaration are required. Browser Helper updates that component during launch;
omitting it caused the version-3 app to crash on the first physical phone test.
The manifest regression suite includes removing the component to ensure the
build check rejects that configuration before another APK is distributed.

## References

- https://developer.android.com/develop/ui/views/layout/webapps/guide-trusted-web-activities-version2
- https://github.com/GoogleChrome/android-browser-helper
- https://developer.chrome.com/docs/android/trusted-web-activity/android-for-web-devs
