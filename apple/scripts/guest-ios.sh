#!/bin/bash
# Blade iOS tests (unit + UI) in the QA guest's simulator, never on the host Mac.
# Compiles for the simulator here (compile only), copies the products to the same path in the guest and runs
# `test-without-building` there against the guest's QA iPhone, then shuts the guest's simulators down.
# Soren's guest mode is macOS-only, so this is the iOS counterpart. Needs the Tart guest running (tart run soren27).
set -euo pipefail
cd "$(dirname "$0")/.."
DD=/tmp/soren-dd-blade-ios
GUEST="${SOREN_VM_USER:-admin}@${SOREN_VM_HOST:-$(tart ip "${SOREN_VM_TART:-soren27}")}"
SSHO=(ssh -i "${SOREN_VM_KEY:-$HOME/.ssh/soren_vm_ed25519}" -o IdentitiesOnly=yes -o BatchMode=yes)
SIM_NAME="${BLADE_GUEST_SIM:-QA iPhone 17 Pro}"

xcodegen generate >/dev/null
xcodebuild -project Blade.xcodeproj -scheme Blade -destination "generic/platform=iOS Simulator" -configuration Debug \
  -derivedDataPath "$DD" CODE_SIGNING_ALLOWED=NO build-for-testing >/tmp/blade-ios-bft.log 2>&1 || { tail -30 /tmp/blade-ios-bft.log; exit 1; }
"${SSHO[@]}" "$GUEST" "mkdir -p $DD/Build"
rsync -a --delete -e "${SSHO[*]}" "$DD/Build/Products" "$GUEST:$DD/Build/"
set +e
"${SSHO[@]}" "$GUEST" "UDID=\$(xcrun simctl list devices available | grep -F '$SIM_NAME (' | head -1 | sed -E 's/.*\\(([0-9A-F-]{36})\\).*/\\1/'); \
  [ -n \"\$UDID\" ] || { echo 'no guest simulator named $SIM_NAME'; exit 2; }; \
  cd $DD && rm -rf result.xcresult && xcodebuild test-without-building -xctestrun \$(ls $DD/Build/Products/*.xctestrun | head -1) \
  -destination \"platform=iOS Simulator,id=\$UDID\" -resultBundlePath $DD/result.xcresult -parallel-testing-enabled NO 2>&1; \
  code=\$?; xcrun simctl shutdown \$UDID; exit \$code"
