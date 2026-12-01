// An on-page SEO audit of one HTML document. Pure: parse5 only, so it runs in Node and the browser.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { createReport, num } from './report.js';

export const MAX_HTML = 6_000_000;

/** A flat list of elements in document order, without recursion (pages can nest very deeply). */
export function walk(root) {
  const elements = [];
  const text = [];
  const stack = [{ node: root, hidden: false, parent: null }];
  while (stack.length) {
    const { node, hidden, parent } = stack.pop();
    if (node.nodeName === '#text') {
      if (!hidden) text.push(node.value);
      continue;
    }
    let el = parent;
    let skip = hidden;
    if (node.tagName) {
      el = { tag: node.tagName.toLowerCase(), attrs: Object.fromEntries(node.attrs.map((a) => [a.prefix ? `${a.prefix}:${a.name}` : a.name, a.value])), node, parent };
      elements.push(el);
      if (['script', 'style', 'noscript', 'template', 'svg', 'head'].includes(el.tag)) skip = true;
    }
    // <template> keeps its children in a separate fragment, which is not part of the page.
    const children = node.childNodes || [];
    for (let i = children.length - 1; i >= 0; i--) stack.push({ node: children[i], hidden: skip, parent: el });
  }
  return { elements, text: text.join(' ').replace(/\s+/g, ' ').trim() };
}

export function textOf(el) {
  const out = [];
  const stack = [el.node];
  while (stack.length) {
    const node = stack.pop();
    if (node.nodeName === '#text') out.push(node.value);
    else if (node.tagName === 'img') out.push(node.attrs.find((a) => a.name === 'alt')?.value || '');
    else if (!['script', 'style'].includes(node.tagName)) {
      const children = node.childNodes || [];
      for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
    }
  }
  return out.join('').replace(/\s+/g, ' ').trim();
}

const rawText = (el) => (el.node.childNodes || []).map((c) => c.value || '').join('');
const clip = (s, n = 120) => (s.length > n ? `${s.slice(0, n)}…` : s);
export const tagSnippet = (el) => clip(`<${el.tag}${Object.entries(el.attrs).map(([k, v]) => ` ${k}="${v}"`).join('')}>`, 160);

/** Rough pixel width of a title or description in a results page, from average glyph widths. */
export function pixelWidth(s, size) {
  let w = 0;
  for (const c of s) {
    if (/[ilIj.,:;'|!]/.test(c)) w += 0.28;
    else if (/[ftr()\[\] -]/.test(c)) w += 0.34;
    else if (/[mwMW@%]/.test(c)) w += 0.86;
    else if (/[A-Z]/.test(c)) w += 0.66;
    else if (/[⺀-鿿가-힯＀-￯]/.test(c)) w += 1;
    else w += 0.54;
  }
  return Math.round(w * size);
}

export function countWords(s) {
  const segmenter = new Intl.Segmenter(undefined, { granularity: 'word' });
  let n = 0;
  for (const part of segmenter.segment(s)) if (part.isWordLike) n++;
  return n;
}

const resolve = (href, base) => { try { return new URL(href, base || undefined); } catch { return null; } };
const fold = (s) => s.normalize('NFKC').toLowerCase();

export async function auditSeo(html, { pageUrl = '', keyword = '' } = {}) {
  if (!String(html || '').trim()) throw new ToolError(t('Paste the HTML of a page first.'));
  if (html.length > MAX_HTML) throw new ToolError(t('That page is too large. The limit is {max} characters.', { max: num(MAX_HTML) }));
  if (!/<[a-z!/]/i.test(html)) throw new ToolError(t('That does not look like HTML. Paste the page’s source code, not its address.'));
  const { parse } = await import('parse5');
  const { elements, text } = walk(parse(html));

  let page = null;
  if (pageUrl.trim()) {
    page = resolve(/^[a-z]+:\/\//i.test(pageUrl.trim()) ? pageUrl.trim() : `https://${pageUrl.trim()}`);
    if (!page) throw new ToolError(t('That is not a valid URL: {url}', { url: pageUrl }));
  }

  const r = createReport(t('SEO audit'));
  const all = (tag) => elements.filter((e) => e.tag === tag);
  const inSvg = (e) => { for (let p = e.parent; p; p = p.parent) if (p.tag === 'svg') return true; return false; };
  const metas = all('meta');
  const meta = (key, value) => metas.filter((m) => (m.attrs[key] || '').toLowerCase() === value);
  const content = (list) => (list[0]?.attrs.content || '').trim();
  const linkRel = (rel) => all('link').filter((l) => (l.attrs.rel || '').toLowerCase().split(/\s+/).includes(rel));

  // ---- title and description
  const titles = all('title').filter((e) => !inSvg(e));
  const title = titles[0] ? textOf(titles[0]) : '';
  if (!title) r.error(t('The page has no title'), t('Add one <title> that says what the page is about.'));
  else {
    if (titles.length > 1) r.error(t('The page has {count} titles', { count: titles.length }), t('Keep exactly one <title>.'), titles.map(textOf));
    const px = pixelWidth(title, 20);
    if (px > 600) r.warning(t('The title may be cut off in search results'), t('It is about {px} pixels wide. Aim for under 600.', { px }), [title]);
    else if (title.length < 15) r.warning(t('The title is very short'), t('Use the space to describe the page, usually 30 to 60 characters.'), [title]);
    else r.pass(t('The title is a good length'), title);
  }
  const descriptions = meta('name', 'description');
  const description = content(descriptions);
  if (!description) r.error(t('The page has no meta description'), t('Search engines often use it as the text under your title.'));
  else {
    if (descriptions.length > 1) r.warning(t('The page has more than one meta description'), '', descriptions.map((m) => m.attrs.content || ''));
    if (pixelWidth(description, 14) > 960) r.warning(t('The meta description may be cut off'), t('It has {count} characters. Aim for about 70 to 160.', { count: description.length }), [description]);
    else if (description.length < 50) r.warning(t('The meta description is very short'), t('It has {count} characters. Aim for about 70 to 160.', { count: description.length }), [description]);
    else r.pass(t('The meta description is a good length'), description);
  }

  // ---- indexing
  const robots = [...meta('name', 'robots'), ...meta('name', 'googlebot')].map((m) => (m.attrs.content || '').toLowerCase()).join(',');
  if (/\b(noindex|none)\b/.test(robots)) r.error(t('The page asks search engines not to index it'), t('Remove noindex if this page should appear in search.'), [robots]);
  else r.pass(t('Nothing in the HTML blocks indexing'));
  if (/\b(nofollow|none)\b/.test(robots)) r.warning(t('The page asks search engines not to follow its links'), '', [robots]);

  const canonicals = linkRel('canonical');
  if (!canonicals.length) r.warning(t('No canonical link'), t('A canonical link tells search engines which address is the main one.'));
  else if (canonicals.length > 1) r.error(t('More than one canonical link'), t('Search engines may ignore all of them.'), canonicals.map((c) => c.attrs.href || ''));
  else {
    const href = canonicals[0].attrs.href || '';
    if (!/^https?:\/\//i.test(href)) r.warning(t('The canonical link is not a full address'), t('Start it with https:// to avoid mistakes.'), [href]);
    else if (page && resolve(href)?.href !== page.href) r.notice(t('The canonical link points to a different address'), t('That is right only if this page is a copy of the one it points to.'), [href]);
    else r.pass(t('The canonical link is set'), href);
  }

  // ---- document basics
  const htmlEl = all('html')[0];
  const lang = htmlEl?.attrs.lang?.trim() || '';
  if (lang) r.pass(t('The page declares its language'), lang);
  else r.warning(t('The page does not declare its language'), t('Add a lang attribute to the <html> tag.'));
  const viewport = content(meta('name', 'viewport'));
  if (!viewport) r.error(t('No viewport tag'), t('Without it the page is not mobile friendly.'));
  else r.pass(t('The viewport tag is set'), viewport);
  if (!metas.some((m) => 'charset' in m.attrs || (m.attrs['http-equiv'] || '').toLowerCase() === 'content-type')) {
    r.notice(t('No character set declared in the HTML'), t('Add <meta charset="utf-8"> unless the server already sends it.'));
  }
  if (!linkRel('icon').length) r.notice(t('No icon link'), t('Search results can show your icon. Browsers also look for /favicon.ico.'));

  // ---- headings
  const headings = elements.filter((e) => /^h[1-6]$/.test(e.tag)).map((e) => ({ level: Number(e.tag[1]), text: textOf(e) }));
  const h1 = headings.filter((x) => x.level === 1);
  if (!h1.length) r.error(t('No main heading'), t('Add one <h1> that names the page.'));
  else if (h1.length > 1) r.warning(t('{count} main headings', { count: h1.length }), t('One <h1> per page is clearest.'), h1.map((x) => x.text));
  else if (h1[0].text) r.pass(t('One main heading'), h1[0].text);
  const empty = headings.filter((x) => !x.text);
  if (empty.length) r.warning(t('Empty headings: {count}', { count: empty.length }), '', empty.map((x) => `<h${x.level}>`));
  const skips = headings.filter((x, i) => i > 0 && x.level > headings[i - 1].level + 1);
  if (skips.length) r.notice(t('Heading levels are skipped'), t('Go down one level at a time so the outline makes sense.'), skips.map((x) => `H${x.level}: ${x.text}`));

  // ---- images
  const images = all('img');
  const noAlt = images.filter((e) => !('alt' in e.attrs));
  if (noAlt.length) r.error(t('Images without alt text: {count}', { count: noAlt.length }), t('Describe each image, or use alt="" if it is only decoration.'), noAlt.map((e) => e.attrs.src || tagSnippet(e)).map((s) => clip(s)));
  else if (images.length) r.pass(t('Every image has an alt attribute'));
  const noSize = images.filter((e) => !(e.attrs.width && e.attrs.height) && !/aspect-ratio|height\s*:/.test(e.attrs.style || ''));
  if (noSize.length) r.notice(t('Images without width and height: {count}', { count: noSize.length }), t('Setting both stops the layout jumping while images load. Your CSS may already handle this.'), noSize.map((e) => clip(e.attrs.src || tagSnippet(e))));

  // ---- links
  const base = resolve(all('base')[0]?.attrs.href || '', page?.href)?.href || page?.href || '';
  const links = all('a').filter((a) => 'href' in a.attrs);
  const web = links.filter((a) => !/^\s*(#|javascript:|mailto:|tel:|data:)/i.test(a.attrs.href));
  const nameOf = (a) => textOf(a) || a.attrs['aria-label']?.trim() || a.attrs.title?.trim() || '';
  const unnamed = web.filter((a) => !nameOf(a) && !a.attrs['aria-labelledby']);
  if (unnamed.length) r.warning(t('Links with no text: {count}', { count: unnamed.length }), t('Give every link words that say where it goes.'), unnamed.map((a) => clip(a.attrs.href)));
  const vague = web.filter((a) => /^(click here|here|read more|more|learn more|link|this)\.?$/i.test(nameOf(a)));
  if (vague.length) r.notice(t('Links with vague text: {count}', { count: vague.length }), t('Phrases such as “click here” say nothing about the target. Only English phrases are checked.'), vague.map((a) => `${nameOf(a)} → ${clip(a.attrs.href)}`));
  const script = links.filter((a) => /^\s*javascript:/i.test(a.attrs.href));
  if (script.length) r.warning(t('Links that only run a script: {count}', { count: script.length }), t('Search engines cannot follow javascript: links.'));
  let internal = 0;
  let external = 0;
  for (const a of web) {
    const target = resolve(a.attrs.href, base || 'https://page.invalid/');
    if (!target) continue;
    const same = target.hostname === 'page.invalid' || (page && target.hostname.replace(/^www\./, '') === page.hostname.replace(/^www\./, ''));
    if (same) internal++;
    else external++;
  }

  // ---- social
  const og = (name) => content(meta('property', `og:${name}`));
  const missingOg = ['title', 'description', 'image', 'url'].filter((n) => !og(n)).map((n) => `og:${n}`);
  if (missingOg.length) r.warning(t('Missing social preview tags'), t('These control how a shared link looks.'), missingOg);
  else r.pass(t('The main social preview tags are set'));
  if (og('image') && !/^https?:\/\//i.test(og('image'))) r.error(t('The social preview image is not a full address'), t('Start og:image with https://.'), [og('image')]);
  if (!content(meta('name', 'twitter:card'))) r.notice(t('No twitter:card tag'), t('Add it to choose a large or small preview image.'));

  // ---- languages
  const alternates = linkRel('alternate').filter((l) => l.attrs.hreflang);
  if (alternates.length) {
    const bad = alternates.filter((l) => !/^(x-default|[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?)$/i.test(l.attrs.hreflang));
    if (bad.length) r.error(t('Invalid hreflang codes'), '', bad.map((l) => l.attrs.hreflang));
    const relative = alternates.filter((l) => !/^https?:\/\//i.test(l.attrs.href || ''));
    if (relative.length) r.warning(t('hreflang links must be full addresses'), '', relative.map((l) => l.attrs.href || ''));
    if (page && !alternates.some((l) => resolve(l.attrs.href || '')?.href === page.href)) r.warning(t('hreflang does not include this page'), t('Each language version should list itself too.'));
    if (!alternates.some((l) => l.attrs.hreflang.toLowerCase() === 'x-default')) r.notice(t('No x-default hreflang'), t('It names the page for visitors whose language you do not list.'));
    if (!bad.length && !relative.length) r.pass(t('Alternate language links: {count}', { count: alternates.length }));
  }

  // ---- structured data
  const types = [];
  const broken = [];
  const scripts = all('script').filter((s) => (s.attrs.type || '').toLowerCase() === 'application/ld+json');
  for (const s of scripts) {
    try {
      const queue = [JSON.parse(rawText(s))];
      let found = false;
      for (let i = 0; i < queue.length && i < 500; i++) {
        const item = queue[i];
        if (Array.isArray(item)) queue.push(...item);
        else if (item && typeof item === 'object') {
          if (item['@type']) { types.push([].concat(item['@type']).join(', ')); found = true; }
          if (item['@graph']) queue.push(item['@graph']);
        }
      }
      if (!found) broken.push(t('A block has no @type'));
    } catch (error) {
      broken.push(clip(error.message));
    }
  }
  if (broken.length) r.error(t('Structured data has errors'), t('Search engines skip blocks they cannot read.'), broken);
  if (types.length) r.pass(t('Structured data found'), [...new Set(types)].join(', '));
  else if (!scripts.length) r.notice(t('No JSON-LD structured data'), t('It can earn richer search results. Other formats are not checked.'));

  // ---- content
  const words = countWords(text);
  if (words < 200) r.notice(t('Not much text on the page'), t('Found {count} words. That is fine for some pages, but thin pages rarely rank.', { count: words }));
  if (page?.protocol === 'https:') {
    const insecure = elements.filter((e) => ['img', 'script', 'iframe', 'video', 'audio', 'source', 'embed'].includes(e.tag) && /^http:\/\//i.test(e.attrs.src || ''))
      .map((e) => e.attrs.src)
      .concat(linkRel('stylesheet').map((l) => l.attrs.href || '').filter((x) => /^http:\/\//i.test(x)));
    if (insecure.length) r.error(t('Insecure files on a secure page'), t('Browsers may block anything loaded over http://.'), insecure.map((x) => clip(x)));
  }

  const phrase = fold(keyword.trim());
  if (phrase) {
    const places = [
      [title, t('Title')], [description, t('Meta description')], [h1.map((x) => x.text).join(' '), t('Main heading')],
      [text.slice(0, 600), t('Opening text')],
    ];
    if (page) places.push([decodeURI(page.pathname).replace(/[-_/]+/g, ' '), t('Page URL')]);
    const missing = places.filter(([where]) => !fold(where).includes(phrase)).map(([, label]) => label);
    if (missing.length) r.warning(t('The focus phrase “{phrase}” is missing from some places', { phrase: keyword.trim() }), '', missing);
    else r.pass(t('The focus phrase appears in all the key places'));
    const uses = fold(text).split(phrase).length - 1;
    r.stat(t('Focus phrase uses'), num(uses));
  }

  r.stat(t('Words'), num(words));
  r.stat(t('Internal links'), num(internal));
  r.stat(t('External links'), num(external));
  r.stat(t('Images'), num(images.length));
  if (!page && external) r.limit(t('Without the page address, every full link counts as external.'));

  r.section(t('Heading outline'), [t('Level'), t('Text')], headings.slice(0, 200).map((x) => [`H${x.level}`, clip(x.text, 160)]));
  r.section(t('Search and social preview'), [t('Tag'), t('Value')], [
    ['title', title], ['description', description], ['og:title', og('title')], ['og:description', og('description')], ['og:image', og('image')],
  ].filter(([, v]) => v));

  r.limit(t('This checks only the HTML you provide. It cannot check status codes, redirects, robots.txt, sitemaps, broken links, speed or rankings.'));
  r.limit(t('If your page builds its content with JavaScript, use Scan This Page so the finished page is checked.'));
  return r.report;
}
