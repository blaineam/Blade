#!/bin/bash
# Blade QA entrypoint: same as the base image's, but the GPU mode is a setting. swiftshader_indirect hung the emulator under the WebView
# (qemu at 400% CPU, then 3% with adb dead); EMU_GPU=guest renders inside the guest instead.
set -euo pipefail
PORT="${EMU_PORT:-5584}"
exec emulator -avd "${EMU_AVD:-haven_phone}" -port "$PORT" -no-window -no-audio -no-boot-anim -no-snapshot-load -no-snapshot-save \
  -gpu "${EMU_GPU:-swiftshader_indirect}" -accel on -dns-server 1.1.1.1,8.8.8.8 -crash-report-mode never -read-only ${EMU_EXTRA:-}
