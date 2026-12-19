# Blade

[![Browsers](https://github.com/blaineam/Blade/actions/workflows/browsers.yml/badge.svg)](https://github.com/blaineam/Blade/actions/workflows/browsers.yml)

**900+ web tools that run entirely in your browser.** No ads, no accounts, no uploads, no tracking.
Chain them into pipelines ("Blades"), share them with a link, call them from Apple Shortcuts, and
use them offline.

Live at **[wemiller.com/tools/blade](https://wemiller.com/tools/blade/)** in English, 简体中文,
日本語, Deutsch, Français, Español, 한국어, Português (Brasil) and Italiano.

## What's inside

| Category | Examples |
|---|---|
| Text | case conversion, sort / dedupe / filter lines, regex, diff, extract, Unicode |
| Encode & Decode | Base64 (whole or line by line), URL, HTML entities, escapes, bases, ciphers |
| Security & Crypto | hashes, HMAC, AES, bcrypt / Argon2, key pairs, JWT, TOTP, passwords |
| Data & Formats | JSON, YAML, TOML, XML, CSV: format, validate, query, convert, generate types; a CSV editor, pivot tables, Excel import and export; contacts, calendars, app translation files and property lists |
| Code | format and minify JavaScript, CSS, HTML, SQL and more; Go, Python, shell, C and Java |
| Web & Network | URL parsing, HTTP reference, subnet math, user agents, server config |
| Generators | UUID / ULID, QR codes, barcodes, placeholder data |
| Color | converters, harmonies, palettes, contrast, color-vision simulation |
| Design & CSS | gradients, shadows, shapes, type scales, SVG graphics |
| Images | convert, compress, resize and edit, **keeping animation** in GIF, APNG and WebP |
| Audio & Video | convert audio and video between MP3, M4A, WAV, Ogg, FLAC, MP4, WebM, MOV and MKV; trim, compress, extract or remove sound; file info |
| PDF & Files | merge, split, rotate PDFs; ZIP, gzip; file inspection |
| Emoji & ASCII Art | emoji lookup in 9 languages; pictures, GIFs and lettering as terminal art |
| Marketing & SEO | UTM links, meta and social tags, schema, copy checks, campaign math |
| Site Audits | whole-site SEO report card, SEO page audit, HTML and CSS validators, accessibility scan, HAR and Lighthouse reports, a scan-this-page bookmarklet |
| Calculators & Units | unit conversion, finance, statistics |
| Date & Time | timestamps, time zones, cron, durations |

## Browser support

Every push, and every Monday, GitHub Actions builds the site and runs the end-to-end tests in `e2e/` in
Chromium (Chrome, Edge), Firefox and WebKit (Safari), with WebKit on both Linux and macOS. The tests open
the real pages and run the tools that lean hardest on the browser: the WebAssembly image codecs, PDF.js,
the libarchive worker, MP3 and Opus encoding, the service worker (offline), the page's security policy
(any blocked request fails the test), downloads, translated pages, and a phone-width layout with no
sideways scrolling. Run them yourself with `npm run build && npm run e2e` (`npx playwright install` first).

What the tests do not prove: they drive Playwright's own builds of each engine, not the Safari or Firefox
you have installed, so a behaviour that only a shipped browser has can still slip through. Two known gaps:
the offline test is skipped in WebKit (Playwright cannot go offline with a service worker there), and
video re-encoding is not in the matrix because Playwright's Chromium has no H.264.

## File conversions

The **File Converter** takes any file and lists everything it can become; each conversion is also its
own page ("HEIC to JPG", "DOCX to Markdown"). Today that covers

- documents: DOCX, ODT, RTF, EPUB, PPTX, old Word (.doc) and PDF to text, HTML or Markdown (a .doc also to DOCX); Markdown, HTML and text to
  DOCX or EPUB; PDF to PNG or JPG
- pictures: HEIC, TIFF and Photoshop (PSD) to PNG or JPG; any picture to BMP; JPEG XL and QOI to and
  from PNG, JPG, WebP, GIF and AVIF (every image tool reads and writes them); plus the existing PNG, JPG,
  WebP, GIF, AVIF and SVG converters. JPEG XL "lossless" is off by one on a few values in smooth
  gradients in the WebAssembly build Blade uses; QOI is exact.
- fonts: TTF, OTF, WOFF and EOT
- 3D models: STL, OBJ and PLY
- maps: GPX, KML, GeoJSON and CSV points
- data: MessagePack, CBOR, BSON and Parquet to and from JSON (Parquet also to CSV); old Excel (.xls) to CSV, JSON or XLSX
- archives: 7z, RAR, ISO and CAB to ZIP, or unpacked into separate files (no password-protected archives: the WebAssembly build of libarchive has no decryption)
- subtitles and lyrics: SRT, WebVTT, ASS, SBV, LRC and TTML
- text encodings and line endings (UTF-8, UTF-16, Windows, Shift_JIS, GBK, Big5, EUC-KR and more)
- audio and video (below)

Everything runs on your device. The list lives in `src/tools/lib/convert/specs.js`: adding a line there
adds a tool, a File Converter entry and (after `node build/pairs.mjs`) its translated names. WOFF2 is
left out because the only WebAssembly builds of its Brotli code create functions at run time, which
Blade's security policy forbids.

## Audio and video

Conversion runs on your device with [Mediabunny](https://mediabunny.dev) and the browser's own codecs
(WebCodecs), plus small MP3, FLAC and AAC encoders for browsers that lack them. Trimming and removing
sound copy the streams without re-encoding when the format allows. What can be read or created depends
on the browser, and the tools say so plainly when it cannot be done. The engine is
`src/tools/lib/media/engine.js`; it also runs under Node for formats that need no codec, which is how
the tests run.

## Site audits

Blade never fetches the site you are checking: browsers don't let one site read another unless it
allows it, Blade's security policy only lets it talk to its own origin, and it has no server. You
give it the page instead, or run a bookmarklet on the site.

| Tool | You give it | It checks |
|---|---|---|
| SEO Report Card | one click on a bookmarklet, or the site's files | the whole site, graded A to F |
| SEO Page Audit | HTML source | titles, descriptions, indexing, canonical, headings, images, links, social tags, hreflang, structured data |
| HTML Validator | HTML source | standards errors such as bad nesting, duplicate IDs and outdated elements (html-validate) |
| CSS Validator | CSS, or HTML with style blocks | syntax, unclosed braces, unknown properties and invalid values (css-tree) |
| Accessibility Scan | HTML source | automated WCAG rules, using the open-source axe-core engine |
| HAR File Analyzer | a network recording | weight, failures, redirects, compression, caching, slow and large files |
| Lighthouse Report Reader | a saved JSON report | scores, key measurements, what to fix first |
| Scan This Page | one click on a bookmarklet | the finished page: SEO, accessibility, load timings and HTML validation |

### SEO Report Card

On a live site, the bookmarklet reads up to 25, 100 or 300 pages of that site from inside it, with
`robots.txt` and the sitemaps, without cookies. It skips links that look like they do something
(sign out, unsubscribe, add to cart). You can also drop a ZIP or the HTML files of a built site.

Browsers that block bookmarklets (Safari does) have three other ways to start the same crawl: paste
the code into the site's console, load the small extension (a ZIP of a manifest, a background script
and the crawler; Safari needs `xcrun safari-web-extension-converter` to wrap it), or run
`node blade-scan.mjs https://example.com` from a terminal, which saves a scan file to open in the
Report Card. All of them are generated from the same crawler, so they cannot drift apart. The
Report Card also offers a prompt that describes the extension, with its code, for tools that write
a Safari extension from a description. Scan This Page has the console option too.

Rules cover crawling and indexing (25), page content (30), links and structure (18), mobile and
speed (15) and sharing and rich results (12). A rule scores the share of pages that pass it, with
broken links and server errors counted five times over. Rules that cannot be checked are left out,
not passed. A site that blocks the home page from search cannot score above 40, and one without
HTTPS cannot score above 69. The report lists fixes by points lost and exports to a printable HTML
page, CSV, JSON or text.

The score is Blade's own. It does not measure rankings, backlinks or keywords. Pages are read as
the server sends them, so content added by scripts is not seen.

### One page at a time

The Scan This Page bookmarklet hands the page to a new Blade tab with `postMessage`. It leaves out form entries,
script code and query strings in file addresses, but the page's text and links are included. If a
site cuts the link between the tabs, it saves a scan file to open in Blade.

Neither validator is the W3C's own checker. That is an online service, so using it would mean
sending your page to another server. These run on your device and can disagree with it.
html-validate normally checks its own settings by generating code, which Blade's Content Security
Policy forbids, so the build replaces that part (`build/stubs.mjs`) and a test confirms the results
are unchanged.

The accessibility scan works on a copy of the page with scripts, event handlers and remote files
removed, inside a frame with its own Content Security Policy. So images, frames and interactive
behavior are not tested, and automated rules find only some problems.

## Tables

CSV tools keep the input's delimiter unless you choose another, so tab-separated data stays
tab-separated. The Excel tools read and write cell values only: formatting, charts and formulas are
not carried over (reading a formula gives the value the spreadsheet saved), and text written to a
workbook is always stored as text, never as a formula. Old `.xls` files are not supported.

## Terminal art

Scripts and pasteable commands are rebuilt from characters and colors alone: text can't run, and
terminal control codes other than color are removed. They use `printf`, and the tests run them in
`sh`, `bash`, `zsh` and `dash`. Older terminal apps may need the 256-color setting.

## Blades

A Blade is an ordered set of tools; each step's output is the next step's input. Write one in the
[Forge](https://wemiller.com/tools/blade/forge/) by clicking, or type it like a shell command:

```
trim-lines | remove-empty-lines | dedupe-lines | sort-lines | base64-encode --each
```

`--each` runs a text step once per line. The same Blade as a link:

```
https://wemiller.com/tools/blade/forge/#b=trim-lines/remove-empty-lines/dedupe-lines/sort-lines/base64-encode;each
```

Everything after `#` stays in the browser. Steps are separated by `/`, options by `;`.

| Fragment key | Meaning |
|---|---|
| `b=` | the steps, in link form |
| `cmd=` | the steps as a URL-encoded command |
| `name=` | a title |
| `in=` / `in64=` | input, URL-encoded or URL-safe Base64 |
| `from=clipboard` | offer a button that reads the clipboard |
| `run=1` | run on open (use with `/run/`) |
| `return=` | name of an Apple Shortcut to hand the result to |

Options holding secrets (passphrases, keys) are never written into links.

## Apple Shortcuts

Open `…/tools/blade/run/#b=<steps>&run=1&in=<URL-encoded text>`. Add `return=<Shortcut name>` to get
the result back into a Shortcut. The full recipe is on the
[Shortcuts page](https://wemiller.com/tools/blade/shortcuts/). On a Mac you can skip the browser with
**Run Shell Script**:

```bash
node ~/Blade/bin/blade.mjs 'json-sort-keys | json-minify'
```

## Social previews

Every tool, category and ready-made Blade has its own page with a title, description and
1200×630 poster, so a shared link looks right. A custom Blade lives after the `#`, which link
previews never see, so it shows the Forge or runner poster.

## Privacy and safety

Tools run in your browser. The Content Security Policy only lets pages talk to Blade's own origin,
and no tool evaluates what you type. A link from someone else can choose tools, options and input
text; it cannot run code. Sending a result to a Shortcut takes a tap until you choose to trust that
Shortcut's name. A pathological regular expression (including one from a link) can freeze its tab;
closing the tab is the fix.

## Development

```bash
npm ci
```

```bash
npm test
```

```bash
npm run build
```

```bash
npm run serve
```

The build writes a static site to `dist/`. To host it elsewhere, set `SITE_ORIGIN` and `BASE_PATH`
(for example `SITE_ORIGIN=https://example.com BASE_PATH=/ npm run build`). `NO_OG=1` skips posters.

- Adding a tool: [docs/TOOL-API.md](docs/TOOL-API.md)
- Translations: [docs/TRANSLATING.md](docs/TRANSLATING.md)

## Deployment

wemiller.com pulls from this public repo, so no tokens or secrets are needed here. Its daily mirror
workflow (which can also be run by hand) tests `main`, and when it passes records the commit in
`tools/blade.lock`. The site's deploy builds that commit into `/tools/blade/`.

## License

GNU AGPL-3.0-or-later, see [LICENSE](LICENSE). Bundled libraries keep their own licenses, listed in `licenses.txt` on the built site.
