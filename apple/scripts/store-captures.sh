#!/usr/bin/env bash
# The raw App Store screenshots on a CI Mac: StoreShotsUITests in a simulator, its kept attachments as
# apple/appstore-shots/<device>/NN-<scene>.png. (scripts/guest-shots.sh does the same in the QA guest at home.)
#   apple/scripts/store-captures.sh iphone|ipad
set -euo pipefail
cd "$(dirname "$0")/../.."
leg="${1:?iphone or ipad}"; dd="${TMPDIR:-/tmp}/blade-shots"; log="${SHOTS_LOG:-$dd.log}"
name="iPhone 17 Pro Max"; key=iphone-6.9; [ "$leg" = ipad ] && { name="iPad Pro 13-inch (M5)"; key=ipad-13; }
udid="$(xcrun simctl list devices available -j | python3 -I -c 'import json,sys
d = json.load(sys.stdin)["devices"]
v = lambda r: [int(n) for n in r.rsplit("iOS-", 1)[-1].split("-")]
print([x["udid"] for r in sorted((r for r in d if "iOS-" in r), key=v) for x in d[r] if x["name"] == sys.argv[1]][-1])' "$name")"
xcrun simctl boot "$udid" 2>/dev/null || true; xcrun simctl bootstatus "$udid" -b >/dev/null
xcrun simctl status_bar "$udid" override --time 9:41 --batteryState charged --batteryLevel 100 --cellularBars 4 --wifiBars 3
[ -d apple/build/web ] || npm run build:web >>"$log" 2>&1
rm -rf "$dd-$leg" "$dd-$leg.xcresult" "apple/appstore-shots/$key"; mkdir -p "apple/appstore-shots/$key"
(cd apple && DEVELOPMENT_TEAM='' xcodegen generate >/dev/null &&
  TEST_RUNNER_BLADE_SHOTS=1 xcodebuild test -project Blade.xcodeproj -scheme Blade -destination "id=$udid" -derivedDataPath "$dd" \
    CODE_SIGNING_ALLOWED=NO -only-testing:BladeUITests/StoreShotsUITests -resultBundlePath "$dd-$leg.xcresult" >>"$log" 2>&1) ||
  { grep -E "error:|failed" "$log" | tail -20; exit 1; }
xcrun xcresulttool export attachments --path "$dd-$leg.xcresult" --output-path "$dd-$leg" >/dev/null
python3 -I - "$dd-$leg" "apple/appstore-shots/$key" <<'PY'
import json, re, shutil, sys
from pathlib import Path
src, out = map(Path, sys.argv[1:])
for test in json.loads((src / "manifest.json").read_text()):
    for a in test["attachments"]:
        m = re.match(r"(\d\d-[a-z0-9-]+?)(_\d+_[0-9A-F-]+)?\.png$", a["suggestedHumanReadableName"])
        if m: shutil.copy(src / a["exportedFileName"], out / f"{m[1]}.png")
PY
ls "apple/appstore-shots/$key"
