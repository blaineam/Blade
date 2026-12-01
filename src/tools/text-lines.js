// Text pack, part 2: line and list operations, the shell-like half of the toolbox.
import { t, msg } from '../core/i18n.js';
import { ToolError, makeFile, utf8 } from '../core/values.js';
import {
  guard, splitLines, linesOf, mapLines, eachOf, unescapeText, escapeRegExp, compileRegex, chars, graphemes,
  width, pad, randomSource, shuffle, ignoreCaseOpt, delimiterOpts, delimiterOf, splitRow, joinRow,
} from './text.js';
import { scan } from './lib/tables/scan.js';

const reverseOpt = { id: 'reverse', type: 'bool', label: msg('Reverse order'), default: false };
const trimCompareOpt = { id: 'trim', type: 'bool', label: msg('Ignore surrounding spaces'), default: false };
const secondListOpt = { id: 'other', type: 'textarea', label: msg('Second list'), default: '', placeholder: msg('One item per line') };

const keyFn = (o) => (line) => {
  let key = o.trim ? line.trim() : line;
  key = key.normalize('NFC');
  return o.ignorecase ? key.toLowerCase() : key;
};

function firstNumber(line) {
  const m = /[-+]?(?:\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(?:e[-+]?\d+)?/i.exec(line);
  return m ? Number(m[0].replace(/,/g, '')) : null;
}

export function sortLines(lines, o) {
  if (o.method === 'random') return shuffle(lines);
  const collator = new Intl.Collator(undefined, {
    numeric: o.method === 'natural', sensitivity: o.ignorecase ? 'accent' : 'variant',
  });
  const fold = (s) => (o.ignorecase ? s.toLowerCase() : s);
  const code = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
  let compare;
  if (o.method === 'numeric') {
    compare = (a, b) => {
      const x = firstNumber(a);
      const y = firstNumber(b);
      if (x === null || y === null) return x === y ? collator.compare(a, b) : x === null ? 1 : -1;
      return x - y || collator.compare(a, b);
    };
  } else if (o.method === 'length') {
    const size = new Map(lines.map((l) => [l, chars(l).length]));
    compare = (a, b) => size.get(a) - size.get(b);
  } else if (o.method === 'codepoint') {
    // UTF-16 order differs from code point order only above the surrogates.
    const lift = (s) => s.replace(/[\ud800-\uffff]/g, (c) => String.fromCharCode(c >= '\ue000' ? c.charCodeAt(0) - 0x800 : c.charCodeAt(0) + 0x2000));
    compare = (a, b) => code(lift(fold(a)), lift(fold(b)));
  } else {
    compare = (a, b) => collator.compare(a, b);
  }
  const out = lines.slice().sort(compare);
  return o.reverse ? out.reverse() : out;
}

const numberStyle = (n, style, size) => {
  const s = String(n);
  if (style === 'zeros') return n < 0 ? `-${s.slice(1).padStart(size - 1, '0')}` : s.padStart(size, '0');
  if (style === 'spaces') return s.padStart(size, ' ');
  return s;
};

const QUOTES = {
  double: ['"', '"'], single: ["'", "'"], backtick: ['`', '`'], parens: ['(', ')'], brackets: ['[', ']'],
  braces: ['{', '}'], angle: ['<', '>'], curly: ['“', '”'], guillemets: ['«', '»'], cjk: ['「', '」'],
};

function wrapLine(line, size, breakWords, keepIndent) {
  if (width(line) <= size) return [line];
  const indent = keepIndent ? /^\s*(?:>\s*|[-*+]\s+|\d+[.)]\s+)?/.exec(line)[0] : '';
  const hang = indent.includes('>') ? indent : ' '.repeat(indent.length);
  const out = [];
  let current = indent;
  let used = width(indent);
  let empty = true;
  const flush = () => {
    out.push(current.trimEnd());
    guard(out.length * (hang.length + 1));
    current = hang;
    used = width(hang);
    empty = true;
  };
  for (const word of line.slice(indent.length).split(/[ \t]+/).filter(Boolean)) {
    const w = width(word);
    if (!empty && used + 1 + w > size) flush();
    if (breakWords && used + (empty ? 0 : 1) + w > size) {
      for (const g of graphemes(word)) {
        if (!empty && used + width(g) > size) flush();
        current += g;
        used += width(g);
        empty = false;
      }
      continue;
    }
    current += (empty ? '' : ' ') + word;
    used += w + (empty ? 0 : 1);
    empty = false;
  }
  if (!empty || !out.length) out.push(current.trimEnd());
  return out;
}

/** "1,3-5,-1" style selections. Returns zero-based indexes in the order written. */
export function parseSelection(spec, count) {
  const out = [];
  const index = (s) => {
    const n = Number(s);
    return n < 0 ? count + n : n - 1;
  };
  for (const raw of String(spec).split(',')) {
    const part = raw.trim();
    if (!part) continue;
    const m = /^(-?\d+)?\s*(?:(-|:|\.\.)\s*(-?\d+)?)?$/.exec(part);
    // A lone "-3" is "the third from the end"; "1-3" and "2-" are ranges.
    const single = /^-\d+$/.test(part);
    if (!single && (!m || (m[1] === undefined && m[3] === undefined) || m[1] === '0' || m[3] === '0')) {
      throw new ToolError(t('Cannot read the selection "{part}". Use numbers and ranges like 1,3-5.', { part }));
    }
    if (single || !m[2]) {
      const i = index(single ? part : m[1]);
      if (i >= 0 && i < count) out.push(i);
    } else {
      const from = Math.max(0, m[1] === undefined ? 0 : index(m[1]));
      const to = Math.min(count - 1, m[3] === undefined ? count - 1 : index(m[3]));
      for (let i = from; i <= to; i++) out.push(i);
    }
    guard(out.length);
  }
  return out;
}

const rowsOf = (input, delim) => linesOf(input).map((l) => splitRow(l, delim));

/** Like rowsOf, but a quoted cell in comma, semicolon or tab data may run over several lines. */
function recordsOf(input, delim) {
  if (![',', ';', '\t'].includes(delim)) return rowsOf(input, delim);
  const { records, problems } = scan(input, delim);
  const open = problems.find((p) => p.kind === 'unclosed');
  if (open) throw new ToolError(t('Line {line}: a quoted cell is never closed.', { line: open.line }));
  return records.map((r) => (r.cells.length === 1 && r.cells[0] === '' ? [] : r.cells));
}

function tableSize(rows) {
  let columns = 0;
  for (const row of rows) columns = Math.max(columns, row.length);
  if (rows.length * columns > 2_000_000) throw new ToolError(t('The result would be too large.'));
  return columns;
}

const uniqueByKey = (lines, key) => {
  const seen = new Map();
  for (const l of lines) if (!seen.has(key(l))) seen.set(key(l), l);
  return seen;
};

const literal = (value, language) => {
  const json = JSON.stringify(value);
  if (language === 'sql') return `'${value.replace(/'/g, "''")}'`;
  if (language === 'python') return json;
  if (language === 'php') return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
  if (language === 'shell') return `'${value.replace(/'/g, "'\\''")}'`;
  return json;
};

export default [
  {
    id: 'sort-lines', name: msg('Sort Lines'), cat: 'text', eachLine: false,
    desc: msg('Sort lines alphabetically, naturally, by number, by length or at random, forwards or backwards.'),
    tags: ['alphabetize', 'order list', 'sort list', 'a-z', 'z-a', 'natural sort'],
    opts: [
      {
        id: 'method', type: 'select', label: msg('Sort by'), default: 'alpha',
        choices: [['alpha', msg('Alphabetical')], ['natural', msg('Natural (item2 before item10)')], ['numeric', msg('First number in each line')],
          ['length', msg('Line length')], ['codepoint', msg('Character code (ASCII)')], ['random', msg('Random')]],
      },
      reverseOpt,
      ignoreCaseOpt(true),
      { id: 'unique', type: 'bool', label: msg('Remove duplicates'), default: false },
    ],
    run: (input, o) => mapLines(input, (lines) => sortLines(o.unique ? [...uniqueByKey(lines, keyFn(o)).values()] : lines, o)),
    example: { in: 'item10\nItem2\nitem1', opts: { method: 'natural' }, out: 'item1\nItem2\nitem10' },
  },
  {
    id: 'dedupe-lines', name: msg('Remove Duplicate Lines'), cat: 'text', eachLine: false,
    desc: msg('Delete repeated lines while keeping the original order, or show only the unique or duplicated ones.'),
    tags: ['uniq', 'unique', 'deduplicate', 'distinct', 'duplicate remover'],
    opts: [
      {
        id: 'keep', type: 'select', label: msg('Keep'), default: 'first',
        choices: [['first', msg('First occurrence')], ['last', msg('Last occurrence')], ['once', msg('Only lines that appear once')],
          ['repeated', msg('Only lines that are repeated')]],
      },
      ignoreCaseOpt(),
      trimCompareOpt,
      { id: 'adjacent', type: 'bool', label: msg('Only compare neighboring lines (like uniq)'), default: false },
    ],
    run: (input, o) => mapLines(input, (lines) => {
      const key = keyFn(o);
      let groups;
      if (o.adjacent) {
        groups = [];
        lines.forEach((line, i) => {
          const k = key(line);
          if (groups.length && groups.at(-1).key === k) groups.at(-1).at.push(i);
          else groups.push({ key: k, at: [i] });
        });
      } else {
        const map = new Map();
        lines.forEach((line, i) => {
          const k = key(line);
          if (!map.has(k)) map.set(k, { key: k, at: [] });
          map.get(k).at.push(i);
        });
        groups = [...map.values()];
      }
      if (o.keep === 'once') groups = groups.filter((g) => g.at.length === 1);
      if (o.keep === 'repeated') groups = groups.filter((g) => g.at.length > 1);
      return groups.map((g) => (o.keep === 'last' ? g.at.at(-1) : g.at[0])).sort((a, b) => a - b).map((i) => lines[i]);
    }),
    example: { in: 'b\na\nb\nA\na', out: 'b\na\nA' },
  },
  {
    id: 'count-duplicates', name: msg('Count Duplicate Lines'), cat: 'text', eachLine: false,
    desc: msg('Count how often each line appears, like sort | uniq -c, with the most common first.'),
    tags: ['uniq -c', 'tally', 'frequency', 'histogram', 'group by'],
    opts: [
      { id: 'sort', type: 'select', label: msg('Sort by'), default: 'count', choices: [['count', msg('Count')], ['first', msg('Original order')], ['alpha', msg('Alphabetical')]] },
      ignoreCaseOpt(),
      { id: 'min', type: 'int', label: msg('Minimum count'), default: 1, min: 1, max: 1_000_000 },
    ],
    run(input, o) {
      const key = keyFn({ ...o, trim: false });
      const counts = new Map();
      for (const line of linesOf(input)) {
        const k = key(line);
        const hit = counts.get(k);
        if (hit) hit.count++;
        else counts.set(k, { line, count: 1 });
      }
      let rows = [...counts.values()].filter((r) => r.count >= o.min);
      if (o.sort === 'count') rows.sort((a, b) => b.count - a.count);
      if (o.sort === 'alpha') rows.sort((a, b) => a.line.localeCompare(b.line));
      return rows.map((r) => `${r.count}\t${r.line}`).join('\n');
    },
    example: { in: 'a\nb\nb\nc\nb', out: '3\tb\n1\ta\n1\tc' },
  },
  {
    id: 'reverse-lines', name: msg('Reverse Line Order'), cat: 'text', eachLine: false,
    desc: msg('Flip a list so the last line comes first.'),
    tags: ['tac', 'invert list', 'flip lines'],
    run: (input) => mapLines(input, (lines) => lines.slice().reverse()),
    example: { in: '1\n2\n3', out: '3\n2\n1' },
  },
  {
    id: 'shuffle-lines', name: msg('Shuffle Lines'), cat: 'text', eachLine: false, live: false,
    desc: msg('Put lines in random order, with an optional seed for a repeatable shuffle.'),
    tags: ['shuf', 'randomize list', 'random order'],
    opts: [{ id: 'seed', type: 'int', label: msg('Seed (0 = random)'), default: 0, min: 0, max: 4294967295 }],
    run: (input, o) => mapLines(input, (lines) => shuffle(lines, randomSource(o.seed))),
    example: { in: 'a\nb\nc', opts: { seed: 7 }, match: /^(?=[^]*a)(?=[^]*b)(?=[^]*c)[abc]\n[abc]\n[abc]$/ },
  },
  {
    id: 'random-lines', name: msg('Random Line Picker'), cat: 'text', eachLine: false, live: false,
    desc: msg('Draw random winners or samples from a list, with or without repeats.'),
    tags: ['sample', 'raffle', 'lottery', 'pick a name', 'giveaway winner', 'shuf -n'],
    opts: [
      { id: 'count', type: 'int', label: msg('How many'), default: 1, min: 1, max: 10000 },
      { id: 'repeat', type: 'bool', label: msg('Allow picking a line again'), default: false },
      { id: 'seed', type: 'int', label: msg('Seed (0 = random)'), default: 0, min: 0, max: 4294967295 },
    ],
    run(input, o) {
      const lines = linesOf(input).filter((l) => l.trim());
      if (!lines.length) return '';
      const random = randomSource(o.seed);
      if (!o.repeat) return shuffle(lines, random).slice(0, o.count).join('\n');
      let total = 0;
      return Array.from({ length: o.count }, () => {
        const line = lines[Math.floor(random() * lines.length)];
        guard((total += line.length));
        return line;
      }).join('\n');
    },
    example: { in: 'Ada\nGrace\nLinus', match: /^(Ada|Grace|Linus)$/ },
  },
  {
    id: 'number-lines', name: msg('Number Lines'), cat: 'text', eachLine: false,
    desc: msg('Add line numbers with your own start, step, separator and padding, like nl.'),
    tags: ['nl', 'line numbers', 'enumerate', 'numbered list', 'cat -n'],
    opts: [
      { id: 'start', type: 'int', label: msg('Start at'), default: 1, min: -1_000_000_000, max: 1_000_000_000 },
      { id: 'step', type: 'int', label: msg('Step'), default: 1, min: -1_000_000, max: 1_000_000 },
      { id: 'separator', type: 'text', label: msg('Separator'), default: '. ' },
      { id: 'padding', type: 'select', label: msg('Number padding'), default: 'none', choices: [['none', msg('None')], ['zeros', msg('Zeros')], ['spaces', msg('Spaces')]] },
      { id: 'skip', type: 'bool', label: msg('Skip empty lines'), default: false },
    ],
    run(input, o) {
      const sep = unescapeText(o.separator);
      const { lines, join } = splitLines(input);
      guard(input.length + lines.length * (sep.length + 12));
      const count = o.skip ? lines.filter((l) => l.trim()).length : lines.length;
      const size = Math.max(String(o.start).length, String(o.start + o.step * Math.max(0, count - 1)).length);
      let n = o.start;
      return join(lines.map((line) => {
        if (o.skip && !line.trim()) return line;
        const label = numberStyle(n, o.padding, size);
        n += o.step;
        return label + sep + line;
      }));
    },
    example: { in: 'a\nb', out: '1. a\n2. b' },
  },
  {
    id: 'remove-line-numbers', name: msg('Remove Line Numbers'), cat: 'text', eachLine: false,
    desc: msg('Strip leading numbering such as “1.”, “2)”, “[3]” or “4:” from every line.'),
    tags: ['strip numbers', 'unnumber'],
    opts: [{ id: 'bare', type: 'bool', label: msg('Also remove numbers followed only by a space'), default: false }],
    run: (input, o) => eachOf(input, (line) => {
      const out = line.replace(/^[ \t]*(?:\[\d+\]|\(\d+\)|\d+(?:[.):](?!\d)|[ \t]*\||\t|[ \t]+[-–](?=[ \t])))[ \t]?/, '');
      return o.bare && out === line ? line.replace(/^[ \t]*\d+[ \t]+/, '') : out;
    }),
    example: { in: '1. alpha\n2) beta\n[3] gamma\n3.14 is pi', out: 'alpha\nbeta\ngamma\n3.14 is pi' },
  },
  {
    id: 'add-prefix-suffix', name: msg('Add Prefix or Suffix'), cat: 'text', eachLine: false,
    desc: msg('Put text before and after every line. Use {n} for the line number.'),
    tags: ['prepend', 'append', 'wrap lines', 'bulk edit'],
    opts: [
      { id: 'prefix', type: 'text', label: msg('Prefix'), default: '' },
      { id: 'suffix', type: 'text', label: msg('Suffix'), default: '' },
      { id: 'skip', type: 'bool', label: msg('Skip empty lines'), default: true },
    ],
    run(input, o) {
      const fill = (s, i) => unescapeText(s).split('{n}').join(String(i + 1));
      return eachOf(input, (line, i) => (o.skip && !line.trim() ? line : fill(o.prefix, i) + line + fill(o.suffix, i)));
    },
    example: { in: 'a\nb', opts: { prefix: '<li>', suffix: '</li>' }, out: '<li>a</li>\n<li>b</li>' },
  },
  {
    id: 'remove-prefix-suffix', name: msg('Remove Prefix or Suffix'), cat: 'text', eachLine: false,
    desc: msg('Strip given text from the start or end of every line that has it.'),
    tags: ['chop', 'strip start', 'strip end'],
    opts: [
      { id: 'prefix', type: 'text', label: msg('Prefix'), default: '' },
      { id: 'suffix', type: 'text', label: msg('Suffix'), default: '' },
      ignoreCaseOpt(),
    ],
    run(input, o) {
      const flags = o.ignorecase ? 'iu' : 'u';
      const head = o.prefix && new RegExp(`^${escapeRegExp(unescapeText(o.prefix))}`, flags);
      const tail = o.suffix && new RegExp(`${escapeRegExp(unescapeText(o.suffix))}$`, flags);
      return eachOf(input, (line) => {
        const s = head ? line.replace(head, '') : line;
        return tail ? s.replace(tail, '') : s;
      });
    },
    example: { in: '- one\n- two', opts: { prefix: '- ' }, out: 'one\ntwo' },
  },
  {
    id: 'quote-lines', name: msg('Quote or Wrap Lines'), cat: 'text', eachLine: false,
    desc: msg('Surround every line with quotes or brackets, with optional escaping and trailing commas.'),
    tags: ['add quotes', 'enclose', 'parentheses'],
    opts: [
      {
        id: 'style', type: 'select', label: msg('Wrap with'), default: 'double',
        choices: [['double', '"…"'], ['single', "'…'"], ['backtick', '`…`'], ['parens', '(…)'], ['brackets', '[…]'], ['braces', '{…}'],
          ['angle', '<…>'], ['curly', '“…”'], ['guillemets', '«…»'], ['cjk', '「…」']],
      },
      { id: 'escape', type: 'bool', label: msg('Escape matching characters with a backslash'), default: true },
      { id: 'comma', type: 'bool', label: msg('Add commas between lines'), default: false },
      { id: 'skip', type: 'bool', label: msg('Skip empty lines'), default: true },
    ],
    run(input, o) {
      const [open, close] = QUOTES[o.style];
      const quoting = ['double', 'single', 'backtick'].includes(o.style);
      const { lines, join } = splitLines(input);
      const last = lines.reduce((acc, l, i) => (!o.skip || l.trim() ? i : acc), -1);
      return join(lines.map((line, i) => {
        if (o.skip && !line.trim()) return line;
        const body = o.escape && quoting ? line.replace(new RegExp(`[\\\\${open}]`, 'g'), '\\$&') : line;
        return open + body + close + (o.comma && i < last ? ',' : '');
      }));
    },
    example: { in: 'say "hi"\nbye', opts: { comma: true }, out: '"say \\"hi\\"",\n"bye"' },
  },
  {
    id: 'unquote-lines', name: msg('Unquote Lines'), cat: 'text', eachLine: false,
    desc: msg('Remove surrounding quotes or brackets and trailing commas from every line.'),
    tags: ['remove quotes', 'strip quotes', 'unwrap brackets'],
    opts: [{ id: 'unescape', type: 'bool', label: msg('Undo backslash escapes'), default: true }],
    run: (input, o) => eachOf(input, (line) => {
      const s = line.trim().replace(/,$/, '').trimEnd();
      const pair = Object.values(QUOTES).find(([a, b]) => s.length >= 2 && s.startsWith(a) && s.endsWith(b));
      if (!pair) return line;
      const body = s.slice(1, -1);
      return o.unescape ? body.replace(/\\(["'`\\])/g, '$1') : body;
    }),
    example: { in: '"say \\"hi\\"",\n(bye)', out: 'say "hi"\nbye' },
  },
  {
    id: 'lines-to-array', name: msg('List to Array or SQL IN'), cat: 'text', eachLine: false,
    desc: msg('Turn a list into a quoted array for JavaScript, Python, PHP, shell or an SQL IN clause.'),
    tags: ['sql in clause', 'json array', 'column to comma list', 'list literal'],
    opts: [
      {
        id: 'format', type: 'select', label: msg('Format'), default: 'sql',
        choices: [['sql', 'SQL IN (…)'], ['json', 'JSON'], ['javascript', 'JavaScript'], ['python', 'Python'], ['php', 'PHP'], ['shell', 'Shell']],
      },
      { id: 'numbers', type: 'bool', label: msg('Leave numbers unquoted'), default: true },
      { id: 'multiline', type: 'bool', label: msg('One item per line'), default: false },
    ],
    run(input, o) {
      const items = linesOf(input).map((l) => l.trim()).filter(Boolean)
        .map((v) => (o.numbers && /^-?(0|[1-9]\d*)(\.\d+)?$/.test(v) ? v : literal(v, o.format)));
      const [open, close, sep] = {
        sql: ['(', ')', ', '], json: ['[', ']', ', '], javascript: ['[', ']', ', '], python: ['[', ']', ', '], php: ['[', ']', ', '], shell: ['(', ')', ' '],
      }[o.format];
      if (!o.multiline) return open + items.join(sep) + close;
      return `${open}\n${items.map((v) => `  ${v}`).join(`${sep.trimEnd()}\n`)}\n${close}`;
    },
    example: { in: "O'Brien\n42\nLee", out: "('O''Brien', 42, 'Lee')" },
  },
  {
    id: 'wrap-text', name: msg('Word Wrap'), cat: 'text', eachLine: false,
    desc: msg('Hard-wrap long lines at a chosen width without cutting words, like fold and fmt.'),
    tags: ['fold', 'fmt', 'line length', 'column width', 'hard wrap'],
    opts: [
      { id: 'width', type: 'int', label: msg('Width'), default: 80, min: 1, max: 10000 },
      { id: 'break', type: 'bool', label: msg('Break long words'), default: false },
      { id: 'indent', type: 'bool', label: msg('Keep indentation and list markers'), default: true },
    ],
    run: (input, o) => mapLines(input, (lines) => {
      const out = [];
      let total = 0;
      for (const line of lines) {
        for (const piece of wrapLine(line, o.width, o.break, o.indent)) {
          guard((total += piece.length + 1));
          out.push(piece);
        }
      }
      return out;
    }),
    example: { in: 'the quick brown fox jumps over the lazy dog', opts: { width: 15 }, out: 'the quick brown\nfox jumps over\nthe lazy dog' },
  },
  {
    id: 'unwrap-text', name: msg('Unwrap Paragraphs'), cat: 'text', eachLine: false,
    desc: msg('Join hard-wrapped lines back into paragraphs, leaving lists, headings, quotes and code alone.'),
    tags: ['fix pdf line breaks', 'reflow', 'unfold', 'email wrapping'],
    opts: [{ id: 'hyphens', type: 'bool', label: msg('Rejoin words split by a hyphen'), default: false }],
    run(input, o) {
      const { lines, join } = splitLines(input);
      const out = [];
      let open = false;
      let fenced = false;
      for (const line of lines) {
        const fence = /^\s*(```|~~~)/.test(line);
        const block = fence || fenced || !line.trim() || /^(\s{4,}|\t|\s*([-*+•]\s|\d+[.)]\s|#{1,6}\s|>|\|))/.test(line);
        if (fence) fenced = !fenced;
        if (open && !block) {
          const prev = out.length - 1;
          const text = line.trim();
          if (o.hyphens && /\p{Ll}-$/u.test(out[prev]) && /^\p{Ll}/u.test(text)) out[prev] = out[prev].slice(0, -1) + text;
          else {
            const cjk = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}。、，]$/u.test(out[prev]);
            out[prev] += (cjk ? '' : ' ') + text;
          }
        } else out.push(block ? line : line.trimEnd());
        // Quotes, tables and headings never take a continuation line; list items do.
        open = !fenced && !fence && !!line.trim() && !/ {2}$|\\$/.test(line) && !/^(\s{4,}|\t|\s*(#{1,6}\s|>|\|))/.test(line);
      }
      return join(out);
    },
    example: { in: 'This line was\nwrapped early.\n\n- item one\n- item two', out: 'This line was wrapped early.\n\n- item one\n- item two' },
  },
  {
    id: 'join-lines', name: msg('Join Lines'), cat: 'text', eachLine: false,
    desc: msg('Combine all lines into one with any separator, such as a comma.'),
    tags: ['implode', 'merge lines', 'column to comma separated', 'paste -s', 'xargs'],
    opts: [
      { id: 'separator', type: 'text', label: msg('Separator'), default: ', ' },
      { id: 'skip', type: 'bool', label: msg('Skip empty lines'), default: true },
      { id: 'trim', type: 'bool', label: msg('Trim every line'), default: true },
    ],
    run(input, o) {
      const sep = unescapeText(o.separator);
      let lines = linesOf(input);
      if (o.trim) lines = lines.map((l) => l.trim());
      if (o.skip) lines = lines.filter((l) => l.trim());
      guard(input.length + lines.length * sep.length);
      return lines.join(sep);
    },
    example: { in: 'a\nb\n\nc', out: 'a, b, c' },
  },
  {
    id: 'split-text', name: msg('Split Text'), cat: 'text', eachLine: false,
    desc: msg('Break text into lines by a delimiter, pattern, words, sentences or fixed length.'),
    tags: ['explode', 'comma to new line', 'tokenize', 'separate'],
    opts: [
      {
        id: 'by', type: 'select', label: msg('Split by'), default: 'delimiter',
        choices: [['delimiter', msg('Delimiter')], ['regex', msg('Regular expression')], ['words', msg('Words')], ['sentences', msg('Sentences')],
          ['length', msg('Fixed length')], ['characters', msg('Characters')]],
      },
      { id: 'delimiter', type: 'text', label: msg('Delimiter'), default: ',' },
      { id: 'length', type: 'int', label: msg('Characters per piece'), default: 10, min: 1, max: 100000 },
      { id: 'output', type: 'text', label: msg('Output separator'), default: '\\n' },
      { id: 'trim', type: 'bool', label: msg('Trim pieces'), default: true },
      { id: 'empty', type: 'bool', label: msg('Drop empty pieces'), default: true },
    ],
    run(input, o) {
      if (!input) return '';
      let parts;
      if (o.by === 'words') parts = input.split(/\s+/);
      else if (o.by === 'characters') parts = graphemes(input.replace(/\r?\n/g, ''));
      else if (o.by === 'sentences') {
        const seg = new Intl.Segmenter(undefined, { granularity: 'sentence' });
        parts = Array.from(seg.segment(input.replace(/(?<!\n)\r?\n(?!\r?\n)/g, ' ')), (s) => s.segment.trim());
      } else if (o.by === 'length') {
        const all = graphemes(input.replace(/\r?\n/g, ''));
        parts = [];
        for (let i = 0; i < all.length; i += o.length) parts.push(all.slice(i, i + o.length).join(''));
      } else {
        const d = o.by === 'regex' ? (o.delimiter ? compileRegex(o.delimiter) : '') : unescapeText(o.delimiter);
        if (d === '') return input;
        // Capture groups would be spliced into the result, so drop those slots.
        const step = o.by === 'regex' ? new RegExp(`${d.source}|`, d.flags).exec('').length : 1;
        parts = input.split(d).filter((_, i) => i % step === 0);
      }
      if (o.trim && o.by !== 'characters') parts = parts.map((p) => p.trim());
      if (o.empty) parts = parts.filter((p) => p !== '');
      const sep = unescapeText(o.output);
      guard(input.length + parts.length * sep.length);
      return parts.join(sep);
    },
    example: { in: 'red, green,blue,,', out: 'red\ngreen\nblue' },
  },
  {
    id: 'head-lines', name: msg('First Lines (head)'), cat: 'text', eachLine: false,
    desc: msg('Keep only the first lines of a text, or drop them.'),
    tags: ['head', 'top', 'limit', 'preview'],
    opts: [
      { id: 'count', type: 'int', label: msg('Number of lines'), default: 10, min: 0, max: 10_000_000 },
      { id: 'drop', type: 'bool', label: msg('Remove these lines instead'), default: false },
    ],
    run: (input, o) => mapLines(input, (lines) => (o.drop ? lines.slice(o.count) : lines.slice(0, o.count))),
    example: { in: '1\n2\n3\n4', opts: { count: 2 }, out: '1\n2' },
  },
  {
    id: 'tail-lines', name: msg('Last Lines (tail)'), cat: 'text', eachLine: false,
    desc: msg('Keep only the last lines of a text, or drop them.'),
    tags: ['tail', 'bottom', 'end of log'],
    opts: [
      { id: 'count', type: 'int', label: msg('Number of lines'), default: 10, min: 0, max: 10_000_000 },
      { id: 'drop', type: 'bool', label: msg('Remove these lines instead'), default: false },
    ],
    run: (input, o) => mapLines(input, (lines) => {
      const cut = Math.max(0, lines.length - o.count);
      return o.drop ? lines.slice(0, cut) : lines.slice(cut);
    }),
    example: { in: '1\n2\n3\n4', opts: { count: 2 }, out: '3\n4' },
  },
  {
    id: 'slice-lines', name: msg('Pick Lines by Number'), cat: 'text', eachLine: false,
    desc: msg('Extract line ranges such as 2-5,9 or every nth line, like sed -n.'),
    tags: ['sed -n', 'line range', 'every nth line', 'odd lines', 'even lines'],
    opts: [
      { id: 'lines', type: 'text', label: msg('Lines (like 1,3-5,-1)'), default: '1-' },
      { id: 'every', type: 'int', label: msg('Then keep every nth line'), default: 1, min: 1, max: 1_000_000 },
      { id: 'offset', type: 'int', label: msg('Starting at match number'), default: 1, min: 1, max: 1_000_000 },
      { id: 'invert', type: 'bool', label: msg('Invert selection'), default: false },
    ],
    run: (input, o) => mapLines(input, (lines) => {
      const picked = parseSelection(o.lines || '1-', lines.length).filter((_, i) => i >= o.offset - 1 && (i - o.offset + 1) % o.every === 0);
      if (!o.invert) {
        let total = 0;
        return picked.map((i) => { guard((total += lines[i].length)); return lines[i]; });
      }
      const set = new Set(picked);
      return lines.filter((_, i) => !set.has(i));
    }),
    example: { in: 'a\nb\nc\nd\ne', opts: { lines: '1,3-4,-1' }, out: 'a\nc\nd\ne' },
  },
  {
    id: 'filter-lines', name: msg('Filter Lines (grep)'), cat: 'text', eachLine: false,
    desc: msg('Keep or remove lines that contain some text or match a regular expression, with context lines.'),
    tags: ['grep', 'search lines', 'match', 'grep -v', 'log filter'],
    opts: [
      { id: 'pattern', type: 'text', label: msg('Search for'), default: '' },
      { id: 'regex', type: 'bool', label: msg('Regular expression'), default: false },
      ignoreCaseOpt(true),
      { id: 'invert', type: 'bool', label: msg('Remove matching lines instead'), default: false },
      { id: 'whole', type: 'bool', label: msg('Match the whole line'), default: false },
      { id: 'numbers', type: 'bool', label: msg('Show line numbers'), default: false },
      { id: 'context', type: 'int', label: msg('Context lines around matches'), default: 0, min: 0, max: 1000 },
      { id: 'output', type: 'select', label: msg('Output'), default: 'lines', choices: [['lines', msg('Matching lines')], ['count', msg('Number of matches')]] },
    ],
    run(input, o) {
      if (!o.pattern) return input;
      let source = o.regex ? o.pattern : escapeRegExp(o.pattern);
      if (o.whole) source = `^(?:${source})$`;
      const re = compileRegex(source, o.ignorecase ? 'i' : '');
      const { lines, join } = splitLines(input);
      const hits = [];
      lines.forEach((line, i) => { if (re.test(line) !== o.invert) hits.push(i); });
      if (o.output === 'count') return String(hits.length);
      const keep = new Set();
      for (const i of hits) {
        for (let j = Math.max(0, i - o.context); j <= Math.min(lines.length - 1, i + o.context); j++) keep.add(j);
      }
      const matched = new Set(hits);
      return join([...keep].sort((a, b) => a - b).map((i) => (o.numbers ? `${i + 1}${matched.has(i) ? ':' : '-'}${lines[i]}` : lines[i])));
    },
    example: { in: 'INFO ok\nERROR disk\nINFO fine\nerror net', opts: { pattern: 'error' }, out: 'ERROR disk\nerror net' },
  },
  {
    id: 'count-lines', name: msg('Count Lines, Words, Characters (wc)'), cat: 'text', eachLine: false,
    desc: msg('Output a single count of lines, words, characters or bytes, ready to chain like wc.'),
    tags: ['wc', 'wc -l', 'line counter', 'byte count'],
    opts: [{
      id: 'unit', type: 'select', label: msg('Count'), default: 'lines',
      choices: [['lines', msg('Lines')], ['nonempty', msg('Non-empty lines')], ['words', msg('Words')], ['characters', msg('Characters')], ['bytes', msg('Bytes (UTF-8)')]],
    }],
    run(input, o) {
      if (o.unit === 'bytes') return String(utf8(input).length);
      if (o.unit === 'characters') return String(chars(input).length);
      if (o.unit === 'words') return String(input.match(/\S+/g)?.length || 0);
      const lines = linesOf(input);
      return String(o.unit === 'nonempty' ? lines.filter((l) => l.trim()).length : lines.length);
    },
    example: { in: 'a\nb\nc\n', out: '3' },
  },
  {
    id: 'chunk-lines', name: msg('Group Lines into Batches'), cat: 'text', eachLine: false,
    desc: msg('Combine every n lines into one row, or separate them into blocks, for batch limits and tables.'),
    tags: ['batch', 'chunk', 'group every n lines', 'paste - - -'],
    opts: [
      { id: 'size', type: 'int', label: msg('Lines per group'), default: 3, min: 1, max: 1_000_000 },
      { id: 'separator', type: 'text', label: msg('Separator'), default: ', ' },
      { id: 'between', type: 'text', label: msg('Between groups'), default: '\\n' },
    ],
    run(input, o) {
      const lines = linesOf(input);
      const sep = unescapeText(o.separator);
      const between = unescapeText(o.between);
      guard(input.length + lines.length * Math.max(sep.length, between.length));
      const out = [];
      for (let i = 0; i < lines.length; i += o.size) out.push(lines.slice(i, i + o.size).join(sep));
      return out.join(between);
    },
    example: { in: '1\n2\n3\n4\n5', opts: { size: 2 }, out: '1, 2\n3, 4\n5' },
  },
  {
    id: 'split-into-files', name: msg('Split Text into Files'), cat: 'text', eachLine: false, live: false,
    desc: msg('Cut a long list or log into several files with a set number of lines each.'),
    tags: ['split', 'split file by lines', 'chunk file'],
    opts: [
      { id: 'size', type: 'int', label: msg('Lines per file'), default: 1000, min: 1, max: 10_000_000 },
      { id: 'header', type: 'bool', label: msg('Repeat the first line in every file'), default: false },
      { id: 'filename', type: 'text', label: msg('File name'), default: 'part.txt' },
    ],
    run(input, o) {
      const { lines } = splitLines(input);
      const head = o.header ? lines.slice(0, 1) : [];
      const body = lines.slice(head.length);
      if (!body.length) throw new ToolError(t('There are no lines to split.'));
      const count = Math.ceil(body.length / o.size);
      if (count > 1000) throw new ToolError(t('That would make more than {max} files.', { max: 1000 }));
      guard(input.length + count * (head[0]?.length || 0));
      const safe = (o.filename || 'part.txt').replace(/[/\\:*?"<>|]+/g, '-');
      const [, stem, ext = '.txt'] = /^(.*?)(\.[^.]*)?$/.exec(safe);
      return Array.from({ length: count }, (_, i) => makeFile(
        `${stem || 'part'}-${String(i + 1).padStart(String(count).length, '0')}${ext}`,
        `${[...head, ...body.slice(i * o.size, (i + 1) * o.size)].join('\n')}\n`,
      ));
    },
    example: { in: 'a\nb\nc', opts: { size: 2 }, match: /^a\nb\n\nc\n$/ },
  },
  {
    id: 'compare-lists', name: msg('Compare Two Lists'), cat: 'text', eachLine: false,
    desc: msg('Find items in both lists, in only one of them, or merge them without duplicates.'),
    tags: ['set operations', 'union', 'intersection', 'difference', 'comm', 'common lines', 'missing items', 'venn'],
    opts: [
      secondListOpt,
      {
        id: 'operation', type: 'select', label: msg('Show'), default: 'both',
        choices: [['both', msg('In both lists')], ['first', msg('Only in the first list')], ['second', msg('Only in the second list')],
          ['either', msg('In exactly one list')], ['union', msg('Everything, without duplicates')], ['report', msg('Full report')]],
      },
      ignoreCaseOpt(true),
      { ...trimCompareOpt, default: true },
      { id: 'sort', type: 'bool', label: msg('Sort the result'), default: false },
    ],
    run(input, o) {
      const key = keyFn(o);
      const load = (text) => uniqueByKey(linesOf(text).filter((l) => l.trim()).map((l) => (o.trim ? l.trim() : l)), key);
      const a = load(input);
      const b = load(o.other);
      const pick = (map, test) => [...map].filter(([k]) => test(k)).map(([, v]) => v);
      const ops = {
        both: () => pick(a, (k) => b.has(k)),
        first: () => pick(a, (k) => !b.has(k)),
        second: () => pick(b, (k) => !a.has(k)),
        either: () => [...ops.first(), ...ops.second()],
        union: () => [...a.values(), ...ops.second()],
      };
      const finish = (list) => (o.sort ? list.slice().sort((x, y) => x.localeCompare(y)) : list);
      if (o.operation !== 'report') return finish(ops[o.operation]()).join('\n');
      return [[t('In both lists'), 'both'], [t('Only in the first list'), 'first'], [t('Only in the second list'), 'second']]
        .map(([label, op]) => {
          const list = finish(ops[op]());
          return [`# ${label} (${list.length})`, ...list].join('\n');
        }).join('\n\n');
    },
    example: { in: 'apple\nbanana\ncherry', opts: { other: 'Banana\ncherry\ndate' }, out: 'banana\ncherry' },
  },
  {
    id: 'merge-columns', name: msg('Merge Lists Side by Side'), cat: 'text', eachLine: false,
    desc: msg('Pair up two lists line by line, or alternate between them, like paste.'),
    tags: ['paste', 'zip lists', 'interleave', 'combine columns'],
    opts: [
      secondListOpt,
      { id: 'mode', type: 'select', label: msg('Mode'), default: 'columns', choices: [['columns', msg('Side by side')], ['alternate', msg('Alternate lines')]] },
      { id: 'separator', type: 'text', label: msg('Separator'), default: '\\t' },
    ],
    run(input, o) {
      const a = linesOf(input);
      const b = linesOf(o.other);
      const n = Math.max(a.length, b.length);
      const sep = unescapeText(o.separator);
      guard(input.length + o.other.length + n * sep.length);
      if (o.mode === 'alternate') {
        return Array.from({ length: n }, (_, i) => [a[i], b[i]].filter((x) => x !== undefined)).flat().join('\n');
      }
      return Array.from({ length: n }, (_, i) => `${a[i] ?? ''}${sep}${b[i] ?? ''}`).join('\n');
    },
    example: { in: 'a\nb', opts: { other: '1\n2', separator: '=' }, out: 'a=1\nb=2' },
  },
  {
    id: 'combine-lists', name: msg('All Combinations of Lists'), cat: 'text', eachLine: false,
    desc: msg('Join every item of one list with every item of another, for keywords, names and variants.'),
    tags: ['cartesian product', 'keyword combiner', 'permutations', 'merge words'],
    opts: [
      secondListOpt,
      { id: 'third', type: 'textarea', label: msg('Third list (optional)'), default: '', placeholder: msg('One item per line') },
      { id: 'separator', type: 'text', label: msg('Separator'), default: ' ' },
    ],
    run(input, o) {
      const lists = [input, o.other, o.third].map((s) => linesOf(s).map((l) => l.trim()).filter(Boolean)).filter((l) => l.length);
      if (!lists.length) return '';
      const sep = unescapeText(o.separator);
      const total = lists.reduce((n, l) => n * l.length, 1);
      const longest = lists.reduce((n, l) => n + l.reduce((m, x) => Math.max(m, x.length), 0) + sep.length, 0);
      if (total > 200_000) throw new ToolError(t('The result would be too large.'));
      guard(total * longest);
      return lists.reduce((acc, list) => acc.flatMap((a) => list.map((b) => (a === null ? b : a + sep + b))), [null]).join('\n');
    },
    example: { in: 'red\nblue', opts: { other: 'shoes\nhat' }, out: 'red shoes\nred hat\nblue shoes\nblue hat' },
  },
  {
    id: 'join-by-key', name: msg('Join Two Tables by Key'), cat: 'text', eachLine: false,
    desc: msg('Match rows of two delimited lists on a shared column, like join or a spreadsheet lookup.'),
    tags: ['join', 'vlookup', 'lookup', 'merge csv', 'match columns'],
    opts: [
      secondListOpt,
      ...delimiterOpts('comma'),
      { id: 'key1', type: 'int', label: msg('Key column in the first list'), default: 1, min: 1, max: 1000 },
      { id: 'key2', type: 'int', label: msg('Key column in the second list'), default: 1, min: 1, max: 1000 },
      { id: 'type', type: 'select', label: msg('Unmatched rows'), default: 'inner', choices: [['inner', msg('Leave out')], ['left', msg('Keep from the first list')]] },
      ignoreCaseOpt(true),
    ],
    run(input, o) {
      const delim = delimiterOf(o);
      const out = delim ?? ' ';
      const norm = (v) => (o.ignorecase ? (v ?? '').trim().toLowerCase() : (v ?? '').trim());
      const index = new Map();
      let extra = 0;
      for (const row of recordsOf(o.other, delim)) {
        if (!row.length) continue;
        const k = norm(row[o.key2 - 1]);
        if (!index.has(k)) index.set(k, []);
        const rest = row.filter((_, i) => i !== o.key2 - 1);
        extra = Math.max(extra, rest.length);
        index.get(k).push(rest);
      }
      const result = [];
      let total = 0;
      for (const row of recordsOf(input, delim)) {
        if (!row.length || row.every((c) => c === '')) continue;
        const matches = index.get(norm(row[o.key1 - 1])) || (o.type === 'left' ? [Array(extra).fill('')] : []);
        for (const m of matches) {
          const line = joinRow([...row, ...m], out);
          guard((total += line.length + 1));
          result.push(line);
        }
      }
      return result.join('\n');
    },
    example: { in: '1,Ada\n2,Bob', opts: { other: '2,Paris\n1,London' }, out: '1,Ada,London\n2,Bob,Paris' },
  },
  {
    id: 'cut-columns', name: msg('Cut Columns'), cat: 'text', eachLine: false,
    desc: msg('Pick, reorder or remove columns or character positions from every line, like cut and awk.'),
    tags: ['cut', 'awk', 'extract column', 'delete column', 'reorder columns', 'csv column'],
    opts: [
      { id: 'columns', type: 'text', label: msg('Columns (like 1,3-5,-1)'), default: '1' },
      { id: 'mode', type: 'select', label: msg('Cut by'), default: 'fields', choices: [['fields', msg('Columns')], ['characters', msg('Characters')]] },
      ...delimiterOpts('whitespace'),
      { id: 'output', type: 'text', label: msg('Output separator'), default: '', help: msg('Leave empty to reuse the delimiter.') },
      { id: 'complement', type: 'bool', label: msg('Remove these instead'), default: false },
    ],
    run(input, o) {
      const byChar = o.mode === 'characters';
      const delim = byChar ? '' : delimiterOf(o);
      const out = o.output ? unescapeText(o.output) : delim ?? ' ';
      let total = 0;
      return eachOf(input, (line) => {
        const cells = byChar ? graphemes(line) : splitRow(line, delim);
        let picked = parseSelection(o.columns || '1', cells.length);
        if (o.complement) {
          const drop = new Set(picked);
          picked = cells.map((_, i) => i).filter((i) => !drop.has(i));
        }
        guard((total += picked.length * (out.length + 1)));
        const values = picked.map((i) => cells[i]);
        if (byChar) return values.join('');
        return o.output ? values.join(out) : joinRow(values, out);
      });
    },
    example: { in: 'a:b:c\nd:e:f', opts: { columns: '3,1', delimiter: 'colon' }, out: 'c:a\nf:d' },
  },
  {
    id: 'align-columns', name: msg('Align Columns'), cat: 'text', eachLine: false,
    desc: msg('Line up delimited text into neat monospaced columns, like column -t.'),
    tags: ['column -t', 'tabulate', 'pretty columns', 'format table'],
    opts: [
      ...delimiterOpts('whitespace'),
      { id: 'output', type: 'text', label: msg('Output separator'), default: '  ' },
      { id: 'numbers', type: 'bool', label: msg('Right-align numbers'), default: true },
    ],
    run(input, o) {
      const delim = delimiterOf(o);
      const sep = unescapeText(o.output);
      const rows = rowsOf(input, delim).map((r) => r.map((c) => c.trim()));
      const columns = tableSize(rows);
      const sizes = Array(columns).fill(0);
      for (const row of rows) row.forEach((c, i) => { sizes[i] = Math.max(sizes[i], width(c)); });
      guard(rows.length * sizes.reduce((n, s) => n + s + sep.length, 0));
      const numeric = sizes.map((_, i) => {
        const cells = rows.slice(1).map((r) => r[i]).filter(Boolean);
        return o.numbers && cells.length > 0 && cells.every((c) => /^[-+]?[$€£¥]?\d[\d,]*(\.\d+)?%?$/.test(c));
      });
      return splitLines(input).join(rows.map((row) => row.map((c, i) => pad(c, sizes[i], numeric[i] ? 'left' : 'right')).join(sep).trimEnd()));
    },
    example: { in: 'name qty\napples 5\nfigs 120', out: 'name    qty\napples    5\nfigs    120' },
  },
  {
    id: 'lines-to-columns', name: msg('Arrange List in Columns'), cat: 'text', eachLine: false,
    desc: msg('Lay out a long list in several side-by-side columns.'),
    tags: ['column', 'grid', 'multi column'],
    opts: [
      { id: 'columns', type: 'int', label: msg('Number of columns'), default: 3, min: 1, max: 50 },
      { id: 'order', type: 'select', label: msg('Fill order'), default: 'down', choices: [['down', msg('Down, then across')], ['across', msg('Across, then down')]] },
      { id: 'gap', type: 'int', label: msg('Spaces between columns'), default: 3, min: 1, max: 20 },
    ],
    run(input, o) {
      const items = linesOf(input).map((l) => l.trim()).filter(Boolean);
      const rows = Math.ceil(items.length / o.columns);
      const grid = Array.from({ length: rows }, () => []);
      items.forEach((item, i) => {
        if (o.order === 'across') grid[Math.floor(i / o.columns)].push(item);
        else grid[i % rows].push(item);
      });
      const sizes = [];
      for (const row of grid) row.forEach((c, i) => { sizes[i] = Math.max(sizes[i] || 0, width(c)); });
      guard(rows * sizes.reduce((n, s) => n + s + o.gap, 0));
      return grid.map((row) => row.map((c, i) => pad(c, sizes[i])).join(' '.repeat(o.gap)).trimEnd()).join('\n');
    },
    example: { in: 'a\nb\nc\nd\ne', opts: { columns: 2 }, out: 'a   d\nb   e\nc' },
  },
  {
    id: 'transpose-text', name: msg('Transpose Rows and Columns'), cat: 'text', eachLine: false,
    desc: msg('Swap rows and columns in delimited text.'),
    tags: ['pivot', 'rotate table', 'rows to columns'],
    opts: delimiterOpts('tab'),
    run(input, o) {
      const delim = delimiterOf(o);
      const rows = rowsOf(input, delim);
      const columns = tableSize(rows);
      return Array.from({ length: columns }, (_, i) => joinRow(rows.map((r) => r[i] ?? ''), delim ?? ' ')).join('\n');
    },
    example: { in: 'a,b,c\n1,2,3', opts: { delimiter: 'comma' }, out: 'a,1\nb,2\nc,3' },
  },
  {
    id: 'format-fields', name: msg('Rebuild Lines from Fields'), cat: 'text', eachLine: false,
    desc: msg('Split each line into fields and rebuild it with a template such as {2}, {1}, like awk print.'),
    tags: ['awk', 'template per line', 'rearrange', 'reformat list'],
    opts: [
      ...delimiterOpts('whitespace'),
      { id: 'template', type: 'text', label: msg('Template'), default: '{2}, {1}', help: msg('{1} is the first field, {-1} the last, {0} the whole line and {n} the line number.') },
    ],
    run(input, o) {
      const delim = delimiterOf(o);
      const template = unescapeText(o.template);
      let row = 0;
      return eachOf(input, (line) => {
        if (!line.trim()) return line;
        const fields = splitRow(line, delim).map((f) => f.trim());
        row++;
        let size = 0;
        return template.replace(/\{(-?\d+|n)\}/g, (m, k) => {
          const i = Number(k);
          const value = k === 'n' ? String(row) : i === 0 ? line : fields.at(i > 0 ? i - 1 : i) ?? '';
          guard((size += value.length));
          return value;
        });
      });
    },
    example: { in: 'Ada Lovelace\nAlan Turing', out: 'Lovelace, Ada\nTuring, Alan' },
  },
  {
    id: 'fill-template', name: msg('Fill a Template from CSV'), cat: 'text', eachLine: false,
    desc: msg('Mail merge: repeat a template for every CSV row, replacing {column} with that row’s values.'),
    tags: ['mail merge', 'csv to text', 'bulk generator', 'placeholders', 'personalize'],
    placeholder: msg('Paste CSV with a header row'),
    opts: [
      { id: 'template', type: 'textarea', label: msg('Template'), default: '', placeholder: msg('Use {column} names from the header row, or {1}, {2}') },
      { id: 'between', type: 'text', label: msg('Between results'), default: '\\n' },
    ],
    async run(input, o) {
      if (!input.trim()) return '';
      const m = await import('papaparse');
      const Papa = m.default || m;
      const parsed = Papa.parse(input.replace(/^\ufeff/, '').trim(), { skipEmptyLines: 'greedy', delimiter: input.split('\n')[0].includes('\t') ? '\t' : '' });
      const [header, ...rows] = parsed.data;
      if (!header || !rows.length) throw new ToolError(t('Add a header row and at least one data row.'));
      const names = new Map(header.map((h, i) => [h.trim().toLowerCase(), i]));
      const template = o.template || header.map((h) => `${h.trim()}: {${h.trim()}}`).join('\n');
      const between = unescapeText(o.template ? o.between : '\\n\\n');
      let total = 0;
      return rows.map((row, r) => {
        guard((total += template.length + between.length));
        return template.replace(/\{([^{}\n]+)\}/g, (match, name) => {
          const key = name.trim().toLowerCase();
          const i = names.get(key) ?? (/^\d+$/.test(key) ? Number(key) - 1 : undefined);
          const value = i !== undefined && i >= 0 && i < header.length ? row[i] ?? '' : key === 'n' ? String(r + 1) : match;
          guard((total += value.length));
          return value;
        });
      }).join(between);
    },
    example: { in: 'name,city\nAda,London\nBob,"Paris, FR"', opts: { template: 'Hi {name} in {city}!' }, out: 'Hi Ada in London!\nHi Bob in Paris, FR!' },
  },
  {
    id: 'sequence-lines', name: msg('Sequence Generator (seq)'), cat: 'text', in: 'none',
    desc: msg('Generate numbered lines from a template, such as page URLs or file names.'),
    tags: ['seq', 'number list', 'range generator', 'counter'],
    opts: [
      { id: 'start', type: 'number', label: msg('Start at'), default: 1, min: -1e12, max: 1e12 },
      { id: 'count', type: 'int', label: msg('How many'), default: 10, min: 0, max: 100000 },
      { id: 'step', type: 'number', label: msg('Step'), default: 1, min: -1e9, max: 1e9 },
      { id: 'digits', type: 'int', label: msg('Minimum digits'), default: 1, min: 1, max: 30 },
      { id: 'template', type: 'text', label: msg('Template'), default: '{n}' },
    ],
    run(_, o) {
      const decimals = (n) => {
        const [mantissa, exp = '0'] = String(n).split('e');
        return Math.min(20, Math.max(0, (mantissa.split('.')[1]?.length || 0) - Number(exp)));
      };
      const places = Math.max(decimals(o.start), decimals(o.step));
      const template = unescapeText(o.template || '{n}');
      const slots = template.split('{n}');
      guard(o.count * (template.length + slots.length * (o.digits + 20)));
      return Array.from({ length: o.count }, (_, i) => {
        const value = o.start + i * o.step;
        const [whole, fraction] = Math.abs(value).toFixed(places).split('.');
        const number = `${value < 0 ? '-' : ''}${whole.padStart(o.digits, '0')}${fraction ? `.${fraction}` : ''}`;
        return slots.join(number);
      }).join('\n');
    },
    example: { opts: { count: 3, digits: 2, template: 'img-{n}.png' }, out: 'img-01.png\nimg-02.png\nimg-03.png' },
  },
  {
    id: 'repeat-text', name: msg('Repeat Text'), cat: 'text',
    desc: msg('Repeat text any number of times with a separator of your choice.'),
    tags: ['duplicate text', 'multiply', 'text repeater', 'yes'],
    opts: [
      { id: 'count', type: 'int', label: msg('Times'), default: 3, min: 0, max: 100000 },
      { id: 'separator', type: 'text', label: msg('Separator'), default: '\\n' },
    ],
    run(input, o) {
      const sep = unescapeText(o.separator);
      guard((input.length + sep.length) * o.count);
      return Array(o.count).fill(input).join(sep);
    },
    example: { in: 'ha', opts: { separator: '' }, out: 'hahaha' },
  },
  {
    id: 'truncate-text', name: msg('Truncate Text'), cat: 'text',
    desc: msg('Shorten text to a maximum number of characters or words and add an ellipsis.'),
    tags: ['shorten', 'limit characters', 'excerpt', 'ellipsis', 'character limit'],
    opts: [
      { id: 'length', type: 'int', label: msg('Maximum length'), default: 100, min: 0, max: 10_000_000 },
      { id: 'unit', type: 'select', label: msg('Count'), default: 'characters', choices: [['characters', msg('Characters')], ['words', msg('Words')]] },
      { id: 'ellipsis', type: 'text', label: msg('Ending'), default: '…' },
      { id: 'whole', type: 'bool', label: msg('Do not cut words in half'), default: true },
      { id: 'position', type: 'select', label: msg('Cut from'), default: 'end', choices: [['end', msg('End')], ['middle', msg('Middle')], ['start', msg('Start')]] },
    ],
    run(input, o) {
      const units = o.unit === 'words' ? input.match(/\S+\s*/g) || [] : graphemes(input);
      if (units.length <= o.length) return input;
      const end = o.ellipsis;
      // In character mode the ending counts toward the limit.
      const room = o.unit === 'words' ? o.length : Math.max(0, o.length - graphemes(end).length);
      const cut = (list, n, fromEnd) => {
        let part = (fromEnd ? list.slice(list.length - n) : list.slice(0, n)).join('');
        if (o.whole && o.unit === 'characters' && n > 0) {
          const edge = fromEnd ? list[list.length - n - 1] : list[n];
          const inner = fromEnd ? list[list.length - n] : list[n - 1];
          if (edge && /\S/.test(edge) && /\S/.test(inner)) {
            const trimmed = fromEnd ? part.replace(/^\S+/, '') : part.replace(/\S+$/, '');
            if (trimmed.trim()) part = trimmed;
          }
        }
        return part.trim();
      };
      if (o.position === 'start') return end + cut(units, room, true);
      if (o.position === 'middle') {
        const first = Math.ceil(room / 2);
        return `${cut(units, first, false)}${end}${cut(units, room - first, true)}`;
      }
      return cut(units, room, false) + end;
    },
    example: { in: 'The quick brown fox jumps over the lazy dog', opts: { length: 18 }, out: 'The quick brown…' },
  },
  {
    id: 'pad-lines', name: msg('Pad and Align Lines'), cat: 'text', eachLine: false,
    desc: msg('Pad every line to the same width: left-align, right-align or center text, with any fill character.'),
    tags: ['center text', 'right align', 'left pad', 'justify', 'zero pad', 'printf'],
    opts: [
      { id: 'align', type: 'select', label: msg('Alignment'), default: 'left', choices: [['left', msg('Left')], ['right', msg('Right')], ['center', msg('Center')]] },
      { id: 'width', type: 'int', label: msg('Width (0 = longest line)'), default: 0, min: 0, max: 10000 },
      { id: 'fill', type: 'text', label: msg('Fill character'), default: ' ' },
    ],
    run(input, o) {
      return mapLines(input, (lines) => {
        const clean = lines.map((l) => l.trim());
        const size = o.width || clean.reduce((n, l) => Math.max(n, width(l)), 0);
        guard(clean.length * size + input.length);
        const side = { left: 'right', right: 'left', center: 'both' }[o.align];
        return clean.map((l) => pad(l, size, side, chars(o.fill)[0] || ' '));
      });
    },
    example: { in: '7\n42\n1000', opts: { align: 'right', fill: '0' }, out: '0007\n0042\n1000' },
  },
  {
    id: 'find-replace', name: msg('Find and Replace'), cat: 'text', eachLine: false,
    desc: msg('Replace text or regular expression matches, with capture groups, whole-word and case options.'),
    tags: ['search and replace', 'sed', 'regex replace', 'substitute'],
    opts: [
      { id: 'find', type: 'text', label: msg('Find'), default: '' },
      { id: 'replace', type: 'text', label: msg('Replace with'), default: '' },
      { id: 'regex', type: 'bool', label: msg('Regular expression'), default: false },
      ignoreCaseOpt(),
      { id: 'word', type: 'bool', label: msg('Whole words only'), default: false },
      { id: 'all', type: 'bool', label: msg('Replace all matches'), default: true },
      { id: 'multiline', type: 'bool', label: msg('^ and $ match at every line'), default: true },
      { id: 'dotall', type: 'bool', label: msg('Dot matches line breaks'), default: false },
      { id: 'escapes', type: 'bool', label: msg('Read \\n and \\t in plain text mode'), default: false },
    ],
    run(input, o) {
      if (!o.find) return input;
      const plain = (s) => (o.escapes ? unescapeText(s) : s);
      let source = o.regex ? o.find : escapeRegExp(plain(o.find));
      if (o.word) source = `(?<![\\p{L}\\p{M}\\p{N}_])(?:${source})(?![\\p{L}\\p{M}\\p{N}_])`;
      const flags = `${o.all ? 'g' : ''}${o.ignorecase ? 'i' : ''}${o.multiline ? 'm' : ''}${o.dotall ? 's' : ''}`;
      const re = compileRegex(source, flags);
      const replacement = o.regex ? unescapeText(o.replace) : plain(o.replace);
      // Bound the output before building it: count matches, then assume each expands fully.
      if (replacement.length > 100) {
        let matches = 0;
        const probe = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
        for (const _ of input.matchAll(probe)) guard(input.length + ++matches * replacement.length);
      } else guard(input.length * (replacement.length + 1) / 4);
      if (/\$[&`'<\d]/.test(replacement) && o.regex) guard(input.length * (replacement.match(/\$/g).length + 1));
      return input.replace(re, o.regex ? replacement : () => replacement);
    },
    example: { in: '2026-03-09', opts: { find: '(\\d+)-(\\d+)-(\\d+)', replace: '$3/$2/$1', regex: true }, out: '09/03/2026' },
  },
  {
    id: 'batch-replace', name: msg('Bulk Find and Replace'), cat: 'text', eachLine: false,
    desc: msg('Apply many replacements at once from a list of “old => new” pairs.'),
    tags: ['multiple replace', 'mapping', 'dictionary replace', 'tr words'],
    opts: [
      { id: 'pairs', type: 'textarea', label: msg('Replacement pairs'), default: '', placeholder: msg('One pair per line: old => new') },
      { id: 'divider', type: 'text', label: msg('Pair divider'), default: '=>' },
      ignoreCaseOpt(),
      { id: 'word', type: 'bool', label: msg('Whole words only'), default: false },
    ],
    run(input, o) {
      const divider = unescapeText(o.divider || '=>');
      const map = new Map();
      const fold = (s) => (o.ignorecase ? s.toLowerCase() : s);
      linesOf(o.pairs).forEach((line, i) => {
        if (!line.trim()) return;
        const at = line.indexOf(divider);
        if (at < 0) throw new ToolError(t('Pair on line {line} has no divider.', { line: i + 1 }));
        const trim = (s) => (/\s/.test(divider) ? s : s.trim());
        const from = unescapeText(trim(line.slice(0, at)));
        if (from) map.set(fold(from), unescapeText(trim(line.slice(at + divider.length))));
      });
      if (!map.size) return input;
      if (map.size > 5000) throw new ToolError(t('The result would be too large.'));
      // One pass, longest first, so replacements never feed each other.
      let source = [...map.keys()].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|');
      if (o.word) source = `(?<![\\p{L}\\p{M}\\p{N}_])(?:${source})(?![\\p{L}\\p{M}\\p{N}_])`;
      let total = input.length;
      return input.replace(new RegExp(source, o.ignorecase ? 'giu' : 'gu'), (m) => {
        const value = map.get(fold(m)) ?? m;
        guard((total += value.length));
        return value;
      });
    },
    example: { in: 'a cat and a dog', opts: { pairs: 'cat => dog\ndog => cat' }, out: 'a dog and a cat' },
  },
];
