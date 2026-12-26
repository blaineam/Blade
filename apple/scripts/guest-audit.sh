#!/bin/bash
# Runs every Blade tool in the QA guest's iPhone simulator through the real engine (DEBUG audit mode), never on the host Mac.
# Writes one JSON line per tool to $1 (default /tmp/blade-audit-results.jsonl) and prints the pass/fail/timeout/skip counts.
#   BLADE_AUDIT_BIG=1  gives the file tools a 310 MB movie and a 100 MB picture;  BLADE_AUDIT_ONLY=a,b,c  limits the run to those tool ids;  BLADE_AUDIT_TIMEOUT=25  seconds a tool may take.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${1:-/tmp/blade-audit-results.jsonl}"
DD=/tmp/soren-dd-blade-ios
GUEST="${SOREN_VM_USER:-admin}@${SOREN_VM_HOST:-$(tart ip "${SOREN_VM_TART:-soren27}")}"
SSHO=(ssh -i "${SOREN_VM_KEY:-$HOME/.ssh/soren_vm_ed25519}" -o IdentitiesOnly=yes -o BatchMode=yes)
SIM_NAME="${BLADE_GUEST_SIM:-QA iPhone 17 Pro}"
node ../build/audit-cases.mjs /tmp/blade-audit-cases.json
xcodegen generate >/dev/null
xcodebuild -project Blade.xcodeproj -scheme Blade -destination "generic/platform=iOS Simulator" -configuration Debug \
  -derivedDataPath "$DD" CODE_SIGNING_ALLOWED=NO build-for-testing >/tmp/blade-audit-bft.log 2>&1 || { tail -30 /tmp/blade-audit-bft.log; exit 1; }
"${SSHO[@]}" "$GUEST" "mkdir -p $DD/Build"
rsync -a --delete -e "${SSHO[*]}" "$DD/Build/Products" "$GUEST:$DD/Build/"
scp -q -i "${SOREN_VM_KEY:-$HOME/.ssh/soren_vm_ed25519}" -o IdentitiesOnly=yes /tmp/blade-audit-cases.json "$GUEST:/tmp/blade-audit-cases.json"
set +e
"${SSHO[@]}" "$GUEST" "rm -f /tmp/blade-audit-results.jsonl; UDID=\$(xcrun simctl list devices available | grep -F '$SIM_NAME (' | head -1 | sed -E 's/.*\\(([0-9A-F-]{36})\\).*/\\1/'); \
  [ -n \"\$UDID\" ] || { echo 'no guest simulator named $SIM_NAME'; exit 2; }; \
  cd $DD && rm -rf audit.xcresult && TEST_RUNNER_BLADE_AUDIT_CASES=/tmp/blade-audit-cases.json TEST_RUNNER_BLADE_AUDIT_OUT=/tmp/blade-audit-results.jsonl \
  TEST_RUNNER_BLADE_AUDIT_ONLY='${BLADE_AUDIT_ONLY:-}' TEST_RUNNER_BLADE_AUDIT_BIG='${BLADE_AUDIT_BIG:-}' TEST_RUNNER_BLADE_AUDIT_TIMEOUT='${BLADE_AUDIT_TIMEOUT:-25}' \
  xcodebuild test-without-building -xctestrun \$(ls $DD/Build/Products/*.xctestrun | head -1) -only-testing:BladeUITests/BladeUITests/testAuditEveryTool \
  -destination \"platform=iOS Simulator,id=\$UDID\" -resultBundlePath $DD/audit.xcresult -parallel-testing-enabled NO 2>&1 | tail -15; \
  code=\$?; xcrun simctl shutdown \$UDID; exit \$code"
scp -q -i "${SOREN_VM_KEY:-$HOME/.ssh/soren_vm_ed25519}" -o IdentitiesOnly=yes "$GUEST:/tmp/blade-audit-results.jsonl" "$OUT"
python3 - "$OUT" <<'PY'
import json,sys,collections
rows=[json.loads(l) for l in open(sys.argv[1]) if l.strip()]
c=collections.Counter(r['status'] for r in rows if r['id']!='__done__')
print(dict(c))
PY
