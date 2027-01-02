#!/usr/bin/env bash
# The packages, the browser when a browser test runs, and the web bundle the Apple app carries.
set -euo pipefail
npm ci --no-audit --no-fund
if [ "$(uname)" = Darwin ]; then npm run build:web; fi
case " $SUITES " in *" e2e "*) npx playwright install --with-deps chromium ;; esac
