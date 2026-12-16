#!/bin/bash
# Fetches the Tesseract language data Blade bundles (tessdata_fast, Apache 2.0) into app/src/main/assets/tessdata, pinned to one commit
# and checked against SHA-256, so a build never picks up different data than the one that was reviewed. Files already correct are left alone.
# The data is not committed to git (about 19 MB); see docs/NATIVE.md and NOTICE.
set -euo pipefail
COMMIT=87416418657359cb625c412a48b6e1d6d41c29bd
DEST="$(cd "$(dirname "$0")/.." && pwd)/app/src/main/assets/tessdata"
mkdir -p "$DEST"
while read -r lang sum; do
  f="$DEST/$lang.traineddata"
  if [ -f "$f" ] && [ "$(shasum -a 256 "$f" | cut -d' ' -f1)" = "$sum" ]; then continue; fi
  curl -fsSL -o "$f" "https://raw.githubusercontent.com/tesseract-ocr/tessdata_fast/$COMMIT/$lang.traineddata"
  [ "$(shasum -a 256 "$f" | cut -d' ' -f1)" = "$sum" ] || { echo "checksum mismatch for $lang" >&2; rm -f "$f"; exit 1; }
done <<'LIST'
eng 7d4322bd2a7749724879683fc3912cb542f19906c83bcc1a52132556427170b2
deu 19d219bbb6672c869d20a9636c6816a81eb9a71796cb93ebe0cb1530e2cdb22d
spa 6f2e04d02774a18f01bed44b1111f2cd7f3ba7ac9dc4373cd3f898a40ea6b464
fra ced037562e8c80c13122dece28dd477d399af80911a28791a66a63ac1e3445ca
ita b8f89e1e785118dac4d51ae042c029a64edb5c3ee42ef73027a6d412748d8827
jpn 1f5de9236d2e85f5fdf4b3c500f2d4926f8d9449f28f5394472d9e8d83b91b4d
kor 6b85e11d9bbf07863b97b3523b1b112844c43e713df8b66418a081fd1060b3b2
por c4932b937207a9514b7514d518b931a99938c02a28a5a5a553f8599ed58b7deb
chi_sim a5fcb6f0db1e1d6d8522f39db4e848f05984669172e584e8d76b6b3141e1f730
LIST
