#!/bin/sh
# Generates Blade.xcodeproj with the Miller Suite layer. Needs the private package, registry and Apple root
# (see project.suite.yml). Refuses to run without them so a Suite build is never half-configured.
set -eu
cd "$(dirname "$0")/.."
for v in MILLER_SUITE_PATH MILLER_SUITE_REGISTRY MILLER_SUITE_ROOT_CERT; do
  eval "val=\${$v:-}"; [ -n "$val" ] || { echo "set $v (see project.suite.yml)" >&2; exit 1; }
  [ -e "$val" ] || { echo "$v does not exist: $val" >&2; exit 1; }
done
# The shared package the app is built and tested with: blaineam/ark, folder MillerSuite, unchanged. Move it on purpose, never by accident.
ARK_REF="5d426d79653c21cfe52cf46d2134ff34ffe3e562"
if git -C "$MILLER_SUITE_PATH" cat-file -e "$ARK_REF^{commit}" 2>/dev/null; then
  git -C "$MILLER_SUITE_PATH" diff --quiet "$ARK_REF" -- . || { echo "MILLER_SUITE_PATH is not MillerSuite at $ARK_REF (check that commit out there)" >&2; exit 1; }
elif [ -f "$MILLER_SUITE_PATH/Sources/MillerSuite/Showcase/ShowcaseView.swift" ]; then
  echo "note: $MILLER_SUITE_PATH is no checkout that knows $ARK_REF, so its version was not checked" >&2
else
  echo "MILLER_SUITE_PATH holds an older MillerSuite without the plans screen; Blade needs $ARK_REF" >&2; exit 1
fi
mkdir -p .suite-inputs
cp "$MILLER_SUITE_REGISTRY" .suite-inputs/MillerSuiteRegistry.json
cp "$MILLER_SUITE_ROOT_CERT" .suite-inputs/AppleRootCA-G3.cer
# A local StoreKit test store with the Suite products as well, for running the Suite build in a simulator. The Suite prices are private,
# so the file is made here from the owner's price file and never committed (.suite-inputs is ignored).
python3 - "${MILLER_SUITE_PRICES:-$(dirname "$MILLER_SUITE_REGISTRY")/miller-suite-prices.json}" <<'PY'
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
# Ultimate Lifetime is a one-time purchase, so it sits with the products, not in the subscription group.
sk["products"].append({"displayPrice": prices["ultimate"]["lifetime"], "familyShareable": False, "internalID": "BLADESUITELIFE", "localizations": [{"description": "Miller Ultimate, once", "displayName": "Ultimate Lifetime", "locale": "en_US"}],
                       "productID": "com.wemiller.blade.suite.ultimate.lifetime", "referenceName": "ultimate lifetime", "type": "NonConsumable"})
sk["subscriptionGroups"].append({"id": "B1ADE0A2", "localizations": [], "name": "Miller Suite", "subscriptions": subs})
json.dump(sk, open(".suite-inputs/Blade.suite.storekit", "w"), indent=1)
PY
exec xcodegen generate --spec project.suite.yml
