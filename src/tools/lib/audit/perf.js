// Performance reports from three sources: a HAR network recording, a saved Lighthouse report, and
// the load timings a page scan collects. HAR files hold cookies and tokens; nothing leaves the page.
import { t } from '../../../core/i18n.js';
import { ToolError, formatBytes } from '../../../core/values.js';
import { createReport, num } from './report.js';

const MAX_ENTRIES = 10_000;
export const ms = (v) => (v >= 1000 ? `${num(v / 1000, 2)} s` : `${num(v)} ms`);
const TEXTUAL = new Set(['document', 'script', 'style', 'data']);
const STATIC = new Set(['script', 'style', 'image', 'font', 'media']);

export function kindOf(mime = '', url = '', hint = '') {
  const m = mime.toLowerCase();
  if (m.includes('html')) return 'document';
  if (m.includes('css') || /\.css($|\?)/i.test(url)) return 'style';
  if (/javascript|ecmascript/.test(m) || /\.m?js($|\?)/i.test(url)) return 'script';
  if (m.startsWith('image/') || /\.(png|jpe?g|gif|webp|avif|svg|ico)($|\?)/i.test(url)) return 'image';
  if (m.includes('font') || /\.(woff2?|ttf|otf)($|\?)/i.test(url)) return 'font';
  if (/^(video|audio)\//.test(m) || /\.(mp4|webm|mp3|m4a|m3u8)($|\?)/i.test(url)) return 'media';
  if (/json|xml/.test(m) || hint === 'xmlhttprequest' || hint === 'fetch') return 'data';
  return 'other';
}

const kindLabel = (k) => ({
  document: t('HTML'), style: 'CSS', script: 'JavaScript', image: t('Images'), font: t('Fonts'), media: t('Video and audio'), data: t('Data'), other: t('Other'),
})[k];

/** Query strings often carry tokens, so they are left out unless asked for. */
export function shortUrl(url, queries = false) {
  let s = String(url);
  if (s.startsWith('data:')) return `${s.slice(0, 40)}…`;
  if (!queries) s = s.replace(/[?#].*$/, (q) => (q[0] === '?' ? '?…' : ''));
  return s.length > 140 ? `${s.slice(0, 90)}…${s.slice(-45)}` : s;
}

const hostOf = (url) => { try { return new URL(url).host; } catch { return ''; } };
const siteOf = (host) => {
  const parts = host.replace(/:\d+$/, '').split('.');
  if (parts.every((p) => /^\d+$/.test(p))) return parts.join('.');
  // Good enough for grouping: keeps three labels for names like example.co.uk.
  return parts.slice(parts.at(-2)?.length <= 3 && parts.at(-1).length === 2 ? -3 : -2).join('.');
};

function cacheSeconds(entry) {
  const cc = (entry.cacheControl || '').toLowerCase();
  if (/no-store|no-cache/.test(cc)) return 0;
  const age = /(?:^|[,\s])max-age\s*=\s*(\d+)/.exec(cc);
  if (age) return Number(age[1]);
  if (entry.expires && entry.date) return Math.max(0, (Date.parse(entry.expires) - Date.parse(entry.date)) / 1000) || 0;
  return null;
}

/**
 * Findings shared by every source of requests. `headers` says whether response headers and status
 * codes are known, which they are for a HAR file but not for a page scan.
 */
export function judgeRequests(r, entries, { pageUrl = '', headers = true, queries = false } = {}) {
  const u = (e) => shortUrl(e.url, queries);
  const sum = (list, key) => list.reduce((n, e) => n + (e[key] || 0), 0);
  const transfer = sum(entries, 'size');
  const home = siteOf(hostOf(pageUrl || entries[0]?.url || ''));
  const third = entries.filter((e) => hostOf(e.url) && siteOf(hostOf(e.url)) !== home);

  r.stat(t('Requests'), num(entries.length));
  r.stat(t('Transferred'), formatBytes(transfer));
  const decoded = sum(entries, 'decoded');
  if (decoded) r.stat(t('Uncompressed size'), formatBytes(decoded));

  const flag = (add, list, title, detail, line) => {
    if (list.length) add(title(list.length), detail, list.map(line));
    return list.length;
  };

  if (transfer > 3_000_000) r.warning(t('The page is heavy'), t('It transferred {size}. Under 1.5 MB is a good target for most pages.', { size: formatBytes(transfer) }));
  else if (transfer > 0) r.pass(t('Total download size is reasonable'), formatBytes(transfer));
  if (entries.length > 100) r.warning(t('Many requests: {count}', { count: entries.length }), t('Each request adds delay, mostly on slow networks.'));

  if (headers) {
    flag(r.error, entries.filter((e) => e.status >= 400), (n) => t('Failed requests: {count}', { count: n }), '', (e) => `${e.status}  ${u(e)}`);
    flag(r.warning, entries.filter((e) => e.status >= 300 && e.status < 400 && e.status !== 304), (n) => t('Redirects: {count}', { count: n }), t('Link straight to the final address to save a round trip.'), (e) => `${e.status}  ${u(e)}`);
    const plain = entries.filter((e) => TEXTUAL.has(e.type) && e.status === 200 && !e.cached && e.decoded > 1400 && !/gzip|br|zstd|deflate/i.test(e.encoding || ''));
    if (!flag(r.error, plain, (n) => t('Text files sent without compression: {count}', { count: n }), t('Turn on Brotli or gzip on the server.'), (e) => `${formatBytes(e.decoded)}  ${u(e)}`)
      && entries.some((e) => /gzip|br|zstd/i.test(e.encoding || ''))) r.pass(t('Text files are compressed'));
    const uncached = entries.filter((e) => STATIC.has(e.type) && e.status === 200 && /^https?:/.test(e.url))
      .map((e) => ({ e, age: cacheSeconds(e) })).filter((x) => x.age === null || x.age < 86_400);
    flag(r.warning, uncached, (n) => t('Static files with little or no caching: {count}', { count: n }), t('Give files that rarely change a long Cache-Control lifetime.'), ({ e, age }) => `${age === null ? t('no lifetime set') : t('{seconds} seconds', { seconds: age })}  ${u(e)}`);
    flag(r.notice, entries.filter((e) => /^http\/1/i.test(e.protocol || '') && /^https:/.test(e.url)), (n) => t('Requests over HTTP/1.1: {count}', { count: n }), t('HTTP/2 or HTTP/3 loads many files faster.'), u);
  }

  const secure = /^https:/.test(pageUrl || entries[0]?.url || '');
  if (secure) flag(r.error, entries.filter((e) => /^http:\/\//.test(e.url) && !(e.status >= 300 && e.status < 400)), (n) => t('Insecure requests: {count}', { count: n }), t('Load everything over https://.'), u);

  const heavy = entries.filter((e) => e.type === 'image' && e.size > 200_000).sort((a, b) => b.size - a.size);
  flag(r.warning, heavy, (n) => t('Large images: {count}', { count: n }), t('Resize them to the size shown and compress them. Optimize Image can help.'), (e) => `${formatBytes(e.size)}  ${u(e)}`);
  const old = entries.filter((e) => e.type === 'image' && e.size > 50_000 && /image\/(png|jpe?g|gif)|\.(png|jpe?g|gif)($|\?)/i.test(`${e.mime || ''} ${e.url}`));
  flag(r.notice, old, (n) => t('Images that could use a newer format: {count}', { count: n }), t('WebP or AVIF files are usually much smaller.'), (e) => `${formatBytes(e.size)}  ${u(e)}`);
  const bigScripts = entries.filter((e) => e.type === 'script' && Math.max(e.size, e.decoded) > 300_000).sort((a, b) => b.decoded - a.decoded);
  flag(r.warning, bigScripts, (n) => t('Large JavaScript files: {count}', { count: n }), t('Large scripts take time to run as well as to download. Split them or remove unused code.'), (e) => `${formatBytes(e.size)} / ${formatBytes(e.decoded)}  ${u(e)}`);
  flag(r.notice, entries.filter((e) => e.blocking), (n) => t('Files that delay the first paint: {count}', { count: n }), t('Defer scripts and load only the CSS needed at first.'), (e) => `${ms(e.time)}  ${u(e)}`);
  if (third.length > 0) {
    const hosts = new Map();
    for (const e of third) {
      const row = hosts.get(hostOf(e.url)) || [0, 0];
      hosts.set(hostOf(e.url), [row[0] + 1, row[1] + e.size]);
    }
    r.section(t('Third-party hosts'), [t('Host'), t('Requests'), t('Transferred')],
      [...hosts].sort((a, b) => b[1][1] - a[1][1] || b[1][0] - a[1][0]).slice(0, 25).map(([host, [n, size]]) => [host, num(n), formatBytes(size)]));
  }

  const kinds = new Map();
  for (const e of entries) {
    const row = kinds.get(e.type) || [0, 0];
    kinds.set(e.type, [row[0] + 1, row[1] + e.size]);
  }
  r.section(t('By type'), [t('Type'), t('Requests'), t('Transferred')],
    [...kinds].sort((a, b) => b[1][1] - a[1][1]).map(([k, [n, size]]) => [kindLabel(k), num(n), formatBytes(size)]));
  r.section(t('Slowest requests'), [t('Time'), t('Address')], [...entries].sort((a, b) => b.time - a.time).slice(0, 10).map((e) => [ms(e.time), u(e)]));
  r.section(t('Largest requests'), [t('Size'), t('Address')], [...entries].filter((e) => e.size > 0).sort((a, b) => b.size - a.size).slice(0, 10).map((e) => [formatBytes(e.size), u(e)]));
}

function parseJson(text) {
  if (!String(text || '').trim()) throw new ToolError(t('Open or paste a report file first.'));
  try { return JSON.parse(String(text).replace(/^﻿/, '')); } catch (error) { throw new ToolError(t('This is not valid JSON: {error}', { error: error.message })); }
}

const positive = (n) => (Number.isFinite(n) && n > 0 ? n : 0);

export function auditHar(text, { queries = false } = {}) {
  const log = parseJson(text)?.log;
  if (!Array.isArray(log?.entries)) throw new ToolError(t('This is not a HAR file. Export one from the Network tab of your browser’s developer tools.'));
  if (!log.entries.length) throw new ToolError(t('This recording has no requests. Record while the page reloads.'));
  const header = (list, name) => (Array.isArray(list) ? list.filter((x) => String(x?.name).toLowerCase() === name).map((x) => String(x.value)).join(', ') : '');
  const entries = log.entries.slice(0, MAX_ENTRIES).map((e) => {
    const response = e?.response || {};
    const mime = String(response.content?.mimeType || '');
    const url = String(e?.request?.url || '');
    // _transferSize is what crossed the network; bodySize is the standard, often-missing fallback.
    const size = positive(response._transferSize) || positive(response.bodySize) + positive(response.headersSize);
    const cached = !!e?._fromCache || (response._transferSize === 0 && response.status === 200);
    return {
      url, mime, type: kindOf(mime, url, e?._resourceType), status: Number(response.status) || 0, size: cached ? 0 : size || positive(response.content?.size), cached,
      decoded: positive(response.content?.size), time: positive(e?.time), wait: positive(e?.timings?.wait),
      encoding: header(response.headers, 'content-encoding'), cacheControl: header(response.headers, 'cache-control'),
      expires: header(response.headers, 'expires'), date: header(response.headers, 'date'),
      protocol: String(response.httpVersion || ''), started: Date.parse(e?.startedDateTime) || 0,
      blocking: e?._renderBlocking === 'blocking',
    };
  });

  const r = createReport(t('Network recording report'));
  const first = entries.find((e) => e.type === 'document' && e.status < 300) || entries[0];
  const start = Math.min(...entries.map((e) => e.started || Infinity));
  if (Number.isFinite(start)) r.stat(t('Recording length'), ms(Math.max(...entries.map((e) => (e.started ? e.started - start + e.time : 0)))));
  const timings = log.pages?.[0]?.pageTimings || {};
  if (timings.onContentLoad > 0) r.stat(t('Content loaded'), ms(timings.onContentLoad));
  if (timings.onLoad > 0) r.stat(t('Page loaded'), ms(timings.onLoad));
  if (first?.wait > 800) r.warning(t('The server is slow to respond'), t('The page took {time} to start arriving. Aim for under 800 ms.', { time: ms(first.wait) }), [shortUrl(first.url, queries)]);
  else if (first?.wait > 0) r.pass(t('The server responds quickly'), ms(first.wait));
  judgeRequests(r, entries, { pageUrl: first?.url, queries });
  if (log.entries.length > MAX_ENTRIES) r.limit(t('Only the first {max} requests were read.', { max: MAX_ENTRIES }));
  r.limit(t('A network recording cannot measure Core Web Vitals or how long scripts take to run.'));
  return r.report;
}

// The published Core Web Vitals limits for "good" and "poor".
export const VITALS = {
  lcp: { name: 'Largest Contentful Paint (LCP)', good: 2500, poor: 4000, format: ms },
  cls: { name: 'Cumulative Layout Shift (CLS)', good: 0.1, poor: 0.25, format: (v) => num(v, 3) },
  fcp: { name: 'First Contentful Paint (FCP)', good: 1800, poor: 3000, format: ms },
  ttfb: { name: 'Time to First Byte (TTFB)', good: 800, poor: 1800, format: ms },
};

export function judgeVital(r, key, value) {
  const v = VITALS[key];
  if (value == null || !Number.isFinite(value)) return;
  r.stat(v.name, v.format(value));
  const detail = t('Measured {value}. Good is {good} or less.', { value: v.format(value), good: v.format(v.good) });
  if (value <= v.good) r.pass(t('{metric} is good', { metric: v.name }), detail);
  else if (value <= v.poor) r.warning(t('{metric} needs improvement', { metric: v.name }), detail);
  else r.error(t('{metric} is poor', { metric: v.name }), detail);
}

const plain = (s) => String(s || '').replace(/\[([^\]]+)\]\([^)]+\)/g, '$1').replace(/`/g, '');

export function auditLighthouse(text) {
  const data = parseJson(text);
  const lhr = data?.lighthouseResult || data;
  if (!lhr?.lighthouseVersion || !lhr.audits || !lhr.categories) throw new ToolError(t('This is not a Lighthouse report. Save the report as JSON and open that file.'));
  const r = createReport(t('Lighthouse report'));
  const categories = Object.values(lhr.categories).filter(Boolean);
  for (const c of categories) if (typeof c.score === 'number') r.stat(plain(c.title), `${Math.round(c.score * 100)} / 100`);

  const metrics = ['first-contentful-paint', 'largest-contentful-paint', 'total-blocking-time', 'cumulative-layout-shift', 'speed-index', 'interactive', 'interaction-to-next-paint'];
  r.section(t('Key measurements'), [t('Measurement'), t('Value')],
    metrics.map((id) => lhr.audits[id]).filter((a) => a?.displayValue).map((a) => [plain(a.title), plain(a.displayValue)]));

  const owner = new Map();
  for (const c of categories) for (const ref of (Array.isArray(c.auditRefs) ? c.auditRefs : []).filter(Boolean)) {
    const old = owner.get(ref.id);
    if (!old || (ref.weight || 0) > old.weight) owner.set(ref.id, { category: plain(c.title), weight: ref.weight || 0 });
  }
  const scored = [...owner].map(([id, info]) => ({ ...info, id, audit: lhr.audits[id] }))
    .filter((x) => x.audit && typeof x.audit.score === 'number' && !['manual', 'notApplicable', 'informative'].includes(x.audit.scoreDisplayMode))
    .sort((a, b) => a.audit.score - b.audit.score || b.weight - a.weight);
  for (const { audit, category } of scored) {
    const title = `${category}: ${plain(audit.title)}${audit.displayValue ? ` (${plain(audit.displayValue)})` : ''}`;
    if (audit.score >= 0.9) { r.pass(title); continue; }
    const items = (Array.isArray(audit.details?.items) ? audit.details.items : []).slice(0, 25)
      .map((i) => i?.url || i?.node?.snippet || i?.source?.url || '').filter(Boolean).map((s) => shortUrl(s));
    (audit.score < 0.5 ? r.error : r.warning)(title, plain(audit.description), items);
  }
  r.stat(t('Page'), shortUrl(lhr.finalDisplayedUrl || lhr.finalUrl || lhr.requestedUrl || '—'));
  r.limit(t('These results come from the saved report, in the language it was made in. Blade did not run the page.'));
  return r.report;
}

/** The timings collected by Scan This Page. Everything in it is untrusted. */
export function auditTimings(perf, pageUrl = '') {
  const r = createReport(t('Load performance'));
  const n = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
  judgeVital(r, 'lcp', n(perf?.lcp));
  judgeVital(r, 'cls', n(perf?.cls));
  judgeVital(r, 'fcp', n(perf?.fcp));
  judgeVital(r, 'ttfb', n(perf?.ttfb));
  if (n(perf?.domContentLoaded)) r.stat(t('Content loaded'), ms(perf.domContentLoaded));
  if (n(perf?.load)) r.stat(t('Page loaded'), ms(perf.load));
  const entries = (Array.isArray(perf?.resources) ? perf.resources : []).slice(0, MAX_ENTRIES).map((e) => {
    const url = String(e?.url || '');
    return {
      url, type: e?.type === 'navigation' ? 'document' : kindOf('', url, e?.type), size: positive(e?.size), decoded: positive(e?.decoded),
      time: positive(e?.time), protocol: String(e?.protocol || ''), blocking: e?.blocking === 'blocking',
    };
  });
  if (entries.length) judgeRequests(r, entries, { pageUrl, headers: false });
  if (perf?.lcp == null || perf?.cls == null) r.limit(t('This browser did not report every Core Web Vital. Try the scan in a Chromium-based browser.'));
  r.limit(t('These are timings from one visit on your device and network, possibly using cached files. They are not field data. Interaction speed (INP) is not measured.'));
  r.limit(t('Other websites can hide the size of their files, so totals may be too low. Status codes, compression and caching need a HAR file.'));
  return r.report;
}
