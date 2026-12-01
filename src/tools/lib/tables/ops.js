// Table operations: stack, split, group, pivot, rename, calculate, replace, clean and check.
// All pure. Cells are strings.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { columnIndexes, uniqueNames } from './csv.js';
import { scan, sniffDelimiter } from './scan.js';
import { evaluate } from '../../calc.js';

const MAX_CELLS = 5_000_000;
const limitCells = (n) => { if (n > MAX_CELLS) throw new ToolError(t('The data expands to too many values.')); };
const collator = new Intl.Collator('en', { numeric: true });

/** "1,234.50" → 1234.5. Returns null for anything that is not clearly a number. */
export function toNumber(cell) {
  let s = String(cell).trim();
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  if (!/^[-+]?(\d+(\.\d*)?|\.\d+)([eE][-+]?\d+)?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

/** Hides the noise binary floating point adds, as a spreadsheet does. */
export const showNumber = (n) => String(Number(n.toPrecision(15)));

const needNumber = (cell, column) => {
  const n = toNumber(cell);
  if (n === null) throw new ToolError(t('“{value}” in column “{column}” is not a number.', { value: String(cell).slice(0, 60), column }));
  return n;
};

const median = (list) => {
  const s = [...list].sort((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

export const SUMMARIES = ['count', 'sum', 'mean', 'median', 'min', 'max', 'distinct', 'list'];

/** One value that summarizes a column's cells. Blank cells are ignored. */
export function summarize(kind, cells, column) {
  const filled = cells.filter((c) => String(c).trim() !== '');
  if (kind === 'count') return String(filled.length);
  if (kind === 'distinct') return String(new Set(filled).size);
  if (kind === 'list') return [...new Set(filled)].join('; ');
  if (!filled.length) return '';
  const numbers = filled.map((c) => needNumber(c, column));
  if (kind === 'sum') return showNumber(numbers.reduce((a, b) => a + b, 0));
  if (kind === 'mean') return showNumber(numbers.reduce((a, b) => a + b, 0) / numbers.length);
  if (kind === 'median') return showNumber(median(numbers));
  return showNumber(numbers.reduce((a, b) => (kind === 'min' ? Math.min(a, b) : Math.max(a, b))));
}

function groupRows(rows, indexes) {
  const groups = new Map();
  for (const row of rows) {
    const key = JSON.stringify(indexes.map((i) => row[i]));
    if (!groups.has(key)) groups.set(key, { values: indexes.map((i) => row[i]), rows: [] });
    groups.get(key).rows.push(row);
  }
  return [...groups.values()];
}

export function groupTable(table, { by = '', values = '', kinds = ['sum'] } = {}) {
  const keys = by.trim() ? columnIndexes(by, table.header) : [];
  const picked = values.trim() ? columnIndexes(values, table.header) : [];
  if (!kinds.length) throw new ToolError(t('Choose at least one kind of summary.'));
  const header = [...keys.map((i) => table.header[i]), 'rows', ...picked.flatMap((i) => kinds.map((k) => `${k}_${table.header[i]}`))];
  const groups = keys.length ? groupRows(table.rows, keys) : [{ values: [], rows: table.rows }];
  limitCells(groups.length * header.length);
  return {
    header: uniqueNames(header),
    rows: groups.map((g) => [...g.values, String(g.rows.length), ...picked.flatMap((i) => kinds.map((k) => summarize(k, g.rows.map((r) => r[i]), table.header[i])))]),
  };
}

export function pivotTable(table, { rows, columns, values = '', kind = 'sum', totals = true }) {
  const one = (spec, label) => {
    if (!String(spec).trim()) throw new ToolError(t('Enter a value for: {field}', { field: label }));
    return columnIndexes(spec, table.header)[0];
  };
  const rowAt = one(rows, t('Row column'));
  const columnAt = one(columns, t('Column column'));
  const valueAt = String(values).trim() ? one(values, t('Value column')) : -1;
  if (valueAt < 0 && kind !== 'count') throw new ToolError(t('Enter a value for: {field}', { field: t('Value column') }));
  const across = [...new Set(table.rows.map((r) => r[columnAt]))].sort(collator.compare);
  if (across.length > 1000) throw new ToolError(t('The column to spread across has more than {max} different values.', { max: 1000 }));
  const down = groupRows(table.rows, [rowAt]).sort((a, b) => collator.compare(a.values[0], b.values[0]));
  limitCells((down.length + 1) * (across.length + 2));
  const cell = (list) => {
    if (!list.length) return '';
    // Counting without a value column counts rows.
    return valueAt < 0 ? String(list.length) : summarize(kind, list.map((r) => r[valueAt]), table.header[valueAt]);
  };
  const line = (label, list) => {
    const buckets = new Map(across.map((a) => [a, []]));
    for (const r of list) buckets.get(r[columnAt]).push(r);
    return [label, ...across.map((a) => cell(buckets.get(a))), ...(totals ? [cell(list)] : [])];
  };
  const out = down.map((g) => line(g.values[0], g.rows));
  if (totals) out.push(line('Total', table.rows));
  return { header: uniqueNames([table.header[rowAt], ...across, ...(totals ? ['Total'] : [])]), rows: out };
}

export function stackTables(tables, { match = 'name', sources = null } = {}) {
  if (match === 'position') {
    const width = Math.max(...tables.map((x) => x.header.length));
    limitCells(tables.reduce((n, x) => n + x.rows.length, 0) * width);
    const longest = tables.find((x) => x.header.length === width);
    return {
      header: uniqueNames([...(sources ? ['source'] : []), ...longest.header]),
      rows: tables.flatMap((x, i) => x.rows.map((r) => [...(sources ? [sources[i]] : []), ...Array.from({ length: width }, (_, k) => r[k] ?? '')])),
    };
  }
  const header = [];
  const seen = new Map();
  for (const x of tables) {
    for (const name of x.header) {
      if (!seen.has(name)) { seen.set(name, header.length); header.push(name); }
    }
    if (header.length > 5000) throw new ToolError(t('The table has too many columns.'));
  }
  limitCells(tables.reduce((n, x) => n + x.rows.length, 0) * header.length);
  const rows = tables.flatMap((x, i) => x.rows.map((r) => {
    const out = Array(header.length).fill('');
    x.header.forEach((name, k) => { out[seen.get(name)] = r[k]; });
    return sources ? [sources[i], ...out] : out;
  }));
  return { header: sources ? uniqueNames(['source', ...header]) : header, rows };
}

export const MAX_PARTS = 1000;

/** [{name, rows}] — one part per `size` rows, or one per value of a column. */
export function splitTable(table, { by = 'rows', size = 1000, column = '' } = {}) {
  let parts;
  if (by === 'column') {
    if (!column.trim()) throw new ToolError(t('Enter a value for: {field}', { field: t('Column') }));
    const at = columnIndexes(column, table.header)[0];
    parts = groupRows(table.rows, [at]).map((g) => ({ name: g.values[0] || 'blank', rows: g.rows }));
  } else {
    parts = [];
    for (let i = 0; i < table.rows.length; i += size) parts.push({ name: '', rows: table.rows.slice(i, i + size) });
  }
  if (!parts.length) throw new ToolError(t('There are no rows to split.'));
  if (parts.length > MAX_PARTS) throw new ToolError(t('That would make more than {max} files.', { max: MAX_PARTS }));
  return parts;
}

const words = (s) => s.replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
export const HEADER_STYLES = {
  keep: (s) => s,
  trim: (s) => s.trim().replace(/\s+/g, ' '),
  lower: (s) => s.trim().toLowerCase(),
  upper: (s) => s.trim().toUpperCase(),
  snake: (s) => words(s).map((w) => w.toLowerCase()).join('_'),
  kebab: (s) => words(s).map((w) => w.toLowerCase()).join('-'),
  camel: (s) => words(s).map((w, i) => (i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join(''),
};

/** `renames` has one "old = new" per line. */
export function renameColumns(table, { renames = '', style = 'keep' } = {}) {
  const header = [...table.header];
  for (const line of renames.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const eq = line.indexOf('=');
    if (eq < 0) throw new ToolError(t('Write each rename as “old = new”: {line}', { line: line.slice(0, 80) }));
    const at = columnIndexes(line.slice(0, eq).trim(), table.header)[0];
    if (at === undefined) throw new ToolError(t('Write each rename as “old = new”: {line}', { line: line.slice(0, 80) }));
    header[at] = line.slice(eq + 1).trim();
  }
  return { ...table, header: uniqueNames(header.map(HEADER_STYLES[style] || HEADER_STYLES.keep)) };
}

const PLACEHOLDER = /\{([^{}]+)\}/g;

export function addColumn(table, { title: name = '', formula = '', kind = 'text', position = 'end' } = {}) {
  if (!formula) throw new ToolError(t('Enter a value for: {field}', { field: t('Formula') }));
  const used = [];
  const parts = formula.replace(PLACEHOLDER, (whole, column) => {
    const at = columnIndexes(column.trim(), table.header)[0];
    if (at === undefined) return whole;
    used.push(at);
    return `\u0000${used.length - 1}\u0000`;
  }).split('\u0000');
  // Odd entries are the numbers of the placeholders. Cell contents are never read as part of a formula.
  const value = (row) => {
    if (kind === 'text') return parts.map((p, i) => (i % 2 ? row[used[Number(p)]] : p)).join('');
    if (used.some((c) => String(row[c]).trim() === '')) return '';
    const variables = new Map(used.map((c, i) => [`col_${i}`, needNumber(row[c], table.header[c])]));
    const result = evaluate(parts.map((p, i) => (i % 2 ? ` col_${p} ` : p)).join(''), variables);
    return Number.isFinite(result) ? showNumber(result) : '';
  };
  const at = position === 'start' ? 0 : table.header.length;
  const insert = (list, item) => [...list.slice(0, at), item, ...list.slice(at)];
  return {
    ...table,
    header: uniqueNames(insert(table.header, name.trim() || 'new_column')),
    rows: table.rows.map((row) => insert(row, value(row))),
  };
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function replaceInColumns(table, { columns = '', find = '', replace = '', regex = false, sensitive = false, whole = false } = {}) {
  if (!find && !whole) throw new ToolError(t('Enter the text to find.'));
  const picked = new Set(columns.trim() ? columnIndexes(columns, table.header) : table.header.map((_, i) => i));
  let source = regex ? find : escapeRegExp(find);
  if (whole) source = `^(?:${source})$`;
  let pattern;
  try { pattern = new RegExp(source, `g${sensitive ? '' : 'i'}u`); } catch (error) { throw new ToolError(t('Invalid regular expression: {error}', { error: error.message })); }
  // With plain text, "$1" in the replacement means those two characters.
  const replacement = regex ? replace : () => replace;
  let size = 0;
  return {
    ...table,
    rows: table.rows.map((row) => row.map((cell, i) => {
      if (!picked.has(i)) return cell;
      const out = cell.replace(pattern, replacement);
      if ((size += out.length) > 50_000_000) throw new ToolError(t('The result would be too large.'));
      return out;
    })),
  };
}

export function cleanTable(table, { trim = true, collapse = false, dropRows = true, dropColumns = false, fill = 'none', fillValue = '', columns = '' } = {}) {
  const filled = new Set(columns.trim() ? columnIndexes(columns, table.header) : table.header.map((_, i) => i));
  const tidy = (c) => {
    let s = trim ? c.trim() : c;
    if (collapse) s = s.replace(/[^\S\r\n]+/g, ' ');
    return s;
  };
  let header = table.header.map(tidy);
  let rows = table.rows.map((r) => r.map(tidy));
  if (dropRows) rows = rows.filter((r) => r.some((c) => c.trim() !== ''));
  if (fill !== 'none') {
    const last = [];
    rows = rows.map((r) => r.map((c, i) => {
      if (c.trim() !== '') { last[i] = c; return c; }
      if (!filled.has(i)) return c;
      return fill === 'above' ? last[i] ?? c : fillValue;
    }));
  }
  if (dropColumns && rows.length) {
    const keep = header.map((_, i) => i).filter((i) => rows.some((r) => r[i].trim() !== ''));
    header = keep.map((i) => header[i]);
    rows = rows.map((r) => keep.map((i) => r[i]));
  }
  return { ...table, header: uniqueNames(header), rows };
}

/** Everything a strict CSV reader or a spreadsheet might trip over. `r` is an audit report. */
export function checkCsv(r, text, { delimiter = '', header = true } = {}) {
  if (!String(text || '').trim()) throw new ToolError(t('The input is empty.'));
  if (text.length > 10_000_000) throw new ToolError(t('That file is too large to check.'));
  const used = delimiter || sniffDelimiter(text.replace(/^﻿/, ''));
  const { records, problems } = scan(text, used);
  const at = (line) => t('Line {number}', { number: line });
  const flag = (add, list, title, detail = '') => { if (list.length) add(title, detail, list); };
  const of = (kind) => problems.filter((p) => p.kind === kind).map((p) => at(p.line));
  flag(r.error, of('unclosed'), t('A quoted cell is never closed'), t('Everything after it is read as part of one cell.'));
  flag(r.error, of('after'), t('Text follows a closing quote'), t('Double any quote that belongs inside a quoted cell.'));
  flag(r.warning, of('stray'), t('Quote inside an unquoted cell'), t('Put the cell in quotes and double the quote inside it.'));

  const blank = records.filter((x) => x.cells.length === 1 && x.cells[0] === '');
  const data = records.filter((x) => !(x.cells.length === 1 && x.cells[0] === ''));
  const expected = data[0]?.cells.length || 0;
  flag(r.error, data.filter((x) => x.cells.length !== expected).map((x) => `${at(x.line)}: ${t('{found} columns instead of {expected}', { found: x.cells.length, expected })}`), t('Rows with the wrong number of columns'));
  flag(r.notice, blank.map((x) => at(x.line)), t('Blank lines'));
  if (header && data.length) {
    const names = data[0].cells.map((c) => c.trim());
    flag(r.warning, names.map((n, i) => (n ? '' : t('Column {number}', { number: i + 1 }))).filter(Boolean), t('Columns without a name'));
    flag(r.warning, [...new Set(names.filter((n, i) => n && names.indexOf(n) !== i))], t('Column names used more than once'));
  }
  const where = (test) => {
    const found = [];
    for (const record of data) {
      const i = record.cells.findIndex(test);
      if (i >= 0) found.push(`${at(record.line)}, ${t('Column {number}', { number: i + 1 })}: ${JSON.stringify(record.cells[i].slice(0, 60))}`);
    }
    return found;
  };
  flag(r.notice, where((c) => c !== c.trim()), t('Cells with spaces at the start or end'));
  flag(r.warning, where((c) => /^[=+\-@\t\r]/.test(c) && toNumber(c) === null), t('Cells a spreadsheet may run as formulas'), t('Be careful opening this file in a spreadsheet if you did not make it.'));
  flag(r.warning, where((c) => /[\u0000-\u0008\u000b\u000c\u000e-\u001f�]/.test(c)), t('Cells with control or damaged characters'));
  if (/\r\n/.test(text) && /(^|[^\r])\n/.test(text)) r.notice(t('The file mixes two kinds of line endings'));
  if (text.charCodeAt(0) === 0xfeff) r.notice(t('The file starts with a byte order mark'), t('Some programs read it as part of the first column name.'));
  if (!r.report.findings.some((f) => f.severity === 'error' || f.severity === 'warning')) r.pass(t('No structural problems found'));
  r.stat(t('Delimiter'), used === '\t' ? t('Tab') : used);
  r.stat(t('Data rows'), Math.max(0, data.length - (header ? 1 : 0)));
  r.stat(t('Columns'), expected);
  return r.report;
}
