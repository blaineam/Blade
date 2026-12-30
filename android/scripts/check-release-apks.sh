#!/bin/bash
# Looks inside the release files a build made and fails unless each one is a complete, unsigned release:
# the buy page and the public licence keys from release.properties are in it, no test key is, and nobody has signed it.
# usage: check-release-apks.sh <folder with the APKs>
set -euo pipefail
DIR="${1:?folder}"; ROOT="$(cd "$(dirname "$0")/.." && pwd)"
setting() { sed -n "s/^$1=//p" "$ROOT/release.properties"; }
BUY="$(setting bladeBuyUrl)"; KEYS="$(setting bladeLicenceKeys)"; BASE="$(setting bladeVersionCode)"
[ -n "$BUY" ] && [ -n "$KEYS" ] || { echo "release.properties is missing a setting"; exit 1; }
TOOLS="$(ls -d "${ANDROID_HOME:?}"/build-tools/* | sort -V | tail -1)"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
bad() { echo "::error::$1"; exit 1; }
for abi in armeabi-v7a:1 x86:2 x86_64:3 arm64-v8a:4; do
  f="$DIR/app-direct-${abi%%:*}-release-unsigned.apk"
  [ -f "$f" ] || bad "$f was not built"
  rm -rf "$TMP/x"; mkdir "$TMP/x"; unzip -q "$f" 'classes*.dex' -d "$TMP/x"; cat "$TMP"/x/classes*.dex > "$TMP/dex"
  grep -aqF "$BUY" "$TMP/dex" || bad "$f does not hold the buy page address"
  grep -aqF "$KEYS" "$TMP/dex" || bad "$f does not hold the public licence keys"
  grep -aqF "https://licensed.wemiller.com" "$TMP/dex" || bad "$f does not hold the licensing service"
  for test in dVxMuSVsp83ErP3Gz-7ahJAX5bn5UU6ZGRvWfgsNQnY TGxAhmjlQ5D795-w0d1RqMVeQQ-PywzZf3SWma90D-k licensed-test.wemiller.com; do
    if grep -aqF "$test" "$TMP/dex"; then bad "$f trusts a test setting ($test)"; fi
  done
  if "$TOOLS/apksigner" verify "$f" >/dev/null 2>&1; then bad "$f is signed: this build must never sign"; fi
  info="$("$TOOLS/aapt2" dump badging "$f")"
  grep -q "versionCode='$((BASE * 10 + ${abi##*:}))'" <<<"$info" || bad "$f has the wrong version code"
  if grep -q "com.android.vending.BILLING" <<<"$info"; then bad "$f asks for Play billing"; fi
  if grep -q "application-debuggable" <<<"$info"; then bad "$f is debuggable"; fi
  echo "ok: $(basename "$f") $(grep -o "versionCode='[0-9]*' versionName='[^']*'" <<<"$info" | head -1) $(( $(stat -c %s "$f") / 1000000 )) MB, unsigned"
done
