#!/bin/bash
# Runs the Blade instrumented UI tests on an Android emulator on the NAS, never on the host Mac.
# usage: [TESTS=<class#method>] nas-emulator.sh <avd: blade_api26|blade_api33|haven_phone|blade_lowram> [out-dir]
# The emulator is a container (blade-emulator:local, see qa/Dockerfile.emulator): KVM, 4 CPUs, 8 GB, NO network at all,
# so adb is reachable only through `docker exec`; nothing listens on the NAS. One lane at a time (lock directory on the NAS).
# The container is removed on exit. No audio, no owner hardware.
# Watchdog: the run is detached and polled. If adb stops answering or no output arrives for STALL seconds, diagnostics are saved
# (out-dir/wedge-N/), the container is thrown away and the run is retried once. Any wedge is reported (WEDGES=n); it is never hidden.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
AVD="${1:?avd}"; OUT="${2:-$ROOT/build/qa/$AVD}"; rm -rf "$OUT"; mkdir -p "$OUT"
APP="$ROOT/app/build/outputs/apk/direct/debug/app-direct-debug.apk"
TEST="$ROOT/app/build/outputs/apk/androidTest/direct/debug/app-direct-debug-androidTest.apk"
[ -f "$APP" ] && [ -f "$TEST" ] || { echo "build first: :app:assembleDirectDebug :app:assembleDirectDebugAndroidTest"; exit 2; }
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=15 -o ServerAliveInterval=15 -o ServerAliveCountMax=3 fort)
LOCK='$HOME/blade-qa/lock'; STALL="${STALL:-420}"; SER="emulator-5584"; NAME=""; WEDGES=0
"${SSH[@]}" "mkdir -p \$HOME/blade-qa && mkdir $LOCK 2>/dev/null" || { echo "another Blade emulator run holds the NAS lane"; exit 3; }
cleanup() { [ -n "$NAME" ] && "${SSH[@]}" "docker rm -f $NAME >/dev/null 2>&1"; "${SSH[@]}" "rmdir $LOCK" >/dev/null 2>&1; }
trap cleanup EXIT
adb() { "${SSH[@]}" "timeout 60 docker exec $NAME adb -s $SER $*"; }
ping_adb() { "${SSH[@]}" "timeout 20 docker exec $NAME adb -s $SER shell true" >/dev/null 2>&1; }

start_emulator() {
  NAME="blade-qa-$AVD-$$-$1"
  local gid; gid=$("${SSH[@]}" "getent group kvm | cut -d: -f3")
  "${SSH[@]}" "docker run -d --name $NAME --device /dev/kvm --group-add $gid --cpus ${EMU_CPUS:-6} --memory ${EMU_MEM:-8g} --memory-swap ${EMU_MEM:-8g} --pids-limit 2048 --network none --tmpfs /tmp:rw,size=${EMU_TMP:-4g} -e EMU_AVD=$AVD -e EMU_GPU=${EMU_GPU:-guest} blade-emulator:local" >/dev/null || return 4
  echo "booting $AVD (attempt $1)…"
  for _ in $(seq 1 60); do [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break; sleep 10; done
  [ "$(adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] || { echo "emulator never booted"; "${SSH[@]}" "docker logs $NAME 2>&1 | tail -20"; return 5; }
  { echo "android $(adb shell getprop ro.build.version.release | tr -d '\r') sdk $(adb shell getprop ro.build.version.sdk | tr -d '\r') ram $(adb shell getprop ro.boot.qemu.ram 2>/dev/null | tr -d '\r')"; adb shell dumpsys webviewupdate | grep -i "current webview" | head -1; } | tee "$OUT/device.txt"
  adb shell settings put global hide_error_dialogs 1 >/dev/null
  # With Play services stopped (below), system apps complain in banners that slide over the app's top bar and swallow taps meant for it.
  adb shell settings put global heads_up_notifications_enabled 0 >/dev/null
  # The emulator renders on the CPU: a 1080x2400 WebView frame can take over 5 s under load (the main thread waits in nSyncAndDrawFrame and Android
  # kills the run as an ANR). A smaller display is the standard cure for emulator UI tests.
  adb shell wm size 720x1600 >/dev/null; adb shell wm density 300 >/dev/null
  # Stock images run Google Play services' first-boot work for minutes, which starves the guest on a CPU-rendered emulator (an ANR in the app 3-4 minutes
  # in, exactly when this noise peaks). Stop those packages (never the WebView provider), then wait for the emulator to go idle before testing.
  for p in com.google.android.gms com.android.vending com.google.android.googlequicksearchbox com.google.android.apps.messaging com.google.android.apps.photos com.google.android.youtube com.google.android.gm; do
    adb shell pm disable-user --user 0 $p >/dev/null 2>&1; adb shell am force-stop $p >/dev/null 2>&1; done
  calm=0
  for _ in $(seq 1 36); do
    cpu=$("${SSH[@]}" "docker stats --no-stream --format '{{.CPUPerc}}' $NAME" 2>/dev/null | tr -d '%' | cut -d. -f1); cpu="${cpu:-999}"
    if [ "$cpu" -lt 150 ]; then calm=$((calm+1)); else calm=0; fi
    [ "$calm" -ge 3 ] && break; sleep 5
  done
  echo "emulator idle after boot: cpu=${cpu}% calm=$calm" | tee -a "$OUT/device.txt"
  for k in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global $k 0 >/dev/null; done
  "${SSH[@]}" "docker exec $NAME mkdir -p /tmp/apks"
  for f in "$APP" "$TEST"; do "${SSH[@]}" "docker exec -i $NAME sh -c 'cat > /tmp/apks/$(basename "$f")'" < "$f"; done
  adb install -g -t /tmp/apks/app-direct-debug.apk | tail -1
  adb install -g -t /tmp/apks/app-direct-debug-androidTest.apk | tail -1
}

wedge_diag() { # $1 = dir
  mkdir -p "$1"
  "${SSH[@]}" "docker inspect --format 'state={{.State.Status}} exit={{.State.ExitCode}} oom={{.State.OOMKilled}} finished={{.State.FinishedAt}} error={{.State.Error}}' $NAME" > "$1/container-state.txt" 2>&1
  "${SSH[@]}" "docker stats --no-stream $NAME; docker exec $NAME ps -eo pid,pcpu,pmem,rss,stat,etime,args --sort=-pcpu | head -8 | cut -c1-200; docker logs $NAME 2>&1 | tail -40; echo "--- instrumentation tail:"; docker exec $NAME tail -c 700 /tmp/instr.txt; uptime; free -m" > "$1/nas.txt" 2>&1
  adb logcat -d -t 1500 > "$1/logcat.txt" 2>&1 || true
}

# TIME_APKS="a.apk b.apk": installs each one on the booted emulator, one after the other, and prints how long the install took (ONLY_TIMING=1 stops after that).
time_installs() {
  adb uninstall com.wemiller.blade.direct >/dev/null 2>&1
  for f in $TIME_APKS; do
    "${SSH[@]}" "docker exec -i $NAME sh -c 'cat > /tmp/apks/t.apk'" < "$f"
    local t0 t1; t0=$(date +%s.%N 2>/dev/null || date +%s)
    adb install -r -g /tmp/apks/t.apk >/dev/null; t1=$(date +%s.%N 2>/dev/null || date +%s)
    echo "INSTALL $(basename "$f") $(( $(stat -f %z "$f") / 1000000 )) MB: $(python3 -c "print(round($t1-$t0,1))") s" | tee -a "$OUT/install-times.txt"
    adb uninstall com.wemiller.blade.direct >/dev/null 2>&1
  done
}

run_once() { # $1 = attempt; returns 0 done, 10 wedge
  start_emulator "$1" || return $?
  if [ -n "${TIME_APKS:-}" ]; then time_installs; [ -n "${ONLY_TIMING:-}" ] && return 0; fi
  "${SSH[@]}" "docker exec -d $NAME sh -c 'adb -s $SER shell am instrument -w -r ${TESTS:+-e class $TESTS} com.wemiller.blade.direct.test/androidx.test.runner.AndroidJUnitRunner > /tmp/instr.txt 2>&1'"
  local last=0 lastmove; lastmove=$(date +%s); local bad=0
  while true; do
    sleep 15
    local size; size=$("${SSH[@]}" "docker exec $NAME sh -c 'wc -c < /tmp/instr.txt'" 2>/dev/null | tr -d '[:space:]'); size="${size:-0}"
    "${SSH[@]}" "docker exec $NAME grep -q '^INSTRUMENTATION_CODE' /tmp/instr.txt" 2>/dev/null && return 0
    [ "$size" != "$last" ] && { last="$size"; lastmove=$(date +%s); }
    if ping_adb; then bad=0; else bad=$((bad+1)); fi
    # Evidence for a wedge: guest memory and pressure while adb still answers, and the container's own use.
    { echo "--- $(date +%H:%M:%S)"; "${SSH[@]}" "docker stats --no-stream --format '{{.CPUPerc}} {{.MemUsage}}' $NAME; docker exec $NAME df -h /tmp | tail -1; timeout 15 docker exec $NAME adb -s $SER shell \"head -3 /proc/meminfo; cat /proc/pressure/memory\"" 2>&1 | tr '\r' ' '; } >> "$OUT/memory.txt"
    echo "  …$size bytes, adb $([ $bad = 0 ] && echo ok || echo "silent x$bad")" >> "$OUT/heartbeat.txt"
    if [ "$bad" -ge 4 ] || [ $(( $(date +%s) - lastmove )) -gt "$STALL" ]; then
      echo "WEDGE on $AVD (adb silent x$bad, no output for $(( $(date +%s) - lastmove ))s)"; return 10
    fi
  done
}

rc=0
for attempt in 1 2; do
  run_once "$attempt"; rc=$?
  if [ "$rc" = 10 ]; then WEDGES=$((WEDGES+1)); wedge_diag "$OUT/wedge-$attempt"; "${SSH[@]}" "docker rm -f $NAME >/dev/null 2>&1"; NAME=""; rm -f "$OUT/instrument.txt"; continue; fi
  break
done
[ -n "${ONLY_TIMING:-}" ] && [ "$rc" = 0 ] && exit 0
if [ "$rc" = 0 ]; then
  "${SSH[@]}" "docker exec $NAME cat /tmp/instr.txt" > "$OUT/instrument.txt"
  adb logcat -d -s Blade:V BladeQA:V TestRunner:V > "$OUT/app-log.txt" 2>&1; adb logcat -d -t 3000 > "$OUT/logcat.txt" 2>&1; adb logcat -b crash -d > "$OUT/crash.txt" 2>&1
  adb root >/dev/null 2>&1; sleep 2
  adb shell 'cat /data/anr/* 2>/dev/null' > "$OUT/anr.txt" 2>&1; [ -s "$OUT/anr.txt" ] || rm -f "$OUT/anr.txt"
  for f in $(adb shell 'ls /sdcard/Download/fail-* /sdcard/Download/shot-* 2>/dev/null' | tr -d '\r'); do adb exec-out cat "$f" > "$OUT/$(basename "$f")"; done
  P=$(grep -c 'INSTRUMENTATION_STATUS_CODE: 0' "$OUT/instrument.txt"); F=$(grep -c 'INSTRUMENTATION_STATUS_CODE: -[12]' "$OUT/instrument.txt"); S=$(grep -c 'INSTRUMENTATION_STATUS_CODE: -3' "$OUT/instrument.txt")
  grep -E "^(OK \(|Tests run)" "$OUT/instrument.txt"
  echo "RESULT $AVD passed=$P failed=$F skipped=$S WEDGES=$WEDGES"
  if grep -q '^INSTRUMENTATION_RESULT: shortMsg' "$OUT/instrument.txt"; then echo "INSTRUMENTATION DIED: $(grep -m1 'shortMsg' "$OUT/instrument.txt")"; F=$((F+1)); fi
  [ "$F" = 0 ] && grep -q "^INSTRUMENTATION_CODE: -1" "$OUT/instrument.txt"; exit $?
fi
echo "RESULT $AVD no result WEDGES=$WEDGES rc=$rc"; exit 1
