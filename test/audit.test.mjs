// The site audit engines that run without a browser.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { auditSeo } from '../src/tools/lib/audit/seo.js';
import { auditHar, auditLighthouse, auditTimings } from '../src/tools/lib/audit/perf.js';
import { scrubCss } from '../src/tools/lib/audit/a11y.js';
import { bookmarklet, readScan } from '../src/tools/lib/audit/collect.js';
import { toText, counts } from '../src/tools/lib/audit/report.js';
import { ToolError } from '../src/core/values.js';

const titles = (report, severity) => report.findings.filter((f) => f.severity === severity).map((f) => f.title);
const has = (report, severity, pattern) => titles(report, severity).some((x) => pattern.test(x));

const GOOD = `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>Hand forged kitchen knives, made to order</title>
<meta name="description" content="Kitchen knives forged by hand from high carbon steel and made to order in a small workshop.">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="canonical" href="https://example.com/kitchen-knives"><link rel="icon" href="/i.svg">
<link rel="alternate" hreflang="en" href="https://example.com/kitchen-knives"><link rel="alternate" hreflang="x-default" href="https://example.com/kitchen-knives">
<meta property="og:title" content="Knives"><meta property="og:description" content="Forged"><meta property="og:image" content="https://example.com/o.png"><meta property="og:url" content="https://example.com/kitchen-knives">
<meta name="twitter:card" content="summary_large_image">
<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Knife"}]}</script>
</head><body><h1>Kitchen knives</h1><svg><title>icon</title></svg><h2>Steel</h2>
<p>${'forged steel '.repeat(120)}</p><img src="a.jpg" alt="A knife" width="10" height="10">
<a href="/care">Knife care guide</a><a href="https://other.example.org/">Our supplier</a></body></html>`;

test('a well made page has no problems or warnings', async () => {
  const r = await auditSeo(GOOD, { pageUrl: 'https://example.com/kitchen-knives', keyword: 'kitchen knives' });
  assert.deepEqual(titles(r, 'error'), []);
  assert.deepEqual(titles(r, 'warning'), []);
  assert.deepEqual(Object.fromEntries(r.stats.filter(([k]) => /links/.test(k))), { 'Internal links': '1', 'External links': '1' });
});

test('SEO problems are found', async () => {
  const r = await auditSeo(`<html><head><title>A</title><title>B</title><meta name="robots" content="noindex">
<link rel="canonical" href="/a"><link rel="canonical" href="/b"><meta property="og:image" content="/o.png">
<link rel="alternate" hreflang="english" href="/en"><script type="application/ld+json">{oops</script></head>
<body><h2></h2><img src="http://cdn.example.com/x.png"><a href="/x"></a></body></html>`, { pageUrl: 'https://example.com/' });
  for (const pattern of [/2 titles/, /not to index/, /More than one canonical/, /preview image is not a full/, /Invalid hreflang/, /Structured data has errors/, /No main heading/, /Images without alt/, /Insecure files/, /No viewport/]) {
    assert.ok(has(r, 'error', pattern), `missing error ${pattern}`);
  }
  assert.ok(has(r, 'warning', /Links with no text/));
});

test('markup that is not on the page is ignored, and deep nesting is safe', async () => {
  const r = await auditSeo(`<body><template><img src="x"></template><!-- <h1>no</h1> -->${'<div>'.repeat(20000)}deep`);
  assert.ok(!has(r, 'error', /Images without alt/));
  assert.ok(has(r, 'error', /No main heading/));
});

test('SEO input errors are explained', async () => {
  for (const input of ['', '   ', 'https://example.com']) await assert.rejects(auditSeo(input), ToolError);
  await assert.rejects(auditSeo('<p>x</p>', { pageUrl: 'http://[' }), ToolError);
});

const entry = (url, over = {}, response = {}) => ({
  time: 100, timings: { wait: 50 }, request: { url },
  response: { status: 200, httpVersion: 'h2', headers: [], content: { size: 5000, mimeType: 'application/javascript' }, _transferSize: 2000, ...response },
  ...over,
});
const har = (...entries) => JSON.stringify({ log: { entries } });

test('HAR: failures, compression, caching and secrets in addresses', () => {
  const cached = [{ name: 'Cache-Control', value: 'public, max-age=31536000' }, { name: 'Content-Encoding', value: 'br' }];
  const r = auditHar(har(
    entry('https://example.com/ok.js?token=SECRET', {}, { headers: cached }),
    entry('https://example.com/gone.js', {}, { status: 404 }),
    entry('https://example.com/plain.js'),
    entry('http://tracker.example.net/t.js'),
  ));
  const text = toText(r);
  assert.ok(has(r, 'error', /Failed requests: 1/));
  assert.ok(has(r, 'error', /without compression: 2/));
  assert.ok(has(r, 'error', /Insecure requests: 1/));
  assert.ok(has(r, 'warning', /caching: 2/));
  assert.match(text, /tracker\.example\.net/);
  assert.doesNotMatch(text, /SECRET/);
  assert.match(toText(auditHar(har(entry('https://example.com/ok.js?token=SECRET')), { queries: true })), /SECRET/);
});

test('broken report files raise a plain error, never a crash', () => {
  for (const input of ['', 'nope', '{}', '[]', 'null', '{"log":{}}', '{"log":{"entries":[]}}']) assert.throws(() => auditHar(input), ToolError, input);
  for (const input of ['', 'null', '{}', '{"lighthouseVersion":"1"}']) assert.throws(() => auditLighthouse(input), ToolError, input);
  assert.doesNotThrow(() => auditHar('{"log":{"entries":[null,{},{"response":{"headers":"x"}}],"pages":"x"}}'));
  assert.doesNotThrow(() => auditLighthouse('{"lighthouseVersion":"1","categories":{"a":null,"b":{"auditRefs":[null,{"id":"x"}]}},"audits":{"x":null}}'));
  assert.doesNotThrow(() => auditTimings({ resources: [null, { url: 5 }], lcp: 'soon' }));
  assert.doesNotThrow(() => auditTimings(null));
});

test('Lighthouse results inside an API response are read too', () => {
  const lhr = { lighthouseVersion: '13', categories: { seo: { title: 'SEO', score: 1, auditRefs: [{ id: 'a', weight: 1 }] } }, audits: { a: { title: 'Has a `title`', score: 1, scoreDisplayMode: 'binary' } } };
  const r = auditLighthouse(JSON.stringify({ lighthouseResult: lhr }));
  assert.deepEqual(titles(r, 'pass'), ['SEO: Has a title']);
});

test('load timings are graded', () => {
  const r = auditTimings({ lcp: 5000, cls: 0.2, fcp: 900, ttfb: 100, resources: [] }, 'https://example.com/');
  assert.deepEqual([counts(r).error, counts(r).warning, counts(r).pass], [1, 1, 2]);
});

test('CSS in a checked page cannot load anything', () => {
  const out = scrubCss(`@import url(https://x.test/a.css); a{background:url('https://x.test/(1).png')} b{src:URL( //x.test/f.woff )} c{background:url(data:image/png;base64,AA==)} d{background:image-set("https://x.test/2.png" 1x)}`);
  assert.doesNotMatch(out, /x\.test/);
  assert.match(out, /data:image\/png/);
});

test('the bookmarklet is valid script that names only its own Blade address', () => {
  const code = bookmarklet('https://blade.example/tools/blade/ja/page-scan/#old');
  assert.ok(code.startsWith('javascript:'));
  const source = decodeURIComponent(code.slice('javascript:'.length));
  assert.doesNotThrow(() => new Function(source));
  assert.ok(source.endsWith('("https://blade.example/tools/blade/ja/page-scan/#receive","https://blade.example")'));
});

test('a scan from a stranger is checked before use', () => {
  for (const bad of [null, 'x', {}, { blade: 'scan', v: 2, html: '' }, { blade: 'scan', v: 1, html: 5 }]) assert.equal(readScan(bad), null);
  const scan = readScan({ blade: 'scan', v: 1, html: '<p></p>', url: 'javascript:alert(1)', width: 1e9, missingStyles: 'many', perf: 7, css: {} });
  assert.deepEqual(scan, { url: '', html: '<p></p>', css: '', missingStyles: 0, width: 2000, truncated: false, perf: {} });
});
