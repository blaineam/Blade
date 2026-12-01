// The SEO report card as text, a spreadsheet of pages, and a page that can be printed or shared.
import { t, getLanguage } from '../../../core/i18n.js';
import { num } from './report.js';

export const date = () => new Intl.DateTimeFormat(getLanguage(), { dateStyle: 'long' }).format(new Date());

const points = (n) => (n < 0.1 ? `<${num(0.1, 1)}` : num(n, 1));
export const lostLabel = (check) => t('−{points} points', { points: points(check.lost) });
export const passedLabel = (check) => (check.whole ? (check.score === 1 ? t('This rule is met') : t('This rule is not met')) : t('{passed} of {total} passed', { passed: num(check.passed), total: num(check.total) }));

export const failing = (result) => result.checks.filter((c) => c.score < 1);
export const passing = (result) => result.checks.filter((c) => c.score === 1);

const itemText = (item) => [item.url, item.note].filter(Boolean).join(' — ');

export function siteText(result) {
  const out = [`# ${t('SEO report card')}: ${result.site}`, date(), '', `${t('Grade')}: ${result.grade} (${result.score}/100)`];
  if (result.cap) out.push(t('The grade is limited to {limit}: {reason}', { limit: result.cap.limit, reason: result.cap.reason }));
  out.push(`${t('Pages graded')}: ${num(result.pagesGraded)}`, '');
  for (const c of result.categories) out.push(`- ${c.name}: ${c.score === null ? t('Not checked') : `${c.score}/100`}`);
  const bad = failing(result);
  if (bad.length) {
    out.push('', `## ${t('What to fix, most important first')}`);
    for (const [i, c] of bad.entries()) {
      out.push(`${i + 1}. ${c.title} (${lostLabel(c)}, ${passedLabel(c)})`, `   ${c.help}`);
      for (const item of c.affected.slice(0, 10)) out.push(`   - ${itemText(item)}`);
      if (c.affected.length > 10) out.push(`   - ${t('and {count} more', { count: c.total - c.passed - 10 })}`);
    }
  }
  const good = passing(result);
  if (good.length) out.push('', `## ${t('Passed')}`, ...good.map((c) => `✓ ${c.title}`));
  out.push('', `## ${t('All graded pages')}`, ...result.pages.map((p) => `${p.grade} ${p.score} ${p.url}`));
  out.push('', `## ${t('About this score')}`, ...result.limits.map((l) => `- ${l}`));
  return out.join('\n');
}

// Titles and addresses come from the graded site, so a spreadsheet must not read them as formulas.
const cell = (value) => {
  let s = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export function sitePagesCsv(result) {
  const titles = new Map(result.checks.map((c) => [c.id, c.title]));
  const rows = [[t('Page URL'), t('Grade'), t('Score'), t('Title'), t('Words'), t('Rules not met')]];
  for (const p of result.pages) rows.push([p.url, p.grade, p.score, p.title, p.words, p.issues.map((id) => titles.get(id)).join('; ')]);
  return `${rows.map((r) => r.map(cell).join(',')).join('\r\n')}\r\n`;
}

export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const STYLE = `body{font:15px/1.5 system-ui,sans-serif;color:#17171c;background:#fff;max-width:860px;margin:0 auto;padding:24px}
h1{margin:0 0 4px;overflow-wrap:anywhere}h2{margin-top:32px;border-bottom:2px solid #ddd;padding-bottom:4px}
.top{display:flex;gap:20px;align-items:center;margin:20px 0}.grade{font-size:56px;font-weight:800;border:6px solid currentColor;border-radius:50%;width:104px;height:104px;display:grid;place-items:center;flex:none}
.A,.B{color:#17703a}.C,.D{color:#8a5700}.F{color:#b3261e}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ddd;padding:6px;text-align:left;vertical-align:top;overflow-wrap:anywhere}
.cap{border:2px solid #b3261e;border-radius:8px;padding:10px}li{margin-bottom:10px;overflow-wrap:anywhere}ul ul li{margin:0;font-size:13px}small{color:#555}
@media print{body{padding:0}li{break-inside:avoid}}`;

/** A self-contained page: it loads nothing, so it can be emailed, or printed to PDF. */
export function siteHtml(result) {
  const e = escapeHtml;
  const bad = failing(result);
  const good = passing(result);
  const list = (check) => {
    if (!check.affected.length) return '';
    const more = check.total - check.passed - 25;
    return `<ul>${check.affected.slice(0, 25).map((i) => `<li>${e(itemText(i))}</li>`).join('')}${more > 0 ? `<li>${e(t('and {count} more', { count: more }))}</li>` : ''}</ul>`;
  };
  return `<!doctype html>
<html lang="${e(getLanguage())}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>${e(t('SEO report card'))}: ${e(result.site)}</title>
<style>${STYLE}</style>
</head>
<body>
<h1>${e(t('SEO report card'))}: ${e(result.site)}</h1>
<small>${e(date())} · ${e(t('Pages graded'))}: ${e(num(result.pagesGraded))}</small>
<div class="top"><div class="grade ${result.grade}">${result.grade}</div><div><strong>${result.score}/100</strong></div></div>
${result.cap ? `<p class="cap">${e(t('The grade is limited to {limit}: {reason}', { limit: result.cap.limit, reason: result.cap.reason }))}</p>` : ''}
<table>${result.categories.map((c) => `<tr><th>${e(c.name)}</th><td>${c.score === null ? e(t('Not checked')) : `${c.score}/100`}</td></tr>`).join('')}</table>
${bad.length ? `<h2>${e(t('What to fix, most important first'))}</h2><ol>${bad.map((c) => `<li><strong>${e(c.title)}</strong> <small>${e(lostLabel(c))} · ${e(passedLabel(c))}</small><br>${e(c.help)}${list(c)}</li>`).join('')}</ol>` : ''}
${good.length ? `<h2>${e(t('Passed'))}</h2><ul>${good.map((c) => `<li>${e(c.title)}</li>`).join('')}</ul>` : ''}
<h2>${e(t('All graded pages'))}</h2>
<table><tr><th>${e(t('Grade'))}</th><th>${e(t('Score'))}</th><th>${e(t('Page URL'))}</th></tr>${result.pages.map((p) => `<tr><td class="${p.grade}">${p.grade}</td><td>${p.score}</td><td>${e(p.url)}</td></tr>`).join('')}</table>
<h2>${e(t('About this score'))}</h2>
<ul>${result.limits.map((l) => `<li>${e(l)}</li>`).join('')}</ul>
</body>
</html>
`;
}
