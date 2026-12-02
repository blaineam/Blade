// IDs, random values, placeholder and test data, QR codes, barcodes and project files.
import { t, msg } from '../core/i18n.js';
import { ToolError, makeFile, utf8 } from '../core/values.js';

import { shellSplit } from './encode.js';
import { randomInt, randomItem, randomBytes, randomChars, toHex } from './security.js';

// Keeps a name from closing the comment it is written into (block comments and HTML comments).
function commentSafe(s) {
  let out = s;
  for (let prev; prev !== out;) { prev = out; out = out.split('*/').join('').split('-->').join(''); }
  return out;
}

const L = {
  count: msg('How many'),
  length: msg('Length'),
  upper: msg('Uppercase'),
  format: msg('Format'),
  name: msg('Name'),
  project: msg('Project name'),
  separator: msg('Separator'),
  lines: msg('One item per line'),
};

const countOpt = (def = 5, max = 1000) => ({ id: 'count', type: 'int', label: L.count, default: def, min: 1, max });
const times = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));
const gen = (id, name, desc, tags, opts, run, example, extra = {}) => ({ id, name, desc, cat: 'generate', tags, in: 'none', live: false, opts, run: (_, o) => run(o), example, ...extra });

const items = (text) => {
  const list = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (!list.length) throw new ToolError(t('Enter at least one item, one per line.'));
  if (list.length > 100000) throw new ToolError(t('That list is too long.'));
  return list;
};

/** Fisher-Yates with unbiased indexes. */
export function shuffle(list) {
  const out = list.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** A uniform BigInt in [0, bound). */
function randomBig(bound) {
  const bits = (bound - 1n).toString(2).length;
  const bytes = Math.ceil(bits / 8);
  const excess = BigInt(bytes * 8 - bits);
  for (;;) {
    const v = BigInt(`0x0${toHex(randomBytes(bytes))}`) >> excess;
    if (v < bound) return v;
  }
}

// ---- identifiers ------------------------------------------------------------

const asUuid = (b) => {
  const h = toHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
};

function stamp(bytes, version) {
  bytes[6] = (bytes[6] & 0x0f) | (version << 4);
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytes;
}

const uuid4 = () => asUuid(stamp(randomBytes(16), 4));

/** Time-ordered, and strictly increasing within one batch. */
function uuid7Batch(count, now = Date.now()) {
  let time = now;
  let counter = randomInt(2048);
  return times(count, () => {
    const b = randomBytes(16);
    if (counter > 0xfff) { time++; counter = randomInt(2048); }
    let ms = time;
    for (let i = 5; i >= 0; i--) { b[i] = ms % 256; ms = Math.floor(ms / 256); }
    b[6] = counter >> 8;
    b[7] = counter & 255;
    counter++;
    return asUuid(stamp(b, 7));
  });
}

const GREGORIAN = 122192928000000000n; // 100 ns ticks from 1582-10-15 to 1970-01-01

function uuid1Batch(count, version) {
  const node = randomBytes(6);
  node[0] |= 1; // the multicast bit marks a random node, so no hardware address is exposed
  const clock = randomInt(0x4000);
  const base = BigInt(Date.now()) * 10000n + GREGORIAN;
  return times(count, (i) => {
    const hex = (base + BigInt(i)).toString(16).padStart(15, '0');
    const tail = `${(0x8000 | clock).toString(16)}-${toHex(node)}`;
    return version === 6
      ? `${hex.slice(0, 8)}-${hex.slice(8, 12)}-6${hex.slice(12)}-${tail}`
      : `${hex.slice(7)}-${hex.slice(3, 7)}-1${hex.slice(0, 3)}-${tail}`;
  });
}

const uuidBytes = (text) => {
  const h = text.trim().replace(/^urn:uuid:/i, '').replace(/[{}-]/g, '');
  if (!/^[0-9a-f]{32}$/i.test(h)) throw new ToolError(t('That is not a valid UUID.'));
  return Uint8Array.from(h.match(/../g), (v) => parseInt(v, 16));
};

const NAMESPACES = { dns: '6ba7b810-9dad-11d1-80b4-00c04fd430c8', url: '6ba7b811-9dad-11d1-80b4-00c04fd430c8', oid: '6ba7b812-9dad-11d1-80b4-00c04fd430c8', x500: '6ba7b814-9dad-11d1-80b4-00c04fd430c8' };

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

function ulidBatch(count, now = Date.now()) {
  let ms = now;
  let time = '';
  for (let i = 0; i < 10; i++) { time = CROCKFORD[ms % 32] + time; ms = Math.floor(ms / 32); }
  let random = BigInt(`0x${toHex(randomBytes(10))}`) >> 1n; // leaves room to count upward
  return times(count, () => {
    let v = random++;
    let tail = '';
    for (let i = 0; i < 16; i++) { tail = CROCKFORD[Number(v & 31n)] + tail; v >>= 5n; }
    return time + tail;
  });
}

const iso = (ms) => {
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? '—' : d.toISOString();
};

function inspectId(text) {
  const s = text.trim();
  if (/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i.test(s)) {
    const ms = [...s.slice(0, 10).toUpperCase()].reduce((n, c) => n * 32 + CROCKFORD.indexOf(c), 0);
    return `${t('Type')}: ULID\n${t('Time')}: ${iso(ms)}`;
  }
  if (/^[0-9a-f]{24}$/i.test(s)) return `${t('Type')}: ObjectID\n${t('Time')}: ${iso(parseInt(s.slice(0, 8), 16) * 1000)}`;
  const b = uuidBytes(s);
  const canonical = asUuid(b);
  const lines = [`UUID: ${canonical}`];
  if (b.every((x) => x === 0)) return `${lines[0]}\n${t('Type')}: Nil UUID`;
  if (b.every((x) => x === 255)) return `${lines[0]}\n${t('Type')}: Max UUID`;
  const variant = b[8] >> 6;
  const version = b[6] >> 4;
  if (variant !== 2) return `${lines[0]}\n${t('Not an RFC 9562 variant.')}`;
  lines.push(`${t('Version')}: ${version}`);
  const h = toHex(b);
  if (version === 7) lines.push(`${t('Time')}: ${iso(parseInt(h.slice(0, 12), 16))}`);
  if (version === 1 || version === 6) {
    const ticks = BigInt(`0x${version === 1 ? h.slice(13, 16) + h.slice(8, 12) + h.slice(0, 8) : h.slice(0, 12) + h.slice(13, 16)}`);
    lines.push(`${t('Time')}: ${iso(Number((ticks - GREGORIAN) / 10000n))}`);
    lines.push(`${t('Node')}: ${h.slice(20).match(/../g).join(':')}`);
  }
  return lines.join('\n');
}

const NANO = '_-0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz';
const ALPHABETS = {
  alnum: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789',
  lower: 'abcdefghijklmnopqrstuvwxyz0123456789',
  upper: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789',
  letters: 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  digits: '0123456789',
  hex: '0123456789abcdef',
  ascii: Array.from({ length: 94 }, (_, i) => String.fromCharCode(33 + i)).join(''),
  safe: '23456789ABCDEFGHJKMNPQRSTUVWXYZ',
};

const uuidStyle = [
  { id: 'upper', type: 'bool', label: L.upper, default: false },
  { id: 'hyphens', type: 'bool', label: msg('Include hyphens'), default: true },
];
const styleUuid = (list, o) => list.map((u) => (o.upper ? u.toUpperCase() : u)).map((u) => (o.hyphens ? u : u.replace(/-/g, ''))).join('\n');

const idTools = [
  gen('uuid-v4', msg('UUID v4 Generator'), msg('Random version 4 UUIDs (GUIDs).'), ['guid', 'unique id'],
    [countOpt(), ...uuidStyle], (o) => styleUuid(times(o.count, uuid4), o),
    { opts: { count: 1 }, match: /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/ }),
  gen('uuid-v7', msg('UUID v7 Generator'), msg('Time-ordered version 7 UUIDs, great for database keys.'), ['guid', 'sortable id'],
    [countOpt(), ...uuidStyle], (o) => styleUuid(uuid7Batch(o.count), o),
    { opts: { count: 1 }, match: /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/ }),
  gen('uuid-v1', msg('UUID v1 / v6 Generator'), msg('Timestamp-based UUIDs with a random node, in version 1 or 6.'), ['guid', 'uuid6'],
    [countOpt(), { id: 'version', type: 'select', label: msg('Version'), default: '1', choices: ['1', '6'] }, ...uuidStyle],
    (o) => styleUuid(uuid1Batch(o.count, Number(o.version)), o),
    { opts: { count: 1 }, match: /^[0-9a-f]{8}-[0-9a-f]{4}-1[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/ }),
  {
    id: 'uuid-v5', name: msg('UUID v5 / v3 Generator'), cat: 'generate', tags: ['name-based uuid', 'deterministic'],
    desc: msg('Repeatable UUIDs made from a namespace and a name.'),
    opts: [
      { id: 'namespace', type: 'select', label: msg('Namespace'), default: 'dns', choices: [['dns', 'DNS'], ['url', 'URL'], ['oid', 'OID'], ['x500', 'X.500'], ['custom', msg('Custom')]] },
      { id: 'custom', type: 'text', label: msg('Custom namespace UUID'), default: '' },
      { id: 'version', type: 'select', label: msg('Version'), default: '5', choices: [['5', '5 (SHA-1)'], ['3', '3 (MD5)']] },
    ],
    async run(input, o) {
      if (!input) throw new ToolError(t('Type some text first.'));
      const namespace = uuidBytes(o.namespace === 'custom' ? o.custom : NAMESPACES[o.namespace]);
      const name = utf8(input);
      const data = new Uint8Array(16 + name.length);
      data.set(namespace);
      data.set(name, 16);
      const wasm = await import('hash-wasm');
      const hex = await (o.version === '3' ? wasm.md5(data) : wasm.sha1(data));
      return asUuid(stamp(Uint8Array.from(hex.slice(0, 32).match(/../g), (v) => parseInt(v, 16)), Number(o.version)));
    },
    example: { in: 'www.example.com', out: '2ed6657d-e927-568b-95e1-2665a8aea6a2' },
  },
  {
    id: 'uuid-inspect', name: msg('UUID / ULID Inspector'), cat: 'generate', tags: ['decode uuid', 'timestamp', 'guid', 'objectid'],
    desc: msg('Check a UUID, ULID or ObjectID and read its version and creation time.'),
    run: (s) => inspectId(s),
    example: { in: '017f22e2-79b0-7cc3-98c4-dc0c0c07398f', match: /7\n.*2022-02-22T19:22:22\.000Z/ },
  },
  gen('ulid-generate', msg('ULID Generator'), msg('Sortable, 26-character unique IDs.'), ['unique id', 'sortable'],
    [countOpt(), { id: 'lower', type: 'bool', label: msg('Lowercase'), default: false }],
    (o) => { const out = ulidBatch(o.count).join('\n'); return o.lower ? out.toLowerCase() : out; },
    { opts: { count: 1 }, match: /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/ }),
  gen('nanoid-generate', msg('Nano ID Generator'), msg('Short URL-safe random IDs of any length.'), ['short id', 'nanoid'],
    [countOpt(), { id: 'length', type: 'int', label: L.length, default: 21, min: 2, max: 256 }, { id: 'alphabet', type: 'text', label: msg('Custom alphabet (optional)'), default: '' }],
    (o) => {
      const alphabet = o.alphabet ? [...new Set(o.alphabet.slice(0, 256))].join('') : NANO;
      if ([...alphabet].length < 2) throw new ToolError(t('The alphabet needs at least two different characters.'));
      return times(o.count, () => randomChars(alphabet, o.length)).join('\n');
    }, { opts: { count: 1 }, match: /^[\w-]{21}$/ }),
  gen('objectid-generate', msg('ObjectID Generator'), msg('24-character hex ObjectIDs with a timestamp prefix.'), ['mongodb', 'bson'],
    [countOpt()], (o) => {
      const time = Math.floor(Date.now() / 1000).toString(16).padStart(8, '0');
      const random = toHex(randomBytes(5));
      const start = randomInt(0x1000000);
      return times(o.count, (i) => `${time}${random}${((start + i) % 0x1000000).toString(16).padStart(6, '0')}`).join('\n');
    }, { opts: { count: 1 }, match: /^[0-9a-f]{24}$/ }),
];

// ---- random values ----------------------------------------------------------

const randomTools = [
  gen('random-string', msg('Random String Generator'), msg('Cryptographically random strings from the characters you choose.'), ['random text', 'token'],
    [
      countOpt(), { id: 'length', type: 'int', label: L.length, default: 16, min: 1, max: 4096 },
      { id: 'set', type: 'select', label: msg('Characters'), default: 'alnum', choices: [['alnum', msg('Letters and digits')], ['lower', msg('Lowercase and digits')], ['upper', msg('Uppercase and digits')], ['letters', msg('Letters only')], ['digits', msg('Digits only')], ['hex', msg('Hex')], ['ascii', msg('All printable ASCII')], ['safe', msg('No look-alike characters')]] },
      { id: 'custom', type: 'text', label: msg('Custom alphabet (optional)'), default: '' },
    ],
    (o) => {
      if (o.count * o.length > 1_000_000) throw new ToolError(t('That is too much output. Lower the count or the length.'));
      const alphabet = o.custom ? [...new Set(o.custom.slice(0, 1000))].join('') : ALPHABETS[o.set];
      return times(o.count, () => randomChars(alphabet, o.length)).join('\n');
    }, { opts: { count: 1 }, match: /^[A-Za-z0-9]{16}$/ }),
  gen('random-number', msg('Random Number Generator'), msg('Fair random numbers in any range, with or without repeats.'), ['rng', 'dice', 'lottery', 'raffle'],
    [
      { id: 'min', type: 'number', label: msg('Minimum'), default: 1, min: -1e12, max: 1e12 },
      { id: 'max', type: 'number', label: msg('Maximum'), default: 100, min: -1e12, max: 1e12 },
      countOpt(1, 10000),
      { id: 'decimals', type: 'int', label: msg('Decimal places'), default: 0, min: 0, max: 6 },
      { id: 'unique', type: 'bool', label: msg('No repeats'), default: false },
      { id: 'sort', type: 'bool', label: msg('Sort the results'), default: false },
    ],
    (o) => {
      const scale = 10 ** o.decimals;
      const low = Math.ceil(o.min * scale - 1e-9);
      const high = Math.floor(o.max * scale + 1e-9);
      if (high < low) throw new ToolError(t('The maximum must be at least the minimum.'));
      const span = BigInt(high) - BigInt(low) + 1n;
      if (o.unique && BigInt(o.count) > span) throw new ToolError(t('There are not enough different numbers in that range.'));
      let picks;
      if (o.unique) {
        // A sparse Fisher-Yates shuffle: fair and fast even when almost the whole range is wanted.
        const moved = new Map();
        picks = times(o.count, (i) => {
          const at = BigInt(i);
          const j = at + randomBig(span - at);
          const value = moved.get(j) ?? j;
          moved.set(j, moved.get(at) ?? at);
          return value;
        });
      } else picks = times(o.count, () => randomBig(span));
      const values = picks.map((p) => (low + Number(p)) / scale);
      if (o.sort) values.sort((a, b) => a - b);
      return values.map((v) => v.toFixed(o.decimals)).join('\n');
    }, { opts: { min: 5, max: 5 }, out: '5' }),
  gen('random-bytes', msg('Random Bytes Generator'), msg('Secure random bytes as a downloadable binary file or text.'), ['entropy', 'random file', 'random data'],
    [
      { id: 'length', type: 'int', label: msg('Bytes'), default: 32, min: 1, max: 10485760 },
      { id: 'format', type: 'select', label: L.format, default: 'hex', choices: [['hex', msg('Hex')], ['base64', 'Base64'], ['c', msg('C array')], ['file', msg('Binary file')]] },
    ],
    (o) => {
      if (o.format !== 'file' && o.length > 65536) throw new ToolError(t('For more than 64 KB, choose the binary file format.'));
      const bytes = randomBytes(o.length);
      if (o.format === 'file') return makeFile('random.bin', bytes);
      if (o.format === 'hex') return toHex(bytes);
      if (o.format === 'c') return `unsigned char data[${bytes.length}] = { ${Array.from(bytes, (b) => `0x${toHex([b])}`).join(', ')} };`;
      return btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
    }, { match: /^[0-9a-f]{64}$/ }),
  gen('random-date', msg('Random Date Generator'), msg('Random dates and times between two dates.'), ['test dates'],
    [
      { id: 'from', type: 'text', label: msg('From (YYYY-MM-DD)'), default: '2000-01-01' },
      { id: 'to', type: 'text', label: msg('To (YYYY-MM-DD)'), default: '2030-12-31' },
      countOpt(),
      { id: 'format', type: 'select', label: L.format, default: 'date', choices: [['date', msg('Date')], ['iso', 'ISO 8601'], ['unix', msg('Unix time')]] },
    ],
    (o) => {
      const parse = (v) => {
        const ms = /^\d{4}-\d\d-\d\d$/.test(v.trim()) ? Date.parse(`${v.trim()}T00:00:00Z`) : NaN;
        if (Number.isNaN(ms)) throw new ToolError(t('Dates must look like 2026-01-31.'));
        return ms;
      };
      const start = parse(o.from);
      const end = parse(o.to) + 86400000;
      if (end <= start) throw new ToolError(t('The end date must not be before the start date.'));
      return times(o.count, () => {
        const ms = start + Number(randomBig(BigInt((end - start) / 1000))) * 1000;
        if (o.format === 'unix') return String(ms / 1000);
        return o.format === 'iso' ? iso(ms).replace('.000', '') : iso(ms).slice(0, 10);
      }).join('\n');
    }, { opts: { from: '2026-03-01', to: '2026-03-01', count: 1 }, out: '2026-03-01' }),
  {
    id: 'random-picker', name: msg('Random Picker'), cat: 'generate', live: false, eachLine: false,
    desc: msg('Pick winners or shuffle a list fairly, one item per line.'), tags: ['raffle', 'shuffle list', 'name picker', 'wheel', 'giveaway'],
    placeholder: L.lines,
    opts: [
      { id: 'pick', type: 'int', label: msg('How many to pick (0 = shuffle all)'), default: 1, min: 0, max: 10000 },
      { id: 'repeat', type: 'bool', label: msg('Allow the same item twice'), default: false },
    ],
    run(input, o) {
      const list = items(input);
      if (o.repeat) return times(o.pick || list.length, () => randomItem(list)).join('\n');
      return shuffle(list).slice(0, o.pick || list.length).join('\n');
    },
    example: { in: 'only one', out: 'only one' },
  },
  {
    id: 'random-teams', name: msg('Random Team Generator'), cat: 'generate', live: false, eachLine: false,
    desc: msg('Split a list of names into fair random teams.'), tags: ['groups', 'team picker'],
    placeholder: L.lines,
    opts: [{ id: 'teams', type: 'int', label: msg('Number of teams'), default: 2, min: 1, max: 100 }],
    run(input, o) {
      const list = shuffle(items(input));
      const count = Math.min(o.teams, list.length);
      return times(count, (i) => `${t('Team {number}', { number: i + 1 })}\n${list.filter((_, j) => j % count === i).join('\n')}`).join('\n\n');
    },
    example: { in: 'Ada\nBo\nCy\nDee', match: /\n\n/ },
  },
  gen('dice-roller', msg('Dice Roller'), msg('Roll dice using notation such as 3d6+2 or d20.'), ['d20', 'tabletop', 'rpg'],
    [{ id: 'dice', type: 'text', label: msg('Dice notation'), default: '2d6' }, countOpt(1, 100)],
    (o) => {
      const text = o.dice.replace(/\s/g, '').toLowerCase();
      const parts = text.match(/[+-]?[^+-]+/g) || [];
      let total = 0;
      const terms = parts.map((part) => {
        const m = /^([+-]?)(?:(\d{0,3})d(\d{1,6}|%)|(\d{1,9}))$/.exec(part);
        if (!m) throw new ToolError(t('Use dice notation such as 3d6+2.'));
        const sign = m[1] === '-' ? -1 : 1;
        if (m[4] !== undefined) return { sign, flat: Number(m[4]) };
        const number = Number(m[2] || 1);
        const sides = m[3] === '%' ? 100 : Number(m[3]);
        total += number;
        if (!sides || total > 500) throw new ToolError(t('Use dice notation such as 3d6+2.'));
        return { sign, number, sides };
      });
      if (!terms.length) throw new ToolError(t('Use dice notation such as 3d6+2.'));
      return times(o.count, () => {
        let sum = 0;
        const shown = terms.map((term) => {
          if (term.flat !== undefined) { sum += term.sign * term.flat; return `${term.sign < 0 ? '- ' : '+ '}${term.flat}`; }
          const rolls = times(term.number, () => 1 + randomInt(term.sides));
          sum += term.sign * rolls.reduce((a, b) => a + b, 0);
          return `${term.sign < 0 ? '- ' : '+ '}[${rolls.join(', ')}]`;
        }).join(' ').replace(/^\+ /, '');
        return `${shown} = ${sum}`;
      }).join('\n');
    }, { opts: { dice: '2d1+3' }, out: '[1, 1] + 3 = 5' }),
  gen('coin-flip', msg('Coin Flip'), msg('Flip one fair coin or thousands, with totals.'), ['heads or tails', 'yes or no'],
    [countOpt(1, 10000)],
    (o) => {
      let heads = 0;
      const flips = times(o.count, () => {
        const h = randomInt(2) === 0;
        if (h) heads++;
        return h ? t('Heads') : t('Tails');
      });
      return o.count === 1 ? flips[0] : `${flips.join('\n')}\n\n${t('Heads')}: ${heads}\n${t('Tails')}: ${o.count - heads}`;
    }, { opts: { count: 3 }, match: /: \d\n.*: \d$/ }),
];

// ---- placeholder and test data ----------------------------------------------

const LOREM = 'lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod tempor incididunt ut labore et dolore magna aliqua enim ad minim veniam quis nostrud exercitation ullamco laboris nisi aliquip ex ea commodo consequat duis aute irure in reprehenderit voluptate velit esse cillum eu fugiat nulla pariatur excepteur sint occaecat cupidatat non proident sunt culpa qui officia deserunt mollit anim id est laborum at vero eos accusamus iusto odio dignissimos ducimus blanditiis praesentium voluptatum deleniti atque corrupti quos dolores quas molestias excepturi occaecati cupiditate provident similique mollitia animi dolorum fuga harum quidem rerum facilis expedita distinctio nam libero tempore cum soluta nobis eligendi optio cumque nihil impedit quo minus maxime placeat facere possimus omnis voluptas assumenda repellendus'.split(' ');

const capital = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const loremWords = (n) => times(n, () => randomItem(LOREM));

function loremSentence() {
  const words = loremWords(6 + randomInt(10));
  if (words.length > 9) words[3 + randomInt(4)] += ',';
  return `${capital(words.join(' '))}.`;
}

const FIRST = 'Ada Alan Amara Arjun Beatriz Boris Camille Carlos Chen Daria Diego Elena Emeka Farah Felix Grace Hana Hugo Ines Ivan Jasmine Jonas Kai Keiko Lars Leila Liam Lucia Mateo Maya Mei Milo Nadia Nils Noor Omar Olga Paolo Priya Quinn Rafael Rina Rosa Sam Sana Soren Tariq Tessa Theo Uma Viktor Wen Ximena Yara Yusuf Zara Zeno'.split(' ');
const LAST = 'Abbott Adeyemi Almeida Andersen Baker Banerjee Becker Bianchi Brandt Carter Castillo Chen Costa Dubois Ellis Eriksson Farouk Fischer Fontaine Garcia Haddad Hansen Hoang Ito Iyer Jensen Kaplan Kim Kovac Larsen Lopez Marino Mbeki Meyer Moreau Nakamura Nguyen Novak Okafor Olsen Park Patel Pereira Quintero Reyes Rossi Sato Schmidt Silva Singh Sokolov Tanaka Torres Varga Weber Wright Yamada Zhang'.split(' ');
const STREETS = 'Maple Oak Cedar Birch Willow Harbor Meadow Orchard River Summit Garden Lantern'.split(' ');
const CITIES = ['Sampleville', 'Testford', 'Mockton', 'Placeholder Falls', 'Demo Harbor', 'Fixture Springs', 'Example City'];
const COMPANY_A = 'Acme Northwind Bluepine Copperfield Lanternworks Quartzline Harborlight Meadowbrook Silverleaf Ironwood Brightfield Cloudberry'.split(' ');
const COMPANY_B = ['Labs', 'Studio', 'Systems', 'Logistics', 'Foods', 'Analytics', 'Works', 'Partners'];
const JOBS = ['Engineer', 'Designer', 'Product Manager', 'Analyst', 'Researcher', 'Support Specialist', 'Accountant', 'Teacher', 'Technician', 'Writer'];

const person = () => ({ first: randomItem(FIRST), last: randomItem(LAST) });
// Only domains reserved for examples, and phone numbers reserved for fiction, are ever produced.
const emailFor = (p, i = '') => `${p.first}.${p.last}${i}@example.${randomItem(['com', 'org', 'net'])}`.toLowerCase();
const fakePhone = () => `+1-${200 + randomInt(8) * 100 + 1 + randomInt(9)}-555-01${String(randomInt(100)).padStart(2, '0')}`;
const fakeAddress = () => `${1 + randomInt(9999)} ${randomItem(STREETS)} ${randomItem(['Street', 'Avenue', 'Road', 'Lane'])}, ${randomItem(CITIES)}, ZZ 000${String(randomInt(100)).padStart(2, '0')}`;
const fakeCompany = () => `${randomItem(COMPANY_A)} ${randomItem(COMPANY_B)} (Example)`;
const fakeIp = (v) => (v === '6'
  ? `2001:db8:${times(6, () => randomInt(65536).toString(16)).join(':')}`
  : `${randomItem(['192.0.2', '198.51.100', '203.0.113'])}.${1 + randomInt(254)}`);
const fakeMac = () => {
  const b = randomBytes(6);
  b[0] = (b[0] & 0xfc) | 2; // locally administered, unicast
  return Array.from(b, (x) => toHex([x])).join(':');
};

const csvCell = (v) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
function table(rows, format, name = 'users') {
  const keys = Object.keys(rows[0]);
  if (format === 'csv') return [keys.join(','), ...rows.map((r) => keys.map((k) => csvCell(r[k])).join(','))].join('\n');
  if (format === 'ndjson') return rows.map((r) => JSON.stringify(r)).join('\n');
  if (format === 'sql') {
    const value = (v) => (typeof v === 'string' ? `'${v.replace(/'/g, "''")}'` : String(v).toUpperCase());
    return rows.map((r) => `INSERT INTO ${name} (${keys.join(', ')}) VALUES (${keys.map((k) => value(r[k])).join(', ')});`).join('\n');
  }
  return JSON.stringify(rows, null, 2);
}

const dataTools = [
  gen('lorem-ipsum', msg('Lorem Ipsum Generator'), msg('Placeholder text as words, sentences, paragraphs or list items.'), ['dummy text', 'filler text'],
    [
      { id: 'unit', type: 'select', label: msg('Unit'), default: 'paragraphs', choices: [['paragraphs', msg('Paragraphs')], ['sentences', msg('Sentences')], ['words', msg('Words')], ['list', msg('List items')]] },
      countOpt(3, 500),
      { id: 'classic', type: 'bool', label: msg('Start with “Lorem ipsum”'), default: true },
      { id: 'html', type: 'bool', label: msg('Wrap in HTML tags'), default: false },
    ],
    (o) => {
      const opening = 'Lorem ipsum dolor sit amet, consectetur adipiscing elit.';
      if (o.unit === 'words') {
        const words = loremWords(o.count);
        if (o.classic) LOREM.slice(0, Math.min(8, o.count)).forEach((w, i) => { words[i] = w; });
        return o.html ? `<p>${words.join(' ')}</p>` : words.join(' ');
      }
      const units = times(o.count, () => (o.unit === 'paragraphs' ? times(3 + randomInt(4), loremSentence).join(' ') : loremSentence()));
      if (o.classic) units[0] = o.unit === 'paragraphs' ? `${opening} ${units[0]}` : opening;
      if (o.unit === 'list') return o.html ? `<ul>\n${units.map((u) => `  <li>${u}</li>`).join('\n')}\n</ul>` : units.map((u) => `- ${u}`).join('\n');
      if (o.html) return units.map((u) => `<p>${u}</p>`).join('\n');
      return units.join(o.unit === 'paragraphs' ? '\n\n' : ' ');
    }, { opts: { count: 1 }, match: /^Lorem ipsum dolor sit amet, consectetur/ }),
  gen('fake-users', msg('Test Data Generator'), msg('Fictitious user records as JSON, CSV or SQL, with example.com emails.'), ['mock data', 'fake data', 'seed data', 'dummy users'],
    [countOpt(10, 5000), { id: 'format', type: 'select', label: L.format, default: 'json', choices: [['json', 'JSON'], ['ndjson', 'NDJSON'], ['csv', 'CSV'], ['sql', 'SQL INSERT']] }],
    (o) => table(times(o.count, (i) => {
      const p = person();
      return { id: i + 1, uuid: uuid4(), firstName: p.first, lastName: p.last, email: emailFor(p, i + 1), phone: fakePhone(), company: fakeCompany(), jobTitle: randomItem(JOBS), address: fakeAddress(), active: randomInt(4) !== 0, createdAt: iso(Date.UTC(2020, 0, 1) + randomInt(2000) * 86400000).slice(0, 10) };
    }), o.format), { opts: { count: 2 }, match: /"email": "[a-z]+\.[a-z]+1@example\.(com|org|net)"/ }),
  gen('fake-names', msg('Random Name Generator'), msg('Made-up full names for mock-ups and tests.'), ['fake names'],
    [countOpt(10)], (o) => times(o.count, () => { const p = person(); return `${p.first} ${p.last}`; }).join('\n'), { opts: { count: 1 }, match: /^[A-Z]\w+ [A-Z]\w+$/ }),
  gen('fake-emails', msg('Test Email Generator'), msg('Safe test email addresses on reserved example domains.'), ['fake email', 'dummy email'],
    [countOpt(10)], (o) => times(o.count, (i) => emailFor(person(), i + 1)).join('\n'), { opts: { count: 1 }, match: /@example\.(com|org|net)$/ }),
  gen('fake-phone-numbers', msg('Test Phone Number Generator'), msg('Phone numbers from the 555-01xx range reserved for fiction.'), ['fake phone'],
    [countOpt(10)], (o) => times(o.count, fakePhone).join('\n'), { opts: { count: 1 }, match: /^\+1-\d{3}-555-01\d\d$/ }),
  gen('fake-addresses', msg('Test Address Generator'), msg('Obviously fictitious street addresses for forms and mock-ups.'), ['fake address'],
    [countOpt(10)], (o) => times(o.count, fakeAddress).join('\n'), { opts: { count: 1 }, match: /ZZ 000\d\d$/ }),
  gen('fake-ip-addresses', msg('Test IP & MAC Generator'), msg('IP addresses from documentation ranges, or locally administered MACs.'), ['random ip', 'random mac'],
    [{ id: 'type', type: 'select', label: msg('Type'), default: '4', choices: [['4', 'IPv4'], ['6', 'IPv6'], ['mac', 'MAC']] }, countOpt(10)],
    (o) => times(o.count, () => (o.type === 'mac' ? fakeMac() : fakeIp(o.type))).join('\n'), { opts: { count: 1 }, match: /^(192\.0\.2|198\.51\.100|203\.0\.113)\.\d+$/ }),
  gen('placeholder-image', msg('Placeholder Image Generator'), msg('SVG placeholder images of any size, with your text and colors.'), ['dummy image', 'svg placeholder'],
    [
      { id: 'width', type: 'int', label: msg('Width'), default: 600, min: 1, max: 10000 },
      { id: 'height', type: 'int', label: msg('Height'), default: 400, min: 1, max: 10000 },
      { id: 'text', type: 'text', label: msg('Text (blank = size)'), default: '' },
      { id: 'background', type: 'color', label: msg('Background color'), default: '#d7dbe2' },
      { id: 'color', type: 'color', label: msg('Text color'), default: '#4b5563' },
    ],
    (o) => {
      const label = (o.text.slice(0, 200) || `${o.width} × ${o.height}`);
      const size = Math.max(6, Math.round(Math.min(o.height / 4, (o.width * 1.5) / Math.max(4, label.length))));
      return makeFile(`placeholder-${o.width}x${o.height}.svg`, `<svg xmlns="http://www.w3.org/2000/svg" width="${o.width}" height="${o.height}" viewBox="0 0 ${o.width} ${o.height}"><rect width="100%" height="100%" fill="${safeColor(o.background)}"/><text x="50%" y="50%" fill="${safeColor(o.color)}" font-family="sans-serif" font-size="${size}" text-anchor="middle" dominant-baseline="central">${xml(label)}</text></svg>\n`);
    }, { match: /width="600" height="400"[\s\S]*600 × 400/ }),
  {
    id: 'identicon', name: msg('Identicon Generator'), cat: 'generate', tags: ['avatar', 'default avatar'], eachLine: false,
    desc: msg('A unique, repeatable avatar made from any text, as SVG.'),
    opts: [{ id: 'size', type: 'int', label: msg('Size (px)'), default: 256, min: 16, max: 4096 }],
    async run(input, o) {
      if (!input) throw new ToolError(t('Type some text first.'));
      const { sha256 } = await import('hash-wasm');
      const b = Uint8Array.from((await sha256(input)).match(/../g), (v) => parseInt(v, 16));
      let path = '';
      for (let x = 0; x < 3; x++) {
        for (let y = 0; y < 5; y++) {
          if (!(b[x * 5 + y] & 1)) continue;
          for (const column of new Set([x, 4 - x])) path += `M${column + 1} ${y + 1}h1v1h-1z`;
        }
      }
      return makeFile('identicon.svg', `<svg xmlns="http://www.w3.org/2000/svg" width="${o.size}" height="${o.size}" viewBox="0 0 7 7" shape-rendering="crispEdges"><rect width="7" height="7" fill="#eef0f4"/><path fill="hsl(${((b[30] << 8) | b[31]) % 360} 60% 48%)" d="${path}"/></svg>\n`);
    },
    example: { in: 'user@example.com', match: /^<svg/ },
  },
];

// ---- QR codes ---------------------------------------------------------------

const xml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c])).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '');

function safeColor(value) {
  const v = String(value).trim();
  if (/^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|[a-z]{3,20}|(rgb|hsl|oklch|oklab|lab|lch|hwb)a?\([\d\s.,%/+-]+(deg)?[\d\s.,%/+-]*\))$/i.test(v)) return v;
  throw new ToolError(t('"{value}" is not a valid color.', { value: v.slice(0, 40) }));
}

const qrOpts = [
  { id: 'level', type: 'select', label: msg('Error correction'), default: 'M', choices: [['L', 'L (7%)'], ['M', 'M (15%)'], ['Q', 'Q (25%)'], ['H', 'H (30%)']] },
  { id: 'scale', type: 'int', label: msg('Module size (px)'), default: 8, min: 1, max: 40 },
  { id: 'margin', type: 'int', label: msg('Quiet zone (modules)'), default: 4, min: 0, max: 20 },
  { id: 'dark', type: 'color', label: msg('Foreground color'), default: '#000000' },
  { id: 'light', type: 'color', label: msg('Background color'), default: '#ffffff' },
  { id: 'transparent', type: 'bool', label: msg('Transparent background'), default: false },
];

export async function qrSvg(text, o) {
  if (!text) throw new ToolError(t('Type some text first.'));
  const tooLong = () => new ToolError(t('That is too much data for a QR code. Shorten it or lower the error correction.'));
  if (text.length > 7089) throw tooLong();
  const m = await import('qrcode-generator');
  const qrcode = m.default || m.qrcode || m;
  const code = qrcode(0, o.level);
  if (/^\d+$/.test(text)) code.addData(text, 'Numeric');
  else if (/^[0-9A-Z $%*+\-./:]+$/.test(text)) code.addData(text, 'Alphanumeric');
  // The library keeps the low byte of each character, so hand it UTF-8 bytes as characters.
  else code.addData(Array.from(utf8(text), (b) => String.fromCharCode(b)).join(''), 'Byte');
  try { code.make(); } catch { throw tooLong(); }
  const modules = code.getModuleCount();
  const size = modules + o.margin * 2;
  let path = '';
  for (let y = 0; y < modules; y++) {
    for (let x = 0; x < modules; x++) {
      if (!code.isDark(y, x)) continue;
      let run = 1;
      while (x + run < modules && code.isDark(y, x + run)) run++;
      path += `M${x + o.margin} ${y + o.margin}h${run}v1h-${run}z`;
      x += run - 1;
    }
  }
  const background = o.transparent ? '' : `<rect width="${size}" height="${size}" fill="${safeColor(o.light)}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${size * o.scale}" height="${size * o.scale}" viewBox="0 0 ${size} ${size}" shape-rendering="crispEdges">${background}<path fill="${safeColor(o.dark)}" d="${path}"/></svg>\n`;
}

const qrFile = async (text, o, name) => makeFile(`${name}.svg`, await qrSvg(text, o), 'image/svg+xml');
const SVG_EXAMPLE = /^<svg [\s\S]*<path fill="#000000" d="M4 4h7v1h-7z/;

const qrBuilder = (id, name, desc, tags, fields, payload, opts = {}) => ({
  id, name, desc, cat: 'generate', in: 'none', tags: ['qr code', ...tags], opts: [...fields, ...qrOpts],
  run: (_, o) => qrFile(payload(o), o, id),
  example: { opts, match: SVG_EXAMPLE },
});

const escapeWifi = (s) => s.replace(/[\\;,:"]/g, '\\$&');
const escapeCard = (s) => s.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n');
const field = (id, label, def = '', extra = {}) => ({ id, type: 'text', label, default: def, ...extra });

function icsTime(value) {
  const m = /^(\d{4})-(\d\d)-(\d\d)(?:[ T](\d\d):(\d\d))?$/.exec(value.trim());
  if (!m) throw new ToolError(t('Times must look like 2026-01-31 18:30.'));
  return m[4] === undefined ? `${m[1]}${m[2]}${m[3]}` : `${m[1]}${m[2]}${m[3]}T${m[4]}${m[5]}00`;
}

async function readCode(file) {
  const blob = new Blob([file.bytes], { type: file.type });
  let image;
  let url = '';
  try {
    image = await createImageBitmap(blob);
  } catch {
    // Vector images need an <img> element.
    url = URL.createObjectURL(blob);
    image = new Image();
    image.src = url;
    try { await image.decode(); } catch { URL.revokeObjectURL(url); throw new ToolError(t('That image could not be opened.')); }
  }
  try {
    if (globalThis.BarcodeDetector) {
      try {
        const found = await new globalThis.BarcodeDetector().detect(image);
        if (found.length) return found.map((f) => f.rawValue).join('\n');
      } catch { /* fall back to the bundled QR reader */ }
    }
    const m = await import('jsqr');
    const jsQR = m.default || m;
    const width = image.width || 1000;
    const height = image.height || 1000;
    for (const limit of [1600, 800, 400, 2400]) {
      const scale = Math.min(1, limit / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const context = canvas.getContext('2d', { willReadFrequently: true });
      // Transparent pixels would otherwise read as black.
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      const data = context.getImageData(0, 0, canvas.width, canvas.height);
      const hit = jsQR(data.data, data.width, data.height, { inversionAttempts: 'attemptBoth' });
      if (hit) return hit.data;
    }
    throw new ToolError(t('No QR code or barcode was found in that image.'));
  } finally {
    image.close?.();
    if (url) URL.revokeObjectURL(url);
  }
}

const qrTools = [
  {
    id: 'qr-code', name: msg('QR Code Generator'), cat: 'generate', eachLine: false,
    desc: msg('Turn text or a link into a crisp SVG QR code. Codes never expire and nothing is tracked.'),
    tags: ['qr', 'qrcode', 'svg', 'link to qr'], opts: qrOpts,
    run: (input, o) => qrFile(input, o, 'qr-code'),
    example: { in: 'https://example.com', match: SVG_EXAMPLE },
  },
  qrBuilder('qr-wifi', msg('Wi-Fi QR Code'), msg('A QR code that lets guests join your Wi-Fi network.'), ['wifi password'], [
    field('ssid', msg('Network name (SSID)'), 'My Network'),
    field('password', msg('Password'), '', { secret: true }),
    { id: 'security', type: 'select', label: msg('Security'), default: 'WPA', choices: [['WPA', 'WPA / WPA2 / WPA3'], ['WEP', 'WEP'], ['nopass', msg('None')]] },
    { id: 'hidden', type: 'bool', label: msg('Hidden network'), default: false },
  ], (o) => {
    if (!o.ssid) throw new ToolError(t('Enter the network name.'));
    return `WIFI:T:${o.security};S:${escapeWifi(o.ssid)};${o.security === 'nopass' ? '' : `P:${escapeWifi(o.password)};`}${o.hidden ? 'H:true;' : ''};`;
  }),
  qrBuilder('qr-vcard', msg('Contact QR Code (vCard)'), msg('A QR code that adds your contact details to a phone.'), ['business card', 'vcard'], [
    field('first', msg('First name'), 'Ada'), field('last', msg('Last name'), 'Example'),
    field('phone', msg('Phone')), field('email', msg('Email'), 'ada@example.com'),
    field('organization', msg('Organization')), field('title', msg('Job title')),
    field('website', msg('Website')), field('address', msg('Address')),
  ], (o) => [
    'BEGIN:VCARD', 'VERSION:3.0', `N:${escapeCard(o.last)};${escapeCard(o.first)};;;`, `FN:${escapeCard(`${o.first} ${o.last}`.trim())}`,
    o.organization && `ORG:${escapeCard(o.organization)}`, o.title && `TITLE:${escapeCard(o.title)}`, o.phone && `TEL;TYPE=CELL:${escapeCard(o.phone)}`,
    o.email && `EMAIL:${escapeCard(o.email)}`, o.website && `URL:${escapeCard(o.website)}`, o.address && `ADR:;;${escapeCard(o.address)};;;;`, 'END:VCARD',
  ].filter(Boolean).join('\r\n')),
  qrBuilder('qr-event', msg('Event QR Code'), msg('A QR code that adds an event to a calendar.'), ['calendar', 'invite', 'ics'], [
    field('summary', msg('Event title'), 'Launch party'),
    field('start', msg('Starts (YYYY-MM-DD HH:MM)'), '2027-01-15 18:00'),
    field('end', msg('Ends (YYYY-MM-DD HH:MM)'), '2027-01-15 21:00'),
    field('location', msg('Location')), field('details', msg('Description')),
  ], (o) => {
    const when = (key, value) => { const v = icsTime(value); return v.includes('T') ? `${key}:${v}` : `${key};VALUE=DATE:${v}`; };
    return ['BEGIN:VEVENT', `SUMMARY:${escapeCard(o.summary)}`, when('DTSTART', o.start), when('DTEND', o.end),
      o.location && `LOCATION:${escapeCard(o.location)}`, o.details && `DESCRIPTION:${escapeCard(o.details)}`, 'END:VEVENT'].filter(Boolean).join('\r\n');
  }),
  qrBuilder('qr-email', msg('Email QR Code'), msg('A QR code that starts a pre-filled email.'), ['mailto'], [
    field('to', msg('To'), 'hello@example.com'), field('subject', msg('Subject')), field('body', msg('Message')),
  ], (o) => {
    const query = [['subject', o.subject], ['body', o.body]].filter(([, v]) => v).map(([k, v]) => `${k}=${encodeURIComponent(v.toWellFormed())}`).join('&');
    return `mailto:${o.to.trim()}${query ? `?${query}` : ''}`;
  }),
  qrBuilder('qr-sms', msg('SMS & Phone QR Code'), msg('A QR code that dials a number or starts a text message.'), ['text message', 'tel'], [
    field('phone', msg('Phone number'), '+1-555-0100'), field('message', msg('Message')),
    { id: 'action', type: 'select', label: msg('Action'), default: 'sms', choices: [['sms', msg('Text message')], ['tel', msg('Phone call')]] },
  ], (o) => {
    const number = o.phone.replace(/[^\d+*#]/g, '');
    if (!number) throw new ToolError(t('Enter a phone number.'));
    return o.action === 'tel' ? `tel:${number}` : `SMSTO:${number}:${o.message}`;
  }),
  qrBuilder('qr-location', msg('Location QR Code'), msg('A QR code that opens a point on a map.'), ['geo', 'gps', 'coordinates'], [
    { id: 'latitude', type: 'number', label: msg('Latitude'), default: 51.4779, min: -90, max: 90 },
    { id: 'longitude', type: 'number', label: msg('Longitude'), default: -0.0015, min: -180, max: 180 },
  ], (o) => `geo:${o.latitude},${o.longitude}`),
  {
    id: 'qr-reader', name: msg('QR Code & Barcode Reader'), cat: 'generate', in: 'file', accept: 'image/*', browser: true,
    desc: msg('Read a QR code from an image on your device. Other barcodes work in browsers that support them.'),
    tags: ['qr scanner', 'decode qr', 'scan barcode'],
    run: (file) => readCode(file),
  },
];

// ---- barcodes ---------------------------------------------------------------

const BARCODES = [
  ['CODE128', 'Code 128'], ['CODE39', 'Code 39'], ['CODE93', 'Code 93'], ['EAN13', 'EAN-13'], ['EAN8', 'EAN-8'], ['EAN5', 'EAN-5'], ['EAN2', 'EAN-2'],
  ['UPC', 'UPC-A'], ['UPCE', 'UPC-E'], ['ITF14', 'ITF-14'], ['ITF', 'ITF (Interleaved 2 of 5)'], ['MSI', 'MSI'], ['codabar', 'Codabar'], ['pharmacode', 'Pharmacode'],
];

async function barcodeSvg(text, o) {
  if (!text) throw new ToolError(t('Type some text first.'));
  if (text.length > 200) throw new ToolError(t('That is too long for a barcode.'));
  const m = await import('jsbarcode');
  const JsBarcode = m.default || m;
  const target = {};
  try {
    JsBarcode(target, text, { format: o.type, width: o.width, height: o.height, displayValue: o.showText, fontSize: o.fontSize, margin: o.margin });
  } catch {
    throw new ToolError(t('That text is not valid for this barcode type. Check the length and characters.'));
  }
  const { encodings } = target;
  if (!encodings?.length) throw new ToolError(t('That text is not valid for this barcode type. Check the length and characters.'));
  const bars = encodings.reduce((n, e) => n + e.data.length * o.width, 0);
  const longest = o.showText && encodings.length === 1 ? String(encodings[0].text || '').length * o.fontSize * 0.62 : 0;
  const inner = Math.ceil(Math.max(bars, longest));
  const textY = o.height + o.fontSize;
  const tallest = Math.max(...encodings.map((e) => e.options.height || o.height));
  const total = Math.ceil(Math.max(tallest, o.showText ? textY + o.fontSize * 0.25 : 0));
  let x = o.margin + (inner - bars) / 2;
  let rects = '';
  let labels = '';
  for (const encoding of encodings) {
    const data = encoding.data;
    const height = encoding.options.height ?? o.height;
    const segment = data.length * o.width;
    for (let i = 0; i < data.length; i++) {
      if (data[i] !== '1') continue;
      let run = 1;
      while (data[i + run] === '1') run++;
      rects += `M${+(x + i * o.width).toFixed(2)} ${o.margin}h${run * o.width}v${height}h-${run * o.width}z`;
      i += run - 1;
    }
    if (o.showText && encoding.text) {
      const align = encodings.length > 1 ? encoding.options.textAlign : 'center';
      const [anchor, at] = align === 'left' ? ['start', x] : align === 'right' ? ['end', x + segment] : ['middle', x + segment / 2];
      labels += `<text x="${+at.toFixed(2)}" y="${o.margin + textY}" text-anchor="${anchor}" font-family="monospace" font-size="${encoding.options.fontSize || o.fontSize}">${xml(encoding.text)}</text>`;
    }
    x += segment;
  }
  const w = inner + o.margin * 2;
  const h = total + o.margin * 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${safeColor(o.light)}"/><g fill="${safeColor(o.dark)}"><path shape-rendering="crispEdges" d="${rects}"/>${labels}</g></svg>\n`;
}

const barcodeTool = {
  id: 'barcode-generator', name: msg('Barcode Generator'), cat: 'generate', eachLine: false,
  desc: msg('Make Code 128, EAN, UPC, ITF and other barcodes as SVG.'),
  tags: ['ean13', 'upc', 'code128', 'code39', 'sku', 'isbn'],
  opts: [
    { id: 'type', type: 'select', label: msg('Barcode type'), default: 'CODE128', choices: BARCODES },
    { id: 'width', type: 'int', label: msg('Bar width (px)'), default: 2, min: 1, max: 10 },
    { id: 'height', type: 'int', label: msg('Bar height (px)'), default: 100, min: 10, max: 500 },
    { id: 'showText', type: 'bool', label: msg('Show the value under the bars'), default: true },
    { id: 'fontSize', type: 'int', label: msg('Text size (px)'), default: 20, min: 6, max: 60 },
    { id: 'margin', type: 'int', label: msg('Margin (px)'), default: 10, min: 0, max: 100 },
    { id: 'dark', type: 'color', label: msg('Foreground color'), default: '#000000' },
    { id: 'light', type: 'color', label: msg('Background color'), default: '#ffffff' },
  ],
  run: async (input, o) => makeFile(`barcode-${o.type.toLowerCase()}.svg`, await barcodeSvg(input.replace(/\r?\n$/, ''), o), 'image/svg+xml'),
  example: { in: '5901234123457', opts: { type: 'EAN13' }, match: /^<svg [\s\S]*<path[\s\S]*>5<\/text>/ },
};

// ---- project files ----------------------------------------------------------

const IGNORE = [
  ['node', 'Node.js', 'node_modules/\nnpm-debug.log*\nyarn-debug.log*\nyarn-error.log*\npnpm-debug.log*\n.pnpm-store/\ncoverage/\ndist/\nbuild/\n*.tsbuildinfo\n.eslintcache'],
  ['python', 'Python', '__pycache__/\n*.py[cod]\n*.egg-info/\n.eggs/\nbuild/\ndist/\n.venv/\nvenv/\n.pytest_cache/\n.mypy_cache/\n.ruff_cache/\n.coverage\nhtmlcov/'],
  ['java', 'Java / Kotlin', '*.class\n*.jar\n*.war\n*.ear\ntarget/\n.gradle/\nbuild/\n!gradle/wrapper/gradle-wrapper.jar\nhs_err_pid*'],
  ['go', 'Go', '*.exe\n*.dll\n*.so\n*.dylib\n*.test\n*.out\nbin/\nvendor/\ngo.work.sum'],
  ['rust', 'Rust', 'target/\n**/*.rs.bk\n*.pdb'],
  ['ruby', 'Ruby', '*.gem\n.bundle/\nvendor/bundle/\nlog/\ntmp/\ncoverage/'],
  ['php', 'PHP', 'vendor/\n.phpunit.result.cache\n.php-cs-fixer.cache\ncomposer.phar'],
  ['dotnet', '.NET', 'bin/\nobj/\n*.user\n*.suo\n.vs/\nTestResults/\n*.nupkg'],
  ['c', 'C / C++', '*.o\n*.obj\n*.a\n*.lib\n*.so\n*.dylib\n*.dll\n*.exe\n*.out\nbuild/\nCMakeFiles/\nCMakeCache.txt'],
  ['swift', 'Swift / Xcode', 'DerivedData/\n.build/\nbuild/\nxcuserdata/\n*.xcuserstate\n*.xcscmblueprint\n*.ipa\n*.dSYM.zip\n*.dSYM/'],
  ['android', 'Android', '.gradle/\nlocal.properties\nbuild/\ncaptures/\n.externalNativeBuild/\n.cxx/\n*.apk\n*.aab\n*.jks\n*.keystore'],
  ['unity', 'Unity', '/[Ll]ibrary/\n/[Tt]emp/\n/[Oo]bj/\n/[Bb]uild/\n/[Bb]uilds/\n/[Ll]ogs/\n/[Uu]ser[Ss]ettings/\n*.csproj\n*.sln'],
  ['terraform', 'Terraform', '.terraform/\n*.tfstate\n*.tfstate.*\ncrash.log\n*.tfvars\n*.tfvars.json'],
  ['macos', 'macOS', '.DS_Store\n.AppleDouble\n.LSOverride\n._*\n.Spotlight-V100\n.Trashes'],
  ['windows', 'Windows', 'Thumbs.db\nehthumbs.db\nDesktop.ini\n$RECYCLE.BIN/\n*.lnk'],
  ['linux', 'Linux', '*~\n.nfs*\n.fuse_hidden*\n.Trash-*'],
  ['vscode', 'VS Code', '.vscode/*\n!.vscode/settings.json\n!.vscode/extensions.json\n!.vscode/launch.json\n!.vscode/tasks.json'],
  ['jetbrains', 'JetBrains IDEs', '.idea/\n*.iml\nout/'],
  ['vim', 'Vim / Emacs', '*.swp\n*.swo\n*~\n\\#*\\#\n.\\#*'],
  ['env', msg('Environment files and secrets'), '.env\n.env.*\n!.env.example\n*.pem\n*.key'],
  ['logs', msg('Log files'), 'logs/\n*.log'],
];

const LICENSES = (() => {
  const warranty = 'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE\nAUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER\nLIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,\nOUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE\nSOFTWARE.';
  const grant = 'Permission is hereby granted, free of charge, to any person obtaining a copy\nof this software and associated documentation files (the "Software"), to deal\nin the Software without restriction, including without limitation the rights\nto use, copy, modify, merge, publish, distribute, sublicense, and/or sell\ncopies of the Software, and to permit persons to whom the Software is\nfurnished to do so';
  const bsd = (third) => `Redistribution and use in source and binary forms, with or without\nmodification, are permitted provided that the following conditions are met:\n\n1. Redistributions of source code must retain the above copyright notice, this\n   list of conditions and the following disclaimer.\n\n2. Redistributions in binary form must reproduce the above copyright notice,\n   this list of conditions and the following disclaimer in the documentation\n   and/or other materials provided with the distribution.\n${third ? '\n3. Neither the name of the copyright holder nor the names of its\n   contributors may be used to endorse or promote products derived from\n   this software without specific prior written permission.\n' : ''}\nTHIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS"\nAND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT LIMITED TO, THE\nIMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE\nDISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE\nFOR ANY DIRECT, INDIRECT, INCIDENTAL, SPECIAL, EXEMPLARY, OR CONSEQUENTIAL\nDAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR\nSERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER\nCAUSED AND ON ANY THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY,\nOR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE\nOF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.`;
  const isc = (condition) => `Permission to use, copy, modify, and/or distribute this software for any\npurpose with or without fee is hereby granted${condition}.\n\nTHE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH\nREGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY\nAND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT,\nINDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM\nLOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR\nOTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR\nPERFORMANCE OF THIS SOFTWARE.`;
  return {
    MIT: (c) => `MIT License\n\n${c}\n\n${grant}, subject to the following conditions:\n\nThe above copyright notice and this permission notice shall be included in all\ncopies or substantial portions of the Software.\n\n${warranty}`,
    'MIT-0': (c) => `MIT No Attribution\n\n${c}\n\n${grant}.\n\n${warranty}`,
    ISC: (c) => `ISC License\n\n${c}\n\n${isc(', provided that the above\ncopyright notice and this permission notice appear in all copies')}`,
    '0BSD': (c) => `BSD Zero Clause License\n\n${c}\n\n${isc('')}`,
    'BSD-2-Clause': (c) => `BSD 2-Clause License\n\n${c}\n\n${bsd(false)}`,
    'BSD-3-Clause': (c) => `BSD 3-Clause License\n\n${c}\n\n${bsd(true)}`,
    Zlib: (c) => `zlib License\n\n${c}\n\nThis software is provided 'as-is', without any express or implied warranty. In\nno event will the authors be held liable for any damages arising from the use\nof this software.\n\nPermission is granted to anyone to use this software for any purpose,\nincluding commercial applications, and to alter it and redistribute it freely,\nsubject to the following restrictions:\n\n1. The origin of this software must not be misrepresented; you must not claim\n   that you wrote the original software. If you use this software in a\n   product, an acknowledgment in the product documentation would be\n   appreciated but is not required.\n2. Altered source versions must be plainly marked as such, and must not be\n   misrepresented as being the original software.\n3. This notice may not be removed or altered from any source distribution.`,
    'BSL-1.0': () => 'Boost Software License - Version 1.0 - August 17th, 2003\n\nPermission is hereby granted, free of charge, to any person or organization\nobtaining a copy of the software and accompanying documentation covered by\nthis license (the "Software") to use, reproduce, display, distribute,\nexecute, and transmit the Software, and to prepare derivative works of the\nSoftware, and to permit third-parties to whom the Software is furnished to\ndo so, all subject to the following:\n\nThe copyright notices in the Software and this entire statement, including\nthe above license grant, this restriction and the following disclaimer,\nmust be included in all copies of the Software, in whole or in part, and\nall derivative works of the Software, unless such copies or derivative\nworks are solely in the form of machine-executable object code generated by\na source language processor.\n\nTHE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR\nIMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,\nFITNESS FOR A PARTICULAR PURPOSE, TITLE AND NON-INFRINGEMENT. IN NO EVENT\nSHALL THE COPYRIGHT HOLDERS OR ANYONE DISTRIBUTING THE SOFTWARE BE LIABLE\nFOR ANY DAMAGES OR OTHER LIABILITY, WHETHER IN CONTRACT, TORT OR OTHERWISE,\nARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER\nDEALINGS IN THE SOFTWARE.',
  };
})();

const COMMENTS = { slash: (s) => `// ${s}`, hash: (s) => `# ${s}`, block: (s) => `/* ${s} */`, html: (s) => `<!-- ${s} -->`, dash: (s) => `-- ${s}` };
const oneLine = (s) => String(s).replace(/[\r\n]+/g, ' ').trim();

const DOCKERFILES = {
  node: (p) => `FROM node:lts-alpine AS build\nWORKDIR /app\nCOPY package*.json ./\nRUN npm ci\nCOPY . .\nRUN npm run build --if-present && npm prune --omit=dev\n\nFROM node:lts-alpine\nWORKDIR /app\nENV NODE_ENV=production\nCOPY --from=build --chown=node:node /app ./\nUSER node\nEXPOSE ${p}\nCMD ["node", "server.js"]\n`,
  python: (p) => `FROM python:3-slim\nWORKDIR /app\nENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1\nCOPY requirements.txt ./\nRUN pip install --no-cache-dir -r requirements.txt\nCOPY . .\nRUN useradd --create-home app\nUSER app\nEXPOSE ${p}\nCMD ["python", "main.py"]\n`,
  go: (p) => `FROM golang:alpine AS build\nWORKDIR /src\nCOPY go.* ./\nRUN go mod download\nCOPY . .\nRUN CGO_ENABLED=0 go build -trimpath -ldflags="-s -w" -o /out/app .\n\nFROM alpine\nRUN apk add --no-cache ca-certificates && adduser -D app\nCOPY --from=build /out/app /app\nUSER app\nEXPOSE ${p}\nENTRYPOINT ["/app"]\n`,
  rust: (p) => `FROM rust:slim AS build\nWORKDIR /src\nCOPY . .\nRUN cargo build --release --locked\n\nFROM debian:stable-slim\nCOPY --from=build /src/target/release/app /usr/local/bin/app\nRUN useradd --create-home app\nUSER app\nEXPOSE ${p}\nCMD ["app"]\n`,
  java: (p) => `FROM eclipse-temurin:21-jdk AS build\nWORKDIR /src\nCOPY . .\nRUN ./mvnw -q -DskipTests package\n\nFROM eclipse-temurin:21-jre\nWORKDIR /app\nCOPY --from=build /src/target/*.jar app.jar\nRUN useradd --create-home app\nUSER app\nEXPOSE ${p}\nENTRYPOINT ["java", "-jar", "app.jar"]\n`,
  php: (p) => `FROM php:apache\nCOPY . /var/www/html/\nRUN sed -i 's/Listen 80/Listen ${p}/' /etc/apache2/ports.conf && sed -i 's/:80>/:${p}>/' /etc/apache2/sites-available/000-default.conf\nEXPOSE ${p}\n`,
  static: (p) => `FROM nginx:alpine\nCOPY . /usr/share/nginx/html\nRUN sed -i 's/listen  *80;/listen ${p};/' /etc/nginx/conf.d/default.conf\nEXPOSE ${p}\n`,
};

// Passwords are read from the environment, never written into the file.
const SERVICES = {
  postgres: { image: 'postgres:17-alpine', environment: ['POSTGRES_PASSWORD: ${DB_PASSWORD:?set DB_PASSWORD}'], volume: 'postgres-data:/var/lib/postgresql/data', health: '["CMD-SHELL", "pg_isready -U postgres"]' },
  mysql: { image: 'mysql:lts', environment: ['MYSQL_ROOT_PASSWORD: ${DB_PASSWORD:?set DB_PASSWORD}', 'MYSQL_DATABASE: app'], volume: 'mysql-data:/var/lib/mysql', health: '["CMD", "mysqladmin", "ping", "-h", "localhost"]' },
  mongo: { image: 'mongo:8', environment: ['MONGO_INITDB_ROOT_USERNAME: root', 'MONGO_INITDB_ROOT_PASSWORD: ${DB_PASSWORD:?set DB_PASSWORD}'], volume: 'mongo-data:/data/db', health: '["CMD", "mongosh", "--quiet", "--eval", "db.adminCommand(\'ping\')"]' },
  redis: { image: 'redis:alpine', environment: [], volume: 'redis-data:/data', health: '["CMD", "redis-cli", "ping"]' },
};

const yaml = (s) => JSON.stringify(String(s));

function dockerRunToCompose(command) {
  const words = shellSplit(command.trim().replace(/^\$\s+/, ''));
  while (words[0] === 'sudo') words.shift();
  if (!/^(docker|podman)$/.test(words[0] || '')) throw new ToolError(t('The command must start with "docker run".'));
  words.shift();
  if (words[0] === 'container') words.shift();
  if (!['run', 'create'].includes(words.shift())) throw new ToolError(t('The command must start with "docker run".'));
  const lists = { '-p': 'ports', '--publish': 'ports', '-v': 'volumes', '--volume': 'volumes', '-e': 'environment', '--env': 'environment', '--env-file': 'env_file', '--network': 'networks', '--net': 'networks', '--cap-add': 'cap_add', '--cap-drop': 'cap_drop', '--device': 'devices', '--dns': 'dns', '--add-host': 'extra_hosts', '-l': 'labels', '--label': 'labels', '--expose': 'expose', '--security-opt': 'security_opt', '--tmpfs': 'tmpfs' };
  const singles = { '--name': 'container_name', '--restart': 'restart', '-u': 'user', '--user': 'user', '-w': 'working_dir', '--workdir': 'working_dir', '--hostname': 'hostname', '-h': 'hostname', '--entrypoint': 'entrypoint', '--platform': 'platform', '-m': 'mem_limit', '--memory': 'mem_limit', '--cpus': 'cpus', '--shm-size': 'shm_size', '--pid': 'pid' };
  const flags = { '--privileged': ['privileged', 'true'], '--init': ['init', 'true'], '--read-only': ['read_only', 'true'], '-i': ['stdin_open', 'true'], '--interactive': ['stdin_open', 'true'], '-t': ['tty', 'true'], '--tty': ['tty', 'true'] };
  const service = new Map();
  const ignored = [];
  let image = '';
  const add = (key, value) => service.set(key, [...(service.get(key) || []), value]);
  let i = 0;
  for (; i < words.length && !image; i++) {
    const word = words[i];
    if (!word.startsWith('-')) { image = word; continue; }
    if (['-d', '--detach', '--rm'].includes(word)) continue;
    if (/^-[dit]{2,}$/.test(word)) {
      for (const c of word.slice(1)) if (c !== 'd') service.set(...flags[`-${c}`]);
      continue;
    }
    if (flags[word]) { service.set(...flags[word]); continue; }
    let name = word;
    let value;
    const eq = word.indexOf('=');
    if (word.startsWith('--') && eq > 0) { name = word.slice(0, eq); value = word.slice(eq + 1); }
    else if (!word.startsWith('--') && word.length > 2) { name = word.slice(0, 2); value = word.slice(2); }
    if (!lists[name] && !singles[name]) { ignored.push(word); continue; }
    if (value === undefined) value = words[++i];
    if (value === undefined) throw new ToolError(t('{option} needs a value.', { option: name }));
    if (lists[name]) add(lists[name], value);
    else service.set(singles[name], yaml(value));
  }
  if (!image) throw new ToolError(t('No image name was found in the command.'));
  const rest = words.slice(i);
  const serviceName = (service.get('container_name') ? JSON.parse(service.get('container_name')) : image.split('/').pop().split(/[:@]/)[0]).replace(/[^\w.-]/g, '-') || 'app';
  const lines = ['services:', `  ${serviceName}:`, `    image: ${yaml(image)}`];
  for (const [key, value] of service) {
    if (Array.isArray(value)) lines.push(`    ${key}:`, ...value.map((v) => `      - ${yaml(v)}`));
    else lines.push(`    ${key}: ${value}`);
  }
  if (rest.length) lines.push(`    command: [${rest.map(yaml).join(', ')}]`);
  const networks = (service.get('networks') || []).filter((n) => !['host', 'bridge', 'none'].includes(n));
  const mode = (service.get('networks') || []).find((n) => ['host', 'bridge', 'none'].includes(n));
  if (mode) {
    const at = lines.indexOf('    networks:');
    lines.splice(at, service.get('networks').length + 1, `    network_mode: ${yaml(mode)}`);
  } else if (networks.length) lines.push('networks:', ...networks.map((n) => `  ${yaml(n)}:\n    external: true`));
  const named = (service.get('volumes') || []).map((v) => v.split(':')).filter((p) => p.length > 1 && /^[\w][\w.-]+$/.test(p[0])).map((p) => p[0]);
  if (named.length) lines.push('volumes:', ...[...new Set(named)].map((n) => `  ${n}:`));
  return `${ignored.length ? `# ${t('Not converted: {list}', { list: oneLine(ignored.join(', ')) })}\n` : ''}${lines.join('\n')}\n`;
}

const fileGen = (id, name, desc, tags, opts, run, example) => ({ ...gen(id, name, desc, tags, opts, run, example), live: true });

const projectTools = [
  fileGen('gitignore-generator', msg('.gitignore Generator'), msg('Combine ignore rules for your languages, tools and operating system.'), ['git ignore'],
    IGNORE.map(([id, label]) => ({ id, type: 'bool', label, default: id === 'macos' || id === 'env' })),
    (o) => {
      const chosen = IGNORE.filter(([id]) => o[id]);
      if (!chosen.length) throw new ToolError(t('Choose at least one template.'));
      return `${chosen.map(([, label, body]) => `# ${t(label)}\n${body}`).join('\n\n')}\n`;
    }, { opts: { node: true }, match: /node_modules\/[\s\S]*\.DS_Store[\s\S]*\.env/ }),
  fileGen('gitattributes-generator', msg('.gitattributes Generator'), msg('Normalize line endings and mark binary, diff and export rules.'), ['git', 'line endings', 'lfs'],
    [
      { id: 'eol', type: 'select', label: msg('Line endings'), default: 'lf', choices: [['lf', 'LF'], ['auto', msg('Automatic')]] },
      { id: 'binary', type: 'bool', label: msg('Mark common binary files'), default: true },
      { id: 'lfs', type: 'bool', label: msg('Store large media with Git LFS'), default: false },
      { id: 'scripts', type: 'bool', label: msg('Keep Windows scripts as CRLF'), default: true },
      { id: 'export', type: 'bool', label: msg('Leave tests and CI files out of archives'), default: false },
    ],
    (o) => {
      const out = [o.eol === 'lf' ? '* text=auto eol=lf' : '* text=auto'];
      if (o.scripts) out.push('*.bat text eol=crlf\n*.cmd text eol=crlf\n*.ps1 text eol=crlf\n*.sh text eol=lf');
      const media = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'ico', 'pdf', 'zip', 'gz', 'woff', 'woff2', 'ttf', 'otf', 'mp3', 'mp4', 'mov', 'psd'];
      if (o.lfs) out.push(media.map((e) => `*.${e} filter=lfs diff=lfs merge=lfs -text`).join('\n'));
      else if (o.binary) out.push(media.map((e) => `*.${e} binary`).join('\n'));
      if (o.export) out.push('/test export-ignore\n/tests export-ignore\n/.github export-ignore\n.gitattributes export-ignore\n.gitignore export-ignore');
      return `${out.join('\n\n')}\n`;
    }, { match: /^\* text=auto eol=lf\n/ }),
  fileGen('editorconfig-generator', msg('.editorconfig Generator'), msg('Share indentation and line-ending settings across editors.'), ['code style'],
    [
      { id: 'style', type: 'select', label: msg('Indent with'), default: 'space', choices: [['space', msg('Spaces')], ['tab', msg('Tabs')]] },
      { id: 'size', type: 'int', label: msg('Indent size'), default: 2, min: 1, max: 8 },
      { id: 'eol', type: 'select', label: msg('Line endings'), default: 'lf', choices: [['lf', 'LF'], ['crlf', 'CRLF']] },
      { id: 'trim', type: 'bool', label: msg('Trim trailing whitespace'), default: true },
      { id: 'final', type: 'bool', label: msg('Add a final newline'), default: true },
    ],
    (o) => `root = true\n\n[*]\ncharset = utf-8\nindent_style = ${o.style}\nindent_size = ${o.size}\nend_of_line = ${o.eol}\ninsert_final_newline = ${o.final}\ntrim_trailing_whitespace = ${o.trim}\n\n[*.md]\ntrim_trailing_whitespace = false\n\n[Makefile]\nindent_style = tab\n`,
    { match: /indent_style = space\nindent_size = 2/ }),
  fileGen('license-generator', msg('License Generator'), msg('Permissive open-source license text with your name and year filled in.'), ['mit license', 'bsd', 'isc', 'open source'],
    [
      { id: 'license', type: 'select', label: msg('License'), default: 'MIT', choices: Object.keys(LICENSES) },
      { id: 'holder', type: 'text', label: msg('Copyright holder'), default: '' },
      { id: 'year', type: 'text', label: msg('Year (blank = this year)'), default: '' },
    ],
    (o) => `${LICENSES[o.license](`Copyright (c) ${oneLine(o.year) || new Date().getFullYear()} ${oneLine(o.holder) || '<copyright holder>'}`)}\n`,
    { opts: { holder: 'Ada Example', year: '2026' }, match: /^MIT License\n\nCopyright \(c\) 2026 Ada Example\n/ }),
  fileGen('spdx-header', msg('SPDX License Header'), msg('A short license comment for the top of source files.'), ['copyright header', 'apache', 'gpl', 'mpl'],
    [
      { id: 'license', type: 'select', label: msg('License'), default: 'MIT', choices: ['MIT', 'Apache-2.0', 'GPL-2.0-only', 'GPL-3.0-only', 'GPL-3.0-or-later', 'LGPL-3.0-or-later', 'AGPL-3.0-or-later', 'MPL-2.0', 'BSD-2-Clause', 'BSD-3-Clause', 'ISC', 'Unlicense', 'CC0-1.0', 'CC-BY-4.0'] },
      { id: 'holder', type: 'text', label: msg('Copyright holder'), default: '' },
      { id: 'style', type: 'select', label: msg('Comment style'), default: 'slash', choices: [['slash', '//'], ['hash', '#'], ['block', '/* */'], ['html', '<!-- -->'], ['dash', '--']] },
    ],
    (o) => {
      const comment = COMMENTS[o.style];
      return [o.holder && comment(`SPDX-FileCopyrightText: ${new Date().getFullYear()} ${commentSafe(oneLine(o.holder))}`), comment(`SPDX-License-Identifier: ${o.license}`)].filter(Boolean).join('\n');
    }, { out: '// SPDX-License-Identifier: MIT' }),
  fileGen('readme-generator', msg('README Generator'), msg('A clean Markdown README skeleton for your project.'), ['markdown', 'documentation', 'template'],
    [
      { id: 'project', type: 'text', label: L.project, default: 'My Project' },
      { id: 'summary', type: 'text', label: msg('One-line description'), default: '' },
      { id: 'install', type: 'text', label: msg('Install command'), default: 'npm install' },
      { id: 'usage', type: 'text', label: msg('Run command'), default: 'npm start' },
      { id: 'license', type: 'text', label: msg('License'), default: 'MIT' },
      { id: 'contents', type: 'bool', label: msg('Add a table of contents'), default: false },
      { id: 'contributing', type: 'bool', label: msg('Add a contributing section'), default: true },
    ],
    (o) => {
      // The README is project content, written in English.
      const sections = [
        ['Features', '- \n- '],
        ['Installation', `\`\`\`sh\n${oneLine(o.install)}\n\`\`\``],
        ['Usage', `\`\`\`sh\n${oneLine(o.usage)}\n\`\`\``],
        o.contributing && ['Contributing', 'Issues and pull requests are welcome. Please describe the change and add tests where it makes sense.'],
        ['License', `${oneLine(o.license)} — see [LICENSE](LICENSE).`],
      ].filter(Boolean);
      const toc = o.contents ? `\n## Contents\n\n${sections.map(([h]) => `- [${h}](#${h.toLowerCase()})`).join('\n')}\n` : '';
      return `# ${oneLine(o.project)}\n\n${oneLine(o.summary) || 'A short description of what this project does and who it is for.'}\n${toc}\n${sections.map(([h, body]) => `## ${h}\n\n${body}`).join('\n\n')}\n`;
    }, { match: /^# My Project\n[\s\S]*## Installation/ }),
  fileGen('dockerfile-generator', msg('Dockerfile Generator'), msg('A multi-stage, non-root Dockerfile starter for common stacks.'), ['docker', 'container'],
    [
      { id: 'stack', type: 'select', label: msg('Stack'), default: 'node', choices: [['node', 'Node.js'], ['python', 'Python'], ['go', 'Go'], ['rust', 'Rust'], ['java', 'Java (Maven)'], ['php', 'PHP'], ['static', msg('Static site')]] },
      { id: 'port', type: 'int', label: msg('Port'), default: 3000, min: 1, max: 65535 },
    ],
    (o) => DOCKERFILES[o.stack](o.port), { match: /^FROM node:lts-alpine AS build[\s\S]*EXPOSE 3000/ }),
  fileGen('dockerignore-generator', msg('.dockerignore Generator'), msg('Keep secrets and clutter out of your Docker build context.'), ['docker', 'build context'],
    [{ id: 'extra', type: 'textarea', label: msg('Extra patterns (one per line)'), default: '' }],
    (o) => `.git\n.gitignore\n.env\n.env.*\n!.env.example\n*.pem\n*.key\nnode_modules\n__pycache__\n.venv\ntarget\ndist\nbuild\ncoverage\n*.log\n.DS_Store\n.vscode\n.idea\nDockerfile*\ncompose*.yaml\ndocker-compose*.yml\n${o.extra.trim() ? `${o.extra.trim()}\n` : ''}`,
    { match: /^\.git\n/ }),
  fileGen('docker-compose-generator', msg('Docker Compose Generator'), msg('A compose file with your app and common databases, with health checks.'), ['compose.yaml', 'postgres', 'redis'],
    [
      { id: 'app', type: 'bool', label: msg('Include your app (built from this folder)'), default: true },
      { id: 'port', type: 'int', label: msg('Port'), default: 3000, min: 1, max: 65535 },
      { id: 'postgres', type: 'bool', label: 'PostgreSQL', default: true },
      { id: 'mysql', type: 'bool', label: 'MySQL', default: false },
      { id: 'mongo', type: 'bool', label: 'MongoDB', default: false },
      { id: 'redis', type: 'bool', label: 'Redis', default: false },
    ],
    (o) => {
      const chosen = Object.keys(SERVICES).filter((k) => o[k]);
      if (!o.app && !chosen.length) throw new ToolError(t('Choose at least one service.'));
      const lines = ['services:'];
      if (o.app) {
        lines.push('  app:', '    build: .', '    restart: unless-stopped', '    ports:', `      - "${o.port}:${o.port}"`);
        if (chosen.length) lines.push('    depends_on:', ...chosen.flatMap((k) => [`      ${k}:`, '        condition: service_healthy']));
      }
      for (const k of chosen) {
        const s = SERVICES[k];
        lines.push(`  ${k}:`, `    image: ${s.image}`, '    restart: unless-stopped');
        if (s.environment.length) lines.push('    environment:', ...s.environment.map((e) => `      ${e}`));
        lines.push('    volumes:', `      - ${s.volume}`, '    healthcheck:', `      test: ${s.health}`, '      interval: 10s', '      timeout: 5s', '      retries: 5');
      }
      if (chosen.length) lines.push('', 'volumes:', ...chosen.map((k) => `  ${SERVICES[k].volume.split(':')[0]}:`));
      return `${lines.join('\n')}\n`;
    }, { match: /services:\n {2}app:[\s\S]*postgres-data:/ }),
  {
    id: 'docker-run-to-compose', name: msg('docker run to Compose'), cat: 'generate', eachLine: false,
    desc: msg('Convert a docker run command into a compose file. The command is never run.'), tags: ['docker', 'compose.yaml', 'converter'],
    run: (input) => dockerRunToCompose(input),
    example: { in: 'docker run -d --name web -p 8080:80 -v data:/data --restart=always nginx:alpine', match: /services:\n {2}web:\n {4}image: "nginx:alpine"[\s\S]*- "8080:80"[\s\S]*restart: "always"[\s\S]*volumes:\n {2}data:/ },
  },
];

export default [...idTools, ...randomTools, ...dataTools, ...qrTools, barcodeTool, ...projectTools];
