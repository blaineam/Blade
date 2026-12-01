// The SEO Report Card: robots.txt rules, grading, site files and the crawler bookmarklet.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gradeSite, robotsRules, robotsAllows, letter } from '../src/tools/lib/audit/site-grade.js';
import { collectSite, siteBookmarklet, readSiteScan } from '../src/tools/lib/audit/site-collect.js';
import { scanFromFiles } from '../src/tools/lib/audit/site-files.js';
import { siteText, siteHtml, sitePagesCsv } from '../src/tools/lib/audit/site-export.js';
import { makeFile, ToolError } from '../src/core/values.js';

const ORIGIN = 'https://shop.example';
const words = (seed) => Array.from({ length: 200 }, (_, i) => `${seed}${i}`).join(' ');

/** A page that passes every rule, unless told otherwise. */
const good = (path, name, { links = ['/', '/knives', '/care'], head = '', body = '', title = `${name} from a small forge` } = {}) => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${title}</title><meta name="description" content="A page about ${name}, written for people who care about good kitchen tools.">
<meta name="viewport" content="width=device-width, initial-scale=1"><link rel="canonical" href="${ORIGIN}${path}"><link rel="icon" href="/i.svg">
<meta property="og:title" content="${name}"><meta property="og:description" content="${name}"><meta property="og:image" content="${ORIGIN}/o.png"><meta name="twitter:card" content="summary">
<script type="application/ld+json">{"@type":"WebPage"}</script>${head}</head>
<body><h1>${name}</h1><p>${words(name.replace(/\W/g, ''))}</p>${links.map((l) => `<a href="${l}">Visit ${l}</a>`).join('')}${body}</body></html>`;

const goodScan = (over = {}) => {
  const paths = [['/', 'Home'], ['/knives', 'Knives'], ['/care', 'Care']];
  return {
    blade: 'site', v: 1, source: 'crawl', origin: ORIGIN, start: `${ORIGIN}/`, complete: true, unchecked: 0,
    pages: paths.map(([path, name], i) => ({ url: `${ORIGIN}${path}`, status: 200, ms: 120, bytes: 4000, depth: i ? 1 : 0, headers: { 'content-encoding': 'br' }, html: good(path, name) })),
    robots: { status: 200, text: `User-agent: *\nDisallow: /private/\nSitemap: ${ORIGIN}/sitemap.xml`, html: false },
    sitemaps: [{ url: `${ORIGIN}/sitemap.xml`, status: 200, valid: true, urls: 3 }],
    listed: paths.map(([path]) => `${ORIGIN}${path}`), namedSitemap: true, probe404: { status: 404 },
    ...over,
  };
};

const check = (result, id) => result.checks.find((c) => c.id === id);

test('robots.txt: the crawler’s own group, wildcards, anchors and the longest match', () => {
  const text = 'User-agent: *\nDisallow: /\n\nUser-agent: Googlebot\nUser-agent: other\nDisallow: /admin\nAllow: /admin/public\nDisallow: /*.pdf$\n';
  const rules = robotsRules(text);
  assert.equal(robotsAllows(rules, '/'), true);
  assert.equal(robotsAllows(rules, '/admin/x'), false);
  assert.equal(robotsAllows(rules, '/admin/public/x'), true);
  assert.equal(robotsAllows(rules, '/files/a.pdf'), false);
  assert.equal(robotsAllows(rules, '/files/a.pdf?x=1'), true);
  assert.equal(robotsAllows(robotsRules(text, 'somebot'), '/anything'), false);
  assert.equal(robotsAllows(robotsRules('User-agent: *\nDisallow:'), '/anything'), true);
});

test('letter grades', () => {
  assert.deepEqual([100, 90, 89, 80, 70, 60, 59, 0].map(letter), ['A', 'A', 'B', 'B', 'C', 'D', 'F', 'F']);
});

test('a well made site scores 100', async () => {
  const r = await gradeSite(goodScan());
  assert.deepEqual(r.checks.filter((c) => c.score < 1).map((c) => c.id), []);
  assert.equal(r.score, 100);
  assert.equal(r.grade, 'A');
  assert.equal(r.cap, null);
  assert.equal(r.pagesGraded, 3);
});

test('faults cost points that add up, and name the pages', async () => {
  const scan = goodScan();
  scan.pages[1].html = good('/knives', 'Knives', { title: 'Home from a small forge', links: ['/', '/care', '/gone', '/old'] });
  scan.pages[1].ms = 3000;
  scan.pages.push({ url: `${ORIGIN}/gone`, status: 404, headers: {} });
  scan.pages.push({ url: `${ORIGIN}/old`, status: 200, final: `${ORIGIN}/care`, headers: {} });
  scan.probe404 = { status: 200 };
  const r = await gradeSite(scan);
  assert.ok(r.score < 100);
  const lost = r.checks.reduce((n, c) => n + c.lost, 0);
  const exact = 100 - lost;
  assert.ok(r.score <= exact + 1e-6 && r.score > exact - 1, `score ${r.score} against ${exact}`);
  assert.deepEqual(check(r, 'title-unique').affected.map((a) => a.url).sort(), [`${ORIGIN}/`, `${ORIGIN}/knives`]);
  assert.match(check(r, 'broken').affected[0].note, /404[\s\S]*\/knives/);
  assert.match(check(r, 'redirects').affected[0].note, /\/care/);
  assert.equal(check(r, 'soft-404').score, 0);
  assert.equal(check(r, 'response').passed, 2);
  assert.ok(r.pages[0].url === `${ORIGIN}/knives` && r.pages[0].issues.includes('response'));
});

test('a site kept out of search cannot score well', async () => {
  const blocked = await gradeSite(goodScan({ robots: { status: 200, text: 'User-agent: *\nDisallow: /', html: false } }));
  assert.equal(blocked.score, 40);
  assert.equal(blocked.grade, 'F');
  assert.match(blocked.cap.reason, /robots\.txt/);

  const hidden = goodScan();
  hidden.pages[0].headers = { 'x-robots-tag': 'noindex' };
  assert.match((await gradeSite(hidden)).cap.reason, /home page/);

  const plain = JSON.parse(JSON.stringify(goodScan()).replaceAll('https://shop.example', 'http://shop.example'));
  const r = await gradeSite(plain);
  assert.equal(r.score, 69);
  assert.equal(r.grade, 'D');
});

test('rules that cannot be checked are left out rather than passed', async () => {
  const r = await gradeSite({ source: 'page', origin: 'https://site.invalid', start: 'https://site.invalid/', pages: [{ url: 'https://site.invalid/', status: 200, html: good('/', 'Home'), headers: {} }] });
  for (const id of ['https', 'sitemap', 'robots-file', 'broken', 'response', 'compression', 'orphans', 'title-unique']) assert.equal(check(r, id), undefined, id);
  assert.match(r.limits[0], /one page only/);
});

test('a site that limits how fast it is read is not failed for it', async () => {
  const r = await gradeSite(goodScan({ sitemaps: [{ url: `${ORIGIN}/sitemap.xml`, status: 429, valid: false, urls: 0 }], listed: [], probe404: { status: 429 } }));
  assert.equal(check(r, 'sitemap'), undefined);
  assert.equal(check(r, 'soft-404'), undefined);
});

test('an unfinished scan does not call pages unlinked', async () => {
  const r = await gradeSite(goodScan({ complete: false, unchecked: 40 }));
  assert.equal(check(r, 'orphans'), undefined);
  assert.equal(check(r, 'depth'), undefined);
  assert.ok(r.limits.some((l) => l.includes('40')));
});

test('refused and empty scans are explained', async () => {
  await assert.rejects(gradeSite(goodScan({ pages: [{ url: `${ORIGIN}/`, status: 403, headers: {} }] })), /403/);
  await assert.rejects(gradeSite(goodScan({ pages: [] })), ToolError);
});

const site = (files) => Object.entries(files).map(([name, text]) => makeFile(name, text, 'text/html'));

test('site files: clean addresses match files, and missing pages are broken links', async () => {
  const scan = await scanFromFiles(site({
    'index.html': good('/', 'Home', { links: ['/knives', 'care.html', '/gone', '/photo.jpg', '/knives?from=home'] }),
    'knives.html': good('/knives', 'Knives', { links: ['/', '/care'] }),
    'care.html': good('/care', 'Care', { links: ['/', '/knives'] }),
    '404.html': '<title>Not found</title>',
    'robots.txt': 'User-agent: *\nAllow: /\nSitemap: https://shop.example/sitemap.xml',
    'sitemap.xml': `<urlset><url><loc>${ORIGIN}/</loc></url><url><loc>${ORIGIN}/knives</loc></url><url><loc>${ORIGIN}/care</loc></url></urlset>`,
  }), 'shop.example');
  const r = await gradeSite(scan);
  assert.equal(r.pagesGraded, 3);
  assert.deepEqual(check(r, 'broken').affected.map((a) => a.url), [`${ORIGIN}/gone`]);
  for (const id of ['sitemap-clean', 'sitemap-cover', 'canonical-target', 'orphans']) assert.equal(check(r, id).score, 1, `${id}: ${JSON.stringify(check(r, id).affected)}`);
  for (const id of ['response', 'redirects', 'soft-404']) assert.equal(check(r, id), undefined, id);
});

test('site files: a build folder inside a ZIP, and one page on its own', async () => {
  const { zipSync, strToU8 } = await import('fflate');
  const zip = zipSync({ 'dist/index.html': strToU8(good('/', 'Home', { links: ['/a/'] })), 'dist/a/index.html': strToU8(good('/a/', 'About', { links: ['/'] })), '__MACOSX/dist/index.html': strToU8('x') });
  const scan = await scanFromFiles([makeFile('site.zip', zip, 'application/zip')]);
  assert.deepEqual(scan.pages.map((p) => p.url), ['https://site.invalid/', 'https://site.invalid/a/']);
  const one = await scanFromFiles(site({ 'page.html': good('/', 'Home') }));
  assert.equal(one.source, 'page');
  await assert.rejects(scanFromFiles(site({ 'notes.txt': 'x' })), ToolError);
});

test('exports escape what the graded site wrote', async () => {
  const scan = goodScan();
  scan.pages[1].html = good('/knives', 'Knives', { title: '=HYPERLINK("x")' }).replace('<h1>', '<img src="&quot;><script>alert(1)</script>"><h1>');
  const r = await gradeSite(scan);
  const html = siteHtml(r);
  assert.doesNotMatch(html, /<script/i);
  assert.match(html, /default-src 'none'/);
  assert.match(sitePagesCsv(r), /"'=HYPERLINK\(""x""\)"/);
  assert.match(siteText(r), /\/100/);
});

test('a site scan from a stranger is checked before use', () => {
  for (const bad of [null, {}, { blade: 'site', v: 1, pages: [] }, { blade: 'site', v: 1, pages: 'x', origin: ORIGIN }, { blade: 'site', v: 1, pages: [], origin: 'javascript:alert(1)' }]) assert.equal(readSiteScan(bad), null);
  const scan = readSiteScan({ blade: 'site', v: 1, origin: ORIGIN, pages: [null, { url: 'file:///etc/passwd' }, { url: `${ORIGIN}/`, status: 'x', html: 9, depth: -1, headers: { evil: 'x' }, final: 'data:x' }], sitemaps: 'x', listed: [1, 'a'], robots: 4, probe404: {}, unchecked: -5, aliases: { a: 'b' } });
  assert.deepEqual(scan.pages, [{ url: `${ORIGIN}/`, status: 0, type: '', depth: null, headers: {} }]);
  assert.deepEqual([scan.sitemaps, scan.listed, scan.robots, scan.probe404, scan.unchecked, scan.aliases], [[], ['a'], null, null, 0, undefined]);
});

test('the site bookmarklet is valid script that names only its own Blade address', () => {
  const code = siteBookmarklet('https://blade.example/tools/blade/seo-report/', 300);
  const source = decodeURIComponent(code.slice('javascript:'.length));
  assert.doesNotThrow(() => new Function(source));
  assert.ok(source.endsWith('("https://blade.example/tools/blade/seo-report/#receive","https://blade.example",300)'));
});

// Runs the crawler against a made-up site. Node has no DOMParser, so this takes the fallback path.
async function crawl(routes, max = 100) {
  const asked = [];
  const sent = [];
  let listener;
  let done;
  const finished = new Promise((resolve) => { done = resolve; });
  const tab = { closed: false, postMessage: (message) => { sent.push(message); if (message.blade === 'site') done(message); } };
  const fakes = {
    window: {
      open: () => { queueMicrotask(() => listener({ source: tab, origin: 'https://blade.example', data: { blade: 'scan-ready' } })); return tab; },
      addEventListener: (_name, fn) => { listener = fn; },
      removeEventListener: () => {},
    },
    document: { title: 'My shop' },
    location: { origin: ORIGIN, href: `${ORIGIN}/care?ref=1#top` },
    fetch: async (url, options) => {
      asked.push({ url, credentials: options.credentials });
      const path = url.slice(ORIGIN.length);
      const route = routes[path] ?? { status: 404, body: 'no' };
      const headers = new Map(Object.entries({ 'content-type': route.type || 'text/html; charset=utf-8', ...route.headers }));
      return { status: route.status || 200, ok: !route.status || route.status < 300, url: route.final ? ORIGIN + route.final : url, redirected: !!route.final, headers, text: async () => route.body || '' };
    },
  };
  const before = new Map(Object.keys(fakes).map((k) => [k, Object.getOwnPropertyDescriptor(globalThis, k)]));
  for (const [k, v] of Object.entries(fakes)) Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
  try {
    collectSite('https://blade.example/seo-report/#receive', 'https://blade.example', max);
    const scan = await finished;
    await new Promise((resolve) => setImmediate(resolve));
    return { scan, asked, sent, title: fakes.document.title };
  } finally {
    for (const [k, d] of before) { if (d) Object.defineProperty(globalThis, k, d); else delete globalThis[k]; }
  }
}

const html = (links) => `<html><head><title>T</title><script>secret()</script></head><body><input type="text" value="private">${links.map((l) => `<a href="${l}">x</a>`).join('')}</body></html>`;

const ROUTES = {
  '/robots.txt': { type: 'text/plain', body: `User-agent: *\nDisallow:\nSitemap: ${ORIGIN}/map.xml\nSitemap: https://cdn.example/far.xml` },
  '/map.xml': { type: 'application/xml', body: `<sitemapindex><sitemap><loc>${ORIGIN}/map-pages.xml</loc></sitemap></sitemapindex>` },
  '/map-pages.xml': { type: 'application/xml', body: `<urlset><url><loc>${ORIGIN}/hidden</loc></url></urlset>` },
  '/': { body: html(['/a', '/a#part', '/care', '/logout', '/cart?add-to-cart=3', '/photo.jpg', 'https://other.example/', 'mailto:x@y.z', '/moved', '/data']) },
  '/a': { body: html(['/b', '/']) },
  '/b': { body: html([]) },
  '/care': { body: html([]) },
  '/care?ref=1': { body: html([]) },
  '/moved': { final: '/a', body: html(['/b']) },
  '/data': { type: 'application/zip' },
  '/sitemap.xml': { type: 'application/xml', body: `<urlset><url><loc>${ORIGIN}/a</loc></url></urlset>` },
  '/hidden': { body: html([]), headers: { 'x-robots-tag': 'noindex' } },
};

test('the crawler reads one site without cookies, and leaves action links alone', async () => {
  const { scan, asked, sent, title } = await crawl(ROUTES);
  assert.ok(asked.every((a) => a.credentials === 'omit' && a.url.startsWith(`${ORIGIN}/`)));
  assert.ok(!asked.some((a) => /logout|add-to-cart|photo/.test(a.url)));
  assert.equal(new Set(asked.map((a) => a.url)).size, asked.length, 'nothing is asked for twice');
  const page = (path) => scan.pages.find((p) => p.url === ORIGIN + path);
  assert.deepEqual(['/', '/a', '/b'].map((p) => page(p).depth), [0, 1, 2]);
  assert.equal(page('/hidden').depth, null);
  assert.equal(page('/hidden').headers['x-robots-tag'], 'noindex');
  assert.equal(page('/moved').final, `${ORIGIN}/a`);
  assert.equal(page('/data').html, undefined);
  assert.doesNotMatch(JSON.stringify(scan.pages), /secret\(\)|private/);
  // The usual sitemap is read even though robots.txt names a different one.
  assert.deepEqual(scan.listed, [`${ORIGIN}/a`, `${ORIGIN}/hidden`]);
  assert.equal(scan.partialSitemaps, false);
  assert.equal(scan.sitemaps.filter((s) => s.elsewhere).length, 1);
  assert.equal(scan.namedSitemap, true);
  assert.equal(scan.probe404.status, 404);
  assert.equal(scan.unchecked, 0);
  assert.ok(sent.some((m) => m.blade === 'crawl-progress'));
  assert.equal(title, 'My shop');
  const result = await gradeSite(readSiteScan(scan));
  assert.ok(result.score < 70);
});

test('the crawler stops at its page limit and says what it left out', async () => {
  const { scan } = await crawl(ROUTES, 3);
  assert.equal(scan.pages.length, 3);
  assert.ok(scan.unchecked > 0);
  assert.equal(readSiteScan(scan).complete, false);
});

test('the terminal scanner and the extension are valid code built from the same crawler', async () => {
  const { scannerScript } = await import('../src/tools/lib/audit/site-cli.js');
  const { makeZip, extensionFiles, extensionPrompt } = await import('../src/tools/lib/audit/site-extension.js');
  const { siteSnippet } = await import('../src/tools/lib/audit/site-collect.js');
  const { readZip } = await import('../src/tools/lib/files/zip.js');
  assert.doesNotThrow(() => new Function(siteSnippet('https://blade.example/seo-report/', 100)));
  assert.match(scannerScript(), /^#!\/usr\/bin\/env node/);
  const files = extensionFiles('https://blade.example/seo-report/', 25);
  assert.deepEqual(Object.keys(files), ['manifest.json', 'background.js', 'crawler.js', 'README.txt']);
  const manifest = JSON.parse(files['manifest.json']);
  assert.deepEqual(manifest.permissions, ['activeTab', 'scripting']);
  assert.ok(!manifest.host_permissions && !manifest.content_scripts);
  assert.match(files['crawler.js'], /blade\.example\/seo-report\/#receive/);
  assert.match(extensionPrompt('https://blade.example/seo-report/'), /crawler\.js/);
  const entries = readZip(makeZip(files));
  assert.deepEqual(entries.map((e) => e.name), Object.keys(files));
});
