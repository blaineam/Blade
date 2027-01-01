# Changelog

## 1.10.3 (build 12) — 2026-12-31

- Blade Pro stays on while the App Store retries a payment in the billing grace period.
- Android: a licence link asks before it replaces a key that already works.
- Page checks on iPhone, iPad and Mac only follow a page to addresses on the public internet; a local address you type yourself still works.
- HTML Minifier now reads pages with parse5.
- The app's privacy manifest now lists every system API it uses, for the app and its extensions.
- Apple: a new plans screen with pictures of what Blade Pro does. Blade's own monthly, yearly and lifetime plans come first, then Miller Suite (monthly, yearly) and Ultimate (monthly, yearly, lifetime). The price, the renewal terms, Restore, Terms and Privacy stay in view. The sidebar row, the card on a locked tool and the automatic offer all open it. What is free and what is paid did not change.
- Apple: nobody is offered what they already have. With the lifetime plan or Miller Suite, Blade's own plans are gone from the screen; with Ultimate nothing is left to buy. A one-time purchase says so when a subscription you already have keeps renewing.
- Apple: the free trial is only mentioned to people the App Store says can still have it.
- Apple: a plan bought in another of the owner's apps is shared the standard way (MillerSuite 1ec8b2b): both shared keychain groups and your private iCloud database, so it can reach your other devices. Purchases made in TestFlight or by App Review count too, on a Mac as well, and a refunded Ultimate Lifetime stops unlocking everywhere.
- Apple: Siri and Shortcuts know a Miller Suite or Ultimate plan; before, they only knew Blade's own plans. A purchase made on the plans screen that opens by itself unlocks at once.
- Apple: new wording for the note about supporting the app, in all nine languages.
- For whoever builds it: the open-source build keeps its own plain plans sheet and carries no Suite pictures, keys or iCloud. The Suite build has its own Info.plist (`App/Suite/Info.plist`), and `Tools/gen-suite-project.sh` now checks that the shared package is the pinned commit.

## Android 1.11.0 — 2026-12-30

- The Blade Pro screen on Android now shows the plans with their current prices, what Pro adds, and a clear Buy button. The prices come from the licensing service each time the screen opens, so they are never out of date. Before, there was only a short text and a button.
- Buy opens the buy page in your browser, in the app's language and with the plan you picked already chosen there.
- Without a connection the screen says so, and offers the buy page and another try. "I have a key" always works. The screen scrolls, so nothing is cut off on a small phone or with very large text.
- The site, HTML and SEO tools now take a page address on Android too, as they do on iPhone, iPad and Mac: type an address, a host or an IP, tap Run, and Blade fetches the page for you. This is part of Blade Pro; pasting the page source into the free tools stays free. It reads at most 1 MB, follows at most 5 redirects, and never opens addresses on your own network.
- Page and network tools on Android wait for the Run button, so nothing is contacted while you are still typing.
- New wording for the note about supporting the app, in all nine languages, in the app and on the buy page.
- For whoever builds it: every release now takes the buy page and the public licence keys from `android/release.properties` and stops when one is missing. A new Android workflow runs the tests and builds unsigned files; signing and publishing stay a step by hand.

## 1.10.2 — 2026-12-24

- Apple: fixed a crash in the mail server check when the server does not answer in time.

## 1.10.1 — 2026-12-22

- Android (1.10.1, version codes 11011–11014): results show as formatted reports (headings, finding marks, bullets, code blocks; long lines and data addresses shortened), and the optional plans are offered by themselves after five finished results on three days, at most three times, never to someone who has Pro. Unit tests added; emulator suite green on Android 13.
- Apple (build 10, TestFlight): new Icon Composer app icon (rounded on the Mac), replacing the flat icon set.
- Apple (build 9, TestFlight): after five finished results on three different days, Blade offers its optional plans by itself, at most three times, never to someone who has paid and never close to a review request.
- Apple (build 8): every tool's result is formatted, not only reports: prose wraps in the normal font, markdown (headings, lists, quotes, bold, code) is drawn instead of shown as marks, and data, code, hashes and base64 sit in a wrapping block cut for the screen. One tool page layout: Paste and Clear under the input, a clear Run button (Run again on live tools), a Working state, a Result area with labelled Copy, Share and Save buttons. Small file tools (up to 3 MB) now preview live and re-run when an option changes. The paywall problem is on the App Store side, not in the app: the three plans have never been submitted, so the store returns no products until they go in with a build.
- Apple (build 7): tool results that are reports (SEO audit, accessibility scan, headers and the like) show as formatted text on iPhone, iPad and Mac: real headings, warning, problem, note and pass icons, bullet lists that wrap under their own text, prose in the normal font, and long web addresses and embedded data pictures shortened. Plain results (hashes, code, converted data) keep the monospaced view; Copy and Share still give the full text. Android still shows the plain text.

## 1.10.0 — 2026-12-18

- Apple (build 6): web and network tools now work from what a person has, not from pasted page source. Page tools (SEO audit, accessibility scan, HTML validate, HTML to text/Markdown, strip HTML, table to CSV/JSON, security headers, robots.txt, sitemap) take a URL, a bare host or an IP and the app fetches it natively (redirects followed, 1 MB cap, no analytics); network tools accept a pasted URL where a host goes. Android still needs the same (shared page code is done).
- Apple: movie, sound and PDF tools run on the system frameworks instead of the page's scripts, reading the file from disk at any size: media info, video frame, video to GIF/PNG, remove audio, extract audio, trim, video converter and compressor, audio converter (M4A, WAV), PDF info, PDF to PNG/JPG (AVFoundation, ImageIO, PDFKit). A 310 MB movie takes 0.2 to 1.7 s. Other file tools refuse files over 64 MB at once with a plain message.
- Apple: every tool has a deadline (20 s for text, 60 s for files, 30 min for device tools that wait on a person); a stuck tool ends with a clear message and the engine restarts. The engine's web view now sits under the app's window so the system no longer treats it as hidden and freezes its timers and animation frames (the cause of generators that spun forever). Audit: 930 tools run on the iPhone build, 823 pass, 0 hang, 81 need a sample file the audit cannot make, 26 are bad audit samples.
- Apple: launch crash fixed (build 4: the Suite build was signed without the iCloud container). Build 5: every tool page has a Run button (with nothing typed it says what is missing, and text tools still run as you type), and opening a category in All Tools on iPhone lists its tools instead of an empty page (a selectable group header pushed the empty tool page).
- Apple: the app is native SwiftUI, no longer the website in a web view (owner decision 2026-12-18; the first submission was withdrawn). A sidebar of categories (with Favorites and Recent), a tool list with search across all 946 tools, and a native page per tool: a text editor for text tools, native toggles, pickers, sliders, steppers, colour pickers and fields for each tool's options (read from the build's manifest, in the app's language), the system file importer for file tools (results can be shown, copied, shared or saved with the system save panel), and the system folder picker for folder tools. Text tools run as you type; file and folder tools run on a button. The tools' logic is unchanged: the same JavaScript engine runs hidden behind the screens (`HeadlessEngine.runNative`, `BladeHeadless.runNative` in `src/core/headless.js`), so results match the website and the Pro lock is enforced by the engine as well as shown by the screen. The Blade Pro lock card and plans sheet are native; Miller Suite behaviour and the seven purchases are unchanged. The 17 tools that are interactive widgets on the website (no input and output) are not in the app yet. The build writes `tools-manifest.<lang>.json` and `categories.<lang>.json` in the nine languages. Tests: manifest coverage, text, file-in and file-out runs, and rewritten native UI tests for the guest (list, search, run as you type, lock card, plans sheet, German interface, folder pickers).

- Android: the app is native Jetpack Compose as well. A home list of categories with Favorites and Recent, search, a native page per tool (text input that runs as you type, file and folder tools with the system pickers, native option controls, copy, share and save) and a native plans dialog with the licence-key flow. The same engine runs the tools in a hidden one-pixel web view driven with `BladeHeadless.begin` and `poll`; the tool list comes from the same per-language manifest as Apple. New strings are translated in all nine languages. The instrumented tests read the screens by test tag instead of reading a page.
- First paid release, Apple and sideloaded Android. Blade Pro is optional: monthly, yearly (7-day free trial) and lifetime plans (prices come from the stores and the licensing host, never from this repo). Apple: a native plans sheet (StoreKit 2; Restore Purchases, Terms of Use, Privacy Policy, the subscription disclosure and the optional-support note, all nine languages), `StoreProducts` in BladeKit mapping the three product ids to the one `pro_launch` feature, a local `Blade.storekit` test store, and a Miller Suite build (`apple/project.suite.yml`, `Tools/gen-suite-project.sh`, `BladeSuite.swift`) where Suite and Ultimate subscribers get Pro and the paywall lists them beside Blade's own plans. The open-source build is the plain app and carries none of the Suite pieces. Tests: 10 StoreKit tests (buy each plan, trial shape, refund and expiry lock Pro again, restore, Suite coverage, the plans sheet), 4 mapping tests. Android: a signed per-ABI release (own key, outside the repo) and a buy page at `/buy/` on the website build only (never in the native bundles): plans from the licensing host, Stripe Checkout, the licence key shown with an "Open in Blade" link; CORS on the licensing host allows only the site origin. Folder pickers checked on macOS and in the iOS Files picker (choose a folder; cancel), in the guest. Store listing copy for the nine languages is in `apple/appstore-metadata*.md`, and `apple/scripts/guest-shots.sh` captures the App Store screenshots in the guest.

- Localization: the result reports of the folder tools, Bonjour and Wake on LAN are translated by the page in all nine languages (about 40 report lines and sentence endings). Apple: string catalogs for Siri and Shortcuts (titles, descriptions, parameters, summaries, spoken lines, Siri phrases) and the local network permission prompt in all nine languages, with unit tests in the iOS guest for key and placeholder parity, phrases keeping the app name, and translated titles and failures. One grammar fix: a picture with no subject said "This picture no subject was found" to Siri; it now says "No subject was found in this picture."
- Android: every release file gets its own versionCode, `base * 10 + offset` (armeabi-v7a 1, x86 2, x86_64 3, arm64-v8a 4, universal 0), so a version index never sees duplicates. Checked on the built APKs (base 7 gives 71 to 74) and by unit tests.
- Apple: Siri and Shortcuts can now remove a picture's background and enlarge a picture (typed intents that take a file and return a PNG; Pro only; Siri phrases). Android: `blade://tool/<id>` links and four launcher shortcuts (Remove Image Backgrounds, Enlarge Images, Read Text from Images, DNS Lookup) in nine languages, with an on-device test that opens a tool by link and a check that a malformed link does nothing. The app shells' fixed refusal messages (about 60) are translated by the page in all nine languages; the paywall copy now names the folder tools; the download page text exists in all nine languages (`docs/download-text/`). Android cutouts: a smoothstep curve on the model's mask (below 0.25 clear, above 0.85 solid) removes the haze around edges and the faint ghosts where a subject fades out; checked by eye on the astronaut, dog and flower photos. The dog's missing body is a limit of the small model.

- Android: release builds now make one APK per CPU family (arm64-v8a 49.5 MB, armeabi-v7a 47.9 MB, x86 52.1 MB, x86_64 52.5 MB) with the native libraries stored compressed, instead of one 212 MB universal file (ONNX Runtime had pushed it from 57 MB). Debug and CI builds stay universal. Install time did not get worse (x86_64 on an Android 13 emulator: 9.3 to 10.4 s, against 11.6 to 15.5 s for the old file). `docs/ANDROID-DOWNLOAD.md` holds the page text for choosing a file. Unit tests, and all four emulator images (19/19, 7/7, 19/19, 19/19), pass on the new packaging. Cutouts and enlarging were compared on public-domain and CC0 photos on both platforms: Apple's cutout edges are cleaner; Android's are good but softer, with some haloing on busy edges. Real AI upscaling (Real-ESRGAN) is a documented follow-up, not started.

- Native tools: Enlarge Images (Upscale) and Remove Image Backgrounds, folder tools on Apple and Android. Upscale is Lanczos resampling plus an optional light sharpen (Core Image on Apple; pure Kotlin on Android with premultiplied alpha and a strip-by-strip pipeline so memory stays near source plus result), PNG or JPEG, 2x to 4x, into "Blade upscaled". Cutouts are PNGs with a transparent background in "Blade cutouts": Apple uses Vision's foreground mask, Android bundles U²-Net u2netp (Apache 2.0) on ONNX Runtime (MIT; telemetry provider and network-state permission removed from the manifest), model fetched by a pinned, checksummed script. Nine-language strings, unit tests on both (real Core Image output read back, masks, alpha edges, memory-capped skips, folder behaviour), on-device Android tests with the real model.

- Android OCR with Tesseract (owner decision: not ML Kit). Wrapper Tesseract4Android 4.9.0 (Apache 2.0, JitPack repository scoped to that group), `tessdata_fast` data for 9 languages fetched by a pinned, checksummed script (not in git), shared `TextRecognizer` interface with tests. Debug APK grew from 38.5 MB to 77.2 MB (universal, all ABIs, uncompressed assets); a per-ABI release is smaller. THIRD-PARTY.md added.

- Native tool: Batch Convert Video and Audio. Apple: AVFoundation hardware presets (H.264 1080p/720p, HEVC 1080p/4K, audio-only M4A). Android: Media3 Transformer on MediaCodec (new dependency, Apache 2.0, no Play services), SAF folder writes. Output goes to a "Blade converted" folder, originals untouched, already-converted files skipped, never re-reads its own output. Tests: real clips encoded in BladeKit tests (two files in sub-folders, repeat run, audio preset, refusals); Kotlin tests with a fake converter; on-device instrumented tests run the real codecs on the emulators (convert, never scale up, duration, duplicates and rename through `NativeTools.run`).

- Native tool: Read Text from Images (OCR), Apple apps. Vision text recognition on the device over a picked folder of images (up to 500), per-file output, automatic language or a list of codes; tests render real text into PNGs and read it back. Tools can now carry `platforms` so a shell lists only what it can do (Android leaves OCR out until it has a recogniser); a parity test per shell checks its id list against the site pack; folder tools are excluded from Siri and Shortcuts.

- Native tool: Bulk Rename Files. Pick a folder; find and replace, prefix, suffix, per-folder numbering, letter case; extensions kept. Preview first, nothing changes until Apply; clashes and bad names skipped and listed; the old -> new list is printed for undo. Apple and Android, nine-language strings, unit tests on both (planning, collisions, per-folder numbering, preview vs apply on real folders, case-only rename on disk).

- Native tool: Duplicate File Finder. Pick a folder with the system picker; size, then first 64 KB, then full SHA-256; reports sets, copies and reclaimable space; read-only; capped at 250,000 files and five minutes. Apple (`FolderTools`, `FolderPicker` for macOS and iOS) and Android (`Folders`, Storage Access Framework source). Unit tests on both over real temporary folders (identical files, look-alikes with the same first 64 KB, hidden files, minimum size, partial answer, cancelled picker). The system pickers themselves are not automated.
- Fix: native tools in the page no longer run while you type or when the tool opens; only the Run button starts them (a lookup per keystroke or a folder picker on open would have been wrong). Test added.

- Native tool: Find Devices and Services (Bonjour). Lists printers, AirPlay, Chromecast, file shares and smart-home hubs on your own network. Apple: `NWBrowser` plus `NSBonjourServices`; Android: `NsdManager` with a multicast lock held only while listening (two normal permissions). Nine-language strings, unit tests on both platforms (type validation, formatting, injected browser). The system browsers themselves run in the guest and emulator waves.

- Apple: App Intents. Siri, Shortcuts and Spotlight can run 763 tools (Run a Blade Tool with a searchable tool entity and options) and the network checks as typed intents (DNS lookup, certificate check, port check, domain registration, connection timing), with five Siri phrases. A hidden web view runs the same engine as the page, so Pro tools stay locked. Tool manifest written by the web build; headless runner in `src/core/headless.js`; guest tests green on iOS (12 unit, 10 UI) and macOS.

- Apple: native tools group 2 (registration lookup via RDAP, mail server test with STARTTLS through a stream task, local network scan) in BladeKit with unit tests (43 in all). The STARTTLS upgrade is not unit tested on Apple yet.

- Native tools group 2 on Android: Domain and IP Registration Lookup (RDAP), Mail Server Test (SMTP/IMAP/POP3, STARTTLS, certificate; no login, no mail sent) and Local Network Scan (own network only, /24 at most, 16 ports at most), with nine-language strings, safety rules and unit tests (local RDAP, SMTP/IMAP/POP3 and TLS servers). Emulator runs on the NAS with the newest code: three images 13/13; Android 8 skips the bridge cases because its stock WebView is too old for the bridge (as before).

- Apple: native tools group 1 (DNS Lookup, HTTP Request, TLS Certificate Inspector, Port Check, Connection Ping, Wake on LAN) in BladeKit with the same safety rules as Android, the `runNative` bridge call, Pro-only enforcement in the StoreKit provider, a Local Network usage text for iOS, 37 unit tests (local DNS/TCP/HTTP fakes, certificate reader) and two UI cases. Guest runs pending.

- Native-only network tools, group 1 (Android): DNS Lookup, HTTP Request, TLS Certificate Inspector, Port Check, Connection Ping, Wake on LAN. New bridge call `runNative`, safety rules and rate limits in the shell, nine-language strings, unit tests (local servers) and emulator UI cases. The website build never contains them. A refused bridge call now rejects in the page instead of hanging.

- Native Pro split revised (owner rule of 2026-12-13): 95 tools are Pro in the native apps (SEO/site audits, heavy conversion, archives, PDF toolbox, media, and every `native-` tool); 853 stay free; the website is unchanged. The paywall copy and its eight translations describe the new set.

- Android direct: INTERNET permission (native tools use the network) and background licence refresh against the licensing service (refresh within 7 days of expiry, signed revocation list, every 6 hours at most; failures never change access). Docs list exactly what the app contacts; Blade collects no analytics or personal data.

- Docs: Blade Pro direction recorded (native-only tools are Pro; everything the browser runs stays free). Code unchanged until the native tools exist.

- Android direct: licence keys now use the shared licensing service's format (`BLD1`, app id `blade-direct`, account, expiry with a 7-day grace week, `BLDR1` revocations) with its shared test vectors, replacing the earlier private key shape. Nothing had shipped.

- Native apps (not on the website): the engine can run inside a native shell that provides `BladeNative`.
  Tools in the Pro set (418 of 948: images, media, file conversion, files, audits, art, tables, design,
  marketing, data and password hashing) show a paywall with the optional-support note in all 9 languages,
  and the engine refuses to run them until the shell reports the purchase. On the web nothing changes: every
  tool stays free. The Pro set is frozen by a test; a newly Pro tool needs its own product id.
- Apple app (iPhone, iPad, Mac), `apple/`: one SwiftUI project, bundle id `com.wemiller.blade`, serving the
  site offline from `blade://app/`, StoreKit 2 non-consumable `pro_launch` with Family Sharing, Universal
  Purchase. Translated pages are the English page rendered in the URL's language, so the app carries no
  per-language copies (46.7 MB bundled instead of 91.9). Soren suites: `apple-unit`, `apple-web`,
  `apple-build-macos`, `apple-build-ios`, `apple-ui-macos` and `apple-ui-ios` (both in the QA guest: StoreKit purchase, refund and restore on the local test product, and UI tests including a real purchase through the bridge).
- Android app (`android/`), direct (licence key) build first: Kotlin and Jetpack Compose around a WebView, Android 8 and later,
  package `com.wemiller.blade.direct`. The site is bundled and runs offline; Pro unlocks with a signed `BLD1` licence key checked
  on the device (Ed25519 from BouncyCastle, so it works below Android 13), pasted or opened from a `blade://license` link, with
  signed revocation lists for refunds. The paywall and its optional-support note come from the page. 35 JVM tests, lint with
  warnings as errors, release build; emulator tests are written but run only in the QA environment. Key format: `docs/LICENCE.md`.
- Android emulator tests run on the NAS only (`android/scripts/nas-emulator.sh`, Soren suites `android-ui`, `android-ui-lowram`): a KVM container with no network on Android 8, 13 and 15; the app refuses to load on an old WebView.
- The `all` entitlement (gift keys) unlocks every Pro product.
- `DIST_DIR`, `NO_LANG_PAGES` build options and `npm run build:web` for the native shells.

## 1.9.0 — 2026-12-02

- Images: JPEG XL and QOI. Every image tool reads and writes both (Convert Image, Resize, Crop and the
  rest), the File Converter offers them, and there are pages for JPEG XL and QOI to and from PNG and JPG.
  Animated JPEG XL is read as its first frame. In all 9 languages.

## 1.8.0 — 2026-12-02

- File Converter: 7z, RAR, ISO and CAB archives to ZIP, and an extractor that unpacks them (and TAR, ZIP
  and more) into separate files. Old Word files (.doc) to text, HTML, Markdown or DOCX. Old Excel files
  (.xls) to CSV, JSON or XLSX. Password-protected archives are refused with a clear message. In all 9
  languages.

## 1.7.0 — 2026-12-02

- File Converter: drop any file and see what it can become. 70 new conversions: DOCX, ODT, RTF, EPUB,
  PPTX and PDF to text, HTML or Markdown; Markdown, HTML and text to DOCX or EPUB; PDF to PNG or JPG;
  HEIC, TIFF and PSD to PNG or JPG; any picture to BMP; fonts (TTF, OTF, WOFF, EOT); 3D models (STL,
  OBJ, PLY); maps (GPX, KML, GeoJSON, CSV); MessagePack, CBOR, BSON and Parquet; subtitles (ASS, SBV,
  LRC, TTML with SRT and WebVTT). Text Encoding Converter for garbled text, with line endings. In all
  9 languages.

## 1.6.0 — 2026-12-02

- Audio & Video: Audio Converter (MP3, M4A, WAV, Ogg, FLAC), Video Converter (MP4, WebM, MOV, MKV),
  Video Compressor, Trim Audio or Video, Extract Audio from Video, Remove Sound from Video, and
  Audio and Video Info. All of it runs on your device. In all 9 languages.

## 1.10.0 — 2026-12-18

- Code-scanning fixes: tag, comment and `-->` removal now repeats until nothing is left to remove,
  and backslashes are escaped along with `|` and brackets in Markdown tables, link labels and
  redirect patterns. Subtitle and PowerPoint text now decode `&amp;` in the same pass as the other
  entities, so `&amp;lt;` stays `&lt;`.

## 1.5.0 — 2026-12-01

- SEO Report Card and Scan This Page: for Safari and other browsers that block bookmarklets, paste
  the code into the console instead. The Report Card also has a browser extension to download (and a
  prompt for tools that write a Safari extension from a description) and a terminal scanner,
  `blade-scan.mjs`, that saves a scan file. In all 9 languages.

## 1.4.1 — 2026-12-01

- SEO Report Card: a site that slows down readers (answers "too many requests") is no longer
  failed for its sitemap or missing-page check. The scan waits and asks again, and a rule that
  still cannot be read is left out.

## 1.4.0 — 2026-12-01

- SEO Report Card: grades a whole website from A to F, with fixes listed by points lost and a
  report to share. A bookmarklet reads up to 300 pages from the live site, or you can drop the
  site's files. In all 9 languages.

## 1.3.0 — 2026-12-01

- Tables: CSV Editor, merger, splitter, group and total, pivot table, column renamer, calculated
  column, find and replace, cleaner, validator, and Excel to CSV and back.
- File formats: SRT and VTT subtitles, vCard contacts, ICS calendars, Apple, Android and gettext
  translation files, Xcode string catalogs, property lists, patches, front matter, server access
  logs, version numbers and email lists.
- Emoji lookup, and ASCII art from pictures, GIFs, text and ANSI, including safe shell scripts.
- Reduce Animation Frames for GIF, WebP, APNG and, where the browser can read it, animated AVIF.
- Fixed: CSV tools turned tab-separated input into comma-separated output. Joining tables mangled
  quotation marks and multi-line cells.

## 1.2.0 — 2026-12-01

- HTML Validator and CSS Validator, which check against web standards on your device.
- Scan This Page now includes an HTML validation report.

## 1.1.0 — 2026-12-01

New **Site Audits** category, in all 9 languages:

- SEO Page Audit for a page's HTML.
- Accessibility Scan with automated WCAG checks.
- HAR File Analyzer and Lighthouse Report Reader for performance.
- Scan This Page, a bookmarklet that runs the SEO, accessibility and load-speed reports on the page
  you are viewing.

## 1.0.0 — 2026-11-30

First release: 800+ tools in 9 languages, the Forge for chaining them, Apple Shortcuts links,
a command line, per-page share posters and offline support.
