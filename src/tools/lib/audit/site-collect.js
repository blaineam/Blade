// The SEO Report Card bookmarklet. `collectSite` is turned into source text with toString() and runs
// on the site being graded, so it must not use anything outside its own body.
//
// Running there is what lets it read the site's own pages, robots.txt and sitemap. It asks for them
// without cookies, like a visitor who is not signed in, then hands the lot to a Blade tab.
export function collectSite(bladeUrl, bladeOrigin, maxPages) {
  if (window.bladeCrawling) return;
  window.bladeCrawling = true;
  // The tab has to be opened while the click still counts, before any waiting.
  const tab = window.open(bladeUrl, '_blank');
  const MAX_PAGE = 1500000;
  const MAX_ALL = 30000000;
  const MAX_QUERIES = 20;
  // The most one sitemap file may hold.
  const MAX_LISTED = 50000;
  const origin = location.origin;
  const pageTitle = document.title;
  let connected = false;
  let stop = false;

  const listen = (event) => {
    if (!tab || event.source !== tab || event.origin !== bladeOrigin || !event.data) return;
    if (event.data.blade === 'scan-ready') connected = true;
    if (event.data.blade === 'crawl-stop') stop = true;
  };
  window.addEventListener('message', listen);
  const tell = (message) => { if (connected && tab && !tab.closed) tab.postMessage(message, bladeOrigin); };

  const pause = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const fetchOnce = async (url) => {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), 20000);
    const started = performance.now();
    try {
      const response = await fetch(url, { credentials: 'omit', cache: 'no-store', redirect: 'follow', signal: abort.signal });
      const ms = Math.round(performance.now() - started);
      const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
      const wanted = /html|xml|text\/plain/.test(type) || !type;
      let body = '';
      if (wanted) body = await response.text();
      else if (response.body) response.body.cancel();
      return { response, ms, type, body };
    } finally {
      clearTimeout(timer);
    }
  };
  // A site that limits how fast it is read answers 429. Waiting and asking again is polite and usually works.
  const request = async (url) => {
    let answer = await fetchOnce(url);
    for (let wait = 3000; answer.response.status === 429 && wait <= 12000; wait *= 2) {
      await pause(wait);
      answer = await fetchOnce(url);
    }
    return answer;
  };

  // Addresses that do something when opened are left alone.
  const ACTIONS = /(log-?out|sign-?out|unsubscribe|add-?to-?cart|delete|remove)(\/|\.|\?|$)|[?&](action|add-to-cart|logout)=/i;
  const FILES = /\.(jpe?g|png|gif|webp|avif|svg|ico|bmp|tiff?|pdf|zip|gz|tgz|rar|7z|dmg|pkg|exe|msi|apk|ipa|mp3|m4a|wav|ogg|mp4|m4v|mov|webm|woff2?|ttf|otf|eot|css|js|mjs|map|json|xml|txt|csv|rss|atom|docx?|xlsx?|pptx?|ics|vcf|wasm)$/i;
  const local = (href, base) => {
    try {
      const url = new URL(href, base);
      url.hash = '';
      if (url.origin !== origin || url.username || url.password) return null;
      if (FILES.test(url.pathname) || url.pathname.indexOf('/cdn-cgi/') >= 0 || ACTIONS.test(url.pathname + url.search)) return null;
      return url.href;
    } catch (error) {
      return null;
    }
  };

  // Returns the links on a page, and the page with script code, styles and form entries taken out.
  const read = (source, base) => {
    try {
      const doc = new DOMParser().parseFromString(source, 'text/html');
      const baseTag = doc.querySelector('base[href]');
      const from = baseTag ? new URL(baseTag.getAttribute('href'), base).href : base;
      const links = [...doc.querySelectorAll('a[href], area[href]')].map((a) => local(a.getAttribute('href'), from)).filter(Boolean);
      const each = (selector, fn) => doc.querySelectorAll(selector).forEach(fn);
      each('script', (el) => { if ((el.getAttribute('type') || '').toLowerCase() !== 'application/ld+json') el.textContent = ''; });
      each('style', (el) => { el.textContent = ''; });
      each('input', (el) => { if (!/^(button|submit|reset|image)$/i.test(el.getAttribute('type') || '')) el.removeAttribute('value'); });
      each('textarea', (el) => { el.textContent = ''; });
      each('meta[name*="csrf" i], meta[name*="token" i]', (el) => el.removeAttribute('content'));
      return { links, html: '<!doctype html>\n' + doc.documentElement.outerHTML };
    } catch (error) {
      // Some sites forbid parsing text into a page, so the links are picked out directly.
      const html = source.replace(/(<script\b(?![^>]*ld\+json)[^>]*>)[\s\S]*?(<\/script>)/gi, '$1$2')
        .replace(/(<style\b[^>]*>)[\s\S]*?(<\/style>)/gi, '$1$2')
        .replace(/(<textarea\b[^>]*>)[\s\S]*?(<\/textarea>)/gi, '$1$2')
        .replace(/<input\b[^>]*>/gi, (tag) => tag.replace(/\svalue\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/i, ''));
      const links = [];
      const pattern = /<a\b[^>]*?\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi;
      let found = pattern.exec(html);
      while (found) {
        const link = local((found[1] || found[2] || found[3] || '').replace(/&amp;/g, '&'), base);
        if (link) links.push(link);
        found = pattern.exec(html);
      }
      return { links, html };
    }
  };

  const run = async () => {
    const pages = [];
    const queue = [];
    const seen = new Map();
    let queries = 0;
    let size = 0;
    let skippedQueries = 0;
    const add = (url, depth) => {
      if (!url) return;
      if (seen.has(url)) {
        const item = seen.get(url);
        if (depth !== null && (item.depth === null || depth < item.depth)) item.depth = depth;
        return;
      }
      if (url.indexOf('?') >= 0) {
        if (queries >= MAX_QUERIES) { skippedQueries++; return; }
        queries++;
      }
      const item = { url, depth };
      seen.set(url, item);
      queue.push(item);
    };

    add(origin + '/', 0);

    let robots = null;
    try {
      const answer = await request(origin + '/robots.txt');
      robots = { status: answer.response.status, text: /html/.test(answer.type) ? '' : answer.body.slice(0, 500000), html: /html/.test(answer.type) };
    } catch (error) {
      robots = { status: 0, text: '', html: false };
    }

    const sitemaps = [];
    const listed = [];
    const wanted = [...robots.text.matchAll(/^[ \t]*sitemap[ \t]*:[ \t]*(\S+)/gim)].map((m) => m[1]);
    const named = wanted.length > 0;
    // The usual address is always tried: sites often name only some of their sitemaps.
    wanted.unshift(origin + '/sitemap.xml');
    const fetched = new Set();
    let partial = false;
    let i = 0;
    for (; i < wanted.length && sitemaps.length < 20 && !stop; i++) {
      let url;
      try { url = new URL(wanted[i], origin); } catch (error) { continue; }
      if (fetched.has(url.href)) continue;
      fetched.add(url.href);
      if (url.origin !== origin) { sitemaps.push({ url: url.href, status: null, urls: 0, elsewhere: true }); continue; }
      try {
        const answer = await request(url.href);
        const locs = [...answer.body.slice(0, 8000000).matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\]]+?)(?:\]\]>)?\s*<\/loc>/gi)]
          .map((m) => m[1].replace(/&amp;/g, '&'));
        const index = /<sitemapindex[\s>]/i.test(answer.body.slice(0, 5000));
        if (index) wanted.push(...locs.slice(0, 50));
        else if (answer.response.ok) {
          if (locs.length > MAX_LISTED - listed.length) partial = true;
          for (const loc of locs.slice(0, MAX_LISTED - listed.length)) listed.push(loc);
        }
        const valid = answer.response.ok && /<(urlset|sitemapindex)[\s>]/i.test(answer.body.slice(0, 5000));
        sitemaps.push({ url: url.href, status: answer.response.status, urls: index ? 0 : locs.length, valid, index });
      } catch (error) {
        sitemaps.push({ url: url.href, status: 0, urls: 0, valid: false });
      }
    }
    if (i < wanted.length) partial = true;

    // The page the bookmark was clicked on is always checked.
    add(local(location.href, origin), null);

    let probe404 = null;
    try {
      const answer = await request(origin + '/blade-missing-page-' + Math.random().toString(36).slice(2, 10));
      probe404 = { status: answer.response.status };
    } catch (error) {
      probe404 = null;
    }

    let next = 0;
    let active = 0;
    let listedNext = 0;
    const finals = new Set();
    const visit = async (item) => {
      const page = { url: item.url, status: 0, item };
      try {
        const answer = await request(item.url);
        const { response, type } = answer;
        const final = response.url ? response.url.split('#')[0] : item.url;
        page.status = response.status;
        page.type = type;
        page.ms = answer.ms;
        if (response.redirected && final !== item.url) page.final = final;
        page.headers = {};
        for (const name of ['content-encoding', 'x-robots-tag', 'link']) {
          const value = response.headers.get(name);
          if (value) page.headers[name] = value.slice(0, 500);
        }
        if (response.ok && /html/.test(type) && !finals.has(final)) {
          finals.add(final);
          page.bytes = new Blob([answer.body]).size;
          const result = read(answer.body.slice(0, MAX_PAGE), final);
          if (size + result.html.length <= MAX_ALL) {
            page.html = result.html.slice(0, MAX_PAGE);
            page.truncated = answer.body.length > MAX_PAGE;
            size += page.html.length;
          } else {
            stop = true;
          }
          const depth = item.depth === null ? null : item.depth + 1;
          for (const link of result.links) add(link, depth);
        }
      } catch (error) {
        page.error = true;
      }
      pages.push(page);
    };

    const worker = async () => {
      for (;;) {
        if (stop || (tab && connected && tab.closed)) return;
        if (pages.length + active >= maxPages) return;
        // Links come first, so that click depth is right. The sitemap fills in what is left.
        if (next >= queue.length && !active) {
          while (listedNext < listed.length && next >= queue.length) add(local(listed[listedNext++], origin), null);
        }
        if (next >= queue.length) {
          if (!active) return;
          await pause(100);
          continue;
        }
        const item = queue[next++];
        active++;
        await visit(item);
        active--;
        const total = Math.min(maxPages, Math.max(queue.length, pages.length));
        document.title = '(' + pages.length + '/' + total + ') ' + pageTitle;
        tell({ blade: 'crawl-progress', done: pages.length, total });
      }
    };
    await Promise.all([worker(), worker(), worker()]);

    // Depth can improve after a page was read, so it is copied over at the end.
    for (const page of pages) {
      page.depth = page.item.depth;
      delete page.item;
    }
    const waiting = new Set(queue.slice(next).map((item) => item.url));
    for (let i = listedNext; i < listed.length; i++) {
      const url = local(listed[i], origin);
      if (url && !seen.has(url)) waiting.add(url);
    }
    return {
      blade: 'site', v: 1, source: 'crawl', origin, start: origin + '/', pages, robots,
      sitemaps, listed, partialSitemaps: partial, namedSitemap: named, probe404,
      unchecked: waiting.size + skippedQueries, stopped: stop,
    };
  };

  // Used when the two tabs cannot talk to each other.
  const save = (scan) => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(scan)], { type: 'application/json' }));
    link.download = 'blade-site-scan.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const finish = () => {
    window.removeEventListener('message', listen);
    document.title = pageTitle;
    window.bladeCrawling = false;
  };

  run().then(async (scan) => {
    // Closing the Blade tab cancels the scan.
    if (connected && tab.closed) return;
    for (let i = 0; i < 100 && tab && !tab.closed && !connected; i++) await pause(200);
    if (connected && !tab.closed) tell(scan);
    else save(scan);
  }).then(finish, finish);
}

export const siteBookmarklet = (pageUrl, maxPages = 100) => {
  const url = new URL(pageUrl);
  url.hash = 'receive';
  return `javascript:${encodeURIComponent(`void (${collectSite.toString()})(${JSON.stringify(url.href)},${JSON.stringify(url.origin)},${Math.trunc(maxPages)})`)}`;
};

/** The same crawler as plain code to paste into a browser's console, for browsers that block bookmarklets. */
export const siteSnippet = (pageUrl, maxPages = 100) => {
  const url = new URL(pageUrl);
  url.hash = 'receive';
  return `(${collectSite.toString()})(${JSON.stringify(url.href)},${JSON.stringify(url.origin)},${Math.trunc(maxPages)});`;
};

const MAX_PAGES = 600;
const MAX_TOTAL = 40_000_000;
const str = (v, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : '');
const count = (v) => Math.max(0, Math.trunc(Number(v)) || 0);
const webAddress = (v) => (/^https?:\/\//i.test(str(v)) ? str(v) : '');

/** Checks the shape of a site scan, whether it arrived from a tab or from a file. */
export function readSiteScan(data) {
  if (!data || data.blade !== 'site' || data.v !== 1 || !Array.isArray(data.pages) || !webAddress(data.origin)) return null;
  let total = 0;
  const pages = [];
  for (const p of data.pages.slice(0, MAX_PAGES)) {
    const url = webAddress(p?.url);
    if (!url) continue;
    const page = { url, status: count(p.status), type: str(p.type, 100), depth: Number.isInteger(p.depth) && p.depth >= 0 ? p.depth : null, headers: {} };
    if (webAddress(p.final)) page.final = webAddress(p.final);
    if (Number.isFinite(p.ms) && p.ms >= 0) page.ms = p.ms;
    if (Number.isFinite(p.bytes) && p.bytes >= 0) page.bytes = p.bytes;
    for (const name of ['content-encoding', 'x-robots-tag', 'link']) if (typeof p.headers?.[name] === 'string') page.headers[name] = str(p.headers[name], 500);
    if (typeof p.html === 'string' && total + p.html.length <= MAX_TOTAL) {
      page.html = p.html.slice(0, 1_500_000);
      total += page.html.length;
    }
    if (p.truncated === true) page.truncated = true;
    if (p.error === true) page.error = true;
    pages.push(page);
  }
  return {
    blade: 'site', v: 1, source: 'crawl', origin: webAddress(data.origin), start: webAddress(data.start) || `${webAddress(data.origin)}/`, pages,
    robots: data.robots && typeof data.robots === 'object' ? { status: count(data.robots.status), text: str(data.robots.text, 500_000), html: data.robots.html === true } : null,
    sitemaps: (Array.isArray(data.sitemaps) ? data.sitemaps : []).slice(0, 20).filter((s) => s && typeof s === 'object').map((s) => ({
      url: str(s.url), status: s.status === null ? null : count(s.status), urls: count(s.urls), valid: s.valid === true, index: s.index === true, elsewhere: s.elsewhere === true,
    })),
    listed: (Array.isArray(data.listed) ? data.listed : []).slice(0, 50_000).map((u) => str(u)).filter(Boolean),
    partialSitemaps: data.partialSitemaps === true,
    namedSitemap: data.namedSitemap === true,
    probe404: Number.isFinite(data.probe404?.status) ? { status: data.probe404.status } : null,
    unchecked: count(data.unchecked),
    stopped: data.stopped === true,
    // Rules about unlinked pages only make sense when the whole site was read.
    complete: data.stopped !== true && !count(data.unchecked),
  };
}
