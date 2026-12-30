# Android download page: which file to pick

Translations of the public text (without the build notes below) are in `docs/download-text/<language>.md`, one file for each of the nine languages.

Text for the page that serves the sideloaded Android app (package `com.wemiller.blade.direct`, "Blade: Web Tools"). There is one file for each kind of phone, so each is small
(about 48 to 53 MB) instead of one large file for all of them. No prices and no store wording belong on this page.

## What to show

**Pick the file for your phone**

| File | Use it on |
|---|---|
| `Blade-arm64-v8a.apk` | Almost every Android phone and tablet made since about 2017. **If you are not sure, choose this one.** |
| `Blade-armeabi-v7a.apk` | Older or low-cost 32-bit phones and tablets. Choose it if the first file says the app is not compatible with your device. |
| `Blade-x86_64.apk` | Chromebooks and Android emulators on a 64-bit PC. Not phones. |
| `Blade-x86.apk` | Old 32-bit Intel devices and emulators. Not phones. |

Installing the wrong one is harmless: Android refuses it with "app not compatible", and you can try another file.

**After you download:** open the file, allow your browser or files app to install apps when Android asks, and tap Install. The app needs about 100 MB of free space (the
download plus the components it unpacks when it installs). It works fully offline once installed.

## How the files are built (for whoever publishes them)

- `./gradlew :app:assembleDirectRelease` writes one unsigned APK per ABI into `android/app/build/outputs/apk/direct/release/`:
  `app-direct-arm64-v8a-release-unsigned.apk`, `…armeabi-v7a…`, `…x86_64…`, `…x86…`. Sign each with the production key, then publish them under the names above.
- The Android workflow on GitHub builds the same four unsigned files and keeps them for 7 days as the artifact `blade-android-UNSIGNED`. It never signs or publishes.
- Release builds are split only when a task name contains "Release". Debug builds stay one universal APK, because CI, the emulator suites and the Soren runs install a single file.
  Pass `-PbladeUniversal=true` to also write a universal release APK; that file is for CI and testing only, it is large (about 100 MB), and it is not the release artifact.
- The native libraries (ONNX Runtime, Tesseract) are stored compressed (`useLegacyPackaging`), which is what keeps each download near 50 MB; Android unpacks them at install.
- Each file has its own `versionCode`: `base * 10 + offset`, where `base` is `bladeVersionCode` in `android/release.properties` (or `-PbladeVersionCode`) and the offset is armeabi-v7a 1, x86 2, x86_64 3, arm64-v8a 4 (the CI-only universal file is 0). A higher base always gives a higher code for every file, and arm64 wins when several files fit a device. Build base 7 gives 71, 72, 73 and 74. Publishers must use these codes as they are and add no offset of their own.
- Measured on 2026-12-15 (unsigned): arm64-v8a 49.5 MB, armeabi-v7a 47.9 MB, x86 52.1 MB, x86_64 52.5 MB. Installing the x86_64 file on an Android 13 emulator took 9.3 to 10.4 s,
  against 11.6 to 15.5 s for the earlier 212 MB universal file that stored its libraries uncompressed.
