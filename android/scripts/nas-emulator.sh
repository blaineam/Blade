#!/bin/bash
# Runs the Blade instrumented UI tests on an Android emulator on the NAS, never on the host Mac.
# usage: nas-emulator.sh <avd: blade_api26|blade_api33|haven_phone|blade_lowram> [out-dir]
# The emulator is a container (blade-emulator:local, see qa/Dockerfile.emulator): KVM, 4 CPUs, 6 GB, NO network at all,
# so adb is reachable only through `docker exec`; nothing listens on the NAS. One lane at a time (lock directory on the NAS).
# TESTS=com.wemiller.blade.BladeAppTest#name runs a subset. The container is removed on exit. No audio, no owner hardware.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
AVD="${1:?avd}"; OUT="${2:-$ROOT/build/qa/$AVD}"; mkdir -p "$OUT"
APP="$ROOT/app/build/outputs/apk/direct/debug/app-direct-debug.apk"
TEST="$ROOT/app/build/outputs/apk/androidTest/direct/debug/app-direct-debug-androidTest.apk"
[ -f "$APP" ] && [ -f "$TEST" ] || { echo "build first: :app:assembleDirectDebug :app:assembleDirectDebugAndroidTest"; exit 2; }
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=15 fort)
NAME="blade-qa-$AVD-$$"; LOCK='$HOME/blade-qa/lock'
"${SSH[@]}" "mkdir -p \$HOME/blade-qa && mkdir $LOCK 2>/dev/null" || { echo "another Blade emulator run holds the NAS lane"; exit 3; }
cleanup() { "${SSH[@]}" "docker rm -f $NAME >/dev/null 2>&1; rmdir $LOCK" >/dev/null 2>&1; }
trap cleanup EXIT
KVM_GID=$("${SSH[@]}" "getent group kvm | cut -d: -f3")
"${SSH[@]}" "docker run -d --name $NAME --device /dev/kvm --group-add $KVM_GID --cpus 4 --memory 6g --memory-swap 6g --pids-limit 2048 --network none --tmpfs /tmp:rw,size=1g -e EMU_AVD=$AVD blade-emulator:local" >/dev/null || exit 4
SER="emulator-5584"
adb() { "${SSH[@]}" "docker exec $NAME adb -s $SER $*"; }
echo "booting $AVD…"
for i in $(seq 1 60); do [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break; sleep 10; done
[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] || { echo "emulator never booted"; "${SSH[@]}" "docker logs $NAME 2>&1 | tail -20"; exit 5; }
{ echo "android $(adb shell getprop ro.build.version.release | tr -d '\r') sdk $(adb shell getprop ro.build.version.sdk | tr -d '\r')"; adb shell dumpsys webviewupdate | grep -i -E "current webview|version" | head -3; } | tee "$OUT/device.txt"
adb shell settings put global hide_error_dialogs 1 >/dev/null
"${SSH[@]}" "docker exec $NAME mkdir -p /tmp/apks"
for f in "$APP" "$TEST"; do "${SSH[@]}" "docker exec -i $NAME sh -c 'cat > /tmp/apks/$(basename "$f")'" < "$f"; done
adb install -g -t /tmp/apks/app-direct-debug.apk | tail -1
adb install -g -t /tmp/apks/app-direct-debug-androidTest.apk | tail -1
"${SSH[@]}" "timeout 1500 docker exec $NAME adb -s $SER shell am instrument -w -r ${TESTS:+-e class $TESTS} com.wemiller.blade.direct.test/androidx.test.runner.AndroidJUnitRunner" 2>&1 | tee "$OUT/instrument.txt"
adb logcat -d -t 3000 > "$OUT/logcat.txt" 2>&1; adb logcat -b crash -d > "$OUT/crash.txt" 2>&1
for f in $(adb shell 'ls /sdcard/Download/fail-* 2>/dev/null' | tr -d '\r'); do "${SSH[@]}" "docker exec $NAME adb -s $SER exec-out cat $f" > "$OUT/$(basename "$f")"; done
# -r output: INSTRUMENTATION_STATUS_CODE 0 = ok, -2 = failure, -3 = assumption (skipped), -4 = ignored
echo "passed: $(grep -c 'INSTRUMENTATION_STATUS_CODE: 0' "$OUT/instrument.txt")  failed: $(grep -c 'INSTRUMENTATION_STATUS_CODE: -2' "$OUT/instrument.txt")  skipped: $(grep -c 'INSTRUMENTATION_STATUS_CODE: -3' "$OUT/instrument.txt")"
grep -q "^INSTRUMENTATION_CODE: -1" "$OUT/instrument.txt" && ! grep -q 'INSTRUMENTATION_STATUS_CODE: -2' "$OUT/instrument.txt"
