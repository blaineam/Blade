// Grades a site scan against common search best practices. Pure: parse5 only.
//
// Every rule scores the share of pages that pass it. A category is the weighted mean of its rules
// that could be checked, and the grade is the weighted mean of those categories, so the points lost
// by each rule add up to exactly what is missing from 100.
import { t, msg } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { walk, textOf, countWords, pixelWidth } from './seo.js';

export const CATEGORIES = [
  { id: 'indexing', name: msg('Crawling and indexing'), weight: 25 },
  { id: 'content', name: msg('Page content'), weight: 30 },
  { id: 'links', name: msg('Links and structure'), weight: 18 },
  { id: 'mobile', name: msg('Mobile and speed'), weight: 15 },
  { id: 'sharing', name: msg('Sharing and rich results'), weight: 12 },
];

export const letter = (score) => (score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : score >= 60 ? 'D' : 'F');

const SLOW_MS = 1000;
const HEAVY_BYTES = 500_000;
const THIN_WORDS = 150;
const MAX_DEPTH = 3;
const MAX_AFFECTED = 200;

// ---- robots.txt

/** The rules that apply to one crawler: its own group if it has one, otherwise the group for all. */
export function robotsRules(text, agent = 'googlebot') {
  const groups = [];
  let group = null;
  let naming = false;
  for (const raw of String(text).split(/\r?\n/)) {
    const line = raw.replace(/#.*/, '').trim();
    const found = /^([a-z-]+)\s*:\s*(.*)$/i.exec(line);
    if (!found) continue;
    const key = found[1].toLowerCase();
    const value = found[2].trim();
    if (key === 'user-agent') {
      if (!naming) { group = { agents: [], rules: [] }; groups.push(group); }
      group.agents.push(value.toLowerCase());
      naming = true;
    } else if (key === 'allow' || key === 'disallow') {
      naming = false;
      if (group && value) group.rules.push({ allow: key === 'allow', path: value });
    }
  }
  const own = groups.filter((g) => g.agents.includes(agent));
  return (own.length ? own : groups.filter((g) => g.agents.includes('*'))).flatMap((g) => g.rules);
}

const matches = (rule, path) => {
  const anchored = rule.endsWith('$');
  const parts = (anchored ? rule.slice(0, -1) : rule).split('*');
  // The first part must start the path; the rest are looked for in order.
  if (!path.startsWith(parts[0])) return false;
  let at = parts[0].length;
  for (let i = 1; i < parts.length; i++) {
    if (anchored && i === parts.length - 1) return path.endsWith(parts[i]) && path.length - parts[i].length >= at;
    const next = path.indexOf(parts[i], at);
    if (next < 0) return false;
    at = next + parts[i].length;
  }
  return !anchored || at === path.length;
};

/** The longest matching rule wins, and a tie goes to Allow. */
export function robotsAllows(rules, path) {
  let best = null;
  for (const rule of rules) {
    if (!matches(rule.path, path)) continue;
    if (!best || rule.path.length > best.path.length || (rule.path.length === best.path.length && rule.allow)) best = rule;
  }
  return !best || best.allow;
}

// ---- one page

const resolve = (href, base) => { try { return new URL(href, base); } catch { return null; } };
export const normal = (url) => { const u = resolve(url); if (!u) return String(url); u.hash = ''; return u.href; };
const clip = (s, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s);
const hash = (s) => { let a = 2166136261; for (let i = 0; i < s.length; i++) a = Math.imul(a ^ s.charCodeAt(i), 16777619); return `${s.length}:${a >>> 0}`; };

function readPage(parse, page) {
  const address = page.final || page.url;
  const { elements, text } = walk(parse(page.html));
  const all = (tag) => elements.filter((e) => e.tag === tag);
  const inSvg = (e) => { for (let p = e.parent; p; p = p.parent) if (p.tag === 'svg') return true; return false; };
  const inHead = (e) => { for (let p = e.parent; p; p = p.parent) if (p.tag === 'head') return true; return false; };
  const metas = all('meta');
  const meta = (key, value) => metas.filter((m) => (m.attrs[key] || '').toLowerCase() === value);
  const content = (list) => (list[0]?.attrs.content || '').trim();
  const rels = (el) => (el.attrs.rel || '').toLowerCase().split(/\s+/);
  const linkRel = (rel) => all('link').filter((l) => rels(l).includes(rel));
  const base = resolve(all('base')[0]?.attrs.href || '', address)?.href || address;

  const titles = all('title').filter((e) => !inSvg(e));
  const headings = elements.filter((e) => /^h[1-6]$/.test(e.tag)).map((e) => ({ level: Number(e.tag[1]), text: textOf(e) }));
  const images = all('img');
  const robots = [...meta('name', 'robots'), ...meta('name', 'googlebot')].map((m) => m.attrs.content || '').concat(page.headers?.['x-robots-tag'] || '').join(',').toLowerCase();

  const links = [];
  for (const a of all('a')) {
    const href = a.attrs.href;
    if (href === undefined || /^\s*(#|javascript:|mailto:|tel:|data:|sms:)/i.test(href)) continue;
    const target = resolve(href, base);
    if (!target || !/^https?:$/.test(target.protocol)) continue;
    target.hash = '';
    links.push({ url: target.href, name: textOf(a) || a.attrs['aria-label']?.trim() || a.attrs.title?.trim() || (a.attrs['aria-labelledby'] ? 'labelled' : '') });
  }

  const canonicals = linkRel('canonical').map((l) => l.attrs.href || '');
  const header = /<([^>]+)>\s*;[^,]*rel\s*=\s*"?canonical/i.exec(page.headers?.link || '');
  if (header && !canonicals.length) canonicals.push(header[1]);

  const types = [];
  let brokenData = 0;
  for (const s of all('script').filter((x) => (x.attrs.type || '').toLowerCase() === 'application/ld+json')) {
    try {
      const queue = [JSON.parse((s.node.childNodes || []).map((c) => c.value || '').join(''))];
      let found = false;
      for (let i = 0; i < queue.length && i < 500; i++) {
        const item = queue[i];
        if (Array.isArray(item)) queue.push(...item);
        else if (item && typeof item === 'object') {
          if (item['@type']) { types.push(...[].concat(item['@type']).map(String)); found = true; }
          if (item['@graph']) queue.push(item['@graph']);
        }
      }
      if (!found) brokenData++;
    } catch {
      brokenData++;
    }
  }

  const alternates = linkRel('alternate').filter((l) => l.attrs.hreflang);
  const secure = address.startsWith('https:');
  const loaded = elements.filter((e) => ['img', 'script', 'iframe', 'video', 'audio', 'source', 'embed'].includes(e.tag)).map((e) => e.attrs.src || '')
    .concat(linkRel('stylesheet').map((l) => l.attrs.href || ''));
  const og = (name) => content(meta('property', `og:${name}`));

  return {
    title: titles[0] ? textOf(titles[0]) : '',
    description: content(meta('name', 'description')),
    h1: headings.filter((x) => x.level === 1 && x.text).length,
    skips: headings.some((x, i) => i > 0 && x.level > headings[i - 1].level + 1),
    noAlt: images.filter((e) => !('alt' in e.attrs)).map((e) => clip(e.attrs.src || '<img>')),
    noSize: images.filter((e) => !(e.attrs.width && e.attrs.height) && !/aspect-ratio|height\s*:/.test(e.attrs.style || '')).length,
    words: countWords(text),
    textHash: text.length > 200 ? hash(text) : '',
    noindex: /(^|[\s,:])(noindex|none)\b/.test(robots),
    canonicals,
    canonical: canonicals.length === 1 && /^https?:\/\//i.test(canonicals[0]) ? normal(canonicals[0]) : '',
    links,
    viewport: !!content(meta('name', 'viewport')),
    lang: !!all('html')[0]?.attrs.lang?.trim(),
    ogMissing: ['title', 'description', 'image'].filter((n) => !og(n)).map((n) => `og:${n}`).concat(og('image') && !/^https?:\/\//i.test(og('image')) ? ['og:image (https://…)'] : []),
    twitter: !!content(meta('name', 'twitter:card')),
    types,
    brokenData,
    hreflang: alternates.length,
    badHreflang: alternates.filter((l) => !/^(x-default|[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?)$/i.test(l.attrs.hreflang) || !/^https?:\/\//i.test(l.attrs.href || '')).map((l) => l.attrs.hreflang),
    icon: linkRel('icon').length > 0,
    blocking: all('script').filter((s) => s.attrs.src && inHead(s) && !('async' in s.attrs) && !('defer' in s.attrs) && (s.attrs.type || '').toLowerCase() !== 'module').map((s) => clip(s.attrs.src)),
    mixed: secure ? loaded.filter((x) => /^http:\/\//i.test(x)).map((x) => clip(x)) : [],
  };
}

// ---- the whole site

const groupsOf = (list, key) => {
  const found = new Map();
  for (const item of list) {
    const k = key(item);
    if (!k) continue;
    if (!found.has(k)) found.set(k, []);
    found.get(k).push(item);
  }
  return found;
};

export async function gradeSite(scan) {
  const { parse } = await import('parse5');
  const crawl = scan.source === 'crawl';
  const single = scan.source === 'page';
  const fetched = scan.pages || [];
  const documents = fetched.filter((p) => p.html && p.status >= 200 && p.status < 300);
  if (!documents.length) {
    const first = fetched.find((p) => normal(p.url) === normal(scan.start || p.url)) || fetched[0];
    if (first && [401, 403, 429, 503].includes(first.status)) {
      throw new ToolError(t('The site refused the scan (status {status}). It may require sign-in or block automated requests.', { status: first.status }));
    }
    throw new ToolError(t('No web pages could be read, so there is nothing to grade.'));
  }

  const all = [];
  for (const [i, p] of documents.entries()) {
    all.push({ ...readPage(parse, p), address: normal(p.final || p.url), status: p.status, ms: p.ms, bytes: p.bytes ?? new TextEncoder().encode(p.html).length, encoding: p.headers?.['content-encoding'] || '', depth: p.depth });
    // Lets the browser redraw between pages of a large site.
    if (i % 20 === 19) await new Promise((done) => setTimeout(done));
  }
  // Other names for the same page, known when the site was read from files.
  const aliases = new Map(Object.entries(scan.aliases || {}));
  const knownAs = (url) => aliases.get(url) || url;
  for (const p of all) {
    if (p.canonical) p.canonical = knownAs(p.canonical);
    for (const link of p.links) link.url = knownAs(link.url);
  }
  const byAddress = new Map(all.map((p) => [p.address, p]));
  const home = byAddress.get(normal(scan.start || '')) || all.find((p) => p.depth === 0) || all[0];

  // Pages kept out of search on purpose are not graded on how they would look there.
  const open = all.filter((p) => !p.noindex);
  const pages = open.length ? open : all;

  // Every address that was asked for, including redirects and failures.
  const results = new Map();
  for (const p of fetched) {
    const broken = !p.error && p.status >= 400 && ![401, 403, 429].includes(p.status);
    results.set(normal(p.url), { status: p.status, final: p.final ? normal(p.final) : '', broken, error: !!p.error });
  }

  const checks = [];
  const pageFails = new Map(pages.map((p) => [p.address, { lost: 0, of: 0, issues: [] }]));
  /** A rule over a list of things. `bad` returns a note (or true) for each one that fails. */
  const rule = (cat, id, weight, title, help, list, bad, { harsh = 1, address = (x) => x.address, severity } = {}) => {
    if (!list.length) return;
    const affected = [];
    let failed = 0;
    for (const item of list) {
      const note = bad(item);
      const page = pageFails.get(address(item));
      if (page) page.of += weight;
      if (note === false || note === null || note === undefined || note === '') continue;
      failed++;
      if (affected.length < MAX_AFFECTED) affected.push({ url: address(item), note: note === true ? '' : String(note) });
      if (page) { page.lost += weight; page.issues.push(id); }
    }
    const score = Math.max(0, 1 - (failed / list.length) * harsh);
    checks.push({ cat, id, weight, title, help, passed: list.length - failed, total: list.length, score, affected, severity: severity || (weight >= 5 ? 'error' : weight >= 3 ? 'warning' : 'notice') });
  };
  /** A rule that the site as a whole passes or fails. */
  const site = (cat, id, weight, title, help, ok, note = '', severity) => {
    checks.push({ cat, id, weight, title, help, passed: ok ? 1 : 0, total: 1, score: ok ? 1 : 0, affected: ok || !note ? [] : [{ url: '', note }], severity: severity || (weight >= 5 ? 'error' : weight >= 3 ? 'warning' : 'notice'), whole: true });
  };

  const secureKnown = crawl || (!!scan.knownAddress && !single) || (single && /^https?:/.test(home.address) && !!scan.knownAddress);
  const secure = home.address.startsWith('https:');

  // ---- crawling and indexing
  if (secureKnown) site('indexing', 'https', 6, t('The site uses HTTPS'), t('Serve every page over https:// and redirect http:// to it.'), secure, home.address);

  const rules = scan.robots && scan.robots.status >= 200 && scan.robots.status < 300 && !scan.robots.html ? robotsRules(scan.robots.text) : null;
  const pathOf = (url) => { const u = resolve(url); return u ? `${u.pathname}${u.search}` : '/'; };
  const blocked = (url) => !!rules && !robotsAllows(rules, pathOf(url));
  if (!single && scan.robots) {
    site('indexing', 'robots-file', 1, t('A robots.txt file is available'), t('Add /robots.txt as a plain text file, even if it allows everything.'), !!rules, t('Status {status}', { status: scan.robots.status || 404 }));
    // A server error on robots.txt makes search engines hold back from the whole site.
    if (scan.robots.status >= 500) site('indexing', 'robots-error', 6, t('robots.txt loads without a server error'), t('Search engines may stop crawling while this file returns a server error.'), false, t('Status {status}', { status: scan.robots.status }));
  }
  if (rules) rule('indexing', 'robots-allow', 6, t('robots.txt lets search engines read your pages'), t('Remove the Disallow rules that cover pages you want found.'), pages, (p) => blocked(p.address), { severity: 'error' });

  const sitemaps = scan.sitemaps || [];
  const listed = [...new Set((scan.listed || []).map((u) => knownAs(normal(u))))];
  const hasSitemap = sitemaps.some((s) => s.valid) && listed.length > 0;
  if (!single) {
    const other = sitemaps.find((s) => s.elsewhere);
    // A sitemap on another address cannot be read from here, so it is not counted as missing.
    // Answers of "too many requests" say nothing about the sitemap, so the rule is left out.
    const limited = !hasSitemap && sitemaps.length > 0 && sitemaps.every((s) => s.status === 429);
    if ((hasSitemap || !other) && !limited) site('indexing', 'sitemap', 4, t('An XML sitemap lists your pages'), t('Publish a sitemap.xml with the address of every page you want found.'), hasSitemap, sitemaps.map((s) => `${s.url} (${s.status ?? '—'})`).join(', '));
    if (hasSitemap && rules) site('indexing', 'sitemap-robots', 1, t('robots.txt names the sitemap'), t('Add a “Sitemap:” line with the full sitemap address.'), !!scan.namedSitemap);
  }
  if (hasSitemap) {
    const same = (url) => resolve(url)?.origin === resolve(home.address)?.origin;
    const checked = listed.filter((url) => !same(url) || results.has(url));
    rule('indexing', 'sitemap-clean', 2, t('Sitemap entries lead straight to indexable pages'), t('List only your own pages that load, do not redirect and are not marked noindex.'), checked, (url) => {
      if (!same(url)) return t('On a different address from the site');
      const result = results.get(url);
      if (result.broken) return t('Status {status}', { status: result.status });
      if (result.final && result.final !== url) return t('Redirects to {url}', { url: result.final });
      if (byAddress.get(url)?.noindex) return t('Marked noindex');
      return false;
    }, { address: (url) => url });
    const inMap = new Set(listed);
    const should = pages.filter((p) => !p.canonical || p.canonical === p.address);
    if (!scan.partialSitemaps) rule('indexing', 'sitemap-cover', 2, t('The sitemap includes your indexable pages'), t('Add these pages to the sitemap.'), should, (p) => !inMap.has(p.address) && !inMap.has(p.canonical));
  }

  if (crawl) {
    rule('indexing', 'server-errors', 5, t('Pages load without server errors'), t('Fix the errors on the server. Search engines drop pages that keep failing.'), fetched.filter((p) => !p.error), (p) => p.status >= 500 && t('Status {status}', { status: p.status }), { harsh: 5, address: (p) => normal(p.url) });
    if (scan.probe404 && scan.probe404.status !== 429) site('indexing', 'soft-404', 3, t('Missing pages return a “not found” status'), t('Send status 404 or 410 for addresses that do not exist, not a normal page.'), scan.probe404.status === 404 || scan.probe404.status === 410, t('A made-up address returned status {status}', { status: scan.probe404.status }));
  }
  rule('indexing', 'noindex', 1, t('Pages are open to indexing'), t('Check that each of these is meant to stay out of search results.'), all, (p) => p.noindex);
  rule('indexing', 'canonical', 3, t('Each page has one full canonical link'), t('Add one canonical link, starting with https://, naming the main address of the page.'), pages,
    (p) => (!p.canonicals.length ? t('Missing') : p.canonicals.length > 1 ? t('More than one') : !p.canonical ? t('Not a full address') : false));
  const withCanonical = pages.filter((p) => p.canonical);
  if (secureKnown) {
    rule('indexing', 'canonical-target', 3, t('Canonical links point to working pages on this site'), t('A canonical link to a missing, redirecting or unrelated page can remove this page from search.'), withCanonical, (p) => {
      if (resolve(p.canonical)?.origin !== resolve(p.address)?.origin) return p.canonical;
      const result = results.get(p.canonical);
      return !!result && (result.broken || (!!result.final && result.final !== p.canonical) || !!byAddress.get(p.canonical)?.noindex) && p.canonical;
    });
  }
  rule('indexing', 'mixed', 3, t('Secure pages load only secure files'), t('Change http:// file addresses to https://.'), pages.filter((p) => p.address.startsWith('https:')), (p) => p.mixed[0] || false);

  // ---- content
  rule('content', 'title', 8, t('Every page has a title'), t('Add one <title> that says what the page is about.'), pages, (p) => !p.title);
  const titled = pages.filter((p) => p.title);
  rule('content', 'title-length', 2, t('Titles are a good length'), t('Aim for 15 to 60 characters, so the title says enough and is not cut off.'), titled,
    (p) => (p.title.length < 15 || pixelWidth(p.title, 20) > 600) && clip(p.title));
  // A copy that names another page as canonical is expected to repeat it.
  const own = pages.filter((p) => !p.canonical || p.canonical === p.address);
  const unique = (id, weight, title, help, field, show) => {
    const list = own.filter((p) => p[field]);
    if (list.length < 2) return;
    const groups = groupsOf(list, (p) => p[field].toLowerCase());
    rule('content', id, weight, title, help, list, (p) => groups.get(p[field].toLowerCase()).length > 1 && (show ? clip(p[field]) : true));
  };
  unique('title-unique', 5, t('Page titles are all different'), t('Give each page a title that describes only that page.'), 'title', true);
  rule('content', 'description', 5, t('Every page has a meta description'), t('Add a short summary. Search engines often show it under the title.'), pages, (p) => !p.description);
  rule('content', 'description-length', 1, t('Meta descriptions are a good length'), t('Aim for about 50 to 160 characters.'), pages.filter((p) => p.description),
    (p) => (p.description.length < 50 || pixelWidth(p.description, 14) > 960) && clip(p.description));
  unique('description-unique', 3, t('Meta descriptions are all different'), t('Write a separate summary for each page.'), 'description', true);
  rule('content', 'h1', 5, t('Every page has a main heading'), t('Add one <h1> that names the page.'), pages, (p) => !p.h1);
  rule('content', 'h1-one', 1, t('Pages have only one main heading'), t('One <h1> per page is clearest.'), pages.filter((p) => p.h1), (p) => p.h1 > 1 && String(p.h1));
  rule('content', 'headings', 1, t('Heading levels run in order'), t('Go down one level at a time so the outline makes sense.'), pages, (p) => p.skips);
  rule('content', 'alt', 5, t('Images have alt text'), t('Describe each image, or use alt="" if it is only decoration.'), pages, (p) => p.noAlt.length > 0 && `${p.noAlt.length}: ${p.noAlt[0]}`);
  rule('content', 'thin', 2, t('Pages have enough text'), t('Pages under {count} words rarely rank. Short pages such as contact forms can be fine.', { count: THIN_WORDS }), pages,
    (p) => p.words < THIN_WORDS && t('Words: {count}', { count: p.words }));
  unique('duplicate', 4, t('Pages do not repeat each other'), t('Merge pages with the same text, or point their canonical links to one of them.'), 'textHash', false);

  // ---- links and structure
  const origin = resolve(home.address)?.origin;
  const targets = new Map();
  for (const p of all) {
    for (const link of p.links) {
      if (resolve(link.url)?.origin !== origin) continue;
      if (!targets.has(link.url)) targets.set(link.url, new Set());
      targets.get(link.url).add(p.address);
    }
  }
  const known = [...targets.keys()].filter((url) => results.has(url) && !results.get(url).error);
  const from = (url) => t('Linked from {url}', { url: [...targets.get(url)][0] });
  rule('links', 'broken', 8, t('Internal links work'), t('Fix or remove links to pages that do not load.'), single ? [] : known,
    (url) => results.get(url).broken && `${t('Status {status}', { status: results.get(url).status })} · ${from(url)}`, { harsh: 5, address: (url) => url });
  if (crawl) {
    rule('links', 'redirects', 2, t('Internal links go straight to their page'), t('Link to the final address instead of one that redirects.'), known.filter((url) => !results.get(url).broken),
      (url) => results.get(url).final && results.get(url).final !== url && `→ ${results.get(url).final} · ${from(url)}`, { address: (url) => url });
  }
  if (!single) {
    const insecure = [...new Set(all.flatMap((p) => p.links.filter((l) => secure && l.url.startsWith(`${origin.replace(/^https:/, 'http:')}/`)).map(() => p.address)))];
    if (secureKnown && secure) rule('links', 'insecure-links', 2, t('Internal links use HTTPS'), t('Change your own http:// links to https://.'), pages, (p) => insecure.includes(p.address));
  }
  rule('links', 'link-text', 3, t('Every link has text'), t('Give every link words that say where it goes.'), pages, (p) => {
    const empty = p.links.filter((l) => !l.name);
    return empty.length > 0 && `${empty.length}: ${clip(empty[0].url)}`;
  });
  rule('links', 'vague', 1, t('Link text describes the target'), t('Phrases such as “click here” say nothing about the target. Only English phrases are checked.'), pages, (p) => {
    const vague = p.links.find((l) => /^(click here|here|read more|more|learn more|link|this)\.?$/i.test(l.name));
    return !!vague && `${vague.name} → ${clip(vague.url)}`;
  });
  rule('links', 'urls', 1, t('Page addresses are tidy'), t('Prefer short, lowercase addresses with hyphens between words.'), pages, (p) => {
    const path = resolve(p.address)?.pathname || '';
    let shown = path;
    try { shown = decodeURI(path); } catch { /* keep it encoded */ }
    return (/[A-Z_\s]/.test(shown) || p.address.length > 115) && clip(shown);
  });
  if (!single && all.length > 1) {
    rule('links', 'dead-ends', 2, t('Pages link onward to the rest of the site'), t('Add navigation or related links so visitors and search engines can move on.'), pages,
      (p) => !p.links.some((l) => l.url !== p.address && resolve(l.url)?.origin === origin));
    if (scan.complete) {
      // A link counts even when it reaches the page through a redirect.
      const linked = new Set();
      for (const [url, sources] of targets) {
        const final = results.get(url)?.final || url;
        if ([...sources].some((s) => s !== final)) linked.add(final);
      }
      rule('links', 'orphans', 2, t('Every page is linked from another page'), t('Link to these pages. Search engines value pages less when nothing points to them.'), pages.filter((p) => p !== home), (p) => !linked.has(p.address));
    }
    if (crawl && !scan.unchecked) {
      rule('links', 'depth', 2, t('Pages are within {count} clicks of the home page', { count: MAX_DEPTH }), t('Link important pages from higher up in the site.'), pages.filter((p) => Number.isInteger(p.depth)), (p) => p.depth > MAX_DEPTH && t('Clicks: {count}', { count: p.depth }));
    }
  }

  // ---- mobile and speed
  rule('mobile', 'viewport', 8, t('Pages are set up for phones'), t('Add <meta name="viewport" content="width=device-width, initial-scale=1">.'), pages, (p) => !p.viewport, { severity: 'error' });
  if (crawl) {
    rule('mobile', 'response', 4, t('The server responds quickly'), t('These took over a second to start answering. Caching and a content delivery network usually help.'), pages.filter((p) => Number.isFinite(p.ms)), (p) => p.ms > SLOW_MS && `${(p.ms / 1000).toFixed(1)} s`);
    rule('mobile', 'compression', 3, t('Pages are sent compressed'), t('Turn on Brotli or gzip compression on the server.'), pages.filter((p) => p.bytes > 1500), (p) => !/\b(br|gzip|zstd|deflate)\b/i.test(p.encoding));
  }
  rule('mobile', 'weight', 2, t('Page code is not too large'), t('Move large scripts, styles and data out of the HTML.'), pages, (p) => p.bytes > HEAVY_BYTES && `${Math.round(p.bytes / 1000)} kB`);
  rule('mobile', 'image-size', 2, t('Images declare their size'), t('Setting both stops the layout jumping while images load. Your CSS may already handle this.'), pages, (p) => p.noSize > 0 && String(p.noSize));
  rule('mobile', 'blocking', 2, t('Scripts do not delay the first paint'), t('Add defer or async to scripts in the page head.'), pages, (p) => p.blocking.length > 0 && p.blocking[0]);

  // ---- sharing and rich results
  rule('sharing', 'social', 5, t('Pages have social preview tags'), t('Add og:title, og:description and an og:image that starts with https://.'), pages, (p) => p.ogMissing.length > 0 && p.ogMissing.join(', '));
  rule('sharing', 'twitter', 1, t('Pages choose a preview card style'), t('Add a twitter:card tag to choose a large or small preview image.'), pages, (p) => !p.twitter);
  rule('sharing', 'lang', 3, t('Pages declare their language'), t('Add a lang attribute to the <html> tag.'), pages, (p) => !p.lang);
  const types = [...new Set(all.flatMap((p) => p.types))];
  const withData = all.filter((p) => p.types.length || p.brokenData);
  site('sharing', 'structured', 2, t('The site uses structured data'), t('JSON-LD for your organization, articles or products can earn richer search results. Other formats are not checked.'), types.length > 0);
  rule('sharing', 'structured-valid', 3, t('Structured data can be read'), t('Fix the JSON, and give each block an @type.'), withData, (p) => p.brokenData > 0 && String(p.brokenData));
  rule('sharing', 'hreflang', 2, t('Language links are valid'), t('Use real language codes and full addresses in hreflang links.'), pages.filter((p) => p.hreflang), (p) => p.badHreflang.length > 0 && p.badHreflang.join(', '));
  site('sharing', 'icon', 1, t('The site names its icon'), t('Search results can show your icon. Add <link rel="icon">.'), home.icon);

  // ---- scores
  const categories = CATEGORIES.map((c) => {
    const list = checks.filter((x) => x.cat === c.id);
    const weight = list.reduce((n, x) => n + x.weight, 0);
    return { id: c.id, name: t(c.name), base: c.weight, checkWeight: weight, score: weight ? list.reduce((n, x) => n + x.weight * x.score, 0) / weight : null };
  });
  const totalWeight = categories.reduce((n, c) => n + (c.score === null ? 0 : c.base), 0);
  let exact = 0;
  for (const c of categories) {
    if (c.score === null) continue;
    exact += (c.base / totalWeight) * c.score * 100;
    for (const check of checks.filter((x) => x.cat === c.id)) check.lost = (c.base / totalWeight) * (check.weight / c.checkWeight) * (1 - check.score) * 100;
  }

  // Faults that keep a site out of search limit the grade, however tidy the rest is.
  const caps = [];
  if (home.noindex) caps.push({ limit: 40, reason: t('The home page tells search engines not to index it.') });
  else if (!open.length) caps.push({ limit: 40, reason: t('Every page checked is marked noindex.') });
  if (blocked(home.address)) caps.push({ limit: 40, reason: t('robots.txt blocks search engines from the home page.') });
  if (secureKnown && !secure) caps.push({ limit: 69, reason: t('The site is not served over HTTPS.') });
  const cap = caps.sort((a, b) => a.limit - b.limit)[0] || null;
  // Rounding down keeps a site with any fault below 100.
  const before = Math.floor(exact + 1e-9);
  const score = cap ? Math.min(cap.limit, before) : before;

  const limits = [];
  if (single) limits.push(t('This grades one page only. Use the site scan to check links, duplicates, robots.txt and the sitemap.'));
  if (crawl) {
    limits.push(t('Pages were requested without cookies, as a visitor who is not signed in. Pages behind a sign-in were not graded.'));
    if (scan.unchecked) limits.push(t('The scan stopped before checking every page it found. Not checked: {count}. Rules about unlinked pages and click depth need a full scan.', { count: scan.unchecked }));
    const unreachable = fetched.filter((p) => p.error).length;
    if (unreachable) limits.push(t('Addresses that could not be read, often because they redirect to another site: {count}.', { count: unreachable }));
    const refused = fetched.filter((p) => [401, 403, 429].includes(p.status)).length;
    if (refused) limits.push(t('Addresses that refused the request: {count}.', { count: refused }));
    limits.push(t('The scan reads pages as the server sends them. Content that scripts add afterwards is not seen.'));
    limits.push(t('Response times are measured from your own connection.'));
    if (sitemaps.some((s) => s.elsewhere)) limits.push(t('A sitemap on another address could not be read.'));
  }
  if (scan.source === 'files') limits.push(t('Files cannot show server behavior: HTTPS, status codes, redirects, speed and compression were not checked.'));
  limits.push(t('Links to other sites and to files such as images and PDFs were not tested.'));
  limits.push(t('This is Blade’s own score for common best practices. It does not measure rankings, backlinks, keywords or content quality, and no search engine uses it.'));

  const pageList = pages.map((p) => {
    const found = pageFails.get(p.address);
    const value = found.of ? Math.floor((1 - found.lost / found.of) * 100) : 100;
    return { url: p.address, score: value, grade: letter(value), title: p.title, words: p.words, issues: found.issues };
  }).sort((a, b) => a.score - b.score || a.url.localeCompare(b.url));

  return {
    site: scan.label || resolve(home.address)?.host || home.address,
    source: scan.source,
    score,
    grade: letter(score),
    cap: cap && before > cap.limit ? { ...cap, before } : null,
    categories: categories.map((c) => ({ id: c.id, name: c.name, score: c.score === null ? null : Math.floor(c.score * 100 + 1e-9) })),
    checks: checks.sort((a, b) => b.lost - a.lost || b.weight - a.weight),
    pages: pageList,
    pagesGraded: pages.length,
    pagesRead: all.length,
    limits,
  };
}
