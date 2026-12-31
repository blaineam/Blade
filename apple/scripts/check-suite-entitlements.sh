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
  need '[A-Z0-9]\{10\}\.com\.wemiller\.blade' "$E" "the app's own keychain group is missing"
  need '[A-Z0-9]\{10\}\.com\.blainemiller\.suite\(<\|$\)' "$E" "the shared keychain group is missing"
  need "com.blainemiller.suite.entitlement" "$E" "the earlier shared keychain group is missing"
  F=$(/usr/libexec/PlistBuddy -c "Print :MillerSuiteCloudKit" "$APP/Info.plist")
  [ "$F" = true ] || { echo "FAIL: Info.plist MillerSuiteCloudKit is '$F', not true"; exit 1; }
  I=$(/usr/libexec/PlistBuddy -c "Print :MillerSuiteIdentifier" "$APP/Info.plist")
  [ "$I" = com.blainemiller.suite ] || { echo "FAIL: Info.plist MillerSuiteIdentifier is '$I'"; exit 1; }
  echo "ipa ok: iCloud container, three keychain groups, MillerSuiteIdentifier and MillerSuiteCloudKit"; exit 0
fi
A="$HOME/Documents/mine/Personal/Apps"; G=$(mktemp -d)
mkdir -p .suite-inputs
MILLER_SUITE_PATH="${MILLER_SUITE_PATH:-$HOME/Worktrees/_blade-millersuite/MillerSuite}" xcodegen generate --spec project.suite.yml --project "$G" >/dev/null
P=$(grep CODE_SIGN_ENTITLEMENTS "$G/Blade.xcodeproj/project.pbxproj" | sort -u)
[ "$(wc -l <<<"$P" | tr -d ' ')" = 1 ] && grep -q "BladeSuite.entitlements" <<<"$P" || { echo "FAIL: the Suite project signs with: $P"; exit 1; }
E=$(cat App/BladeSuite.entitlements)
need "icloud-container-identifiers" "$E" "BladeSuite.entitlements"
need "iCloud.com.blainemiller.suite" "$E" "BladeSuite.entitlements"
FIRST=$(grep -A2 keychain-access-groups <<<"$E" | grep string | head -1)
need 'AppIdentifierPrefix)com.wemiller.blade<' "$FIRST" "the app's own keychain group must come first"
need 'AppIdentifierPrefix)com.blainemiller.suite<' "$E" "BladeSuite.entitlements"
need 'AppIdentifierPrefix)com.blainemiller.suite.entitlement<' "$E" "BladeSuite.entitlements"
grep -q 'INFOPLIST_FILE = "*App/Suite/Info.plist' "$G/Blade.xcodeproj/project.pbxproj" || { echo "FAIL: the Suite project does not use App/Suite/Info.plist"; exit 1; }
S=$(cat App/Suite/Info.plist)
grep -A1 "<key>MillerSuiteCloudKit</key>" <<<"$S" | grep -q "<true/>" || { echo "FAIL: MillerSuiteCloudKit is not true in the Suite Info.plist"; exit 1; }
grep -A1 "<key>MillerSuiteIdentifier</key>" <<<"$S" | grep -q ">com.blainemiller.suite<" || { echo "FAIL: MillerSuiteIdentifier is wrong in the Suite Info.plist"; exit 1; }
# The open-source build has no iCloud entitlement, so it must never carry the flag.
! grep -q "MillerSuite\|CloudKit\|icloud" App/Info.plist App/Blade.entitlements || { echo "FAIL: the open-source build mentions iCloud or the Suite"; exit 1; }
echo "suite project ok: BladeSuite.entitlements (iCloud container, three keychain groups) and the Suite Info.plist go together; the open-source build has neither"
