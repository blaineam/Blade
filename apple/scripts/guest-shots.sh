#!/bin/bash
# Captures the App Store screenshots (iPhone 6.9" and iPad 13") from the real app in the QA guest's simulators, never on the host Mac.
# Builds here (compile only), runs only StoreShotsUITests in the guest with TEST_RUNNER_BLADE_SHOTS=1, exports the kept attachments and
# copies them to appstore-shots/<device>/. Needs the Tart guest running (tart run soren27) and `npm run build:web` done.
set -euo pipefail
cd "$(dirname "$0")/.."
DD=/tmp/soren-dd-blade-shots
GUEST="${SOREN_VM_USER:-admin}@${SOREN_VM_HOST:-$(tart ip "${SOREN_VM_TART:-soren27}")}"
SSHO=(ssh -i "${SOREN_VM_KEY:-$HOME/.ssh/soren_vm_ed25519}" -o IdentitiesOnly=yes -o BatchMode=yes)
OUT="$PWD/appstore-shots"
if [ "${SUITE:-0}" = 1 ]; then   # the Miller Suite build, which is what the store ships (needs the private inputs, see project.suite.yml)
  A="$HOME/Documents/mine/Personal/Apps"
  MILLER_SUITE_PATH="${MILLER_SUITE_PATH:-$HOME/Worktrees/_shared-soren-sim/MillerSuite}" MILLER_SUITE_REGISTRY="$A/_private/miller-suite-registry.json" \
    MILLER_SUITE_ROOT_CERT="$A/Licensing/certs/AppleRootCA-G3.cer" Tools/gen-suite-project.sh >/dev/null
else xcodegen generate >/dev/null; fi
xcodebuild -project Blade.xcodeproj -scheme Blade -destination "generic/platform=iOS Simulator" -configuration Debug \
  -derivedDataPath "$DD" CODE_SIGNING_ALLOWED=NO build-for-testing >/tmp/blade-shots-bft.log 2>&1 || { tail -30 /tmp/blade-shots-bft.log; exit 1; }
if [ "${SUITE:-0}" = 1 ]; then [ "$(strings -a "$DD/Build/Products/Debug-iphonesimulator/Blade.app/Blade.debug.dylib" | grep -c BladeSuite)" -gt 0 ] || { echo "SUITE=1 but the build has no Suite layer"; exit 1; }; fi
"${SSHO[@]}" "$GUEST" "mkdir -p $DD/Build"
rsync -a --delete -e "${SSHO[*]}" "$DD/Build/Products" "$GUEST:$DD/Build/"
mkdir -p "$OUT"
for spec in "iphone-6.9|Blade Shots iPhone 17 Pro Max|iPhone-17-Pro-Max" "ipad-13|Blade Shots iPad Pro 13|iPad-Pro-13-inch-M5-16GB"; do
  IFS='|' read -r dir name type <<<"$spec"
  rm -rf "$OUT/$dir"; mkdir -p "$OUT/$dir"
  "${SSHO[@]}" "$GUEST" "UDID=\$(xcrun simctl list devices available | grep -F '$name (' | head -1 | sed -E 's/.*\\(([0-9A-F-]{36})\\).*/\\1/'); \
    [ -n \"\$UDID\" ] || UDID=\$(xcrun simctl create '$name' com.apple.CoreSimulator.SimDeviceType.$type com.apple.CoreSimulator.SimRuntime.iOS-27-2); \
    xcrun simctl boot \$UDID 2>/dev/null; xcrun simctl bootstatus \$UDID -b >/dev/null 2>&1; \
    xcrun simctl status_bar \$UDID override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3 >/dev/null 2>&1; \
    cd $DD && rm -rf shots.xcresult shots-$dir && TEST_RUNNER_BLADE_SHOTS=1 xcodebuild test-without-building -xctestrun \$(ls $DD/Build/Products/*.xctestrun | head -1) \
    -destination \"platform=iOS Simulator,id=\$UDID\" -only-testing:BladeUITests/StoreShotsUITests -resultBundlePath $DD/shots.xcresult 2>&1 | tail -5; \
    xcrun xcresulttool export attachments --path $DD/shots.xcresult --output-path $DD/shots-$dir >/dev/null 2>&1; xcrun simctl shutdown \$UDID" || true
  rsync -a -e "${SSHO[*]}" "$GUEST:$DD/shots-$dir/" "$OUT/$dir/"
  echo "== $dir: $(ls "$OUT/$dir" | wc -l | tr -d ' ') files"
done
