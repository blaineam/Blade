# Contributing to Blade

Blade is a set of hundreds of web tools that run entirely in your browser, which you can chain into pipelines and share with a link. Thank you for thinking about helping. Small fixes, bug reports and good questions are all welcome.

## Before you start

- Please read our [Code of Conduct](CODE_OF_CONDUCT.md). Be kind; assume good intent.
- For anything bigger than a small fix, please **open an issue first** so we can talk about the approach
  before you spend a week on it.
- Found a security problem? Do not open a public issue. Follow [SECURITY.md](SECURITY.md) instead.

## Build and test

You need Node.js and npm.

```sh
npm ci
npm test            # unit tests
npm run build       # builds the static site into dist/
npm run serve       # try it locally
npm run e2e         # browser tests (Playwright)
npm run check       # tests and a build
```

Adding a tool is described in [docs/TOOL-API.md](docs/TOOL-API.md), and adding or fixing a translation in [docs/TRANSLATING.md](docs/TRANSLATING.md).

## Style

Follow the existing tools in `src/tools`. Everything must stay in the browser: no network calls with the user's input, no tracking, and no third-party scripts. Every new tool needs a test and its text in all the languages Blade ships.

## Proposing a change

1. Fork the repository and make a branch.
2. Keep the change focused: one idea per pull request, with the tests that go with it.
3. Run the checks above, then open a pull request that says what changed and why.

## License of your contribution

Blade is licensed under the [GNU AGPL, version 3 or later](LICENSE). Outside contributions also need the [contributor agreement](CLA.md), so the app can stay on the app stores. Tick its box in your pull request.

The name, icon and artwork are not licensed: see [TRADEMARKS.md](TRADEMARKS.md).

## Reporting a bug

Open an issue and tell us what you did, what you expected, what happened instead, and your version and
device or system. A screenshot or log helps. Please leave personal data out of it.

Thanks again. We are glad you are here.
