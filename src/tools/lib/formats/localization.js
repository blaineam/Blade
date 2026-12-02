// App translation files: Apple .strings and .xcstrings, Android strings.xml and gettext .po.
import { t } from '../../../core/i18n.js';
import { ToolError, removeAll } from '../../../core/values.js';

const failAt = (source, index) => new ToolError(t('The file could not be read near line {line}.', { line: source.slice(0, index).split('\n').length }));

export const readJsonText = (text) => {
  try { return JSON.parse(String(text).replace(/^\ufeff/, '')); } catch (error) { throw new ToolError(t('This is not valid JSON: {error}', { error: error.message })); }
};

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const put = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
const stringMap = (data) => {
  if (!isObject(data) || Object.values(data).some((v) => typeof v !== 'string')) throw new ToolError(t('Provide a JSON object whose values are all text.'));
  return Object.entries(data);
};

// ---- Apple .strings --------------------------------------------------------

const unescapeApple = (s) => s.replace(/\\(?:[uU]([0-9a-fA-F]{4})|([\s\S]))/g, (_, hex, c) => (hex ? String.fromCharCode(parseInt(hex, 16)) : { n: '\n', t: '\t', r: '\r' }[c] ?? c));
const escapeApple = (s) => s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');

export function readAppleStrings(text) {
  const source = String(text).replace(/^\ufeff/, '');
  const space = /(?:\s|\/\*[\s\S]*?\*\/|\/\/[^\n]*)*/y;
  const item = /"((?:[^"\\]|\\[\s\S])*)"|([\w.$-]+)/y;
  let at = 0;
  const skip = () => { space.lastIndex = at; space.exec(source); at = space.lastIndex; };
  const take = () => {
    item.lastIndex = at;
    const m = item.exec(source);
    if (!m) throw failAt(source, at);
    at = item.lastIndex;
    return m[2] ?? unescapeApple(m[1]);
  };
  const expect = (c) => { skip(); if (source[at] !== c) throw failAt(source, at); at++; skip(); };
  const out = {};
  skip();
  while (at < source.length) {
    const key = take();
    skip();
    if (source[at] === ';') { put(out, key, key); at++; skip(); continue; }
    expect('=');
    put(out, key, take());
    expect(';');
  }
  if (!Object.keys(out).length) throw new ToolError(t('No strings were found.'));
  return out;
}

export const writeAppleStrings = (data) => `${stringMap(data).map(([k, v]) => `"${escapeApple(k)}" = "${escapeApple(v)}";`).join('\n')}\n`;

// ---- Android strings.xml ---------------------------------------------------

const XML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decodeXml = (s) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) => {
  if (e[0] !== '#') return XML_ENTITIES[e] ?? m;
  const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : m;
});

/** The text an app would show. Inline markup such as <b> is kept as written. */
function androidValue(inner) {
  const pieces = inner.split(/(<!\[CDATA\[[\s\S]*?\]\]>|<[^>]+>)/);
  let s = pieces.map((p, i) => (i % 2 ? (p.startsWith('<![CDATA[') ? p.slice(9, -3) : p) : decodeXml(p))).join('').trim();
  if (s.length > 1 && s.startsWith('"') && s.endsWith('"') && !s.endsWith('\\"')) s = s.slice(1, -1);
  return s.replace(/\\(?:u([0-9a-fA-F]{4})|([\s\S]))/g, (_, hex, c) => (hex ? String.fromCharCode(parseInt(hex, 16)) : { n: '\n', t: '\t' }[c] ?? c));
}

const nameOf = (attrs) => /(?:^|\s)name\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(attrs)?.slice(1).find((x) => x !== undefined);

export function readAndroidStrings(text) {
  const source = removeAll(text, /<!--[\s\S]*?-->/g);
  if (!/<resources[\s>]/.test(source)) throw new ToolError(t('This is not an Android strings.xml file.'));
  const out = {};
  const element = /<(string|string-array|plurals)(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/\1\s*>)/g;
  for (const m of source.matchAll(element)) {
    const name = nameOf(m[2] || '');
    if (name === undefined) continue;
    const body = m[3] || '';
    if (m[1] === 'string') put(out, name, androidValue(body));
    else {
      const items = [...body.matchAll(/<item(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/item\s*>)/g)];
      if (m[1] === 'string-array') put(out, name, items.map((i) => androidValue(i[2] || '')));
      else put(out, name, Object.fromEntries(items.map((i) => [/quantity\s*=\s*["'](\w+)["']/.exec(i[1] || '')?.[1] || 'other', androidValue(i[2] || '')])));
    }
  }
  if (!Object.keys(out).length) throw new ToolError(t('No strings were found.'));
  return out;
}

/** Everything is escaped, so text can never turn into markup. */
const androidText = (s) => {
  let out = String(s).replace(/\\/g, '\\\\').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/'/g, "\\'").replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t');
  if (/^[@?]/.test(out)) out = `\\${out}`;
  return /^ | $| {2}/.test(out) ? `"${out}"` : out;
};

export function writeAndroidStrings(data) {
  if (!isObject(data)) throw new ToolError(t('Provide a JSON object whose values are all text.'));
  const attribute = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const lines = Object.entries(data).map(([key, value]) => {
    const name = `name="${attribute(key)}"`;
    if (typeof value === 'string') return `    <string ${name}>${androidText(value)}</string>`;
    if (Array.isArray(value) && value.every((v) => typeof v === 'string')) return `    <string-array ${name}>\n${value.map((v) => `        <item>${androidText(v)}</item>`).join('\n')}\n    </string-array>`;
    if (isObject(value) && Object.entries(value).every(([q, v]) => /^(zero|one|two|few|many|other)$/.test(q) && typeof v === 'string')) {
      return `    <plurals ${name}>\n${Object.entries(value).map(([q, v]) => `        <item quantity="${q}">${androidText(v)}</item>`).join('\n')}\n    </plurals>`;
    }
    throw new ToolError(t('“{key}” must be text, a list of text, or plural forms.', { key: key.slice(0, 80) }));
  });
  return `<?xml version="1.0" encoding="utf-8"?>\n<resources>\n${lines.join('\n')}\n</resources>\n`;
}

// ---- gettext .po -----------------------------------------------------------

const unquotePo = (source, line, number) => {
  const m = /^"((?:[^"\\]|\\.)*)"\s*$/.exec(line);
  if (!m) throw new ToolError(t('The file could not be read near line {line}.', { line: number }));
  return m[1].replace(/\\([\s\S])/g, (_, c) => ({ n: '\n', t: '\t', r: '\r' }[c] ?? c));
};

/** [{context?, id, plural?, translation: string | string[], fuzzy?}] — the header entry is left out. */
export function readPo(text) {
  const entries = [];
  let entry = {};
  let field = null;
  const finish = () => {
    if (entry.id !== undefined && entry.id !== '') {
      const { forms, str, ...rest } = entry;
      entries.push({ ...rest, translation: forms ? forms.map((f) => f ?? '') : str ?? '' });
    }
    entry = {};
    field = null;
  };
  const lines = String(text).replace(/^\ufeff/, '').split(/\r?\n/);
  lines.forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return finish();
    if (line.startsWith('#')) {
      if (entry.str !== undefined || entry.forms) finish();
      if (/^#,.*\bfuzzy\b/.test(line)) entry.fuzzy = true;
      return;
    }
    const m = /^(msgctxt|msgid_plural|msgid|msgstr(?:\[(\d+)\])?)\s+(".*)$/.exec(line);
    if (m) {
      if ((m[1] === 'msgctxt' || m[1] === 'msgid') && (entry.str !== undefined || entry.forms)) finish();
      const value = unquotePo(text, m[3], i + 1);
      if (m[2] !== undefined) {
        const n = Number(m[2]);
        if (n > 20) throw new ToolError(t('The file could not be read near line {line}.', { line: i + 1 }));
        (entry.forms ||= [])[n] = value;
        field = ['forms', n];
      } else {
        const key = { msgctxt: 'context', msgid: 'id', msgid_plural: 'plural', msgstr: 'str' }[m[1]];
        entry[key] = value;
        field = [key];
      }
    } else if (line.startsWith('"') && field) {
      const value = unquotePo(text, line, i + 1);
      if (field[0] === 'forms') entry.forms[field[1]] += value;
      else entry[field[0]] += value;
    } else throw new ToolError(t('The file could not be read near line {line}.', { line: i + 1 }));
    return undefined;
  });
  finish();
  if (!entries.length) throw new ToolError(t('No strings were found.'));
  return entries;
}

const quotePo = (s) => `"${String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t').replace(/\r/g, '\\r')}"`;

export function writePo(data) {
  const entries = Array.isArray(data) ? data : stringMap(data).map(([id, translation]) => ({ id, translation }));
  const blocks = entries.map((e) => {
    if (!isObject(e) || typeof e.id !== 'string') throw new ToolError(t('Every entry needs a text “id”.'));
    const lines = [];
    if (e.fuzzy) lines.push('#, fuzzy');
    if (e.context !== undefined) lines.push(`msgctxt ${quotePo(e.context)}`);
    lines.push(`msgid ${quotePo(e.id)}`);
    if (e.plural !== undefined) {
      lines.push(`msgid_plural ${quotePo(e.plural)}`);
      [].concat(e.translation ?? ['', '']).forEach((v, i) => lines.push(`msgstr[${i}] ${quotePo(v)}`));
    } else lines.push(`msgstr ${quotePo(e.translation ?? '')}`);
    return lines.join('\n');
  });
  return `msgid ""\nmsgstr "Content-Type: text/plain; charset=UTF-8\\n"\n\n${blocks.join('\n\n')}\n`;
}

// ---- Xcode string catalogs ---------------------------------------------------

/** A table with one column per language. Plural and device variants get their own rows. */
export function readStringCatalog(text) {
  const catalog = readJsonText(text);
  if (!isObject(catalog?.strings)) throw new ToolError(t('This is not an Xcode string catalog (.xcstrings).'));
  const source = String(catalog.sourceLanguage || 'en');
  const languages = new Set([source]);
  const rows = [];
  for (const [key, entry] of Object.entries(catalog.strings)) {
    const variants = new Map();
    const set = (variant, language, value) => {
      if (!variants.has(variant)) variants.set(variant, Object.create(null));
      variants.get(variant)[language] = value;
    };
    const visit = (node, language, variant, depth) => {
      if (!isObject(node) || depth > 6) return;
      if (isObject(node.stringUnit)) set(variant, language, String(node.stringUnit.value ?? ''));
      for (const [kind, cases] of Object.entries(isObject(node.variations) ? node.variations : {})) {
        for (const [name, child] of Object.entries(isObject(cases) ? cases : {})) visit(child, language, `${variant}[${kind}:${name}]`, depth + 1);
      }
      for (const [name, child] of Object.entries(isObject(node.substitutions) ? node.substitutions : {})) visit(child, language, `${variant}[${name}]`, depth + 1);
    };
    for (const [language, node] of Object.entries(isObject(entry?.localizations) ? entry.localizations : {})) {
      languages.add(language);
      visit(node, language, '', 0);
    }
    if (!variants.size) variants.set('', Object.create(null));
    for (const [variant, values] of variants) rows.push({ key: key + variant, comment: String(entry?.comment ?? ''), values: { [source]: variant ? '' : key, ...values } });
  }
  if (languages.size > 200) throw new ToolError(t('The table has too many columns.'));
  const order = [source, ...[...languages].filter((l) => l !== source).sort()];
  return { header: ['key', 'comment', ...order], rows: rows.map((r) => [r.key, r.comment, ...order.map((l) => r.values[l] ?? '')]) };
}
