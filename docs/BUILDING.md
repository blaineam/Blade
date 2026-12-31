# Building and testing Blade

For when you want to run your own copy, or check that a change didn't break anything.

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

- Adding a tool: [TOOL-API.md](TOOL-API.md)
- Translations: [TRANSLATING.md](TRANSLATING.md)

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

## Deployment

wemiller.com pulls from this public repo, so no tokens or secrets are needed here. Its daily mirror
workflow (which can also be run by hand) tests `main`, and when it passes records the commit in
`tools/blade.lock`. The site's deploy builds that commit into `/tools/blade/`.

## The apps

The same tools also run inside native apps. [NATIVE.md](NATIVE.md) explains how, and [the Apple notes](../apple/README.md) have the commands.
