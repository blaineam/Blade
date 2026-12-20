// In the native apps the web tools take a page address, host or IP and the shell fetches it; on the website they never do.
process.env.BLADE_NATIVE = '1';
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { loadTools } from '../build/load.mjs';
import { initEntitlements } from '../src/core/pro.js';

await loadTools();
await initEntitlements({ entitlement: async () => ['pro_launch'] });
const { runNative } = await import('../src/core/headless.js');
const { asAddress, webKind } = await import('../src/core/webinput.js');

const PAGE = '<!doctype html><html lang="en"><head><title>Hello page</title><meta name="description" content="A page about hello."></head><body><h1>Hello</h1><table><tr><th>A</th></tr><tr><td>1</td></tr></table></body></html>';
const calls = [];
beforeEach(() => {
  calls.length = 0;
  globalThis.BladeNative = {
    runNative: async (id, input) => {
      calls.push([id, input]);
      if (id !== 'native-fetch') throw new Error('unexpected ' + id);
      if (input.endsWith('/robots.txt')) return JSON.stringify({ url: input, status: 200, headers: '', body: 'User-agent: *\nDisallow: /private/' });
      if (input.endsWith('/sitemap.xml')) return JSON.stringify({ url: input, status: 200, headers: '', body: '<urlset><url><loc>https://example.com/a</loc></url></urlset>' });
      return JSON.stringify({ url: 'https://example.com/final', status: 200, headers: 'Strict-Transport-Security: max-age=1\nServer: demo', body: PAGE });
    },
  };
});
afterEach(() => { delete globalThis.BladeNative; });

test('addresses are recognised, pasted source is not', () => {
  assert.equal(asAddress('https://example.com/a'), 'https://example.com/a');
  assert.equal(asAddress('example.com/path?x=1'), 'https://example.com/path?x=1');
  assert.equal(asAddress('93.184.216.34'), 'https://93.184.216.34');
  assert.equal(asAddress('<html></html>'), null);
  assert.equal(asAddress('two words'), null);
  assert.equal(asAddress('User-agent: *'), null);
  assert.equal(asAddress(''), null);
});

test('every page-reading tool has a kind', () => {
  for (const id of ['seo-audit', 'accessibility-scan', 'html-validate', 'html-table-to-csv', 'security-headers-check', 'robots-txt-tester', 'sitemap-url-extractor']) assert.ok(webKind(id), id);
  assert.equal(webKind('base64-encode'), null);
});

test('SEO audit runs from an address typed as the input, and from the Page address option with an empty input', async () => {
  let r = await runNative('seo-audit', 'https://example.com/', [], {});
  assert.match(r.text, /Hello page/);
  assert.deepEqual(calls[0], ['native-fetch', 'https://example.com/']);
  calls.length = 0;
  r = await runNative('seo-audit', '', [], { url: 'example.com' });
  assert.match(r.text, /Hello page/);
  assert.deepEqual(calls[0], ['native-fetch', 'https://example.com']);
});

test('HTML tools, headers, robots and sitemap tools each fetch what they read', async () => {
  assert.match((await runNative('html-table-to-csv', 'https://example.com', [], {})).text, /A\n1/);
  assert.match((await runNative('security-headers-check', 'https://example.com', [], {})).text, /✓ strict-transport-security/i);
  assert.match((await runNative('robots-txt-tester', 'https://example.com/private/x.html', [], {})).text, /Blocked/);
  assert.deepEqual(calls.at(-1), ['native-fetch', 'https://example.com/robots.txt']);
  assert.match((await runNative('sitemap-url-extractor', 'example.com', [], {})).text, /https:\/\/example\.com\/a/);
  assert.deepEqual(calls.at(-1), ['native-fetch', 'https://example.com/sitemap.xml']);
});

test('pasted source is used as it is, and the website (no shell) never fetches', async () => {
  const r = await runNative('seo-audit', PAGE, [], {});
  assert.match(r.text, /Hello page/);
  assert.equal(calls.length, 0);
  delete globalThis.BladeNative;
  await assert.rejects(() => runNative('seo-audit', 'https://example.com/', [], {}), /./);
});
