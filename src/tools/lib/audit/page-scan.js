// The Scan This Page screen: sets up the bookmarklet, receives a scan and shows every report.
import { t } from '../../../core/i18n.js';
import { makeFile } from '../../../core/values.js';
import { bookmarklet, snippet, readScan } from './collect.js';
import { consoleBox } from './console-paste.js';
import { auditSeo } from './seo.js';
import { validateHtml } from './validate.js';
import { auditAccessibility } from './a11y.js';
import { auditTimings } from './perf.js';
import { drawReport, toText } from './report.js';

export function pageScan(root, ctx) {
  const { h, button, copy, download, toast, pickFiles, dropTarget } = ctx;
  const controller = new AbortController();
  const here = new URL(location.pathname, location.origin).href;
  const code = bookmarklet(here);
  const status = h('div.status', { role: 'status' });
  const results = h('div.widget');
  const say = (message, kind = '') => { status.className = `status ${kind}`.trim(); status.textContent = message; };
  let run = 0;

  const show = async (scan) => {
    const id = ++run;
    results.replaceChildren();
    say(t('Checking the page…'), 'busy');
    const jobs = [
      () => auditSeo(scan.html, { pageUrl: scan.url }),
      () => auditAccessibility(scan.html, { css: scan.css, missingStyles: scan.missingStyles, width: scan.width }, { asset: ctx.asset, signal: controller.signal }),
      () => auditTimings(scan.perf, scan.url),
      () => validateHtml(scan.html, { rebuilt: true }),
    ];
    const reports = [];
    const slots = jobs.map(() => h('section.box'));
    results.append(...slots);
    for (let i = 0; i < jobs.length; i++) {
      try {
        const report = await jobs[i]();
        if (id !== run) return;
        reports.push(report);
        slots[i].append(h('h2', report.title));
        drawReport(slots[i], report, h);
      } catch (error) {
        if (id !== run) return;
        slots[i].append(h('div.status.error', error.message));
        console.error(error);
      }
    }
    say(scan.url || t('Scan finished'), 'ok');
    if (scan.truncated) results.prepend(h('div.status', t('The page was very large, so only the first part was checked.')));
    const all = () => [scan.url, ...reports.map(toText)].filter(Boolean).join('\n\n');
    results.prepend(h('div.row',
      button(t('Copy all reports'), () => copy(all()), 'primary'),
      button(t('Download all reports'), () => download(makeFile('blade-page-report.md', all()))),
      button(t('Download the scanned HTML'), () => download(makeFile('page.html', scan.html))),
      button(t('Download the scan file'), () => download(makeFile('blade-scan.json', JSON.stringify({ blade: 'scan', v: 1, ...scan }))))));
  };

  const open = (files) => {
    const file = files[0];
    if (!file) return;
    let scan = null;
    try { scan = readScan(JSON.parse(new TextDecoder().decode(file.bytes))); } catch { /* reported below */ }
    if (scan) show(scan);
    else say(t('This is not a Blade scan file.'), 'error');
  };

  const link = h('a.btn.primary.bookmarklet', { onclick: (e) => { e.preventDefault(); toast(t('Drag this button to your bookmarks bar, then click it on the page you want to check.')); } }, t('Scan with Blade'));
  link.setAttribute('href', code);
  link.dataset.external = '';

  const setup = h('div.box',
    h('h2', t('Set it up once')),
    h('ol',
      h('li', t('Drag this button to your bookmarks bar:'), h('div.row.big', link, button(t('Copy bookmarklet'), () => copy(code)))),
      h('li', t('Open the page you want to check and let it finish loading.')),
      h('li', t('Click the bookmark. A new Blade tab opens with the reports.'))),
    h('p', h('small', t('On iPhone and iPad: copy the bookmarklet, bookmark any page, then edit that bookmark and paste the code as its address.'))),
    h('p', h('small', t('The scan goes straight from one tab to the other and is not uploaded. It includes the text and links of the page, including anything private you can see there. Form entries, script code and query strings in file addresses are left out.'))),
    h('p', h('small', t('Some sites block bookmarklets. If the new tab cannot connect, the bookmark saves a scan file instead: open it below.'))),
    consoleBox(ctx, () => snippet(here)),
    h('div.row', button(t('Open a scan file…'), async () => open(await pickFiles({ accept: '.json,application/json', multiple: false })))));
  dropTarget(setup, open);
  root.append(setup, status, results);

  // A tab opened by the bookmarklet says it is ready until the scan arrives.
  let timer = null;
  const stopWaiting = () => { clearInterval(timer); timer = null; removeEventListener('message', receive); };
  function receive(event) {
    // Only the page that opened this tab may send a scan.
    if (!window.opener || event.source !== window.opener) return;
    const scan = readScan(event.data);
    if (!scan) return;
    stopWaiting();
    history.replaceState(null, '', location.pathname);
    show(scan);
  }
  if (location.hash === '#receive' && window.opener) {
    say(t('Waiting for the page to send its scan…'), 'busy');
    addEventListener('message', receive);
    let tries = 0;
    timer = setInterval(() => {
      // This message holds nothing but "ready", so any address may receive it.
      window.opener?.postMessage({ blade: 'scan-ready' }, '*');
      if (++tries > 100) { stopWaiting(); say(t('No scan arrived. Open a saved scan file, or run the bookmark again.'), 'error'); }
    }, 250);
  } else if (location.hash === '#receive') {
    say(t('This site cut the connection between the tabs. Open the scan file the bookmark saved.'), 'error');
  }

  return () => { run++; controller.abort(); stopWaiting(); };
}
