// Blade QA: unit tests, the production build, the Playwright e2e suite, and a Hank browser smoke
// (the built site served locally and opened in Chrome through Hank, which queues browser use).
export default {
  name: 'Blade',
  suites: {
    unit: { type: 'cmd', cmd: 'npm', args: ['test'], description: 'node --test over test/*.test.mjs', tags: ['regression'] },
    build: { type: 'cmd', cmd: 'npm', args: ['run', 'build'], description: 'static build of every tool page', tags: ['regression'] },
    e2e: { type: 'cmd', cmd: 'npx', args: ['playwright', 'test', '--project=chromium'], lease: 'web', description: 'Playwright in Chrome: shell, tools, files, SEO', tags: ['regression'] },
    // WebKit's WebAssembly-heavy specs time out when the Mac is loaded; CI runs one job per engine. Informational here.
    'e2e-webkit': { type: 'cmd', cmd: 'npx', args: ['playwright', 'test', '--project=webkit'], lease: 'web', description: 'Playwright in WebKit (Safari engine)', tags: ['cross-browser'] },
    'e2e-firefox': { type: 'cmd', cmd: 'sh', args: ['-c', 'ls "$HOME/Library/Caches/ms-playwright" | grep -q firefox || { echo "soren-skip: Playwright Firefox is not installed (npx playwright install firefox)"; exit 0; }; exec npx playwright test --project=firefox'], lease: 'web', description: 'Playwright in Firefox', tags: ['cross-browser'] },
    'hank-web': {
      tags: ['regression'], type: 'hank', flow: 'qa/home.flow.json', out: 'soren-artifacts/hank-web', lease: 'web',
      description: 'built site opened in Chrome via Hank: home renders, search page loads, screenshots kept',
      serve: { cmd: 'node', args: ['build/serve.mjs'], url: 'http://127.0.0.1:{port}', ready: '/tools/blade/' },
    },
  },
  release: { requireGreen: ['unit', 'build', 'e2e', 'hank-web'] },
};
