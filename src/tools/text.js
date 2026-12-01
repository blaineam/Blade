// Text pack, part 1: shared helpers (named exports used by the other text-*.js files),
// letter case and whitespace.
import { t, msg } from '../core/i18n.js';
import { ToolError } from '../core/values.js';

// ---- shared helpers ----------------------------------------------------------

const MAX_OUTPUT = 20_000_000;

/** Options can come from a stranger's link, so anything that multiplies the input is capped. */
export function guard(size) {
  if (size > MAX_OUTPUT) throw new ToolError(t('The result would be too large.'));
}

/** Lines of a text. A final newline is not an extra empty line; join() puts it and CRLF back. */
export function splitLines(text) {
  if (text === '') return { lines: [], join: (out) => out.join('\n') };
  const eol = text.includes('\r\n') ? '\r\n' : text.includes('\n') || !text.includes('\r') ? '\n' : '\r';
  const lines = text.split(/\r\n|\r|\n/);
  const trailing = lines.length > 1 && lines.at(-1) === '';
  if (trailing) lines.pop();
  return { lines, join: (out) => out.join(eol) + (trailing && out.length ? eol : '') };
}

export const linesOf = (text) => splitLines(text).lines;

/** Run a lines-in, lines-out transform. */
export function mapLines(text, fn) {
  const { lines, join } = splitLines(text);
  return join(fn(lines));
}

export const eachOf = (text, fn) => mapLines(text, (lines) => {
  let total = 0;
  return lines.map((line, i) => {
    const out = fn(line, i);
    guard((total += out.length));
    return out;
  });
});

/** Backslash escapes typed into a one-line option field. */
export const unescapeText = (s) => s.replace(/\\(u\{[0-9a-fA-F]{1,6}\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[ntr0\\])/g, (m, c) => {
  if (c.length === 1) return { n: '\n', t: '\t', r: '\r', 0: '\0', '\\': '\\' }[c];
  const code = parseInt(c.replace(/[ux{}]/g, ''), 16);
  return code <= 0x10ffff ? String.fromCodePoint(code) : m;
});

export const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Unicode mode when the pattern allows it, so \p{L} works; otherwise the lenient legacy mode. */
export function compileRegex(source, flags = '') {
  try {
    return new RegExp(source, `${flags}u`);
  } catch {
    try {
      return new RegExp(source, flags);
    } catch (error) {
      throw new ToolError(t('Invalid regular expression: {error}', { error: error.message }));
    }
  }
}

export const chars = (s) => Array.from(s);

let segmenter;
export function graphemes(s) {
  // eslint-disable-next-line no-control-regex
  if (/^[\x00-\x7f]*$/.test(s) && !s.includes('\r')) return s.split('');
  segmenter ||= new Intl.Segmenter(undefined, { granularity: 'grapheme' });
  return Array.from(segmenter.segment(s), (x) => x.segment);
}

const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\u33ff\u3400-\u4dbf\u4e00-\u9fff\ua000-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6\u{1f300}-\u{1f64f}\u{1f900}-\u{1f9ff}\u{20000}-\u{3fffd}]|\p{Emoji_Presentation}/u;

/** Columns a string takes in a monospaced font. */
export function width(s) {
  // eslint-disable-next-line no-control-regex
  if (/^[\x20-\x7e]*$/.test(s)) return s.length;
  let n = 0;
  for (const g of graphemes(s)) n += WIDE.test(g) ? 2 : /^[\p{Mn}\p{Cf}]+$/u.test(g) ? 0 : 1;
  return n;
}

export function pad(s, size, side = 'right', fill = ' ') {
  const gap = size - width(s);
  if (gap <= 0) return s;
  const unit = chars(fill || ' ');
  const make = (n) => unit.join('').repeat(Math.ceil(n / unit.length)).length === n
    ? unit.join('').repeat(Math.ceil(n / unit.length))
    : Array.from({ length: n }, (_, i) => unit[i % unit.length]).join('');
  if (side === 'left') return make(gap) + s;
  if (side === 'both') return make(Math.floor(gap / 2)) + s + make(Math.ceil(gap / 2));
  return s + make(gap);
}

/** A seeded generator when seed is not 0, otherwise the platform's strong randomness. */
export function randomSource(seed = 0) {
  if (!seed) {
    const buf = new Uint32Array(1);
    return () => globalThis.crypto.getRandomValues(buf)[0] / 2 ** 32;
  }
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = a;
    x = Math.imul(x ^ (x >>> 15), x | 1);
    x ^= x + Math.imul(x ^ (x >>> 7), x | 61);
    return ((x ^ (x >>> 14)) >>> 0) / 2 ** 32;
  };
}

export function shuffle(list, random = randomSource()) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export const ignoreCaseOpt = (def = false) => ({ id: 'ignorecase', type: 'bool', label: msg('Ignore case'), default: def });

// ---- delimited columns ---------------------------------------------------------

export const delimiterOpts = (def = 'whitespace') => [
  {
    id: 'delimiter', type: 'select', label: msg('Delimiter'), default: def,
    choices: [['whitespace', msg('Whitespace')], ['tab', msg('Tab')], ['comma', msg('Comma')], ['semicolon', msg('Semicolon')],
      ['pipe', msg('Pipe')], ['colon', msg('Colon')], ['space', msg('Space')], ['custom', msg('Custom')]],
  },
  { id: 'custom', type: 'text', label: msg('Custom delimiter'), default: '' },
];

const DELIMITERS = { tab: '\t', comma: ',', semicolon: ';', pipe: '|', colon: ':', space: ' ' };

export function delimiterOf(o) {
  if (o.delimiter === 'whitespace') return null;
  if (o.delimiter === 'custom') {
    const custom = unescapeText(o.custom || '');
    if (!custom) throw new ToolError(t('Enter a custom delimiter.'));
    return custom;
  }
  return DELIMITERS[o.delimiter];
}

/** Split one row. Comma, semicolon and tab rows understand "quoted, fields". null means whitespace. */
export function splitRow(line, delim) {
  if (delim === null) {
    const s = line.trim();
    return s ? s.split(/\s+/) : [];
  }
  if (![',', ';', '\t'].includes(delim) || !line.includes('"')) return line.split(delim);
  const out = [];
  let i = 0;
  for (;;) {
    let field = '';
    if (line[i] === '"') {
      i++;
      while (i < line.length) {
        if (line[i] === '"') {
          if (line[i + 1] === '"') { field += '"'; i += 2; continue; }
          i++;
          break;
        }
        field += line[i++];
      }
    }
    const next = line.indexOf(delim, i);
    field += line.slice(i, next < 0 ? line.length : next);
    out.push(field);
    if (next < 0) return out;
    i = next + 1;
  }
}

export function joinRow(fields, delim) {
  if (![',', ';', '\t'].includes(delim)) return fields.join(delim);
  return fields.map((f) => (f.includes(delim) || /["\r\n]/.test(f) ? `"${f.replace(/"/g, '""')}"` : f)).join(delim);
}

// ---- words and cases -----------------------------------------------------------

const WORD_PARTS = new RegExp([
  '(?<![\\p{L}\\p{N}])\\p{N}+(?:\\p{Ll}\\p{M}*)+', // 2fa, 3rd
  '(?:\\p{Lu}\\p{M}*)+(?=\\p{Lu}\\p{M}*\\p{Ll})', // the XML in XMLParser
  '(?:\\p{Lu}\\p{M}*)?(?:\\p{Ll}\\p{M}*)+\\p{N}*',
  '(?:\\p{Lu}\\p{M}*)+\\p{N}*',
  '\\p{N}+',
  '(?:[\\p{Lo}\\p{Lm}\\p{Lt}]\\p{M}*)+\\p{N}*',
].join('|'), 'gu');

/** The words inside "someIdentifier_or a phrase-like THIS". */
export const identifierWords = (s) => s.normalize('NFC').replace(/(?<=\p{L})['’](?=\p{L})/gu, '').match(WORD_PARTS) || [];

const upper = (s) => s.toUpperCase();
const lower = (s) => s.toLowerCase();
const capital = (s) => s.replace(/\p{L}/u, upper);
const cap = (w) => capital(lower(w));

const PROGRAMMER = {
  camel: (w) => w.map((x, i) => (i ? cap(x) : lower(x))).join(''),
  pascal: (w) => w.map(cap).join(''),
  snake: (w) => w.map(lower).join('_'),
  constant: (w) => w.map(upper).join('_'),
  kebab: (w) => w.map(lower).join('-'),
  cobol: (w) => w.map(upper).join('-'),
  train: (w) => w.map(cap).join('-'),
  ada: (w) => w.map(cap).join('_'),
  camelsnake: (w) => w.map((x, i) => (i ? cap(x) : lower(x))).join('_'),
  dot: (w) => w.map(lower).join('.'),
  path: (w) => w.map(lower).join('/'),
  flat: (w) => w.map(lower).join(''),
  upperflat: (w) => w.map(upper).join(''),
  words: (w) => w.map(lower).join(' '),
};

const MINOR_SHORT = 'a an and as at but by for if in nor of off on or per so the to up via v vs yet';
const PREPOSITIONS = 'aboard about above across after against along amid among around as at before behind below beneath beside between beyond by despite down during except for from in inside into like near of off on onto out outside over past per since than through throughout till to toward towards under underneath unlike until up upon via with within without';
const STYLES = {
  ap: { minor: new Set(MINOR_SHORT.split(' ')), last: true },
  apa: { minor: new Set(MINOR_SHORT.split(' ')), last: false },
  chicago: { minor: new Set(`${PREPOSITIONS} a an the and but or nor for to as v vs`.split(' ')), last: true },
  mla: { minor: new Set(`${PREPOSITIONS} a an the and but or nor for so yet to v vs`.split(' ')), last: true },
  every: { minor: new Set(), last: true },
};

function titleLine(line, style, keep) {
  const rule = STYLES[style];
  // Shouted input has no casing worth keeping.
  const preserve = keep && /\p{Ll}/u.test(line);
  const tokens = [...line.matchAll(/[\p{L}\p{N}][\p{L}\p{N}\p{M}'’.]*/gu)];
  let out = '';
  let at = 0;
  tokens.forEach((m, i) => {
    const word = m[0];
    const before = line.slice(at, m.index);
    out += before;
    at = m.index + word.length;
    const bare = word.replace(/(?<!\.)\.+$/, '');
    // example.com, file.txt: leave dotted names alone.
    if (/\p{L}\p{L}\.\p{L}\p{L}/u.test(bare)) { out += word; return; }
    if (preserve && /^.+\p{Lu}/u.test(word)) { out += word; return; }
    const first = i === 0 || /[:.!?—–]["'”’)\]]*\s*["'“‘([]*$/.test(before);
    const last = rule.last && i === tokens.length - 1;
    const joinedAfter = line[at] === '-';
    const minor = rule.minor.has(lower(bare)) && !first && !last && !(joinedAfter && !before.endsWith('-'));
    out += minor ? lower(word) : cap(word);
  });
  return out + line.slice(at);
}

function sentenceCase(text, keep) {
  const preserve = keep && /\p{Ll}/u.test(text);
  let s = preserve
    ? text.replace(/[\p{L}\p{M}'’]+/gu, (w) => (/^.+\p{Lu}/u.test(w) ? w : lower(w)))
    : lower(text);
  // Only the start of a whitespace run is tried, which keeps long runs of blank lines linear.
  s = s.replace(/(^\s*|(?<!\s)\s+)(["'“‘([¿¡]{0,8})(\p{Ll})/gu, (m, space, quotes, letter, at, whole) => {
    const before = whole.slice(Math.max(0, at - 12), at);
    const starts = at === 0 || /\n[ \t\r]*\n/.test(space)
      || (/[.!?…]["'”’)\]]{0,4}$/.test(before) && !/\b(?:e\.g|i\.e|vs)\.$/i.test(before));
    return starts ? space + quotes + upper(letter) : m;
  }).replace(/([。！？]\s*)(\p{Ll})/gu, (m, a, b) => a + upper(b));
  return s.replace(/(?<![\p{L}\p{N}.])i(?=$|[\s,;:!?]|['’](?:m|ll|ve|d)(?!\p{L})|\.(?!\p{L}))/gu, 'I');
}

const alternate = (text) => {
  let n = 0;
  return text.replace(/\p{L}/gu, (c) => (n++ % 2 ? upper(c) : lower(c)));
};
const swapCase = (text) => text.replace(/\p{L}/gu, (c) => (c === lower(c) ? upper(c) : lower(c)));

export function convertCase(text, mode) {
  if (Object.hasOwn(PROGRAMMER, mode)) {
    return text.split(/(\r\n|\r|\n)/).map((part, i) => {
      if (i % 2) return part;
      const indent = /^[ \t]*/.exec(part)[0];
      return indent + PROGRAMMER[mode](identifierWords(part));
    }).join('');
  }
  switch (mode) {
    case 'upper': return upper(text);
    case 'lower': return lower(text);
    case 'title': return text.split('\n').map((l) => titleLine(l, 'chicago', true)).join('\n');
    case 'sentence': return sentenceCase(text, false);
    case 'capitalize': return lower(text).replace(/(?<![\p{L}\p{N}\p{M}'’])\p{L}/gu, upper);
    case 'alternating': return alternate(text);
    default: return swapCase(text);
  }
}

// ---- whitespace ----------------------------------------------------------------

const HORIZONTAL = /[^\S\r\n]+/g;
const sideOpt = {
  id: 'side', type: 'select', label: msg('Side'), default: 'both',
  choices: [['both', msg('Both sides')], ['start', msg('Start only')], ['end', msg('End only')]],
};

function expandTabs(line, size) {
  if (!line.includes('\t')) return line;
  let out = '';
  let column = 0;
  line.split('\t').forEach((part, i, parts) => {
    out += part;
    column += width(part);
    if (i < parts.length - 1) {
      const n = size - (column % size);
      out += ' '.repeat(n);
      column += n;
    }
    guard(out.length);
  });
  return out;
}

const commonIndent = (lines) => {
  let common = null;
  for (const line of lines) {
    if (!line.trim()) continue;
    const indent = /^[ \t]*/.exec(line)[0];
    if (common === null) common = indent;
    let i = 0;
    while (i < common.length && common[i] === indent[i]) i++;
    common = common.slice(0, i);
    if (!common) break;
  }
  return common || '';
};

const tabSizeOpt = { id: 'size', type: 'int', label: msg('Tab width'), default: 4, min: 1, max: 16 };

export default [
  {
    id: 'case-convert', name: msg('Case Converter'), cat: 'text',
    desc: msg('Convert text to upper, lower, title, sentence, camelCase, snake_case, kebab-case and many other cases.'),
    tags: ['uppercase', 'lowercase', 'camel case', 'pascal', 'snake case', 'kebab case', 'constant case', 'screaming', 'capitalize', 'dot case', 'train case', 'alternating', 'swap case', 'toggle case'],
    opts: [{
      id: 'to', type: 'select', label: msg('Convert to'), default: 'title',
      choices: [
        ['upper', msg('UPPER CASE')], ['lower', msg('lower case')], ['title', msg('Title Case')], ['sentence', msg('Sentence case')],
        ['capitalize', msg('Capitalize Each Word')], ['camel', 'camelCase'], ['pascal', 'PascalCase'], ['snake', 'snake_case'],
        ['constant', 'CONSTANT_CASE'], ['kebab', 'kebab-case'], ['cobol', 'COBOL-CASE'], ['train', 'Train-Case'], ['ada', 'Ada_Case'],
        ['camelsnake', 'camel_Snake_Case'], ['dot', 'dot.case'], ['path', 'path/case'], ['flat', 'flatcase'], ['upperflat', 'UPPERFLATCASE'],
        ['words', msg('separate words')], ['alternating', msg('aLtErNaTiNg cAsE')], ['swap', msg('sWAP cASE')],
      ],
    }],
    run: (input, o) => convertCase(input, o.to),
    example: { in: 'hello world from blade', opts: { to: 'camel' }, out: 'helloWorldFromBlade' },
  },
  {
    id: 'title-case', name: msg('Title Case Capitalizer'), cat: 'text',
    desc: msg('Capitalize headlines following AP, APA, Chicago or MLA style rules for short words.'),
    tags: ['headline', 'capitalization', 'ap style', 'apa', 'chicago', 'mla'],
    opts: [
      {
        id: 'style', type: 'select', label: msg('Style'), default: 'chicago',
        choices: [['ap', 'AP'], ['apa', 'APA'], ['chicago', 'Chicago'], ['mla', 'MLA'], ['every', msg('Capitalize Each Word')]],
      },
      { id: 'keep', type: 'bool', label: msg('Keep existing capitals (iPhone, NASA)'), default: true },
    ],
    run: (input, o) => input.split('\n').map((line) => titleLine(line, o.style, o.keep)).join('\n'),
    example: { in: 'the lord of the rings: a tale of the ring', out: 'The Lord of the Rings: A Tale of the Ring' },
  },
  {
    id: 'sentence-case', name: msg('Sentence Case Fixer'), cat: 'text',
    desc: msg('Fix shouting or messy capitals: capitalize the first letter of each sentence and the word “I”.'),
    tags: ['caps lock', 'fix capitals', 'decapitalize'],
    eachLine: true,
    opts: [{ id: 'keep', type: 'bool', label: msg('Keep existing capitals (iPhone, NASA)'), default: true }],
    run: (input, o) => sentenceCase(input, o.keep),
    example: { in: 'HELLO THERE. i THINK THIS IS FINE! ok?', opts: { keep: false }, out: 'Hello there. I think this is fine! Ok?' },
  },
  {
    id: 'random-case', name: msg('Random Case'), cat: 'text', live: false,
    desc: msg('Give every letter a random upper or lower case.'),
    tags: ['randomize capitals', 'mocking text'],
    run(input) {
      const random = randomSource();
      return input.replace(/\p{L}/gu, (c) => (random() < 0.5 ? lower(c) : upper(c)));
    },
    example: { in: 'abc', match: /^[aA][bB][cC]$/ },
  },

  // ---- whitespace ------------------------------------------------------------
  {
    id: 'trim-lines', name: msg('Trim Lines'), cat: 'text', eachLine: false,
    desc: msg('Remove spaces and tabs from the start and end of every line.'),
    tags: ['strip', 'whitespace', 'leading', 'trailing'],
    opts: [sideOpt],
    run: (input, o) => eachOf(input, (line) => (o.side === 'start' ? line.trimStart() : o.side === 'end' ? line.trimEnd() : line.trim())),
    example: { in: '  one  \n\ttwo\t\nthree ', out: 'one\ntwo\nthree' },
  },
  {
    id: 'remove-empty-lines', name: msg('Remove Empty Lines'), cat: 'text', eachLine: false,
    desc: msg('Delete blank lines from text or a list.'),
    tags: ['blank lines', 'delete empty rows'],
    opts: [{ id: 'whitespace', type: 'bool', label: msg('Lines with only spaces count as empty'), default: true }],
    run: (input, o) => mapLines(input, (lines) => lines.filter((l) => (o.whitespace ? l.trim() : l) !== '')),
    example: { in: 'a\n\n   \nb\n', out: 'a\nb\n' },
  },
  {
    id: 'squeeze-blank-lines', name: msg('Squeeze Blank Lines'), cat: 'text', eachLine: false,
    desc: msg('Collapse runs of blank lines into a limited number, like cat -s.'),
    tags: ['cat -s', 'collapse empty lines'],
    opts: [{ id: 'keep', type: 'int', label: msg('Blank lines to keep in a row'), default: 1, min: 0, max: 20 }],
    run: (input, o) => mapLines(input, (lines) => {
      let run = 0;
      return lines.filter((l) => {
        run = l.trim() ? 0 : run + 1;
        return run <= o.keep;
      });
    }),
    example: { in: 'a\n\n\n\nb', out: 'a\n\nb' },
  },
  {
    id: 'clean-whitespace', name: msg('Clean Up Whitespace'), cat: 'text', eachLine: false,
    desc: msg('Collapse double spaces, trim lines, replace odd Unicode spaces and tidy blank lines in one pass.'),
    tags: ['extra spaces', 'double space remover', 'normalize spaces', 'nbsp'],
    opts: [
      { id: 'collapse', type: 'bool', label: msg('Collapse repeated spaces'), default: true },
      { id: 'trim', type: 'bool', label: msg('Trim every line'), default: true },
      { id: 'indent', type: 'bool', label: msg('Keep indentation'), default: false },
      { id: 'blank', type: 'bool', label: msg('Merge repeated blank lines'), default: true },
      { id: 'punctuation', type: 'bool', label: msg('Remove spaces before punctuation'), default: false },
    ],
    run(input, o) {
      let out = input.replace(/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g, ' ').replace(/\u200b|\ufeff/g, '');
      out = eachOf(out, (line) => {
        const indent = o.indent ? /^[ \t]*/.exec(line)[0] : '';
        let s = line.slice(indent.length);
        if (o.collapse) s = s.replace(HORIZONTAL, ' ');
        if (o.punctuation) s = s.replace(/(?<=\S) +(?=[,.;:!?](?:\s|$))/g, '');
        if (o.trim) s = indent ? s.trimEnd() : s.trim();
        return s.trim() ? indent + s : o.trim ? '' : indent + s;
      });
      if (o.blank) out = mapLines(out, (lines) => lines.filter((l, i) => l.trim() || (i > 0 && lines[i - 1].trim())));
      return o.trim && o.blank ? out.replace(/(\r?\n){2,}$/, '$1') : out;
    },
    example: { in: '  Hello    world \u00a0 \n\n\n\n  bye  ', out: 'Hello world\n\nbye' },
  },
  {
    id: 'remove-whitespace', name: msg('Remove All Whitespace'), cat: 'text',
    desc: msg('Strip every space, tab and optionally line break out of text.'),
    tags: ['delete spaces', 'compact'],
    opts: [{ id: 'lines', type: 'bool', label: msg('Also remove line breaks'), default: true }],
    run: (input, o) => input.replace(o.lines ? /\s+/g : HORIZONTAL, ''),
    example: { in: '4111 1111\n1111 1111', out: '4111111111111111' },
  },
  {
    id: 'remove-line-breaks', name: msg('Remove Line Breaks'), cat: 'text', eachLine: false,
    desc: msg('Turn many lines into one, optionally keeping paragraphs separate.'),
    tags: ['newline remover', 'single line', 'one line'],
    opts: [
      { id: 'paragraphs', type: 'bool', label: msg('Keep paragraph breaks'), default: false },
      { id: 'with', type: 'text', label: msg('Replace line breaks with'), default: ' ' },
    ],
    run(input, o) {
      const glue = unescapeText(o.with);
      const flat = (block) => {
        const lines = linesOf(block).map((l) => l.trim()).filter(Boolean);
        guard(lines.length * glue.length);
        return lines.join(glue);
      };
      return o.paragraphs ? input.split(/(?:\r?\n[ \t]*){2,}/).map(flat).filter(Boolean).join('\n\n') : flat(input);
    },
    example: { in: 'one\ntwo\n\nthree\nfour', opts: { paragraphs: true }, out: 'one two\n\nthree four' },
  },
  {
    id: 'tabs-to-spaces', name: msg('Tabs to Spaces'), cat: 'text', eachLine: false,
    desc: msg('Expand tab characters into spaces, respecting tab stops.'),
    tags: ['expand', 'detab', 'indentation'],
    opts: [tabSizeOpt],
    run: (input, o) => eachOf(input, (line) => expandTabs(line, o.size)),
    example: { in: '\ta\tb', out: '    a   b' },
  },
  {
    id: 'spaces-to-tabs', name: msg('Spaces to Tabs'), cat: 'text', eachLine: false,
    desc: msg('Turn leading runs of spaces back into tabs.'),
    tags: ['unexpand', 'entab', 'indentation'],
    opts: [tabSizeOpt],
    run: (input, o) => eachOf(input, (line) => {
      const indent = /^[ \t]*/.exec(line)[0];
      const columns = expandTabs(indent, o.size).length;
      return '\t'.repeat(Math.floor(columns / o.size)) + ' '.repeat(columns % o.size) + line.slice(indent.length);
    }),
    example: { in: '        a  b', out: '\t\ta  b' },
  },
  {
    id: 'indent-lines', name: msg('Indent Lines'), cat: 'text', eachLine: false,
    desc: msg('Add indentation to every line.'),
    tags: ['shift right'],
    opts: [
      { id: 'count', type: 'int', label: msg('Indent size'), default: 2, min: 1, max: 100 },
      { id: 'tabs', type: 'bool', label: msg('Use tabs'), default: false },
    ],
    run(input, o) {
      const prefix = (o.tabs ? '\t' : ' ').repeat(o.count);
      return eachOf(input, (line) => (line ? prefix + line : line));
    },
    example: { in: 'a\n  b', out: '  a\n    b' },
  },
  {
    id: 'dedent-lines', name: msg('Remove Indentation'), cat: 'text', eachLine: false,
    desc: msg('Strip the indentation that all lines share, keeping nested structure intact.'),
    tags: ['dedent', 'unindent', 'outdent', 'shift left'],
    run: (input) => mapLines(input, (lines) => {
      const n = commonIndent(lines).length;
      return lines.map((l) => (l.trim() ? l.slice(n) : ''));
    }),
    example: { in: '    if x:\n        y()\n', out: 'if x:\n    y()\n' },
  },
  {
    id: 'line-endings', name: msg('Line Ending Converter'), cat: 'text', eachLine: false,
    desc: msg('Switch between Unix, Windows and classic Mac line endings, and manage the final newline and byte order mark.'),
    tags: ['crlf', 'lf', 'dos2unix', 'unix2dos', 'newline', 'bom', 'carriage return'],
    opts: [
      { id: 'to', type: 'select', label: msg('Line endings'), default: 'lf', choices: [['lf', 'LF (Unix, macOS)'], ['crlf', 'CRLF (Windows)'], ['cr', 'CR']] },
      {
        id: 'final', type: 'select', label: msg('Final newline'), default: 'keep',
        choices: [['keep', msg('Keep as is')], ['add', msg('Add')], ['remove', msg('Remove')]],
      },
      { id: 'bom', type: 'bool', label: msg('Add a byte order mark'), default: false },
    ],
    run(input, o) {
      const eol = { lf: '\n', crlf: '\r\n', cr: '\r' }[o.to];
      let s = input.replace(/^\ufeff/, '').replace(/\r\n|\r/g, '\n');
      if (o.final === 'add' && s && !s.endsWith('\n')) s += '\n';
      if (o.final === 'remove') s = s.replace(/(?<!\n)\n+$/, '');
      return (o.bom ? '\ufeff' : '') + s.replace(/\n/g, eol);
    },
    example: { in: 'a\r\nb\rc', out: 'a\nb\nc' },
  },
];
