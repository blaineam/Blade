#!/bin/bash
# Fetches the background-removal model Blade bundles (U²-Net "u2netp", Apache 2.0) into app/src/main/assets/models, checked against
# SHA-256 so a build never picks up different weights than the ones that were reviewed. The file is not committed to git (4.6 MB);
# see docs/NATIVE.md and THIRD-PARTY.md. The ONNX export is the one published with the rembg project (MIT) from the official U²-Net weights.
set -euo pipefail
DEST="$(cd "$(dirname "$0")/.." && pwd)/app/src/main/assets/models"
mkdir -p "$DEST"
f="$DEST/u2netp.onnx"; sum=309c8469258dda742793dce0ebea8e6dd393174f89934733ecc8b14c76f4ddd8
if [ -f "$f" ] && [ "$(shasum -a 256 "$f" | cut -d' ' -f1)" = "$sum" ]; then exit 0; fi
curl -fsSL -o "$f" "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2netp.onnx"
[ "$(shasum -a 256 "$f" | cut -d' ' -f1)" = "$sum" ] || { echo "checksum mismatch for u2netp.onnx" >&2; rm -f "$f"; exit 1; }
