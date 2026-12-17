# First paid release: scope and what is left

**Scope (owner decision, 2026-12-16):** blade Pro at launch = all 16 native tools plus the 95 converted Pro tools frozen in
`src/core/pro-launch.json`. 111 Pro tools in the native apps. Everything else (853) stays free, and every tool stays free on the website.

| Group | Tools |
|---|---|
| Network (10) | dns-lookup, http-request, tls-inspector, port-check, ping, wake-on-lan, whois, mail-test, lan-scan, mdns |
| Folder (6) | duplicates, bulk-rename, ocr, transcode, upscale, remove-bg |
| Converted Pro (95) | `src/core/pro-launch.json` (audit, media, document/ebook/archive/image-format/3D/data conversion, PDF toolbox, heavy image, SEO checks) |

This note is the scope only. It does not approve a build, push, signing key, Stripe catalog, prices, store records or Real-ESRGAN.
Those wait for the owner. No prices appear in this repo.

## Verified by automation
Site suite, 9-language gate, Android emulators (API 26/33, low-RAM, phone), iOS guest, macOS Soren, BladeKit, Android core JVM tests,
per-ABI version codes, deep links and shortcuts, Siri intents and string catalogs.

## Needs a hands-on check before release
- System folder pickers on every platform (build-verified only).
- Android folder writes through the system picker (SAF) (build-verified only).
- arm64 device timings for transcode, upscale and remove-bg.
- Siri voice invocation on a device.

## Held for the owner
Production signing key and its Google registration, live `blade` licence catalog and Stripe products/prices, store and Partner Center
records, any push, Apple paywall/StoreKit and Suite pieces, Real-ESRGAN upscaling.
