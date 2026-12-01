// Encoding, escaping, byte-to-text codecs, classical ciphers and number bases.
import { t, msg } from '../core/i18n.js';
import { ToolError, makeFile, utf8 } from '../core/values.js';

const L = {
  sep: msg('Separator'),
  space: msg('Space'),
  none: msg('None'),
  comma: msg('Comma'),
  newline: msg('New line'),
  upper: msg('Uppercase'),
  quotes: msg('Add surrounding quotes'),
  alphabet: msg('Alphabet'),
  padding: msg('Add padding'),
  shift: msg('Shift'),
  key: msg('Key'),
  decrypt: msg('Decrypt'),
};

const decodeUtf8 = (bytes, name = 'decoded.bin') => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return makeFile(name, bytes);
  }
};

const hex2 = (n) => n.toString(16).padStart(2, '0');
const hex4 = (n) => n.toString(16).toUpperCase().padStart(4, '0');

function requireInput(s) {
  if (s === '') throw new ToolError(t('Type some text first.'));
  return s;
}

// ---- HTML entities ----------------------------------------------------------

const latin1 = ('nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest ' +
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig ' +
  'agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml').split(' ');
const greekUpper = 'Alpha Beta Gamma Delta Epsilon Zeta Eta Theta Iota Kappa Lambda Mu Nu Xi Omicron Pi Rho _ Sigma Tau Upsilon Phi Chi Psi Omega'.split(' ');
const greekLower = 'alpha beta gamma delta epsilon zeta eta theta iota kappa lambda mu nu xi omicron pi rho sigmaf sigma tau upsilon phi chi psi omega'.split(' ');
const otherEntities = 'quot:34 amp:38 lt:60 gt:62 OElig:338 oelig:339 Scaron:352 scaron:353 Yuml:376 fnof:402 circ:710 tilde:732 thetasym:977 upsih:978 piv:982 ensp:8194 emsp:8195 thinsp:8201 zwnj:8204 zwj:8205 lrm:8206 rlm:8207 ndash:8211 mdash:8212 lsquo:8216 rsquo:8217 sbquo:8218 ldquo:8220 rdquo:8221 bdquo:8222 dagger:8224 Dagger:8225 bull:8226 hellip:8230 permil:8240 prime:8242 Prime:8243 lsaquo:8249 rsaquo:8250 oline:8254 frasl:8260 euro:8364 image:8465 weierp:8472 real:8476 trade:8482 alefsym:8501 larr:8592 uarr:8593 rarr:8594 darr:8595 harr:8596 crarr:8629 lArr:8656 uArr:8657 rArr:8658 dArr:8659 hArr:8660 forall:8704 part:8706 exist:8707 empty:8709 nabla:8711 isin:8712 notin:8713 ni:8715 prod:8719 sum:8721 minus:8722 lowast:8727 radic:8730 prop:8733 infin:8734 ang:8736 and:8743 or:8744 cap:8745 cup:8746 int:8747 there4:8756 sim:8764 cong:8773 asymp:8776 ne:8800 equiv:8801 le:8804 ge:8805 sub:8834 sup:8835 nsub:8836 sube:8838 supe:8839 oplus:8853 otimes:8855 perp:8869 sdot:8901 lceil:8968 rceil:8969 lfloor:8970 rfloor:8971 lang:10216 rang:10217 loz:9674 spades:9824 clubs:9827 hearts:9829 diams:9830';

const NAMED = new Map();
latin1.forEach((n, i) => NAMED.set(n, 160 + i));
greekUpper.forEach((n, i) => { if (n !== '_') NAMED.set(n, 913 + i); });
greekLower.forEach((n, i) => NAMED.set(n, 945 + i));
for (const pair of otherEntities.split(' ')) { const [n, c] = pair.split(':'); NAMED.set(n, Number(c)); }
const BY_CODE = new Map([...NAMED].map(([n, c]) => [c, n]));
NAMED.set('apos', 39);

// Numeric references 128-159 follow the Windows-1252 table, as browsers do.
const CP1252 = [8364, 129, 8218, 402, 8222, 8230, 8224, 8225, 710, 8240, 352, 8249, 338, 141, 381, 143, 144, 8216, 8217, 8220, 8221, 8226, 8211, 8212, 732, 8482, 353, 8250, 339, 157, 382, 376];

function decodeEntities(s) {
  return s.replace(/&(#[xX]([0-9a-fA-F]+)|#(\d+)|([a-zA-Z][a-zA-Z0-9]*));/g, (m, _all, hex, dec, name) => {
    if (name) return NAMED.has(name) ? String.fromCodePoint(NAMED.get(name)) : m;
    let code = parseInt(hex || dec, hex ? 16 : 10);
    if (code >= 128 && code <= 159) code = CP1252[code - 128];
    if (!code || code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) return '\uFFFD';
    return String.fromCodePoint(code);
  });
}

function encodeEntities(s, scope, style) {
  const pattern = scope === 'all' ? /[^\r\n\t ]/gu : scope === 'non-ascii' ? /[&<>"']|[^\x00-\x7f]/gu : /[&<>"']/g;
  return s.replace(pattern, (ch) => {
    const code = ch.codePointAt(0);
    if (style === 'named' && BY_CODE.has(code)) return `&${BY_CODE.get(code)};`;
    return style === 'hex' ? `&#x${code.toString(16).toUpperCase()};` : `&#${code};`;
  });
}

// ---- backslash escapes ------------------------------------------------------

const SIMPLE = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', a: '\x07', e: '\x1b', '\\': '\\', '"': '"', "'": "'", '/': '/', '`': '`', '?': '?', $: '$' };

/** bytes: \xHH and octal escapes are raw bytes (C, Go), joined and read as UTF-8. */
function unescapeBackslash(s, { bytes = false } = {}) {
  const out = [];
  let pending = [];
  const flush = () => {
    if (pending.length) out.push(new TextDecoder().decode(Uint8Array.from(pending)));
    pending = [];
  };
  const re = /\\(?:x([0-9a-fA-F]{2})|u\{([0-9a-fA-F]{1,6})\}|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|([0-7]{1,3})|(\r?\n)|([\s\S]))|\\$|([^\\]+)/g;
  for (const m of s.matchAll(re)) {
    const [whole, x, brace, u, bigU, octal, continuation, other, plain] = m;
    if (bytes && (x !== undefined || octal !== undefined)) {
      const value = parseInt(x ?? octal, x !== undefined ? 16 : 8);
      if (value > 255) throw new ToolError(t('Invalid escape sequence: {escape}', { escape: whole }));
      pending.push(value);
      continue;
    }
    flush();
    if (plain !== undefined) out.push(plain);
    else if (x !== undefined) out.push(String.fromCharCode(parseInt(x, 16)));
    else if (brace !== undefined || bigU !== undefined) {
      const code = parseInt(brace ?? bigU, 16);
      if (code > 0x10ffff) throw new ToolError(t('Invalid escape sequence: {escape}', { escape: whole }));
      out.push(String.fromCodePoint(code));
    } else if (u !== undefined) out.push(String.fromCharCode(parseInt(u, 16)));
    else if (octal !== undefined) out.push(String.fromCharCode(parseInt(octal, 8)));
    else if (continuation !== undefined) continue;
    else if (other !== undefined) out.push(Object.hasOwn(SIMPLE, other) ? SIMPLE[other] : whole);
    else out.push(whole);
  }
  flush();
  return out.join('');
}

/** Remove one matching pair of surrounding quotes. */
function stripQuotes(s, chars = '"\'`') {
  const v = s.trim();
  return v.length > 1 && chars.includes(v[0]) && v.at(-1) === v[0] ? v.slice(1, -1) : s;
}

const wrapQuotes = (s, on, q = '"') => (on ? `${q}${s}${q}` : s);

function jsEscape(s, o) {
  const q = o.quote === 'single' ? "'" : o.quote === 'backtick' ? '`' : '"';
  let out = s.replace(/[\\\x00-\x1f\x7f\u2028\u2029]/g, (c) => {
    const map = { '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f', '\v': '\\v' };
    if (map[c]) return map[c];
    const code = c.charCodeAt(0);
    return code > 255 ? `\\u${hex4(code)}` : `\\x${hex2(code)}`;
  }).split(q).join(`\\${q}`);
  if (q === '`') out = out.replace(/\$\{/g, '\\${');
  // A closing script tag would end an inline script early.
  out = out.replace(/<\/(script)/gi, '<\\/$1');
  if (o.ascii) out = out.replace(/[^\x00-\x7f]/g, (c) => `\\u${hex4(c.charCodeAt(0))}`);
  return wrapQuotes(out, o.quotes, q);
}

function cEscape(s, o) {
  const map = { '\\': '\\\\', '"': '\\"', '\n': '\\n', '\r': '\\r', '\t': '\\t', '\b': '\\b', '\f': '\\f', '\v': '\\v', '\x07': '\\a' };
  let out = s.replace(/[\\"\x00-\x1f\x7f]/g, (c) => map[c] || `\\${c.charCodeAt(0).toString(8).padStart(3, '0')}`);
  // Three-digit octal never swallows the characters that follow, unlike \x.
  if (o.ascii) out = out.replace(/[^\x00-\x7f]+/g, (run) => [...utf8(run)].map((b) => `\\${b.toString(8).padStart(3, '0')}`).join(''));
  return wrapQuotes(out, o.quotes);
}

function pythonEscape(s, o) {
  const q = o.quote === 'single' ? "'" : '"';
  let out = s.replace(/[\\\x00-\x1f\x7f]/g, (c) => ({ '\\': '\\\\', '\n': '\\n', '\r': '\\r', '\t': '\\t' }[c] || `\\x${hex2(c.charCodeAt(0))}`))
    .split(q).join(`\\${q}`);
  if (o.ascii) {
    out = out.replace(/[^\x00-\x7f]/gu, (c) => {
      const n = c.codePointAt(0);
      if (n <= 0xff) return `\\x${hex2(n)}`;
      return n <= 0xffff ? `\\u${hex4(n).toLowerCase()}` : `\\U${n.toString(16).padStart(8, '0')}`;
    });
  }
  return wrapQuotes(out, o.quotes, q);
}

/** Split a POSIX shell command into words, following quoting rules. Nothing is executed. */
export function shellSplit(line) {
  const words = [];
  let current = '';
  let has = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === "'") {
      const end = line.indexOf("'", i + 1);
      if (end < 0) throw new ToolError(t('Missing closing quote.'));
      current += line.slice(i + 1, end);
      has = true;
      i = end;
    } else if (c === '$' && line[i + 1] === "'") {
      let j = i + 2;
      while (j < line.length && line[j] !== "'") j += line[j] === '\\' ? 2 : 1;
      if (j >= line.length) throw new ToolError(t('Missing closing quote.'));
      current += unescapeBackslash(line.slice(i + 2, j), { bytes: true });
      has = true;
      i = j;
    } else if (c === '"') {
      let j = i + 1;
      for (; j < line.length && line[j] !== '"'; j++) {
        if (line[j] === '\\' && '"\\$`\n'.includes(line[j + 1])) {
          j++;
          if (line[j] !== '\n') current += line[j];
        } else current += line[j];
      }
      if (j >= line.length) throw new ToolError(t('Missing closing quote.'));
      has = true;
      i = j;
    } else if (c === '\\') {
      let next = line[++i];
      if (next === '\r' && line[i + 1] === '\n') next = line[++i];
      if (next !== undefined && next !== '\n') { current += next; has = true; }
    } else if (/\s/.test(c)) {
      if (has) words.push(current);
      current = '';
      has = false;
    } else {
      current += c;
      has = true;
    }
  }
  if (has) words.push(current);
  return words;
}

export function shellQuote(s, shell = 'posix') {
  if (shell === 'powershell') return `'${s.replace(/['\u2018\u2019\u201a\u201b]/g, '$&$&')}'`;
  if (shell === 'cmd') {
    // Quote for the C runtime first, then caret-escape everything cmd.exe interprets.
    const quoted = `"${s.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
    return quoted.replace(/[()%!^"<>&|]/g, '^$&');
  }
  return /^[A-Za-z0-9_%+=:,./@-]+$/.test(s) ? s : `'${s.replace(/'/g, "'\\''")}'`;
}

// ---- Unicode escapes --------------------------------------------------------

function unicodeEscape(s, o) {
  const keepAscii = o.scope === 'non-ascii';
  const out = [];
  for (const ch of s) {
    const n = ch.codePointAt(0);
    if (keepAscii && n < 128) { out.push(ch); continue; }
    const units = () => Array.from({ length: ch.length }, (_, i) => ch.charCodeAt(i));
    const h = n.toString(16).toUpperCase();
    if (o.format === 'js') out.push(units().map((u) => `\\u${hex4(u)}`).join(''));
    else if (o.format === 'es6') out.push(`\\u{${h}}`);
    else if (o.format === 'python') out.push(n <= 0xffff ? `\\u${hex4(n)}` : `\\U${h.padStart(8, '0')}`);
    else if (o.format === 'codepoint') out.push(`U+${hex4(n)} `);
    else if (o.format === 'css') out.push(`\\${h} `);
    else if (o.format === 'html') out.push(`&#x${h};`);
    else out.push([...utf8(ch)].map((b) => `\\x${hex2(b)}`).join(''));
  }
  const text = out.join('');
  return o.format === 'codepoint' ? text.trimEnd() : text;
}

function unicodeUnescape(s) {
  const fromCode = (m, hex) => {
    const n = parseInt(hex, 16);
    return n > 0x10ffff ? m : String.fromCodePoint(n);
  };
  return s
    .replace(/(?:\\x[0-9a-fA-F]{2})+/g, (run) => new TextDecoder().decode(Uint8Array.from(run.match(/[0-9a-fA-F]{2}(?=\\|$)/g), (h) => parseInt(h, 16))))
    .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, fromCode)
    .replace(/\\U([0-9a-fA-F]{8})/g, fromCode)
    .replace(/\\u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%u([0-9a-fA-F]{4})/g, (m, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/U\+([0-9a-fA-F]{4,6}) ?/g, fromCode)
    .replace(/&#x([0-9a-fA-F]+);/g, fromCode)
    .replace(/&#(\d+);/g, (m, d) => (Number(d) > 0x10ffff ? m : String.fromCodePoint(Number(d))))
    .replace(/\\([0-9a-fA-F]{1,6}) ?/g, fromCode);
}

// ---- Punycode (RFC 3492) ----------------------------------------------------

const PUNY = { base: 36, tMin: 1, tMax: 26, skew: 38, damp: 700, bias: 72, n: 128 };
const digitChar = (d) => String.fromCharCode(d < 26 ? 97 + d : 22 + d);

function adapt(delta, points, first) {
  delta = first ? Math.floor(delta / PUNY.damp) : delta >> 1;
  delta += Math.floor(delta / points);
  let k = 0;
  while (delta > 455) { delta = Math.floor(delta / 35); k += 36; }
  return k + Math.floor((36 * delta) / (delta + PUNY.skew));
}

const threshold = (k, bias) => (k <= bias ? PUNY.tMin : k >= bias + PUNY.tMax ? PUNY.tMax : k - bias);

export function punycodeEncode(label) {
  const input = [...label].map((c) => c.codePointAt(0));
  if (input.length > 2000) throw new ToolError(t('That label is too long.'));
  let out = input.filter((c) => c < 128).map((c) => String.fromCharCode(c)).join('');
  const basic = out.length;
  let handled = basic;
  if (basic) out += '-';
  let n = PUNY.n;
  let delta = 0;
  let bias = PUNY.bias;
  while (handled < input.length) {
    let m = Infinity;
    for (const c of input) if (c >= n && c < m) m = c;
    delta += (m - n) * (handled + 1);
    n = m;
    for (const c of input) {
      if (c < n) delta++;
      if (c !== n) continue;
      let q = delta;
      for (let k = 36; ; k += 36) {
        const limit = threshold(k, bias);
        if (q < limit) break;
        out += digitChar(limit + ((q - limit) % (36 - limit)));
        q = Math.floor((q - limit) / (36 - limit));
      }
      out += digitChar(q);
      bias = adapt(delta, handled + 1, handled === basic);
      delta = 0;
      handled++;
    }
    delta++;
    n++;
  }
  return out;
}

export function punycodeDecode(source) {
  const bad = () => new ToolError(t('That is not valid Punycode.'));
  if (source.length > 4000) throw new ToolError(t('That label is too long.'));
  const dash = source.lastIndexOf('-');
  const out = dash > 0 ? [...source.slice(0, dash)].map((c) => c.charCodeAt(0)) : [];
  if (out.some((c) => c >= 128)) throw bad();
  let n = PUNY.n;
  let i = 0;
  let bias = PUNY.bias;
  for (let at = dash > 0 ? dash + 1 : 0; at < source.length;) {
    const old = i;
    for (let w = 1, k = 36; ; k += 36) {
      const c = source.charCodeAt(at++);
      const digit = c >= 48 && c <= 57 ? c - 22 : /[a-z]/i.test(String.fromCharCode(c)) ? (c | 32) - 97 : 36;
      if (digit >= 36) throw bad();
      i += digit * w;
      const limit = threshold(k, bias);
      if (digit < limit) break;
      w *= 36 - limit;
      if (!Number.isSafeInteger(w)) throw bad();
    }
    bias = adapt(i - old, out.length + 1, old === 0);
    n += Math.floor(i / (out.length + 1));
    i %= out.length + 1;
    if (n > 0x10ffff) throw bad();
    out.splice(i++, 0, n);
  }
  return String.fromCodePoint(...out);
}

/** Apply a conversion to each dot-separated label of every host name found in a line. */
function mapDomain(line, fn) {
  const m = /^(\s*(?:[a-z][a-z0-9+.-]*:\/\/)?(?:[^/@\s]*@)?)([^/:?#\s]*)([\s\S]*)$/i.exec(line);
  return m ? m[1] + m[2].split(/[.\u3002\uff0e\uff61]/).map(fn).join('.') + m[3] : line;
}

// ---- numbers as text --------------------------------------------------------

const SEPARATORS = { space: ' ', none: '', comma: ',', newline: '\n', colon: ':' };
const sepOption = (def = 'space') => ({
  id: 'sep', type: 'select', label: L.sep, default: def,
  choices: [['space', L.space], ['none', L.none], ['comma', L.comma], ['newline', L.newline], ['colon', msg('Colon')]],
});

const toRadix = (bytes, radix, width, sep) => Array.from(bytes, (b) => b.toString(radix).padStart(width, '0')).join(SEPARATORS[sep]);

/** Read bytes written in a radix; runs without separators are cut into fixed-width groups. */
function fromRadix(text, radix, width, prefix) {
  const digits = '0123456789abcdef'.slice(0, radix);
  const parts = text.trim().replace(prefix || /(?!)/g, ' ').split(/[\s,:;-]+/).filter(Boolean);
  const out = [];
  for (const part of parts) {
    const p = part.toLowerCase();
    if ([...p].some((c) => !digits.includes(c))) throw new ToolError(t('"{value}" is not a valid byte value.', { value: part.slice(0, 40) }));
    if (p.length <= (radix === 10 ? 3 : width)) out.push(parseInt(p, radix));
    else {
      if (radix === 10 || p.length % width) throw new ToolError(t('"{value}" is not a valid byte value.', { value: part.slice(0, 40) }));
      for (let i = 0; i < p.length; i += width) out.push(parseInt(p.slice(i, i + width), radix));
    }
  }
  if (out.some((b) => b > 255)) throw new ToolError(t('Byte values must be between 0 and 255.'));
  return Uint8Array.from(out);
}

export function hexToBytes(text) {
  return fromRadix(text, 16, 2, /0x|\\x|%/gi);
}

// ---- Base32 / Base58 / Base62 / Base85 / Base45 -----------------------------

const B32 = {
  rfc4648: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567',
  hex: '0123456789ABCDEFGHIJKLMNOPQRSTUV',
  crockford: '0123456789ABCDEFGHJKMNPQRSTVWXYZ',
  zbase32: 'ybndrfg8ejkmcpqxot1uwisza345h769',
};
const B32_CHOICES = [['rfc4648', 'RFC 4648'], ['hex', 'base32hex'], ['crockford', 'Crockford'], ['zbase32', 'z-base-32']];

export function base32Encode(bytes, alphabet = 'rfc4648', pad = true) {
  const chars = B32[alphabet];
  let bits = 0;
  let value = 0;
  const out = [];
  for (const b of bytes) {
    value = ((value << 8) | b) & 0xffffff;
    bits += 8;
    while (bits >= 5) { out.push(chars[(value >>> (bits - 5)) & 31]); bits -= 5; }
  }
  if (bits) out.push(chars[(value << (5 - bits)) & 31]);
  let text = out.join('');
  if (pad && (alphabet === 'rfc4648' || alphabet === 'hex')) text += '='.repeat((8 - (text.length % 8)) % 8);
  return text;
}

export function base32Decode(text, alphabet = 'rfc4648') {
  const chars = B32[alphabet];
  const bad = () => new ToolError(t('That is not valid Base32.'));
  let s = text.replace(/\s/g, '').replace(/=+$/, '');
  s = alphabet === 'zbase32' ? s.toLowerCase() : s.toUpperCase();
  if (alphabet === 'crockford') s = s.replace(/-/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if ([1, 3, 6].includes(s.length % 8)) throw bad();
  let bits = 0;
  let value = 0;
  const out = [];
  for (const c of s) {
    const d = chars.indexOf(c);
    if (d < 0) throw bad();
    value = ((value << 5) | d) & 0xffffff;
    bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
  }
  return Uint8Array.from(out);
}

const BIG = {
  bitcoin: '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz',
  flickr: '123456789abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ',
  base62: '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz',
  base36: '0123456789abcdefghijklmnopqrstuvwxyz',
};
const BIG_LIMIT = 20_000; // base conversion is quadratic

/** Leading zero bytes are kept as leading "zero" characters. */
export function bigEncode(bytes, chars) {
  if (bytes.length > BIG_LIMIT) throw new ToolError(t('Input is too large (limit {limit} bytes).', { limit: BIG_LIMIT }));
  const base = chars.length;
  const digits = [];
  let zeros = 0;
  while (zeros < bytes.length && bytes[zeros] === 0) zeros++;
  for (let i = zeros; i < bytes.length; i++) {
    let carry = bytes[i];
    for (let j = 0; j < digits.length; j++) {
      carry += digits[j] * 256;
      digits[j] = carry % base;
      carry = Math.floor(carry / base);
    }
    while (carry) { digits.push(carry % base); carry = Math.floor(carry / base); }
  }
  return chars[0].repeat(zeros) + digits.reverse().map((d) => chars[d]).join('');
}

export function bigDecode(text, chars) {
  if (text.length > BIG_LIMIT * 2) throw new ToolError(t('Input is too large (limit {limit} bytes).', { limit: BIG_LIMIT }));
  const base = chars.length;
  const bytes = [];
  let zeros = 0;
  while (zeros < text.length && text[zeros] === chars[0]) zeros++;
  for (let i = zeros; i < text.length; i++) {
    let carry = chars.indexOf(text[i]);
    if (carry < 0) throw new ToolError(t('Invalid character "{char}" for this alphabet.', { char: text[i] }));
    for (let j = 0; j < bytes.length; j++) {
      carry += bytes[j] * base;
      bytes[j] = carry & 255;
      carry >>= 8;
    }
    while (carry) { bytes.push(carry & 255); carry >>= 8; }
  }
  const out = new Uint8Array(zeros + bytes.length);
  out.set(bytes.reverse(), zeros);
  return out;
}

const Z85 = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?&<>()[]{}@%$#';
const A85 = Array.from({ length: 85 }, (_, i) => String.fromCharCode(33 + i)).join('');

export function base85Encode(bytes, variant) {
  if (variant === 'z85' && bytes.length % 4) throw new ToolError(t('Z85 needs a byte length that is a multiple of 4.'));
  const chars = variant === 'z85' ? Z85 : A85;
  const out = [];
  for (let i = 0; i < bytes.length; i += 4) {
    const n = Math.min(4, bytes.length - i);
    let v = 0;
    for (let j = 0; j < 4; j++) v = v * 256 + (j < n ? bytes[i + j] : 0);
    if (!v && n === 4 && variant !== 'z85') { out.push('z'); continue; }
    const group = new Array(5);
    for (let j = 4; j >= 0; j--) { group[j] = chars[v % 85]; v = Math.floor(v / 85); }
    out.push(group.slice(0, n + 1).join(''));
  }
  const text = out.join('');
  return variant === 'adobe' ? `<~${text}~>` : text;
}

export function base85Decode(text, variant) {
  const bad = () => new ToolError(t('That is not valid Base85.'));
  let s = text.replace(/\s/g, '');
  if (variant !== 'z85') s = s.replace(/^<~/, '').replace(/~>$/, '');
  const chars = variant === 'z85' ? Z85 : A85;
  const out = [];
  let group = [];
  const emit = (count) => {
    let v = 0;
    for (const d of group) v = v * 85 + d;
    if (v > 0xffffffff) throw bad();
    for (let j = 0; j < count; j++) out.push(Math.floor(v / 256 ** (3 - j)) % 256);
    group = [];
  };
  for (const c of s) {
    if (c === 'z' && variant !== 'z85') {
      if (group.length) throw bad();
      out.push(0, 0, 0, 0);
      continue;
    }
    const d = chars.indexOf(c);
    if (d < 0) throw bad();
    group.push(d);
    if (group.length === 5) emit(4);
  }
  if (group.length) {
    if (group.length === 1 || variant === 'z85') throw bad();
    const count = group.length - 1;
    while (group.length < 5) group.push(84);
    emit(count);
  }
  return Uint8Array.from(out);
}

const B45 = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:';

export function base45Encode(bytes) {
  const out = [];
  for (let i = 0; i < bytes.length; i += 2) {
    const pair = i + 1 < bytes.length;
    let v = pair ? bytes[i] * 256 + bytes[i + 1] : bytes[i];
    for (let j = 0; j < (pair ? 3 : 2); j++) { out.push(B45[v % 45]); v = Math.floor(v / 45); }
  }
  return out.join('');
}

export function base45Decode(text) {
  const bad = () => new ToolError(t('That is not valid Base45.'));
  const s = text.replace(/[\r\n]/g, '');
  if (s.length % 3 === 1) throw bad();
  const out = [];
  for (let i = 0; i < s.length; i += 3) {
    const part = s.slice(i, i + 3);
    let v = 0;
    for (let j = part.length - 1; j >= 0; j--) {
      const d = B45.indexOf(part[j]);
      if (d < 0) throw bad();
      v = v * 45 + d;
    }
    if (v > (part.length === 3 ? 65535 : 255)) throw bad();
    if (part.length === 3) out.push(v >> 8, v & 255);
    else out.push(v);
  }
  return Uint8Array.from(out);
}

// ---- quoted-printable and MIME headers --------------------------------------

function qpEncode(s) {
  return s.split(/\r?\n/).map((line) => {
    const bytes = utf8(line);
    const tokens = Array.from(bytes, (b, i) => {
      const space = b === 32 || b === 9;
      if ((b >= 33 && b <= 126 && b !== 61) || (space && i < bytes.length - 1)) return String.fromCharCode(b);
      return `=${hex2(b).toUpperCase()}`;
    });
    const lines = [];
    let current = '';
    tokens.forEach((token, i) => {
      const room = i === tokens.length - 1 ? 76 : 75;
      if (current.length + token.length > room) { lines.push(`${current}=`); current = ''; }
      current += token;
    });
    lines.push(current);
    return lines.join('\r\n');
  }).join('\r\n');
}

function qpBytes(s, underscore = false) {
  const text = (underscore ? s.replace(/_/g, ' ') : s).replace(/[ \t]+(?=\r?$)/gm, '').replace(/=\r?\n/g, '').replace(/\r\n/g, '\n');
  const out = [];
  for (let i = 0; i < text.length; i++) {
    const hex = text[i] === '=' ? text.slice(i + 1, i + 3) : '';
    if (/^[0-9a-f]{2}$/i.test(hex)) { out.push(parseInt(hex, 16)); i += 2; continue; }
    const ch = String.fromCodePoint(text.codePointAt(i));
    out.push(...utf8(ch));
    i += ch.length - 1;
  }
  return Uint8Array.from(out);
}

const toB64 = (bytes) => btoa(String.fromCharCode(...bytes));

function mimeWordEncode(s, mode) {
  if (/^[\x20-\x7e]*$/.test(s) && !s.includes('=?')) return s;
  const words = [];
  let chunk = '';
  const flush = () => {
    if (!chunk) return;
    const bytes = utf8(chunk);
    const body = mode === 'B' ? toB64(bytes)
      : Array.from(bytes, (b) => (b === 32 ? '_' : /[A-Za-z0-9!*+\-/]/.test(String.fromCharCode(b)) ? String.fromCharCode(b) : `=${hex2(b).toUpperCase()}`)).join('');
    words.push(`=?UTF-8?${mode}?${body}?=`);
    chunk = '';
  };
  for (const ch of s) {
    if (utf8(chunk + ch).length > (mode === 'B' ? 45 : 20)) flush();
    chunk += ch;
  }
  flush();
  return words.join('\r\n ');
}

function mimeWordDecode(s) {
  return s.replace(/(\?=)\s+(?==\?)/g, '$1').replace(/=\?([^?*\s]+)(?:\*[^?]*)?\?([bq])\?([^?]*)\?=/gi, (m, charset, mode, body) => {
    try {
      const bytes = mode.toLowerCase() === 'b' ? Uint8Array.from(atob(body), (c) => c.charCodeAt(0)) : qpBytes(body, true);
      return new TextDecoder(charset.toLowerCase()).decode(bytes);
    } catch {
      return m;
    }
  });
}

// ---- classical ciphers ------------------------------------------------------

const rotate = (s, shift, digits = false) => s.replace(/[a-z0-9]/gi, (c) => {
  if (/\d/.test(c)) return digits ? String((((Number(c) + shift) % 10) + 10) % 10) : c;
  const base = c <= 'Z' ? 65 : 97;
  return String.fromCharCode(base + ((((c.charCodeAt(0) - base + shift) % 26) + 26) % 26));
});

function keyLetters(key) {
  const shifts = [...key.toLowerCase()].filter((c) => c >= 'a' && c <= 'z').map((c) => c.charCodeAt(0) - 97);
  if (!shifts.length) throw new ToolError(t('The key needs at least one letter from A to Z.'));
  return shifts;
}

function vigenere(s, key, decrypt, mode) {
  const shifts = keyLetters(key);
  const running = shifts.slice();
  let i = 0;
  return s.replace(/[a-z]/gi, (c) => {
    const base = c <= 'Z' ? 65 : 97;
    const p = c.charCodeAt(0) - base;
    const k = mode === 'autokey' ? running[i] : shifts[i % shifts.length];
    i++;
    const r = mode === 'beaufort' ? (k - p + 26) % 26 : (p + (decrypt ? 26 - k : k)) % 26;
    if (mode === 'autokey') running.push(decrypt ? r : p);
    return String.fromCharCode(base + r);
  });
}

function railFence(s, rails, decrypt) {
  const chars = [...s];
  const period = 2 * (rails - 1);
  const order = chars.map((_, i) => i).sort((a, b) => {
    const rail = (i) => Math.min(i % period, period - (i % period));
    return rail(a) - rail(b) || a - b;
  });
  if (!decrypt) return order.map((i) => chars[i]).join('');
  const out = new Array(chars.length);
  order.forEach((from, i) => { out[from] = chars[i]; });
  return out.join('');
}

// ---- number bases -----------------------------------------------------------

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';

export function parseBigInt(text, base) {
  let s = text.trim().replace(/[_\s,]/g, '').toLowerCase();
  let negative = false;
  if (s[0] === '-' || s[0] === '+') { negative = s[0] === '-'; s = s.slice(1); }
  const prefixes = { x: 16, b: 2, o: 8 };
  if (s[0] === '0' && prefixes[s[1]] && (!base || base === prefixes[s[1]])) { base = prefixes[s[1]]; s = s.slice(2); }
  base ||= 10;
  if (!s) throw new ToolError(t('Enter a whole number.'));
  if (s.length > 5000) throw new ToolError(t('That number is too long.'));
  const big = BigInt(base);
  let value = 0n;
  for (const c of s) {
    const d = DIGITS.indexOf(c);
    if (d < 0 || d >= base) throw new ToolError(t('"{char}" is not a digit in base {base}.', { char: c, base }));
    value = value * big + BigInt(d);
  }
  return negative ? -value : value;
}

const ROMAN = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];

// ---- hex dump ---------------------------------------------------------------

const DUMP_LIMIT = 1 << 20;

function hexDump(file, o) {
  const all = file.bytes;
  const start = Math.min(o.skip, all.length);
  const end = Math.min(all.length, start + (o.length || DUMP_LIMIT), start + DUMP_LIMIT);
  const bytes = all.subarray(start, end);
  const h = (b) => (o.upper ? hex2(b).toUpperCase() : hex2(b));
  let body;
  if (o.format === 'plain') {
    body = (Array.from(bytes, h).join('').match(new RegExp(`.{1,${o.cols * 2}}`, 'g')) || []).join('\n');
  } else if (o.format === 'c') {
    const lines = [];
    for (let i = 0; i < bytes.length; i += o.cols) lines.push(`  ${Array.from(bytes.subarray(i, i + o.cols), (b) => `0x${h(b)}`).join(', ')}`);
    body = `unsigned char data[${bytes.length}] = {\n${lines.join(',\n')}\n};`;
  } else {
    const lines = [];
    const group = Number(o.group);
    const width = o.cols * 2 + Math.ceil(o.cols / group) - 1;
    for (let i = 0; i < bytes.length; i += o.cols) {
      const row = bytes.subarray(i, i + o.cols);
      let cells = '';
      for (let j = 0; j < row.length; j++) cells += (j && j % group === 0 ? ' ' : '') + h(row[j]);
      const ascii = Array.from(row, (b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '.')).join('');
      lines.push(`${(start + i).toString(16).padStart(8, '0')}: ${cells.padEnd(width)}  ${ascii}`);
    }
    body = lines.join('\n');
  }
  if (end < all.length && !o.length) body += `\n… ${t('{count} more bytes not shown. Use the start offset to see them.', { count: all.length - end })}`;
  return body;
}

function hexDumpReverse(text) {
  const lines = text.split(/\r?\n/);
  const dumped = lines.some((l) => /^\s*[0-9a-f]{4,}:?\s/i.test(l) && /^\s*[0-9a-f]{4,}(:|\s\s)/i.test(l));
  let hex = '';
  if (dumped) {
    for (const line of lines) {
      const m = /^\s*[0-9a-f]{4,}(?::\s?|\s\s)(.*)$/i.exec(line);
      if (!m) continue;
      let cells = m[1];
      const bar = cells.indexOf('|');
      if (bar >= 0) cells = cells.slice(0, bar);
      else {
        // xxd puts two spaces before the text column.
        const cut = cells.indexOf('  ');
        if (cut >= 0) cells = cells.slice(0, cut);
      }
      hex += cells.replace(/\s+/g, '');
    }
  } else if (/0x[0-9a-f]{1,2}/i.test(text)) {
    hex = (text.slice(text.indexOf('{') + 1).match(/0x[0-9a-f]{1,2}/gi) || []).map((v) => v.slice(2).padStart(2, '0')).join('');
  } else hex = text.replace(/\\x|[\s:,-]/gi, '');
  if (!hex || hex.length % 2 || /[^0-9a-f]/i.test(hex)) throw new ToolError(t('That is not a hex dump.'));
  return Uint8Array.from(hex.match(/../g), (v) => parseInt(v, 16));
}

const EXT = {
  'text/plain': 'txt', 'text/html': 'html', 'text/css': 'css', 'text/csv': 'csv', 'text/javascript': 'js', 'application/json': 'json',
  'application/xml': 'xml', 'application/pdf': 'pdf', 'application/zip': 'zip', 'application/gzip': 'gz', 'application/wasm': 'wasm',
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp', 'image/avif': 'avif', 'image/svg+xml': 'svg',
  'image/bmp': 'bmp', 'image/x-icon': 'ico', 'audio/mpeg': 'mp3', 'audio/wav': 'wav', 'video/mp4': 'mp4', 'video/webm': 'webm', 'font/woff2': 'woff2',
};

// ---- tools ------------------------------------------------------------------

const tool = (id, name, desc, tags, run, example, extra = {}) => ({ id, name, desc, cat: 'encode', tags, run, example, ...extra });

const quotesOpt = { id: 'quotes', type: 'bool', label: L.quotes, default: false };
const asciiOpt = { id: 'ascii', type: 'bool', label: msg('Escape non-ASCII characters'), default: false };

const bytesPair = (id, label, descEnc, descDec, tags, radix, width, sample, encoded, extra = {}) => [
  tool(`text-to-${id}`, label[0], descEnc, tags,
    (s, o) => {
      const out = toRadix(utf8(s), radix, width, o.sep);
      return o.upper ? out.toUpperCase() : out;
    }, { in: sample, out: encoded },
    { opts: [sepOption(), ...(radix === 16 ? [{ id: 'upper', type: 'bool', label: L.upper, default: false }] : [])] }),
  tool(`${id}-to-text`, label[1], descDec, tags,
    (s) => decodeUtf8(fromRadix(s, radix, width, extra.prefix)), { in: encoded, out: sample }),
];

const escapers = [
  tool('json-escape', msg('JSON String Escape'), msg('Escape text so it can sit inside a JSON string.'), ['stringify', 'quote'],
    (s, o) => {
      let out = JSON.stringify(s).slice(1, -1);
      if (o.ascii) out = out.replace(/[^\x00-\x7f]/g, (c) => `\\u${hex4(c.charCodeAt(0)).toLowerCase()}`);
      return wrapQuotes(out, o.quotes);
    }, { in: 'say "hi"\n\tnow', out: 'say \\"hi\\"\\n\\tnow' }, { opts: [quotesOpt, asciiOpt] }),
  tool('json-unescape', msg('JSON String Unescape'), msg('Turn the contents of a JSON string back into plain text.'), ['parse string'],
    (s) => {
      const trimmed = s.trim();
      const body = trimmed.length > 1 && trimmed.startsWith('"') && trimmed.endsWith('"') ? trimmed.slice(1, -1) : s;
      const safe = body.replace(/\\[\s\S]|["\x00-\x1f]/g, (m) => (m.length === 2 ? m : JSON.stringify(m).slice(1, -1)));
      try { return JSON.parse(`"${safe}"`); } catch { throw new ToolError(t('That is not a valid JSON string.')); }
    }, { in: '"say \\"hi\\"\\n\\u00e9"', out: 'say "hi"\né' }),
  tool('js-escape', msg('JavaScript String Escape'), msg('Escape text for a JavaScript or TypeScript string literal.'), ['javascript', 'typescript', 'literal'],
    jsEscape, { in: "it's\nhere", opts: { quote: 'single' }, out: "it\\'s\\nhere" }, {
      opts: [{ id: 'quote', type: 'select', label: msg('Quote style'), default: 'double', choices: [['double', msg('Double quotes')], ['single', msg('Single quotes')], ['backtick', msg('Backticks')]] }, quotesOpt, asciiOpt],
    }),
  tool('js-unescape', msg('JavaScript String Unescape'), msg('Decode the escapes in a JavaScript string literal without running any code.'), ['javascript', 'literal'],
    (s) => unescapeBackslash(stripQuotes(s)), { in: "'it\\'s\\x21 \\u{1F600}'", out: "it's! 😀" }),
  tool('c-escape', msg('C String Escape'), msg('Escape text for a string literal in C, C++, Java, C#, Go or Rust-like code.'), ['cpp', 'java', 'csharp', 'golang'],
    cEscape, { in: 'a\t"b"\\', out: 'a\\t\\"b\\"\\\\' }, { opts: [quotesOpt, asciiOpt] }),
  tool('c-unescape', msg('C String Unescape'), msg('Decode C-style escapes; hex and octal escapes are read as UTF-8 bytes.'), ['cpp', 'java', 'octal'],
    (s) => unescapeBackslash(stripQuotes(s, '"'), { bytes: true }), { in: '"caf\\303\\251\\n"', out: 'café\n' }),
  tool('python-escape', msg('Python String Escape'), msg('Escape text for a Python string literal.'), ['py', 'repr'],
    pythonEscape, { in: 'a\n"b"', out: 'a\\n\\"b\\"' }, {
      opts: [{ id: 'quote', type: 'select', label: msg('Quote style'), default: 'double', choices: [['double', msg('Double quotes')], ['single', msg('Single quotes')]] }, quotesOpt, asciiOpt],
    }),
  tool('python-unescape', msg('Python String Unescape'), msg('Decode the escapes in a Python string literal.'), ['py'],
    (s) => unescapeBackslash(stripQuotes(s.replace(/^\s*[uUfF]?(?=["'])/, ''), '"\'')), { in: "'a\\tb\\U0001F600'", out: 'a\tb😀' }),
  tool('shell-escape', msg('Shell Argument Escape'), msg('Quote text safely as one argument for a POSIX shell, PowerShell or cmd.'), ['bash', 'zsh', 'powershell', 'quote'],
    (s, o) => shellQuote(s, o.shell), { in: "it's $HOME", out: "'it'\\''s $HOME'" },
    { opts: [{ id: 'shell', type: 'select', label: msg('Shell'), default: 'posix', choices: [['posix', 'POSIX (bash, zsh, sh)'], ['powershell', 'PowerShell'], ['cmd', 'cmd.exe']] }] }),
  tool('shell-unescape', msg('Shell Argument Unescape'), msg('Remove POSIX shell quoting and show each argument on its own line.'), ['bash', 'unquote', 'split args'],
    (s) => shellSplit(s).join('\n'), { in: "echo 'a b' \"c d\" e\\ f", out: 'echo\na b\nc d\ne f' }),
  tool('sql-escape', msg('SQL String Escape'), msg('Escape text for a SQL string literal. Prefer query parameters in real code.'), ['mysql', 'postgres', 'quote'],
    (s, o) => {
      const out = o.dialect === 'mysql'
        ? s.replace(/[\\'"\0\n\r\x1a]/g, (c) => ({ '\0': '\\0', '\n': '\\n', '\r': '\\r', '\x1a': '\\Z' }[c] || `\\${c}`))
        : s.replace(/'/g, "''");
      return wrapQuotes(out, o.quotes, "'");
    }, { in: "O'Brien", out: "O''Brien" }, {
      opts: [{ id: 'dialect', type: 'select', label: msg('Dialect'), default: 'standard', choices: [['standard', msg('Standard SQL')], ['mysql', 'MySQL / MariaDB']] }, quotesOpt],
    }),
  tool('sql-unescape', msg('SQL String Unescape'), msg('Turn the contents of a SQL string literal back into plain text.'), ['mysql', 'postgres'],
    (s, o) => {
      const body = stripQuotes(s, "'");
      if (o.dialect !== 'mysql') return body.replace(/''/g, "'");
      return body.replace(/''|\\([\s\S])/g, (m, c) => (c === undefined ? "'" : { 0: '\0', n: '\n', r: '\r', t: '\t', Z: '\x1a', b: '\b' }[c] ?? c));
    }, { in: "'O''Brien'", out: "O'Brien" }, {
      opts: [{ id: 'dialect', type: 'select', label: msg('Dialect'), default: 'standard', choices: [['standard', msg('Standard SQL')], ['mysql', 'MySQL / MariaDB']] }],
    }),
  tool('regex-escape', msg('Regex Escape'), msg('Escape special characters so text is matched literally by a regular expression.'), ['regexp'],
    (s, o) => s.replace(o.slash ? /[\\^$.*+?()[\]{}|/]/g : /[\\^$.*+?()[\]{}|]/g, '\\$&'),
    { in: 'a.b*(c)', out: 'a\\.b\\*\\(c\\)' }, { opts: [{ id: 'slash', type: 'bool', label: msg('Also escape forward slashes'), default: false }] }),
  tool('regex-unescape', msg('Regex Unescape'), msg('Remove backslashes that escape punctuation in a regular expression.'), ['regexp'],
    (s) => s.replace(/\\([\\^$.*+?()[\]{}|/\-])/g, '$1'), { in: 'a\\.b\\*', out: 'a.b*' }),
  tool('xml-escape', msg('XML Escape'), msg('Escape the five characters that are special in XML.'), ['entities'],
    (s) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]))
      // eslint-disable-next-line no-control-regex
      .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, ''),
    { in: '<a b="1">&</a>', out: '&lt;a b=&quot;1&quot;&gt;&amp;&lt;/a&gt;' }),
  tool('xml-unescape', msg('XML Unescape'), msg('Decode XML entities, numeric references and CDATA sections.'), ['entities', 'cdata'],
    (s) => s.split(/(<!\[CDATA\[[\s\S]*?\]\]>)/).map((part) => (part.startsWith('<![CDATA[') && part.endsWith(']]>') ? part.slice(9, -3) : decodeEntities(part))).join(''),
    { in: '&lt;x&gt; &#65; <![CDATA[&amp;]]>', out: '<x> A &amp;' }),
  tool('csv-escape', msg('CSV Field Escape'), msg('Quote text as a single CSV field, doubling any quotes inside it.'), ['spreadsheet', 'quote'],
    (s, o) => {
      // A leading =, +, - or @ is run as a formula by spreadsheet apps.
      const v = o.formula && /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
      return o.always || /["\r\n]/.test(v) || v.includes(o.delimiter === 'tab' ? '\t' : o.delimiter) || /^\s|\s$/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
    }, { in: 'a "b", c', out: '"a ""b"", c"' }, {
      opts: [
        { id: 'delimiter', type: 'select', label: msg('Delimiter'), default: ',', choices: [[',', L.comma], [';', msg('Semicolon')], ['tab', msg('Tab')]] },
        { id: 'always', type: 'bool', label: msg('Always quote'), default: false },
        { id: 'formula', type: 'bool', label: msg('Neutralise spreadsheet formulas'), default: false },
      ],
    }),
  tool('csv-unescape', msg('CSV Field Unescape'), msg('Remove CSV quoting from a single field.'), ['spreadsheet', 'unquote'],
    (s) => (/^"[\s\S]*"$/.test(s.trim()) ? s.trim().slice(1, -1).replace(/""/g, '"') : s),
    { in: '"a ""b"", c"', out: 'a "b", c' }),
  tool('css-escape', msg('CSS Identifier Escape'), msg('Escape text for use as a CSS class name, ID or selector part.'), ['selector'],
    (s) => [...s].map((c, i, all) => {
      const n = c.codePointAt(0);
      if (!n) return '\uFFFD';
      if (n < 32 || n === 127 || (/\d/.test(c) && (i === 0 || (i === 1 && all[0] === '-')))) return `\\${n.toString(16)} `;
      if (i === 0 && c === '-' && all.length === 1) return '\\-';
      return n >= 128 || /[A-Za-z0-9_-]/.test(c) ? c : `\\${c}`;
    }).join(''), { in: '1st.item:hover', out: '\\31 st\\.item\\:hover' }),
  tool('latex-escape', msg('LaTeX Escape'), msg('Escape characters that have a special meaning in LaTeX.'), ['tex'],
    (s) => s.replace(/[\\&%$#_{}~^]/g, (c) => ({ '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' }[c] || `\\${c}`)),
    { in: '50% of $x_1', out: '50\\% of \\$x\\_1' }),
  tool('ldap-escape', msg('LDAP Filter Escape'), msg('Escape a value for an LDAP search filter (RFC 4515).'), ['directory'],
    (s) => s.replace(/[*()\\\0]/g, (c) => `\\${hex2(c.charCodeAt(0))}`), { in: 'a*(b)', out: 'a\\2a\\28b\\29' }),
];

export default [
  // URLs and HTML
  tool('url-encode', msg('URL Encode'), msg('Percent-encode text for URLs: a single component, a whole URL or form data.'), ['percent encoding', 'encodeuricomponent', 'urlencode', 'escape'],
    (s, o) => {
      let out;
      try {
        out = o.mode === 'uri' ? encodeURI(s).replace(/%25(?=[0-9a-f]{2})/gi, '%').replace(/%5B/g, '[').replace(/%5D/g, ']') : encodeURIComponent(s);
      } catch { throw new ToolError(t('The text contains an unpaired surrogate and cannot be encoded.')); }
      if (o.mode === 'strict' || o.mode === 'form') out = out.replace(/[!'()*]/g, (c) => `%${hex2(c.charCodeAt(0)).toUpperCase()}`);
      if (o.mode === 'form') out = out.replace(/%2A/g, '*').replace(/~/g, '%7E').replace(/%20/g, '+');
      if (o.mode === 'all') out = Array.from(utf8(s), (b) => `%${hex2(b).toUpperCase()}`).join('');
      return out;
    }, { in: 'a b&c=d/é', out: 'a%20b%26c%3Dd%2F%C3%A9' }, {
      opts: [{ id: 'mode', type: 'select', label: msg('Mode'), default: 'component', choices: [['component', msg('Component (query value, path part)')], ['uri', msg('Whole URL (keep separators)')], ['form', msg('Form data (space becomes +)')], ['strict', msg('Strict RFC 3986')], ['all', msg('Encode every byte')]] }],
    }),
  tool('url-decode', msg('URL Decode'), msg('Decode percent-encoded text and form data, even when parts of it are malformed.'), ['percent decoding', 'decodeuricomponent', 'urldecode', 'unescape'],
    (s, o) => {
      let out = o.plus ? s.replace(/\+/g, ' ') : s;
      for (let pass = 0; pass < (o.repeat ? 5 : 1); pass++) {
        const next = out.replace(/(?:%[0-9a-f]{2})+/gi, (run) => new TextDecoder().decode(Uint8Array.from(run.slice(1).split('%'), (h) => parseInt(h, 16))));
        if (next === out) break;
        out = next;
      }
      return out;
    }, { in: 'a%20b%26c%3Dd%2F%C3%A9+x', out: 'a b&c=d/é+x' }, {
      opts: [
        { id: 'plus', type: 'bool', label: msg('Treat + as a space (form data)'), default: false },
        { id: 'repeat', type: 'bool', label: msg('Decode repeatedly (double encoding)'), default: false },
      ],
    }),
  tool('html-entity-encode', msg('HTML Entity Encode'), msg('Turn special characters into HTML entities, named or numeric.'), ['escape html', 'entities'],
    (s, o) => encodeEntities(s, o.scope, o.style), { in: '<p>"Café" & ©</p>', opts: { scope: 'non-ascii' }, out: '&lt;p&gt;&quot;Caf&eacute;&quot; &amp; &copy;&lt;/p&gt;' }, {
      opts: [
        { id: 'scope', type: 'select', label: msg('Characters to encode'), default: 'minimal', choices: [['minimal', msg('Only HTML special characters')], ['non-ascii', msg('Special and non-ASCII')], ['all', msg('Everything')]] },
        { id: 'style', type: 'select', label: msg('Entity style'), default: 'named', choices: [['named', msg('Named where possible')], ['decimal', msg('Decimal')], ['hex', msg('Hexadecimal')]] },
      ],
    }),
  tool('html-entity-decode', msg('HTML Entity Decode'), msg('Decode named, decimal and hexadecimal HTML entities.'), ['unescape html', 'entities'],
    decodeEntities, { in: '&lt;b&gt;Caf&eacute; &#8364; &#x1F600;&apos;', out: "<b>Café € 😀'" }),

  ...escapers,

  // Unicode and domains
  tool('unicode-escape', msg('Unicode Escape'), msg('Write characters as Unicode escapes for JavaScript, Python, CSS, HTML and more.'), ['codepoint', 'u+', 'utf-16'],
    unicodeEscape, { in: 'Hi é😀', out: 'Hi \\u00E9\\uD83D\\uDE00' }, {
      opts: [
        { id: 'format', type: 'select', label: msg('Format'), default: 'js', choices: [['js', '\\uXXXX (JSON, JavaScript, Java)'], ['es6', '\\u{X} (ES2015)'], ['python', '\\uXXXX / \\UXXXXXXXX (Python)'], ['codepoint', 'U+XXXX'], ['css', 'CSS \\X'], ['html', 'HTML &#xX;'], ['utf8', 'UTF-8 \\xHH']] },
        { id: 'scope', type: 'select', label: msg('Characters to encode'), default: 'non-ascii', choices: [['non-ascii', msg('Only non-ASCII')], ['all', msg('Everything')]] },
      ],
    }),
  tool('unicode-unescape', msg('Unicode Unescape'), msg('Decode \\u, \\x, U+, CSS and numeric HTML escapes back to characters.'), ['codepoint', 'u+'],
    unicodeUnescape, { in: '\\u00E9 \\uD83D\\uDE00 U+0041 \\xc3\\xa9 &#x42;', out: 'é 😀 Aé B' }),
  tool('unicode-inspect', msg('Unicode Inspector'), msg('List every character with its code point and its UTF-8 and UTF-16 bytes.'), ['character info', 'invisible characters', 'utf-8 bytes'],
    (s) => {
      const chars = [...requireInput(s)];
      const rows = chars.slice(0, 2000).map((c) => {
        const shown = /[\p{C}\p{Z}]/u.test(c) ? '·' : c;
        const u16 = Array.from({ length: c.length }, (_, i) => hex4(c.charCodeAt(i))).join(' ');
        return `${shown}\tU+${hex4(c.codePointAt(0))}\t${Array.from(utf8(c), (b) => hex2(b).toUpperCase()).join(' ')}\t${u16}`;
      });
      return `${t('Character')}\t${t('Code point')}\tUTF-8\tUTF-16\n${rows.join('\n')}${chars.length > 2000 ? '\n…' : ''}`;
    }, { in: 'é\u200b', match: /U\+00E9\tC3 A9\t00E9\n·\tU\+200B\tE2 80 8B/ }, { eachLine: false }),
  tool('punycode-encode', msg('Punycode Encode'), msg('Convert internationalised domain names to their ASCII xn-- form.'), ['idn', 'idna', 'domain'],
    (s) => s.split('\n').map((line) => mapDomain(line, (label) => (/^[\x00-\x7f]*$/.test(label) ? label : `xn--${punycodeEncode(label.normalize('NFC').toLowerCase())}`))).join('\n'),
    { in: 'https://bücher.example/path', out: 'https://xn--bcher-kva.example/path' }),
  tool('punycode-decode', msg('Punycode Decode'), msg('Convert xn-- domain names back to Unicode. Watch for look-alike letters.'), ['idn', 'idna', 'domain', 'homograph'],
    (s) => s.split('\n').map((line) => mapDomain(line, (label) => (/^xn--/i.test(label) ? punycodeDecode(label.slice(4)) : label))).join('\n'),
    { in: 'xn--bcher-kva.example', out: 'bücher.example' }),

  // Text as numbers
  ...bytesPair('binary', [msg('Text to Binary'), msg('Binary to Text')], msg('Show the UTF-8 bytes of text as binary.'), msg('Turn binary bytes back into text.'), ['bits', '01'], 2, 8, 'Hi', '01001000 01101001', { prefix: /0b/gi }),
  ...bytesPair('hex', [msg('Text to Hex'), msg('Hex to Text')], msg('Show the UTF-8 bytes of text in hexadecimal.'), msg('Turn hexadecimal bytes back into text.'), ['hexadecimal', 'base16'], 16, 2, 'Hi!', '48 69 21', { prefix: /0x|\\x|%/gi }),
  ...bytesPair('octal', [msg('Text to Octal'), msg('Octal to Text')], msg('Show the UTF-8 bytes of text in octal.'), msg('Turn octal bytes back into text.'), ['base8'], 8, 3, 'Hi', '110 151', { prefix: /0o|\\/gi }),
  ...bytesPair('decimal', [msg('Text to Decimal Bytes'), msg('Decimal Bytes to Text')], msg('Show the UTF-8 bytes of text as decimal numbers.'), msg('Turn decimal byte values back into text.'), ['ascii codes', 'char codes'], 10, 1, 'Hi', '72 105'),
  tool('hex-to-file', msg('Hex to File'), msg('Turn a string of hexadecimal bytes into a downloadable file.'), ['hexadecimal', 'binary file'],
    (s, o) => {
      const bytes = hexToBytes(requireInput(s.trim()));
      return makeFile(o.filename.replace(/[/\\]/g, '_') || 'data.bin', bytes);
    }, { in: '68 69', out: 'hi' }, { eachLine: false, opts: [{ id: 'filename', type: 'text', label: msg('File name'), default: 'data.bin' }] }),

  // Binary-to-text codecs
  tool('base32-encode', msg('Base32 Encode'), msg('Encode text as Base32 (RFC 4648, base32hex, Crockford or z-base-32).'), ['totp secret'],
    (s, o) => base32Encode(utf8(s), o.alphabet, o.pad), { in: 'foobar', out: 'MZXW6YTBOI======' }, {
      opts: [{ id: 'alphabet', type: 'select', label: L.alphabet, default: 'rfc4648', choices: B32_CHOICES }, { id: 'pad', type: 'bool', label: L.padding, default: true }],
    }),
  tool('base32-decode', msg('Base32 Decode'), msg('Decode Base32 text in any of the common alphabets.'), ['totp secret'],
    (s, o) => decodeUtf8(base32Decode(s, o.alphabet)), { in: 'MZXW6YTBOI======', out: 'foobar' }, {
      opts: [{ id: 'alphabet', type: 'select', label: L.alphabet, default: 'rfc4648', choices: B32_CHOICES }],
    }),
  tool('base58-encode', msg('Base58 Encode'), msg('Encode text as Base58, with the Bitcoin or Flickr alphabet.'), ['bitcoin', 'ipfs'],
    (s, o) => bigEncode(utf8(s), BIG[o.alphabet]), { in: 'Hello World!', out: '2NEpo7TZRRrLZSi2U' },
    { opts: [{ id: 'alphabet', type: 'select', label: L.alphabet, default: 'bitcoin', choices: [['bitcoin', 'Bitcoin'], ['flickr', 'Flickr']] }] }),
  tool('base58-decode', msg('Base58 Decode'), msg('Decode Base58 text back to text or a file.'), ['bitcoin', 'ipfs'],
    (s, o) => decodeUtf8(bigDecode(s.trim(), BIG[o.alphabet])), { in: '2NEpo7TZRRrLZSi2U', out: 'Hello World!' },
    { opts: [{ id: 'alphabet', type: 'select', label: L.alphabet, default: 'bitcoin', choices: [['bitcoin', 'Bitcoin'], ['flickr', 'Flickr']] }] }),
  tool('base62-encode', msg('Base62 Encode'), msg('Encode text with only digits and letters (Base62 or Base36).'), ['base36', 'short id'],
    (s, o) => bigEncode(utf8(s), BIG[o.alphabet]), { in: 'hi', out: '6x7' },
    { opts: [{ id: 'alphabet', type: 'select', label: L.alphabet, default: 'base62', choices: [['base62', 'Base62'], ['base36', 'Base36']] }] }),
  tool('base62-decode', msg('Base62 Decode'), msg('Decode Base62 or Base36 text.'), ['base36'],
    (s, o) => decodeUtf8(bigDecode(s.trim(), BIG[o.alphabet])), { in: '6x7', out: 'hi' },
    { opts: [{ id: 'alphabet', type: 'select', label: L.alphabet, default: 'base62', choices: [['base62', 'Base62'], ['base36', 'Base36']] }] }),
  tool('base85-encode', msg('Base85 Encode'), msg('Encode text as Ascii85, Adobe Ascii85 or Z85.'), ['ascii85', 'z85'],
    (s, o) => base85Encode(utf8(s), o.variant), { in: 'Man ', out: '9jqo^' },
    { opts: [{ id: 'variant', type: 'select', label: msg('Variant'), default: 'ascii85', choices: [['ascii85', 'Ascii85'], ['adobe', 'Adobe <~ ~>'], ['z85', 'Z85']] }] }),
  tool('base85-decode', msg('Base85 Decode'), msg('Decode Ascii85 or Z85 text.'), ['ascii85', 'z85'],
    (s, o) => decodeUtf8(base85Decode(s, o.variant)), { in: '9jqo^', out: 'Man ' },
    { opts: [{ id: 'variant', type: 'select', label: msg('Variant'), default: 'ascii85', choices: [['ascii85', 'Ascii85'], ['z85', 'Z85']] }] }),
  tool('base45-encode', msg('Base45 Encode'), msg('Encode text as Base45 (RFC 9285), the compact form used in QR codes.'), ['rfc 9285'],
    (s) => base45Encode(utf8(s)), { in: 'Hello!!', out: '%69 VD92EX0' }),
  tool('base45-decode', msg('Base45 Decode'), msg('Decode Base45 (RFC 9285) text.'), ['rfc 9285'],
    (s) => decodeUtf8(base45Decode(s)), { in: 'QED8WEX0', out: 'ietf!' }),
  tool('quoted-printable-encode', msg('Quoted-Printable Encode'), msg('Encode text as quoted-printable for email bodies.'), ['email', 'mime'],
    qpEncode, { in: 'Café = good', out: 'Caf=C3=A9 =3D good' }, { eachLine: false }),
  tool('quoted-printable-decode', msg('Quoted-Printable Decode'), msg('Decode quoted-printable email text.'), ['email', 'mime'],
    (s) => decodeUtf8(qpBytes(s)), { in: 'Caf=C3=A9 =3D go=\nod', out: 'Café = good' }, { eachLine: false }),
  tool('mime-header-encode', msg('Email Header Encode'), msg('Encode a non-ASCII email subject or name as MIME encoded words (RFC 2047).'), ['rfc 2047', 'subject', 'encoded word'],
    (s, o) => mimeWordEncode(s, o.method), { in: 'Café', out: '=?UTF-8?B?Q2Fmw6k=?=' },
    { opts: [{ id: 'method', type: 'select', label: msg('Method'), default: 'B', choices: [['B', 'Base64 (B)'], ['Q', 'Quoted-printable (Q)']] }] }),
  tool('mime-header-decode', msg('Email Header Decode'), msg('Decode =?UTF-8?…?= email subjects and names.'), ['rfc 2047', 'subject', 'encoded word'],
    mimeWordDecode, { in: '=?UTF-8?Q?Caf=C3=A9?= =?UTF-8?B?IPCfmIA=?=', out: 'Café 😀' }, { eachLine: false }),
  tool('data-uri-decode', msg('Data URI to File'), msg('Decode a data: URI into a downloadable file with the right type.'), ['data url', 'base64 image', 'base64 to file'],
    (s, o) => {
      const m = /^\s*data:([^,]*),([\s\S]*)$/i.exec(s);
      if (!m) throw new ToolError(t('Paste a data URI that starts with "data:".'));
      const meta = m[1].split(';');
      const base64 = meta.at(-1).trim().toLowerCase() === 'base64';
      const type = (meta[0] || 'text/plain').trim().toLowerCase();
      let bytes;
      if (base64) {
        let binary;
        try { binary = atob(m[2].replace(/%([0-9a-f]{2})/gi, (x, h) => String.fromCharCode(parseInt(h, 16))).replace(/\s/g, '')); } catch { throw new ToolError(t('That is not valid Base64.')); }
        bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
      } else {
        const out = [];
        for (const part of m[2].trim().split(/(%[0-9a-f]{2})/i)) {
          if (/^%[0-9a-f]{2}$/i.test(part)) out.push(parseInt(part.slice(1), 16));
          else for (const b of utf8(part)) out.push(b);
        }
        bytes = Uint8Array.from(out);
      }
      const ext = EXT[type] || 'bin';
      const base = o.filename.replace(/[/\\]/g, '_') || 'file';
      return makeFile(/\.[a-z0-9]+$/i.test(base) ? base : `${base}.${ext}`, bytes, EXT[type] ? type : 'application/octet-stream');
    }, { in: 'data:text/plain;base64,SGVsbG8=', out: 'Hello' }, { eachLine: false, opts: [{ id: 'filename', type: 'text', label: msg('File name'), default: 'decoded' }] }),
  tool('data-uri-encode', msg('Text to Data URI'), msg('Build a data: URI from text, SVG, CSS or HTML.'), ['data url', 'svg css'],
    (s, o) => {
      if (o.base64) {
        const bytes = utf8(s);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return `data:${o.mime};base64,${btoa(binary)}`;
      }
      return `data:${o.mime};charset=utf-8,${encodeURIComponent(s.toWellFormed()).replace(/%20/g, ' ').replace(/%3D/g, '=').replace(/%3A/g, ':').replace(/%2F/g, '/').replace(/ /g, '%20')}`;
    }, { in: '<svg/>', opts: { mime: 'image/svg+xml' }, out: 'data:image/svg+xml;charset=utf-8,%3Csvg/%3E' }, {
      eachLine: false,
      opts: [{ id: 'mime', type: 'select', label: msg('Content type'), default: 'text/plain', choices: ['text/plain', 'text/html', 'text/css', 'image/svg+xml', 'application/json', 'text/javascript'] }, { id: 'base64', type: 'bool', label: msg('Use Base64'), default: false }],
    }),

  // Hex dump
  tool('hex-dump', msg('Hex Dump'), msg('View any file or text as a hex dump, plain hex or a C array.'), ['xxd', 'hex viewer', 'binary viewer'],
    hexDump, { in: 'Hello, Blade!', out: '00000000: 4865 6c6c 6f2c 2042 6c61 6465 21         Hello, Blade!' }, {
      in: 'file',
      opts: [
        { id: 'format', type: 'select', label: msg('Format'), default: 'dump', choices: [['dump', msg('Offsets, hex and text')], ['plain', msg('Plain hex')], ['c', msg('C array')]] },
        { id: 'cols', type: 'int', label: msg('Bytes per line'), default: 16, min: 1, max: 64 },
        { id: 'group', type: 'select', label: msg('Bytes per group'), default: '2', choices: ['1', '2', '4', '8'] },
        { id: 'upper', type: 'bool', label: L.upper, default: false },
        { id: 'skip', type: 'int', label: msg('Start offset (bytes)'), default: 0, min: 0, max: 2147483647 },
        { id: 'length', type: 'int', label: msg('Length (0 = all)'), default: 0, min: 0, max: 1048576 },
      ],
    }),
  tool('hex-dump-reverse', msg('Hex Dump to File'), msg('Rebuild the original bytes from a hex dump, plain hex or a C array.'), ['xxd -r', 'unhexdump'],
    (s) => makeFile('restored.bin', hexDumpReverse(s)), { in: '00000000: 4865 6c6c 6f                             Hello', out: 'Hello' }, { eachLine: false }),

  // Ciphers
  tool('rot13', msg('ROT13'), msg('Rotate letters by 13 places. Running it twice restores the text.'), ['cipher', 'rot5'],
    (s, o) => {
      const out = rotate(s, 13);
      return o.digits ? out.replace(/\d/g, (d) => String((Number(d) + 5) % 10)) : out;
    }, { in: 'Hello', out: 'Uryyb' }, { opts: [{ id: 'digits', type: 'bool', label: msg('Also rotate digits (ROT5)'), default: false }] }),
  tool('rot47', msg('ROT47'), msg('Rotate all printable ASCII characters by 47 places.'), ['cipher'],
    (s) => s.replace(/[!-~]/g, (c) => String.fromCharCode(33 + ((c.charCodeAt(0) - 33 + 47) % 94))), { in: 'Hello!', out: 'w6==@P' }),
  tool('caesar-cipher', msg('Caesar Cipher'), msg('Shift letters along the alphabet to encrypt or decrypt.'), ['shift cipher', 'rot'],
    (s, o) => rotate(s, o.decrypt ? -o.shift : o.shift, o.digits), { in: 'Attack at dawn', opts: { shift: 3 }, out: 'Dwwdfn dw gdzq' }, {
      opts: [{ id: 'shift', type: 'int', label: L.shift, default: 3, min: -25, max: 25 }, { id: 'decrypt', type: 'bool', label: L.decrypt, default: false }, { id: 'digits', type: 'bool', label: msg('Also shift digits'), default: false }],
    }),
  tool('caesar-brute-force', msg('Caesar Cipher Cracker'), msg('Show all 25 Caesar shifts so you can spot the readable one.'), ['brute force', 'decode caesar'],
    (s) => Array.from({ length: 25 }, (_, i) => `${String(i + 1).padStart(2)}: ${rotate(requireInput(s), -(i + 1))}`).join('\n'),
    { in: 'Khoor', match: /^ 3: Hello$/m }, { eachLine: false }),
  tool('vigenere-cipher', msg('Vigenère Cipher'), msg('Encrypt or decrypt with a keyword: Vigenère, autokey or Beaufort. Not secure.'), ['polyalphabetic', 'beaufort', 'autokey'],
    (s, o) => vigenere(s, o.key, o.decrypt, o.variant), { in: 'ATTACKATDAWN', opts: { key: 'LEMON' }, out: 'LXFOPVEFRNHR' }, {
      opts: [
        { id: 'key', type: 'text', label: L.key, default: 'KEY' },
        { id: 'variant', type: 'select', label: msg('Variant'), default: 'vigenere', choices: [['vigenere', 'Vigenère'], ['autokey', 'Autokey'], ['beaufort', 'Beaufort']] },
        { id: 'decrypt', type: 'bool', label: L.decrypt, default: false },
      ],
    }),
  tool('atbash-cipher', msg('Atbash Cipher'), msg('Mirror the alphabet: A becomes Z, B becomes Y.'), ['mirror cipher'],
    (s) => s.replace(/[a-z]/gi, (c) => String.fromCharCode((c <= 'Z' ? 155 : 219) - c.charCodeAt(0))), { in: 'Hello', out: 'Svool' }),
  tool('affine-cipher', msg('Affine Cipher'), msg('Encrypt or decrypt letters with the formula a·x + b (mod 26).'), ['cipher'],
    (s, o) => {
      const a = Number(o.a);
      const inverse = Array.from({ length: 26 }, (_, i) => i).find((i) => (a * i) % 26 === 1);
      return s.replace(/[a-z]/gi, (c) => {
        const base = c <= 'Z' ? 65 : 97;
        const x = c.charCodeAt(0) - base;
        return String.fromCharCode(base + (o.decrypt ? (inverse * (x - o.b + 26)) % 26 : (a * x + o.b) % 26));
      });
    }, { in: 'AFFINE CIPHER', opts: { a: '5', b: 8 }, out: 'IHHWVC SWFRCP' }, {
      opts: [{ id: 'a', type: 'select', label: msg('Multiplier (a)'), default: '5', choices: ['1', '3', '5', '7', '9', '11', '15', '17', '19', '21', '23', '25'] }, { id: 'b', type: 'int', label: L.shift, default: 8, min: 0, max: 25 }, { id: 'decrypt', type: 'bool', label: L.decrypt, default: false }],
    }),
  tool('rail-fence-cipher', msg('Rail Fence Cipher'), msg('Write text in a zigzag across rails and read it row by row.'), ['transposition', 'zigzag'],
    (s, o) => railFence(s, o.rails, o.decrypt), { in: 'WEAREDISCOVEREDFLEEATONCE', out: 'WECRLTEERDSOEEFEAOCAIVDEN' },
    { opts: [{ id: 'rails', type: 'int', label: msg('Rails'), default: 3, min: 2, max: 100 }, { id: 'decrypt', type: 'bool', label: L.decrypt, default: false }] }),
  tool('a1z26-cipher', msg('A1Z26 Cipher'), msg('Swap letters for their position in the alphabet, or back again.'), ['letter numbers'],
    (s, o) => (o.decrypt
      ? s.trim().split(/\s*\/\s*|\s{2,}/).map((word) => word.split(/[^0-9]+/).filter(Boolean).map((n) => {
        const v = Number(n);
        if (v < 1 || v > 26) throw new ToolError(t('Numbers must be between 1 and 26.'));
        return String.fromCharCode(64 + v);
      }).join('')).join(' ')
      : s.toUpperCase().split(/\s+/).map((w) => [...w].filter((c) => c >= 'A' && c <= 'Z').map((c) => c.charCodeAt(0) - 64).join('-')).filter(Boolean).join(' / ')),
    { in: 'Hi there', out: '8-9 / 20-8-5-18-5' }, { opts: [{ id: 'decrypt', type: 'bool', label: L.decrypt, default: false }] }),
  tool('xor-cipher', msg('XOR Cipher'), msg('XOR text with a repeating key and show hex, or decode it. Not secure.'), ['xor encrypt'],
    (s, o) => {
      const key = utf8(o.key);
      if (!key.length) throw new ToolError(t('Enter a key.'));
      const data = o.decrypt ? hexToBytes(s) : utf8(s);
      const out = data.map((b, i) => b ^ key[i % key.length]);
      return o.decrypt ? decodeUtf8(out) : Array.from(out, hex2).join('');
    }, { in: 'hello', opts: { key: 'k' }, out: '030e070704' },
    { opts: [{ id: 'key', type: 'text', label: L.key, default: 'key' }, { id: 'decrypt', type: 'bool', label: msg('Decrypt (input is hex)'), default: false }] }),

  // Numbers
  tool('number-base-convert', msg('Number Base Converter'), msg('Convert whole numbers of any size between bases 2 and 36.'), ['radix', 'binary', 'octal', 'hexadecimal', 'decimal'],
    (s, o) => {
      const value = parseBigInt(requireInput(s.trim()), o.from);
      if (o.to) return o.upper ? value.toString(o.to).toUpperCase() : value.toString(o.to);
      const show = (base) => (o.upper ? value.toString(base).toUpperCase() : value.toString(base));
      return `${t('Binary')}: ${show(2)}\n${t('Octal')}: ${show(8)}\n${t('Decimal')}: ${show(10)}\n${t('Hexadecimal')}: ${show(16)}\n${t('Base {base}', { base: 36 })}: ${show(36)}`;
    }, { in: '0xff', opts: { to: 2 }, out: '11111111' }, {
      opts: [
        { id: 'from', type: 'int', label: msg('From base (0 = detect)'), default: 0, min: 0, max: 36 },
        { id: 'to', type: 'int', label: msg('To base (0 = show common bases)'), default: 0, min: 0, max: 36 },
        { id: 'upper', type: 'bool', label: L.upper, default: false },
      ],
    }),
  tool('roman-numerals', msg('Roman Numeral Converter'), msg('Convert numbers from 1 to 3999 to Roman numerals and back.'), ['latin numbers'],
    (s) => {
      const v = s.trim().toUpperCase();
      const toRoman = (n) => {
        let out = '';
        for (const [value, letters] of ROMAN) while (n >= value) { out += letters; n -= value; }
        return out;
      };
      if (/^\d+$/.test(v)) {
        const n = Number(v);
        if (n < 1 || n > 3999) throw new ToolError(t('Use a number from 1 to 3999.'));
        return toRoman(n);
      }
      const m = /^(M{0,3})(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/.exec(v);
      if (!v || !m) throw new ToolError(t('That is not a number or a valid Roman numeral.'));
      let rest = v;
      let total = 0;
      for (const [value, letters] of ROMAN) while (rest.startsWith(letters)) { total += value; rest = rest.slice(letters.length); }
      return String(total);
    }, { in: '2026', out: 'MMXXVI' }),
  tool('ieee754-convert', msg('IEEE 754 Float Inspector'), msg('See the sign, exponent and mantissa bits of a 32 or 64-bit float.'), ['floating point', 'float to hex'],
    (s) => {
      const v = s.trim();
      const n = /^[+-]?infinity$/i.test(v) ? (v[0] === '-' ? -Infinity : Infinity) : Number(v);
      if (!v || (Number.isNaN(n) && !/^nan$/i.test(v))) throw new ToolError(t('Enter a number.'));
      return [[32, 8], [64, 11]].map(([size, exp]) => {
        const view = new DataView(new ArrayBuffer(size / 8));
        if (size === 32) view.setFloat32(0, n);
        else view.setFloat64(0, n);
        const bytes = new Uint8Array(view.buffer);
        const bits = Array.from(bytes, (b) => b.toString(2).padStart(8, '0')).join('');
        const stored = size === 32 ? view.getFloat32(0) : view.getFloat64(0);
        return `float${size}\n  hex: 0x${Array.from(bytes, hex2).join('')}\n  bits: ${bits[0]} ${bits.slice(1, 1 + exp)} ${bits.slice(1 + exp)}\n  value: ${Object.is(stored, -0) ? '-0' : String(stored)}`;
      }).join('\n');
    }, { in: '1.5', match: /0x3fc00000[\s\S]*0x3ff8000000000000/ }, { eachLine: false }),
];
