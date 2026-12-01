// The report every site audit produces, as data, as text and as a panel on the page.
import { t, getLanguage } from '../../../core/i18n.js';

export const SEVERITIES = ['error', 'warning', 'notice', 'pass'];
const MARK = { error: '✗', warning: '!', notice: 'i', pass: '✓' };

export const severityLabel = (s) => ({ error: t('Problems'), warning: t('Warnings'), notice: t('Notes'), pass: t('Passed') })[s];

export const num = (n, digits = 0) => new Intl.NumberFormat(getLanguage(), { maximumFractionDigits: digits }).format(n);

/** Collects findings. `items` are the offending snippets, URLs or rows. */
export function createReport(title) {
  const report = { title, stats: [], findings: [], sections: [], limits: [] };
  const add = (severity) => (name, detail = '', items = []) => report.findings.push({ severity, title: name, detail, items });
  return {
    report,
    error: add('error'),
    warning: add('warning'),
    notice: add('notice'),
    pass: add('pass'),
    stat: (label, value) => report.stats.push([label, String(value)]),
    /** A titled table: columns and rows of strings. */
    section: (name, columns, rows) => { if (rows.length) report.sections.push({ title: name, columns, rows: rows.map((r) => r.map(String)) }); },
    /** What this report could not check. */
    limit: (text) => report.limits.push(text),
  };
}

export const counts = (report) => Object.fromEntries(SEVERITIES.map((s) => [s, report.findings.filter((f) => f.severity === s).length]));

const MAX_ITEMS = 10;
const sorted = (report) => [...report.findings].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));

export function toText(report) {
  const c = counts(report);
  const out = [`# ${report.title}`, '', SEVERITIES.map((s) => `${severityLabel(s)}: ${c[s]}`).join(' · ')];
  if (report.stats.length) out.push('', ...report.stats.map(([k, v]) => `${k}: ${v}`));
  for (const severity of SEVERITIES) {
    const list = report.findings.filter((f) => f.severity === severity);
    if (!list.length) continue;
    out.push('', `## ${severityLabel(severity)}`);
    for (const f of list) {
      out.push(`${MARK[severity]} ${f.title}`);
      if (f.detail) out.push(`  ${f.detail}`);
      for (const item of f.items.slice(0, MAX_ITEMS)) out.push(`  - ${item}`);
      if (f.items.length > MAX_ITEMS) out.push(`  - ${t('and {count} more', { count: f.items.length - MAX_ITEMS })}`);
    }
  }
  for (const s of report.sections) {
    out.push('', `## ${s.title}`, s.columns.join(' | '), ...s.rows.map((r) => r.join(' | ')));
  }
  if (report.limits.length) out.push('', `## ${t('Not checked')}`, ...report.limits.map((l) => `- ${l}`));
  return out.join('\n');
}

// The page view needs the data behind the text it was handed. Only a few recent ones are kept.
const made = new Map();

/** The tool's output in the chosen format, remembered so `reportView` can draw it. */
export function emit(report, format) {
  const output = format === 'json' ? JSON.stringify({ summary: counts(report), ...report }, null, 2) : toText(report);
  made.set(output, report);
  if (made.size > 8) made.delete(made.keys().next().value);
  return output;
}

export function drawReport(el, report, h) {
  const c = counts(report);
  const tile = (value, label, cls = '') => h(`div.stat${cls}`, h('strong', value), h('span', label));
  el.append(h('div.stats-grid',
    SEVERITIES.map((s) => tile(String(c[s]), severityLabel(s), `.sev-${s}`)),
    report.stats.map(([label, value]) => tile(value, label))));
  const list = h('ul.findings');
  for (const f of sorted(report)) {
    const body = [
      f.detail && h('p', f.detail),
      f.items.length > 0 && h('ul', f.items.slice(0, 50).map((i) => h('li', h('code', i)))),
      f.items.length > 50 && h('p', t('and {count} more', { count: f.items.length - 50 })),
    ].filter(Boolean);
    const head = [h(`span.mark.sev-${f.severity}`, { title: severityLabel(f.severity), role: 'img', 'aria-label': severityLabel(f.severity) }, MARK[f.severity]), h('span', f.title)];
    const details = body.length ? h('details', h('summary', head), body) : h('div.plain', head);
    if (f.severity === 'error') details.open = true;
    list.append(h('li', details));
  }
  el.append(list);
  for (const s of report.sections) {
    el.append(h('h3', s.title), h('div.table-wrap', h('table',
      h('thead', h('tr', s.columns.map((col) => h('th', col)))),
      h('tbody', s.rows.map((r) => h('tr', r.map((cell) => h('td', cell))))))));
  }
  if (report.limits.length) el.append(h('h3', t('Not checked')), h('ul', report.limits.map((l) => h('li', l))));
}

export function reportView(el, output, _options, { h }) {
  const report = made.get(output);
  if (report) drawReport(el, report, h);
}
