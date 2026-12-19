#!/bin/bash
# Guards the crash that shipped in 1.10.0 build 3: a Suite build signed WITHOUT the iCloud container crashed at launch in CKContainer.
#   check-suite-entitlements.sh            generate the Suite project into a temp folder and check its entitlements and the Info.plist flag
#   check-suite-entitlements.sh <file.ipa> check a built ipa's signed entitlements (run before anything is submitted)
set -euo pipefail
cd "$(dirname "$0")/.."
need() { grep -q "$1" <<<"$2" || { echo "FAIL: missing $1 ($3)"; exit 1; }; }
if [ $# -ge 1 ]; then
  T=$(mktemp -d); unzip -q "$1" -d "$T"; APP=$(ls -d "$T"/Payload/*.app)
  E=$(codesign -d --entitlements - "$APP" 2>&1)
  need "icloud-container-identifiers" "$E" "the signed app has no iCloud container; CloudKit would trap at launch"
  need "iCloud.com.blainemiller.suite" "$E" "wrong container"
  need "keychain-access-groups" "$E" "no keychain group"
  F=$(/usr/libexec/PlistBuddy -c "Print :BladeCloudKit" "$APP/Info.plist")
  [ "$F" = YES ] || { echo "FAIL: Info.plist BladeCloudKit is '$F', not YES"; exit 1; }
  echo "ipa ok: iCloud container, keychain group and BladeCloudKit=YES"; exit 0
fi
A="$HOME/Documents/mine/Personal/Apps"; G=$(mktemp -d)
mkdir -p .suite-inputs
MILLER_SUITE_PATH="${MILLER_SUITE_PATH:-$HOME/Worktrees/_blade-millersuite/MillerSuite}" xcodegen generate --spec project.suite.yml --project "$G" >/dev/null
P=$(grep CODE_SIGN_ENTITLEMENTS "$G/Blade.xcodeproj/project.pbxproj" | sort -u)
[ "$(wc -l <<<"$P" | tr -d ' ')" = 1 ] && grep -q "BladeSuite.entitlements" <<<"$P" || { echo "FAIL: the Suite project signs with: $P"; exit 1; }
E=$(cat App/BladeSuite.entitlements)
need "icloud-container-identifiers" "$E" "BladeSuite.entitlements"
need "iCloud.com.blainemiller.suite" "$E" "BladeSuite.entitlements"
grep -q "BLADE_CLOUDKIT = YES" "$G/Blade.xcodeproj/project.pbxproj" || { echo "FAIL: BLADE_CLOUDKIT is not YES in the Suite project"; exit 1; }
echo "suite project ok: signs with BladeSuite.entitlements (iCloud container), BLADE_CLOUDKIT=YES"
