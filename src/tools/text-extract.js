// Text pack, part 3: regular expressions, extraction, comparison, counting and Markdown helpers.
import { t, msg } from '../core/i18n.js';
import { ToolError, removeAll } from '../core/values.js';
import {
  guard, splitLines, linesOf, unescapeText, escapeRegExp, compileRegex, chars, graphemes, width, pad, ignoreCaseOpt,
} from './text.js';

const MAX_MATCHES = 100_000;
const MAX_HIGHLIGHT = 100_000;

function allMatches(input, re) {
  const out = [];
  let total = 0;
  for (const m of input.matchAll(re)) {
    if (out.length >= MAX_MATCHES) throw new ToolError(t('There are more than {max} matches.', { max: MAX_MATCHES }));
    for (const part of m) total += part?.length || 0;
    guard(total);
    out.push(m);
  }
  return out;
}

const uniqueOpt = (def = true) => ({ id: 'unique', type: 'bool', label: msg('Remove duplicates'), default: def });
const sortOpt = { id: 'sort', type: 'bool', label: msg('Sort the result'), default: false };

function finishList(list, o, key = (s) => s) {
  let out = list;
  if (o.unique) {
    const seen = new Set();
    out = out.filter((v) => !seen.has(key(v)) && seen.add(key(v)));
  }
  if (o.sort) out = out.slice().sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  return out.join('\n');
}

const flagOpts = [
  ignoreCaseOpt(),
  { id: 'multiline', type: 'bool', label: msg('^ and $ match at every line'), default: true },
  { id: 'dotall', type: 'bool', label: msg('Dot matches line breaks'), default: false },
];
const flagsOf = (o) => `g${o.ignorecase ? 'i' : ''}${o.multiline ? 'm' : ''}${o.dotall ? 's' : ''}`;

// ---- extraction patterns -------------------------------------------------------

const MAIL_LOCAL = "A-Za-z0-9\\p{Script=Latin}._%+'\\-";
const MAIL_LABEL = '[A-Za-z0-9\\p{Script=Latin}](?:[A-Za-z0-9\\p{Script=Latin}\\-]{0,61}[A-Za-z0-9\\p{Script=Latin}])?';
// The lookbehind makes the scan start only at the beginning of a run, which keeps it linear.
const EMAIL = new RegExp(`(?<![${MAIL_LOCAL}])([${MAIL_LOCAL}]{1,64})@(?:${MAIL_LABEL}\\.){1,8}(?:xn--[A-Za-z0-9-]{2,59}|\\p{Script=Latin}{2,63})`, 'gu');

export const findEmails = (text) => Array.from(text.matchAll(EMAIL), (m) => m[0].replace(/^['.%+-]+/, ''))
  .filter((s) => !s.startsWith('@') && !/\.(png|jpe?g|gif|webp|avif|svg|css|js)$/i.test(s) && !/\.\.|\.@/.test(s));

const URL_PATTERN = /(?:\b(?:https?|ftps?|wss?):\/\/|(?<![\p{L}\p{N}@./_-])www\.)[^\s<>"'`\u3000-〿\uff00-･“”‘’«»]+/giu;

function trimUrl(url) {
  const closers = { ')': '(', ']': '[', '}': '{' };
  const balance = {};
  for (const c of url) {
    if (closers[c]) balance[c] = (balance[c] || 0) + 1;
    for (const [close, open] of Object.entries(closers)) if (c === open) balance[close] = (balance[close] || 0) - 1;
  }
  let end = url.length;
  while (end) {
    const c = url[end - 1];
    if (closers[c] && balance[c] > 0) balance[c]--;
    else if (!'.,;:!?*_~|\\'.includes(c)) break;
    end--;
  }
  return url.slice(0, end);
}

export const findUrls = (text) => Array.from(text.matchAll(URL_PATTERN), (m) => trimUrl(m[0]))
  .filter((u) => /^(?:www\.[^./]+\.|[a-z]+:\/\/[^/])/i.test(u));

export const isIPv4 = (s) => /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/.test(s);

export function isIPv6(s) {
  if (s.length > 45 || !s.includes(':') || s.includes(':::')) return false;
  const halves = s.split('::');
  if (halves.length > 2) return false;
  const groups = halves.flatMap((half) => (half ? half.split(':') : []));
  let size = 0;
  for (let i = 0; i < groups.length; i++) {
    if (/^[0-9a-f]{1,4}$/i.test(groups[i])) size += 1;
    else if (i === groups.length - 1 && isIPv4(groups[i]) && s.endsWith(groups[i])) size += 2;
    else return false;
  }
  return halves.length === 2 ? size > 0 && size < 8 : size === 8;
}

function findIps(text, version, cidr) {
  const found = [];
  const suffix = (end, max) => {
    const m = /^\/(\d{1,3})(?!\d)/.exec(text.slice(end, end + 5));
    return cidr && m && Number(m[1]) <= max ? m[0] : '';
  };
  if (version !== 'v6') {
    for (const m of text.matchAll(/(?<![\d.]|[A-Za-z_])(?:\d{1,3}\.){3}\d{1,3}(?![A-Za-z_\d]|\.\d)/g)) {
      // The tail of ::ffff:1.2.3.4 belongs to the IPv6 address.
      if (isIPv4(m[0]) && !(version === 'both' && /::[0-9a-f:]*:$|::$/i.test(text.slice(Math.max(0, m.index - 40), m.index)))) {
        found.push([m.index, m[0] + suffix(m.index + m[0].length, 32)]);
      }
    }
  }
  if (version !== 'v4') {
    for (const m of text.matchAll(/(?<![0-9A-Za-z_:.])[0-9A-Fa-f:][0-9A-Fa-f:.]{1,60}(?![0-9A-Za-z_])/g)) {
      const candidate = m[0].replace(/\.+$/, '').replace(/(?<!:):$/, '');
      if (isIPv6(candidate)) found.push([m.index, candidate + suffix(m.index + candidate.length, 128)]);
    }
  }
  return found.sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

const NUMBER = /(?:(?<![\p{L}\p{N}_.,)\]])[-−+])?(?:\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?|\d+(?:\.\d+)?|(?<![\d.])\.\d+)(?:[eE][-+]?\d+)?/gu;

function findNumbers(text, thousands) {
  const re = thousands ? NUMBER : new RegExp(NUMBER.source.replace('\\d{1,3}(?:,\\d{3})+(?!\\d)(?:\\.\\d+)?|', ''), 'gu');
  return Array.from(text.matchAll(re), (m) => m[0].replace(/,/g, '').replace('−', '-'));
}

const DATE_LIKE = /^(?:\d{4}[-./]\d{1,2}[-./]\d{1,2}|\d{1,2}[-./]\d{1,2}[-./](?:19|20)\d\d)(?:\s+\d{1,2})?$/;

export function findPhones(text) {
  const out = [];
  for (const m of text.matchAll(/(?<![\p{L}\p{N}_.,:/#$€£+-])(?:\+[ .-]?)?(?:\(\d{1,6}\)[ .-]?)?\d(?:(?:[ .\-]|[ ]?\([ ]?|\)[ .-]?)?\d){5,18}(?![\p{L}\p{N}_]|[.,:/]\d)/gu)) {
    const s = m[0];
    const digits = s.replace(/\D/g, '').length;
    if (digits < 7 || digits > 15) continue;
    if (DATE_LIKE.test(s) || isIPv4(s) || /^\d+\.\d+$/.test(s) || /^(?:19|20)\d\d\s*-\s*(?:19|20)\d\d$/.test(s)) continue;
    // A bare run of digits is more likely an ID than a phone number unless it is long enough.
    if (/^\d+$/.test(s) && (digits < 10 || digits > 11)) continue;
    out.push(s);
  }
  return out;
}

const MONTH = '(?:Jan(?:uary|\\.)?|Feb(?:ruary|\\.)?|Mar(?:ch|\\.)?|Apr(?:il|\\.)?|May|June?\\.?|July?\\.?|Aug(?:ust|\\.)?|Sep(?:t(?:ember|\\.)?|\\.)?|Oct(?:ober|\\.)?|Nov(?:ember|\\.)?|Dec(?:ember|\\.)?)';
const DATE = new RegExp([
  '(?<![\\d-])\\d{4}-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\\d|3[01])(?:[T ](?:[01]\\d|2[0-3]):[0-5]\\d(?::[0-5]\\d(?:\\.\\d+)?)?(?:Z|[+-]\\d\\d:?\\d\\d)?)?(?!\\d)',
  '(?<![\\d./-])\\d{1,2}([./-])\\d{1,2}\\1(?:\\d{4}|\\d{2})(?![\\d/-]|\\.\\d)',
  '(?<![\\d./-])\\d{4}([./])\\d{1,2}\\2\\d{1,2}(?![\\d/-]|\\.\\d)',
  `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH}(?![a-z]),?(?:\\s+\\d{4})?`,
  `\\b${MONTH}(?![a-z])\\s+\\d{1,2}(?:st|nd|rd|th)?(?!\\d)(?:,?\\s+\\d{4})?`,
  '\\d{4}年\\d{1,2}月\\d{1,2}日',
].join('|'), 'g');

function luhn(digits) {
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let d = Number(digits[digits.length - 1 - i]);
    if (i % 2) d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    sum += d;
  }
  return sum % 10 === 0;
}

// Common endings, so that "report.final" in prose is not taken for a domain.
const COMMON_TLDS = new Set('com org net edu gov mil int info biz io ai app dev co me tv cc xyz online site store shop blog cloud tech design agency studio news live pro name mobi asia museum health art page link wiki email digital media world life work today'.split(' '));
const FILE_ENDINGS = new Set('md py sh pl rs so ts ps ai pm am in to is it as at be do id'.split(' '));

function findDomains(text, bare) {
  const out = [];
  const host = (s) => s.replace(/^[a-z]+:\/\//i, '').split(/[/?#]/)[0].replace(/^[^@]*@/, '').replace(/:\d*$/, '').replace(/\.$/, '').toLowerCase();
  const rest = text.replace(URL_PATTERN, (u) => {
    const h = host(trimUrl(u));
    if (h.includes('.') && !isIPv4(h) && !h.startsWith('[')) out.push(h);
    return ' ';
  });
  for (const mail of findEmails(rest)) out.push(mail.split('@')[1].toLowerCase());
  if (bare) {
    for (const m of rest.replace(EMAIL, ' ').matchAll(/(?<![\p{L}\p{N}_@./\\-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.){1,8}([a-z]{2,24})(?![\p{L}\p{N}_-]|\.[\p{L}\p{N}])/giu)) {
      const tld = m[1].toLowerCase();
      if (COMMON_TLDS.has(tld) || (tld.length === 2 && !FILE_ENDINGS.has(tld) && /[a-z0-9-]{2,}\.[a-z]{2}$/i.test(m[0]))) out.push(m[0].toLowerCase());
    }
  }
  return out;
}

// ---- counting ------------------------------------------------------------------

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}]/u;
const WORD = /[\p{L}\p{N}\p{M}_]+(?:(?:['’\-.]|(?<=\p{N}),(?=\p{N}))[\p{L}\p{N}\p{M}_]+)*/gu;

export function wordsOf(text) {
  const found = text.match(WORD) || [];
  if (!CJK.test(text)) return found;
  const seg = new Intl.Segmenter(undefined, { granularity: 'word' });
  return found.flatMap((w) => (CJK.test(w) ? Array.from(seg.segment(w)).filter((s) => s.isWordLike).map((s) => s.segment) : [w]));
}

export function sentencesOf(text) {
  return text.split(/(?:\r?\n){2,}/).flatMap((block) => block
    .replace(/\b(Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|vs|etc|e\.g|i\.e)\./gi, '$1\u0000')
    .split(/(?<=[.!?…])["'”’)\]]*\s+|(?<=[。！？])/)
    .map((s) => s.replaceAll('\u0000', '.')))
    .filter((s) => /[\p{L}\p{N}]/u.test(s));
}

export function syllables(word) {
  let w = word.toLowerCase().normalize('NFD').replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;
  w = w.replace(/(?<=[^aeiouy])es$/, (m) => (/(?:[cgsxz]|ch|sh)es$/.test(w) ? m : ''))
    .replace(/(?<![td])ed$/, '')
    .replace(/(?<=[^aeiouyl]|[aeiouy]l)e$/, '')
    .replace(/^y/, '');
  let n = (w.match(/[aeiouy]+/g) || []).length;
  // Vowel pairs that are usually spoken as two syllables.
  n += (w.match(/(?<![tsc])ia(?!n$)|(?<![tscg])io|uo|(?<![qg])ua(?=[lt])|(?<=cr)ea(?=t)|(?<=sc)ie|[aeiouy](?=ing)|eo(?!u)|ism$/g) || []).length;
  return Math.max(1, n);
}

const duration = (words, perMinute) => {
  const seconds = Math.ceil((words / perMinute) * 60);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

export function statistics(text) {
  const words = wordsOf(text);
  const visible = graphemes(text.replace(/\r?\n/g, ''));
  const unique = new Set(words.map((w) => w.toLowerCase()));
  const letters = words.reduce((n, w) => n + chars(w).length, 0);
  return [
    [t('Characters'), graphemes(text.replace(/\r\n/g, '\n')).length],
    [t('Characters without spaces'), visible.filter((g) => g.trim()).length],
    [t('Words'), words.length],
    [t('Unique words'), unique.size],
    [t('Sentences'), sentencesOf(text).length],
    [t('Paragraphs'), text.split(/(?:\r?\n[ \t]*){2,}/).filter((p) => p.trim()).length],
    [t('Lines'), linesOf(text).length],
    [t('Bytes (UTF-8)'), new TextEncoder().encode(text).length],
    [t('Average word length'), words.length ? (letters / words.length).toFixed(1) : '0'],
    [t('Longest word'), words.reduce((best, w) => (chars(w).length > chars(best).length ? w : best), '') || '–'],
    [t('Reading time'), duration(words.length, 238)],
    [t('Speaking time'), duration(words.length, 150)],
  ];
}

export function readability(text) {
  const words = wordsOf(text).filter((w) => /\p{L}/u.test(w));
  const sentences = sentencesOf(text).length;
  if (!words.length || !sentences) return null;
  const counts = words.map(syllables);
  const total = counts.reduce((a, b) => a + b, 0);
  const complex = counts.filter((n) => n >= 3).length;
  const letters = words.join('').replace(/[^\p{L}\p{N}]/gu, '').length;
  const wps = words.length / sentences;
  const spw = total / words.length;
  return {
    ease: 206.835 - 1.015 * wps - 84.6 * spw,
    kincaid: 0.39 * wps + 11.8 * spw - 15.59,
    fog: 0.4 * (wps + (100 * complex) / words.length),
    smog: 1.043 * Math.sqrt((complex * 30) / sentences) + 3.1291,
    coleman: 0.0588 * ((letters / words.length) * 100) - 0.296 * ((sentences / words.length) * 100) - 15.8,
    ari: 4.71 * (letters / words.length) + 0.5 * wps - 21.43,
    words: words.length, sentences, syllables: total, complex, wps, spw,
  };
}

const STOPWORDS = new Set(('a about above after again against all am an and any are aren\'t as at be because been before being below between both but by can can\'t cannot could couldn\'t did didn\'t do does doesn\'t doing don\'t down during each few for from further had hadn\'t has hasn\'t have haven\'t having he her here hers herself him himself his how i i\'m i\'ve if in into is isn\'t it it\'s its itself just let\'s me more most my myself no nor not of off on once only or other our ours ourselves out over own same she should shouldn\'t so some such than that that\'s the their theirs them themselves then there these they this those through to too under until up us very was wasn\'t we were weren\'t what when where which while who whom why will with won\'t would wouldn\'t you you\'re you\'ve your yours yourself yourselves').split(' '));

function tally(items) {
  const counts = new Map();
  for (const item of items) counts.set(item, (counts.get(item) || 0) + 1);
  return [...counts].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
}

const limitOpt = { id: 'limit', type: 'int', label: msg('Show at most (0 = all)'), default: 0, min: 0, max: 100000 };
const frequencyTable = (rows, total, limit) => (limit ? rows.slice(0, limit) : rows)
  .map(([item, n]) => `${n}\t${((n / total) * 100).toFixed(1)}%\t${item}`).join('\n');

const visibleChar = (c) => ({ ' ': '␠', '\n': '␊', '\r': '␍', '\t': '␉' }[c]
  ?? (/[\p{C}\p{Z}]/u.test(c) ? `U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0')}` : c));

// ---- diff ------------------------------------------------------------------------

async function diffParts(a, b, o) {
  const diff = await import('diff');
  const options = { ignoreCase: o.ignorecase, ignoreWhitespace: o.ignorespace, timeout: 8000 };
  let parts;
  if (o.level === 'chars') {
    if (a.length + b.length > 200_000) throw new ToolError(t('These texts are too large to compare by character.'));
    parts = diff.diffChars(a, b, options);
  } else if (o.level === 'words') parts = o.ignorespace ? diff.diffWords(a, b, options) : diff.diffWordsWithSpace(a, b, options);
  else parts = diff.diffLines(a, b, { ...options, stripTrailingCr: true });
  if (!parts) throw new ToolError(t('These texts are too different to compare quickly.'));
  return { diff, parts };
}

const withNewline = (s) => (s && !s.endsWith('\n') ? `${s}\n` : s);

// ---- Markdown --------------------------------------------------------------------

async function parseTable(input, delimiter) {
  const m = await import('papaparse');
  const Papa = m.default || m;
  const text = input.replace(/^\ufeff/, '').replace(/^(?:[ \t]*\r?\n)+|(?:\r?\n[ \t]*)+$/g, '');
  const chosen = { auto: text.split('\n')[0].includes('\t') ? '\t' : '', tab: '\t', comma: ',', semicolon: ';', pipe: '|' }[delimiter];
  const rows = Papa.parse(text, { delimiter: chosen, skipEmptyLines: true }).data;
  const columns = rows.reduce((n, r) => Math.max(n, r.length), 0);
  if (rows.length * columns > 500_000) throw new ToolError(t('The result would be too large.'));
  return rows.map((r) => Array.from({ length: columns }, (_, i) => String(r[i] ?? '')));
}

const tableDelimiterOpt = {
  id: 'delimiter', type: 'select', label: msg('Delimiter'), default: 'auto',
  choices: [['auto', msg('Detect automatically')], ['tab', msg('Tab')], ['comma', msg('Comma')], ['semicolon', msg('Semicolon')], ['pipe', msg('Pipe')]],
};

const mdCell = (s) => s.trim().replace(/\r?\n/g, '<br>').replace(/(?<!\\)\|/g, '\\|');

export function markdownTable(rows, aligns, header = true, compact = false) {
  if (!rows.length) return '';
  let body = rows.map((r) => r.map(mdCell));
  if (!header) body = [body[0].map((_, i) => `${i + 1}`), ...body];
  const sizes = body[0].map((_, i) => (compact ? 3 : Math.min(200, body.reduce((n, r) => Math.max(n, width(r[i])), 3))));
  guard(body.length * sizes.reduce((n, s) => n + s + 3, 0));
  const line = (cells) => `| ${cells.join(' | ')} |`;
  const fit = (cell, i) => (compact ? cell : pad(cell, sizes[i], { right: 'left', center: 'both' }[aligns[i]] || 'right'));
  const rule = sizes.map((size, i) => {
    const a = aligns[i];
    if (a === 'center') return `:${'-'.repeat(size - 2)}:`;
    if (a === 'right') return `${'-'.repeat(size - 1)}:`;
    if (a === 'left') return `:${'-'.repeat(size - 1)}`;
    return '-'.repeat(size);
  });
  return [line(body[0].map(fit)), line(rule), ...body.slice(1).map((r) => line(r.map(fit)))].join('\n');
}

function splitMdRow(line) {
  const s = line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '');
  return s.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}

const isRule = (line) => /^\s*(?:\|\s*)?:?-+:?\s*(?:\|\s*(?::?-+:?\s*)?)*$/.test(line || '') && line.includes('|');

/** Pipe tables in a Markdown document, outside fenced code: [{from, to, rows, aligns}] */
function findTables(lines) {
  const out = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const mark = /^\s*(```+|~~~+)/.exec(lines[i])?.[1][0];
    if (mark) { fence = fence === mark ? null : fence || mark; continue; }
    if (fence || !lines[i].includes('|') || !isRule(lines[i + 1])) continue;
    const aligns = splitMdRow(lines[i + 1]).map((c) => (c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : 'none'));
    const rows = [splitMdRow(lines[i])];
    let j = i + 2;
    while (j < lines.length && lines[j].includes('|') && lines[j].trim()) rows.push(splitMdRow(lines[j++]));
    const columns = rows.reduce((n, r) => Math.max(n, r.length), aligns.length);
    if (rows.length * columns > 500_000) throw new ToolError(t('The result would be too large.'));
    out.push({ from: i, to: j, aligns, rows: rows.map((r) => Array.from({ length: columns }, (_, k) => r[k] ?? '')) });
    i = j - 1;
  }
  return out;
}

const headingText = (s) => removeAll(s
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1'), /<[^<>]*>/g)
  .replace(/`([^`]*)`/g, '$1')
  .replace(/(\*\*|__|~~)(?=\S)(.*?\S)\1/g, '$2')
  .replace(/(?<![\p{L}\p{N}\\])([*_])(?=\S)(.*?\S)\1(?![\p{L}\p{N}])/gu, '$2')
  .replace(/\\([\\`*_{}[\]()#+\-.!|])/g, '$1')
  .trim();

export const anchorOf = (text) => text.toLowerCase().replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '').replace(/ /g, '-');

function headingsOf(input) {
  const out = [];
  let fence = null;
  const lines = linesOf(input.replace(/^---\r?\n[\s\S]*?\r?\n---(?=\r?\n|$)/, ''));
  for (let i = 0; i < lines.length; i++) {
    const mark = /^\s{0,3}(```+|~~~+)/.exec(lines[i])?.[1];
    if (mark) {
      if (!fence) fence = mark;
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null;
      continue;
    }
    if (fence) continue;
    const atx = /^\s{0,3}(#{1,6})(?:[ \t]+(.*))?$/.exec(lines[i]);
    if (atx) out.push({ level: atx[1].length, text: headingText((atx[2] || '').replace(/(^|[ \t])#+[ \t]*$/, '')) });
    else if (/^\s{0,3}(=+|-+)\s*$/.test(lines[i + 1] || '') && lines[i].trim() && !/^\s*([-*+>|]|\d+[.)])/.test(lines[i]) && (i === 0 || !lines[i - 1].trim())) {
      out.push({ level: lines[i + 1].trim()[0] === '=' ? 1 : 2, text: headingText(lines[i]) });
      i++;
    }
  }
  return out;
}

export default [
  // ---- regular expressions ---------------------------------------------------
  {
    id: 'regex-tester', name: msg('Regex Tester'), cat: 'text', eachLine: false,
    desc: msg('Test a regular expression against your text and see every match, position and capture group highlighted.'),
    tags: ['regexp', 'regular expression', 'pattern debugger', 'match highlight'],
    opts: [{ id: 'pattern', type: 'text', label: msg('Regular expression'), default: '' }, ...flagOpts],
    run(input, o) {
      if (!o.pattern) return '';
      const found = allMatches(input, compileRegex(o.pattern, flagsOf(o)));
      const out = [t('Matches: {count}', { count: found.length })];
      let line = 1;
      let lineStart = 0;
      let at = 0;
      let size = 0;
      for (const [i, m] of found.slice(0, 1000).entries()) {
        for (; at < m.index; at++) if (input[at] === '\n') { line++; lineStart = at + 1; }
        const rows = [`#${i + 1}  ${line}:${m.index - lineStart + 1}  ${JSON.stringify(m[0])}`];
        for (let g = 1; g < m.length; g++) rows.push(`    $${g} = ${m[g] === undefined ? '—' : JSON.stringify(m[g])}`);
        for (const [name, value] of Object.entries(m.groups || {})) rows.push(`    $<${name}> = ${value === undefined ? '—' : JSON.stringify(value)}`);
        const block = rows.join('\n');
        guard((size += block.length));
        out.push(block);
      }
      if (found.length > 1000) out.push('…');
      return out.join('\n');
    },
    view(el, output, o, { h, input }) {
      if (!o.pattern || typeof input !== 'string' || !input || input.length > MAX_HIGHLIGHT) return;
      const re = compileRegex(o.pattern, flagsOf(o));
      const box = h('pre');
      box.style.setProperty('white-space', 'pre-wrap');
      box.style.setProperty('overflow-wrap', 'anywhere');
      let at = 0;
      let n = 0;
      for (const m of input.matchAll(re)) {
        if (!m[0]) continue;
        const mark = h('mark', m[0]);
        mark.style.setProperty('background', n++ % 2 ? 'color-mix(in srgb, var(--accent) 45%, transparent)' : 'color-mix(in srgb, var(--accent) 25%, transparent)');
        mark.style.setProperty('color', 'inherit');
        box.append(input.slice(at, m.index), mark);
        at = m.index + m[0].length;
        if (n >= 2000) break;
      }
      box.append(input.slice(at));
      el.append(h('div.box', box));
    },
    example: { in: 'a1 b22', opts: { pattern: '([a-z])(\\d+)' }, match: /#2 {2}1:4 {2}"b22"\n {4}\$1 = "b"\n {4}\$2 = "22"/ },
  },
  {
    id: 'regex-extract', name: msg('Regex Extract'), cat: 'text', eachLine: false,
    desc: msg('Pull every regular expression match or capture group out of text, one per line or by your own template.'),
    tags: ['grep -o', 'capture groups', 'scrape', 'parse text'],
    opts: [
      { id: 'pattern', type: 'text', label: msg('Regular expression'), default: '' },
      { id: 'template', type: 'text', label: msg('Output template'), default: '', help: msg('Use $1, $<name> or $& for the whole match. Empty gives the first group, or the whole match.') },
      ...flagOpts,
      uniqueOpt(false),
      sortOpt,
    ],
    run(input, o) {
      if (!o.pattern) return '';
      const template = unescapeText(o.template);
      let size = 0;
      const found = allMatches(input, compileRegex(o.pattern, flagsOf(o))).map((m) => {
        if (!template) return m.length > 1 ? m.slice(1).map((g) => g ?? '').join('\t') : m[0];
        return template.replace(/\$(\$|&|\d{1,2}|<([^>]+)>)/g, (all, key, name) => {
          const value = key === '$' ? '$' : key === '&' ? m[0] : name !== undefined ? m.groups?.[name] ?? '' : Number(key) < m.length ? m[Number(key)] ?? '' : all;
          guard((size += value.length));
          return value;
        });
      });
      guard(found.length * template.length);
      return finishList(found, o);
    },
    example: { in: 'id=12; id=7', opts: { pattern: 'id=(\\d+)', template: 'user-$1' }, out: 'user-12\nuser-7' },
  },
  {
    id: 'escape-regex', name: msg('Escape Text for Regex'), cat: 'text',
    desc: msg('Backslash-escape special characters so text can be searched for literally in a regular expression.'),
    tags: ['regexp escape', 'literal', 'quote meta'],
    run: (input) => escapeRegExp(input),
    example: { in: 'price (USD): $4.99?', out: 'price \\(USD\\): \\$4\\.99\\?' },
  },
  {
    id: 'extract-between', name: msg('Extract Text Between Markers'), cat: 'text', eachLine: false,
    desc: msg('Collect everything that sits between a start marker and an end marker.'),
    tags: ['between two strings', 'quoted strings', 'tags content', 'substring'],
    opts: [
      { id: 'start', type: 'text', label: msg('Start marker'), default: '"' },
      { id: 'end', type: 'text', label: msg('End marker'), default: '"' },
      { id: 'include', type: 'bool', label: msg('Include the markers'), default: false },
      uniqueOpt(false),
    ],
    run(input, o) {
      const start = unescapeText(o.start);
      const end = unescapeText(o.end);
      if (!start || !end) throw new ToolError(t('Enter both markers.'));
      const out = [];
      let at = 0;
      for (;;) {
        const a = input.indexOf(start, at);
        if (a < 0) break;
        const b = input.indexOf(end, a + start.length);
        if (b < 0) break;
        out.push(o.include ? input.slice(a, b + end.length) : input.slice(a + start.length, b));
        at = b + end.length;
        if (out.length > MAX_MATCHES) throw new ToolError(t('There are more than {max} matches.', { max: MAX_MATCHES }));
      }
      return finishList(out, o);
    },
    example: { in: 'say "yes" or "no"', out: 'yes\nno' },
  },

  // ---- extraction ------------------------------------------------------------
  {
    id: 'extract-emails', name: msg('Extract Email Addresses'), cat: 'text', eachLine: false,
    desc: msg('Find every email address in any text, one per line.'),
    tags: ['email extractor', 'harvest', 'find emails', 'address list'],
    opts: [uniqueOpt(), sortOpt, { id: 'lowercase', type: 'bool', label: msg('Lowercase the result'), default: false }],
    run: (input, o) => finishList(findEmails(input).map((e) => (o.lowercase ? e.toLowerCase() : e)), o, (s) => s.toLowerCase()),
    example: { in: 'Ping Ada <ada@example.com> or mailto:bob+x@mail.example.co.uk. Again: ADA@example.com', out: 'ada@example.com\nbob+x@mail.example.co.uk' },
  },
  {
    id: 'extract-urls', name: msg('Extract URLs'), cat: 'text', eachLine: false,
    desc: msg('Find every web address in text, HTML or logs.'),
    tags: ['link extractor', 'find links', 'href'],
    opts: [uniqueOpt(), sortOpt],
    run: (input, o) => finishList(findUrls(input), o),
    example: { in: 'See https://example.com/a_(b), and <a href="http://x.test/?q=1&r=2">x</a> or www.example.org.', out: 'https://example.com/a_(b)\nhttp://x.test/?q=1&r=2\nwww.example.org' },
  },
  {
    id: 'extract-domains', name: msg('Extract Domain Names'), cat: 'text', eachLine: false,
    desc: msg('List the domain names found in links, email addresses and plain text.'),
    tags: ['hostname', 'url to domain', 'email domains'],
    opts: [uniqueOpt(), sortOpt, { id: 'bare', type: 'bool', label: msg('Include domains written without a link'), default: true }],
    run: (input, o) => finishList(findDomains(input, o.bare), o),
    example: { in: 'https://www.Example.com:8080/x bob@mail.test.org visit example.net, open notes.md', out: 'www.example.com\nmail.test.org\nexample.net' },
  },
  {
    id: 'extract-ips', name: msg('Extract IP Addresses'), cat: 'text', eachLine: false,
    desc: msg('Find valid IPv4 and IPv6 addresses in logs and configuration files.'),
    tags: ['ip extractor', 'ipv4', 'ipv6', 'log analysis', 'cidr'],
    opts: [
      { id: 'version', type: 'select', label: msg('Address type'), default: 'both', choices: [['both', msg('Both')], ['v4', 'IPv4'], ['v6', 'IPv6']] },
      { id: 'cidr', type: 'bool', label: msg('Keep /prefix lengths'), default: true },
      uniqueOpt(),
      sortOpt,
    ],
    run: (input, o) => finishList(findIps(input, o.version, o.cidr), o, (s) => s.toLowerCase()),
    example: { in: 'from 10.0.0.1:443 via 2001:db8::1 and 192.168.1.0/24 at 12:30:45, not 999.1.1.1 or 1.2.3.4.5', out: '10.0.0.1\n2001:db8::1\n192.168.1.0/24' },
  },
  {
    id: 'extract-numbers', name: msg('Extract Numbers'), cat: 'text', eachLine: false,
    desc: msg('Pull all numbers out of text, or total and summarize them.'),
    tags: ['sum numbers in text', 'add up', 'digits', 'average'],
    opts: [
      { id: 'output', type: 'select', label: msg('Output'), default: 'list', choices: [['list', msg('List')], ['sum', msg('Sum')], ['stats', msg('Summary')]] },
      { id: 'thousands', type: 'bool', label: msg('Read commas as thousands separators'), default: true },
    ],
    run(input, o) {
      const found = findNumbers(input, o.thousands);
      if (o.output === 'list') return found.join('\n');
      const values = found.map(Number);
      const round = (n) => String(Number(n.toPrecision(15)));
      const sum = values.reduce((a, b) => a + b, 0);
      if (o.output === 'sum') return round(sum);
      if (!values.length) return `${t('Count')}: 0`;
      const sorted = values.slice().sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const median = sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
      return [[t('Count'), values.length], [t('Sum'), round(sum)], [t('Average'), round(sum / values.length)],
        [t('Median'), round(median)], [t('Minimum'), round(sorted[0])], [t('Maximum'), round(sorted.at(-1))]]
        .map(([k, v]) => `${k}: ${v}`).join('\n');
    },
    example: { in: 'Paid $1,200.50 then -3 and 2.5 on item-7', opts: { output: 'sum' }, out: '1207' },
  },
  {
    id: 'extract-hashtags', name: msg('Extract Hashtags and Mentions'), cat: 'text', eachLine: false,
    desc: msg('Collect the #hashtags or @mentions from posts and captions.'),
    tags: ['hashtag extractor', 'social media', 'handles', 'cashtag'],
    opts: [
      { id: 'kind', type: 'select', label: msg('Find'), default: 'hashtags', choices: [['hashtags', msg('Hashtags')], ['mentions', msg('Mentions')], ['cashtags', msg('Cashtags')]] },
      uniqueOpt(),
      sortOpt,
    ],
    run(input, o) {
      const re = {
        hashtags: /(?<![\p{L}\p{N}\p{M}_&/#])[#＃](?=[\p{N}_]*[\p{L}\p{M}])[\p{L}\p{N}\p{M}_]+/gu,
        mentions: /(?<![\p{L}\p{N}_.@/])@(?:[A-Za-z0-9_](?:[A-Za-z0-9_.-]*[A-Za-z0-9_])?)(?![@])/gu,
        cashtags: /(?<![\p{L}\p{N}_$])\$[A-Za-z]{1,6}(?:\.[A-Za-z]{1,2})?(?![\p{L}\p{N}_])/gu,
      }[o.kind];
      // Links carry fragments that look like hashtags.
      return finishList(input.replace(URL_PATTERN, ' ').match(re) || [], o, (s) => s.toLowerCase());
    },
    example: { in: 'Loving #Blade #tools2 not#this #123 https://x.test/#frag #blade', out: '#Blade\n#tools2' },
  },
  {
    id: 'extract-phone-numbers', name: msg('Extract Phone Numbers'), cat: 'text', eachLine: false,
    desc: msg('Find strings that look like phone numbers in common international formats.'),
    tags: ['phone extractor', 'telephone', 'contact list'],
    opts: [uniqueOpt(), { id: 'digits', type: 'bool', label: msg('Digits only (keep the leading +)'), default: false }],
    run: (input, o) => finishList(findPhones(input).map((p) => (o.digits ? p.replace(/(?!^\+)\D/g, '') : p)), o, (s) => s.replace(/\D/g, '')),
    example: { in: 'Call +1 (415) 555-0132 or 020 7946 0958. Date 2026-03-09, v 3.14159265', out: '+1 (415) 555-0132\n020 7946 0958' },
  },
  {
    id: 'extract-dates', name: msg('Extract Dates'), cat: 'text', eachLine: false,
    desc: msg('Find dates written as numbers or with English month names.'),
    tags: ['date finder', 'iso date', 'timeline'],
    opts: [uniqueOpt(false), sortOpt],
    run: (input, o) => finishList(input.match(DATE) || [], o),
    example: { in: 'Due 2026-03-09, met on 5 March 2025 and March 7th, 2026; also 12/31/2026.', out: '2026-03-09\n5 March 2025\nMarch 7th, 2026\n12/31/2026' },
  },
  {
    id: 'redact-text', name: msg('Redact Personal Data'), cat: 'text', eachLine: false,
    desc: msg('Mask emails, phone numbers, IP addresses, card numbers and links before you share logs or text.'),
    tags: ['anonymize', 'censor', 'pii', 'mask', 'sanitize logs', 'privacy'],
    opts: [
      { id: 'emails', type: 'bool', label: msg('Email addresses'), default: true },
      { id: 'phones', type: 'bool', label: msg('Phone numbers'), default: true },
      { id: 'ips', type: 'bool', label: msg('IP addresses'), default: true },
      { id: 'cards', type: 'bool', label: msg('Card numbers'), default: true },
      { id: 'urls', type: 'bool', label: msg('Links'), default: false },
      { id: 'words', type: 'text', label: msg('Also redact these words (comma separated)'), default: '' },
      { id: 'style', type: 'select', label: msg('Replace with'), default: 'label', choices: [['label', msg('A label')], ['mask', msg('Asterisks')]] },
    ],
    run(input, o) {
      let out = input;
      let size = input.length;
      const hide = (value, label) => {
        const text = o.style === 'mask' ? value.replace(/[\p{L}\p{N}]/gu, '*') : `[${label}]`;
        guard((size += text.length));
        return text;
      };
      const replaceFound = (list, label) => {
        const all = [...new Set(list)].sort((a, b) => b.length - a.length);
        if (!all.length) return;
        if (all.length > 5000) throw new ToolError(t('There are more than {max} matches.', { max: 5000 }));
        out = out.replace(new RegExp(all.map(escapeRegExp).join('|'), 'g'), (m) => hide(m, label));
      };
      if (o.urls) out = out.replace(URL_PATTERN, (m) => { const u = trimUrl(m); return hide(u, 'URL') + m.slice(u.length); });
      if (o.emails) replaceFound(findEmails(out), 'EMAIL');
      if (o.cards) {
        out = out.replace(/(?<![\d-])(?:\d[ -]?){12,18}\d(?![\d-])/g, (m) => (luhn(m.replace(/\D/g, '')) ? hide(m, 'CARD') : m));
      }
      if (o.ips) replaceFound(findIps(out, 'both', false), 'IP');
      if (o.phones) replaceFound(findPhones(out), 'PHONE');
      const words = o.words.split(',').map((w) => w.trim()).filter(Boolean).slice(0, 500);
      if (words.length) {
        out = out.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${words.map(escapeRegExp).join('|')})(?![\\p{L}\\p{N}])`, 'giu'), (m) => hide(m, 'REDACTED'));
      }
      return out;
    },
    example: { in: 'ada@example.com from 10.0.0.1 paid with 4111 1111 1111 1111, call +44 20 7946 0958', out: '[EMAIL] from [IP] paid with [CARD], call [PHONE]' },
  },

  // ---- compare ---------------------------------------------------------------
  {
    id: 'diff-text', name: msg('Compare Text (Diff)'), cat: 'text', eachLine: false,
    desc: msg('See what changed between two texts, with a coloured view and unified patch output.'),
    tags: ['difference checker', 'compare two texts', 'patch', 'changes', 'unified diff'],
    opts: [
      { id: 'other', type: 'textarea', label: msg('Second text'), default: '', placeholder: msg('Paste the changed version here') },
      { id: 'format', type: 'select', label: msg('Format'), default: 'unified', choices: [['unified', msg('Unified patch')], ['inline', msg('Inline [-removed-] {+added+}')], ['changes', msg('Changed parts only')]] },
      { id: 'level', type: 'select', label: msg('Compare by'), default: 'lines', choices: [['lines', msg('Lines')], ['words', msg('Words')], ['chars', msg('Characters')]] },
      ignoreCaseOpt(),
      { id: 'ignorespace', type: 'bool', label: msg('Ignore whitespace'), default: false },
      { id: 'context', type: 'int', label: msg('Context lines in patches'), default: 3, min: 0, max: 1000 },
    ],
    async run(input, o) {
      const a = withNewline(input);
      const b = withNewline(o.other);
      const { diff, parts } = await diffParts(a, b, o);
      if (!parts.some((p) => p.added || p.removed)) return t('The texts are identical.');
      if (o.format === 'unified') {
        const patch = diff.createTwoFilesPatch('a', 'b', a, b, undefined, undefined, {
          context: o.context, ignoreWhitespace: o.ignorespace, ignoreCase: o.ignorecase, stripTrailingCr: true, timeout: 8000,
          headerOptions: diff.FILE_HEADERS_ONLY,
        });
        if (!patch) throw new ToolError(t('These texts are too different to compare quickly.'));
        return patch;
      }
      if (o.format === 'changes') {
        return parts.filter((p) => p.added || p.removed)
          .flatMap((p) => p.value.replace(/\n$/, '').split('\n').map((l) => `${p.added ? '+' : '-'} ${l}`)).join('\n');
      }
      return parts.map((p) => {
        if (!p.added && !p.removed) return p.value;
        const [open, close] = p.added ? ['{+', '+}'] : ['[-', '-]'];
        const body = p.value.replace(/\n$/, '');
        return open + body + close + (p.value.endsWith('\n') ? '\n' : '');
      }).join('').replace(/\n$/, '');
    },
    async view(el, output, o, { h, input }) {
      if (typeof input !== 'string') return;
      const a = withNewline(input);
      const b = withNewline(o.other);
      if (a.length + b.length > MAX_HIGHLIGHT * 2) return;
      const { parts } = await diffParts(a, b, o);
      if (!parts.some((p) => p.added || p.removed)) {
        el.append(h('div.status.ok', t('The texts are identical.')));
        return;
      }
      const box = h('pre');
      box.style.setProperty('white-space', 'pre-wrap');
      box.style.setProperty('overflow-wrap', 'anywhere');
      for (const part of parts) {
        const tag = part.added ? 'ins' : part.removed ? 'del' : 'span';
        const node = h(tag, part.value);
        if (tag !== 'span') {
          const color = part.added ? 'var(--ok)' : 'var(--danger)';
          node.style.setProperty('background', `color-mix(in srgb, ${color} 22%, transparent)`);
          node.style.setProperty('text-decoration', part.added ? 'none' : 'line-through');
        }
        box.append(node);
      }
      el.append(h('div.box', box));
    },
    example: { in: 'one\ntwo\nthree', opts: { other: 'one\n2\nthree', format: 'changes' }, out: '- two\n+ 2' },
  },

  // ---- counting ----------------------------------------------------------------
  {
    id: 'text-stats', name: msg('Word and Character Counter'), cat: 'text', eachLine: false,
    desc: msg('Count words, characters, sentences, paragraphs and lines, with reading and speaking time.'),
    tags: ['word count', 'character count', 'letter counter', 'text statistics', 'reading time'],
    run: (input) => statistics(input).map(([label, value]) => `${label}: ${value}`).join('\n'),
    view(el, output, o, { h, input }) {
      if (typeof input !== 'string' || !input) return;
      el.append(h('div.stats-grid', statistics(input).map(([label, value]) => h('div.stat', h('strong', String(value)), h('span', label)))));
    },
    example: { in: 'Hello world. It’s a well-known test!\n\nBye.', match: /Words: 7\nUnique words: 7\nSentences: 3\nParagraphs: 2\nLines: 3/ },
  },
  {
    id: 'readability-score', name: msg('Readability Score'), cat: 'text', eachLine: false,
    desc: msg('Grade English text with Flesch, Flesch-Kincaid, Gunning Fog, SMOG, Coleman-Liau and ARI scores.'),
    tags: ['flesch', 'reading level', 'grade level', 'plain language', 'fog index'],
    run(input) {
      const r = readability(input);
      if (!r) return '';
      const n = (x) => x.toFixed(1);
      return [
        `${t('Flesch reading ease (higher is easier)')}: ${n(r.ease)}`,
        `Flesch-Kincaid: ${n(r.kincaid)}`,
        `Gunning Fog: ${n(r.fog)}`,
        `SMOG: ${n(r.smog)}`,
        `Coleman-Liau: ${n(r.coleman)}`,
        `ARI: ${n(r.ari)}`,
        `${t('Words per sentence')}: ${n(r.wps)}`,
        `${t('Syllables per word (estimated)')}: ${r.spw.toFixed(2)}`,
        `${t('Words with three or more syllables')}: ${r.complex}`,
      ].join('\n');
    },
    example: { in: 'The cat sat on the mat. The dog ran to the park.', match: /ease \(higher is easier\): 11[0-9]\.\d\n/ },
  },
  {
    id: 'word-frequency', name: msg('Word Frequency Counter'), cat: 'text', eachLine: false,
    desc: msg('Rank words or phrases by how often they appear, with percentages, for keyword density checks.'),
    tags: ['keyword density', 'most common words', 'ngram', 'phrase frequency', 'concordance'],
    opts: [
      { id: 'size', type: 'int', label: msg('Words per phrase'), default: 1, min: 1, max: 8 },
      { id: 'stopwords', type: 'bool', label: msg('Skip common English words'), default: false },
      ignoreCaseOpt(true),
      { id: 'min', type: 'int', label: msg('Minimum count'), default: 1, min: 1, max: 1_000_000 },
      limitOpt,
    ],
    run(input, o) {
      // Phrases never run across sentence or line boundaries.
      const blocks = o.size > 1 ? input.split(/[.!?;。！？](?=\s|$)|\n/) : [input];
      const grams = [];
      for (const block of blocks) {
        const words = wordsOf(block).map((w) => (o.ignorecase ? w.toLowerCase() : w));
        for (let i = 0; i + o.size <= words.length; i++) {
          const slice = words.slice(i, i + o.size);
          if (o.stopwords) {
            const common = slice.map((w) => STOPWORDS.has(w.toLowerCase().replace(/’/g, "'")));
            if (o.size === 1 ? common[0] : common[0] || common.at(-1)) continue;
          }
          grams.push(slice.join(' '));
        }
      }
      return frequencyTable(tally(grams).filter((r) => r[1] >= o.min), grams.length, o.limit);
    },
    example: { in: 'to be or not to be', opts: { limit: 2 }, out: '2\t33.3%\tbe\n2\t33.3%\tto' },
  },
  {
    id: 'character-frequency', name: msg('Character Frequency Counter'), cat: 'text', eachLine: false,
    desc: msg('Count how often every letter, digit or symbol occurs.'),
    tags: ['letter frequency', 'frequency analysis', 'cipher', 'histogram'],
    opts: [
      { id: 'only', type: 'select', label: msg('Count'), default: 'visible', choices: [['visible', msg('All except whitespace')], ['letters', msg('Letters only')], ['all', msg('Everything')]] },
      ignoreCaseOpt(),
      limitOpt,
    ],
    run(input, o) {
      let list = graphemes(o.ignorecase ? input.toLowerCase() : input);
      if (o.only === 'visible') list = list.filter((c) => c.trim());
      if (o.only === 'letters') list = list.filter((c) => /^\p{L}/u.test(c));
      return frequencyTable(tally(list).map(([c, n]) => [visibleChar(c), n]), list.length, o.limit);
    },
    example: { in: 'aab c', out: '2\t50.0%\ta\n1\t25.0%\tb\n1\t25.0%\tc' },
  },
  {
    id: 'count-occurrences', name: msg('Count Keyword Occurrences'), cat: 'text', eachLine: false,
    desc: msg('Count how many times each of your keywords or phrases appears in a text.'),
    tags: ['keyword counter', 'term count', 'search count', 'seo keywords'],
    opts: [
      { id: 'terms', type: 'textarea', label: msg('Keywords'), default: '', placeholder: msg('One item per line') },
      ignoreCaseOpt(true),
      { id: 'word', type: 'bool', label: msg('Whole words only'), default: true },
    ],
    run(input, o) {
      const terms = linesOf(o.terms).map((s) => s.trim()).filter(Boolean);
      if (terms.length > 200 || terms.length * input.length > 100_000_000) throw new ToolError(t('The result would be too large.'));
      return terms.map((term) => {
        let source = escapeRegExp(term);
        if (o.word) source = `(?<![\\p{L}\\p{M}\\p{N}_])${source}(?![\\p{L}\\p{M}\\p{N}_])`;
        let n = 0;
        for (const _ of input.matchAll(new RegExp(source, o.ignorecase ? 'giu' : 'gu'))) n++;
        return `${n}\t${term}`;
      }).join('\n');
    },
    example: { in: 'Tea, teapot and TEA time', opts: { terms: 'tea\ntime\ncoffee' }, out: '2\ttea\n1\ttime\n0\tcoffee' },
  },
  {
    id: 'remove-duplicate-words', name: msg('Remove Duplicate Words'), cat: 'text',
    desc: msg('Delete doubled words such as “the the”, or keep only the first use of every word.'),
    tags: ['repeated words', 'double word', 'unique words'],
    opts: [
      { id: 'mode', type: 'select', label: msg('Remove'), default: 'adjacent', choices: [['adjacent', msg('Words repeated back to back')], ['all', msg('Every later repeat')]] },
      ignoreCaseOpt(true),
    ],
    run(input, o) {
      const fold = (w) => (o.ignorecase ? w.toLowerCase() : w);
      if (o.mode === 'adjacent') {
        return input.replace(new RegExp(`(?<![\\p{L}\\p{M}\\p{N}'’-])([\\p{L}\\p{M}\\p{N}'’-]+)(?:[ \\t]+\\1(?![\\p{L}\\p{M}\\p{N}'’-]))+`, o.ignorecase ? 'giu' : 'gu'), '$1');
      }
      const seen = new Set();
      return splitLines(input).join(linesOf(input).map((line) => line.split(/[ \t]+/).filter((token) => {
        const word = fold(token.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''));
        if (!word) return true;
        return !seen.has(word) && seen.add(word);
      }).join(' ')));
    },
    example: { in: 'This is is a test test, the The end', out: 'This is a test, the end' },
  },

  // ---- Markdown helpers --------------------------------------------------------
  {
    id: 'markdown-table', name: msg('Markdown Table Generator'), cat: 'text', eachLine: false,
    desc: msg('Paste spreadsheet cells, TSV or CSV and get a neatly aligned Markdown table.'),
    tags: ['tsv to markdown', 'csv to markdown', 'excel to markdown', 'table maker'],
    placeholder: msg('Paste cells from a spreadsheet, or CSV'),
    opts: [
      tableDelimiterOpt,
      { id: 'header', type: 'bool', label: msg('First row is the header'), default: true },
      { id: 'align', type: 'select', label: msg('Alignment'), default: 'none', choices: [['none', msg('Default')], ['left', msg('Left')], ['center', msg('Center')], ['right', msg('Right')]] },
      { id: 'compact', type: 'bool', label: msg('Compact (no padding)'), default: false },
    ],
    async run(input, o) {
      const rows = await parseTable(input, o.delimiter);
      return markdownTable(rows, (rows[0] || []).map(() => o.align), o.header, o.compact);
    },
    example: { in: 'Name\tQty\nA|B\t10', out: '| Name | Qty |\n| ---- | --- |\n| A\\|B | 10  |' },
  },
  {
    id: 'markdown-table-format', name: msg('Markdown Table Formatter'), cat: 'text', eachLine: false,
    desc: msg('Realign the pipes in every table of a Markdown document.'),
    tags: ['prettify table', 'align pipes'],
    run(input) {
      const { lines, join } = splitLines(input);
      const out = [];
      let at = 0;
      for (const table of findTables(lines)) {
        out.push(...lines.slice(at, table.from));
        const indent = /^[ \t]*/.exec(lines[table.from])[0];
        out.push(...markdownTable(table.rows, table.aligns).split('\n').map((l) => indent + l));
        at = table.to;
      }
      return join(out.concat(lines.slice(at)));
    },
    example: { in: '|a|long header|\n|:--|--:|\n|value|1|', out: '| a     | long header |\n| :---- | ----------: |\n| value |           1 |' },
  },
  {
    id: 'markdown-table-to-csv', name: msg('Markdown Table to CSV'), cat: 'text', eachLine: false,
    desc: msg('Convert a Markdown table back into CSV or tab-separated cells for a spreadsheet.'),
    tags: ['markdown to tsv', 'table export'],
    opts: [{ id: 'delimiter', type: 'select', label: msg('Delimiter'), default: 'comma', choices: [['comma', msg('Comma')], ['tab', msg('Tab')], ['semicolon', msg('Semicolon')]] }],
    run(input, o) {
      if (!input.trim()) return '';
      const tables = findTables(linesOf(input));
      if (!tables.length) throw new ToolError(t('No Markdown table was found.'));
      const d = { comma: ',', tab: '\t', semicolon: ';' }[o.delimiter];
      const cell = (c) => (c.includes(d) || /["\r\n]/.test(c) ? `"${c.replace(/"/g, '""')}"` : c);
      return tables.map((table) => table.rows.map((r) => r.map(cell).join(d)).join('\n')).join('\n\n');
    },
    example: { in: '| a | b |\n|---|---|\n| 1, 2 | x \\| y |', out: 'a,b\n"1, 2",x | y' },
  },
  {
    id: 'ascii-table', name: msg('ASCII Table Generator'), cat: 'text', eachLine: false,
    desc: msg('Draw a plain-text table with box lines from CSV or spreadsheet cells, for code comments and terminals.'),
    tags: ['box drawing', 'text table', 'unicode table'],
    placeholder: msg('Paste cells from a spreadsheet, or CSV'),
    opts: [
      tableDelimiterOpt,
      { id: 'style', type: 'select', label: msg('Style'), default: 'ascii', choices: [['ascii', 'ASCII'], ['light', msg('Light lines')], ['double', msg('Double lines')], ['rounded', msg('Rounded')]] },
      { id: 'header', type: 'bool', label: msg('First row is the header'), default: true },
    ],
    async run(input, o) {
      const rows = (await parseTable(input, o.delimiter)).map((r) => r.map((c) => c.replace(/\s+/g, ' ').trim()));
      if (!rows.length) return '';
      const [dash, wall, ...joints] = {
        ascii: ['-', '|', '+++', '+++', '+++'], light: ['─', '│', '┌┬┐', '├┼┤', '└┴┘'],
        double: ['═', '║', '╔╦╗', '╠╬╣', '╚╩╝'], rounded: ['─', '│', '╭┬╮', '├┼┤', '╰┴╯'],
      }[o.style];
      const sizes = rows[0].map((_, i) => rows.reduce((n, r) => Math.max(n, width(r[i])), 0));
      guard((rows.length + 3) * sizes.reduce((n, s) => n + s + 3, 0));
      const [top, middle, bottom] = joints.map(([l, m, r]) => l + sizes.map((s) => dash.repeat(s + 2)).join(m) + r);
      const line = (r) => `${wall} ${r.map((c, i) => pad(c, sizes[i])).join(` ${wall} `)} ${wall}`;
      const body = rows.map(line);
      if (o.header && body.length > 1) body.splice(1, 0, middle);
      return [top, ...body, bottom].join('\n');
    },
    example: { in: 'id,name\n1,Ada', out: '+----+------+\n| id | name |\n+----+------+\n| 1  | Ada  |\n+----+------+' },
  },
  {
    id: 'markdown-toc', name: msg('Markdown Table of Contents'), cat: 'text', eachLine: false,
    desc: msg('Build a linked table of contents from the headings in a Markdown document.'),
    tags: ['toc generator', 'readme contents', 'heading anchors', 'outline'],
    opts: [
      { id: 'min', type: 'int', label: msg('Highest heading level'), default: 1, min: 1, max: 6 },
      { id: 'max', type: 'int', label: msg('Lowest heading level'), default: 6, min: 1, max: 6 },
      { id: 'numbered', type: 'bool', label: msg('Numbered list'), default: false },
      { id: 'links', type: 'bool', label: msg('Add links'), default: true },
    ],
    run(input, o) {
      const used = new Map();
      const all = headingsOf(input).map((heading) => {
        // Anchors count every heading, including the ones left out of the list.
        const base = anchorOf(heading.text);
        let anchor = base;
        while (used.has(anchor)) {
          used.set(base, used.get(base) + 1);
          anchor = `${base}-${used.get(base)}`;
        }
        used.set(anchor, 0);
        return { ...heading, anchor };
      }).filter((x) => x.level >= o.min && x.level <= o.max && x.text);
      const top = all.reduce((n, x) => Math.min(n, x.level), 6);
      const counters = [];
      return all.map((x) => {
        const depth = x.level - top;
        counters.length = depth + 1;
        counters[depth] = (counters[depth] || 0) + 1;
        const mark = o.numbered ? `${counters[depth]}.` : '-';
        const label = x.text.replace(/([[\]\\])/g, '\\$1');
        return `${(o.numbered ? '   ' : '  ').repeat(depth)}${mark} ${o.links ? `[${label}](#${x.anchor})` : x.text}`;
      }).join('\n');
    },
    example: { in: '# My App\n## Install & Run\n```\n# not a heading\n```\n## Install & Run', out: '- [My App](#my-app)\n  - [Install & Run](#install--run)\n  - [Install & Run](#install--run-1)' },
  },
  {
    id: 'markdown-list', name: msg('Markdown List Maker'), cat: 'text', eachLine: false,
    desc: msg('Turn lines into a bulleted, numbered, task or quoted Markdown list.'),
    tags: ['bullet points', 'checklist', 'todo list', 'blockquote'],
    opts: [{
      id: 'style', type: 'select', label: msg('Style'), default: 'bullet',
      choices: [['bullet', msg('Bullets (-)')], ['star', msg('Bullets (*)')], ['dot', msg('Bullets (•)')], ['numbered', msg('Numbered list')], ['task', msg('Task list')], ['quote', msg('Quote')]],
    }],
    run(input, o) {
      let n = 0;
      return splitLines(input).join(linesOf(input).map((line) => {
        if (!line.trim()) return o.style === 'quote' ? '>' : line;
        if (o.style === 'quote') return `> ${line}`;
        const indent = /^[ \t]*/.exec(line)[0];
        const text = line.slice(indent.length).replace(/^(?:[-*+•]\s+(?:\[[ xX]\]\s+)?|\d+[.)]\s+)/, '');
        const mark = { bullet: '-', star: '*', dot: '•', task: '- [ ]' }[o.style] ?? `${indent ? 1 : ++n}.`;
        return `${indent}${mark} ${text}`;
      }));
    },
    example: { in: 'milk\n* eggs', opts: { style: 'task' }, out: '- [ ] milk\n- [ ] eggs' },
  },
];
