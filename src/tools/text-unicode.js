// Text pack, part 4: Unicode cleanup and inspection, slugs, quotes, markup stripping,
// styled lettering and spoken or tapped alphabets.
import { t, msg } from '../core/i18n.js';
import { ToolError, removeAll } from '../core/values.js';
import { guard, eachOf, mapLines, chars, graphemes, escapeRegExp, randomSource } from './text.js';

const hex = (n, size = 4) => n.toString(16).toUpperCase().padStart(size, '0');
const uplus = (c) => `U+${hex(c.codePointAt(0))}`;
const MAX_REPORT = 2000;

// ---- accents and transliteration ------------------------------------------------

/** Remove diacritics from Latin and Greek letters. Marks that spell other scripts stay. */
export const stripAccents = (s) => s.normalize('NFD').replace(/([\p{Script=Latin}\p{Script=Greek}])\p{Mn}+/gu, '$1').normalize('NFC');

const LATIN = {
  ß: 'ss', ẞ: 'SS', æ: 'ae', Æ: 'AE', œ: 'oe', Œ: 'OE', ø: 'o', Ø: 'O', đ: 'd', Đ: 'D', ð: 'd', Ð: 'D', þ: 'th', Þ: 'TH',
  ł: 'l', Ł: 'L', ħ: 'h', Ħ: 'H', ı: 'i', ŋ: 'ng', Ŋ: 'NG', ŧ: 't', Ŧ: 'T', ĸ: 'k', ſ: 's', ƒ: 'f', ǝ: 'e', ə: 'e', Ə: 'E',
};
const GERMAN = { ä: 'ae', ö: 'oe', ü: 'ue', Ä: 'Ae', Ö: 'Oe', Ü: 'Ue' };
const pairs = (from, to) => Object.fromEntries(chars(from).map((c, i) => [c, to.split(' ')[i].replace('_', '')]));
const CYRILLIC = pairs('абвгдежзийклмнопрстуфхцчшщъыьэюяёєіїґўђјљњћџ',
  'a b v g d e zh z i y k l m n o p r s t u f kh ts ch sh shch _ y _ e yu ya yo ye i yi g u dj j lj nj c dz');
const GREEK = pairs('αβγδεζηθικλμνξοπρσςτυφχψω', 'a v g d e z i th i k l m n x o p r s s t y f ch ps o');

function lookupLetter(c, tables) {
  for (const table of tables) {
    if (Object.hasOwn(table, c)) return table[c];
    const low = c.toLowerCase();
    if (low !== c && Object.hasOwn(table, low)) {
      const out = table[low];
      return out ? out[0].toUpperCase() + out.slice(1) : out;
    }
  }
  return null;
}

export function transliterate(s, { german = false, greek = true, cyrillic = true } = {}) {
  const first = [german ? GERMAN : null, LATIN, cyrillic ? CYRILLIC : null].filter(Boolean);
  let out = chars(s.normalize('NFC')).map((c) => lookupLetter(c, first) ?? c).join('');
  out = stripAccents(out);
  return chars(out).map((c) => lookupLetter(c, greek ? [LATIN, GREEK] : [LATIN]) ?? c).join('');
}

const PUNCTUATION = {
  '‘': "'", '’': "'", '‚': "'", '‛': "'", '′': "'", '“': '"', '”': '"', '„': '"', '‟': '"', '″': '"', '«': '"', '»': '"', '‹': "'", '›': "'",
  '‐': '-', '‑': '-', '‒': '-', '–': '-', '—': '--', '―': '--', '−': '-', '…': '...', '•': '*', '·': '*', '×': 'x', '÷': '/',
  '©': '(c)', '®': '(r)', '™': '(tm)', '€': 'EUR', '£': 'GBP', '¥': 'JPY', '¢': 'c', '°': 'deg', '±': '+/-', 'µ': 'u',
  '←': '<-', '→': '->', '↔': '<->', '⇒': '=>', '≤': '<=', '≥': '>=', '≠': '!=', '≈': '~=', '⁄': '/', '¿': '?', '¡': '!',
  '、': ',', '。': '.', '§': 'S', '¶': 'P', '¦': '|',
};

export function slugify(input, { separator = '-', lowercase = true, ascii = false, ampersand = true, german = false, max = 0 } = {}) {
  let s = transliterate(input.normalize('NFKC'), { german });
  s = s.replace(/(?<=\p{L})['’ʼ](?=\p{L})/gu, '');
  if (ampersand) s = s.replace(/&/g, ' and ');
  if (lowercase) s = s.toLowerCase();
  const keep = ascii ? /[A-Za-z0-9]+/g : /[\p{L}\p{N}][\p{L}\p{M}\p{N}]*/gu;
  const words = s.match(keep) || [];
  let out = words.join(separator);
  if (max && chars(out).length > max) {
    let used = words[0] ? chars(words[0]).slice(0, max).join('') : '';
    for (let i = 1; i < words.length; i++) {
      const next = used + separator + words[i];
      if (chars(next).length > max) break;
      used = next;
    }
    out = used;
  }
  return out;
}

// ---- emoji and invisible characters ----------------------------------------------

const EMOJI_UNIT = '\\p{Extended_Pictographic}(?:\\uFE0F|\\uFE0E|\\p{Emoji_Modifier}|[\\u{E0020}-\\u{E007F}])*';
const EMOJI = new RegExp(`\\p{Regional_Indicator}{1,2}|[#*0-9]\\uFE0F?\\u20E3|${EMOJI_UNIT}(?:\\u200D${EMOJI_UNIT})*|\\p{Emoji_Modifier}`, 'gu');

/** ©, ®, ™ and plain arrows are "pictographic" in Unicode but are ordinary text unless styled as emoji. */
const isEmoji = (m) => m.includes('\ufe0f') || /\p{Emoji_Presentation}|\u20e3/u.test(m) || m.codePointAt(0) >= 0x1f000;

export const replaceEmoji = (s, fn) => s.replace(EMOJI, (m) => (m.includes('\ufe0e') || !isEmoji(m) ? m : fn(m)));

const NAMES = {
  0x0: 'NULL', 0x9: 'TAB', 0xa: 'LINE FEED', 0xb: 'VERTICAL TAB', 0xc: 'FORM FEED', 0xd: 'CARRIAGE RETURN', 0x1b: 'ESCAPE', 0x20: 'SPACE', 0x7f: 'DELETE', 0x85: 'NEXT LINE',
  0xa0: 'NO-BREAK SPACE', 0xad: 'SOFT HYPHEN', 0x34f: 'COMBINING GRAPHEME JOINER', 0x61c: 'ARABIC LETTER MARK', 0x115f: 'HANGUL CHOSEONG FILLER', 0x1160: 'HANGUL JUNGSEONG FILLER',
  0x1680: 'OGHAM SPACE MARK', 0x17b4: 'KHMER VOWEL INHERENT AQ', 0x17b5: 'KHMER VOWEL INHERENT AA', 0x180e: 'MONGOLIAN VOWEL SEPARATOR',
  0x2000: 'EN QUAD', 0x2001: 'EM QUAD', 0x2002: 'EN SPACE', 0x2003: 'EM SPACE', 0x2004: 'THREE-PER-EM SPACE', 0x2005: 'FOUR-PER-EM SPACE', 0x2006: 'SIX-PER-EM SPACE',
  0x2007: 'FIGURE SPACE', 0x2008: 'PUNCTUATION SPACE', 0x2009: 'THIN SPACE', 0x200a: 'HAIR SPACE', 0x200b: 'ZERO WIDTH SPACE', 0x200c: 'ZERO WIDTH NON-JOINER',
  0x200d: 'ZERO WIDTH JOINER', 0x200e: 'LEFT-TO-RIGHT MARK', 0x200f: 'RIGHT-TO-LEFT MARK', 0x2010: 'HYPHEN', 0x2011: 'NON-BREAKING HYPHEN', 0x2013: 'EN DASH', 0x2014: 'EM DASH',
  0x2018: 'LEFT SINGLE QUOTATION MARK', 0x2019: 'RIGHT SINGLE QUOTATION MARK', 0x201c: 'LEFT DOUBLE QUOTATION MARK', 0x201d: 'RIGHT DOUBLE QUOTATION MARK', 0x2022: 'BULLET', 0x2026: 'HORIZONTAL ELLIPSIS',
  0x2028: 'LINE SEPARATOR', 0x2029: 'PARAGRAPH SEPARATOR', 0x202a: 'LEFT-TO-RIGHT EMBEDDING', 0x202b: 'RIGHT-TO-LEFT EMBEDDING', 0x202c: 'POP DIRECTIONAL FORMATTING',
  0x202d: 'LEFT-TO-RIGHT OVERRIDE', 0x202e: 'RIGHT-TO-LEFT OVERRIDE', 0x202f: 'NARROW NO-BREAK SPACE', 0x205f: 'MEDIUM MATHEMATICAL SPACE', 0x2060: 'WORD JOINER',
  0x2061: 'FUNCTION APPLICATION', 0x2062: 'INVISIBLE TIMES', 0x2063: 'INVISIBLE SEPARATOR', 0x2064: 'INVISIBLE PLUS', 0x2066: 'LEFT-TO-RIGHT ISOLATE', 0x2067: 'RIGHT-TO-LEFT ISOLATE',
  0x2068: 'FIRST STRONG ISOLATE', 0x2069: 'POP DIRECTIONAL ISOLATE', 0x2800: 'BRAILLE PATTERN BLANK', 0x3000: 'IDEOGRAPHIC SPACE', 0x3164: 'HANGUL FILLER',
  0xfeff: 'ZERO WIDTH NO-BREAK SPACE (BOM)', 0xffa0: 'HALFWIDTH HANGUL FILLER', 0xfffc: 'OBJECT REPLACEMENT CHARACTER', 0xfffd: 'REPLACEMENT CHARACTER',
};

export function charName(cp) {
  if (NAMES[cp]) return NAMES[cp];
  if (cp >= 0xfe00 && cp <= 0xfe0f) return `VARIATION SELECTOR-${cp - 0xfdff}`;
  if (cp >= 0xe0100 && cp <= 0xe01ef) return `VARIATION SELECTOR-${cp - 0xe00ef}`;
  if (cp >= 0xe0000 && cp <= 0xe007f) return cp >= 0xe0020 && cp < 0xe007f ? `TAG ${String.fromCharCode(cp - 0xe0000)}` : 'TAG';
  if (cp < 0x20 || (cp >= 0x7f && cp < 0xa0)) return 'CONTROL';
  return '';
}

// Controls other than tab and line breaks, format characters, fillers, odd spaces and blank look-alikes.
const SUSPICIOUS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u00a0\u00ad\u034f\u061c\u115f\u1160\u1680\u17b4\u17b5\u180b-\u180f\u2000-\u200f\u2028-\u202f\u205f-\u206f\u2800\u3000\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffc\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e007f}\u{e0100}-\u{e01ef}]/gu;
const ODD_SPACE = /^[\u00a0\u1680\u2000-\u200a\u202f\u205f\u2800\u3000]$/;
const JOINING_SCRIPT = /[\p{Script=Arabic}\p{Script=Syriac}\p{Script=Devanagari}\p{Script=Bengali}\p{Script=Gurmukhi}\p{Script=Gujarati}\p{Script=Oriya}\p{Script=Tamil}\p{Script=Telugu}\p{Script=Kannada}\p{Script=Malayalam}\p{Script=Sinhala}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Mongolian}]/u;

/** Offsets of invisible characters that do real work: emoji joiners and script joiners. */
function legitimate(text) {
  const keep = new Set();
  for (const m of text.matchAll(EMOJI)) {
    if (m[0].length < 2) continue;
    for (let i = 0; i < m[0].length; i++) keep.add(m.index + i);
  }
  for (const m of text.matchAll(/[\u200c\u200d]/g)) {
    if (JOINING_SCRIPT.test(text[m.index - 1] || '') && (m[0] === '\u200d' || JOINING_SCRIPT.test(text[m.index + 1] || ''))) keep.add(m.index);
  }
  for (const m of text.matchAll(/(?<=\p{Script=Han})[\ufe00-\ufe0f\u{e0100}-\u{e01ef}]/gu)) keep.add(m.index);
  return keep;
}

function findInvisible(text, o) {
  const keep = o.keep ? legitimate(text) : new Set();
  return Array.from(text.matchAll(SUSPICIOUS)).filter((m) => !keep.has(m.index) && (o.spaces || !ODD_SPACE.test(m[0])));
}

function positions(text, matches) {
  let line = 1;
  let column = 1;
  let at = 0;
  return matches.map((m) => {
    for (; at < m.index; at++) {
      const code = text.charCodeAt(at);
      if (code === 10) { line++; column = 1; } else if (code < 0xdc00 || code > 0xdfff) column++;
    }
    return { line, column };
  });
}

const invisibleOpts = [
  { id: 'spaces', type: 'bool', label: msg('Include unusual spaces'), default: true },
  { id: 'keep', type: 'bool', label: msg('Allow joiners used by emoji and scripts'), default: true },
];

// ---- look-alike letters --------------------------------------------------------

// Each look-alike followed by the ASCII letter it imitates.
const CONFUSABLE = new Map([
  // Cyrillic
  ...'аaеeоoрpсcуyхxѕsіiјjԁdԛqԝwһhӏlАAВBЕEКKМMНHОOРPСCТTХXЅSІIЈJУYԌGԚQԜWӀI'.match(/../gu),
  // Greek
  ...'οoνvιiαaρpυuκkΑAΒBΕEΖZΗHΙIΚKΜMΝNΟOΡPΤTΥYΧXϳj'.match(/../gu),
  // Armenian, Latin look-alikes and others
  ...'օoսuոnհhզqԼLՍUՕOɑaɡgıiɩiꓐBꓓDꓑPꓔT'.match(/../gu),
].map((pair) => chars(pair)));
const LOOKALIKE = new RegExp(`[${[...CONFUSABLE.keys()].join('')}\\uff01-\\uff5e\\u{1d400}-\\u{1d7ff}]`, 'u');

const plainOf = (c) => CONFUSABLE.get(c)
  ?? (/[！-～\u{1d400}-\u{1d7ff}]/u.test(c) && /^[\x20-\x7e]$/.test(c.normalize('NFKC')) ? c.normalize('NFKC') : null);

const SCRIPTS = ['Latin', 'Cyrillic', 'Greek', 'Armenian', 'Arabic', 'Hebrew', 'Cherokee', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Thai', 'Devanagari', 'Georgian', 'Lisu'];
const SCRIPT_TESTS = SCRIPTS.map((name) => [name, new RegExp(`\\p{Script=${name}}`, 'u')]);
export const scriptOf = (c) => SCRIPT_TESTS.find(([, re]) => re.test(c))?.[0] || (/\p{Script=Common}/u.test(c) ? 'Common' : /\p{Script=Inherited}/u.test(c) ? 'Inherited' : '?');

/** Words that mix alphabets, or are built entirely from look-alikes beside Latin text, are suspicious. */
function suspiciousWords(text, scope) {
  const out = [];
  const latinText = (text.match(/\p{Script=Latin}/gu)?.length || 0) > (text.match(/[^\P{L}\p{Script=Latin}]/gu)?.length || 0);
  for (const m of text.matchAll(/[\p{L}\p{M}\p{N}！-～]+/gu)) {
    const word = m[0];
    if (!LOOKALIKE.test(word)) continue;
    const list = chars(word);
    const letters = list.filter((c) => /\p{L}/u.test(c));
    const odd = list.filter((c) => plainOf(c) !== null);
    if (!odd.length) continue;
    const scripts = new Set(letters.map(scriptOf).filter((s) => s !== 'Common'));
    const mixed = scripts.size > 1 || letters.some((c) => /[Ａ-ｚ\u{1d400}-\u{1d7ff}]/u.test(c)) && letters.some((c) => /^[A-Za-z]$/.test(c));
    const disguised = latinText && letters.length > 1 && letters.every((c) => plainOf(c) !== null && !/^[A-Za-z]$/.test(c));
    if (scope === 'all' || mixed || disguised) out.push(m);
  }
  return out;
}

const deconfuse = (word) => chars(word).map((c) => plainOf(c) ?? c).join('');

// ---- quotes ---------------------------------------------------------------------

function curl(text, o) {
  const [od, cd, os, cs] = {
    english: ['“', '”', '‘', '’'], german: ['„', '“', '‚', '‘'], french: ['«\u00a0', '\u00a0»', '‹\u00a0', '\u00a0›'], cjk: ['「', '」', '『', '』'],
  }[o.style];
  const opening = (before) => before === '' || /[\s([{<\-–—/=]/.test(before);
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    const before = i ? text[i - 1] : '';
    const after = text[i + 1] || '';
    const afterOpenQuote = (before === '"' || before === "'") && (i < 2 || opening(text[i - 2]));
    if (c === '"') {
      const afterTag = before === '\u0002' && /[\p{L}\p{N}]/u.test(after);
      out += (opening(before) || afterOpenQuote || afterTag) && !/^(\s|$)/.test(after) ? od : cd;
    } else if (c === "'") {
      const letter = /[\p{L}\p{N}]/u;
      if (letter.test(before) && letter.test(after)) out += '’';
      // ’90s, ’em, ’til: an apostrophe that stands for missing letters.
      else if (/^(\d\ds?(?!\p{L})|(em|tis|twas|til|cause|n)(?!\p{L}))/iu.test(text.slice(i + 1, i + 7))) out += '’';
      else out += (opening(before) || afterOpenQuote) && !/^(\s|$)/.test(after) ? os : cs;
    } else out += c;
  }
  return out;
}

/** Apply fn to prose only: fenced and inline code and HTML tags keep their straight quotes. */
const outsideCode = (text, fn) => text.split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`|<[A-Za-z/!][^<>]*>)/)
  .map((part, i) => (i % 2 ? part : fn(part))).join('');

// ---- markup ----------------------------------------------------------------------

const ENTITIES = {
  amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’',
  ldquo: '“', rdquo: '”', bull: '•', middot: '·', euro: '€', pound: '£', yen: '¥', cent: '¢', deg: '°', times: '×', divide: '÷', laquo: '«', raquo: '»', larr: '←', rarr: '→',
  sect: '§', para: '¶', plusmn: '±', frac12: '½', eacute: 'é', egrave: 'è', agrave: 'à', uuml: 'ü', ouml: 'ö', auml: 'ä', ccedil: 'ç', ntilde: 'ñ', szlig: 'ß',
};
const decodeEntities = (s) => s.replace(/&(#x?[0-9a-f]+|[a-z][a-z0-9]*);/gi, (m, name) => {
  if (name[0] === '#') {
    const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : Number(name.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : m;
  }
  return ENTITIES[name] ?? ENTITIES[name.toLowerCase()] ?? m;
});

/** Cut out <!-- --> and whole elements with indexOf, so unclosed markup cannot cause backtracking. */
function removeSpans(s, open, close) {
  let out = '';
  let at = 0;
  const low = s.toLowerCase();
  for (;;) {
    const a = low.indexOf(open, at);
    if (a < 0) return out + s.slice(at);
    out += s.slice(at, a);
    const b = low.indexOf(close, a + open.length);
    if (b < 0) return out;
    const end = low.indexOf('>', b + close.length - 1);
    at = end < 0 ? s.length : end + 1;
  }
}

export function stripHtml(html) {
  let s = removeSpans(html, '<!--', '-->');
  for (const tag of ['script', 'style', 'noscript', 'template']) s = removeSpans(s, `<${tag}`, `</${tag}`);
  s = s.replace(/\r\n?/g, '\n');
  // Source indentation means nothing in HTML, except inside <pre>.
  s = s.split(/(<pre\b[\s\S]*?<\/pre>)/i).map((part, i) => (i % 2 ? part : part.replace(/[ \t\n]+/g, ' '))).join('');
  s = s.replace(/<br\b[^<>]*>/gi, '\n')
    .replace(/<li\b[^<>]*>/gi, '\n- ')
    .replace(/<\/(p|h[1-6]|blockquote|pre|ul|ol|table|article|section|header|footer|figure)\s*>/gi, '\n\n')
    .replace(/<\/?(div|p|h[1-6]|tr|ul|ol|table|blockquote|pre|hr|dt|dd|nav|main|aside|title)\b[^<>]*>/gi, '\n')
    .replace(/<\/(td|th)\s*>(?=\s*<t[dh])/gi, '\t');
  s = removeAll(s, /<\/?[A-Za-z!?](?:"[^"]*"|'[^']*'|[^<>"'])*>/g);
  return decodeEntities(s).replace(/(?<![ \t])[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '').trimEnd().replace(/^ +/, '');
}

function stripMarkdown(markdown, o) {
  const code = [];
  const hold = (s) => `\u0001${code.push(s) - 1}\u0001`;
  let s = markdown.replace(/\r\n?/g, '\n').replace(/\u0001/g, '').replace(/^---\n[\s\S]*?\n---\n/, '');
  s = s.replace(/^[ \t]*(```|~~~)[^\n]*\n([\s\S]*?)(?:^[ \t]*\1[ \t]*$\n?|(?![\s\S]))/gm, (m, f, body) => hold(body));
  s = s.replace(/(?<!`)(`{1,3})(?!`)([^\n]{1,1000}?)(?<!`)\1(?!`)/g, (m, f, body) => hold(body));
  s = s.replace(/\\([\\*_{}[\]()#+\-.!|>~])/g, (m, c) => hold(c));
  s = removeAll(removeSpans(s, '<!--', '-->'), /<\/?[A-Za-z](?:"[^"\n]*"|'[^'\n]*'|[^<>"'])*>/g);
  s = s
    .replace(/^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*\S+.*$\n?/gm, '')
    .replace(/!\[([^[\]]*)\](\([^()\n]*(?:\([^()\n]*\))?[^()\n]*\)|\[[^[\]\n]*\])/g, o.images ? '$1' : '')
    .replace(/\[([^[\]]*)\]\(([^()\n]*(?:\([^()\n]*\))?[^()\n]*)\)/g, (m, label, url) => (o.links ? `${label} (${url.trim().split(/\s+/)[0]})` : label))
    .replace(/\[([^[\]]*)\]\[[^[\]\n]*\]/g, '$1')
    .replace(/<((?:https?|mailto):[^>\s]+)>/g, '$1')
    .replace(/\[\^[^\]\n]+\]/g, '')
    .replace(/^[ \t]*(?:\|[ \t]*)?:?-{2,}:?[ \t]*(\|[ \t]*:?-{2,}:?[ \t]*)+\|?[ \t]*$\n?/gm, '')
    .replace(/^\|(.*)\|[ \t]*$/gm, (m, row) => row.split('|').map((c) => c.trim()).join('\t'))
    .replace(/^[ \t]*([-*_])(?:[ \t]*\1){2,}[ \t]*$/gm, '')
    .replace(/^(?![ \t]*$)(.+)\n[ \t]{0,3}(=+|-{2,})[ \t]*$/gm, '$1')
    .replace(/^[ \t]{0,3}#{1,6}[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/gm, '$1')
    .replace(/^[ \t]{0,3}(?:>[ \t]?)+/gm, '')
    .replace(/^([ \t]*)[*+-][ \t]+(?:\[[ xX]\][ \t]+)?/gm, o.bullets ? '$1- ' : '$1')
    .replace(/(\*\*|__)(?=\S)([^\n]*?\S)\1/g, '$2')
    .replace(/~~(?=\S)([^\n]*?\S)~~/g, '$1')
    .replace(/(?<![\p{L}\p{N}*])\*(?=[^\s*])([^*\n]*[^\s*])\*(?![\p{L}\p{N}*])/gu, '$1')
    .replace(/(?<![\p{L}\p{N}_])_(?=[^\s_])([^_\n]*[^\s_])_(?![\p{L}\p{N}_])/gu, '$1');
  s = decodeEntities(s).replace(/\u0001(\d+)\u0001/g, (m, i) => code[Number(i)]);
  return s.replace(/\n{3,}/g, '\n\n').trim();
}

// ---- styled letters ---------------------------------------------------------------

const UPPER = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const LOWER = UPPER.toLowerCase();
const DIGITS = '0123456789';

/** Build a map from runs of consecutive code points, with the holes Unicode filled elsewhere. */
function alphabet(upperAt, lowerAt, digitAt, fixes = {}) {
  const map = new Map();
  const run = (letters, start) => {
    if (start != null) [...letters].forEach((c, i) => map.set(c, String.fromCodePoint(start + i)));
  };
  run(UPPER, upperAt);
  run(LOWER, lowerAt);
  run(DIGITS, digitAt);
  for (const [k, v] of Object.entries(fixes)) map.set(k, v);
  return map;
}
const listMap = (from, to) => {
  const out = chars(to);
  return new Map(chars(from).map((c, i) => [c, out[i]]));
};

const STYLE_MAPS = {
  bold: alphabet(0x1d400, 0x1d41a, 0x1d7ce),
  italic: alphabet(0x1d434, 0x1d44e, null, { h: 'ℎ' }),
  'bold-italic': alphabet(0x1d468, 0x1d482, null),
  script: alphabet(0x1d49c, 0x1d4b6, null, { B: 'ℬ', E: 'ℰ', F: 'ℱ', H: 'ℋ', I: 'ℐ', L: 'ℒ', M: 'ℳ', R: 'ℛ', e: 'ℯ', g: 'ℊ', o: 'ℴ' }),
  'bold-script': alphabet(0x1d4d0, 0x1d4ea, null),
  fraktur: alphabet(0x1d504, 0x1d51e, null, { C: 'ℭ', H: 'ℌ', I: 'ℑ', R: 'ℜ', Z: 'ℨ' }),
  'bold-fraktur': alphabet(0x1d56c, 0x1d586, null),
  'double-struck': alphabet(0x1d538, 0x1d552, 0x1d7d8, { C: 'ℂ', H: 'ℍ', N: 'ℕ', P: 'ℙ', Q: 'ℚ', R: 'ℝ', Z: 'ℤ' }),
  sans: alphabet(0x1d5a0, 0x1d5ba, 0x1d7e2),
  'sans-bold': alphabet(0x1d5d4, 0x1d5ee, 0x1d7ec),
  'sans-italic': alphabet(0x1d608, 0x1d622, null),
  'sans-bold-italic': alphabet(0x1d63c, 0x1d656, null),
  monospace: alphabet(0x1d670, 0x1d68a, 0x1d7f6),
  fullwidth: new Map([...Array(94)].map((_, i) => [String.fromCharCode(33 + i), String.fromCharCode(0xff01 + i)]).concat([[' ', '\u3000']])),
  circled: alphabet(0x24b6, 0x24d0, null, { 0: '⓪', ...Object.fromEntries([...'123456789'].map((d, i) => [d, String.fromCharCode(0x2460 + i)])) }),
  'circled-dark': alphabet(0x1f150, 0x1f150, null, { 0: '⓿', ...Object.fromEntries([...'123456789'].map((d, i) => [d, String.fromCharCode(0x2776 + i)])) }),
  squared: alphabet(0x1f130, 0x1f130, null),
  'squared-dark': alphabet(0x1f170, 0x1f170, null),
  parenthesized: alphabet(0x1f110, 0x249c, null, Object.fromEntries([...'123456789'].map((d, i) => [d, String.fromCharCode(0x2474 + i)]))),
  'small-caps': listMap(LOWER, 'ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘǫʀꜱᴛᴜᴠᴡxʏᴢ'),
  superscript: listMap(`${LOWER}ABDEGHIJKLMNOPRTUVW${DIGITS}+-=()`, 'ᵃᵇᶜᵈᵉᶠᵍʰⁱʲᵏˡᵐⁿᵒᵖ𐞥ʳˢᵗᵘᵛʷˣʸᶻᴬᴮᴰᴱᴳᴴᴵᴶᴷᴸᴹᴺᴼᴾᴿᵀᵁⱽᵂ⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾'),
  subscript: listMap(`aehijklmnoprstuvx${DIGITS}+-=()`, 'ₐₑₕᵢⱼₖₗₘₙₒₚᵣₛₜᵤᵥₓ₀₁₂₃₄₅₆₇₈₉₊₋₌₍₎'),
};
const COMBINING = { strikethrough: '\u0336', underline: '\u0332', 'double-underline': '\u0333', slashed: '\u0338' };

const STYLE_CHOICES = [
  ['bold', msg('Bold')], ['italic', msg('Italic')], ['bold-italic', msg('Bold italic')], ['script', msg('Script')], ['bold-script', msg('Bold script')],
  ['fraktur', msg('Fraktur')], ['bold-fraktur', msg('Bold fraktur')], ['double-struck', msg('Double-struck')], ['sans', msg('Sans serif')],
  ['sans-bold', msg('Sans bold')], ['sans-italic', msg('Sans italic')], ['sans-bold-italic', msg('Sans bold italic')], ['monospace', msg('Monospace')],
  ['fullwidth', msg('Wide (fullwidth)')], ['small-caps', msg('Small caps')], ['superscript', msg('Superscript')], ['subscript', msg('Subscript')],
  ['circled', msg('Circled')], ['circled-dark', msg('Circled, filled')], ['squared', msg('Squared')], ['squared-dark', msg('Squared, filled')],
  ['parenthesized', msg('In parentheses')], ['strikethrough', msg('Strikethrough')], ['underline', msg('Underline')], ['double-underline', msg('Double underline')], ['slashed', msg('Slashed')],
];

export function fancy(text, style) {
  if (COMBINING[style]) return graphemes(text).map((g) => (/[\r\n]/.test(g) ? g : g + COMBINING[style])).join('');
  const map = STYLE_MAPS[style];
  return chars(text.normalize('NFD')).map((c) => map.get(c) ?? c).join('').normalize('NFC');
}

// Styles whose characters have no compatibility mapping back to ASCII.
const REVERSE = new Map();
for (const style of ['small-caps', 'superscript', 'subscript', 'circled', 'circled-dark', 'squared-dark', 'squared', 'parenthesized']) {
  for (const [plain, styled] of STYLE_MAPS[style]) {
    if (styled !== plain && !/^[\x00-\x7f]$/.test(styled) && !REVERSE.has(styled)) REVERSE.set(styled, plain);
  }
}

const FLIP_FROM = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.,!?\'"()[]{}<>&_;';
const FLIP_TO = 'ɐqɔpǝɟƃɥᴉɾʞlɯuodbɹsʇnʌʍxʎz∀ꓭƆꓷƎℲ⅁HIſꓘ˥WNOԀꝹꓤS⊥∩ΛMX⅄Z0ƖᘔƐㄣϛ9ㄥ86˙\'¡¿,„)(][}{><⅋‾؛';
const FLIP = listMap(FLIP_FROM, FLIP_TO);
// Flipping twice should give the original back. Only add reverses that are unambiguous.
for (const [a, b] of [...FLIP]) if (!FLIP.has(b)) FLIP.set(b, a);

// ---- NATO and Morse -------------------------------------------------------------

const NATO = Object.fromEntries('Alfa Bravo Charlie Delta Echo Foxtrot Golf Hotel India Juliett Kilo Lima Mike November Oscar Papa Quebec Romeo Sierra Tango Uniform Victor Whiskey X-ray Yankee Zulu'
  .split(' ').map((w) => [w[0], w]).concat('Zero One Two Three Four Five Six Seven Eight Nine'.split(' ').map((w, i) => [String(i), w])));
const NATO_REVERSE = new Map(Object.entries(NATO).map(([k, v]) => [v.toLowerCase().replace(/-/g, ''), k])
  .concat([['alpha', 'A'], ['juliet', 'J'], ['whisky', 'W'], ['niner', '9'], ['fower', '4'], ['fife', '5'], ['tree', '3'], ['stop', '.'], ['dash', '-']]));
const NATO_SYMBOLS = { '.': 'Stop', '-': 'Dash' };

const MORSE = Object.fromEntries(`A.- B-... C-.-. D-.. E. F..-. G--. H.... I.. J.--- K-.- L.-.. M-- N-. O--- P.--. Q--.- R.-. S... T- U..- V...- W.-- X-..- Y-.-- Z--..
0----- 1.---- 2..--- 3...-- 4....- 5..... 6-.... 7--... 8---.. 9----. ..-.-.- ,--..-- ?..--.. '.----. !-.-.-- /-..-. (-.--. )-.--.- &.-... :---... ;-.-.-. =-...- +.-.-. --....- _..--.- ".-..-. $...-..- @.--.-. É..-..`
  .split(/\s+/).map((pair) => [pair[0], pair.slice(1)]));
const MORSE_REVERSE = new Map(Object.entries(MORSE).map(([k, v]) => [v, k]));

// ---- inspector -------------------------------------------------------------------

const CATEGORIES_RE = 'Lu Ll Lt Lm Lo Mn Mc Me Nd Nl No Pc Pd Ps Pe Pi Pf Po Sm Sc Sk So Zs Zl Zp Cc Cf Cs Co Cn'.split(' ')
  .map((name) => [name, new RegExp(`\\p{General_Category=${name}}`, 'u')]);

export function inspect(c) {
  const cp = c.codePointAt(0);
  const utf8 = Array.from(new TextEncoder().encode(c), (b) => hex(b, 2)).join(' ');
  const utf16 = Array.from({ length: c.length }, (_, i) => hex(c.charCodeAt(i))).join(' ');
  return {
    char: cp < 0x20 || (cp >= 0x7f && cp < 0xa0) || /[\p{Cf}\p{Z}\p{Cs}]/u.test(c) ? '␣' : /^\p{M}/u.test(c) ? `◌${c}` : c,
    code: uplus(c),
    decimal: cp,
    utf8,
    utf16,
    category: CATEGORIES_RE.find(([, re]) => re.test(c))?.[0] || '?',
    script: scriptOf(c),
    html: `&#x${cp.toString(16).toUpperCase()};`,
    js: cp > 0xffff ? `\\u{${cp.toString(16).toUpperCase()}}` : `\\u${hex(cp)}`,
    css: `\\${cp.toString(16).toUpperCase()}`,
    name: charName(cp),
  };
}

// ---- terminal and encoding damage ----------------------------------------------

// eslint-disable-next-line no-control-regex
const ANSI = /(?:\u001b\]|\u009d)[^\u0007\u001b\u009c]*(?:\u0007|\u001b\\|\u009c)?|\u001b[P^_X][^\u001b]*(?:\u001b\\)?|(?:\u001b\[|\u009b)[0-?]*[ -/]*[@-~]|\u001b[ -/]*[0-~]/g;

const CP1252 = '€\u0081‚ƒ„…†‡ˆ‰Š‹Œ\u008dŽ\u008f\u0090‘’“”•–—˜™š›œ\u009džŸ';
const CP1252_BYTES = new Map(Array.from(CP1252, (c, i) => [c, 0x80 + i]));
const byteOf = (c) => {
  const code = c.charCodeAt(0);
  return code <= 0xff ? code : CP1252_BYTES.get(c);
};
const BYTE_CHARS = `\\u0080-\\u00ff${CP1252.replace(/[\u0080-\u009f]/g, '')}`;
const MOJIBAKE = new RegExp([
  `[\\u00c2-\\u00df][${BYTE_CHARS}]`,
  `[\\u00e0-\\u00ef][${BYTE_CHARS}]{2}`,
  `[\\u00f0-\\u00f4][${BYTE_CHARS}]{3}`,
].join('|'), 'g');

/** Repair UTF-8 that was read as Windows-1252, including text damaged more than once. */
export function fixMojibake(text) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let out = text;
  for (let pass = 0; pass < 3; pass++) {
    const next = out.replace(MOJIBAKE, (run) => {
      const bytes = Array.from(run, byteOf);
      if (bytes.some((b, i) => b === undefined || (i > 0 && (b < 0x80 || b > 0xbf)))) return run;
      try { return decoder.decode(Uint8Array.from(bytes)); } catch { return run; }
    });
    if (next === out) break;
    out = next;
  }
  return out;
}

// ---- character filters ------------------------------------------------------------

/** "a-z0-9_" into a list of characters, for translate and filter. */
function expandSet(spec) {
  const list = chars(spec);
  const out = [];
  for (let i = 0; i < list.length; i++) {
    let c = list[i];
    if (c === '\\' && i + 1 < list.length) {
      const next = list[++i];
      c = { n: '\n', t: '\t', r: '\r' }[next] ?? next;
    }
    if (list[i + 1] === '-' && i + 2 < list.length) {
      const end = list[i + 2];
      const a = c.codePointAt(0);
      const b = end.codePointAt(0);
      if (b < a || b - a > 5000) throw new ToolError(t('The range {range} is not valid.', { range: `${c}-${end}` }));
      for (let n = a; n <= b; n++) out.push(String.fromCodePoint(n));
      i += 2;
    } else out.push(c);
    if (out.length > 20000) throw new ToolError(t('The result would be too large.'));
  }
  return out;
}

const directionOpt = (encode, decode) => ({
  id: 'direction', type: 'select', label: msg('Direction'), default: 'auto',
  choices: [['auto', msg('Detect automatically')], ['encode', encode], ['decode', decode]],
});

export default [
  // ---- slugs, accents, normalization -----------------------------------------
  {
    id: 'slugify', name: msg('Slugify'), cat: 'text',
    desc: msg('Turn titles into clean URL slugs, transliterating accents, Cyrillic and Greek.'),
    tags: ['url slug', 'permalink', 'seo url', 'file name safe', 'kebab'],
    opts: [
      { id: 'separator', type: 'select', label: msg('Separator'), default: '-', choices: [['-', msg('Hyphen')], ['_', msg('Underscore')], ['.', msg('Dot')], ['', msg('None')]] },
      { id: 'lowercase', type: 'bool', label: msg('Lowercase the result'), default: true },
      { id: 'ascii', type: 'bool', label: msg('ASCII only (drop other alphabets)'), default: false },
      { id: 'ampersand', type: 'bool', label: msg('Write & as “and”'), default: true },
      { id: 'german', type: 'bool', label: msg('German umlauts (ä to ae)'), default: false },
      { id: 'max', type: 'int', label: msg('Maximum length (0 = off)'), default: 0, min: 0, max: 2000 },
    ],
    run: (input, o) => slugify(input, o),
    example: { in: 'Crème Brûlée & Straße: What’s New in 2027?', out: 'creme-brulee-and-strasse-whats-new-in-2027' },
  },
  {
    id: 'remove-accents', name: msg('Remove Accents'), cat: 'text',
    desc: msg('Strip diacritics from letters: é becomes e, ñ becomes n, ø becomes o.'),
    tags: ['diacritics', 'accent remover', 'unaccent', 'deburr'],
    run: (input) => chars(stripAccents(input)).map((c) => lookupLetter(c, [LATIN]) ?? c).join(''),
    example: { in: 'Ångström façade Łódź smørrebrød ガ й', out: 'Angstrom facade Lodz smorrebrod ガ й' },
  },
  {
    id: 'to-ascii', name: msg('Convert to Plain ASCII'), cat: 'text',
    desc: msg('Transliterate accents, symbols, smart punctuation, Cyrillic and Greek into plain ASCII.'),
    tags: ['transliterate', 'romanize', 'unidecode', 'non-ascii remover'],
    opts: [{ id: 'unknown', type: 'select', label: msg('Characters with no equivalent'), default: 'remove', choices: [['remove', msg('Remove')], ['question', msg('Replace with ?')], ['keep', msg('Keep')], ['escape', msg('Escape as \\u')]] }],
    run(input, o) {
      const swapped = chars(input).map((c) => PUNCTUATION[c] ?? c).join('').normalize('NFKC');
      return chars(transliterate(chars(swapped).map((c) => PUNCTUATION[c] ?? c).join('')))
        .map((c) => {
          if (c.codePointAt(0) < 128) return c;
          if (/\p{Zs}/u.test(c)) return ' ';
          if (o.unknown === 'keep') return c;
          if (o.unknown === 'question') return '?';
          return o.unknown === 'escape' ? inspect(c).js : '';
        }).join('');
    },
    example: { in: '“Привет” – Ωmega… ½ ©', out: '"Privet" - Omega... 1/2 (c)' },
  },
  {
    id: 'unicode-normalize', name: msg('Unicode Normalizer'), cat: 'text',
    desc: msg('Convert text to NFC, NFD, NFKC or NFKD so that equal-looking strings compare as equal.'),
    tags: ['nfc', 'nfd', 'nfkc', 'nfkd', 'compose', 'decompose', 'fullwidth to halfwidth'],
    opts: [{ id: 'form', type: 'select', label: msg('Form'), default: 'NFC', choices: ['NFC', 'NFD', 'NFKC', 'NFKD'] }],
    run: (input, o) => input.normalize(o.form),
    example: { in: 'ﬁ ① Ｗｉｄｅ', opts: { form: 'NFKC' }, out: 'fi 1 Wide' },
  },
  {
    id: 'fix-mojibake', name: msg('Fix Garbled Encoding'), cat: 'text', eachLine: false,
    desc: msg('Repair text like “cafÃ©” or “â€™” where UTF-8 was read with the wrong encoding.'),
    tags: ['mojibake', 'encoding repair', 'utf-8', 'windows-1252', 'broken characters', 'ftfy'],
    run: (input) => fixMojibake(input),
    example: { in: 'cafÃ© â€œquotedâ€\u009d itâ€™s â‚¬5 ðŸ˜€ naÃƒÂ¯ve', out: 'café “quoted” it’s €5 😀 naïve' },
  },

  // ---- hidden and deceptive characters ------------------------------------------
  {
    id: 'detect-invisible-characters', name: msg('Invisible Character Detector'), cat: 'text', eachLine: false,
    desc: msg('Reveal zero-width spaces, direction overrides, hidden tags and other invisible characters in text.'),
    tags: ['zero width', 'hidden characters', 'watermark', 'bidi', 'trojan source', 'non-printable', 'ai watermark'],
    opts: invisibleOpts,
    run(input, o) {
      const found = findInvisible(input, o);
      if (!found.length) return t('No invisible characters found.');
      const where = positions(input, found.slice(0, MAX_REPORT));
      return [
        t('Invisible characters found: {count}', { count: found.length }),
        ...where.map((p, i) => `${p.line}:${p.column}\t${uplus(found[i][0])}\t${charName(found[i][0].codePointAt(0))}`),
        ...(found.length > MAX_REPORT ? ['…'] : []),
      ].join('\n');
    },
    view(el, output, o, { h, input }) {
      if (typeof input !== 'string' || input.length > 100_000) return;
      const found = findInvisible(input, o).slice(0, MAX_REPORT);
      if (!found.length) return;
      const box = h('pre');
      box.style.setProperty('white-space', 'pre-wrap');
      box.style.setProperty('overflow-wrap', 'anywhere');
      let at = 0;
      for (const m of found) {
        const mark = h('mark', uplus(m[0]));
        mark.style.setProperty('background', 'color-mix(in srgb, var(--danger) 28%, transparent)');
        mark.style.setProperty('color', 'inherit');
        box.append(input.slice(at, m.index), mark);
        at = m.index + m[0].length;
      }
      box.append(input.slice(at));
      el.append(h('div.box', box));
    },
    example: { in: 'pay\u200bpal\u202e 👩\u200d💻', match: /^Invisible characters found: 2\n1:4\tU\+200B\tZERO WIDTH SPACE\n1:8\tU\+202E\tRIGHT-TO-LEFT OVERRIDE$/ },
  },
  {
    id: 'remove-invisible-characters', name: msg('Invisible Character Remover'), cat: 'text', eachLine: false,
    desc: msg('Strip zero-width and control characters and turn unusual spaces into normal ones.'),
    tags: ['zero width remover', 'clean text', 'sanitize', 'bom', 'nbsp', 'ai watermark remover'],
    opts: invisibleOpts,
    run(input, o) {
      const drop = new Map(findInvisible(input, o).map((m) => [m.index, m[0]]));
      return input.replace(SUSPICIOUS, (c, i) => {
        if (!drop.has(i)) return c;
        if (c === '\u2028' || c === '\u2029' || c === '\u0085') return '\n';
        return ODD_SPACE.test(c) && c !== '\u2800' ? ' ' : '';
      });
    },
    example: { in: '\ufeffhe\u200bllo\u00a0wo\u00adrld 👩\u200d💻', out: 'hello world 👩\u200d💻' },
  },
  {
    id: 'homoglyph-detector', name: msg('Homoglyph Detector'), cat: 'text', eachLine: false,
    desc: msg('Catch look-alike letters from other alphabets used in spoofed names and links, and restore plain letters.'),
    tags: ['confusables', 'lookalike characters', 'spoofing', 'phishing', 'cyrillic a', 'idn'],
    opts: [
      { id: 'mode', type: 'select', label: msg('Mode'), default: 'report', choices: [['report', msg('Report')], ['clean', msg('Replace with plain letters')]] },
      { id: 'scope', type: 'select', label: msg('Check'), default: 'suspicious', choices: [['suspicious', msg('Suspicious words only')], ['all', msg('Every look-alike')]] },
    ],
    run(input, o) {
      const words = suspiciousWords(input, o.scope);
      if (o.mode === 'clean') {
        let out = '';
        let at = 0;
        for (const m of words) {
          out += input.slice(at, m.index) + deconfuse(m[0]);
          at = m.index + m[0].length;
        }
        return out + input.slice(at);
      }
      if (!words.length) return input ? t('No suspicious look-alike characters found.') : '';
      const where = positions(input, words.slice(0, MAX_REPORT));
      return where.map((p, i) => {
        const word = words[i][0];
        const odd = [...new Set(chars(word).filter((c) => plainOf(c) !== null))];
        return `${p.line}:${p.column}\t${word} → ${deconfuse(word)}\t${odd.map((c) => `${uplus(c)} ${scriptOf(c)} ≈ ${plainOf(c)}`).join(', ')}`;
      }).join('\n');
    },
    example: { in: 'Log in to pаypal today. Привет.', opts: { mode: 'clean' }, out: 'Log in to paypal today. Привет.' },
  },
  {
    id: 'unicode-inspector', name: msg('Unicode Character Inspector'), cat: 'text', eachLine: false,
    desc: msg('Show the code point, UTF-8 and UTF-16 bytes, category, script and escapes of every character.'),
    tags: ['code point', 'ord', 'char code', 'utf-8 bytes', 'what is this character', 'unicode lookup'],
    run(input) {
      const list = chars(input.length > 20_000 ? input.slice(0, 20_000) : input);
      const rows = list.slice(0, 5000).map(inspect).map((x) => [x.char, x.code, x.utf8, x.utf16, x.category, x.script, x.html, x.js, x.name].join('\t').trimEnd());
      if (list.length > 5000 || input.length > 20_000) rows.push('…');
      return rows.join('\n');
    },
    view(el, output, o, { h, input }) {
      if (typeof input !== 'string' || !input) return;
      const head = [t('Character'), t('Code point'), 'UTF-8', 'UTF-16', t('Category'), t('Script'), 'HTML', 'JavaScript', 'CSS', t('Name')];
      const rows = chars(input.slice(0, 2000)).slice(0, 500).map(inspect)
        .map((x) => h('tr', [x.char, x.code, x.utf8, x.utf16, x.category, x.script, x.html, x.js, x.css, x.name].map((v) => h('td', String(v)))));
      el.append(h('div.table-wrap', h('table', h('thead', h('tr', head.map((v) => h('th', v)))), h('tbody', rows))));
    },
    example: { in: 'é€', out: 'é\tU+00E9\tC3 A9\t00E9\tLl\tLatin\t&#xE9;\t\\u00E9\n€\tU+20AC\tE2 82 AC\t20AC\tSc\tCommon\t&#x20AC;\t\\u20AC' },
  },

  // ---- punctuation and markup ------------------------------------------------
  {
    id: 'smart-quotes', name: msg('Smart Quotes Converter'), cat: 'text', eachLine: false,
    desc: msg('Turn straight quotes into typographic curly quotes, with optional dashes and ellipses.'),
    tags: ['curly quotes', 'typography', 'smartypants', 'educate quotes', 'em dash'],
    opts: [
      { id: 'style', type: 'select', label: msg('Style'), default: 'english', choices: [['english', '“ ” ‘ ’'], ['german', '„ “ ‚ ‘'], ['french', '« » ‹ ›'], ['cjk', '「 」 『 』']] },
      { id: 'dashes', type: 'bool', label: msg('Convert -- and --- into dashes'), default: false },
      { id: 'ellipses', type: 'bool', label: msg('Convert ... into an ellipsis'), default: false },
      { id: 'code', type: 'bool', label: msg('Leave code and HTML tags alone'), default: true },
    ],
    run(input, o) {
      const convert = (s) => {
        let out = s;
        if (o.dashes) out = out.replace(/(?<!-)---(?!-)/g, '—').replace(/(?<![-!<])--(?![->])/g, '–');
        if (o.ellipses) out = out.replace(/(?<!\.)\.\.\.(?!\.)/g, '…');
        return curl(out, o);
      };
      if (!o.code) return convert(input);
      // Quotes may open before an inline tag and close after it, so convert around placeholders.
      const held = [];
      const masked = input.replace(/\u0002/g, '').replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`|<[A-Za-z/!][^<>]*>/g, (m) => {
        held.push(m);
        return '\u0002';
      });
      let i = 0;
      return convert(masked).replace(/\u0002/g, () => held[i++]);
    },
    example: { in: '"It\'s the \'90s," she said. <b class="x">"Hi"</b>', out: '“It’s the ’90s,” she said. <b class="x">“Hi”</b>' },
  },
  {
    id: 'straight-quotes', name: msg('Straighten Quotes'), cat: 'text',
    desc: msg('Replace curly quotes, long dashes and ellipsis characters with plain keyboard punctuation.'),
    tags: ['dumb quotes', 'remove smart quotes', 'word cleanup', 'replace em dash'],
    opts: [
      { id: 'dashes', type: 'bool', label: msg('Also replace dashes'), default: true },
      { id: 'ellipses', type: 'bool', label: msg('Also replace ellipses and odd spaces'), default: true },
      { id: 'guillemets', type: 'bool', label: msg('Also replace « » quotes'), default: false },
    ],
    run(input, o) {
      let s = input.replace(/[“”„‟″〝〞＂]/g, '"').replace(/[‘’‚‛′＇]/g, "'");
      if (o.guillemets) s = s.replace(/«[\u00a0\u202f ]?|[\u00a0\u202f ]?»/g, '"').replace(/‹[\u00a0\u202f ]?|[\u00a0\u202f ]?›/g, "'");
      if (o.dashes) s = s.replace(/[—―]/g, '--').replace(/[‐‑‒–−]/g, '-');
      if (o.ellipses) s = s.replace(/…/g, '...').replace(/[\u00a0\u2007\u2009\u202f]/g, ' ');
      return s;
    },
    example: { in: '“Wait…” — it’s 5–10', out: '"Wait..." -- it\'s 5-10' },
  },
  {
    id: 'strip-html', name: msg('Strip HTML Tags'), cat: 'text', eachLine: false,
    desc: msg('Extract readable text from HTML, removing tags, scripts, styles and comments.'),
    tags: ['html to text', 'remove tags', 'plain text from html'],
    run: (input) => stripHtml(input),
    example: { in: '<style>p{}</style><h1>Hi &amp; bye</h1>\n<p>One <b>bold</b><br>two</p><ul>\n  <li>a</li>\n</ul><script>x()</script>', out: 'Hi & bye\n\nOne bold\ntwo\n\n- a' },
  },
  {
    id: 'remove-markdown', name: msg('Remove Markdown Formatting'), cat: 'text', eachLine: false,
    desc: msg('Convert Markdown into clean plain text for emails, posts and chat boxes.'),
    tags: ['markdown to text', 'strip markdown', 'unformat', 'remove asterisks'],
    opts: [
      { id: 'links', type: 'bool', label: msg('Keep link addresses'), default: false },
      { id: 'images', type: 'bool', label: msg('Keep image descriptions'), default: true },
      { id: 'bullets', type: 'bool', label: msg('Keep list bullets'), default: true },
    ],
    run: (input, o) => stripMarkdown(input, o),
    example: { in: '# Title\n\n**Bold** and *it* with [a link](https://x.test) and `a_b_c`.\n\n> quote\n* item', out: 'Title\n\nBold and it with a link and a_b_c.\n\nquote\n- item' },
  },
  {
    id: 'strip-ansi', name: msg('Strip ANSI Codes'), cat: 'text', eachLine: false,
    desc: msg('Remove terminal color and cursor escape sequences from logs and command output.'),
    tags: ['terminal colors', 'escape sequences', 'clean logs', 'vt100'],
    run(input) {
      // A lone carriage return redraws the line, so only what follows the last one stays visible.
      return input.replace(ANSI, '').split('\n').map((line) => {
        const end = line.endsWith('\r') ? '\r' : '';
        const body = end ? line.slice(0, -1) : line;
        return body.slice(body.lastIndexOf('\r') + 1) + end;
      }).join('\n').replace(/[\u0000-\u0007\u000b\u000e-\u001a\u001c-\u001f]/g, '');
    },
    example: { in: '\u001b[1;32mOK\u001b[0m done \u001b]0;title\u0007\n10%\r100%', out: 'OK done \n100%' },
  },
  {
    id: 'filter-characters', name: msg('Remove or Keep Characters'), cat: 'text',
    desc: msg('Delete or keep only letters, digits, punctuation, symbols, spaces, non-ASCII or your own set.'),
    tags: ['remove punctuation', 'remove numbers', 'remove special characters', 'letters only', 'alphanumeric', 'tr -d'],
    opts: [
      { id: 'mode', type: 'select', label: msg('Mode'), default: 'remove', choices: [['remove', msg('Remove the selected characters')], ['keep', msg('Keep only the selected characters')]] },
      { id: 'letters', type: 'bool', label: msg('Letters'), default: false },
      { id: 'digits', type: 'bool', label: msg('Digits'), default: false },
      { id: 'punctuation', type: 'bool', label: msg('Punctuation'), default: true },
      { id: 'symbols', type: 'bool', label: msg('Symbols'), default: false },
      { id: 'spaces', type: 'bool', label: msg('Spaces and tabs'), default: false },
      { id: 'nonascii', type: 'bool', label: msg('Non-ASCII characters'), default: false },
      { id: 'custom', type: 'text', label: msg('Other characters (ranges like a-f work)'), default: '' },
    ],
    run(input, o) {
      const tests = [
        o.letters && ((c) => /^\p{L}/u.test(c)),
        o.digits && ((c) => /^\p{Nd}/u.test(c)),
        o.punctuation && ((c) => /^\p{P}/u.test(c)),
        o.symbols && ((c) => /^\p{S}/u.test(c)),
        o.spaces && ((c) => /^[^\S\r\n]$/.test(c)),
        o.nonascii && ((c) => /[^\x00-\x7f]/.test(c)),
      ].filter(Boolean);
      if (o.custom) {
        const set = new Set(expandSet(o.custom));
        tests.push((c) => set.has(c));
      }
      const keeping = o.mode === 'keep';
      // Line breaks always survive, so lists stay lists. Combining marks follow their letter.
      return graphemes(input).filter((c) => /^[\r\n]+$/.test(c) || tests.some((test) => test(c)) === keeping).join('');
    },
    example: { in: 'Hello, world! (2026)', out: 'Hello world 2026' },
  },
  {
    id: 'translate-characters', name: msg('Translate Characters (tr)'), cat: 'text',
    desc: msg('Map, delete or squeeze individual characters using sets and ranges, like the tr command.'),
    tags: ['tr', 'character map', 'substitute characters', 'caesar', 'tr -s'],
    opts: [
      { id: 'from', type: 'text', label: msg('Characters to find (like a-z)'), default: 'a-z' },
      { id: 'to', type: 'text', label: msg('Replace with'), default: 'A-Z' },
      { id: 'delete', type: 'bool', label: msg('Delete them instead'), default: false },
      { id: 'squeeze', type: 'bool', label: msg('Squeeze repeated characters'), default: false },
    ],
    run(input, o) {
      const from = expandSet(o.from);
      const to = expandSet(o.to);
      const map = new Map(from.map((c, i) => [c, to.length ? to[Math.min(i, to.length - 1)] : c]));
      const squeeze = new Set(o.squeeze ? (!o.delete && to.length ? to : from) : []);
      let out = chars(input).map((c) => (map.has(c) ? (o.delete ? '' : map.get(c)) : c)).join('');
      if (squeeze.size) {
        let previous = '';
        out = chars(out).filter((c) => {
          const repeat = c === previous && squeeze.has(c);
          previous = c;
          return !repeat;
        }).join('');
      }
      return out;
    },
    example: { in: 'hello world', out: 'HELLO WORLD' },
  },

  // ---- emoji and playful text -------------------------------------------------
  {
    id: 'remove-emoji', name: msg('Remove Emoji'), cat: 'text',
    desc: msg('Strip every emoji, including flags, skin tones and combined sequences.'),
    tags: ['emoji remover', 'delete emojis', 'clean text'],
    opts: [{ id: 'tidy', type: 'bool', label: msg('Tidy leftover spaces'), default: true }],
    run(input, o) {
      const marked = replaceEmoji(input, () => '\u0003');
      if (!o.tidy) return marked.replace(/\u0003/g, '');
      return marked.replace(/^(?:\u0003+[ \t]*)+/gm, '').replace(/(?<![ \t\u0003])(?:[ \t]*\u0003)+(?=[ \t]|$|[.,!?;:])/gm, '').replace(/\u0003/g, '');
    },
    example: { in: '🎉 Launch day 🚀🚀! Team 👨\u200d👩\u200d👧 🇯🇵 ok 👍🏽 © 2026', out: 'Launch day! Team ok © 2026' },
  },
  {
    id: 'extract-emoji', name: msg('Extract Emoji'), cat: 'text', eachLine: false,
    desc: msg('List or count the emoji used in a text.'),
    tags: ['emoji counter', 'find emojis'],
    opts: [{ id: 'output', type: 'select', label: msg('Output'), default: 'list', choices: [['list', msg('List')], ['counts', msg('Counts')], ['joined', msg('One line')]] }],
    run(input, o) {
      const found = [];
      replaceEmoji(input, (m) => { found.push(m); return m; });
      if (o.output === 'joined') return found.join('');
      if (o.output === 'list') return found.join('\n');
      const counts = new Map();
      for (const e of found) counts.set(e, (counts.get(e) || 0) + 1);
      return [...counts].sort((a, b) => b[1] - a[1]).map(([e, n]) => `${n}\t${e}`).join('\n');
    },
    example: { in: 'yes 👍 no 👎 yes 👍', opts: { output: 'counts' }, out: '2\t👍\n1\t👎' },
  },
  {
    id: 'fancy-text', name: msg('Fancy Text Generator'), cat: 'text',
    desc: msg('Style text with Unicode bold, italic, script, bubble, small caps and more, to paste into bios and posts.'),
    tags: ['font generator', 'bold text', 'italic', 'cursive', 'bubble letters', 'small caps', 'strikethrough', 'underline', 'aesthetic', 'social bio'],
    opts: [{ id: 'style', type: 'select', label: msg('Style'), default: 'all', choices: [['all', msg('Show every style')], ...STYLE_CHOICES] }],
    run(input, o) {
      if (o.style !== 'all') {
        guard(input.length * 4);
        return fancy(input, o.style);
      }
      if (input.length > 100_000) throw new ToolError(t('The result would be too large.'));
      return input ? STYLE_CHOICES.map(([id]) => fancy(input, id)).join('\n') : '';
    },
    view(el, output, o, { h, copy, input }) {
      if (o.style !== 'all' || typeof input !== 'string' || !input || input.length > 500) return;
      el.append(h('div.table-wrap', h('table', h('tbody', STYLE_CHOICES.map(([id, label]) => {
        const styled = fancy(input, id);
        return h('tr', h('th', t(label)), h('td', styled), h('td', h('button.btn.small', { type: 'button', onclick: () => copy(styled) }, t('Copy'))));
      })))));
    },
    example: { in: 'Blade hi 42', opts: { style: 'bold' }, out: '𝐁𝐥𝐚𝐝𝐞 𝐡𝐢 𝟒𝟐' },
  },
  {
    id: 'unfancy-text', name: msg('Fancy Text to Normal'), cat: 'text',
    desc: msg('Turn styled Unicode lettering, strikethrough and glitch text back into readable plain text.'),
    tags: ['remove formatting', 'normalize fonts', 'unzalgo', 'remove strikethrough', 'accessibility'],
    run(input) {
      // Marks that spell real words are at most two deep; decorations are removed outright.
      // Not after symbols: a combining slash is also how ≠ decomposes.
      const bare = input.normalize('NFD').replace(/(^|[^\p{S}̲-̸])[̲-̸̅҉⃒-⃰]+/gu, '$1');
      const calm = bare.replace(/\p{M}{3,}/gu, '').normalize('NFC');
      const mapped = chars(calm).map((c) => REVERSE.get(c) ?? c).join('');
      return mapped.replace(/[\u{1d400}-\u{1d7ff}ℂℊℋℌℍℎℐℑℒℓℕℙℚℛℜℝℤℨℬℭℯℰℱℳℴ　！-～]+/gu, (run) => run.normalize('NFKC'));
    },
    example: { in: '𝐁𝐨𝐥𝐝 ⓒⓘⓡⓒⓛⓔ ｗｉｄｅ s\u0336t\u0336 ᴄᴀᴘs z\u0300\u0301\u0302\u0303algo café', out: 'Bold circle wide st caps zalgo café' },
  },
  {
    id: 'zalgo-text', name: msg('Zalgo Glitch Text'), cat: 'text', live: false,
    desc: msg('Corrupt text with stacked combining marks for a glitchy, creepy look.'),
    tags: ['glitch text', 'cursed text', 'creepy font'],
    opts: [
      { id: 'amount', type: 'range', label: msg('Intensity'), default: 4, min: 1, max: 20 },
      { id: 'above', type: 'bool', label: msg('Above'), default: true },
      { id: 'middle', type: 'bool', label: msg('Middle'), default: false },
      { id: 'below', type: 'bool', label: msg('Below'), default: true },
    ],
    run(input, o) {
      const random = randomSource();
      const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => String.fromCharCode(a + i));
      const pools = [o.above && range(0x300, 0x314), o.middle && range(0x334, 0x338), o.below && range(0x323, 0x333)].filter(Boolean);
      guard(input.length * (1 + o.amount * pools.length));
      return graphemes(input).map((g) => (g.trim()
        ? g + pools.map((pool) => Array.from({ length: 1 + Math.floor(random() * o.amount) }, () => pool[Math.floor(random() * pool.length)]).join('')).join('')
        : g)).join('');
    },
    example: { in: 'hi', match: /^h\p{M}+i\p{M}+$/u },
  },
  {
    id: 'upside-down-text', name: msg('Upside Down Text'), cat: 'text',
    desc: msg('Flip text upside down, or mirror it backwards, using Unicode look-alikes.'),
    tags: ['flip text', 'rotate 180', 'mirror text'],
    run(input) {
      return input.split('\n').map((line) => graphemes(line).reverse().map((g) => FLIP.get(g) ?? g).join('')).reverse().join('\n');
    },
    example: { in: 'Hello, World!', out: '¡plɹoM \'ollǝH' },
  },
  {
    id: 'reverse-text', name: msg('Reverse Text'), cat: 'text',
    desc: msg('Reverse characters, word order or the letters inside each word, keeping emoji intact.'),
    tags: ['backwards', 'rev', 'mirror words', 'flip string'],
    opts: [{ id: 'mode', type: 'select', label: msg('Reverse'), default: 'characters', choices: [['characters', msg('Characters')], ['words', msg('Word order')], ['letters', msg('Letters in each word')]] }],
    run(input, o) {
      const flip = (s) => graphemes(s).reverse().join('');
      return eachOf(input, (line) => {
        if (o.mode === 'characters') return flip(line);
        if (o.mode === 'letters') return line.replace(/\S+/g, flip);
        const lead = /^\s*/.exec(line)[0];
        const body = line.slice(lead.length).trimEnd();
        return lead + body.split(/(\s+)/).reverse().join('') + line.slice(lead.length + body.length);
      });
    },
    example: { in: 'abc 👍🏽 é', out: 'é 👍🏽 cba' },
  },
  {
    id: 'scramble-words', name: msg('Scramble Words'), cat: 'text', live: false,
    desc: msg('Shuffle the letters inside each word, or the order of the words, for puzzles and readability demos.'),
    tags: ['anagram', 'jumble', 'word puzzle', 'shuffle words'],
    opts: [
      { id: 'mode', type: 'select', label: msg('Mode'), default: 'inner', choices: [['inner', msg('Keep first and last letters')], ['letters', msg('All letters')], ['order', msg('Word order')]] },
      { id: 'seed', type: 'int', label: msg('Seed (0 = random)'), default: 0, min: 0, max: 4294967295 },
    ],
    run(input, o) {
      const random = randomSource(o.seed);
      const mix = (list) => {
        const out = list.slice();
        for (let i = out.length - 1; i > 0; i--) {
          const j = Math.floor(random() * (i + 1));
          [out[i], out[j]] = [out[j], out[i]];
        }
        return out;
      };
      if (o.mode === 'order') return mapLines(input, (lines) => lines.map((l) => mix(l.split(/\s+/).filter(Boolean)).join(' ')));
      return input.replace(/[\p{L}\p{M}]+/gu, (word) => {
        const list = graphemes(word);
        if (o.mode === 'letters') return mix(list).join('');
        return list.length < 4 ? word : list[0] + mix(list.slice(1, -1)).join('') + list.at(-1);
      });
    },
    example: { in: 'reading scrambled words', opts: { seed: 3 }, match: /^r\w{5}g s\w{7}d w\w{3}s$/ },
  },

  // ---- spelled and tapped alphabets -------------------------------------------
  {
    id: 'nato-alphabet', name: msg('NATO Phonetic Alphabet'), cat: 'text', eachLine: false,
    desc: msg('Spell text as Alfa Bravo Charlie code words, or decode the code words back into letters.'),
    tags: ['phonetic spelling', 'radio alphabet', 'alpha bravo', 'icao'],
    opts: [directionOpt(msg('Text to code words'), msg('Code words to text'))],
    run(input, o) {
      const tokens = input.trim().split(/\s+/).filter(Boolean);
      const known = (w) => w === '/' || NATO_REVERSE.has(w.toLowerCase().replace(/-/g, ''));
      const decode = o.direction === 'decode' || (o.direction === 'auto' && tokens.length > 0 && tokens.every(known));
      return mapLines(input, (lines) => lines.map((line) => {
        if (decode) {
          return line.trim().split(/\s+/).filter(Boolean).map((w) => {
            if (w === '/') return ' ';
            const hit = NATO_REVERSE.get(w.toLowerCase().replace(/-/g, '') || '-');
            if (hit === undefined) throw new ToolError(t('"{word}" is not a code word.', { word: w }));
            return hit;
          }).join('');
        }
        guard(line.length * 10);
        return stripAccents(line).trim().split(/\s+/)
          .map((word) => chars(word).map((c) => NATO[c.toUpperCase()] ?? NATO_SYMBOLS[c] ?? c).join(' ')).join(' / ');
      }));
    },
    example: { in: 'SOS 42', out: 'Sierra Oscar Sierra / Four Two' },
  },
  {
    id: 'morse-encode', name: msg('Text to Morse Code'), cat: 'text', eachLine: false,
    desc: msg('Translate text into International Morse code.'),
    tags: ['morse translator', 'dots and dashes', 'cw'],
    opts: [{ id: 'unknown', type: 'select', label: msg('Characters with no equivalent'), default: 'error', choices: [['error', msg('Report an error')], ['remove', msg('Remove')]] }],
    run(input, o) {
      guard(input.length * 8);
      return mapLines(input, (lines) => lines.map((line) => line.trim().split(/\s+/).map((word) => chars(word.toUpperCase()).map((c) => {
        const key = { '’': "'", '‘': "'", '“': '"', '”': '"', '–': '-', '—': '-' }[c] ?? c;
        const code = MORSE[key] ?? MORSE[stripAccents(key)];
        if (code) return code;
        if (o.unknown === 'remove') return '';
        throw new ToolError(t('Morse code has no sign for "{char}".', { char: c }));
      }).filter(Boolean).join(' ')).filter(Boolean).join(' / ')));
    },
    example: { in: 'SOS help!', out: '... --- ... / .... . .-.. .--. -.-.--' },
  },
  {
    id: 'morse-decode', name: msg('Morse Code to Text'), cat: 'text', eachLine: false,
    desc: msg('Decode dots and dashes back into letters. Separate letters with spaces and words with a slash.'),
    tags: ['morse translator', 'decode morse', 'cw'],
    run(input) {
      return mapLines(input, (lines) => lines.map((line) => line
        .replace(/[·•∙⋅*]/g, '.').replace(/[−–—_‐]/g, '-').replace(/…/g, '...')
        .trim().split(/\s*[/|]\s*|\s{3,}/)
        .map((word) => word.split(/\s+/).filter(Boolean).map((code) => {
          const hit = MORSE_REVERSE.get(code);
          if (hit === undefined) throw new ToolError(t('"{word}" is not a Morse code sign.', { word: code.slice(0, 20) }));
          return hit;
        }).join('')).filter(Boolean).join(' ')));
    },
    example: { in: '... --- ... / .... . .-.. .--.', out: 'SOS HELP' },
  },
];
