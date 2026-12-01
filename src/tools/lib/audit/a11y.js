// Automated accessibility checks with axe-core, run on a scrubbed copy of the HTML in a hidden frame.
//
// The HTML is untrusted. Scripts, event handlers and everything that could load or navigate are
// removed first; the frame also gets its own Content Security Policy, on top of the one it inherits
// from Blade, so the only script that can run in it is the checker served by this site.
import { t, getLanguage } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { createReport, num } from './report.js';
import { MAX_HTML } from './seo.js';

const FRAME_CSP = "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; img-src data:; font-src data:";
const TIMEOUT = 90_000;
const LOCALES = { de: 'de', es: 'es', fr: 'fr', it: 'it', ja: 'ja', ko: 'ko', 'pt-BR': 'pt_BR', 'zh-Hans': 'zh_CN' };

export const WIDTHS = { desktop: 1280, mobile: 390 };
export const LEVELS = {
  a: ['wcag2a', 'wcag21a', 'wcag22a'],
  aa: ['wcag2a', 'wcag21a', 'wcag22a', 'wcag2aa', 'wcag21aa', 'wcag22aa'],
  aaa: ['wcag2a', 'wcag21a', 'wcag22a', 'wcag2aa', 'wcag21aa', 'wcag22aa', 'wcag2aaa', 'wcag21aaa'],
};
const KEPT_SRC = 'data-blade-src';
// Rules about a whole page make no sense for a pasted snippet.
const PAGE_RULES = ['document-title', 'html-has-lang', 'landmark-one-main', 'page-has-heading-one', 'region', 'bypass'];

/** CSS can load files too. Only inline data survives. */
export const scrubCss = (css) => String(css)
  .replace(/@import[^;]*;?/gi, '')
  .replace(/url\(\s*(?!['"]?data:)(?:"[^"]*"|'[^']*'|[^)'"]*)\s*\)/gi, 'none')
  .replace(/(?:-webkit-)?image-set\([^;}]*/gi, 'none');

/** Removes everything active or remote. Returns what was taken out, so the report can say. */
export function scrub(doc) {
  const removed = { stylesheets: doc.querySelectorAll('link[rel~="stylesheet" i]').length, scripts: doc.querySelectorAll('script').length, refresh: '' };
  for (const meta of doc.querySelectorAll('meta[http-equiv]')) {
    if (meta.getAttribute('http-equiv').toLowerCase() === 'refresh') removed.refresh = meta.getAttribute('content') || '';
    meta.remove();
  }
  for (const el of doc.querySelectorAll('script, noscript, link, base, portal, set[attributeName*="href" i], animate[attributeName*="href" i]')) el.remove();
  for (const style of doc.querySelectorAll('style')) style.textContent = scrubCss(style.textContent);
  const stack = [doc.documentElement];
  while (stack.length) {
    const el = stack.pop();
    // Only a template has a document fragment here; on <meta>, `content` is a string.
    if (el.localName === 'template' && el.content) stack.push(...el.content.children);
    stack.push(...el.children);
    const tag = el.localName;
    for (const { name, value } of [...el.attributes]) {
      const key = name.toLowerCase();
      if (key.startsWith('on') || ['srcset', 'srcdoc', 'poster', 'background', 'ping', 'autofocus', 'autoplay', 'action', 'formaction', 'manifest', 'codebase'].includes(key)) el.removeAttribute(name);
      else if (key === 'style') el.setAttribute(name, scrubCss(value));
      else if (key === 'src' && !/^data:image\//i.test(value)) {
        // Kept under another name, so a finding can still say which file it means.
        el.removeAttribute(name);
        el.setAttribute(KEPT_SRC, value);
      }
      else if (key === 'data' && tag === 'object') el.removeAttribute(name);
      else if ((key === 'href' || key === 'xlink:href') && tag !== 'a' && tag !== 'area' && !value.startsWith('#')) el.removeAttribute(name);
      // Links stay links, so their names can be checked, but go nowhere.
      else if ((key === 'href' || key === 'xlink:href') && /^[\s\u0000-\u001f]*(javascript|data|vbscript):/i.test(value.replace(/[\t\n\r]/g, ''))) el.setAttribute(name, '#');
    }
  }
  return removed;
}

const clip = (s, n = 160) => (s.length > n ? `${s.slice(0, n)}…` : s);
const criteria = (tags) => tags.map((x) => /^wcag(\d)(\d)(\d{1,2})$/.exec(x)).filter(Boolean).map((m) => `${m[1]}.${m[2]}.${m[3]}`);

function loadFrame(html, width, signal) {
  return new Promise((resolve, reject) => {
    const frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-same-origin allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.tabIndex = -1;
    frame.className = 'audit-frame';
    frame.style.setProperty('width', `${width}px`);
    const stop = () => { frame.remove(); reject(new ToolError(t('The check was stopped.'))); };
    signal?.addEventListener('abort', stop, { once: true });
    frame.addEventListener('load', () => resolve(frame), { once: true });
    frame.srcdoc = html;
    document.body.append(frame);
  });
}

const addScript = (doc, src) => new Promise((resolve, reject) => {
  const script = doc.createElement('script');
  script.src = src;
  script.onload = resolve;
  script.onerror = () => reject(new ToolError(t('The accessibility checker could not be loaded. If you are offline, save Blade for offline use first.')));
  doc.head.append(script);
});

export async function auditAccessibility(html, { level = 'aa', bestPractices = true, width = 'desktop', css = '', missingStyles = null } = {}, ctx = {}) {
  if (!String(html || '').trim()) throw new ToolError(t('Paste the HTML of a page first.'));
  if (html.length > MAX_HTML) throw new ToolError(t('That page is too large. The limit is {max} characters.', { max: num(MAX_HTML) }));
  if (!/<[a-z!/]/i.test(html)) throw new ToolError(t('That does not look like HTML. Paste the page’s source code, not its address.'));
  if (typeof document === 'undefined') throw new ToolError(t('This check needs a browser.'));

  const fragment = !/<html[\s>]|<!doctype\s/i.test(html);
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const removed = scrub(doc);
  if (css) {
    const style = doc.createElement('style');
    style.textContent = scrubCss(css);
    doc.head.prepend(style);
  }
  const policy = doc.createElement('meta');
  policy.setAttribute('http-equiv', 'Content-Security-Policy');
  policy.setAttribute('content', FRAME_CSP);
  doc.head.prepend(policy);

  const frame = await loadFrame(`<!doctype html>\n${doc.documentElement.outerHTML}`, typeof width === 'number' ? width : WIDTHS[width] || WIDTHS.desktop, ctx.signal);
  // A scan brings the page's CSS with it and counts what it could not read (missingStyles).
  // Pasted HTML has no such count, so every stylesheet it links to is missing.
  const unstyled = missingStyles ?? removed.stylesheets;
  let result;
  let timer;
  try {
    const inner = frame.contentDocument;
    await addScript(inner, ctx.asset('wasm/axe/axe.min.js'));
    const axe = frame.contentWindow.axe;
    const locale = LOCALES[getLanguage()];
    if (locale) {
      // Findings fall back to English if the translation cannot be loaded.
      try { axe.configure({ locale: await (await fetch(ctx.asset(`wasm/axe/${locale}.json`))).json() }); } catch { /* English */ }
    }
    const tags = [...(LEVELS[level] || LEVELS.aa), ...(bestPractices ? ['best-practice'] : [])];
    const rules = Object.fromEntries((fragment ? PAGE_RULES : []).map((id) => [id, { enabled: false }]));
    // axe adds the script it was loaded from to the page; keep it out of the results.
    result = await Promise.race([
      axe.run({ exclude: [['script']] }, { runOnly: { type: 'tag', values: tags }, rules, resultTypes: ['violations', 'incomplete', 'passes'] }),
      new Promise((_, reject) => { timer = setTimeout(() => reject(new ToolError(t('The check took too long. Try a smaller part of the page.'))), TIMEOUT); }),
    ]);
    // Copy out of the frame before it goes away.
    result = JSON.parse(JSON.stringify({ violations: result.violations, incomplete: result.incomplete, passes: result.passes }));
  } finally {
    clearTimeout(timer);
    frame.remove();
  }

  const r = createReport(t('Accessibility scan'));
  const detail = (rule) => {
    const list = criteria(rule.tags);
    return `${rule.description}${list.length ? ` (WCAG ${list.join(', ')})` : ''} [${rule.id}]`;
  };
  const items = (rule) => rule.nodes.map((n) => `${n.target.flat().join(' ')}  ${clip(n.html)}`.replaceAll(`${KEPT_SRC}=`, 'src='));
  const unsure = [];
  let elements = 0;
  for (const rule of result.violations) {
    // Without the page's stylesheets, measured colors are not the real ones.
    if (rule.id === 'color-contrast' && unstyled > 0) { unsure.push(rule); continue; }
    elements += rule.nodes.length;
    const add = ['critical', 'serious'].includes(rule.impact) ? r.error : rule.impact === 'moderate' ? r.warning : r.notice;
    add(rule.help, detail(rule), items(rule));
  }
  for (const rule of [...unsure, ...result.incomplete]) r.notice(t('Check by hand: {rule}', { rule: rule.help }), detail(rule), items(rule));
  if (removed.refresh) r.warning(t('The page refreshes or redirects by itself'), t('People need to be able to stop or delay timed changes.'), [removed.refresh]);
  // A rule can pass on some elements and fail on others; only clean ones count as passed.
  const flagged = new Set([...result.violations, ...result.incomplete].map((rule) => rule.id));
  for (const rule of result.passes) if (!flagged.has(rule.id)) r.pass(rule.help, detail(rule));

  r.stat(t('Elements with problems'), num(elements));
  r.limit(t('Automated checks find only some accessibility problems. A clean result does not mean a page is accessible: also test with a keyboard and a screen reader.'));
  if (unstyled > 0) r.limit(t('Some stylesheets were not included, so color contrast and hidden content may be judged wrongly.'));
  else if (missingStyles === null) r.limit(t('Only the styles inside the HTML were applied.'));
  r.limit(t('Scripts were removed and nothing was loaded from the network, so images, frames and interactive behavior were not tested.'));
  if (fragment) r.limit(t('This looks like part of a page, so whole-page rules such as the title and language were skipped.'));
  return r.report;
}
