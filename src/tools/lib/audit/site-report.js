// The SEO Report Card screen: sets up the bookmarklet, takes a site scan or site files, and shows the grade.
import { t } from '../../../core/i18n.js';
import { makeFile, ToolError } from '../../../core/values.js';
import { siteBookmarklet, siteSnippet, readSiteScan } from './site-collect.js';
import { scannerScript } from './site-cli.js';
import { makeZip, extensionFiles, extensionPrompt } from './site-extension.js';
import { consoleBox } from './console-paste.js';
import { readScan } from './collect.js';
import { gradeSite } from './site-grade.js';
import { scanFromFiles } from './site-files.js';
import { siteText, siteHtml, sitePagesCsv, failing, passing, lostLabel, passedLabel } from './site-export.js';
import { num } from './report.js';

const SHOWN = 50;
const fileName = (site) => site.replace(/[^\p{L}\p{N}.-]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'site';

const SAMPLE = () => {
  const page = (title, body, extra = '') => `<!doctype html><html><head><title>${title}</title><meta name="viewport" content="width=device-width">${extra}</head><body>${body}</body></html>`;
  const files = {
    'index.html': page('Home', '<h1>Corner Bakery</h1><p>Fresh bread every morning.</p><a href="/menu.html">click here</a><a href="/hours.html">Opening hours</a><img src="loaf.jpg">'),
    'menu.html': page('Home', '<h3>Menu</h3><a href="/">Home</a>', '<meta name="description" content="Our menu.">'),
    'about.html': page('About the Corner Bakery and its bakers', '<h1>About us</h1><a href="/">Home</a>'),
  };
  return Object.entries(files).map(([name, html]) => makeFile(name, html, 'text/html'));
};

export function siteReport(root, ctx) {
  const { h, button, copy, download, toast, pickFiles, dropTarget } = ctx;
  const status = h('div.status', { role: 'status' });
  const results = h('div.widget');
  const say = (message, kind = '') => { status.className = `status ${kind}`.trim(); status.textContent = message; };
  let run = 0;

  const draw = (result, scan) => {
    const gradeClass = (letter) => `grade-${letter.toLowerCase()}`;
    const base = fileName(result.site);
    const actions = h('div.row',
      button(t('Download report (HTML)'), () => download(makeFile(`seo-report-${base}.html`, siteHtml(result))), 'primary'),
      button(t('Copy report'), () => copy(siteText(result))),
      button(t('Download page list (CSV)'), () => download(makeFile(`seo-pages-${base}.csv`, sitePagesCsv(result)))),
      button(t('Download report data (JSON)'), () => download(makeFile(`seo-report-${base}.json`, JSON.stringify(result, null, 2)))),
      scan && button(t('Download the scan file'), () => download(makeFile(`blade-site-scan-${base}.json`, JSON.stringify(scan)))));

    const head = h('section.box',
      h('h2', result.site),
      h('div.score-top',
        h(`div.grade-ring.${gradeClass(result.grade)}`, { role: 'img', 'aria-label': `${t('Grade')}: ${result.grade}` }, result.grade),
        h('div', h('div.score-number', `${result.score}/100`), h('small', `${t('Pages graded')}: ${num(result.pagesGraded)}`))),
      result.cap && h('div.status.error', t('The grade is limited to {limit}: {reason}', { limit: result.cap.limit, reason: result.cap.reason })),
      h('div.score-bars', result.categories.map((c) => h('div.score-bar',
        h('span', c.name),
        c.score === null ? h('small', t('Not checked')) : h('progress', { max: 100, value: c.score, 'aria-label': c.name }),
        h('strong', c.score === null ? '—' : String(c.score))))),
      actions);

    const affected = (check) => check.affected.length > 0 && h('ul',
      check.affected.slice(0, SHOWN).map((i) => h('li', i.url && h('code', i.url), i.url && i.note ? ' — ' : '', i.note)),
      check.total - check.passed > SHOWN && h('li', t('and {count} more', { count: check.total - check.passed - SHOWN })));

    const bad = failing(result);
    const fixes = bad.length > 0 && h('section.box',
      h('h2', t('What to fix, most important first')),
      h('ul.findings', bad.map((c, i) => h('li', h('details', { open: i < 3 },
        h('summary', h(`span.mark.sev-${c.severity}`, { 'aria-hidden': 'true' }, c.severity === 'error' ? '✗' : c.severity === 'warning' ? '!' : 'i'), h('span', c.title), ' ', h('small.points', lostLabel(c))),
        h('p', c.help),
        h('p', h('small', passedLabel(c))),
        affected(c))))));

    const good = passing(result);
    const passed = good.length > 0 && h('section.box', h('details',
      h('summary', `${t('Passed')} (${good.length})`),
      h('ul', good.map((c) => h('li', c.title)))));

    const titles = new Map(result.checks.map((c) => [c.id, c.title]));
    const pages = h('section.box',
      h('h2', t('All graded pages')),
      h('div.table-wrap.sheet', h('table',
        h('thead', h('tr', [t('Grade'), t('Score'), t('Page URL'), t('Rules not met')].map((x) => h('th', x)))),
        h('tbody', result.pages.map((p) => h('tr',
          h(`td.${gradeClass(p.grade)}`, h('strong', p.grade)),
          h('td', String(p.score)),
          h('td.address', h('code', p.url)),
          h('td', p.issues.length ? h('details', h('summary', String(p.issues.length)), h('ul', p.issues.map((id) => h('li', titles.get(id))))) : '0')))))));

    const about = h('section.box', h('h2', t('About this score')),
      h('p', t('Each rule counts the share of pages that pass it. Broken links and server errors count extra. The points lost by all the rules add up to what is missing from 100, before any grade limit.')),
      h('ul', result.limits.map((l) => h('li', l))));

    results.replaceChildren(head, ...[fixes, passed, pages, about].filter(Boolean));
  };

  const grade = async (load) => {
    const id = ++run;
    results.replaceChildren();
    say(t('Grading the site…'), 'busy');
    try {
      const scan = await load();
      const result = await gradeSite(scan);
      if (id !== run) return;
      say(t('Report ready'), 'ok');
      // A scan made from dropped files is only the files again.
      draw(result, scan.source === 'crawl' ? scan : null);
    } catch (error) {
      if (id !== run) return;
      say(error.message, 'error');
      if (error.name !== 'ToolError') console.error(error);
    }
  };

  const address = h('input', { type: 'url', placeholder: 'https://example.com/', 'aria-label': t('Site address (optional)') });

  // A saved scan, a single-page scan, or the files of a site.
  const openFiles = (files) => {
    if (!files.length) return;
    grade(async () => {
      if (files.length === 1 && /\.json$/i.test(files[0].name)) {
        let data = null;
        try { data = JSON.parse(new TextDecoder().decode(files[0].bytes)); } catch { /* reported below */ }
        const site = readSiteScan(data);
        if (site) return site;
        const page = readScan(data);
        if (page) {
          const url = page.url || 'https://site.invalid/';
          return { source: 'page', origin: new URL(url).origin, start: url, knownAddress: !!page.url, pages: [{ url, status: 200, html: page.html, depth: 0, headers: {} }] };
        }
        throw new ToolError(t('This is not a Blade scan file.'));
      }
      return scanFromFiles(files, address.value);
    });
  };

  const here = new URL(location.pathname, location.origin).href;
  let code = siteBookmarklet(here, 100);
  const link = h('a.btn.primary.bookmarklet', { onclick: (e) => { e.preventDefault(); toast(t('Drag this button to your bookmarks bar, then click it on the site you want to grade.')); } }, t('Grade with Blade'));
  link.setAttribute('href', code);
  link.dataset.external = '';
  const limit = h('select', { onchange: () => { code = siteBookmarklet(here, Number(limit.value)); link.setAttribute('href', code); } },
    [25, 100, 300].map((n) => h('option', { value: String(n) }, num(n))));
  limit.value = '100';

  const online = h('div.box',
    h('h2', t('Grade a live site')),
    h('p', t('Browsers do not let Blade open another website, so a bookmarklet reads the pages from the site itself.')),
    h('label.field-row', h('span', t('Most pages to check')), limit),
    h('ol',
      h('li', t('Drag this button to your bookmarks bar:'), h('div.row.big', link, button(t('Copy bookmarklet'), () => copy(code)))),
      h('li', t('Open any page of the site you want to grade.')),
      h('li', t('Click the bookmark. A new Blade tab shows the progress, then the report. Keep both tabs open.'))),
    h('p', h('small', t('If you change the page limit, drag the button to your bookmarks again.'))),
    h('p', h('small', t('On iPhone and iPad: copy the bookmarklet, bookmark any page, then edit that bookmark and paste the code as its address.'))),
    h('p', h('small', t('Pages are requested without your cookies and go straight to the Blade tab. Nothing is uploaded. Some sites block bookmarklets or the connection between tabs; if only the connection is blocked, a scan file is saved for you to open below.'))),
    consoleBox(ctx, () => siteSnippet(here, Number(limit.value))),
    h('details',
      h('summary', t('Prefer a browser extension? One click, no bookmarks bar')),
      h('p', t('A small extension that adds a Blade button to your toolbar. It works in Chrome, Edge, Firefox and Safari. Safari needs one extra step to turn the folder into an app.')),
      h('div.row',
        button(t('Download the extension (ZIP)'), () => download(makeFile('blade-site-scanner.zip', makeZip(extensionFiles(here, Number(limit.value))), 'application/zip'))),
        button(t('Copy a prompt for Safari’s extension maker'), () => copy(extensionPrompt(here, Number(limit.value))))),
      h('p', h('small', t('The prompt describes the same extension and includes its code, to give to a tool that writes extensions from a description.')))),
    h('details',
      h('summary', t('Prefer a terminal? Download the scanner')),
      h('p', t('One file, no install. It needs Node 20 or newer, reads the site from your computer and saves a scan file to open below.')),
      h('div.row', button(t('Download blade-scan.mjs'), () => download(makeFile('blade-scan.mjs', scannerScript(), 'text/javascript')))),
      h('pre', h('code', 'node blade-scan.mjs https://example.com --pages 100'))));

  const offline = h('div.box',
    h('h2', t('Grade site files or a saved scan')),
    h('p', t('Drop a ZIP of your built site, its HTML files, or a Blade scan file here. Include robots.txt and sitemap.xml to have them checked.')),
    h('label.field-row', h('span', t('Site address (optional)')), address),
    h('div.row',
      button(t('Open files…'), async () => openFiles(await pickFiles({ accept: '.zip,.html,.htm,.json,.xml,.txt' }))),
      button(t('Try an example'), () => grade(() => scanFromFiles(SAMPLE())))));
  dropTarget(offline, openFiles);

  const progress = h('div.row');
  root.append(online, offline, status, progress, results);

  // A tab opened by the bookmarklet says it is ready until the scan arrives.
  let timer = null;
  let source = null;
  let silence = null;
  const stopWaiting = () => {
    clearInterval(timer);
    clearTimeout(silence);
    timer = null;
    progress.replaceChildren();
    removeEventListener('message', receive);
  };
  function receive(event) {
    // Only the page that opened this tab may send a scan.
    if (!window.opener || event.source !== window.opener) return;
    if (event.data?.blade === 'crawl-progress') {
      clearTimeout(silence);
      silence = setTimeout(() => say(t('The scan has gone quiet. Check that the tab with the site is still open on that site.'), 'error'), 60_000);
      if (!source) {
        // This message holds nothing but "stop", so any address may receive it.
        source = button(t('Stop and show results'), () => { event.source.postMessage({ blade: 'crawl-stop' }, '*'); source.disabled = true; });
        progress.append(source);
      }
      clearInterval(timer);
      say(t('Reading pages: {done} of {total}', { done: num(Number(event.data.done) || 0), total: num(Number(event.data.total) || 0) }), 'busy');
      return;
    }
    const scan = readSiteScan(event.data);
    if (!scan) return;
    stopWaiting();
    history.replaceState(null, '', location.pathname);
    grade(() => scan);
  }
  if (location.hash === '#receive' && window.opener) {
    online.hidden = true;
    offline.hidden = true;
    say(t('Waiting for the site scan to start…'), 'busy');
    addEventListener('message', receive);
    let tries = 0;
    timer = setInterval(() => {
      // This message holds nothing but "ready", so any address may receive it.
      window.opener?.postMessage({ blade: 'scan-ready' }, '*');
      if (++tries > 240) { stopWaiting(); online.hidden = false; offline.hidden = false; say(t('No scan arrived. Open a saved scan file, or run the bookmark again.'), 'error'); }
    }, 250);
  } else if (location.hash === '#receive') {
    say(t('This site cut the connection between the tabs. Open the scan file the bookmark saved.'), 'error');
  }

  return () => { run++; stopWaiting(); };
}
