// Blade QA: unit tests, the production build, the Playwright e2e suite, and a Hank browser smoke
// (the built site served locally and opened in Chrome through Hank, which queues browser use).
export default {
  name: 'Blade',
  // GitHub's Macs run the same suites (.github/pipeline.json); `soren pull` brings the results to the QA page.
  github: { repo: 'blaineam/Blade', workflow: 'pipeline.yml' },
  suites: {
    unit: { type: 'cmd', cmd: 'npm', args: ['test'], description: 'node --test over test/*.test.mjs', tags: ['regression'] },
    build: { type: 'cmd', cmd: 'npm', args: ['run', 'build'], description: 'static build of every tool page', tags: ['regression'] },
    e2e: { type: 'cmd', cmd: 'npx', args: ['playwright', 'test', '--project=chromium'], lease: 'web', description: 'Playwright in Chrome: shell, tools, files, SEO', tags: ['regression'] },
    // WebKit's WebAssembly-heavy specs time out when the Mac is loaded; CI runs one job per engine. Informational here.
    'e2e-webkit': { type: 'cmd', cmd: 'npx', args: ['playwright', 'test', '--project=webkit'], lease: 'web', description: 'Playwright in WebKit (Safari engine)', tags: ['cross-browser'] },
    'e2e-firefox': { type: 'cmd', cmd: 'sh', args: ['-c', 'ls "$HOME/Library/Caches/ms-playwright" | grep -q firefox || { echo "soren-skip: Playwright Firefox is not installed (npx playwright install firefox)"; exit 0; }; exec npx playwright test --project=firefox'], lease: 'web', description: 'Playwright in Firefox', tags: ['cross-browser'] },
    'apple-web': { type: 'cmd', cmd: 'npm', args: ['run', 'build:web'], description: 'the site built for the Apple shell (apple/build/web, no posters, served from /)', tags: ['apple'] },
    'apple-unit': { type: 'cmd', cmd: 'swift', args: ['test', '--package-path', 'apple/BladeKit'], description: 'BladeKit: bundle resolver, MIME types, bridge protocol and dispatcher', tags: ['regression', 'apple'] },
    'apple-build-macos': { type: 'cmd', cmd: 'sh', args: ['-c', 'cd apple && xcodegen generate >/dev/null && xcodebuild -project Blade.xcodeproj -scheme Blade -destination generic/platform=macOS -derivedDataPath DerivedData CODE_SIGNING_ALLOWED=NO build'], description: 'macOS build, warnings as errors (needs apple-web first)', tags: ['regression', 'apple'] },
    'apple-build-ios': { type: 'cmd', cmd: 'sh', args: ['-c', 'cd apple && xcodegen generate >/dev/null && xcodebuild -project Blade.xcodeproj -scheme Blade -destination generic/platform=iOS -derivedDataPath DerivedData CODE_SIGNING_ALLOWED=NO build'], description: 'iOS build (device SDK, no simulator), warnings as errors (needs apple-web first)', tags: ['regression', 'apple'] },
    'apple-ui-macos': {
      type: 'xcodebuild-test', platform: 'macos', project: 'apple/Blade.xcodeproj', scheme: 'Blade', xcodegen: true,
      destination: 'platform=macOS', extraArgs: ['CODE_SIGNING_ALLOWED=YES', 'CODE_SIGN_IDENTITY=-', '-parallel-testing-enabled', 'NO'],
      vm: true, description: 'macOS app in the QA guest (StoreKit purchase/refund/restore on the test product, then UI): bundle loads, free tool opens, Pro tool shows the paywall when locked and opens when unlocked', tags: ['regression', 'apple', 'ui'],
    },
    // Not in the default set: captures the Mac App Store screenshots from the real app in the guest. Turn it on with
    // `defaults write -g BladeShots -bool true` in the guest first (and delete the key after); the pictures are kept attachments.
    'apple-shots-macos': {
      type: 'xcodebuild-test', platform: 'macos', project: 'apple/Blade.xcodeproj', scheme: 'Blade', xcodegen: true,
      destination: 'platform=macOS', extraArgs: ['CODE_SIGNING_ALLOWED=YES', 'CODE_SIGN_IDENTITY=-', '-parallel-testing-enabled', 'NO', '-only-testing:BladeUITests/StoreShotsUITests'],
      vm: true, description: 'macOS App Store screenshots in the QA guest (needs the BladeShots default set in the guest)', tags: ['apple'],
    },
    'apple-ios': {
      buildGroup: 'apple-ios',
      type: 'xcodebuild-test', platform: 'ios', project: 'apple/Blade.xcodeproj', scheme: 'Blade', xcodegen: true,
      destination: 'platform=iOS Simulator,name=iPhone 17 Pro', signing: { team: '8ZVSPZYSVF' },
      warmup: ['BladeTests/StoreEntitlementsTests/testAnExpiredSubscriptionLocksProAgain'],   // a new machine's first purchase can hang
      extraArgs: ['-only-testing:BladeTests', '-parallel-testing-enabled', 'NO'], description: 'the app on an iPhone simulator: purchases, Siri and Shortcuts, native tools (needs apple-web first)', tags: ['apple'],
    },
    'apple-ios-ui': {
      buildGroup: 'apple-ios',
      type: 'xcodebuild-test', platform: 'ios', project: 'apple/Blade.xcodeproj', scheme: 'Blade', xcodegen: true,
      destination: 'platform=iOS Simulator,name=iPhone 17 Pro', signing: { team: '8ZVSPZYSVF' },
      extraArgs: ['-only-testing:BladeUITests', '-parallel-testing-enabled', 'NO'], description: 'the app on an iPhone simulator, driven like a person would (needs apple-web first)', tags: ['apple', 'ui'],
    },
    // On a simulator: text recognition reads nothing on a virtual Mac, and every test has to run.
    'apple-kit-ios': { type: 'xcodebuild-test', platform: 'ios', cwd: 'apple/BladeKit', scheme: 'BladeKit', destination: 'platform=iOS Simulator,name=iPhone 17 Pro', description: 'BladeKit, as in apple-unit, on an iPhone simulator', tags: ['apple'] },
    'apple-suite-entitlements': { type: 'cmd', cmd: 'apple/scripts/check-suite-entitlements.sh', description: 'the Suite project signs with the iCloud container entitlement and sets the CloudKit flag (a Suite build without it crashed at launch)', tags: ['regression', 'apple'] },
    'apple-ui-ios': { type: 'cmd', cmd: 'apple/scripts/guest-ios.sh', description: 'iOS unit (StoreKit test product) and UI tests in the QA guest simulator (Soren guest mode is macOS-only, so this script drives the guest)', tags: ['regression', 'apple', 'ui'] },
    // Android (android/): one Gradle build at a time on this Mac, no daemon. There is no emulator suite on the host: emulator and UI
    // tests (android/app/src/androidTest) run only in the QA environment, never on the owner's Mac.
    'android-web': { type: 'cmd', cmd: 'npm', args: ['run', 'build:web:android'], description: 'the site built for the Android shell (android/build/assets/web)', tags: ['android'] },
    'android-unit': { type: 'cmd', cmd: 'sh', args: ['-c', 'cd android && ANDROID_HOME=/opt/homebrew/share/android-commandlinetools ./gradlew --no-daemon --max-workers=2 -Pkotlin.compiler.execution.strategy=in-process -Dorg.gradle.jvmargs=-Xmx2g -Dorg.gradle.java.installations.paths=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home :core:test'], description: 'android/core JVM tests: licence keys, revocations, bundle paths, bridge protocol', tags: ['regression', 'android'] },
    'android-build': { type: 'cmd', cmd: 'sh', args: ['-c', 'cd android && ANDROID_HOME=/opt/homebrew/share/android-commandlinetools ./gradlew --no-daemon --max-workers=2 -Pkotlin.compiler.execution.strategy=in-process -Dorg.gradle.jvmargs=-Xmx2g -Dorg.gradle.java.installations.paths=/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home :app:lintDirectDebug :app:assembleDirectDebug :app:assembleDirectRelease :app:assembleDirectDebugAndroidTest'], description: 'lint (warnings are errors), debug and release APKs, instrumented tests compile (needs android-web first)', tags: ['regression', 'android'] },
    // Emulator UI tests run ONLY on the NAS (never the host Mac): android/scripts/nas-emulator.sh boots a KVM container with no network,
    // 4 CPUs and 6 GB, takes a NAS-side lock (one lane), runs the androidTest suite and removes the container. Needs android-build first.
    'android-ui': { type: 'cmd', cmd: 'sh', args: ['-c', 'cd android && for a in blade_api33 haven_phone blade_api26; do ./scripts/nas-emulator.sh $a || exit 1; done'], timeoutSecs: 3600, description: 'Android UI tests on the NAS emulator: Android 13, Android 15 (current WebView) and Android 8 (old WebView must fail closed)', tags: ['android'] },
    // Not in the default set: on the 1.5 GB profile the last test has wedged twice (see docs/NATIVE.md); run it by hand until understood.
    'android-ui-lowram': { type: 'cmd', cmd: 'sh', args: ['-c', 'cd android && ./scripts/nas-emulator.sh blade_lowram'], timeoutSecs: 2400, description: 'Android UI tests on a 1.5 GB RAM profile (NAS emulator), known to hang', tags: ['android'] },
    'hank-web': {
      tags: ['regression'], type: 'hank', flow: 'qa/home.flow.json', out: 'soren-artifacts/hank-web', lease: 'web',
      description: 'built site opened in Chrome via Hank: home renders, search page loads, screenshots kept',
      serve: { cmd: 'node', args: ['build/serve.mjs'], url: 'http://127.0.0.1:{port}', ready: '/tools/blade/' },
    },
  },
  // Every Android suite that is reliable is part of the gate. 'android-ui-lowram' is left out on purpose: it is known to hang (see its note above).
  release: { requireGreen: ['unit', 'build', 'e2e', 'hank-web', 'apple-suite-entitlements', 'android-web', 'android-unit', 'android-build', 'android-ui'] },
};
