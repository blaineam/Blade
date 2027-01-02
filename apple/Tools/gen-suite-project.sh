#!/bin/sh
# Generates Blade.xcodeproj with the Miller Suite layer. Needs the private package, registry and Apple root
# (see project.suite.yml). Refuses to run without them so a Suite build is never half-configured.
set -eu
cd "$(dirname "$0")/.."
for v in MILLER_SUITE_PATH MILLER_SUITE_REGISTRY MILLER_SUITE_ROOT_CERT; do
  eval "val=\${$v:-}"; [ -n "$val" ] || { echo "set $v (see project.suite.yml)" >&2; exit 1; }
  [ -e "$val" ] || { echo "$v does not exist: $val" >&2; exit 1; }
done
mkdir -p .suite-inputs
cp "$MILLER_SUITE_REGISTRY" .suite-inputs/MillerSuiteRegistry.json
cp "$MILLER_SUITE_ROOT_CERT" .suite-inputs/AppleRootCA-G3.cer
# A local StoreKit test store with the Suite products as well, for running the Suite build in a simulator. The Suite prices are private,
# so the file is made here from the owner's price file and never committed (.suite-inputs is ignored).
prices="${MILLER_SUITE_PRICES:-$(dirname "$MILLER_SUITE_REGISTRY")/miller-suite-prices.json}"
if [ -f "$prices" ]; then
python3 - "$prices" <<'PY'
import json, sys
prices = json.load(open(sys.argv[1])); sk = json.load(open("Blade.storekit"))
subs = []
for ti, tier in enumerate(["suite", "ultimate"]):
    for pi, (period, iso) in enumerate([("yearly", "P1Y"), ("monthly", "P1M")]):
        sub = {"adHocOffers": [], "codeOffers": [], "displayPrice": prices[tier][period], "familyShareable": False,
               "groupNumber": ti * 2 + pi + 1, "internalID": f"BLADESUITE{ti}{pi}", "localizations": [{"description": f"Miller {tier.title()}", "displayName": f"{tier.title()} {period.title()}", "locale": "en_US"}],
               "productID": f"com.wemiller.blade.suite.{tier}.{period}", "recurringSubscriptionPeriod": iso, "referenceName": f"{tier} {period}", "subscriptionGroupID": "B1ADE0A2", "type": "RecurringSubscription"}
        if period == "yearly":
            sub["introductoryOffer"] = {"internalID": f"BLADESUITETRIAL{ti}", "paymentMode": "free", "subscriptionPeriod": "P1W"}
        subs.append(sub)
sk["subscriptionGroups"].append({"id": "B1ADE0A2", "localizations": [], "name": "Miller Suite", "subscriptions": subs})
json.dump(sk, open(".suite-inputs/Blade.suite.storekit", "w"), indent=1)
PY
else
  # An archive for the App Store has no use for a test store, so GitHub doesn't need the prices.
  echo "No price file, so the local test store has no Suite plans." >&2
  cp Blade.storekit .suite-inputs/Blade.suite.storekit
fi
exec xcodegen generate --spec project.suite.yml
