// The Scan This Page bookmarklet. `collectPage` is turned into source text with toString() and runs
// on someone else's page, so it must not use anything outside its own body.
//
// It sends the finished HTML, readable CSS and load timings to a Blade tab with postMessage, from
// one tab to the other. Form values, script code and query strings in file addresses are left out.
export function collectPage(bladeUrl, bladeOrigin) {
  const MAX_CSS = 3000000;
  const MAX_HTML = 6000000;
  // The tab has to be opened while the click still counts, before any waiting.
  const tab = window.open(bladeUrl, '_blank');

  const observe = (type) => new Promise((resolve) => {
    const types = window.PerformanceObserver && PerformanceObserver.supportedEntryTypes;
    if (!types || types.indexOf(type) < 0) return resolve(null);
    const found = [];
    const observer = new PerformanceObserver((list) => { found.push(...list.getEntries()); });
    observer.observe({ type, buffered: true });
    setTimeout(() => { found.push(...observer.takeRecords()); observer.disconnect(); resolve(found); }, 300);
  });

  const html = () => {
    const root = document.documentElement.cloneNode(true);
    const each = (selector, fn) => root.querySelectorAll(selector).forEach(fn);
    each('script', (el) => { if ((el.getAttribute('type') || '').toLowerCase() !== 'application/ld+json') el.textContent = ''; });
    // The CSS is sent separately, including rules that scripts added.
    each('style', (el) => el.remove());
    each('input', (el) => { if (!/^(button|submit|reset|image)$/i.test(el.getAttribute('type') || '')) el.removeAttribute('value'); });
    each('textarea', (el) => { el.textContent = ''; });
    // Addresses of files can carry signed tokens. Links keep theirs, since the SEO audit reads them.
    const trim = (url) => (url.slice(0, 5) === 'data:' ? url : url.split('?')[0]);
    each('[src]', (el) => el.setAttribute('src', trim(el.getAttribute('src'))));
    each('link[href]:not([rel~="canonical" i]):not([rel~="alternate" i])', (el) => el.setAttribute('href', trim(el.getAttribute('href'))));
    each('[srcset]', (el) => el.setAttribute('srcset', el.getAttribute('srcset').replace(/\?[^\s,]*/g, '')));
    each('[poster]', (el) => el.setAttribute('poster', trim(el.getAttribute('poster'))));
    each('meta[name*="csrf" i], meta[name*="token" i]', (el) => el.removeAttribute('content'));
    return '<!doctype html>\n' + root.outerHTML;
  };

  const styles = () => {
    let css = '';
    let missing = 0;
    const sheets = [...document.styleSheets, ...(document.adoptedStyleSheets || [])];
    for (const sheet of sheets) {
      if (sheet.disabled) continue;
      try {
        let text = [...sheet.cssRules].map((rule) => rule.cssText).join('\n');
        const media = sheet.media && sheet.media.mediaText;
        if (media && media !== 'all') text = '@media ' + media + ' {\n' + text + '\n}';
        if (css.length + text.length > MAX_CSS) missing++;
        else css += text + '\n';
      } catch (error) {
        // Stylesheets from other sites cannot be read.
        missing++;
      }
    }
    return { css, missing };
  };

  const address = (url) => (url.slice(0, 5) === 'data:' ? url.slice(0, 40) : url.split(/[?#]/)[0]);

  const timings = async () => {
    const [paints, lcp, shifts] = await Promise.all([observe('paint'), observe('largest-contentful-paint'), observe('layout-shift')]);
    const nav = performance.getEntriesByType('navigation')[0];
    // Layout shift is scored as the worst burst: shifts under 1 s apart, within 5 s.
    let cls = null;
    if (shifts) {
      cls = 0;
      let sum = 0;
      let first = 0;
      let last = 0;
      for (const s of shifts) {
        if (s.hadRecentInput) continue;
        if (sum && s.startTime - last < 1000 && s.startTime - first < 5000) sum += s.value;
        else { sum = s.value; first = s.startTime; }
        last = s.startTime;
        cls = Math.max(cls, sum);
      }
    }
    const paint = (paints || []).find((p) => p.name === 'first-contentful-paint');
    return {
      ttfb: nav ? nav.responseStart : null,
      domContentLoaded: nav ? nav.domContentLoadedEventEnd : null,
      load: nav ? nav.loadEventEnd : null,
      fcp: paint ? paint.startTime : null,
      lcp: lcp && lcp.length ? lcp[lcp.length - 1].startTime : null,
      cls,
      resources: [...(nav ? [nav] : []), ...performance.getEntriesByType('resource')].slice(0, 10000).map((e) => ({
        url: address(e.name), type: e.initiatorType, size: e.transferSize, decoded: e.decodedBodySize,
        time: e.duration, protocol: e.nextHopProtocol, blocking: e.renderBlockingStatus,
      })),
    };
  };

  const ready = (async () => {
    const page = html();
    const style = styles();
    return {
      blade: 'scan', v: 1, url: location.href.split('#')[0].split('?')[0], width: window.innerWidth,
      html: page.slice(0, MAX_HTML), truncated: page.length > MAX_HTML, css: style.css, missingStyles: style.missing,
      perf: await timings(),
    };
  })();

  // Some sites cut the link between tabs, or block the new tab. A file still works then.
  const save = async () => {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([JSON.stringify(await ready)], { type: 'application/json' }));
    link.download = 'blade-scan.json';
    document.body.appendChild(link);
    link.click();
    link.remove();
  };
  if (!tab) { save(); return; }

  let sent = false;
  const listen = async (event) => {
    if (event.source !== tab || event.origin !== bladeOrigin || !event.data || event.data.blade !== 'scan-ready' || sent) return;
    sent = true;
    window.removeEventListener('message', listen);
    tab.postMessage(await ready, bladeOrigin);
  };
  window.addEventListener('message', listen);
  setTimeout(() => { if (!sent) { window.removeEventListener('message', listen); save(); } }, 20000);
}

export const bookmarklet = (pageUrl) => {
  const url = new URL(pageUrl);
  url.hash = 'receive';
  return `javascript:${encodeURIComponent(`void (${collectPage.toString()})(${JSON.stringify(url.href)},${JSON.stringify(url.origin)})`)}`;
};

/** The same scanner as plain code to paste into a browser's console. */
export const snippet = (pageUrl) => {
  const url = new URL(pageUrl);
  url.hash = 'receive';
  return `(${collectPage.toString()})(${JSON.stringify(url.href)},${JSON.stringify(url.origin)});`;
};

/** Checks the shape of a scan, whether it arrived from a tab or from a file. */
export function readScan(data) {
  if (!data || data.blade !== 'scan' || data.v !== 1 || typeof data.html !== 'string') return null;
  const width = Number(data.width);
  return {
    url: typeof data.url === 'string' && /^https?:\/\//i.test(data.url) ? data.url.slice(0, 2000) : '',
    html: data.html,
    css: typeof data.css === 'string' ? data.css.slice(0, 3_000_000) : '',
    missingStyles: Math.max(0, Math.trunc(Number(data.missingStyles)) || 0),
    width: Number.isFinite(width) ? Math.min(2000, Math.max(320, Math.round(width))) : 1280,
    truncated: data.truncated === true,
    perf: data.perf && typeof data.perf === 'object' ? data.perf : {},
  };
}
