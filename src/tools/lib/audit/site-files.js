// Turns dropped files (a ZIP or HTML files of a built site) into the same shape as a site scan.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { readZip, checkArchive, unzipEntry, safePath } from '../files/zip.js';

const MAX_PAGES = 600;
const MAX_PAGE = 1_500_000;
const MAX_TOTAL = 40_000_000;
const PAGE = /\.(html?|xhtml)$/i;
const ERROR_PAGE = /(^|\/)(404|500)\.html?$|(^|\/)(404|500)\/index\.html?$/i;
const SKIP = /(^|\/)(node_modules|__MACOSX|\.[^/]+)\//;

const decode = (bytes) => new TextDecoder().decode(bytes);

/** [{path, size, read}] for the files inside the dropped files. */
async function listFiles(files) {
  const found = [];
  for (const file of files) {
    if (/\.zip$/i.test(file.name)) {
      const entries = readZip(file.bytes);
      checkArchive(entries, file.bytes.length);
      for (const entry of entries) if (!entry.directory) found.push({ path: safePath(entry.name), size: entry.size, read: () => unzipEntry(file.bytes, entry) });
    } else {
      found.push({ path: safePath(file.name), size: file.bytes.length, read: async () => file.bytes });
    }
  }
  return found.filter((f) => !SKIP.test(f.path));
}

/** The folder that holds the site, so `dist/index.html` is read as the home page. */
function rootOf(paths) {
  const homes = paths.filter((p) => /(^|\/)index\.html?$/i.test(p)).sort((a, b) => a.split('/').length - b.split('/').length || a.length - b.length);
  if (homes.length) return homes[0].slice(0, homes[0].lastIndexOf('/') + 1);
  return '';
}

// Written the way a browser writes the same address, so links can be matched to files.
const addressOf = (origin, path) => new URL(`${origin}/${path.replace(/%/g, '%25').replace(/\?/g, '%3F').replace(/#/g, '%23')}`).href;

export async function scanFromFiles(files, address = '') {
  let base = null;
  if (address.trim()) {
    try { base = new URL(/^[a-z]+:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`); } catch { throw new ToolError(t('That is not a valid URL: {url}', { url: address })); }
  }
  const origin = base?.origin || 'https://site.invalid';
  const all = await listFiles(files);
  const html = all.filter((f) => PAGE.test(f.path));
  if (!html.length) throw new ToolError(t('There are no HTML files here. Drop a ZIP of the built site, or its .html files.'));

  // One page on its own is graded as a page: there is no site around it to check.
  if (all.length === 1) {
    const text = decode(await all[0].read());
    const url = base?.href || `${origin}/`;
    return { blade: 'site', v: 1, source: 'page', origin, start: url, knownAddress: !!base, label: base?.host || all[0].path, pages: [{ url, status: 200, html: text.slice(0, MAX_PAGE), depth: 0, headers: {} }] };
  }

  const root = rootOf(html.map((f) => f.path));
  const inside = all.filter((f) => f.path.startsWith(root)).map((f) => ({ ...f, path: f.path.slice(root.length) }));
  const pages = [];
  let total = 0;
  let unchecked = 0;
  for (const file of inside.filter((f) => PAGE.test(f.path)).sort((a, b) => a.path.split('/').length - b.path.split('/').length || a.path.localeCompare(b.path))) {
    if (ERROR_PAGE.test(file.path)) continue;
    if (pages.length >= MAX_PAGES || total + Math.min(file.size, MAX_PAGE) > MAX_TOTAL) { unchecked++; continue; }
    const bytes = await file.read();
    const text = decode(bytes).slice(0, MAX_PAGE);
    total += text.length;
    const index = /(^|\/)index\.html?$/i.test(file.path);
    const path = index ? file.path.replace(/index\.html?$/i, '') : file.path;
    pages.push({ url: addressOf(origin, path), status: 200, html: text, bytes: bytes.length, depth: null, headers: {}, file: file.path });
  }
  if (!pages.length) throw new ToolError(t('No web pages could be read, so there is nothing to grade.'));

  const named = (name) => inside.find((f) => f.path.toLowerCase() === name);
  const robotsFile = named('robots.txt');
  const robotsText = robotsFile ? decode(await robotsFile.read()).slice(0, 500_000) : '';
  const sitemaps = [];
  const listed = [];
  for (const file of inside.filter((f) => /(^|\/)[^/]*sitemap[^/]*\.xml$/i.test(f.path)).slice(0, 20)) {
    const xml = decode(await file.read()).slice(0, 8_000_000);
    const locs = [...xml.matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\]]+?)(?:\]\]>)?\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, '&'));
    const index = /<sitemapindex[\s>]/i.test(xml.slice(0, 5000));
    if (!index) for (const loc of locs.slice(0, 50_000 - listed.length)) listed.push(loc);
    sitemaps.push({ url: `/${file.path}`, status: 200, urls: index ? 0 : locs.length, index, valid: /<(urlset|sitemapindex)[\s>]/i.test(xml.slice(0, 5000)) });
  }
  // Without the real address, sitemap entries are matched by their path.
  const placed = base ? listed : listed.map((u) => { try { const x = new URL(u); return `${origin}${x.pathname}${x.search}`; } catch { return u; } });

  // A page can be named with or without .html, index.html or the final slash. These are the same
  // page rather than a redirect, since the files cannot say which form the server prefers.
  const aliases = new Map();
  for (const page of pages) {
    const names = [addressOf(origin, page.file)];
    if (/\/$/.test(page.url)) names.push(page.url.slice(0, -1));
    else names.push(page.url.replace(/\.html?$/i, ''), `${page.url.replace(/\.html?$/i, '')}/`);
    for (const name of names) if (name !== `${origin}` && !aliases.has(name)) aliases.set(name, page.url);
  }
  const real = new Set(pages.map((p) => p.url));
  for (const url of real) aliases.delete(url);
  const existing = new Set(inside.map((f) => addressOf(origin, f.path)));

  const { parse } = await import('parse5');
  const { walk } = await import('./seo.js');
  const asked = new Set(placed);
  for (const page of pages) {
    for (const el of walk(parse(page.html)).elements) {
      if (el.tag !== 'a' || el.attrs.href === undefined) continue;
      try { asked.add(new URL(el.attrs.href, page.url).href); } catch { /* not an address */ }
    }
  }
  const missing = [];
  for (const href of asked) {
    let target;
    try { target = new URL(href); } catch { continue; }
    if (target.origin !== origin) continue;
    target.hash = '';
    const bare = `${origin}${target.pathname}`;
    // A query string does not change which file is served.
    if (target.search && (real.has(bare) || aliases.has(bare))) { aliases.set(target.href, aliases.get(bare) || bare); continue; }
    if (real.has(target.href) || aliases.has(target.href) || existing.has(bare)) continue;
    const looksLikePage = PAGE.test(target.pathname) || !/\.[a-z0-9]{1,8}$/i.test(target.pathname);
    if (looksLikePage && !ERROR_PAGE.test(target.pathname)) missing.push({ url: target.href, status: 404, headers: {} });
  }

  return {
    blade: 'site', v: 1, source: 'files', origin, start: `${origin}/`, knownAddress: !!base,
    label: base?.host || (files.length === 1 ? files[0].name : t('Site files')),
    pages: [...pages, ...missing],
    aliases: Object.fromEntries(aliases),
    robots: { status: robotsFile ? 200 : 404, text: robotsText, html: false },
    sitemaps, listed: placed, namedSitemap: /^[ \t]*sitemap[ \t]*:/im.test(robotsText),
    unchecked, complete: unchecked === 0,
  };
}
