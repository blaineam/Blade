// Reading and writing delimited text, shared by the data and tables packs.
// A table is {header: string[], rows: any[][], delimiter?: string}.
import { t, msg } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';

export const DELIMITERS = { auto: '', ',': ',', ';': ';', tab: '\t', '|': '|' };

export async function papa() {
  const m = await import('papaparse');
  return m.default || m;
}

/** CSV text → array of string rows, plus the delimiter that was used. */
export async function parseCsv(text, delimiter = 'auto') {
  const Papa = await papa();
  if (!String(text ?? '').trim()) throw new ToolError(t('The input is empty.'));
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  // A tab in the first line means tab-separated, however many commas the cells hold.
  const tabbed = /^[^\r\n"]*\t/.test(source);
  const result = Papa.parse(source, { delimiter: DELIMITERS[delimiter] || (tabbed ? '\t' : ''), skipEmptyLines: true });
  const bad = result.errors.find((e) => e.type === 'Quotes');
  if (bad) throw new ToolError(t('Invalid CSV: a quoted field is not closed correctly (row {row}).', { row: (bad.row ?? 0) + 1 }));
  return { rows: result.data, delimiter: result.meta.delimiter };
}

export const csvRows = async (text, delimiter) => (await parseCsv(text, delimiter)).rows;

export const uniqueNames = (names) => {
  const used = new Set();
  return names.map((n, i) => {
    const base = String(n ?? '') || `column${i + 1}`;
    let name = base;
    for (let k = 2; used.has(name); k++) name = `${base}_${k}`;
    used.add(name);
    return name;
  });
};

export const widest = (rows) => rows.reduce((n, r) => Math.max(n, r.length), 0);

export function asTable(rows, hasHeader = true) {
  const width = widest(rows);
  if (width > 5000) throw new ToolError(t('The table has too many columns.'));
  if (width * rows.length > 5_000_000) throw new ToolError(t('The data expands to too many values.'));
  const first = hasHeader ? rows[0] || [] : [];
  const header = uniqueNames(Array.from({ length: width }, (_, i) => first[i]));
  const body = rows.slice(hasHeader ? 1 : 0).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''));
  return { header, rows: body };
}

export const readCsv = async (text, o) => {
  const parsed = await parseCsv(text, o.delimiter);
  return { ...asTable(parsed.rows, o.header !== false), delimiter: parsed.delimiter };
};

/** The option value for a delimiter character. */
export const delimiterName = (character) => (character === '\t' ? 'tab' : character);

export async function writeCsv(table, { delimiter = ',', header = true, safe = false } = {}) {
  const Papa = await papa();
  const rows = header ? [table.header, ...table.rows] : table.rows;
  return Papa.unparse(rows, { delimiter: DELIMITERS[delimiter] || ',', newline: '\n', escapeFormulae: safe });
}

// ---- options and columns ---------------------------------------------------

export const delimiterChoices = [[',', msg('Comma')], [';', msg('Semicolon')], ['tab', msg('Tab')], ['|', msg('Pipe')]];
export const delimiterIn = () => ({ id: 'delimiter', type: 'select', label: msg('Input delimiter'), default: 'auto',
  choices: [['auto', msg('Detect automatically')], ...delimiterChoices] });
/** A default of 'same' keeps the input's delimiter, so tab-separated input stays tab-separated. */
export const delimiterOut = (def = ',', id = 'output') => ({ id, type: 'select', label: msg('Output delimiter'), default: def,
  choices: def === 'same' ? [['same', msg('Same as input')], ...delimiterChoices] : delimiterChoices });
export const outputDelimiter = (choice, table) => (choice === 'same' ? delimiterName(table.delimiter || ',') : choice);
export const headerOpt = () => ({ id: 'header', type: 'bool', label: msg('First row is a header'), default: true });
export const columnsOpt = (id, label) => ({ id, type: 'text', label, default: '', placeholder: msg('Names or numbers, e.g. name, 3') });

export function columnIndexes(spec, header) {
  const out = [];
  const list = String(spec).split(',').map((x) => x.trim()).filter(Boolean);
  for (const item of list) {
    let at = header.indexOf(item);
    if (at < 0) at = header.findIndex((h) => h.toLowerCase() === item.toLowerCase());
    const range = at < 0 && /^(\d+)\s*-\s*(\d+)$/.exec(item);
    if (range) {
      const from = Number(range[1]);
      const to = Number(range[2]);
      if (from < 1 || to > header.length || from > to) throw new ToolError(t('There is no column "{name}".', { name: item }));
      for (let i = from; i <= to; i++) out.push(i - 1);
      continue;
    }
    if (at < 0 && /^\d+$/.test(item) && Number(item) >= 1 && Number(item) <= header.length) at = Number(item) - 1;
    if (at < 0) throw new ToolError(t('There is no column "{name}".', { name: item }));
    out.push(at);
  }
  return out;
}

export const oneColumn = (spec, header) => (String(spec).trim() ? columnIndexes(spec, header)[0] : 0);
