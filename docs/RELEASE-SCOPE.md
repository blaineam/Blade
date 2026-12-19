# First paid release: scope and what is left

**Scope (owner decision, 2026-12-16):** blade Pro at launch = all 16 native tools plus the 95 converted Pro tools frozen in
`src/core/pro-launch.json`. 111 Pro tools in the native apps. Everything else (853) stays free, and every tool stays free on the website.

| Group | Tools |
|---|---|
| Network (10) | dns-lookup, http-request, tls-inspector, port-check, ping, wake-on-lan, whois, mail-test, lan-scan, mdns |
| Folder (6) | duplicates, bulk-rename, ocr, transcode, upscale, remove-bg |
| Converted Pro (95) | `src/core/pro-launch.json` (audit, media, document/ebook/archive/image-format/3D/data conversion, PDF toolbox, heavy image, SEO checks) |

Scope decided 2026-12-16; the build, store records and catalog followed on the owner's go-ahead of 2026-12-18. No prices appear in this repo: the stores and the licensing host own them.

## Verified by automation
Site suite, 9-language gate, Android emulators (API 26/33, low-RAM, phone), iOS guest, macOS Soren, BladeKit, Android core JVM tests,
per-ABI version codes, deep links and shortcuts, Siri intents and string catalogs.

## Needs a hands-on check before release
- System folder pickers on every platform (build-verified only).
- Android folder writes through the system picker (SAF) (build-verified only).
- arm64 device timings for transcode, upscale and remove-bg.
- Siri voice invocation on a device.

## Shipped for this release
Signed Android release (own key; registering its fingerprint with Google is an owner step), the `blade` licence catalog and Stripe products,
the `/buy/` page (goes live with the next site deploy), the Apple paywall and Suite build, the App Store Connect record, purchases and
listing in nine languages, and App Review submission.

## Held for the owner
Registering the Android key with Google, a test-card Checkout round trip on the test host (needs a person to type a card on Stripe's page),
Real-ESRGAN upscaling (not in this release).
