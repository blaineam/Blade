# Blade for Apple

Blade: Web Tools for iPhone, iPad and Mac. See `docs/NATIVE.md` (Apple app section).

```sh
npm run build:web                     # the site for the shell -> apple/build/web
cd apple && xcodegen generate         # project from project.yml
swift test --package-path BladeKit    # logic tests
```

The store build adds the Miller Suite layer and needs private inputs: see `project.suite.yml`.

UI tests run only in the QA guest: `soren run <repo> apple-ui-macos`.
