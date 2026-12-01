// Data and formats: JSON utilities, type generation, and conversions between JSON, YAML, TOML, XML,
// CSV, INI, .properties, Markdown tables, HTML tables and SQL.
import { t, msg } from '../core/i18n.js';
import { ToolError, utf8, formatBytes } from '../core/values.js';

// ---------------------------------------------------------------------------------------------
// Shared helpers

const MAX_DEPTH = 500;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
/** Assign without ever touching a prototype, so keys like "__proto__" stay ordinary data. */
const put = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
const own = (o, k) => (has(o, k) ? o[k] : undefined);
const stripBom = (s) => (s.charCodeAt(0) === 0xfeff ? s.slice(1) : s);

function lineColumn(text, pos) {
  const before = text.slice(0, pos).split('\n');
  return { line: before.length, column: before.at(-1).length + 1 };
}

const need = (text) => {
  if (!String(text).trim()) throw new ToolError(t('There is no input.'));
  return stripBom(String(text));
};

// ---- JSON -----------------------------------------------------------------------------------

const JSON_STRING = /"(?:[^"\\\u0000-\u001f]|\\(?:["\\/bfnrt]|u[0-9a-fA-F]{4}))*"/y;
const JSON_NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const JSON_WORD = /true|false|null/y;

/**
 * A strict JSON parser that keeps every token exactly as written, so formatting never changes big
 * numbers, escapes, duplicate keys or key order. Nodes: {o:[[rawKey, node]]}, {a:[node]}, {v:raw}.
 */
export function jsonTree(source) {
  const s = need(source);
  let i = 0;
  const fail = (at = i) => {
    const { line, column } = lineColumn(s, at);
    throw new ToolError(at >= s.length
      ? t('Invalid JSON: the input ends too early (line {line}, column {column}).', { line, column })
      : t('Invalid JSON at line {line}, column {column}: unexpected "{found}".', { line, column, found: s.slice(at, at + 12).split('\n')[0] }));
  };
  const space = () => {
    for (;;) {
      const c = s.charCodeAt(i);
      if (c === 32 || c === 10 || c === 13 || c === 9) i++; else return;
    }
  };
  const token = (re) => {
    re.lastIndex = i;
    const m = re.exec(s);
    if (!m) return null;
    i += m[0].length;
    return m[0];
  };
  const value = (depth) => {
    if (depth > MAX_DEPTH) throw new ToolError(t('The data is nested too deeply.'));
    space();
    const c = s[i];
    if (c === '{' || c === '[') {
      const isMap = c === '{';
      const close = isMap ? '}' : ']';
      const items = [];
      i++;
      space();
      if (s[i] === close) { i++; return isMap ? { o: items } : { a: items }; }
      for (;;) {
        if (isMap) {
          space();
          const key = token(JSON_STRING) ?? fail();
          space();
          if (s[i] !== ':') fail();
          i++;
          items.push([key, value(depth + 1)]);
        } else items.push(value(depth + 1));
        space();
        if (s[i] === ',') { i++; continue; }
        if (s[i] === close) { i++; break; }
        fail();
      }
      return isMap ? { o: items } : { a: items };
    }
    const raw = token(c === '"' ? JSON_STRING : c === '-' || (c >= '0' && c <= '9') ? JSON_NUMBER : JSON_WORD);
    if (raw === null) fail();
    return { v: raw };
  };
  const root = value(0);
  space();
  if (i < s.length) fail();
  return root;
}

export function readJson(source) {
  jsonTree(source);
  return JSON.parse(stripBom(String(source)));
}

const indentOf = (v) => (v === 'tab' ? '\t' : ' '.repeat(Number(v) || 2));
export const toJson = (value, indent = '2') => JSON.stringify(value, null, indent === '0' ? 0 : indentOf(indent));

function printTree(node, unit, pad = '') {
  const list = node.o || node.a;
  if (!list) return node.v;
  const [open, close] = node.o ? ['{', '}'] : ['[', ']'];
  if (!list.length) return open + close;
  const inner = pad + unit;
  const body = list.map((item) => (node.o
    ? `${item[0]}:${unit ? ' ' : ''}${printTree(item[1], unit, inner)}`
    : printTree(item, unit, inner)));
  return unit ? `${open}\n${inner}${body.join(`,\n${inner}`)}\n${pad}${close}` : `${open}${body.join(',')}${close}`;
}

const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'variant' });

function sortTree(node, direction) {
  if (node.o) {
    node.o = node.o.map(([k, v]) => [JSON.parse(k), k, sortTree(v, direction)])
      .sort((x, y) => direction * collator.compare(x[0], y[0])).map(([, k, v]) => [k, v]);
  } else if (node.a) node.a = node.a.map((v) => sortTree(v, direction));
  return node;
}

function sortValue(v) {
  if (Array.isArray(v)) return v.map(sortValue);
  if (!isObj(v)) return v;
  const out = {};
  for (const k of Object.keys(v).sort(collator.compare)) put(out, k, sortValue(v[k]));
  return out;
}

/** Turn parser output (dates, big integers, prototype-less objects) into plain JSON-safe data. */
function plain(value) {
  let budget = 2_000_000;
  const seen = new Set();
  const walk = (v, depth) => {
    if (--budget < 0) throw new ToolError(t('The data expands to too many values.'));
    if (typeof v === 'bigint') return Number.isSafeInteger(Number(v)) ? Number(v) : String(v);
    if (v === null || typeof v !== 'object') return v === undefined ? null : v;
    if (v instanceof Date) return Number.isNaN(v.getTime()) ? null : v.toISOString();
    if (v instanceof Uint8Array) return btoa(String.fromCharCode(...v.subarray(0, 100_000)));
    if (depth > MAX_DEPTH || seen.has(v)) throw new ToolError(t('The data is nested too deeply.'));
    seen.add(v);
    let out;
    if (Array.isArray(v)) out = v.map((x) => walk(x, depth + 1));
    else {
      out = {};
      for (const k of Object.keys(v)) put(out, k, walk(v[k], depth + 1));
    }
    seen.delete(v);
    return out;
  };
  return walk(value, 0);
}

// ---- YAML, TOML, XML ------------------------------------------------------------------------

const parseFailure = (format, error) => new ToolError(t('Invalid {format}: {error}', { format, error: error.message?.split('\n')[0] || String(error) }));

async function yamlDocuments(text) {
  const yaml = await import('js-yaml');
  const source = need(text);
  try {
    return yaml.loadAll(source, { schema: yaml.CORE_SCHEMA.withTags(yaml.mergeTag), maxAliases: 10_000 });
  } catch (error) {
    if (error.mark) {
      throw new ToolError(t('Invalid YAML at line {line}, column {column}: {error}', { line: error.mark.line + 1, column: error.mark.column + 1, error: error.reason }));
    }
    throw parseFailure('YAML', error);
  }
}

async function readYaml(text) {
  const docs = await yamlDocuments(text);
  if (!docs.length) throw new ToolError(t('There is no input.'));
  return plain(docs.length === 1 ? docs[0] : docs);
}

async function writeYaml(value, { indent = '2', quote = 'single' } = {}) {
  const yaml = await import('js-yaml');
  return yaml.dump(value, { indent: Number(indent) || 2, lineWidth: -1, noRefs: true, quoteStyle: quote });
}

async function readToml(text) {
  const toml = await import('smol-toml');
  const source = need(text);
  try {
    return plain(toml.parse(source, { integersAsBigInt: 'asNeeded' }));
  } catch (error) { throw parseFailure('TOML', error); }
}

async function writeToml(value) {
  const toml = await import('smol-toml');
  // TOML has no null: empty keys are left out, and the document must be a table.
  const clean = (v) => {
    if (Array.isArray(v)) return v.filter((x) => x !== null).map(clean);
    if (!isObj(v)) return v;
    const out = {};
    for (const k of Object.keys(v)) if (v[k] !== null) put(out, k, clean(v[k]));
    return out;
  };
  const top = isObj(value) ? value : { items: Array.isArray(value) ? value : [value] };
  try {
    return `${toml.stringify(clean(top)).trimEnd()}\n`;
  } catch (error) { throw parseFailure('TOML', error); }
}

async function checkXml(text) {
  const { XMLValidator } = await import('fast-xml-parser');
  const source = need(text);
  const result = XMLValidator.validate(source);
  if (result !== true) {
    throw new ToolError(t('Invalid XML at line {line}, column {column}: {error}', { line: result.err.line, column: result.err.col ?? 1, error: result.err.msg }));
  }
  return source;
}

async function readXml(text, { types = false, attributes = true, prefix = '@' } = {}) {
  const { XMLParser } = await import('fast-xml-parser');
  const source = await checkXml(text);
  const parser = new XMLParser({
    ignoreAttributes: !attributes, attributeNamePrefix: prefix, textNodeName: '#text',
    parseTagValue: types, parseAttributeValue: types, htmlEntities: true,
    numberParseOptions: { leadingZeros: false, hex: false, eNotation: true },
  });
  let parsed;
  try { parsed = parser.parse(source); } catch (error) { throw parseFailure('XML', error); }
  // Attributes first, which is how they read in the source.
  const order = (v) => {
    if (Array.isArray(v)) return v.map(order);
    if (!isObj(v)) return v;
    const out = {};
    const keys = Object.keys(v);
    const isAttr = (k) => attributes && prefix && k.startsWith(prefix);
    for (const k of [...keys.filter(isAttr), ...keys.filter((k) => !isAttr(k))]) put(out, k, order(v[k]));
    return out;
  };
  return order(parsed);
}

const xmlName = (k) => {
  const name = String(k).replace(/[^\p{L}\p{N}_.:-]/gu, '_');
  return /^[\p{L}_:]/u.test(name) && !/^(__proto__|constructor|prototype)$/.test(name) ? name : `_${name}`;
};

async function writeXml(value, { root = 'root', indent = '2', declaration = true } = {}) {
  const { XMLBuilder } = await import('fast-xml-parser');
  const rename = (v) => {
    if (Array.isArray(v)) return v.map((x) => (Array.isArray(x) ? { item: rename(x) } : rename(x)));
    if (!isObj(v)) return v === null ? '' : v;
    const out = {};
    for (const k of Object.keys(v)) {
      if (k === '#text') put(out, k, v[k]);
      else if (k.startsWith('@') && !isObj(v[k]) && !Array.isArray(v[k])) put(out, `@${xmlName(k.slice(1))}`, v[k] === null ? '' : String(v[k]));
      else put(out, xmlName(k), rename(v[k]));
    }
    return out;
  };
  let data = value;
  if (isObj(data) && has(data, '?xml')) {
    data = { ...data };
    delete data['?xml'];
  }
  const keys = isObj(data) ? Object.keys(data) : [];
  const single = keys.length === 1 && !/^[@#?]/.test(keys[0]) && !Array.isArray(data[keys[0]]);
  if (!single) {
    const name = xmlName(root || 'root');
    data = { [name]: Array.isArray(data) ? { item: data } : data };
  }
  const builder = new XMLBuilder({
    ignoreAttributes: false, attributeNamePrefix: '@', textNodeName: '#text', format: true,
    indentBy: indentOf(indent), suppressEmptyNode: true, suppressBooleanAttributes: false,
  });
  const body = builder.build(rename(data)).trim();
  return `${declaration ? '<?xml version="1.0" encoding="UTF-8"?>\n' : ''}${body}\n`;
}

// ---- tables ---------------------------------------------------------------------------------

const DELIMITERS = { auto: '', ',': ',', ';': ';', tab: '\t', '|': '|' };

async function papa() {
  const m = await import('papaparse');
  return m.default || m;
}

/** CSV text → array of string rows. */
async function csvRows(text, delimiter = 'auto') {
  const Papa = await papa();
  const source = need(text);
  const result = Papa.parse(source, { delimiter: DELIMITERS[delimiter] ?? '', skipEmptyLines: true });
  const bad = result.errors.find((e) => e.type === 'Quotes');
  if (bad) throw new ToolError(t('Invalid CSV: a quoted field is not closed correctly (row {row}).', { row: (bad.row ?? 0) + 1 }));
  return result.data;
}

const uniqueNames = (names) => {
  const used = new Set();
  return names.map((n, i) => {
    const base = String(n ?? '') || `column${i + 1}`;
    let name = base;
    for (let k = 2; used.has(name); k++) name = `${base}_${k}`;
    used.add(name);
    return name;
  });
};

const widest = (rows) => rows.reduce((n, r) => Math.max(n, r.length), 0);

/** A table is {header: string[], rows: any[][]}. */
function asTable(rows, hasHeader = true) {
  const width = widest(rows);
  if (width > 5000) throw new ToolError(t('The table has too many columns.'));
  if (width * rows.length > 5_000_000) throw new ToolError(t('The data expands to too many values.'));
  const first = hasHeader ? rows[0] || [] : [];
  const header = uniqueNames(Array.from({ length: width }, (_, i) => first[i]));
  const body = rows.slice(hasHeader ? 1 : 0).map((r) => Array.from({ length: width }, (_, i) => r[i] ?? ''));
  return { header, rows: body };
}

const readCsv = async (text, o) => asTable(await csvRows(text, o.delimiter), o.header !== false);

async function writeCsv(table, { delimiter = ',', header = true, safe = false } = {}) {
  const Papa = await papa();
  const rows = header ? [table.header, ...table.rows] : table.rows;
  return Papa.unparse(rows, { delimiter: DELIMITERS[delimiter] || ',', newline: '\n', escapeFormulae: safe });
}

const NUMBER = /^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?$/;
function typed(text) {
  if (typeof text !== 'string') return text;
  if (text === 'true') return true;
  if (text === 'false') return false;
  if (text === 'null') return null;
  if (NUMBER.test(text)) {
    const n = Number(text);
    // Long digit strings (card numbers, ids) would lose precision, so they stay text.
    if (Number.isFinite(n) && (!/^-?\d+$/.test(text) || Number.isSafeInteger(n))) return n;
  }
  return text;
}

const records = (table, convert = false) => table.rows.map((row) => {
  const out = {};
  table.header.forEach((h, i) => put(out, h, convert ? typed(row[i]) : row[i]));
  return out;
});

const cellText = (v) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));

/** Find the list of records inside a document, such as {"data": [ … ]} or a parsed XML tree. */
function findRecords(value) {
  if (Array.isArray(value)) return value;
  let best = null;
  const walk = (v, depth) => {
    if (depth > 8 || best?.depth <= depth) return;
    if (Array.isArray(v)) {
      if (!best || depth < best.depth) best = { list: v, depth };
    } else if (isObj(v)) for (const k of Object.keys(v)) if (k !== '?xml') walk(v[k], depth + 1);
  };
  if (isObj(value)) {
    const keys = Object.keys(value).filter((k) => k !== '?xml');
    // One wrapper key (or an XML root) is looked through; otherwise the object is one record.
    if (keys.length === 1 && value[keys[0]] !== null && typeof value[keys[0]] === 'object') return findRecords(value[keys[0]]);
    if (keys.length && keys.every((k) => value[k] !== null && typeof value[k] === 'object')) walk(value, 0);
    else if (keys.filter((k) => Array.isArray(value[k])).length === 1) walk(value, 0);
  }
  return best ? best.list : [value];
}

function valueTable(value, flat = true) {
  const list = findRecords(value);
  if (!list.length) throw new ToolError(t('There are no rows to convert.'));
  if (list.every(Array.isArray)) {
    const table = asTable(list.map((r) => r.map(cellText)), true);
    return table;
  }
  const header = new Map();
  let cells = 0;
  const rows = list.map((item) => {
    const row = new Map();
    const add = (key, v, depth) => {
      if (flat && isObj(v) && Object.keys(v).length && depth < 20) {
        for (const k of Object.keys(v)) add(`${key}.${k}`, v[k], depth + 1);
      } else {
        row.set(key, cellText(v));
        if (!header.has(key)) header.set(key, header.size);
      }
    };
    if (isObj(item)) for (const k of Object.keys(item)) add(k, item[k], 0);
    else add('value', item, 0);
    return row;
  });
  const names = [...header.keys()];
  cells = names.length * rows.length;
  if (cells > 5_000_000) throw new ToolError(t('The data expands to too many values.'));
  return { header: names, rows: rows.map((r) => names.map((n) => r.get(n) ?? '')) };
}

const displayWidth = (s) => [...s].reduce((n, c) => n + (/[\u1100-\u115f\u2e80-\ua4cf\uac00-\ud7a3\uf900-\ufaff\uff00-\uff60]/.test(c) ? 2 : 1), 0);
const padTo = (s, w, align = 'left') => {
  const gap = Math.max(0, w - displayWidth(s));
  if (align === 'right') return ' '.repeat(gap) + s;
  if (align === 'center') return ' '.repeat(gap >> 1) + s + ' '.repeat(gap - (gap >> 1));
  return s + ' '.repeat(gap);
};
// Padding stops at 120 columns, so one huge cell cannot multiply into every other row.
const columnWidths = (grid, min = 1) => (grid[0] || []).map((_, i) => grid.reduce((n, r) => Math.max(n, Math.min(120, displayWidth(r[i]))), min));

function markdownTable({ header, rows }, align = 'none') {
  const clean = (v) => cellText(v).replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>');
  const grid = [header, ...rows].map((r) => r.map(clean));
  const widths = columnWidths(grid, 3);
  const how = (i) => (Array.isArray(align) ? align[i] || 'none' : align);
  const line = (r) => `| ${r.map((c, i) => padTo(c, widths[i], how(i))).join(' | ')} |`;
  const rule = widths.map((w, i) => {
    const a = how(i);
    return `${a === 'left' || a === 'center' ? ':' : '-'}${'-'.repeat(w - 2)}${a === 'right' || a === 'center' ? ':' : '-'}`;
  });
  return [line(grid[0]), `| ${rule.join(' | ')} |`, ...grid.slice(1).map(line)].join('\n');
}

function splitRow(line) {
  const cells = [''];
  const s = line.trim();
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cells[cells.length - 1] += '|'; i++; } else if (s[i] === '|') cells.push('');
    else cells[cells.length - 1] += s[i];
  }
  if (s.startsWith('|')) cells.shift();
  if (s.endsWith('|') && !s.endsWith('\\|')) cells.pop();
  return cells.map((c) => c.trim());
}

function readMarkdownTable(text) {
  const lines = need(text).split(/\r?\n/);
  const isRule = (l) => l.includes('-') && l.includes('|') && /^[\s|:-]+$/.test(l);
  const at = lines.findIndex((l, i) => i > 0 && isRule(l) && lines[i - 1].includes('|'));
  if (at < 0) throw new ToolError(t('No Markdown table was found.'));
  const head = splitRow(lines[at - 1]);
  const align = splitRow(lines[at]).map((c) => (c.startsWith(':') ? (c.endsWith(':') ? 'center' : 'left') : c.endsWith(':') ? 'right' : 'none'));
  const rows = [head];
  for (let i = at + 1; i < lines.length && lines[i].includes('|'); i++) rows.push(splitRow(lines[i]).map((c) => c.replace(/<br\s*\/?>/gi, '\n')));
  return { ...asTable(rows), align };
}

// ---- a small, linear-time HTML tokenizer (also used by the code pack) ------------------------

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—',
  ndash: '–', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', laquo: '«', raquo: '»', euro: '€', pound: '£', yen: '¥', cent: '¢',
  deg: '°', plusmn: '±', times: '×', divide: '÷', frac12: '½', frac14: '¼', frac34: '¾', bull: '•', middot: '·', larr: '←',
  rarr: '→', uarr: '↑', darr: '↓', sect: '§', para: '¶', iexcl: '¡', iquest: '¿', agrave: 'à', aacute: 'á', eacute: 'é',
  egrave: 'è', iacute: 'í', oacute: 'ó', uacute: 'ú', ntilde: 'ñ', ccedil: 'ç', auml: 'ä', ouml: 'ö', uuml: 'ü', szlig: 'ß',
};

export const decodeEntities = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (all, name) => {
  if (name[0] === '#') {
    const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code >= 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
  }
  return has(ENTITIES, name) ? ENTITIES[name] : all;
});

export const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const RAW_ELEMENTS = new Set(['script', 'style', 'textarea', 'title']);

/** Tokens: {type:'text'|'comment'|'decl'|'start'|'end', raw, name?, attrs?: [[name, value|null]], selfClosing?} */
export function htmlTokens(source) {
  const out = [];
  const lower = source.toLowerCase();
  const n = source.length;
  let i = 0;
  let textStart = 0;
  const flush = (end) => { if (end > textStart) out.push({ type: 'text', raw: source.slice(textStart, end) }); };
  const attribute = /[\s/]*([^\s/>=][^\s/>=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/y;
  while (i < n) {
    const open = source.indexOf('<', i);
    if (open < 0) break;
    const next = source[open + 1] || '';
    if (source.startsWith('<!--', open)) {
      flush(open);
      const end = source.indexOf('-->', open + 4);
      i = end < 0 ? n : end + 3;
      out.push({ type: 'comment', raw: source.slice(open, i) });
    } else if (next === '!' || next === '?') {
      flush(open);
      const end = source.indexOf('>', open);
      i = end < 0 ? n : end + 1;
      out.push({ type: 'decl', raw: source.slice(open, i) });
    } else if (next === '/' && /[a-z]/i.test(source[open + 2] || '')) {
      flush(open);
      const end = source.indexOf('>', open);
      i = end < 0 ? n : end + 1;
      out.push({ type: 'end', raw: source.slice(open, i), name: /^<\/([^\s/>]*)/.exec(source.slice(open, i))[1] });
    } else if (/[a-z]/i.test(next)) {
      flush(open);
      const nameMatch = /[^\s/>]+/y;
      nameMatch.lastIndex = open + 1;
      const name = nameMatch.exec(source)[0];
      let at = open + 1 + name.length;
      const attrs = [];
      for (;;) {
        attribute.lastIndex = at;
        const m = attribute.exec(source);
        if (!m) break;
        attrs.push([m[1], m[2] ?? m[3] ?? m[4] ?? null]);
        at = attribute.lastIndex;
      }
      const end = source.indexOf('>', at);
      i = end < 0 ? n : end + 1;
      const selfClosing = source[i - 2] === '/';
      out.push({ type: 'start', raw: source.slice(open, i), name, attrs, selfClosing });
      const tag = name.toLowerCase();
      if (RAW_ELEMENTS.has(tag) && !selfClosing) {
        let close = lower.indexOf(`</${tag}`, i);
        if (close < 0) close = n;
        if (close > i) out.push({ type: 'text', raw: source.slice(i, close), rawText: true });
        i = close;
      }
    } else {
      i = open + 1;
      continue;
    }
    textStart = i;
  }
  flush(n);
  return out;
}

function readHtmlTable(text, number = 1) {
  const tables = [];
  const stack = [];
  for (const token of htmlTokens(need(text))) {
    const name = token.name?.toLowerCase();
    const top = stack.at(-1);
    if (token.type === 'start' && name === 'table') {
      const table = { rows: [], row: null, cell: null };
      tables.push(table);
      stack.push(table);
    } else if (!top) continue;
    else if (token.type === 'end' && name === 'table') stack.pop();
    else if (token.type === 'start' && name === 'tr') { top.row = []; top.rows.push(top.row); top.cell = null; } else if (token.type === 'start' && (name === 'td' || name === 'th')) {
      if (!top.row) { top.row = []; top.rows.push(top.row); }
      const span = Math.min(100, Math.max(1, parseInt(token.attrs.find(([k]) => k.toLowerCase() === 'colspan')?.[1], 10) || 1));
      top.cell = { text: '', span };
      top.row.push(top.cell);
    } else if (token.type === 'end' && (name === 'td' || name === 'th' || name === 'tr')) top.cell = null;
    else if (top.cell && token.type === 'start' && name === 'br') top.cell.text += '\n';
    else if (top.cell && token.type === 'text') top.cell.text += token.raw;
  }
  if (!tables.length) throw new ToolError(t('No HTML table was found.'));
  const table = tables[number - 1];
  if (!table) throw new ToolError(t('There are only {count} tables.', { count: tables.length }));
  const rows = table.rows.filter((r) => r.length).map((r) => r.flatMap((c) => [
    decodeEntities(c.text.replace(/[ \t\r\n]+/g, ' ').trim()), ...Array(c.span - 1).fill('')]));
  if (!rows.length) throw new ToolError(t('There are no rows to convert.'));
  return asTable(rows);
}

function htmlTable({ header, rows }, withHead = true) {
  const cell = (tag, v) => `<${tag}>${escapeHtml(cellText(v)).replace(/\r?\n/g, '<br>')}</${tag}>`;
  const row = (tag, r) => `    <tr>\n${r.map((v) => `      ${cell(tag, v)}`).join('\n')}\n    </tr>`;
  const head = withHead ? `  <thead>\n${row('th', header)}\n  </thead>\n` : '';
  return `<table>\n${head}  <tbody>\n${rows.map((r) => row('td', r)).join('\n')}\n  </tbody>\n</table>`;
}

// ---- SQL ------------------------------------------------------------------------------------

function sqlWriter(dialect) {
  const ident = (name) => {
    const s = String(name);
    if (dialect === 'mysql') return `\`${s.replace(/`/g, '``')}\``;
    if (dialect === 'sqlserver') return `[${s.replace(/]/g, ']]')}]`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const literal = (v) => {
    if (v === null || v === undefined) return 'NULL';
    if (typeof v === 'number') return Number.isFinite(v) ? String(v) : 'NULL';
    if (typeof v === 'boolean') return dialect === 'sqlserver' || dialect === 'sqlite' ? (v ? '1' : '0') : v ? 'TRUE' : 'FALSE';
    let s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    if (dialect === 'mysql') s = s.replace(/\\/g, '\\\\');
    return `'${s.replace(/'/g, "''")}'`;
  };
  return { ident, literal };
}

function toSql(list, o) {
  if (!list.length) throw new ToolError(t('There are no rows to convert.'));
  const rows = list.map((r) => (isObj(r) ? r : { value: r }));
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  if (!columns.length) throw new ToolError(t('There are no rows to convert.'));
  if (columns.length * rows.length > 5_000_000) throw new ToolError(t('The data expands to too many values.'));
  const { ident, literal } = sqlWriter(o.dialect);
  const table = String(o.table || 'my_table').split('.').map(ident).join('.');
  const out = [];
  if (o.create) {
    const typeOf = (c) => {
      const values = rows.map((r) => own(r, c)).filter((v) => v !== null && v !== undefined);
      if (values.length && values.every((v) => typeof v === 'boolean')) return { sqlserver: 'BIT', sqlite: 'INTEGER' }[o.dialect] || 'BOOLEAN';
      if (values.length && values.every((v) => Number.isInteger(v))) return values.some((v) => Math.abs(v) > 2147483647) ? 'BIGINT' : 'INTEGER';
      if (values.length && values.every((v) => typeof v === 'number')) return { postgresql: 'DOUBLE PRECISION', sqlserver: 'FLOAT', sqlite: 'REAL' }[o.dialect] || 'DOUBLE PRECISION';
      return o.dialect === 'sqlserver' ? 'NVARCHAR(MAX)' : 'TEXT';
    };
    out.push(`CREATE TABLE ${table} (\n${columns.map((c) => `  ${ident(c)} ${typeOf(c)}`).join(',\n')}\n);\n`);
  }
  const head = `INSERT INTO ${table} (${columns.map(ident).join(', ')}) VALUES`;
  const tuples = rows.map((r) => `(${columns.map((c) => literal(own(r, c))).join(', ')})`);
  const batch = Math.max(1, o.batch || 1);
  for (let i = 0; i < tuples.length; i += batch) {
    const part = tuples.slice(i, i + batch);
    out.push(part.length === 1 ? `${head} ${part[0]};` : `${head}\n  ${part.join(',\n  ')};`);
  }
  return out.join('\n');
}

const SQL_TOKEN = /\s+|--[^\n]*|\/\*[\s\S]*?(?:\*\/|$)|'(?:[^'\\]|\\[\s\S]|'')*(?:'|$)|"(?:[^"]|"")*(?:"|$)|`(?:[^`]|``)*(?:`|$)|\[[^\]]{0,1000}\]|-?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[\p{L}_@#$][\p{L}\p{N}_@#$]*|[\s\S]/uy;

function readSqlInserts(text) {
  const source = need(text);
  const tokens = [];
  for (let i = 0; i < source.length;) {
    SQL_TOKEN.lastIndex = i;
    const m = SQL_TOKEN.exec(source)[0];
    i += m.length;
    if (!/^(\s|--|\/\*)/.test(m)) tokens.push(m);
  }
  let i = 0;
  const bad = () => { throw new ToolError(t('That INSERT statement could not be read.')); };
  const word = () => (tokens[i] || '').toUpperCase();
  const unquote = (s) => {
    if (/^["`]/.test(s)) return s.slice(1, -1).split(s[0] + s[0]).join(s[0]);
    return s.startsWith('[') ? s.slice(1, -1) : s;
  };
  const value = () => {
    let first = tokens[i];
    if (first === undefined) bad();
    if (/^[NE]$/i.test(first) && tokens[i + 1]?.startsWith("'")) first = tokens[++i];
    if (first.startsWith("'")) {
      i++;
      if (first.length < 2 || !first.endsWith("'")) bad();
      return first.slice(1, -1).replace(/''|\\(['\\])/g, (all, c) => c || "'");
    }
    // Anything else (numbers, NULL, function calls) is read up to the next separator.
    let depth = 0;
    let expr = '';
    for (; i < tokens.length; i++) {
      if (!depth && (tokens[i] === ',' || tokens[i] === ')')) break;
      if (tokens[i] === '(') depth++;
      if (tokens[i] === ')') depth--;
      expr += tokens[i];
    }
    if (/^null$/i.test(expr)) return null;
    if (/^(true|false)$/i.test(expr)) return expr.toLowerCase() === 'true';
    return typed(expr);
  };
  const tuple = (read) => {
    if (tokens[i] !== '(') bad();
    i++;
    const items = [];
    for (;;) {
      items.push(read());
      if (tokens[i] === ',') { i++; continue; }
      if (tokens[i] === ')') { i++; return items; }
      bad();
    }
  };
  const out = [];
  while (i < tokens.length) {
    if (word() !== 'INSERT') { i++; continue; }
    i++;
    while (i < tokens.length && word() !== 'INTO') i++;
    i++;
    while (i < tokens.length && tokens[i] !== '(' && word() !== 'VALUES') i++;
    let columns = null;
    if (tokens[i] === '(') columns = tuple(() => unquote(tokens[i++] ?? bad()));
    if (word() !== 'VALUES') bad();
    i++;
    for (;;) {
      const values = tuple(value);
      if (columns && values.length !== columns.length) throw new ToolError(t('A row has {found} values but there are {expected} columns.', { found: values.length, expected: columns.length }));
      const row = {};
      values.forEach((v, k) => put(row, columns ? columns[k] : `column${k + 1}`, v));
      out.push(row);
      if (tokens[i] !== ',') break;
      i++;
    }
  }
  if (!out.length) throw new ToolError(t('No INSERT statement was found.'));
  return out;
}

// ---- INI and .properties --------------------------------------------------------------------

function readIni(text, convert = false) {
  const out = {};
  let section = out;
  need(text).split(/\r?\n/).forEach((raw, index) => {
    const line = raw.trim();
    if (!line || line[0] === ';' || line[0] === '#') return;
    if (line[0] === '[' && line.endsWith(']')) {
      const name = line.slice(1, -1).trim();
      if (!isObj(own(out, name))) put(out, name, {});
      section = out[name];
      return;
    }
    const at = line.search(/[=:]/);
    if (at < 1) throw new ToolError(t('Invalid INI at line {line}: expected "key = value".', { line: index + 1 }));
    const key = line.slice(0, at).trim();
    let value = line.slice(at + 1).trim();
    const quoted = value.length > 1 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0];
    if (quoted) value = value.slice(1, -1);
    put(section, key, convert && !quoted ? typed(value) : value);
  });
  return out;
}

function writeIni(value) {
  if (!isObj(value)) throw new ToolError(t('The input must be an object.'));
  const scalar = (v) => {
    const s = Array.isArray(v) || isObj(v) ? JSON.stringify(v) : v === null ? '' : String(v);
    return /^\s|\s$|[\r\n]|^["']/.test(s) ? JSON.stringify(s) : s;
  };
  const name = (k) => String(k).replace(/[\r\n=\[\]]/g, '_');
  const top = [];
  const sections = [];
  const section = (obj, path, depth) => {
    const lines = [];
    const children = [];
    for (const k of Object.keys(obj)) {
      if (isObj(obj[k]) && depth < 20) children.push(k);
      else lines.push(`${name(k)} = ${scalar(obj[k])}`);
    }
    if (path) { if (lines.length || !children.length) sections.push(`[${path}]\n${lines.join('\n')}`.trimEnd()); } else if (lines.length) top.push(lines.join('\n'));
    for (const k of children) section(obj[k], path ? `${path}.${name(k)}` : name(k), depth + 1);
  };
  section(value, '', 0);
  return `${[...top, ...sections].join('\n\n')}\n`;
}

function readProperties(text) {
  const out = {};
  const lines = need(text).split(/\r\n|\r|\n/);
  const unescape = (s) => s.replace(/\\(u[0-9a-fA-F]{4}|[\s\S])/g, (all, c) => (c.length > 1 ? String.fromCharCode(parseInt(c.slice(1), 16)) : { t: '\t', n: '\n', r: '\r', f: '\f' }[c] ?? c));
  const continues = (s) => /\\*$/.exec(s)[0].length % 2 === 1;
  for (let i = 0; i < lines.length; i++) {
    let line = lines[i].trimStart();
    if (!line || line[0] === '#' || line[0] === '!') continue;
    const parts = [];
    while (continues(line) && i + 1 < lines.length) {
      parts.push(line.slice(0, -1));
      line = lines[++i].trimStart();
    }
    parts.push(line);
    const logical = parts.join('');
    const m = /^((?:\\[\s\S]|[^\\=: \t\f])*)(?:[ \t\f]*[=:]?[ \t\f]*)([\s\S]*)$/.exec(logical);
    put(out, unescape(m ? m[1] : logical), unescape(m ? m[2] : ''));
  }
  return out;
}

function writeProperties(value, ascii = false) {
  if (!isObj(value) && !Array.isArray(value)) throw new ToolError(t('The input must be an object.'));
  const flat = flatten(value, { arrays: 'brackets', quote: false });
  const escape = (s, isKey) => {
    let r = s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t').replace(/\f/g, '\\f');
    if (isKey) r = r.replace(/[=: #!]/g, '\\$&');
    else r = r.replace(/^ /, '\\ ');
    return ascii ? r.replace(/[^\x20-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) : r;
  };
  return Object.keys(flat).map((k) => {
    const v = flat[k];
    return `${escape(k, true)}=${escape(v === null || typeof v === 'object' ? '' : String(v), false)}`;
  }).join('\n');
}

// ---- paths, flatten, query ------------------------------------------------------------------

const PLAIN_KEY = /^[\p{L}_$][\p{L}\p{N}_$-]*$/u;
const jsonPath = (parts) => `$${parts.map((p) => (typeof p === 'number' ? `[${p}]` : PLAIN_KEY.test(p) ? `.${p}` : `[${JSON.stringify(p)}]`)).join('')}`;

function flatten(value, { arrays = 'brackets', separator = '.', quote = true } = {}) {
  const out = {};
  let count = 0;
  let chars = 0;
  const walk = (v, key, depth) => {
    const entries = Array.isArray(v) ? v.map((x, i) => [i, x]) : isObj(v) ? Object.entries(v) : null;
    if (!entries || !entries.length || depth > MAX_DEPTH) {
      chars += key.length;
      if (++count > 500_000 || chars > 20_000_000) throw new ToolError(t('The data expands to too many values.'));
      put(out, key, v);
      return;
    }
    for (const [k, child] of entries) {
      let next;
      if (typeof k === 'number') next = arrays === 'brackets' ? `${key}[${k}]` : key ? `${key}${separator}${k}` : String(k);
      else if (quote && (k === '' || k.includes(separator) || /[[\]]/.test(k) || (arrays === 'dots' && /^\d+$/.test(k)))) next = `${key}[${JSON.stringify(k)}]`;
      else next = key ? `${key}${separator}${k}` : k;
      walk(child, next, depth + 1);
    }
  };
  if ((Array.isArray(value) && value.length) || (isObj(value) && Object.keys(value).length)) walk(value, '', 0);
  else return value;
  return out;
}

function keySegments(key, separator, dotsAreIndexes) {
  const out = [];
  let i = 0;
  const quoted = /\[("(?:[^"\\]|\\.)*")\]/y;
  const index = /\[(\d+)\]/y;
  let name = '';
  let pending = false;
  const push = () => {
    if (pending) out.push(dotsAreIndexes && /^(0|[1-9]\d*)$/.test(name) ? Number(name) : name);
    name = '';
    pending = false;
  };
  while (i < key.length) {
    quoted.lastIndex = i;
    index.lastIndex = i;
    let m = quoted.exec(key);
    if (m) {
      push();
      let parsed;
      try { parsed = JSON.parse(m[1]); } catch { parsed = m[1].slice(1, -1); }
      out.push(parsed);
      i = quoted.lastIndex;
      if (key.startsWith(separator, i)) { i += separator.length; pending = i <= key.length; }
      continue;
    }
    m = index.exec(key);
    if (m) {
      push();
      out.push(Number(m[1]));
      i = index.lastIndex;
      if (key.startsWith(separator, i)) { i += separator.length; pending = true; }
      continue;
    }
    if (key.startsWith(separator, i)) {
      pending = true;
      push();
      pending = true;
      i += separator.length;
      continue;
    }
    name += key[i++];
    pending = true;
  }
  push();
  return out.length ? out : [''];
}

function unflatten(flat, { separator = '.', arrays = true } = {}) {
  if (!isObj(flat)) throw new ToolError(t('The input must be an object.'));
  let root;
  let slots = 0;
  const conflict = (key) => new ToolError(t('The key "{key}" conflicts with another key.', { key }));
  const make = (next) => (typeof next === 'number' ? [] : {});
  for (const key of Object.keys(flat)) {
    const parts = keySegments(key, separator || '.', arrays);
    if (parts.length > MAX_DEPTH) throw new ToolError(t('The data is nested too deeply.'));
    root ??= make(parts[0]);
    let at = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (Array.isArray(at)) {
        if (typeof part !== 'number') throw conflict(key);
        if (part >= at.length) slots += part + 1 - at.length;
        if (slots > 100_000) throw new ToolError(t('An array index is too large.'));
        while (at.length < part) at.push(null);
      }
      if (i === parts.length - 1) put(at, part, flat[key]);
      else {
        let child = own(at, part);
        if (child === undefined || child === null) {
          child = make(parts[i + 1]);
          put(at, part, child);
        } else if (typeof child !== 'object') throw conflict(key);
        at = child;
      }
    }
  }
  return root ?? {};
}

/** A safe subset of JSONPath, also accepting plain dot paths like a.b[0].c. Nothing is evaluated. */
function parsePath(path) {
  const s = path.trim();
  let i = 0;
  const bad = () => new ToolError(t('That query could not be read (near position {position}).', { position: i + 1 }));
  const match = (re) => {
    re.lastIndex = i;
    const m = re.exec(s);
    if (m) i = re.lastIndex;
    return m;
  };
  const space = () => match(/\s*/y);
  const string = () => {
    const m = match(/"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'/y);
    return m ? (m[1] ?? m[2]).replace(/\\(.)/g, '$1') : null;
  };
  const NAME = /[\p{L}\p{N}_$@-]+/uy;

  const operand = () => {
    space();
    if (s[i] === '@') {
      i++;
      const steps = [];
      for (;;) {
        if (match(/\./y)) steps.push((match(NAME) || [])[0] ?? null);
        else if (match(/\[\s*/y)) {
          const key = string();
          if (key !== null) steps.push(key);
          else steps.push(Number((match(/-?\d+/y) || [])[0] ?? NaN));
          if (!match(/\s*\]/y)) throw bad();
        } else break;
        if (steps.at(-1) === null || Number.isNaN(steps.at(-1))) throw bad();
      }
      return { path: steps };
    }
    const text = string();
    if (text !== null) return { value: text };
    const m = match(/-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/y);
    if (!m) throw bad();
    return { value: JSON.parse(m[0]) };
  };
  let depth = 0;
  const primary = () => {
    if (++depth > 50) throw bad();
    space();
    let node;
    if (match(/!(?!=)/y)) node = { not: primary() };
    else if (match(/\(/y)) {
      node = or();
      space();
      if (!match(/\)/y)) throw bad();
    } else {
      const left = operand();
      space();
      const op = match(/==|!=|<=|>=|<|>/y);
      node = op ? { op: op[0], left, right: operand() } : { exists: left };
    }
    depth--;
    return node;
  };
  const and = () => {
    const parts = [primary()];
    while ((space(), match(/&&/y))) parts.push(primary());
    return parts.length > 1 ? { and: parts } : parts[0];
  };
  const or = () => {
    const parts = [and()];
    while ((space(), match(/\|\|/y))) parts.push(and());
    return parts.length > 1 ? { or: parts } : parts[0];
  };

  const bracket = () => {
    space();
    if (match(/\*/y)) return { wild: true };
    if (match(/\?/y)) {
      const filter = or();
      return { filter };
    }
    const slice = match(/(-?\d*)\s*:\s*(-?\d*)(?:\s*:\s*(-?\d*))?/y);
    if (slice) return { slice: [slice[1], slice[2], slice[3] ?? ''].map((x) => (x === '' ? null : Number(x))) };
    const keys = [];
    do {
      space();
      const key = string();
      if (key !== null) keys.push(key);
      else {
        const m = match(/-?\d+/y) ? s.slice(0, i).match(/-?\d+$/) : null;
        if (m) keys.push(Number(m[0]));
        else {
          const name = match(NAME);
          if (!name) throw bad();
          keys.push(name[0]);
        }
      }
      space();
    } while (match(/,/y));
    return { keys };
  };

  const segments = [];
  if (s[0] === '$') i = 1;
  let first = i === 0;
  while (i < s.length) {
    let deep = false;
    let segment = null;
    if (match(/\.\./y)) deep = true;
    const dotted = !deep && !!match(/\./y);
    if (match(/\[/y)) {
      segment = bracket();
      space();
      if (!match(/\]/y)) throw bad();
    } else if (deep || dotted || first) {
      if (match(/\*/y)) segment = { wild: true };
      else {
        const name = match(NAME);
        if (name) segment = { keys: [name[0]] };
        else if (!(dotted && s.length === 1)) throw bad();
      }
    } else throw bad();
    if (segment) segments.push({ ...segment, deep });
    first = false;
  }
  return segments;
}

function queryJson(data, path) {
  const segments = parsePath(path);
  let nodes = [{ value: data, path: [] }];
  let definite = true;
  let work = 0;
  const spend = (n = 1) => {
    if ((work += n) > 2_000_000) throw new ToolError(t('The query matches too much data.'));
  };
  const children = (node) => (Array.isArray(node.value)
    ? node.value.map((value, i) => ({ value, path: [...node.path, i] }))
    : isObj(node.value) ? Object.keys(node.value).map((k) => ({ value: node.value[k], path: [...node.path, k] })) : []);
  const pick = (node, key) => {
    const v = node.value;
    if (Array.isArray(v)) {
      if (key === 'length') return { value: v.length, path: [...node.path, key] };
      const n = typeof key === 'number' ? key : /^-?\d+$/.test(key) ? Number(key) : NaN;
      const at = n < 0 ? v.length + n : n;
      return at >= 0 && at < v.length ? { value: v[at], path: [...node.path, at] } : null;
    }
    return isObj(v) && has(v, String(key)) ? { value: v[String(key)], path: [...node.path, String(key)] } : null;
  };
  const read = (item, operandNode) => {
    if (!operandNode.path) return operandNode.value;
    let at = { value: item, path: [] };
    for (const step of operandNode.path) {
      at = pick(at, step);
      if (!at) return undefined;
    }
    return at.value;
  };
  const test = (item, f) => {
    spend();
    if (f.or) return f.or.some((x) => test(item, x));
    if (f.and) return f.and.every((x) => test(item, x));
    if (f.not) return !test(item, f.not);
    if (f.exists) {
      const v = read(item, f.exists);
      return v !== undefined && v !== false && v !== null;
    }
    const a = read(item, f.left);
    const b = read(item, f.right);
    if (f.op === '==') return a === b;
    if (f.op === '!=') return a !== b;
    if (typeof a !== typeof b || (typeof a !== 'number' && typeof a !== 'string')) return false;
    const c = compare(a, b);
    return f.op === '<' ? c < 0 : f.op === '>' ? c > 0 : f.op === '<=' ? c <= 0 : c >= 0;
  };
  const apply = (node, segment) => {
    if (segment.wild) return children(node);
    if (segment.filter) return children(node).filter((c) => test(c.value, segment.filter));
    if (segment.slice) {
      if (!Array.isArray(node.value)) return [];
      const len = node.value.length;
      const [from, to, stepRaw] = segment.slice;
      const step = stepRaw ?? 1;
      if (!step) return [];
      const fix = (x, fallback) => (x === null ? fallback : Math.max(step > 0 ? 0 : -1, Math.min(x < 0 ? x + len : x, step > 0 ? len : len - 1)));
      const start = fix(from, step > 0 ? 0 : len - 1);
      const end = fix(to, step > 0 ? len : -1);
      const out = [];
      for (let i = start; step > 0 ? i < end : i > end; i += step) out.push({ value: node.value[i], path: [...node.path, i] });
      return out;
    }
    return segment.keys.map((k) => pick(node, k)).filter(Boolean);
  };
  for (const segment of segments) {
    if (segment.deep || segment.wild || segment.filter || segment.slice || segment.keys?.length > 1) definite = false;
    const next = [];
    for (const node of nodes) {
      let scope = [node];
      if (segment.deep) {
        const all = [];
        const stack = [node];
        while (stack.length) {
          const current = stack.pop();
          spend();
          all.push(current);
          const kids = children(current);
          for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
        }
        scope = all;
      }
      for (const item of scope) {
        const found = apply(item, segment);
        spend(found.length + 1);
        for (const f of found) next.push(f);
      }
    }
    nodes = next;
  }
  return { nodes, definite };
}

// ---- diff and merge -------------------------------------------------------------------------

const same = (a, b) => {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((k) => has(b, k) && same(a[k], b[k]));
  }
  return false;
};

function diffJson(a, b) {
  const changes = [];
  const walk = (x, y, path) => {
    if (Array.isArray(x) && Array.isArray(y)) {
      const shared = Math.min(x.length, y.length);
      for (let i = 0; i < shared; i++) walk(x[i], y[i], [...path, i]);
      for (let i = x.length - 1; i >= shared; i--) changes.push({ op: 'remove', path: [...path, i], old: x[i] });
      for (let i = shared; i < y.length; i++) changes.push({ op: 'add', path: [...path, i], value: y[i] });
    } else if (isObj(x) && isObj(y)) {
      for (const k of Object.keys(x)) {
        if (has(y, k)) walk(x[k], y[k], [...path, k]);
        else changes.push({ op: 'remove', path: [...path, k], old: x[k] });
      }
      for (const k of Object.keys(y)) if (!has(x, k)) changes.push({ op: 'add', path: [...path, k], value: y[k] });
    } else if (x !== y && !same(x, y)) changes.push({ op: 'replace', path, old: x, value: y });
  };
  walk(a, b, []);
  return changes;
}

const pointer = (parts) => parts.map((p) => `/${String(p).replace(/~/g, '~0').replace(/\//g, '~1')}`).join('');

function mergeJson(a, b, arrays) {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (arrays === 'concat') return [...a, ...b];
    if (arrays === 'union') {
      const seen = new Set();
      return [...a, ...b].filter((x) => {
        const key = JSON.stringify(sortValue(x));
        return seen.has(key) ? false : seen.add(key);
      });
    }
    if (arrays === 'index') {
      return Array.from({ length: Math.max(a.length, b.length) }, (_, i) => (i >= b.length ? a[i] : i >= a.length ? b[i] : mergeJson(a[i], b[i], arrays)));
    }
    return b;
  }
  if (isObj(a) && isObj(b)) {
    const out = {};
    for (const k of Object.keys(a)) put(out, k, a[k]);
    for (const k of Object.keys(b)) put(out, k, has(out, k) ? mergeJson(out[k], b[k], arrays) : b[k]);
    return out;
  }
  return b;
}

const words = (s) => String(s).replace(/([\p{Ll}\p{N}])(\p{Lu})/gu, '$1 $2').replace(/(\p{Lu}+)(\p{Lu}\p{Ll})/gu, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const capital = (w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase();
const CASES = {
  camel: (w) => w.map((x, i) => (i ? capital(x) : x.toLowerCase())).join(''),
  pascal: (w) => w.map(capital).join(''),
  snake: (w) => w.map((x) => x.toLowerCase()).join('_'),
  kebab: (w) => w.map((x) => x.toLowerCase()).join('-'),
  constant: (w) => w.map((x) => x.toUpperCase()).join('_'),
};

function mapDeep(value, fn) {
  if (Array.isArray(value)) return fn(value.map((v) => mapDeep(v, fn)));
  if (!isObj(value)) return fn(value);
  const out = {};
  for (const k of Object.keys(value)) put(out, k, mapDeep(value[k], fn));
  return fn(out);
}

// ---- type inference and code generation -----------------------------------------------------

const newShape = () => ({ kinds: new Set(), obj: null, arr: null, count: 0 });

function addSample(shape, value, depth = 0) {
  if (depth > 60) throw new ToolError(t('The data is nested too deeply.'));
  shape.count++;
  if (value === null) shape.kinds.add('null');
  else if (Array.isArray(value)) {
    shape.kinds.add('array');
    shape.arr ||= newShape();
    for (const item of value) addSample(shape.arr, item, depth + 1);
  } else if (isObj(value)) {
    shape.kinds.add('object');
    shape.obj ||= { count: 0, fields: new Map() };
    shape.obj.count++;
    for (const k of Object.keys(value)) {
      if (!shape.obj.fields.has(k)) shape.obj.fields.set(k, newShape());
      addSample(shape.obj.fields.get(k), value[k], depth + 1);
    }
  } else if (typeof value === 'number') shape.kinds.add(Number.isInteger(value) ? 'int' : 'float');
  else shape.kinds.add(typeof value === 'boolean' ? 'bool' : 'string');
  return shape;
}

function kindsOf(shape) {
  const kinds = [...shape.kinds].filter((k) => k !== 'null');
  return kinds.includes('float') ? kinds.filter((k) => k !== 'int') : kinds;
}

function schemaOf(shape, required) {
  const one = (kind) => {
    if (kind === 'object') {
      const properties = {};
      const must = [];
      for (const [k, field] of shape.obj.fields) {
        put(properties, k, schemaOf(field, required));
        if (field.count === shape.obj.count) must.push(k);
      }
      return { type: 'object', properties, ...(required && must.length ? { required: must } : {}) };
    }
    if (kind === 'array') return { type: 'array', ...(shape.arr.count ? { items: schemaOf(shape.arr, required) } : {}) };
    return { type: { int: 'integer', float: 'number', bool: 'boolean', string: 'string', null: 'null' }[kind] };
  };
  const kinds = kindsOf(shape);
  if (shape.kinds.has('null')) kinds.push('null');
  if (!kinds.length) return {};
  const parts = kinds.map(one);
  if (parts.length === 1) return parts[0];
  if (parts.every((p) => Object.keys(p).length === 1)) return { type: parts.map((p) => p.type) };
  return { anyOf: parts };
}

const identifierWords = (s) => words(s.normalize('NFKD').replace(/[^\x00-\x7f]/g, ''));
const pascal = (s, fallback = 'Field') => {
  const out = identifierWords(s).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('');
  return !out ? fallback : /^\d/.test(out) ? `_${out}` : out;
};
const camel = (s) => {
  const p = pascal(s, 'field');
  return p.charAt(0).toLowerCase() + p.slice(1);
};
const snake = (s) => {
  const out = identifierWords(s).map((w) => w.toLowerCase()).join('_') || 'field';
  return /^\d/.test(out) ? `_${out}` : out;
};
const singular = (s) => {
  if (/ies$/i.test(s)) return s.replace(/ies$/i, 'y');
  if (/(ss|us|is)$/i.test(s)) return s;
  if (/(ch|sh|x|ss)es$/i.test(s)) return s.slice(0, -2);
  return s.length > 1 && /s$/i.test(s) ? s.slice(0, -1) : `${s}Item`;
};

const unique = (name, used) => {
  let out = name;
  for (let n = 2; used.has(out); n++) out = `${name}${n}`;
  used.add(out);
  return out;
};

/**
 * Walks a shape and builds one declaration per distinct object. `lang` supplies type spellings and a
 * `declare(name, fields)` function; identical structures share one declaration.
 */
function generate(value, rootName, lang) {
  const shape = addSample(newShape(), value);
  const decls = [];
  // The same declarations with every dependency ahead of its users.
  const ordered = [];
  const bySignature = new Map();
  const used = new Set(lang.reserved || []);
  const ctx = { used: new Set() };
  const typeName = (node, hint) => {
    const kinds = kindsOf(node);
    const nullable = node.kinds.has('null');
    let type;
    if (!kinds.length) type = lang.any(ctx);
    else if (kinds.length > 1) type = lang.union ? lang.union(kinds.map((k) => single(node, k, hint)), ctx) : lang.any(ctx);
    else type = single(node, kinds[0], hint);
    return nullable && kinds.length ? lang.nullable(type, ctx) : type;
  };
  const single = (node, kind, hint) => {
    if (kind === 'array') return lang.array(node.arr.count ? typeName(node.arr, singular(hint)) : lang.any(ctx), ctx);
    if (kind !== 'object') return lang[kind](ctx, node);
    if (!node.obj.fields.size) return lang.emptyObject(ctx);
    const slot = decls.length;
    decls.push('');
    const name = unique(pascal(hint, 'Item'), used);
    const fields = [...node.obj.fields].map(([key, field]) => {
      const optional = field.count < node.obj.count;
      return { key, optional, nullable: field.kinds.has('null') || !kindsOf(field).length, type: typeName(field, key) };
    });
    const signature = JSON.stringify(fields);
    if (bySignature.has(signature)) {
      used.delete(name);
      decls.splice(slot, 1);
      return bySignature.get(signature);
    }
    bySignature.set(signature, name);
    decls[slot] = lang.declare(name, fields, ctx);
    ordered.push(decls[slot]);
    return name;
  };
  const wanted = pascal(rootName || 'Root', 'Root');
  const isObject = kindsOf(shape).length === 1 && kindsOf(shape)[0] === 'object' && !shape.kinds.has('null') && shape.obj.fields.size;
  if (!isObject) used.add(wanted);
  const root = typeName(shape, wanted);
  return { decls, ordered, alias: isObject ? null : [wanted, root], ctx };
}

const reservedWords = (list) => new Set(list.split(' '));

const TS_LANG = (o) => {
  const quote = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));
  const ex = o.exports ? 'export ' : '';
  return {
    int: () => 'number', float: () => 'number', bool: () => 'boolean', string: () => 'string',
    any: () => 'unknown', emptyObject: () => 'Record<string, unknown>',
    array: (x) => (/[ |]/.test(x) ? `(${x})[]` : `${x}[]`),
    nullable: (x) => `${x} | null`,
    union: (list) => list.join(' | '),
    reserved: ['String', 'Number', 'Boolean', 'Object', 'Array', 'Record'],
    declare: (name, fields) => {
      const body = fields.map((f) => `  ${quote(f.key)}${f.optional ? '?' : ''}: ${f.type};`).join('\n');
      return o.style === 'type' ? `${ex}type ${name} = {\n${body}\n};` : `${ex}interface ${name} {\n${body}\n}`;
    },
  };
};

const ZOD_LANG = () => ({
  int: () => 'z.number().int()', float: () => 'z.number()', bool: () => 'z.boolean()', string: () => 'z.string()',
  any: () => 'z.unknown()', emptyObject: () => 'z.record(z.string(), z.unknown())',
  array: (x) => `z.array(${x})`,
  nullable: (x) => `${x}.nullable()`,
  union: (list) => `z.union([${list.join(', ')}])`,
  declare: (name, fields) => `export const ${name} = z.object({\n${fields.map((f) => `  ${/^[A-Za-z_$][\w$]*$/.test(f.key) ? f.key : JSON.stringify(f.key)}: ${f.type}${f.optional ? '.optional()' : ''},`).join('\n')}\n});`,
});

const GO_LANG = () => ({
  int: () => 'int64', float: () => 'float64', bool: () => 'bool', string: () => 'string',
  any: () => 'any', emptyObject: () => 'map[string]any',
  array: (x) => `[]${x}`,
  nullable: (x) => (/^(\[\]|map\[|any$|\*)/.test(x) ? x : `*${x}`),
  declare: (name, fields) => {
    const used = new Set();
    const rows = fields.map((f) => {
      const field = unique(pascal(f.key).replace(/(Id|Url|Uri|Api|Http|Json|Uuid|Ip|Html|Sql)(?=$|[A-Z0-9_])/g, (m) => m.toUpperCase()).replace(/^_/, 'F'), used);
      const type = f.optional && !f.nullable && /^[A-Z]/.test(f.type) ? `*${f.type}` : f.type;
      const tag = `json:"${f.key.replace(/[`"\\,]/g, '')}${f.optional ? ',omitempty' : ''}"`;
      return [field, type, tag];
    });
    const w0 = Math.max(...rows.map((r) => r[0].length));
    const w1 = Math.max(...rows.map((r) => r[1].length));
    return `type ${name} struct {\n${rows.map(([a, b, c]) => `\t${a.padEnd(w0)} ${b.padEnd(w1)} \`${c}\``).join('\n')}\n}`;
  },
});

const RUST_KEYWORDS = reservedWords('as async await break const continue dyn else enum extern false fn for if impl in let loop match mod move mut pub ref return static struct trait true type unsafe use where while abstract become box do final macro override priv try typeof unsized virtual yield gen');
const RUST_LANG = () => ({
  int: () => 'i64', float: () => 'f64', bool: () => 'bool', string: () => 'String',
  any: () => 'serde_json::Value', emptyObject: () => 'std::collections::HashMap<String, serde_json::Value>',
  array: (x) => `Vec<${x}>`,
  nullable: (x) => `Option<${x}>`,
  reserved: ['String', 'Vec', 'Option', 'Box', 'Self', 'Result'],
  declare: (name, fields) => {
    const used = new Set();
    const body = fields.map((f) => {
      let field = unique(snake(f.key), used);
      if (/^(self|super|crate|_)$/.test(field)) field += '_';
      const attrs = field !== f.key ? `    #[serde(rename = ${JSON.stringify(f.key)})]\n` : '';
      const type = f.optional && !f.type.startsWith('Option<') ? `Option<${f.type}>` : f.type;
      const skip = f.optional ? '    #[serde(skip_serializing_if = "Option::is_none")]\n' : '';
      return `${attrs}${skip}    pub ${RUST_KEYWORDS.has(field) ? `r#${field}` : field}: ${type},`;
    }).join('\n');
    return `#[derive(Debug, Clone, Serialize, Deserialize)]\npub struct ${name} {\n${body}\n}`;
  },
});

const PY_KEYWORDS = reservedWords('False None True and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield');
const PY_LANG = (o) => ({
  int: () => 'int', float: () => 'float', bool: () => 'bool', string: () => 'str',
  any: (c) => { c.used.add('Any'); return 'Any'; },
  emptyObject: (c) => { c.used.add('Any'); return 'dict[str, Any]'; },
  array: (x) => `list[${x}]`,
  nullable: (x) => (/ \| None$/.test(x) ? x : `${x} | None`),
  union: (list) => list.join(' | '),
  reserved: ['Any', 'BaseModel', 'Field', 'TypedDict', 'NotRequired'],
  declare: (name, fields, c) => {
    const valid = (k) => /^[A-Za-z_]\w*$/.test(k) && !PY_KEYWORDS.has(k);
    if (o.style === 'typeddict') {
      const type = (f) => {
        if (!f.optional) return f.type;
        c.used.add('NotRequired');
        return `NotRequired[${f.type}]`;
      };
      if (fields.every((f) => valid(f.key))) return `class ${name}(TypedDict):\n${fields.map((f) => `    ${f.key}: ${type(f)}`).join('\n')}`;
      return `${name} = TypedDict("${name}", {\n${fields.map((f) => `    ${JSON.stringify(f.key)}: ${JSON.stringify(type(f))},`).join('\n')}\n})`;
    }
    const used = new Set();
    const rows = fields.map((f) => {
      let field = valid(f.key) && !f.key.startsWith('_') ? f.key : snake(f.key).replace(/^_/, 'field_');
      if (PY_KEYWORDS.has(field)) field += '_';
      field = unique(field, used);
      const type = f.optional && !/ \| None$|^Any$/.test(f.type) ? `${f.type} | None` : f.type;
      let suffix = f.optional ? ' = None' : '';
      if (field !== f.key) {
        if (o.style === 'pydantic') {
          c.used.add('Field');
          suffix = ` = Field(${f.optional ? 'None, ' : ''}alias=${JSON.stringify(f.key)})`;
        } else suffix += `  # ${JSON.stringify(f.key)}`;
      }
      return { text: `    ${field}: ${type}${suffix}`, optional: f.optional };
    });
    if (o.style === 'pydantic') return `class ${name}(BaseModel):\n${rows.map((r) => r.text).join('\n')}`;
    // Dataclass fields with defaults must come last.
    return `@dataclass\nclass ${name}:\n${[...rows.filter((r) => !r.optional), ...rows.filter((r) => r.optional)].map((r) => r.text).join('\n')}`;
  },
});

const SWIFT_KEYWORDS = reservedWords('as associatedtype break case catch class continue default defer deinit do else enum extension fallthrough false fileprivate for func guard if import in init inout internal is let nil operator private protocol public repeat rethrows return self Self static struct subscript super switch throw throws true try typealias var where while Type');
const SWIFT_LANG = () => ({
  int: () => 'Int', float: () => 'Double', bool: () => 'Bool', string: () => 'String',
  any: (c) => { c.used.add('json'); return 'JSONValue'; },
  emptyObject: (c) => { c.used.add('json'); return '[String: JSONValue]'; },
  array: (x) => `[${x}]`,
  nullable: (x) => (x.endsWith('?') ? x : `${x}?`),
  reserved: ['String', 'Int', 'Double', 'Bool', 'JSONValue', 'Type', 'Error', 'Data'],
  declare: (name, fields) => {
    const used = new Set();
    const rows = fields.map((f) => {
      const field = unique(camel(f.key), used);
      return { key: f.key, field, safe: SWIFT_KEYWORDS.has(field) ? `\`${field}\`` : field, type: f.optional && !f.type.endsWith('?') ? `${f.type}?` : f.type };
    });
    let body = rows.map((r) => `    let ${r.safe}: ${r.type}`).join('\n');
    if (rows.some((r) => r.field !== r.key)) {
      body += `\n\n    enum CodingKeys: String, CodingKey {\n${rows.map((r) => `        case ${r.safe}${r.field !== r.key ? ` = ${JSON.stringify(r.key)}` : ''}`).join('\n')}\n    }`;
    }
    return `struct ${name}: Codable {\n${body}\n}`;
  },
});

const SWIFT_JSON_VALUE = `enum JSONValue: Codable {
    case null
    case bool(Bool)
    case number(Double)
    case string(String)
    case array([JSONValue])
    case object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if c.decodeNil() { self = .null }
        else if let v = try? c.decode(Bool.self) { self = .bool(v) }
        else if let v = try? c.decode(Double.self) { self = .number(v) }
        else if let v = try? c.decode(String.self) { self = .string(v) }
        else if let v = try? c.decode([JSONValue].self) { self = .array(v) }
        else { self = .object(try c.decode([String: JSONValue].self)) }
    }

    func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self {
        case .null: try c.encodeNil()
        case .bool(let v): try c.encode(v)
        case .number(let v): try c.encode(v)
        case .string(let v): try c.encode(v)
        case .array(let v): try c.encode(v)
        case .object(let v): try c.encode(v)
        }
    }
}`;

const KOTLIN_KEYWORDS = reservedWords('as break class continue do else false for fun if in interface is null object package return super this throw true try typealias typeof val var when while');
const KOTLIN_LANG = () => ({
  int: () => 'Long', float: () => 'Double', bool: () => 'Boolean', string: () => 'String',
  any: (c) => { c.used.add('JsonElement'); return 'JsonElement'; },
  emptyObject: (c) => { c.used.add('JsonObject'); return 'JsonObject'; },
  array: (x) => `List<${x}>`,
  nullable: (x) => (x.endsWith('?') ? x : `${x}?`),
  reserved: ['String', 'Long', 'Double', 'Boolean', 'List', 'JsonElement', 'JsonObject'],
  declare: (name, fields, c) => {
    const used = new Set();
    const body = fields.map((f) => {
      const field = unique(camel(f.key), used);
      let rename = '';
      if (field !== f.key) {
        c.used.add('SerialName');
        rename = `@SerialName(${JSON.stringify(f.key).replace(/\$/g, '\\$')}) `;
      }
      const type = f.optional && !f.type.endsWith('?') ? `${f.type}?` : f.type;
      return `    ${rename}val ${KOTLIN_KEYWORDS.has(field) ? `\`${field}\`` : field}: ${type}${f.optional ? ' = null' : ''},`;
    }).join('\n');
    return `@Serializable\ndata class ${name}(\n${body}\n)`;
  },
});

const JAVA_KEYWORDS = reservedWords('abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null record var yield hashCode toString clone finalize getClass notify wait');
const JAVA_LANG = () => ({
  int: () => 'Long', float: () => 'Double', bool: () => 'Boolean', string: () => 'String',
  any: () => 'Object', emptyObject: (c) => { c.used.add('Map'); return 'Map<String, Object>'; },
  array: (x, c) => { c.used.add('List'); return `List<${x}>`; },
  nullable: (x) => x,
  reserved: ['String', 'Long', 'Double', 'Boolean', 'Object', 'List', 'Map'],
  declare: (name, fields, c) => {
    const used = new Set();
    const body = fields.map((f) => {
      let field = camel(f.key);
      if (JAVA_KEYWORDS.has(field)) field += '_';
      field = unique(field, used);
      let rename = '';
      if (field !== f.key) {
        c.used.add('JsonProperty');
        rename = `@JsonProperty(${JSON.stringify(f.key)}) `;
      }
      return `    ${rename}${f.type} ${field}`;
    }).join(',\n');
    return `record ${name}(\n${body}\n) {}`;
  },
});

const CSHARP_LANG = () => ({
  int: () => 'long', float: () => 'double', bool: () => 'bool', string: () => 'string',
  any: () => 'object', emptyObject: () => 'Dictionary<string, object>',
  array: (x) => `List<${x}>`,
  nullable: (x) => (x.endsWith('?') ? x : `${x}?`),
  reserved: ['String', 'Object', 'List', 'Dictionary'],
  declare: (name, fields, c) => {
    const used = new Set([name]);
    const body = fields.map((f) => {
      const field = unique(pascal(f.key), used);
      let rename = '';
      if (field !== f.key) {
        c.used.add('JsonPropertyName');
        rename = `    [JsonPropertyName(${JSON.stringify(f.key)})]\n`;
      }
      const type = f.optional && !f.type.endsWith('?') ? `${f.type}?` : f.type;
      const init = !type.endsWith('?') && !/^(long|double|bool)$/.test(type) ? ' = default!;' : '';
      return `${rename}    public ${type} ${field} { get; set; }${init}`;
    }).join('\n\n');
    return `public class ${name}\n{\n${body}\n}`;
  },
});

const EMIT = {
  typescript(value, o) {
    const { decls, alias } = generate(value, o.root, TS_LANG(o));
    const head = alias ? [`${o.exports ? 'export ' : ''}type ${alias[0]} = ${alias[1]};`] : [];
    return [...head, ...decls].join('\n\n');
  },
  zod(value, o) {
    const { ordered, alias } = generate(value, o.root, ZOD_LANG());
    const body = [...ordered];
    if (alias) body.push(`export const ${alias[0]} = ${alias[1]};`);
    return ["import { z } from 'zod';", ...body].join('\n\n');
  },
  go(value, o) {
    const { decls, alias } = generate(value, o.root, GO_LANG());
    return [...(alias ? [`type ${alias[0]} ${alias[1]}`] : []), ...decls].join('\n\n');
  },
  rust(value, o) {
    const { decls, alias } = generate(value, o.root, RUST_LANG());
    const head = decls.length ? ['use serde::{Deserialize, Serialize};'] : [];
    return [...head, ...(alias ? [`pub type ${alias[0]} = ${alias[1]};`] : []), ...decls].join('\n\n');
  },
  python(value, o) {
    const { decls, ordered, alias, ctx } = generate(value, o.root, PY_LANG(o));
    const head = ['from __future__ import annotations'];
    const typing = [...(ctx.used.has('Any') ? ['Any'] : [])];
    if (decls.length && o.style === 'typeddict') typing.push(...(ctx.used.has('NotRequired') ? ['NotRequired'] : []), 'TypedDict');
    const imports = [];
    if (decls.length && o.style === 'dataclass') imports.push('from dataclasses import dataclass');
    if (decls.length && o.style === 'pydantic') imports.push(`from pydantic import BaseModel${ctx.used.has('Field') ? ', Field' : ''}`);
    if (typing.length) imports.push(`from typing import ${typing.join(', ')}`);
    if (imports.length) head.push(imports.join('\n'));
    // Children first, so every name exists before it is used.
    return [...head, ...ordered, ...(alias ? [`${alias[0]} = ${alias[1]}`] : [])].join('\n\n\n').replace(/\n\n\n/, '\n\n');
  },
  swift(value, o) {
    const { decls, alias, ctx } = generate(value, o.root, SWIFT_LANG());
    return [...(alias ? [`typealias ${alias[0]} = ${alias[1]}`] : []), ...decls, ...(ctx.used.has('json') ? [SWIFT_JSON_VALUE] : [])].join('\n\n');
  },
  kotlin(value, o) {
    const { decls, alias, ctx } = generate(value, o.root, KOTLIN_LANG());
    const imports = [];
    if (ctx.used.has('SerialName')) imports.push('import kotlinx.serialization.SerialName');
    if (decls.length) imports.push('import kotlinx.serialization.Serializable');
    for (const n of ['JsonElement', 'JsonObject']) if (ctx.used.has(n)) imports.push(`import kotlinx.serialization.json.${n}`);
    return [...(imports.length ? [imports.join('\n')] : []), ...(alias ? [`typealias ${alias[0]} = ${alias[1]}`] : []), ...decls].join('\n\n');
  },
  java(value, o) {
    const { decls, alias, ctx } = generate(value, o.root, JAVA_LANG());
    const imports = [];
    if (ctx.used.has('JsonProperty')) imports.push('import com.fasterxml.jackson.annotation.JsonProperty;');
    if (ctx.used.has('List')) imports.push('import java.util.List;');
    if (ctx.used.has('Map')) imports.push('import java.util.Map;');
    return [...(imports.length ? [imports.join('\n')] : []), ...(alias ? [`// ${alias[0]}: ${alias[1]}`] : []), ...decls].join('\n\n');
  },
  csharp(value, o) {
    const { decls, alias, ctx } = generate(value, o.root, CSHARP_LANG());
    const imports = ['#nullable enable', 'using System.Collections.Generic;'];
    if (ctx.used.has('JsonPropertyName')) imports.push('using System.Text.Json.Serialization;');
    return [imports.join('\n'), ...(alias ? [`// ${alias[0]}: ${alias[1]}`] : []), ...decls].join('\n\n');
  },
};

// ---- previews -------------------------------------------------------------------------------

function showTable(el, table, h, limit = 200) {
  const grid = h('table',
    h('thead', h('tr', table.header.slice(0, 100).map((c) => h('th', String(c))))),
    h('tbody', table.rows.slice(0, limit).map((r) => h('tr', r.slice(0, 100).map((c) => h('td', cellText(c).slice(0, 500)))))));
  el.append(h('div.table-wrap', grid));
}

/** Preview of delimited output: the text output is parsed again, so it always matches. */
const csvView = async (el, output, o, { h }) => {
  if (typeof output !== 'string' || !output || output.length > 2_000_000) return;
  const Papa = await papa();
  const rows = Papa.parse(output, { delimiter: DELIMITERS[o.output || o.delimiter] || '', skipEmptyLines: true }).data;
  if (rows.length) showTable(el, { header: rows[0], rows: rows.slice(1) }, h);
};

// ---------------------------------------------------------------------------------------------
// Option builders (identical labels are shared so they are translated once)

const indentOpt = (def = '2') => ({ id: 'indent', type: 'select', label: msg('Indent'), default: def,
  choices: [['2', msg('2 spaces')], ['4', msg('4 spaces')], ['tab', msg('Tab')]] });
const yamlIndentOpt = () => ({ id: 'indent', type: 'select', label: msg('Indent'), default: '2',
  choices: [['2', msg('2 spaces')], ['4', msg('4 spaces')]] });
const delimiterChoices = [[',', msg('Comma')], [';', msg('Semicolon')], ['tab', msg('Tab')], ['|', msg('Pipe')]];
const delimiterIn = () => ({ id: 'delimiter', type: 'select', label: msg('Input delimiter'), default: 'auto',
  choices: [['auto', msg('Detect automatically')], ...delimiterChoices] });
const delimiterOut = (def = ',', id = 'output') => ({ id, type: 'select', label: msg('Output delimiter'), default: def, choices: delimiterChoices });
const headerOpt = () => ({ id: 'header', type: 'bool', label: msg('First row is a header'), default: true });
const typesOpt = (def = true) => ({ id: 'types', type: 'bool', label: msg('Convert numbers, true, false and null'), default: def });
const flatOpt = () => ({ id: 'flat', type: 'bool', label: msg('Flatten nested objects into columns'), default: true });
const safeOpt = () => ({ id: 'safe', type: 'bool', label: msg('Neutralise spreadsheet formulas'), default: false });
const rootElementOpt = () => ({ id: 'root', type: 'text', label: msg('Root element name'), default: 'root' });
const declarationOpt = () => ({ id: 'declaration', type: 'bool', label: msg('Add the XML declaration'), default: true });
const alignOpt = () => ({ id: 'align', type: 'select', label: msg('Alignment'), default: 'none',
  choices: [['none', msg('Default')], ['left', msg('Left')], ['center', msg('Center')], ['right', msg('Right')]] });
const sqlOpts = () => [
  { id: 'table', type: 'text', label: msg('Table name'), default: 'my_table' },
  { id: 'dialect', type: 'select', label: msg('SQL dialect'), default: 'standard',
    choices: [['standard', msg('Standard')], ['postgresql', 'PostgreSQL'], ['mysql', 'MySQL / MariaDB'], ['sqlite', 'SQLite'], ['sqlserver', 'SQL Server']] },
  { id: 'batch', type: 'int', label: msg('Rows per INSERT'), default: 100, min: 1, max: 10000 },
  { id: 'create', type: 'bool', label: msg('Add CREATE TABLE'), default: false },
];
const otherOpt = () => ({ id: 'other', type: 'textarea', label: msg('Second JSON document'), default: '' });
const rootTypeOpt = () => ({ id: 'root', type: 'text', label: msg('Root type name'), default: 'Root' });
const xmlReadOpts = () => [
  { id: 'attributes', type: 'bool', label: msg('Keep attributes'), default: true },
  typesOpt(false),
];

const tool = (id, name, desc, tags, rest) => ({ id, name, cat: 'data', desc, tags, eachLine: false, ...rest });

const typeTool = (id, lang, name, desc, tags, example, extra = []) => tool(id, name, desc, ['types', 'codegen', 'model', ...tags], {
  opts: [rootTypeOpt(), ...extra],
  run: (input, o) => EMIT[lang](readJson(input), o),
  example,
});

/** The common reader/writer pairs behind the plain conversion tools. */
const convert = (id, name, desc, tags, read, write, opts, example, extra = {}) => tool(id, name, desc, ['convert', 'converter', ...tags], {
  opts,
  run: async (input, o) => write(await read(input, o), o),
  example,
  ...extra,
});

const fromJson = (input) => readJson(input);
const fromYaml = (input) => readYaml(input);
const fromToml = (input) => readToml(input);
const fromXml = (input, o) => readXml(input, o);
const asJson = (v, o) => toJson(v, o.indent);
const asYaml = (v, o) => writeYaml(v, o);
const csvOut = (v, o) => writeCsv(valueTable(v, o.flat), { delimiter: o.output || o.delimiter || ',', safe: o.safe });
const csvToObjects = async (input, o) => {
  const table = await readCsv(input, o);
  if (o.header === false) return table.rows.map((r) => (o.types ? r.map(typed) : r));
  return records(table, o.types);
};

function columnIndexes(spec, header) {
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

const oneColumn = (spec, header) => (String(spec).trim() ? columnIndexes(spec, header)[0] : 0);
const columnsOpt = (id, label) => ({ id, type: 'text', label, default: '', placeholder: msg('Names or numbers, e.g. name, 3') });

const csvTool = (id, name, desc, tags, opts, transform, example) => tool(id, name, desc, ['csv', 'tsv', 'spreadsheet', ...tags], {
  opts: [...opts, delimiterIn(), delimiterOut()],
  run: async (input, o) => {
    const table = await readCsv(input, { delimiter: o.delimiter, header: o.header !== false });
    return writeCsv(transform(table, o), { delimiter: o.output, header: o.header !== false });
  },
  view: csvView,
  example,
});

function columnStats(table) {
  return table.header.map((name, i) => {
    const values = table.rows.map((r) => r[i]);
    const filled = values.filter((v) => v.trim() !== '');
    const numbers = filled.map((v) => Number(v)).filter(Number.isFinite);
    const numeric = filled.length > 0 && numbers.length === filled.length;
    const counts = new Map();
    for (const v of filled) counts.set(v, (counts.get(v) || 0) + 1);
    let top = '';
    let best = 0;
    for (const [v, n] of counts) if (n > best) { top = v; best = n; }
    const round = (n) => String(Number(n.toPrecision(12)));
    const stats = { name, type: numeric ? 'number' : filled.length ? 'text' : 'empty', filled: filled.length, empty: values.length - filled.length, unique: counts.size, min: '', max: '', sum: '', mean: '', median: '', top: best > 1 ? `${top} (${best})` : '' };
    if (numeric) {
      const sorted = [...numbers].sort((a, b) => a - b);
      const sum = numbers.reduce((a, b) => a + b, 0);
      const mid = sorted.length >> 1;
      Object.assign(stats, { min: round(sorted[0]), max: round(sorted.at(-1)), sum: round(sum), mean: round(sum / numbers.length), median: round(sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2) });
    } else if (filled.length) {
      let min = filled[0];
      let max = filled[0];
      for (const v of filled) { if (collator.compare(v, min) < 0) min = v; if (collator.compare(v, max) > 0) max = v; }
      Object.assign(stats, { min, max });
    }
    return stats;
  });
}

function statsTable(table) {
  const header = [t('Column'), t('Type'), t('Filled'), t('Empty'), t('Unique'), t('Minimum'), t('Maximum'), t('Sum'), t('Mean'), t('Median'), t('Most common')];
  const kind = { number: t('number'), text: t('text'), empty: t('empty') };
  return { header, rows: columnStats(table).map((s) => [s.name, kind[s.type], s.filled, s.empty, s.unique, s.min, s.max, s.sum, s.mean, s.median, s.top].map(String)) };
}

const asciiTable = (table) => {
  const grid = [table.header, ...table.rows].map((r) => r.map((c) => cellText(c).replace(/\r?\n/g, ' ')));
  const widths = columnWidths(grid);
  const rule = `+${widths.map((w) => '-'.repeat(w + 2)).join('+')}+`;
  const line = (r) => `| ${r.map((c, i) => padTo(c, widths[i])).join(' | ')} |`;
  return [rule, line(grid[0]), rule, ...grid.slice(1).map(line), ...(grid.length > 1 ? [rule] : [])].join('\n');
};

// Examples share these.
const PEOPLE = 'name,age\nAda,36\nAlan,41';
const PEOPLE_JSON = '[{"name":"Ada","age":36},{"name":"Alan","age":41}]';
const USER = '{"id":1,"name":"Ada","tags":["math"],"address":{"city":"London"}}';

// ---------------------------------------------------------------------------------------------

export default [
  // ---- JSON ---------------------------------------------------------------------------------
  tool('json-format', msg('JSON Formatter'), msg('Prettify and validate JSON without changing numbers, escapes or key order.'), ['prettify', 'beautify', 'pretty print', 'indent'], {
    opts: [indentOpt(), { id: 'sort', type: 'bool', label: msg('Sort keys'), default: false }],
    run: (input, o) => {
      const tree = jsonTree(input);
      return printTree(o.sort ? sortTree(tree, 1) : tree, indentOf(o.indent));
    },
    example: { in: '{"b":[1,2],"a":{"big":12345678901234567890}}', out: '{\n  "b": [\n    1,\n    2\n  ],\n  "a": {\n    "big": 12345678901234567890\n  }\n}' },
  }),
  tool('json-minify', msg('JSON Minifier'), msg('Remove all unnecessary whitespace from JSON.'), ['compress', 'compact', 'minimize'], {
    eachLine: true,
    run: (input) => printTree(jsonTree(input), ''),
    example: { in: '{ "a": 1.50,\n  "b": [ true, null ] }', out: '{"a":1.50,"b":[true,null]}' },
  }),
  tool('json-validate', msg('JSON Validator'), msg('Check that JSON is valid and find the line and column of the first error.'), ['lint', 'check', 'syntax'], {
    run: (input) => {
      const tree = jsonTree(input);
      let values = 0;
      let depth = 0;
      let duplicates = 0;
      const walk = (n, d) => {
        values++;
        depth = Math.max(depth, d);
        if (n.o) {
          duplicates += n.o.length - new Set(n.o.map(([k]) => JSON.parse(k))).size;
          n.o.forEach(([, v]) => walk(v, d + 1));
        } else n.a?.forEach((v) => walk(v, d + 1));
      };
      walk(tree, 1);
      const lines = [t('Valid JSON.'), t('Values: {count}', { count: values }), t('Depth: {depth}', { depth })];
      if (duplicates) lines.push(t('Warning: {count} duplicate key(s). Most parsers keep only the last one.', { count: duplicates }));
      return lines.join('\n');
    },
    example: { in: '{"a":1,"a":2}', match: /Valid JSON\.[\s\S]*duplicate/ },
  }),
  tool('json-sort-keys', msg('Sort JSON Keys'), msg('Sort the keys of every object in a JSON document, A to Z or Z to A.'), ['order', 'alphabetize', 'canonical'], {
    opts: [{ id: 'order', type: 'select', label: msg('Order'), default: 'asc', choices: [['asc', msg('A to Z')], ['desc', msg('Z to A')]] }, indentOpt()],
    run: (input, o) => printTree(sortTree(jsonTree(input), o.order === 'desc' ? -1 : 1), indentOf(o.indent)),
    example: { in: '{"b":1,"a":{"d":2,"c":3}}', out: '{\n  "a": {\n    "c": 3,\n    "d": 2\n  },\n  "b": 1\n}' },
  }),
  tool('json-query', msg('JSON Query (JSONPath)'), msg('Pull values out of JSON with a JSONPath or dot path, including wildcards, slices and filters.'), ['jsonpath', 'jq', 'filter', 'extract', 'dot path'], {
    opts: [
      { id: 'query', type: 'text', label: msg('Path'), default: '$', placeholder: msg('e.g. $.users[?(@.age > 30)].name') },
      { id: 'result', type: 'select', label: msg('Result'), default: 'values', choices: [['values', msg('Values')], ['paths', msg('Paths')], ['lines', msg('One value per line')]] },
      indentOpt(),
    ],
    run: (input, o) => {
      const { nodes, definite } = queryJson(readJson(input), o.query || '$');
      if (o.result === 'paths') return nodes.map((n) => jsonPath(n.path)).join('\n');
      if (o.result === 'lines') return nodes.map((n) => (typeof n.value === 'string' ? n.value : JSON.stringify(n.value))).join('\n');
      if (definite) {
        if (!nodes.length) throw new ToolError(t('Nothing matched the path.'));
        return toJson(nodes[0].value, o.indent);
      }
      return toJson(nodes.map((n) => n.value), o.indent);
    },
    example: { in: PEOPLE_JSON, opts: { query: '$[?(@.age > 40)].name', result: 'lines' }, out: 'Alan' },
  }),
  tool('json-paths', msg('List JSON Paths'), msg('List every value in a JSON document with its full path.'), ['jsonpath', 'tree', 'keys'], {
    run: (input) => {
      const flat = flatten(readJson(input), { arrays: 'brackets' });
      if (!isObj(flat)) return `$ = ${JSON.stringify(flat)}`;
      return Object.keys(flat).map((k) => `${jsonPath(keySegments(k, '.', false))} = ${JSON.stringify(flat[k])}`).join('\n');
    },
    example: { in: '{"a":[{"b c":1}]}', out: '$.a[0]["b c"] = 1' },
  }),
  tool('json-flatten', msg('Flatten JSON'), msg('Turn nested JSON into a single level of dotted keys.'), ['dot notation', 'nested'], {
    opts: [
      { id: 'arrays', type: 'select', label: msg('Array keys'), default: 'brackets', choices: [['brackets', 'a[0]'], ['dots', 'a.0']] },
      { id: 'separator', type: 'text', label: msg('Separator'), default: '.' },
      indentOpt(),
    ],
    run: (input, o) => toJson(flatten(readJson(input), { arrays: o.arrays, separator: o.separator.slice(0, 10) || '.' }), o.indent),
    example: { in: '{"a":{"b":[1,2]},"c.d":3}', out: '{\n  "a.b[0]": 1,\n  "a.b[1]": 2,\n  "[\\"c.d\\"]": 3\n}' },
  }),
  tool('json-unflatten', msg('Unflatten JSON'), msg('Rebuild nested JSON from dotted keys such as a.b[0].'), ['nest', 'dot notation', 'expand'], {
    opts: [
      { id: 'separator', type: 'text', label: msg('Separator'), default: '.' },
      { id: 'arrays', type: 'bool', label: msg('Numeric parts create arrays'), default: true },
      indentOpt(),
    ],
    run: (input, o) => toJson(unflatten(readJson(input), { separator: o.separator.slice(0, 10) || '.', arrays: o.arrays }), o.indent),
    example: { in: '{"a.b[0]":1,"a.b.1":2}', out: '{\n  "a": {\n    "b": [\n      1,\n      2\n    ]\n  }\n}' },
  }),
  tool('json-diff', msg('JSON Diff'), msg('Compare two JSON documents by structure, ignoring formatting and key order.'), ['compare', 'difference', 'json patch'], {
    opts: [otherOpt(), { id: 'format', type: 'select', label: msg('Format'), default: 'report', choices: [['report', msg('Readable report')], ['patch', 'JSON Patch']] }],
    run: (input, o) => {
      const changes = diffJson(readJson(input), readJson(o.other));
      if (o.format === 'patch') return toJson(changes.map((c) => (c.op === 'remove' ? { op: c.op, path: pointer(c.path) } : { op: c.op, path: pointer(c.path), value: c.value })));
      if (!changes.length) return t('The documents are equal.');
      const show = (v) => JSON.stringify(v);
      return changes.map((c) => (c.op === 'add' ? `+ ${jsonPath(c.path)}: ${show(c.value)}`
        : c.op === 'remove' ? `- ${jsonPath(c.path)}: ${show(c.old)}`
          : `~ ${jsonPath(c.path)}: ${show(c.old)} → ${show(c.value)}`)).join('\n');
    },
    example: { in: '{"a":1,"b":2}', opts: { other: '{"a":1,"b":3,"c":4}' }, out: '~ $.b: 2 → 3\n+ $.c: 4' },
  }),
  tool('json-merge', msg('Merge JSON'), msg('Deep-merge two JSON documents; values in the second one win.'), ['combine', 'deep merge', 'join'], {
    opts: [otherOpt(), { id: 'arrays', type: 'select', label: msg('Arrays'), default: 'replace', choices: [['replace', msg('Replace')], ['concat', msg('Append')], ['union', msg('Append without duplicates')], ['index', msg('Merge by position')]] }, indentOpt()],
    run: (input, o) => toJson(mergeJson(readJson(input), readJson(o.other), o.arrays), o.indent),
    example: { in: '{"a":{"x":1},"l":[1]}', opts: { other: '{"a":{"y":2},"l":[2]}', arrays: 'concat', indent: '2' }, match: /"x": 1,\s+"y": 2[\s\S]*1,\s+2/ },
  }),
  tool('json-stringify', msg('JSON Stringify'), msg('Turn text or JSON into an escaped JSON string literal.'), ['escape', 'string literal', 'quote'], {
    eachLine: true,
    opts: [{ id: 'compact', type: 'bool', label: msg('Minify JSON first'), default: true }, { id: 'ascii', type: 'bool', label: msg('Escape non-ASCII characters'), default: false }],
    run: (input, o) => {
      let text = input;
      if (o.compact) {
        try { text = printTree(jsonTree(input), ''); } catch { /* plain text is stringified as it is */ }
      }
      const out = JSON.stringify(text);
      return o.ascii ? out.replace(/[^\x00-\x7e]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`) : out;
    },
    example: { in: '{ "a": "b" }', out: '"{\\"a\\":\\"b\\"}"' },
  }),
  tool('json-unstringify', msg('JSON Unstringify'), msg('Decode an escaped JSON string back into text, and prettify it if it contains JSON.'), ['unescape', 'parse string', 'decode'], {
    eachLine: true,
    opts: [{ id: 'pretty', type: 'bool', label: msg('Prettify nested JSON'), default: true }],
    run: (input, o) => {
      let s = need(input).trim();
      if (!s.startsWith('"')) s = `"${s}"`;
      let value = readJson(s);
      if (typeof value !== 'string') throw new ToolError(t('The input is not a JSON string.'));
      if (o.pretty && /^\s*[[{]/.test(value)) {
        try { value = printTree(jsonTree(value), '  '); } catch { /* not JSON inside */ }
      }
      return value;
    },
    example: { in: '"{\\"a\\":1}"', out: '{\n  "a": 1\n}' },
  }),
  tool('json5-to-json', msg('JSON5 to JSON'), msg('Convert JSON5 or JSON with comments and trailing commas into strict JSON.'), ['jsonc', 'comments', 'trailing commas', 'repair', 'fix', 'object literal'], {
    opts: [indentOpt()],
    run: async (input, o) => {
      const m = await import('json5');
      const JSON5 = m.default || m;
      let value;
      try { value = JSON5.parse(need(input)); } catch (error) { throw parseFailure('JSON5', error); }
      return toJson(plain(value), o.indent);
    },
    example: { in: "{a: 'x', /* c */ b: [0xff,],}", out: '{\n  "a": "x",\n  "b": [\n    255\n  ]\n}' },
  }),
  tool('json-to-json5', msg('JSON to JSON5'), msg('Convert JSON into compact, readable JSON5 with unquoted keys.'), ['object literal', 'javascript object'], {
    opts: [indentOpt(), { id: 'quote', type: 'select', label: msg('Quotes'), default: 'single', choices: [['single', msg('Single')], ['double', msg('Double')]] }],
    run: async (input, o) => {
      const m = await import('json5');
      const JSON5 = m.default || m;
      return JSON5.stringify(readJson(input), { space: indentOf(o.indent), quote: o.quote === 'single' ? "'" : '"' });
    },
    example: { in: '{"a":"x","b c":1}', out: "{\n  a: 'x',\n  'b c': 1,\n}" },
  }),
  tool('ndjson-to-json', msg('NDJSON to JSON'), msg('Turn newline-delimited JSON (JSON Lines) into a JSON array.'), ['jsonl', 'json lines', 'logs'], {
    opts: [indentOpt()],
    run: (input, o) => {
      const out = [];
      need(input).split('\n').forEach((line, i) => {
        if (!line.trim()) return;
        try { out.push(readJson(line)); } catch (error) {
          throw new ToolError(t('Line {line}: {error}', { line: i + 1, error: error.message }));
        }
      });
      return toJson(out, o.indent);
    },
    example: { in: '{"a":1}\n\n{"a":2}', opts: { indent: '2' }, out: '[\n  {\n    "a": 1\n  },\n  {\n    "a": 2\n  }\n]' },
  }),
  tool('json-to-ndjson', msg('JSON to NDJSON'), msg('Turn a JSON array into newline-delimited JSON (JSON Lines).'), ['jsonl', 'json lines'], {
    run: (input) => {
      const value = readJson(input);
      return (Array.isArray(value) ? value : [value]).map((v) => JSON.stringify(v)).join('\n');
    },
    example: { in: '[{"a":1},{"a":2}]', out: '{"a":1}\n{"a":2}' },
  }),
  tool('json-schema-validate', msg('JSON Schema Validator'), msg('Validate a JSON document against a JSON Schema and list every problem.'), ['jsonschema', 'check', 'contract'], {
    opts: [
      { id: 'schema', type: 'textarea', label: msg('JSON Schema'), default: '' },
      { id: 'draft', type: 'select', label: msg('Draft'), default: 'auto', choices: [['auto', msg('Detect automatically')], '2020-12', '2019-09', '7', '4'] },
    ],
    run: async (input, o) => {
      const data = readJson(input);
      if (!o.schema.trim()) throw new ToolError(t('Add a JSON Schema in the options.'));
      const schema = readJson(o.schema);
      if (!isObj(schema) && typeof schema !== 'boolean') throw new ToolError(t('The schema must be an object.'));
      const { Validator } = await import('@cfworker/json-schema');
      const declared = String(schema.$schema || '');
      const draft = o.draft !== 'auto' ? o.draft : /2019-09/.test(declared) ? '2019-09' : /draft-07/.test(declared) ? '7' : /draft-0[46]/.test(declared) ? '4' : '2020-12';
      let result;
      try { result = new Validator(schema, draft, false).validate(data); } catch (error) { throw parseFailure('JSON Schema', error); }
      if (result.valid) return t('Valid: the document matches the schema.');
      return [t('Not valid: {count} problem(s).', { count: result.errors.length }), ...result.errors.map((e) => `${e.instanceLocation.replace(/^#/, '') || '/'}: ${e.error}`)].join('\n');
    },
    example: { in: '{"age":"x"}', opts: { schema: '{"type":"object","properties":{"age":{"type":"integer"}}}' }, match: /Not valid[\s\S]*\/age: / },
  }),
  tool('json-schema-generate', msg('JSON Schema Generator'), msg('Infer a JSON Schema from a sample document.'), ['jsonschema', 'infer', 'from sample'], {
    opts: [{ id: 'required', type: 'bool', label: msg('Mark fields as required'), default: true }, indentOpt()],
    run: (input, o) => toJson({ $schema: 'https://json-schema.org/draft/2020-12/schema', ...schemaOf(addSample(newShape(), readJson(input)), o.required) }, o.indent),
    example: { in: '[{"a":1},{"a":2.5,"b":null}]', match: /"items"[\s\S]*"number"[\s\S]*"null"[\s\S]*"required": \[\s+"a"\s+\]/ },
  }),
  tool('json-stats', msg('JSON Statistics'), msg('Measure a JSON document: sizes, depth, key names and counts of each type.'), ['analyze', 'size', 'count'], {
    run: (input) => {
      const value = readJson(input);
      const counts = { object: 0, array: 0, string: 0, number: 0, boolean: 0, null: 0 };
      const keys = new Set();
      let depth = 0;
      const walk = (v, d) => {
        depth = Math.max(depth, d);
        counts[v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v]++;
        if (Array.isArray(v)) v.forEach((x) => walk(x, d + 1));
        else if (isObj(v)) for (const k of Object.keys(v)) { keys.add(k); walk(v[k], d + 1); }
      };
      walk(value, 1);
      return [
        t('Size: {size}', { size: formatBytes(utf8(input).length) }),
        t('Minified size: {size}', { size: formatBytes(utf8(printTree(jsonTree(input), '')).length) }),
        t('Depth: {depth}', { depth }),
        t('Different key names: {count}', { count: keys.size }),
        t('Objects: {count}', { count: counts.object }), t('Arrays: {count}', { count: counts.array }),
        t('Strings: {count}', { count: counts.string }), t('Numbers: {count}', { count: counts.number }),
        t('Booleans: {count}', { count: counts.boolean }), t('Nulls: {count}', { count: counts.null }),
      ].join('\n');
    },
    example: { in: USER, match: /Depth: 3[\s\S]*Strings: 3/ },
  }),
  tool('json-pick-keys', msg('Pick or Remove JSON Keys'), msg('Keep only certain keys, or delete them, at every level of a JSON document.'), ['omit', 'pluck', 'delete fields', 'redact'], {
    opts: [
      { id: 'keys', type: 'text', label: msg('Key names, comma separated'), default: '' },
      { id: 'mode', type: 'select', label: msg('Mode'), default: 'remove', choices: [['remove', msg('Remove these')], ['keep', msg('Keep only these')]] },
      indentOpt(),
    ],
    run: (input, o) => {
      const keys = new Set(o.keys.split(',').map((k) => k.trim()).filter(Boolean));
      const walk = (v) => {
        if (Array.isArray(v)) return v.map(walk);
        if (!isObj(v)) return v;
        const out = {};
        for (const k of Object.keys(v)) {
          const listed = keys.has(k);
          if (o.mode === 'remove') { if (!listed) put(out, k, walk(v[k])); } else if (listed) put(out, k, v[k]);
          else if (v[k] !== null && typeof v[k] === 'object') {
            // Keep a branch only when something wanted survives inside it.
            const child = walk(v[k]);
            if (Object.keys(child).length) put(out, k, child);
          }
        }
        return out;
      };
      return toJson(walk(readJson(input)), o.indent);
    },
    example: { in: '{"a":1,"password":"x","b":{"password":"y","c":2}}', opts: { keys: 'password' }, out: '{\n  "a": 1,\n  "b": {\n    "c": 2\n  }\n}' },
  }),
  tool('json-remove-empty', msg('Remove Empty JSON Values'), msg('Strip nulls, empty strings, empty arrays and empty objects from JSON.'), ['clean', 'compact', 'prune', 'null'], {
    opts: [
      { id: 'nulls', type: 'bool', label: msg('Remove null'), default: true },
      { id: 'strings', type: 'bool', label: msg('Remove empty strings'), default: true },
      { id: 'containers', type: 'bool', label: msg('Remove empty arrays and objects'), default: true },
      indentOpt(),
    ],
    run: (input, o) => {
      const empty = (v) => (o.nulls && v === null) || (o.strings && v === '') || (o.containers && v !== null && typeof v === 'object' && !Object.keys(v).length);
      const walk = (v) => {
        if (Array.isArray(v)) return v.map(walk).filter((x) => !empty(x));
        if (!isObj(v)) return v;
        const out = {};
        for (const k of Object.keys(v)) {
          const child = walk(v[k]);
          if (!empty(child)) put(out, k, child);
        }
        return out;
      };
      return toJson(walk(readJson(input)), o.indent);
    },
    example: { in: '{"a":null,"b":{"c":""},"d":[0,false,null]}', out: '{\n  "d": [\n    0,\n    false\n  ]\n}' },
  }),
  tool('json-key-case', msg('Convert JSON Key Case'), msg('Rename every JSON key to camelCase, PascalCase, snake_case, kebab-case or CONSTANT_CASE.'), ['camelcase', 'snakecase', 'rename keys'], {
    opts: [{ id: 'case', type: 'select', label: msg('Key style'), default: 'camel', choices: [['camel', 'camelCase'], ['pascal', 'PascalCase'], ['snake', 'snake_case'], ['kebab', 'kebab-case'], ['constant', 'CONSTANT_CASE']] }, indentOpt()],
    run: (input, o) => {
      const walk = (v) => {
        if (Array.isArray(v)) return v.map(walk);
        if (!isObj(v)) return v;
        const out = {};
        for (const k of Object.keys(v)) {
          const w = words(k);
          const name = w.length ? CASES[o.case](w) : k;
          if (has(out, name)) throw new ToolError(t('Two keys would both become "{key}".', { key: name }));
          put(out, name, walk(v[k]));
        }
        return out;
      };
      return toJson(walk(readJson(input)), o.indent);
    },
    example: { in: '{"first_name":"Ada","HTTPCode":1}', opts: { case: 'camel' }, out: '{\n  "firstName": "Ada",\n  "httpCode": 1\n}' },
  }),
  tool('json-sort-array', msg('Sort JSON Array'), msg('Sort a JSON array of values or objects by a field path.'), ['order by', 'records'], {
    opts: [
      { id: 'by', type: 'text', label: msg('Sort by field'), default: '', placeholder: msg('e.g. user.age') },
      { id: 'order', type: 'select', label: msg('Order'), default: 'asc', choices: [['asc', msg('Ascending')], ['desc', msg('Descending')]] },
      indentOpt(),
    ],
    run: (input, o) => {
      const value = readJson(input);
      if (!Array.isArray(value)) throw new ToolError(t('The input must be an array.'));
      const key = (item) => (o.by ? queryJson(item, o.by).nodes[0]?.value : item);
      const dir = o.order === 'desc' ? -1 : 1;
      const rows = value.map((item) => [key(item), item]);
      rows.sort(([a], [b]) => {
        if (a === undefined || a === null) return b === undefined || b === null ? 0 : 1;
        if (b === undefined || b === null) return -1;
        return dir * (typeof a === 'number' && typeof b === 'number' ? a - b : collator.compare(cellText(a), cellText(b)));
      });
      return toJson(rows.map((r) => r[1]), o.indent);
    },
    example: { in: PEOPLE_JSON, opts: { by: 'age', order: 'desc' }, match: /Alan[\s\S]*Ada/ },
  }),

  // ---- types from JSON ----------------------------------------------------------------------
  typeTool('json-to-typescript', 'typescript', msg('JSON to TypeScript'), msg('Generate TypeScript interfaces or types from sample JSON.'), ['interface', 'ts'],
    { in: USER, match: /export interface Root \{\n {2}id: number;\n {2}name: string;\n {2}tags: string\[\];\n {2}address: Address;\n\}\n\nexport interface Address \{\n {2}city: string;\n\}/ },
    [{ id: 'style', type: 'select', label: msg('Declare as'), default: 'interface', choices: ['interface', 'type'] }, { id: 'exports', type: 'bool', label: msg('Add export'), default: true }]),
  typeTool('json-to-zod', 'zod', msg('JSON to Zod Schema'), msg('Generate a Zod validation schema from sample JSON.'), ['typescript', 'validation'],
    { in: '{"a":[{"b":1},{"b":null}]}', match: /export const AItem = z\.object\(\{\n {2}b: z\.number\(\)\.int\(\)\.nullable\(\),/ }),
  typeTool('json-to-go', 'go', msg('JSON to Go Struct'), msg('Generate Go structs with JSON tags from sample JSON.'), ['golang'],
    { in: USER, match: /type Root struct \{\n\tID +int64 +`json:"id"`/ }),
  typeTool('json-to-rust', 'rust', msg('JSON to Rust Struct'), msg('Generate Rust structs with Serde attributes from sample JSON.'), ['serde'],
    { in: '{"userId":1,"type":"a"}', match: /#\[serde\(rename = "userId"\)\]\n {4}pub user_id: i64,\n {4}pub r#type: String,/ }),
  typeTool('json-to-python', 'python', msg('JSON to Python Classes'), msg('Generate Python dataclasses, TypedDicts or Pydantic models from sample JSON.'), ['dataclass', 'pydantic', 'typeddict'],
    { in: USER, match: /class Address:\n {4}city: str\n\n\n@dataclass\nclass Root:/ },
    [{ id: 'style', type: 'select', label: msg('Declare as'), default: 'dataclass', choices: [['dataclass', 'dataclass'], ['typeddict', 'TypedDict'], ['pydantic', 'Pydantic']] }]),
  typeTool('json-to-swift', 'swift', msg('JSON to Swift Codable'), msg('Generate Swift Codable structs from sample JSON.'), ['decodable', 'ios'],
    { in: '{"user_id":1,"x":null}', match: /let userId: Int\n {4}let x: JSONValue\n\n {4}enum CodingKeys[\s\S]*case userId = "user_id"[\s\S]*enum JSONValue/ }),
  typeTool('json-to-kotlin', 'kotlin', msg('JSON to Kotlin Data Class'), msg('Generate Kotlin serializable data classes from sample JSON.'), ['android', 'serialization'],
    { in: USER, match: /@Serializable\ndata class Root\(\n {4}val id: Long,/ }),
  typeTool('json-to-java', 'java', msg('JSON to Java Records'), msg('Generate Java records with Jackson annotations from sample JSON.'), ['pojo', 'jackson'],
    { in: USER, match: /record Root\(\n {4}Long id,\n {4}String name,\n {4}List<String> tags,/ }),
  typeTool('json-to-csharp', 'csharp', msg('JSON to C# Classes'), msg('Generate C# classes with System.Text.Json attributes from sample JSON.'), ['dotnet', 'csharp', 'poco'],
    { in: USER, match: /public class Root\n\{\n {4}\[JsonPropertyName\("id"\)\]\n {4}public long Id \{ get; set; \}/ }),

  // ---- from JSON ----------------------------------------------------------------------------
  convert('json-to-yaml', msg('JSON to YAML'), msg('Convert JSON into clean YAML.'), ['yml'], fromJson, asYaml, [yamlIndentOpt()],
    { in: '{"a":1,"b":["x","yes"]}', out: "a: 1\nb:\n  - x\n  - 'yes'\n" }),
  convert('json-to-toml', msg('JSON to TOML'), msg('Convert JSON into TOML. Null values are left out, because TOML has none.'), ['cargo', 'config'], fromJson, writeToml, [],
    { in: '{"title":"x","owner":{"name":"Ada"}}', out: 'title = "x"\n\n[owner]\nname = "Ada"\n' }),
  convert('json-to-xml', msg('JSON to XML'), msg('Convert JSON into XML. Keys that start with @ become attributes.'), [], fromJson, writeXml, [rootElementOpt(), declarationOpt(), indentOpt()],
    { in: '{"note":{"@id":"1","to":"Ada & Alan"}}', opts: { declaration: false }, out: '<note id="1">\n  <to>Ada &amp; Alan</to>\n</note>\n' }),
  convert('json-to-csv', msg('JSON to CSV'), msg('Convert a JSON array of objects into CSV for spreadsheets.'), ['excel', 'spreadsheet', 'export'], fromJson, csvOut,
    [delimiterOut(',', 'delimiter'), flatOpt(), safeOpt()],
    { in: '[{"name":"Ada","a":{"b":1}},{"name":"Bo, Jr."}]', out: 'name,a.b\nAda,1\n"Bo, Jr.",' }, { view: csvView }),
  convert('json-to-tsv', msg('JSON to TSV'), msg('Convert a JSON array of objects into tab-separated values.'), ['tab separated'], fromJson,
    (v, o) => writeCsv(valueTable(v, o.flat), { delimiter: 'tab', safe: o.safe }), [flatOpt(), safeOpt()],
    { in: PEOPLE_JSON, out: 'name\tage\nAda\t36\nAlan\t41' }),
  convert('json-to-ini', msg('JSON to INI'), msg('Convert a JSON object into an INI configuration file.'), ['config', 'cfg'], fromJson, writeIni, [],
    { in: '{"debug":true,"db":{"host":"localhost","port":5432}}', out: 'debug = true\n\n[db]\nhost = localhost\nport = 5432\n' }),
  convert('json-to-properties', msg('JSON to .properties'), msg('Convert JSON into a Java .properties file with dotted keys.'), ['java', 'spring'], fromJson,
    (v, o) => writeProperties(v, o.ascii), [{ id: 'ascii', type: 'bool', label: msg('Escape non-ASCII characters'), default: false }],
    { in: '{"app":{"name":"Blade","list":[1,2]}}', out: 'app.name=Blade\napp.list[0]=1\napp.list[1]=2' }),
  convert('json-to-markdown-table', msg('JSON to Markdown Table'), msg('Turn a JSON array into a Markdown table.'), ['md'], fromJson,
    (v, o) => markdownTable(valueTable(v, o.flat), o.align), [alignOpt(), flatOpt()],
    { in: PEOPLE_JSON, out: '| name | age |\n| ---- | --- |\n| Ada  | 36  |\n| Alan | 41  |' }),
  convert('json-to-html-table', msg('JSON to HTML Table'), msg('Turn a JSON array into an HTML table with escaped cells.'), [], fromJson,
    (v, o) => htmlTable(valueTable(v, o.flat)), [flatOpt()],
    { in: '[{"a":"<b>"}]', match: /<th>a<\/th>[\s\S]*<td>&lt;b&gt;<\/td>/ }),
  convert('json-to-sql', msg('JSON to SQL INSERT'), msg('Turn a JSON array of objects into SQL INSERT statements.'), ['database', 'insert'], fromJson,
    (v, o) => toSql(findRecords(v), o), sqlOpts(),
    { in: '[{"name":"O\'Hara","ok":true,"n":null}]', opts: { table: 'people' }, out: 'INSERT INTO "people" ("name", "ok", "n") VALUES (\'O\'\'Hara\', TRUE, NULL);' }),

  // ---- YAML ---------------------------------------------------------------------------------
  tool('yaml-format', msg('YAML Formatter'), msg('Prettify YAML consistently while keeping its comments.'), ['yml', 'prettify', 'beautify', 'indent'], {
    opts: [
      yamlIndentOpt(),
      { id: 'quote', type: 'select', label: msg('Quotes'), default: 'double', choices: [['single', msg('Single')], ['double', msg('Double')]] },
    ],
    run: async (input, o) => {
      // Prettier parses on its own, so custom tags (as in CloudFormation) are accepted.
      const source = need(input);
      const [prettier, yaml] = await Promise.all([import('prettier/standalone'), import('prettier/plugins/yaml')]);
      try {
        return await prettier.format(source, { parser: 'yaml', plugins: [yaml.default || yaml], tabWidth: Number(o.indent), singleQuote: o.quote === 'single' });
      } catch (error) { throw parseFailure('YAML', error); }
    },
    example: { in: 'a:    1   # one\nb:\n    -    x', out: 'a: 1 # one\nb:\n  - x\n' },
  }),
  tool('yaml-validate', msg('YAML Validator'), msg('Check that YAML is valid and find the line and column of the first error.'), ['yml', 'lint', 'check'], {
    run: async (input) => `${t('Valid YAML.')}\n${t('Documents: {count}', { count: (await yamlDocuments(input)).length })}`,
    example: { in: 'a: 1\n---\nb: 2', match: /Valid YAML[\s\S]*Documents: 2/ },
  }),
  tool('yaml-sort-keys', msg('Sort YAML Keys'), msg('Sort the keys of every mapping in a YAML document. Comments are not kept.'), ['yml', 'order', 'alphabetize'], {
    opts: [yamlIndentOpt()],
    run: async (input, o) => writeYaml(sortValue(await readYaml(input)), o),
    example: { in: 'b: 1\na:\n  d: 2\n  c: 3', out: 'a:\n  c: 3\n  d: 2\nb: 1\n' },
  }),
  convert('yaml-to-json', msg('YAML to JSON'), msg('Convert YAML to JSON, including anchors, merge keys and multiple documents.'), ['yml'], fromYaml, asJson, [indentOpt()],
    { in: 'base: &b {x: 1}\nitem:\n  <<: *b\n  y: yes', out: '{\n  "base": {\n    "x": 1\n  },\n  "item": {\n    "x": 1,\n    "y": "yes"\n  }\n}' }),
  convert('yaml-to-toml', msg('YAML to TOML'), msg('Convert YAML into TOML.'), ['yml'], fromYaml, writeToml, [],
    { in: 'a: 1\nt:\n  b: x', out: 'a = 1\n\n[t]\nb = "x"\n' }),
  convert('yaml-to-xml', msg('YAML to XML'), msg('Convert YAML into XML.'), ['yml'], fromYaml, writeXml, [rootElementOpt(), declarationOpt(), indentOpt()],
    { in: 'a: 1\nb: 2', match: /<root>\n {2}<a>1<\/a>\n {2}<b>2<\/b>\n<\/root>/ }),
  convert('yaml-to-csv', msg('YAML to CSV'), msg('Convert a YAML list into CSV.'), ['yml'], fromYaml, csvOut, [delimiterOut(',', 'delimiter'), flatOpt(), safeOpt()],
    { in: '- a: 1\n  b: 2\n- a: 3\n  b: 4', out: 'a,b\n1,2\n3,4' }, { view: csvView }),
  convert('yaml-to-properties', msg('YAML to .properties'), msg('Convert YAML into a Java .properties file with dotted keys.'), ['yml', 'spring'], fromYaml,
    (v) => writeProperties(v), [], { in: 'server:\n  port: 8080', out: 'server.port=8080' }),

  // ---- TOML ---------------------------------------------------------------------------------
  tool('toml-format', msg('TOML Formatter'), msg('Rewrite TOML in a consistent layout. Comments are not kept.'), ['prettify', 'beautify'], {
    run: async (input) => writeToml(await readToml(input)),
    example: { in: 'a=1\n[t]\n  b   =  "x"', out: 'a = 1\n\n[t]\nb = "x"\n' },
  }),
  tool('toml-validate', msg('TOML Validator'), msg('Check that a TOML document is valid.'), ['lint', 'check'], {
    run: async (input) => `${t('Valid TOML.')}\n${t('Top-level keys: {count}', { count: Object.keys(await readToml(input)).length })}`,
    example: { in: 'a = 1', match: /Valid TOML/ },
  }),
  convert('toml-to-json', msg('TOML to JSON'), msg('Convert TOML into JSON.'), [], fromToml, asJson, [indentOpt()],
    { in: '[a]\nd = 1979-05-27\nbig = 9007199254740993', out: '{\n  "a": {\n    "d": "1979-05-27",\n    "big": "9007199254740993"\n  }\n}' }),
  convert('toml-to-yaml', msg('TOML to YAML'), msg('Convert TOML into YAML.'), ['yml'], fromToml, asYaml, [yamlIndentOpt()],
    { in: '[a]\nb = [1, 2]', out: 'a:\n  b:\n    - 1\n    - 2\n' }),

  // ---- XML ----------------------------------------------------------------------------------
  tool('xml-validate', msg('XML Validator'), msg('Check that XML is well formed and find the first error.'), ['lint', 'check', 'well-formed'], {
    run: async (input) => { await checkXml(input); return t('The XML is well formed.'); },
    example: { in: '<a><b/></a>', out: 'The XML is well formed.' },
  }),
  convert('xml-to-json', msg('XML to JSON'), msg('Convert XML into JSON, keeping attributes as keys that start with @.'), [], fromXml, asJson, [...xmlReadOpts(), indentOpt()],
    { in: '<a id="7"><b>007</b><b>x &amp; y</b></a>', out: '{\n  "a": {\n    "@id": "7",\n    "b": [\n      "007",\n      "x & y"\n    ]\n  }\n}' }),
  convert('xml-to-yaml', msg('XML to YAML'), msg('Convert XML into YAML.'), ['yml'], fromXml, asYaml, [...xmlReadOpts(), yamlIndentOpt()],
    { in: '<a><b>1</b></a>', opts: { types: true }, out: 'a:\n  b: 1\n' }),
  convert('xml-to-csv', msg('XML to CSV'), msg('Convert the repeating elements of an XML document into CSV rows.'), [], fromXml,
    (v, o) => writeCsv(valueTable(v, true), { delimiter: o.output }), [delimiterOut(), { id: 'attributes', type: 'bool', label: msg('Keep attributes'), default: true }],
    { in: '<people><p id="1"><name>Ada</name></p><p id="2"><name>Alan</name></p></people>', out: '@id,name\n1,Ada\n2,Alan' }, { view: csvView }),

  // ---- CSV in and out -----------------------------------------------------------------------
  convert('csv-to-json', msg('CSV to JSON'), msg('Convert CSV or TSV into a JSON array.'), ['tsv', 'spreadsheet', 'excel'], csvToObjects, asJson,
    [delimiterIn(), headerOpt(), typesOpt(), indentOpt()],
    { in: 'name,zip,n\n"Lee, A",00123,5', out: '[\n  {\n    "name": "Lee, A",\n    "zip": "00123",\n    "n": 5\n  }\n]' }),
  convert('csv-to-yaml', msg('CSV to YAML'), msg('Convert CSV into a YAML list.'), ['yml'], csvToObjects, asYaml,
    [delimiterIn(), headerOpt(), typesOpt(), yamlIndentOpt()], { in: PEOPLE, out: '- name: Ada\n  age: 36\n- name: Alan\n  age: 41\n' }),
  convert('csv-to-xml', msg('CSV to XML'), msg('Convert CSV rows into XML elements.'), [], (input, o) => csvToObjects(input, { ...o, header: true, types: false }),
    (v, o) => writeXml({ [xmlName(o.root || 'rows')]: { [xmlName(o.row || 'row')]: v } }, o),
    [delimiterIn(), { id: 'root', type: 'text', label: msg('Root element name'), default: 'rows' }, { id: 'row', type: 'text', label: msg('Row element name'), default: 'row' }, declarationOpt(), indentOpt()],
    { in: PEOPLE, match: /<rows>\n {2}<row>\n {4}<name>Ada<\/name>/ }),
  convert('csv-to-tsv', msg('CSV to TSV'), msg('Convert comma-separated values into tab-separated values.'), ['tab separated'], (input, o) => readCsv(input, { delimiter: o.delimiter, header: false }),
    (v) => writeCsv(v, { delimiter: 'tab', header: false }), [delimiterIn()], { in: 'a,b\n"1,5",2', out: 'a\tb\n1,5\t2' }),
  convert('tsv-to-csv', msg('TSV to CSV'), msg('Convert tab-separated values into CSV.'), ['tab separated'], (input) => readCsv(input, { delimiter: 'tab', header: false }),
    (v, o) => writeCsv(v, { header: false, safe: o.safe }), [safeOpt()], { in: 'a\tb\n1,5\t2', out: 'a,b\n"1,5",2' }, { view: csvView }),
  convert('tsv-to-json', msg('TSV to JSON'), msg('Convert tab-separated values, such as cells copied from a spreadsheet, into JSON.'), ['tab separated', 'excel'],
    (input, o) => csvToObjects(input, { ...o, delimiter: 'tab' }), asJson, [headerOpt(), typesOpt(), indentOpt()],
    { in: 'a\tb\n1\tx', match: /"a": 1,\s+"b": "x"/ }),
  convert('csv-to-markdown-table', msg('CSV to Markdown Table'), msg('Turn CSV or pasted spreadsheet cells into a Markdown table.'), ['md', 'excel'], readCsv,
    (v, o) => markdownTable(v, o.align), [delimiterIn(), headerOpt(), alignOpt()],
    { in: 'a,b\n1,x|y', opts: { align: 'right' }, out: '|   a |    b |\n| --: | ---: |\n|   1 | x\\|y |' }),
  convert('csv-to-html-table', msg('CSV to HTML Table'), msg('Turn CSV into an HTML table with escaped cells.'), ['excel'], readCsv,
    (v, o) => htmlTable(v, o.header), [delimiterIn(), headerOpt()], { in: PEOPLE, match: /<thead>[\s\S]*<th>name<\/th>[\s\S]*<td>Alan<\/td>/ }),
  convert('csv-to-sql', msg('CSV to SQL INSERT'), msg('Turn CSV rows into SQL INSERT statements.'), ['database', 'insert', 'import'],
    (input, o) => csvToObjects(input, { ...o, header: true }), toSql, [delimiterIn(), typesOpt(), ...sqlOpts()],
    { in: PEOPLE, opts: { create: true, dialect: 'mysql' }, match: /CREATE TABLE `my_table` \(\n {2}`name` TEXT,\n {2}`age` INTEGER\n\);[\s\S]*\('Ada', 36\),/ }),

  // ---- CSV tools ----------------------------------------------------------------------------
  csvTool('csv-select-columns', msg('CSV Column Selector'), msg('Keep, remove or reorder the columns of a CSV file.'), ['reorder', 'cut', 'delete columns'],
    [columnsOpt('columns', msg('Columns')), { id: 'mode', type: 'select', label: msg('Mode'), default: 'keep', choices: [['keep', msg('Keep in this order')], ['remove', msg('Remove these')], ['first', msg('Move these to the front')]] }, headerOpt()],
    (table, o) => {
      const picked = columnIndexes(o.columns, table.header);
      if (!picked.length) return table;
      const all = table.header.map((_, i) => i);
      const order = o.mode === 'keep' ? picked : o.mode === 'remove' ? all.filter((i) => !picked.includes(i)) : [...new Set([...picked, ...all])];
      if (order.length > 5000) throw new ToolError(t('The table has too many columns.'));
      return { header: order.map((i) => table.header[i]), rows: table.rows.map((r) => order.map((i) => r[i])) };
    },
    { in: 'a,b,c\n1,2,3', opts: { columns: 'c, 1' }, out: 'c,a\n3,1' }),
  csvTool('csv-filter', msg('CSV Row Filter'), msg('Keep or drop CSV rows that match a condition on a column.'), ['search', 'where', 'grep'],
    [
      columnsOpt('column', msg('Column')),
      { id: 'test', type: 'select', label: msg('Condition'), default: 'contains', choices: [['contains', msg('Contains')], ['equals', msg('Equals')], ['starts', msg('Starts with')], ['ends', msg('Ends with')], ['gt', msg('Greater than')], ['lt', msg('Less than')], ['empty', msg('Is empty')]] },
      { id: 'value', type: 'text', label: msg('Value'), default: '' },
      { id: 'invert', type: 'bool', label: msg('Drop matching rows instead'), default: false },
      { id: 'sensitive', type: 'bool', label: msg('Match case'), default: false },
      headerOpt(),
    ],
    (table, o) => {
      const anyColumn = !o.column.trim() && o.test !== 'empty';
      const at = oneColumn(o.column, table.header);
      const fold = (s) => (o.sensitive ? s : s.toLowerCase());
      const wanted = fold(o.value);
      const test = (cell) => {
        const v = fold(cell);
        if (o.test === 'empty') return !v.trim();
        if (o.test === 'equals') return v === wanted;
        if (o.test === 'starts') return v.startsWith(wanted);
        if (o.test === 'ends') return v.endsWith(wanted);
        if (o.test === 'gt' || o.test === 'lt') {
          const numeric = v.trim() !== '' && wanted.trim() !== '' && Number.isFinite(Number(v)) && Number.isFinite(Number(wanted));
          const c = numeric ? Number(v) - Number(wanted) : v ? collator.compare(v, wanted) : 0;
          return o.test === 'gt' ? c > 0 : c < 0;
        }
        return v.includes(wanted);
      };
      return { header: table.header, rows: table.rows.filter((r) => (anyColumn ? r.some(test) : test(r[at] ?? '')) !== o.invert) };
    },
    { in: PEOPLE, opts: { column: 'age', test: 'gt', value: '40' }, out: 'name,age\nAlan,41' }),
  csvTool('csv-sort', msg('CSV Sorter'), msg('Sort CSV rows by one or more columns, with natural number order.'), ['order by'],
    [columnsOpt('columns', msg('Columns')), { id: 'order', type: 'select', label: msg('Order'), default: 'asc', choices: [['asc', msg('Ascending')], ['desc', msg('Descending')]] }, headerOpt()],
    (table, o) => {
      const keys = o.columns.trim() ? columnIndexes(o.columns, table.header).slice(0, 20) : [0];
      const dir = o.order === 'desc' ? -1 : 1;
      const cmp = (a, b) => (a.trim() !== '' && b.trim() !== '' && Number.isFinite(Number(a)) && Number.isFinite(Number(b)) ? Number(a) - Number(b) : collator.compare(a, b));
      return { header: table.header, rows: [...table.rows].sort((x, y) => {
        for (const i of keys) {
          const c = cmp(x[i] ?? '', y[i] ?? '');
          if (c) return dir * c;
        }
        return 0;
      }) };
    },
    { in: 'n,v\nb,10\na,9', opts: { columns: 'v' }, out: 'n,v\na,9\nb,10' }),
  csvTool('csv-dedupe', msg('CSV Duplicate Remover'), msg('Remove duplicate rows from CSV, comparing whole rows or chosen columns.'), ['unique', 'distinct'],
    [columnsOpt('columns', msg('Columns')), { id: 'sensitive', type: 'bool', label: msg('Match case'), default: true }, headerOpt()],
    (table, o) => {
      const keys = o.columns.trim() ? columnIndexes(o.columns, table.header) : table.header.map((_, i) => i);
      const seen = new Set();
      return { header: table.header, rows: table.rows.filter((r) => {
        let key = JSON.stringify(keys.map((i) => r[i]));
        if (!o.sensitive) key = key.toLowerCase();
        return seen.has(key) ? false : seen.add(key);
      }) };
    },
    { in: 'a,b\n1,2\n1,2\n1,3', out: 'a,b\n1,2\n1,3' }),
  csvTool('csv-change-delimiter', msg('CSV Delimiter Converter'), msg('Switch a CSV file between commas, semicolons, tabs and pipes with correct quoting.'), ['separator', 'semicolon'],
    [], (table) => table, { in: 'a;b\n1,5;2', opts: { output: '|' }, out: 'a|b\n1,5|2' }),
  tool('csv-transpose', msg('CSV Transpose'), msg('Swap the rows and columns of a CSV table.'), ['pivot', 'rotate', 'csv'], {
    opts: [delimiterIn(), delimiterOut()],
    run: async (input, o) => {
      const rows = await csvRows(input, o.delimiter);
      const width = widest(rows);
      if (width * rows.length > 2_000_000) throw new ToolError(t('The data expands to too many values.'));
      return writeCsv({ rows: Array.from({ length: width }, (_, i) => rows.map((r) => r[i] ?? '')) }, { delimiter: o.output, header: false });
    },
    view: csvView,
    example: { in: PEOPLE, out: 'name,Ada,Alan\nage,36,41' },
  }),
  tool('csv-stats', msg('CSV Statistics'), msg('Profile each CSV column: type, empty cells, unique values, range, sum, mean and median.'), ['analyze', 'summary', 'profile'], {
    opts: [delimiterIn(), headerOpt()],
    run: async (input, o) => {
      const table = await readCsv(input, o);
      return `${t('Rows: {count}', { count: table.rows.length })}\n${t('Columns: {count}', { count: table.header.length })}\n\n${asciiTable(statsTable(table))}`;
    },
    view: async (el, output, o, { h, input }) => {
      if (typeof input === 'string' && input.length < 2_000_000) showTable(el, statsTable(await readCsv(input, o)), h);
    },
    example: { in: PEOPLE, match: /Rows: 2[\s\S]*\| age +\| number +\| 2 +\| 0 +\| 2 +\| 36 +\| 41 +\| 77 +\| 38\.5 +\| 38\.5/ },
  }),
  tool('csv-to-text-table', msg('CSV to Text Table'), msg('Draw CSV as an aligned plain-text table for terminals, emails and comments.'), ['ascii table', 'viewer', 'pretty'], {
    opts: [delimiterIn(), headerOpt()],
    run: async (input, o) => asciiTable(await readCsv(input, o)),
    view: async (el, output, o, { h, input }) => {
      if (typeof input === 'string' && input.length < 2_000_000) showTable(el, await readCsv(input, o), h);
    },
    example: { in: 'a,b\n1,22', out: '+---+----+\n| a | b  |\n+---+----+\n| 1 | 22 |\n+---+----+' },
  }),

  // ---- INI, .properties ---------------------------------------------------------------------
  convert('ini-to-json', msg('INI to JSON'), msg('Convert an INI configuration file into JSON.'), ['config', 'cfg'], (input, o) => readIni(input, o.types), asJson,
    [typesOpt(), indentOpt()], { in: '; c\nx=1\n[db]\nhost = "localhost"', out: '{\n  "x": 1,\n  "db": {\n    "host": "localhost"\n  }\n}' }),
  convert('properties-to-json', msg('.properties to JSON'), msg('Convert a Java .properties file into flat or nested JSON.'), ['java', 'spring'],
    (input, o) => (o.nested ? unflatten(readProperties(input)) : readProperties(input)), asJson,
    [{ id: 'nested', type: 'bool', label: msg('Nest dotted keys'), default: true }, indentOpt()],
    { in: '# c\na.b = caf\\u00e9 \\\n  bar\na.c:2', out: '{\n  "a": {\n    "b": "café bar",\n    "c": "2"\n  }\n}' }),
  convert('properties-to-yaml', msg('.properties to YAML'), msg('Convert a Java .properties file into nested YAML.'), ['java', 'spring', 'yml'],
    (input) => unflatten(readProperties(input)), asYaml, [yamlIndentOpt()], { in: 'server.port=8080\nserver.host=x', out: "server:\n  port: '8080'\n  host: x\n" }),

  // ---- tables back to data ------------------------------------------------------------------
  convert('markdown-table-to-json', msg('Markdown Table to JSON'), msg('Convert a Markdown table into a JSON array.'), ['md'], readMarkdownTable,
    (v, o) => toJson(records(v, o.types), o.indent), [typesOpt(), indentOpt()], { in: 'a | b\n--|--\n1 | x', match: /"a": 1,\s+"b": "x"/ }),
  convert('html-table-to-csv', msg('HTML Table to CSV'), msg('Extract a table from HTML source as CSV.'), ['scrape', 'extract', 'excel'], (input, o) => readHtmlTable(input, o.number),
    (v, o) => writeCsv(v, { delimiter: o.output, safe: o.safe }),
    [{ id: 'number', type: 'int', label: msg('Table number'), default: 1, min: 1, max: 1000 }, delimiterOut(), safeOpt()],
    { in: '<table><tr><th>a</th><th>b</th></tr><tr><td> 1 &amp; 2 </td><td><b>x</b></td></tr></table>', out: 'a,b\n1 & 2,x' }, { view: csvView }),
  convert('html-table-to-json', msg('HTML Table to JSON'), msg('Extract a table from HTML source as a JSON array.'), ['scrape', 'extract'], (input, o) => readHtmlTable(input, o.number),
    (v, o) => toJson(records(v, o.types), o.indent),
    [{ id: 'number', type: 'int', label: msg('Table number'), default: 1, min: 1, max: 1000 }, typesOpt(), indentOpt()],
    { in: '<table><tr><th>n</th></tr><tr><td>5</td></tr></table>', match: /"n": 5/ }),
  convert('sql-insert-to-json', msg('SQL INSERT to JSON'), msg('Read the rows out of SQL INSERT statements as JSON.'), ['database', 'dump', 'parse'], readSqlInserts, asJson, [indentOpt()],
    { in: "INSERT INTO t (a, `b`) VALUES (1, 'it''s'), (-2.5, NULL);", out: '[\n  {\n    "a": 1,\n    "b": "it\'s"\n  },\n  {\n    "a": -2.5,\n    "b": null\n  }\n]' }),
  convert('sql-insert-to-csv', msg('SQL INSERT to CSV'), msg('Read the rows out of SQL INSERT statements as CSV.'), ['database', 'dump', 'export'], readSqlInserts,
    (v, o) => writeCsv(valueTable(v, false), { delimiter: o.output, safe: o.safe }), [delimiterOut(), safeOpt()],
    { in: "insert into t (a,b) values (1,'x,y');", out: 'a,b\n1,"x,y"' }, { view: csvView }),
];
