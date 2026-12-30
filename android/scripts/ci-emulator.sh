#!/bin/bash
# Runs the androidTest suite on an Android 13 emulator inside a CI runner (Linux with KVM). For the NAS there is nas-emulator.sh, which
# also covers Android 8 and 15. The emulator has no network, like on the NAS, so no test can reach a live service.
# usage: ci-emulator.sh <out-dir>   (build :app:assembleDirectDebug :app:assembleDirectDebugAndroidTest first)
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; OUT="${1:?out-dir}"; mkdir -p "$OUT"
APP="$ROOT/app/build/outputs/apk/direct/debug/app-direct-debug.apk"
TEST="$ROOT/app/build/outputs/apk/androidTest/direct/debug/app-direct-debug-androidTest.apk"
IMAGE="system-images;android-33;google_apis;x86_64"
SDK="${ANDROID_HOME:?}"; BIN="$SDK/cmdline-tools/latest/bin"
export ANDROID_AVD_HOME="${RUNNER_TEMP:-/tmp}/avd"
if [ "${2:-}" != offline ]; then
  [ -e /dev/kvm ] || { echo "no KVM on this runner"; exit 2; }
  sudo chmod 666 /dev/kvm
  yes 2>/dev/null | "$BIN/sdkmanager" --licenses >/dev/null 2>&1
  "$BIN/sdkmanager" emulator platform-tools "$IMAGE" >/dev/null || exit 2
  mkdir -p "$ANDROID_AVD_HOME"
  echo no | "$BIN/avdmanager" create avd -n blade -k "$IMAGE" -d pixel_5 --force >/dev/null || exit 2
  "$SDK/platform-tools/adb" kill-server >/dev/null 2>&1
  # From here on in a network namespace that has nothing but loopback: adb works, the internet does not exist.
  exec sudo unshare --net bash -c 'ip link set lo up; exec sudo -u "$1" env HOME="$2" PATH="$PATH" ANDROID_HOME="$3" RUNNER_TEMP="$4" PRINT_SHOTS=1 bash "$5" "$6" offline' _ \
    "$(id -un)" "$HOME" "$SDK" "${RUNNER_TEMP:-/tmp}" "$ROOT/scripts/ci-emulator.sh" "$(cd "$OUT" && pwd)"
fi
"$SDK/emulator/emulator" -avd blade -no-window -no-audio -no-boot-anim -no-snapshot -gpu swiftshader_indirect -cores 4 -memory 4096 > "$OUT/emulator.txt" 2>&1 &
EMU=$!; trap 'kill $EMU 2>/dev/null' EXIT
adb() { timeout 120 "$SDK/platform-tools/adb" "$@"; }
for _ in $(seq 1 60); do [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break; sleep 5; done
[ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] || { echo "the emulator never booted"; tail -30 "$OUT/emulator.txt"; exit 2; }
adb shell settings put global hide_error_dialogs 1
# With Play services stopped, system apps complain in banners that slide over the app's top bar and swallow taps meant for it.
adb shell settings put global heads_up_notifications_enabled 0
adb shell wm size 720x1600; adb shell wm density 300
for p in com.google.android.gms com.google.android.googlequicksearchbox com.google.android.apps.messaging com.google.android.apps.photos com.google.android.youtube; do adb shell pm disable-user --user 0 $p >/dev/null 2>&1; done
for k in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global $k 0; done
adb shell dumpsys webviewupdate | grep -i "current webview" | head -1
adb install -g -t "$APP" && adb install -g -t "$TEST" || exit 2
timeout 2400 "$SDK/platform-tools/adb" shell am instrument -w -r com.wemiller.blade.direct.test/androidx.test.runner.AndroidJUnitRunner > "$OUT/instrument.txt" 2>&1
adb logcat -d > "$OUT/logcat.txt" 2>&1
for f in $(adb shell 'ls /sdcard/Download/fail-* /sdcard/Download/shot-* 2>/dev/null' | tr -d '\r'); do adb pull "$f" "$OUT/" >/dev/null; done
P=$(grep -c 'INSTRUMENTATION_STATUS_CODE: 0' "$OUT/instrument.txt"); F=$(grep -c 'INSTRUMENTATION_STATUS_CODE: -[12]' "$OUT/instrument.txt"); S=$(grep -c 'INSTRUMENTATION_STATUS_CODE: -[34]' "$OUT/instrument.txt")
if [ -n "${PRINT_SHOTS:-}" ]; then for f in "$OUT"/*.png; do convert "$f" -resize 400x -quality 55 /tmp/s.jpg && { echo "@@SHOT $(basename "$f")"; base64 -w 4000 /tmp/s.jpg; echo "@@END"; }; done; fi
grep -E 'INSTRUMENTATION_STATUS: (test|stack)=' "$OUT/instrument.txt" | grep -A0 -B1 'stack=' | cut -c1-400
grep -E '^(OK \(|Tests run)|shortMsg' "$OUT/instrument.txt"
echo "RESULT passed=$P failed=$F skipped=$S"
[ "$P" -gt 0 ] && [ "$F" = 0 ] && grep -q '^INSTRUMENTATION_CODE: -1' "$OUT/instrument.txt" && ! grep -q shortMsg "$OUT/instrument.txt"
