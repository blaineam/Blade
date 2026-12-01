// Calculators and unit converters. Numbers are parsed strictly; expressions have their own parser.
import { t, msg, getLanguage } from '../core/i18n.js';
import { ToolError } from '../core/values.js';

// ---- helpers ---------------------------------------------------------------

const num = (n, max = 6, min = 0) => {
  if (!Number.isFinite(n)) throw new ToolError(t('The result is too large to calculate.'));
  const a = Math.abs(n);
  if (a && (a >= 1e21 || a < 1e-6)) return String(Number(n.toPrecision(10)));
  return new Intl.NumberFormat(getLanguage(), { maximumFractionDigits: max, minimumFractionDigits: min }).format(n);
};
const money = (n) => num(n, 2, 2);
const report = (rows) => rows.filter((r) => r || r === '').map((r) => (Array.isArray(r) ? `${r[0]}: ${r[1]}` : r)).join('\n');
const positive = (value, field) => {
  if (!(value > 0)) throw new ToolError(t('{field} must be greater than zero.', { field }));
  return value;
};
/** A machine-readable number without floating-point noise. */
const plain = (n, digits = 15) => {
  if (!Number.isFinite(n)) throw new ToolError(t('The result is too large to calculate.'));
  return String(Number(n.toPrecision(digits)));
};

export function parseNumber(raw) {
  let s = String(raw ?? '').trim().replace(/[\s_  ]/g, '').replace(/−/g, '-');
  if (/^[+-]?\d{1,3}(,\d{3})+(\.\d*)?$/.test(s)) s = s.replace(/,/g, '');
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i.test(s) || !Number.isFinite(Number(s))) {
    throw new ToolError(s ? t('That is not a number: {value}', { value: String(raw).trim().slice(0, 60) }) : t('Enter a number.'));
  }
  return Number(s);
}

function numberList(input, thousands = false) {
  const tokens = String(input).split(thousands ? /[\s;|]+/ : /[\s;|,]+/).filter(Boolean);
  if (!tokens.length) throw new ToolError(t('Enter some numbers.'));
  if (tokens.length > 500000) throw new ToolError(t('That list is too long.'));
  return tokens.map(parseNumber);
}

function bigInt(raw, maxDigits = 1000) {
  const s = String(raw ?? '').trim().replace(/[\s_,]/g, '');
  if (!/^[+-]?\d+$/.test(s)) throw new ToolError(s ? t('That is not a whole number: {value}', { value: s.slice(0, 60) }) : t('Enter a number.'));
  if (s.length > maxDigits) throw new ToolError(t('At most {max} digits are supported.', { max: maxDigits }));
  return BigInt(s);
}

const number = (id, label, def, extra = {}) => ({ id, type: 'number', label, default: def, min: 0, max: 1e15, ...extra });
const int = (id, label, def, extra = {}) => ({ id, type: 'int', label, default: def, min: 0, max: 1e12, ...extra });
const bool = (id, label, def = false) => ({ id, type: 'bool', label, default: def });
const select = (id, label, choices, def) => ({ id, type: 'select', label, choices, default: def ?? (Array.isArray(choices[0]) ? choices[0][0] : choices[0]) });

function form(id, name, desc, tags, opts, build, match) {
  return {
    id, name, desc, cat: 'calc', in: 'none', tags, opts,
    run: (_, o) => { const out = build(o); return Array.isArray(out) ? report(out) : out; },
    example: { match },
  };
}

// ---- unit conversion -------------------------------------------------------

/** units: {symbol: factor to the base unit, or [toBase, fromBase]} or [factor, label]. */
function converter(id, name, desc, tags, units, from, to, example) {
  const keys = Object.keys(units);
  const spec = (u) => units[u];
  const labelOf = (u) => spec(u).label || u;
  const toBase = (u, v) => (spec(u).to ? spec(u).to(v) : v * (spec(u).factor ?? spec(u)));
  const fromBase = (u, v) => (spec(u).from ? spec(u).from(v) : v / (spec(u).factor ?? spec(u)));
  const choices = keys.map((u) => [u, labelOf(u)]);
  return {
    id, name, desc, cat: 'calc', tags: ['unit converter', ...tags],
    placeholder: msg('Enter a number'),
    opts: [
      select('from', msg('From'), choices, from),
      select('to', msg('To'), [...choices, ['all', msg('All units')]], to),
      int('digits', msg('Significant digits'), 10, { min: 1, max: 15 }),
      bool('bare', msg('Number only')),
    ],
    run(input, o) {
      const base = toBase(o.from, parseNumber(input));
      const write = (u) => {
        const value = plain(fromBase(u, base), o.digits);
        // Translated unit names carry through to the output; symbols are left as they are.
        return o.bare ? value : `${value} ${t(labelOf(u))}`;
      };
      return o.to === 'all' ? keys.filter((u) => u !== o.from).map(write).join('\n') : write(o.to);
    },
    example,
  };
}

const LENGTH = { m: 1, km: 1000, cm: 0.01, mm: 0.001, 'µm': 1e-6, nm: 1e-9, in: 0.0254, ft: 0.3048, yd: 0.9144, mi: 1609.344, nmi: 1852, au: 149597870700, ly: 9460730472580800 };
const MASS = { kg: 1, g: 0.001, mg: 1e-6, 'µg': 1e-9, t: 1000, lb: 0.45359237, oz: 0.028349523125, st: 6.35029318, 'US ton': 907.18474, 'UK ton': 1016.0469088, ct: 0.0002, 'oz t': 0.0311034768, gr: 0.00006479891 };
const TEMPERATURE = {
  '°C': { to: (v) => v + 273.15, from: (v) => v - 273.15 },
  '°F': { to: (v) => ((v + 459.67) * 5) / 9, from: (v) => (v * 9) / 5 - 459.67 },
  K: { to: (v) => v, from: (v) => v },
  '°R': { to: (v) => (v * 5) / 9, from: (v) => (v * 9) / 5 },
};
const AREA = { 'm²': 1, 'km²': 1e6, 'cm²': 1e-4, 'mm²': 1e-6, ha: 10000, acre: 4046.8564224, 'ft²': 0.09290304, 'in²': 0.00064516, 'yd²': 0.83612736, 'mi²': 2589988.110336 };
const VOLUME = { L: 1, mL: 0.001, 'm³': 1000, 'cm³': 0.001, 'US gal': 3.785411784, 'US qt': 0.946352946, 'US pt': 0.473176473, 'US cup': 0.2365882365, 'US fl oz': 0.0295735295625, 'US tbsp': 0.01478676478125, 'US tsp': 0.00492892159375, 'imp gal': 4.54609, 'imp pt': 0.56826125, 'imp fl oz': 0.0284130625, 'in³': 0.016387064, 'ft³': 28.316846592, bbl: 158.987294928 };
const SPEED = { 'm/s': 1, 'km/h': 1 / 3.6, mph: 0.44704, kn: 1852 / 3600, 'ft/s': 0.3048, Mach: 340.29 };
const PRESSURE = { Pa: 1, hPa: 100, kPa: 1000, MPa: 1e6, bar: 100000, mbar: 100, psi: 6894.757293168, atm: 101325, Torr: 101325 / 760, mmHg: 133.322387415, inHg: 3386.389 };
const ENERGY = { J: 1, kJ: 1000, MJ: 1e6, cal: 4.184, kcal: 4184, Wh: 3600, kWh: 3.6e6, BTU: 1055.05585262, eV: 1.602176634e-19, 'ft·lbf': 1.3558179483314004, therm: 105505585.262 };
const POWER = { W: 1, mW: 0.001, kW: 1000, MW: 1e6, GW: 1e9, hp: 745.6998715822702, PS: 735.49875, 'BTU/h': 0.29307107017, 'ft·lbf/s': 1.3558179483314004 };
const ANGLE = { deg: 1, rad: 180 / Math.PI, mrad: 0.18 / Math.PI, grad: 0.9, arcmin: 1 / 60, arcsec: 1 / 3600, turn: 360 };
const DATA = { B: 1, bit: 0.125, kB: 1e3, MB: 1e6, GB: 1e9, TB: 1e12, PB: 1e15, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, TiB: 1024 ** 4, PiB: 1024 ** 5, kbit: 125, Mbit: 125000, Gbit: 1.25e8 };
const RATE = { 'bit/s': 1, 'kbit/s': 1e3, 'Mbit/s': 1e6, 'Gbit/s': 1e9, 'Tbit/s': 1e12, 'B/s': 8, 'kB/s': 8e3, 'MB/s': 8e6, 'GB/s': 8e9, 'KiB/s': 8192, 'MiB/s': 8 * 1024 ** 2, 'GiB/s': 8 * 1024 ** 3 };
const FREQUENCY = { Hz: 1, mHz: 0.001, kHz: 1e3, MHz: 1e6, GHz: 1e9, THz: 1e12, rpm: 1 / 60, BPM: 1 / 60 };
const reciprocal = (k) => {
  const flip = (v) => {
    if (!(v > 0)) throw new ToolError(t('Fuel economy must be greater than zero.'));
    return k / v;
  };
  return { to: flip, from: flip };
};
const FUEL = { 'km/L': 1, 'L/100km': reciprocal(100), 'mpg (US)': 1.609344 / 3.785411784, 'mpg (UK)': 1.609344 / 4.54609, 'mi/L': 1.609344 };
const COOKING = { mL: 1, L: 1000, 'US tsp': 4.92892159375, 'US tbsp': 14.78676478125, 'US fl oz': 29.5735295625, 'US cup': 236.5882365, 'US pt': 473.176473, 'US qt': 946.352946, 'metric cup': 250, 'metric tbsp': 15, 'metric tsp': 5, 'AU tbsp': 20, 'imp fl oz': 28.4130625, 'imp pt': 568.26125 };
const timeUnit = (factor, label) => ({ factor, label });
const TIME_UNITS = {
  ns: timeUnit(1e-9, msg('Nanoseconds')), us: timeUnit(1e-6, msg('Microseconds')), ms: timeUnit(0.001, msg('Milliseconds')),
  s: timeUnit(1, msg('Seconds')), min: timeUnit(60, msg('Minutes')), h: timeUnit(3600, msg('Hours')), d: timeUnit(86400, msg('Days')),
  wk: timeUnit(604800, msg('Weeks')), mo: timeUnit(2629746, msg('Months (average)')), yr: timeUnit(31556952, msg('Years (average)')),
};
const FORCE = { N: 1, kN: 1000, lbf: 4.4482216152605, kgf: 9.80665, ozf: 0.27801385095378125, dyn: 0.00001 };
const TORQUE = { 'N·m': 1, 'N·cm': 0.01, 'lbf·ft': 1.3558179483314004, 'lbf·in': 0.1129848290276167, 'kgf·m': 9.80665, 'kgf·cm': 0.0980665 };
const DENSITY = { 'kg/m³': 1, 'g/cm³': 1000, 'kg/L': 1000, 'lb/ft³': 16.01846337396, 'lb/US gal': 119.826427316897 };
const ACCELERATION = { 'm/s²': 1, g: 9.80665, 'ft/s²': 0.3048, Gal: 0.01 };

const GRAMS_PER_ML = [
  ['water', msg('Water'), 1], ['milk', msg('Milk'), 1.03], ['flour', msg('All-purpose flour'), 0.529], ['sugar', msg('Granulated sugar'), 0.845],
  ['brown', msg('Brown sugar, packed'), 0.93], ['powdered', msg('Powdered sugar'), 0.507], ['butter', msg('Butter'), 0.959], ['oil', msg('Vegetable oil'), 0.92],
  ['honey', msg('Honey'), 1.42], ['rice', msg('Uncooked white rice'), 0.782], ['oats', msg('Rolled oats'), 0.38], ['cocoa', msg('Cocoa powder'), 0.359], ['salt', msg('Table salt'), 1.217],
];

// ---- expression parser -----------------------------------------------------

function factorialNumber(n) {
  if (!Number.isInteger(n) || n < 0 || n > 170) throw new ToolError(t('Factorial needs a whole number from 0 to 170 here.'));
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}
const gcdNumber = (a, b) => { a = Math.abs(a); b = Math.abs(b); while (b > 0) [a, b] = [b, a % b]; return a; };

const FUNCTIONS = new Map(Object.entries({
  sqrt: [1, Math.sqrt], cbrt: [1, Math.cbrt], abs: [1, Math.abs], sign: [1, Math.sign], floor: [1, Math.floor], ceil: [1, Math.ceil], trunc: [1, Math.trunc],
  round: [[1, 2], (x, d = 0) => Math.round(x * 10 ** d) / 10 ** d],
  exp: [1, Math.exp], ln: [1, Math.log], log: [[1, 2], (x, b = 10) => (b === 10 ? Math.log10(x) : Math.log(x) / Math.log(b))], log10: [1, Math.log10], log2: [1, Math.log2],
  sin: [1, Math.sin], cos: [1, Math.cos], tan: [1, Math.tan], asin: [1, Math.asin], acos: [1, Math.acos], atan: [1, Math.atan], atan2: [2, Math.atan2],
  sinh: [1, Math.sinh], cosh: [1, Math.cosh], tanh: [1, Math.tanh], rad: [1, (d) => (d * Math.PI) / 180], deg: [1, (r) => (r * 180) / Math.PI],
  pow: [2, (a, b) => a ** b], root: [2, (x, n) => (x < 0 && n % 2 ? -((-x) ** (1 / n)) : x ** (1 / n))], mod: [2, (a, b) => a % b], hypot: [[1, 50], Math.hypot],
  min: [[1, 1000], Math.min], max: [[1, 1000], Math.max], sum: [[1, 1000], (...a) => a.reduce((x, y) => x + y, 0)], avg: [[1, 1000], (...a) => a.reduce((x, y) => x + y, 0) / a.length],
  gcd: [2, gcdNumber], lcm: [2, (a, b) => (a && b ? Math.abs((a / gcdNumber(a, b)) * b) : 0)], fact: [1, factorialNumber],
}));
const CONSTANTS = new Map([['pi', Math.PI], ['π', Math.PI], ['e', Math.E], ['tau', Math.PI * 2], ['phi', (1 + Math.sqrt(5)) / 2]]);

export function evaluate(source, variables = new Map(), degrees = false) {
  if (source.length > 5000) throw new ToolError(t('That expression is too long.'));
  const re = /\s*(?:(0x[0-9a-f]+|0b[01]+|(?:\d[\d_]*(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)|([\p{L}_][\p{L}\p{N}_]*)|(\*\*|[-+*/^%!(),×÷−]))/giuy;
  const tokens = [];
  const text = source.trim();
  let at = 0;
  while (at < text.length) {
    re.lastIndex = at;
    const m = re.exec(text);
    if (!m) throw new ToolError(t('Unexpected character: {char}', { char: text.slice(at).trim()[0] || '' }));
    if (m[1] !== undefined) tokens.push({ n: Number(m[1].replace(/_/g, '')) });
    else if (m[2] !== undefined) tokens.push({ id: m[2] });
    else tokens.push({ op: { '×': '*', '÷': '/', '−': '-', '**': '^' }[m[3]] || m[3] });
    at = re.lastIndex;
  }
  let pos = 0;
  let depth = 0;
  const peek = (k = 0) => tokens[pos + k];
  const isOp = (op, k = 0) => peek(k)?.op === op;
  const fail = () => new ToolError(t('The expression is incomplete or malformed.'));
  const expect = (op) => { if (!isOp(op)) throw fail(); pos++; };
  const trigIn = new Set(['sin', 'cos', 'tan']);
  const trigOut = new Set(['asin', 'acos', 'atan', 'atan2']);

  function expression() {
    let v = term();
    while (isOp('+') || isOp('-')) v = tokens[pos++].op === '+' ? v + term() : v - term();
    return v;
  }
  function term() {
    let v = unary();
    for (;;) {
      if (isOp('*')) { pos++; v *= unary(); } else if (isOp('/')) { pos++; v /= unary(); } else if (isOp('%')) { pos++; v %= unary(); } else if (peek()?.id?.toLowerCase() === 'mod') { pos++; v %= unary(); } else return v;
    }
  }
  function unary() {
    if (++depth > 200) throw new ToolError(t('That expression is nested too deeply.'));
    let v;
    if (isOp('-')) { pos++; v = -unary(); } else if (isOp('+')) { pos++; v = unary(); } else v = power();
    depth--;
    return v;
  }
  function power() {
    const base = postfix();
    if (!isOp('^')) return base;
    pos++;
    return base ** unary();
  }
  function postfix() {
    let v = primary();
    for (;;) {
      if (isOp('!')) { pos++; v = factorialNumber(v); continue; }
      // "%" is a percentage unless something that could be a right-hand side follows it.
      const next = peek(1);
      if (isOp('%') && !(next && (next.n !== undefined || next.id !== undefined || next.op === '('))) { pos++; v /= 100; continue; }
      return v;
    }
  }
  function primary() {
    const token = tokens[pos++];
    if (!token) throw fail();
    if (token.n !== undefined) return token.n;
    if (token.op === '(') { const v = expression(); expect(')'); return v; }
    if (token.id !== undefined) {
      const name = token.id.toLowerCase();
      if (isOp('(') && FUNCTIONS.has(name)) {
        pos++;
        const args = [];
        if (!isOp(')')) { args.push(expression()); while (isOp(',')) { pos++; args.push(expression()); } }
        expect(')');
        const [arity, fn] = FUNCTIONS.get(name);
        const [low, high] = Array.isArray(arity) ? arity : [arity, arity];
        if (args.length < low || args.length > high) throw new ToolError(t('Wrong number of arguments for {name}.', { name }));
        const result = fn(...(degrees && trigIn.has(name) ? [(args[0] * Math.PI) / 180] : args));
        return degrees && trigOut.has(name) ? (result * 180) / Math.PI : result;
      }
      if (variables.has(token.id)) return variables.get(token.id);
      if (CONSTANTS.has(name)) return CONSTANTS.get(name);
      throw new ToolError(t('Unknown name: {name}', { name: token.id }));
    }
    throw fail();
  }

  if (!tokens.length) throw new ToolError(t('Enter an expression.'));
  const value = expression();
  if (pos !== tokens.length) throw fail();
  if (Number.isNaN(value)) throw new ToolError(t('The result is not a real number.'));
  if (!Number.isFinite(value)) throw new ToolError(t('Division by zero, or a result too large to calculate.'));
  return value;
}

function calculate(input, o) {
  const rows = String(input).split(/\r?\n/).map((l) => l.replace(/(#|\/\/).*$/, '').trim());
  if (!rows.some(Boolean)) throw new ToolError(t('Enter an expression.'));
  if (rows.length > 2000) throw new ToolError(t('That list is too long.'));
  const variables = new Map();
  const out = [];
  for (const row of rows) {
    if (!row) continue;
    const assign = /^([\p{L}_][\p{L}\p{N}_]*)\s*=\s*(.*)$/u.exec(row);
    const value = evaluate(assign ? assign[2] : row, variables, o.angle === 'deg');
    variables.set('ans', value);
    if (assign) variables.set(assign[1], value);
    out.push(`${assign ? `${assign[1]} = ` : o.show ? `${row} = ` : ''}${plain(value)}`);
  }
  return out.join('\n');
}

// ---- number theory ---------------------------------------------------------

const absBig = (a) => (a < 0n ? -a : a);
const gcdBig = (a, b) => { a = absBig(a); b = absBig(b); while (b) [a, b] = [b, a % b]; return a; };

function modPow(base, exponent, modulus) {
  let result = 1n;
  base %= modulus;
  while (exponent > 0n) {
    if (exponent & 1n) result = (result * base) % modulus;
    base = (base * base) % modulus;
    exponent >>= 1n;
  }
  return result;
}

/** Miller-Rabin; with these bases it is exact below 3.3 × 10^24. */
export function isPrime(n) {
  const bases = [2n, 3n, 5n, 7n, 11n, 13n, 17n, 19n, 23n, 29n, 31n, 37n, 41n];
  if (n < 2n) return false;
  for (const p of bases) if (n % p === 0n) return n === p;
  let d = n - 1n;
  let r = 0;
  while (!(d & 1n)) { d >>= 1n; r++; }
  return bases.every((a) => {
    let x = modPow(a, d, n);
    if (x === 1n || x === n - 1n) return true;
    for (let i = 1; i < r; i++) {
      x = (x * x) % n;
      if (x === n - 1n) return true;
    }
    return false;
  });
}

function factorize(n) {
  const factors = [];
  for (const p of [2, 3]) while (n % p === 0) { factors.push(p); n /= p; }
  for (let p = 5, step = 2; p * p <= n; p += step, step = 6 - step) while (n % p === 0) { factors.push(p); n /= p; }
  if (n > 1) factors.push(n);
  return factors;
}

// ---- numbers in words ------------------------------------------------------

const ONES = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'];
const TENS = ['', '', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'];
const SCALES = ['', 'thousand', 'million', 'billion', 'trillion', 'quadrillion', 'quintillion', 'sextillion', 'septillion', 'octillion', 'nonillion', 'decillion'];

function under1000(n, and) {
  const parts = [];
  if (n >= 100) parts.push(`${ONES[Math.floor(n / 100)]} hundred`);
  const rest = n % 100;
  if (rest) {
    if (and && n >= 100) parts.push('and');
    parts.push(rest < 20 ? ONES[rest] : `${TENS[Math.floor(rest / 10)]}${rest % 10 ? `-${ONES[rest % 10]}` : ''}`);
  }
  return parts.join(' ');
}

export function integerWords(n, and = false) {
  if (n === 0n) return 'zero';
  if (n < 0n) return `minus ${integerWords(-n, and)}`;
  if (n >= 1000n ** BigInt(SCALES.length)) throw new ToolError(t('That number is too large to spell out.'));
  const groups = [];
  for (let i = 0; n > 0n; i++, n /= 1000n) {
    const g = Number(n % 1000n);
    if (!g) continue;
    let words = under1000(g, and);
    groups.unshift({ words: SCALES[i] ? `${words} ${SCALES[i]}` : words, i, g });
  }
  return groups.map((x, k) => (and && k > 0 && x.i === 0 && x.g < 100 ? `and ${x.words}` : x.words)).join(' ');
}

const ordinalWords = (s) => s.replace(/[a-z]+$/, (last) => ({ one: 'first', two: 'second', three: 'third', five: 'fifth', eight: 'eighth', nine: 'ninth', twelve: 'twelfth' }[last] || (last.endsWith('y') ? `${last.slice(0, -1)}ieth` : `${last}th`)));

const CURRENCY_WORDS = { USD: ['dollar', 'dollars', 'cent', 'cents'], EUR: ['euro', 'euros', 'cent', 'cents'], GBP: ['pound', 'pounds', 'penny', 'pence'] };

function numberToWords(input, o) {
  const m = /^([+-]?)(\d*)(?:\.(\d+))?$/.exec(input.trim().replace(/[,_\s]/g, ''));
  if (!m || !(m[2] || m[3])) throw new ToolError(input.trim() ? t('That is not a number: {value}', { value: input.trim().slice(0, 60) }) : t('Enter a number.'));
  const [, sign, whole = '', fraction = ''] = m;
  if (whole.length > 36 || fraction.length > 100) throw new ToolError(t('That number is too large to spell out.'));
  let n = BigInt(whole || '0');
  const minus = sign === '-' && (n > 0n || /[1-9]/.test(fraction)) ? 'minus ' : '';
  let out;
  if (o.style === 'currency') {
    let cents = Number(`${fraction}00`.slice(0, 2)) + (fraction[2] >= '5' ? 1 : 0);
    if (cents === 100) { n += 1n; cents = 0; }
    const [one, many, small, smalls] = CURRENCY_WORDS[o.currency];
    out = `${minus}${integerWords(n, o.and)} ${n === 1n ? one : many} and ${integerWords(BigInt(cents))} ${cents === 1 ? small : smalls}`;
  } else if (o.style === 'ordinal') {
    if (fraction || sign === '-') throw new ToolError(t('Ordinals need a whole number that is not negative.'));
    out = ordinalWords(integerWords(n, o.and));
  } else {
    out = `${minus}${integerWords(n, o.and)}${fraction ? ` point ${[...fraction].map((d) => ONES[+d]).join(' ')}` : ''}`;
  }
  return o.casing === 'upper' ? out.toUpperCase() : o.casing === 'sentence' ? out.charAt(0).toUpperCase() + out.slice(1) : o.casing === 'title' ? out.replace(/\b[a-z]/g, (c) => c.toUpperCase()) : out;
}

// ---- finance ---------------------------------------------------------------

export function payment(principal, rate, periods) {
  return rate ? (principal * rate) / (1 - (1 + rate) ** -periods) : principal / periods;
}

export function schedule(principal, annualPercent, periods, perYear = 12, extra = 0) {
  const rate = annualPercent / 100 / perYear;
  const base = payment(principal, rate, periods);
  if (!Number.isFinite(base)) throw new ToolError(t('The result is too large to calculate.'));
  const rows = [];
  let balance = principal;
  for (let i = 1; i <= periods && balance > 0.005; i++) {
    const interest = balance * rate;
    let capital = Math.min(balance, base - interest + extra);
    if (i === periods) capital = balance;
    balance = Math.max(0, balance - capital);
    rows.push({ i, payment: capital + interest, capital, interest, balance });
  }
  return { base, rows, interest: rows.reduce((s, r) => s + r.interest, 0) };
}

const years = int('years', msg('Term in years'), 30, { max: 100 });
const months = int('months', msg('Extra months'), 0, { max: 11 });
const perYear = select('frequency', msg('Payments per year'), [['12', '12'], ['26', '26'], ['52', '52'], ['4', '4'], ['1', '1']], '12');

function termPeriods(o) {
  const n = Math.round((o.years + o.months / 12) * Number(o.frequency || 12));
  positive(n, t('Term in years'));
  return n;
}

// ---- statistics ------------------------------------------------------------

/** Linear interpolation between closest ranks (the usual spreadsheet method). */
export function percentile(sorted, p) {
  const at = ((sorted.length - 1) * p) / 100;
  const low = Math.floor(at);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (at - low);
}

function describe(input, o) {
  const values = numberList(input, o.thousands);
  const sorted = [...values].sort((a, b) => a - b);
  const n = values.length;
  const sum = values.reduce((a, b) => a + b, 0);
  const mean = sum / n;
  const squares = values.reduce((a, b) => a + (b - mean) ** 2, 0);
  const counts = new Map();
  for (const v of values) counts.set(v, (counts.get(v) || 0) + 1);
  const top = Math.max(...counts.values());
  const modes = top > 1 ? [...counts].filter(([, c]) => c === top).map(([v]) => v) : [];
  const show = (v) => num(v, o.decimals);
  return report([
    [t('Count'), num(n)], [t('Sum'), show(sum)], [t('Mean'), show(mean)], [t('Median'), show(percentile(sorted, 50))],
    [t('Mode'), modes.length ? modes.slice(0, 10).map(show).join('; ') : t('None')],
    [t('Minimum'), show(sorted[0])], [t('Maximum'), show(sorted[n - 1])], [t('Range'), show(sorted[n - 1] - sorted[0])],
    n > 1 && [t('Standard deviation (sample)'), show(Math.sqrt(squares / (n - 1)))],
    [t('Standard deviation (population)'), show(Math.sqrt(squares / n))],
    n > 1 && [t('Variance (sample)'), show(squares / (n - 1))],
    [t('Variance (population)'), show(squares / n)],
    sorted[0] > 0 && [t('Geometric mean'), show(Math.exp(values.reduce((a, b) => a + Math.log(b), 0) / n))],
    [t('First quartile'), show(percentile(sorted, 25))], [t('Third quartile'), show(percentile(sorted, 75))],
    [t('Interquartile range'), show(percentile(sorted, 75) - percentile(sorted, 25))],
    [t('Percentile {p}', { p: o.p }), show(percentile(sorted, o.p))],
  ]);
}

function toFraction(x, maxDenominator) {
  // Continued fractions, stopping before the denominator grows past the limit.
  let [h0, h1, k0, k1] = [0, 1, 1, 0];
  let v = Math.abs(x);
  for (let i = 0; i < 64; i++) {
    const a = Math.floor(v);
    const h2 = a * h1 + h0;
    const k2 = a * k1 + k0;
    if (k2 > maxDenominator) break;
    [h0, h1, k0, k1] = [h1, h2, k1, k2];
    if (Math.abs(h1 / k1 - Math.abs(x)) <= Math.abs(x) * 1e-12 || v === a) break;
    v = 1 / (v - a);
  }
  return [Math.sign(x) < 0 ? -h1 : h1, k1];
}

// ---- the tools -------------------------------------------------------------

const conv = (input, out, opts = {}) => ({ in: input, out, opts });

export default [
  converter('length-converter', msg('Length Converter'), msg('Convert between metric, imperial, nautical and astronomical units of length.'), ['meters', 'feet', 'inches', 'miles', 'km', 'cm'], LENGTH, 'km', 'mi', conv('100', '62.13711922 mi')),
  converter('weight-converter', msg('Weight & Mass Converter'), msg('Convert kilograms, pounds, ounces, stones, tonnes and more.'), ['kg to lbs', 'grams', 'mass'], MASS, 'kg', 'lb', conv('10', '22.04622622 lb')),
  converter('temperature-converter', msg('Temperature Converter'), msg('Convert between Celsius, Fahrenheit, Kelvin and Rankine.'), ['celsius to fahrenheit', 'kelvin'], TEMPERATURE, '°C', '°F', conv('100', '212 °F')),
  converter('area-converter', msg('Area Converter'), msg('Convert square meters, square feet, acres, hectares and more.'), ['square feet', 'acre', 'hectare'], AREA, 'acre', 'm²', conv('1', '4046.856422 m²')),
  converter('volume-converter', msg('Volume Converter'), msg('Convert liters, US and imperial gallons, cups, fluid ounces, cubic units and barrels.'), ['liters to gallons', 'ml'], VOLUME, 'US gal', 'L', conv('1', '3.785411784 L')),
  converter('speed-converter', msg('Speed Converter'), msg('Convert km/h, mph, knots, meters per second and Mach.'), ['velocity', 'kph to mph', 'knots'], SPEED, 'mph', 'km/h', conv('60', '96.56064 km/h')),
  converter('pressure-converter', msg('Pressure Converter'), msg('Convert pascals, bar, psi, atmospheres, Torr and inches of mercury.'), ['psi to bar', 'kpa'], PRESSURE, 'bar', 'psi', conv('1', '14.50377377 psi')),
  converter('energy-converter', msg('Energy Converter'), msg('Convert joules, calories, watt-hours, BTU, electronvolts and therms.'), ['kwh', 'kcal to kj'], ENERGY, 'kcal', 'kJ', conv('1', '4.184 kJ')),
  converter('power-converter', msg('Power Converter'), msg('Convert watts, kilowatts, horsepower and BTU per hour.'), ['hp to kw', 'horsepower'], POWER, 'hp', 'kW', conv('100', '74.56998716 kW')),
  converter('angle-converter', msg('Angle Converter'), msg('Convert degrees, radians, gradians, arcminutes, arcseconds and turns.'), ['deg to rad'], ANGLE, 'deg', 'rad', conv('180', '3.141592654 rad')),
  converter('data-size-converter', msg('Data Size Converter'), msg('Convert bytes and bits between SI units (MB, GB) and binary units (MiB, GiB).'), ['bytes', 'gib to gb', 'iec', 'storage'], DATA, 'GiB', 'GB', conv('1', '1.073741824 GB')),
  converter('bandwidth-converter', msg('Bandwidth Converter'), msg('Convert network speeds between bits per second and bytes per second.'), ['data rate', 'mbps', 'mb/s'], RATE, 'Mbit/s', 'MB/s', conv('100', '12.5 MB/s')),
  converter('frequency-converter', msg('Frequency Converter'), msg('Convert hertz, kilohertz, megahertz, gigahertz, RPM and beats per minute.'), ['hz', 'rpm', 'bpm'], FREQUENCY, 'rpm', 'Hz', conv('120', '2 Hz')),
  converter('fuel-economy-converter', msg('Fuel Economy Converter'), msg('Convert between L/100 km, km per liter and US or UK miles per gallon.'), ['mpg', 'consumption'], FUEL, 'mpg (US)', 'L/100km', conv('30', '7.840486111 L/100km')),
  converter('cooking-converter', msg('Cooking Measure Converter'), msg('Convert kitchen volumes: cups, tablespoons, teaspoons, fluid ounces and milliliters.'), ['recipe', 'cups to ml'], COOKING, 'US cup', 'mL', conv('2', '473.176473 mL')),
  converter('time-unit-converter', msg('Time Unit Converter'), msg('Convert between nanoseconds, seconds, minutes, hours, days, weeks and years.'), ['seconds to hours', 'days'], TIME_UNITS, 'h', 's', conv('2', '7200 Seconds')),
  converter('force-converter', msg('Force Converter'), msg('Convert newtons, pounds-force, kilograms-force and dynes.'), ['newton', 'lbf'], FORCE, 'lbf', 'N', conv('1', '4.448221615 N')),
  converter('torque-converter', msg('Torque Converter'), msg('Convert newton meters, pound-feet, pound-inches and kilogram-force meters.'), ['nm to ft lbs'], TORQUE, 'lbf·ft', 'N·m', conv('100', '135.5817948 N·m')),
  converter('density-converter', msg('Density Converter'), msg('Convert kilograms per cubic meter, grams per cubic centimeter and pounds per cubic foot.'), ['specific gravity'], DENSITY, 'g/cm³', 'kg/m³', conv('1', '1000 kg/m³')),
  converter('acceleration-converter', msg('Acceleration Converter'), msg('Convert meters per second squared, standard gravity and feet per second squared.'), ['g-force'], ACCELERATION, 'g', 'm/s²', conv('1', '9.80665 m/s²')),
  form('cooking-weight-converter', msg('Cups to Grams Converter'), msg('Convert kitchen volumes to approximate weights for common ingredients.'), ['baking', 'ml to grams', 'flour', 'sugar'],
    [number('amount', msg('Amount'), 1), select('unit', msg('Unit'), Object.keys(COOKING), 'US cup'), select('ingredient', msg('Ingredient'), GRAMS_PER_ML.map(([id, label]) => [id, label]), 'flour')],
    (o) => {
      const [, label, density] = GRAMS_PER_ML.find(([id]) => id === o.ingredient);
      const grams = o.amount * COOKING[o.unit] * density;
      return [[t('Ingredient'), t(label)], [t('Weight'), `${num(grams, 1)} g (${num(grams / 28.349523125, 2)} oz)`], t('Weights are approximate and depend on how the ingredient is measured.')];
    }, /125\.2 g/),
  {
    id: 'data-transfer-time', name: msg('Download Time Calculator'), cat: 'calc', in: 'none',
    desc: msg('Estimate how long a file takes to download or upload at a given connection speed.'),
    tags: ['transfer time', 'upload', 'bandwidth'],
    opts: [
      number('size', msg('File size'), 4), select('sizeUnit', msg('Size unit'), ['kB', 'MB', 'GB', 'TB', 'KiB', 'MiB', 'GiB', 'TiB'], 'GB'),
      number('speed', msg('Connection speed'), 100), select('speedUnit', msg('Speed unit'), Object.keys(RATE), 'Mbit/s'),
      int('overhead', msg('Protocol overhead (%)'), 0, { max: 90 }),
    ],
    run(_, o) {
      const seconds = (o.size * DATA[o.sizeUnit] * 8) / (positive(o.speed, t('Connection speed')) * RATE[o.speedUnit] * (1 - o.overhead / 100));
      const total = Math.round(seconds);
      const clock = `${Math.floor(total / 86400) ? `${Math.floor(total / 86400)}d ` : ''}${Math.floor((total % 86400) / 3600)}h ${Math.floor((total % 3600) / 60)}m ${total % 60}s`;
      return report([[t('Time'), clock], [t('Seconds'), num(seconds, 2)]]);
    },
    example: { out: 'Time: 0h 5m 20s\nSeconds: 320' },
  },

  // Math
  {
    id: 'calculator', name: msg('Expression Calculator'), cat: 'calc', eachLine: false,
    desc: msg('Evaluate math expressions line by line, with functions, constants, percentages and variables.'),
    tags: ['math', 'scientific calculator', 'evaluate', 'formula'],
    placeholder: msg('One expression per line, for example 2 * (3 + 4)'),
    opts: [select('angle', msg('Angle unit'), [['rad', msg('Radians')], ['deg', msg('Degrees')]]), bool('show', msg('Show the expression'))],
    run: calculate,
    example: { in: 'price = 80\nprice * 15%\n2^10 + sqrt(144)', out: 'price = 80\n12\n1036' },
  },
  form('percentage-calculator', msg('Percentage Calculator'), msg('Answer common percentage questions: percent of, what percent, change, increase and reverse.'), ['percent', 'percent change', 'increase', 'difference'],
    [select('mode', msg('Question'), [['of', msg('What is X% of Y?')], ['is', msg('X is what percent of Y?')], ['change', msg('Percent change from X to Y')], ['add', msg('Y increased by X%')], ['subtract', msg('Y decreased by X%')], ['reverse', msg('Y is X% of what?')], ['difference', msg('Percent difference between X and Y')]]),
      number('x', 'X', 15, { min: -1e15 }), number('y', 'Y', 80, { min: -1e15 })],
    (o) => {
      const { x, y } = o;
      const nonzero = (v) => { if (!v) throw new ToolError(t('Division by zero, or a result too large to calculate.')); return v; };
      const value = { of: () => (x / 100) * y, is: () => (x / nonzero(y)) * 100, change: () => ((y - x) / Math.abs(nonzero(x))) * 100, add: () => y * (1 + x / 100), subtract: () => y * (1 - x / 100), reverse: () => (y / nonzero(x)) * 100, difference: () => (Math.abs(x - y) / nonzero(Math.abs(x + y) / 2)) * 100 }[o.mode]();
      return [[t('Result'), `${num(value)}${['is', 'change', 'difference'].includes(o.mode) ? '%' : ''}`]];
    }, /Result: 12$/),
  form('tip-calculator', msg('Tip Calculator'), msg('Work out the tip and split a bill between people.'), ['restaurant', 'split bill', 'gratuity'],
    [number('bill', msg('Bill amount'), 86.4), number('tip', msg('Tip (%)'), 18, { max: 1000 }), int('people', msg('People'), 3, { min: 1, max: 10000 }), bool('roundUp', msg('Round each share up'))],
    (o) => {
      const tip = (o.bill * o.tip) / 100;
      const share = (o.bill + tip) / o.people;
      const each = o.roundUp ? Math.ceil(share - 1e-9) : share;
      return [[t('Tip'), money(o.roundUp ? each * o.people - o.bill : tip)], [t('Total'), money(o.roundUp ? each * o.people : o.bill + tip)], [t('Each person pays'), money(each)]];
    }, /Each person pays: 33\.98/),
  form('discount-calculator', msg('Discount Calculator'), msg('Find the sale price after one or two discounts, with optional tax.'), ['sale price', 'percent off'],
    [number('price', msg('Original price'), 120), number('first', msg('Discount (%)'), 25, { max: 100 }), number('second', msg('Extra discount (%)'), 0, { max: 100 }), number('tax', msg('Tax rate (%)'), 0, { max: 1000 })],
    (o) => {
      const sale = o.price * (1 - o.first / 100) * (1 - o.second / 100);
      return [[t('Sale price'), money(sale)], [t('You save'), money(o.price - sale)], o.price > 0 && [t('Total discount'), `${num((1 - sale / o.price) * 100, 2)}%`], o.tax > 0 && [t('Price with tax'), money(sale * (1 + o.tax / 100))]];
    }, /Sale price: 90\.00\nYou save: 30\.00/),
  form('sales-tax-calculator', msg('Sales Tax & VAT Calculator'), msg('Add sales tax or VAT to a price, or remove it from a total.'), ['vat', 'gst', 'tax inclusive'],
    [number('amount', msg('Amount'), 100), number('rate', msg('Tax rate (%)'), 20, { max: 1000 }), select('direction', msg('The amount'), [['add', msg('Excludes tax')], ['remove', msg('Includes tax')]])],
    (o) => {
      const net = o.direction === 'add' ? o.amount : o.amount / (1 + o.rate / 100);
      const gross = o.direction === 'add' ? o.amount * (1 + o.rate / 100) : o.amount;
      return [[t('Net amount'), money(net)], [t('Tax'), money(gross - net)], [t('Gross amount'), money(gross)]];
    }, /Tax: 20\.00\nGross amount: 120\.00/),
  form('loan-calculator', msg('Loan Payment Calculator'), msg('Calculate the regular payment, total interest and total cost of a fixed-rate loan.'), ['car loan', 'emi', 'repayment'],
    [number('principal', msg('Loan amount'), 20000), number('rate', msg('Yearly interest rate (%)'), 7, { max: 1000 }), { ...years, default: 5 }, months, perYear],
    (o) => {
      const n = termPeriods(o);
      const s = schedule(positive(o.principal, t('Loan amount')), o.rate, n, Number(o.frequency));
      return [[t('Regular payment'), money(s.base)], [t('Number of payments'), num(n)], [t('Total interest'), money(s.interest)], [t('Total paid'), money(o.principal + s.interest)]];
    }, /Regular payment: 396\.02\nNumber of payments: 60/),
  form('mortgage-calculator', msg('Mortgage Calculator'), msg('Estimate a monthly mortgage payment with down payment, taxes, insurance and extra payments.'), ['home loan', 'house', 'payoff'],
    [number('price', msg('Home price'), 400000), number('down', msg('Down payment'), 80000), number('rate', msg('Yearly interest rate (%)'), 6.5, { max: 1000 }), years, months,
      number('propertyTax', msg('Yearly property tax'), 4800), number('insurance', msg('Yearly home insurance'), 1500), number('fees', msg('Monthly association fees'), 0), number('extra', msg('Extra monthly payment'), 0)],
    (o) => {
      const principal = o.price - o.down;
      positive(principal, t('Loan amount'));
      const n = termPeriods({ ...o, frequency: '12' });
      const normal = schedule(principal, o.rate, n);
      const fast = o.extra > 0 ? schedule(principal, o.rate, n, 12, o.extra) : null;
      const carrying = (o.propertyTax + o.insurance) / 12 + o.fees;
      return [
        [t('Loan amount'), money(principal)], [t('Principal and interest per month'), money(normal.base)], carrying > 0 && [t('Total monthly payment'), money(normal.base + carrying)],
        [t('Total interest'), money(normal.interest)],
        fast && '', fast && [t('Months to pay off with extra payments'), num(fast.rows.length)], fast && [t('Months saved'), num(normal.rows.length - fast.rows.length)], fast && [t('Interest saved'), money(normal.interest - fast.interest)],
      ].map((r) => r ?? false);
    }, /Principal and interest per month: 2,022\.62/),
  form('amortization-schedule', msg('Amortization Schedule'), msg('Produce a payment-by-payment or yearly loan schedule as CSV.'), ['loan table', 'mortgage schedule', 'csv'],
    [number('principal', msg('Loan amount'), 200000), number('rate', msg('Yearly interest rate (%)'), 6, { max: 1000 }), years, months, perYear, number('extra', msg('Extra payment each period'), 0), select('group', msg('Rows'), [['period', msg('Every payment')], ['year', msg('Yearly totals')]])],
    (o) => {
      const per = Number(o.frequency);
      let { rows } = schedule(positive(o.principal, t('Loan amount')), o.rate, termPeriods(o), per, o.extra);
      if (o.group === 'year') {
        const totals = [];
        for (const r of rows) {
          const y = Math.ceil(r.i / per);
          const row = totals[y - 1] || (totals[y - 1] = { i: y, payment: 0, capital: 0, interest: 0, balance: 0 });
          row.payment += r.payment; row.capital += r.capital; row.interest += r.interest; row.balance = r.balance;
        }
        rows = totals;
      }
      return `${o.group},payment,principal,interest,balance\n${rows.map((r) => [r.i, r.payment, r.capital, r.interest, r.balance].map((v, k) => (k ? v.toFixed(2) : v)).join(',')).join('\n')}`;
    }, /^period,payment,principal,interest,balance\n1,1199\.10,199\.10,1000\.00,199800\.90\n/),
  form('compound-interest-calculator', msg('Compound Interest Calculator'), msg('See how savings grow with compound interest and regular contributions.'), ['investment growth', 'apy', 'future value'],
    [number('principal', msg('Starting amount'), 1000), number('rate', msg('Yearly interest rate (%)'), 5, { min: -99, max: 1000 }), number('years', msg('Years'), 10, { max: 200 }),
      select('compounds', msg('Compounding'), [['365', msg('Daily')], ['12', msg('Monthly')], ['4', msg('Quarterly')], ['2', msg('Twice a year')], ['1', msg('Yearly')]], '12'),
      number('monthly', msg('Monthly contribution'), 0), bool('table', msg('Show each year'))],
    (o) => {
      const k = Number(o.compounds);
      const apy = (1 + o.rate / 100 / k) ** k - 1;
      const monthlyRate = (1 + apy) ** (1 / 12) - 1;
      // Contributions arrive at the end of each month.
      const at = (y) => {
        const m = Math.round(y * 12);
        const growth = (1 + apy) ** y;
        return o.principal * growth + o.monthly * (monthlyRate ? ((1 + monthlyRate) ** m - 1) / monthlyRate : m);
      };
      const final = at(o.years);
      const paid = o.principal + o.monthly * Math.round(o.years * 12);
      return [[t('Final balance'), money(final)], [t('Total contributions'), money(paid)], [t('Interest earned'), money(final - paid)], [t('Effective yearly rate'), `${num(apy * 100, 4)}%`],
        o.rate > 0 && [t('Years to double'), num(Math.log(2) / Math.log(1 + apy), 1)],
        o.table && '', ...(o.table ? Array.from({ length: Math.floor(o.years) }, (_, i) => [t('Year {year}', { year: i + 1 }), money(at(i + 1))]) : [])];
    }, /Final balance: 1,647\.01/),
  form('simple-interest-calculator', msg('Simple Interest Calculator'), msg('Calculate simple interest and the final amount.'), ['interest'],
    [number('principal', msg('Starting amount'), 5000), number('rate', msg('Yearly interest rate (%)'), 4, { max: 1000 }), number('years', msg('Years'), 3, { max: 1000 })],
    (o) => { const interest = (o.principal * o.rate * o.years) / 100; return [[t('Interest earned'), money(interest)], [t('Final balance'), money(o.principal + interest)]]; }, /Interest earned: 600\.00/),
  form('savings-goal-calculator', msg('Savings Goal Calculator'), msg('Find the monthly deposit needed to reach a savings target by a set time.'), ['target', 'how much to save'],
    [number('goal', msg('Goal amount'), 10000), number('current', msg('Already saved'), 1000), number('rate', msg('Yearly interest rate (%)'), 4, { max: 1000 }), int('months', msg('Months'), 24, { min: 1, max: 2400 })],
    (o) => {
      const r = o.rate / 1200;
      const growth = (1 + r) ** o.months;
      const need = Math.max(0, (o.goal - o.current * growth) / (r ? (growth - 1) / r : o.months));
      return [[t('Monthly deposit needed'), money(need)], [t('Total contributions'), money(o.current + need * o.months)], need > 0 && [t('Interest earned'), money(o.goal - o.current - need * o.months)]];
    }, /Monthly deposit needed: 357\.\d\d/),
  form('inflation-calculator', msg('Inflation Calculator'), msg('Show how a steady inflation rate changes prices and buying power over time.'), ['purchasing power', 'future cost'],
    [number('amount', msg('Amount'), 1000), number('rate', msg('Yearly inflation rate (%)'), 3, { min: -99, max: 1000 }), number('years', msg('Years'), 10, { max: 500 })],
    (o) => { const f = (1 + o.rate / 100) ** o.years; return [[t('Future cost of the same goods'), money(o.amount * f)], [t('Buying power of the amount then'), money(o.amount / f)]]; }, /Future cost of the same goods: 1,343\.92/),
  {
    id: 'unit-price-calculator', name: msg('Unit Price Comparison'), cat: 'calc', eachLine: false,
    desc: msg('Compare deals by price per unit, one item per line: name, price, quantity.'),
    tags: ['best value', 'price per', 'shopping'],
    placeholder: msg('One item per line: name, price, quantity'),
    opts: [int('per', msg('Price per this many units'), 1, { min: 1, max: 1000000 })],
    run(input, o) {
      const items = input.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
        const parts = line.split(/\s*[,;|\t]\s*/);
        if (parts.length < 2) throw new ToolError(t('Each line needs a price and a quantity: {line}', { line }));
        const [price, quantity] = parts.slice(-2).map(parseNumber);
        positive(quantity, t('Quantity'));
        return { name: parts.slice(0, -2).join(', ') || line, unit: (price / quantity) * o.per };
      });
      if (!items.length) throw new ToolError(t('Enter some text first.'));
      items.sort((a, b) => a.unit - b.unit);
      return items.map((x, i) => `${i + 1}. ${x.name}: ${num(x.unit, 4)}${i && items[0].unit > 0 ? ` (+${num((x.unit / items[0].unit - 1) * 100, 1)}%)` : ''}`).join('\n');
    },
    example: { in: 'Small, 3, 250\nLarge, 5, 500', opts: { per: 100 }, out: '1. Large: 1\n2. Small: 1.2 (+20%)' },
  },
  form('bmi-calculator', msg('BMI Calculator'), msg('Calculate body mass index and the weight range for the standard adult categories.'), ['body mass index', 'health'],
    [select('system', msg('Units'), [['metric', 'cm, kg'], ['imperial', 'in, lb']]), number('height', msg('Height'), 175, { max: 300 }), number('weight', msg('Weight'), 70, { max: 2000 })],
    (o) => {
      const m = positive(o.height, t('Height')) * (o.system === 'metric' ? 0.01 : 0.0254);
      const k = o.system === 'metric' ? 1 : 0.45359237;
      const bmi = (positive(o.weight, t('Weight')) * k) / (m * m);
      const label = bmi < 18.5 ? t('Underweight') : bmi < 25 ? t('Healthy range') : bmi < 30 ? t('Overweight') : t('Obese range');
      return [['BMI', num(bmi, 1)], [t('Category'), label], [t('Weight for a BMI of 18.5 to 24.9'), `${num((18.5 * m * m) / k, 1)} – ${num((24.9 * m * m) / k, 1)} ${o.system === 'metric' ? 'kg' : 'lb'}`], t('BMI is a rough screening number for adults, not a diagnosis.')];
    }, /BMI: 22\.9\nCategory: Healthy range/),
  {
    id: 'list-statistics', name: msg('Statistics Calculator'), cat: 'calc', eachLine: false,
    desc: msg('Get mean, median, mode, standard deviation, quartiles and percentiles for a list of numbers.'),
    tags: ['average', 'stdev', 'variance', 'percentile'],
    placeholder: msg('Numbers separated by spaces, commas or lines'),
    opts: [number('p', msg('Percentile to report'), 90, { max: 100 }), int('decimals', msg('Decimal places'), 4, { max: 15 }), bool('thousands', msg('Commas are thousands separators'))],
    run: describe,
    example: { in: '2 4 4 4 5 5 7 9', match: /Mean: 5\nMedian: 4\.5\nMode: 4\n[\s\S]*Standard deviation \(population\): 2\n/ },
  },
  {
    id: 'sum-numbers', name: msg('Sum a Column'), cat: 'calc', eachLine: false,
    desc: msg('Add up numbers from lines, a spreadsheet column or text with currency symbols.'),
    tags: ['add up', 'total', 'column', 'average'],
    opts: [
      select('delimiter', msg('Column separator'), [['none', msg('None: add every number')], ['tab', msg('Tab')], ['comma', msg('Comma')], ['semicolon', msg('Semicolon')], ['pipe', msg('Bar')], ['space', msg('Space')]]),
      int('column', msg('Column number'), 1, { min: 1, max: 1000 }),
      select('format', msg('Output format'), [['report', msg('Report')], ['sum', msg('Sum only')]]),
    ],
    run(input, o) {
      const found = [];
      let skipped = 0;
      const grab = (s) => (String(s).match(/(?:(?<![\w.])-)?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?(e[+-]?\d+)?|(?<![\w.])-?\.\d+/gi) || []).map((x) => Number(x.replace(/,/g, '')));
      if (o.delimiter === 'none') found.push(...grab(input));
      else {
        const sep = { tab: /\t/, comma: /,/, semicolon: /;/, pipe: /\|/, space: /\s+/ }[o.delimiter];
        for (const line of input.split(/\r?\n/)) {
          if (!line.trim()) continue;
          const cell = line.trim().split(sep)[o.column - 1] ?? '';
          const clean = cell.trim().replace(/^"|"$/g, '').replace(/[$€£¥%\s]/g, '');
          try { found.push(parseNumber(clean)); } catch { skipped++; }
        }
      }
      if (!found.length) throw new ToolError(t('No numbers were found.'));
      const sum = found.reduce((a, b) => a + b, 0);
      if (o.format === 'sum') return plain(sum);
      return report([[t('Sum'), num(sum)], [t('Count'), num(found.length)], [t('Mean'), num(sum / found.length)], skipped > 0 && [t('Lines skipped'), num(skipped)]]);
    },
    example: { in: 'apple\t$1,200.50\nbanana\t99.5\nname\tprice', opts: { delimiter: 'tab', column: 2 }, out: 'Sum: 1,300\nCount: 2\nMean: 650\nLines skipped: 1' },
  },
  {
    id: 'round-numbers', name: msg('Round Numbers'), cat: 'calc',
    desc: msg('Round every number in your text to a number of decimals or significant digits.'),
    tags: ['decimal places', 'floor', 'ceil', 'truncate'],
    opts: [
      select('mode', msg('Method'), [['round', msg('Nearest')], ['floor', msg('Down')], ['ceil', msg('Up')], ['trunc', msg('Toward zero')], ['significant', msg('Significant digits')]]),
      int('places', msg('Decimal places'), 2, { min: 0, max: 15 }),
      bool('pad', msg('Keep trailing zeros')),
    ],
    run(input, o) {
      if (!/\d/.test(input)) throw new ToolError(t('No numbers were found.'));
      return input.replace(/(?:(?<![\w.])-)?\d+(\.\d+)?/g, (s) => {
        const v = Number(s);
        if (!Number.isFinite(v)) return s;
        if (o.mode === 'significant') return String(Number(v.toPrecision(Math.max(1, o.places))));
        // Shifting through the exponent avoids 1.005 rounding to 1.00.
        const shift = (x, by) => { const [m, e = '0'] = String(x).split('e'); return Number(`${m}e${Number(e) + by}`); };
        const scaled = shift(v, o.places);
        const rounded = o.mode === 'round' ? Math.sign(scaled) * Math.round(Math.abs(scaled)) : Math[o.mode](scaled);
        const result = shift(rounded, -o.places);
        return o.pad ? result.toFixed(o.places) : String(result);
      });
    },
    example: { in: 'a 1.005 b -2.345 c 7', out: 'a 1.01 b -2.35 c 7' },
  },
  {
    id: 'number-formatter', name: msg('Number Formatter'), cat: 'calc',
    desc: msg('Format numbers with locale separators, as currency, percent, compact or scientific notation.'),
    tags: ['thousands separator', 'currency format', 'locale', 'scientific notation', 'intl'],
    opts: [
      select('style', msg('Style'), [['decimal', msg('Decimal')], ['currency', msg('Currency')], ['percent', msg('Percent')], ['compact', msg('Compact')], ['scientific', msg('Scientific')], ['engineering', msg('Engineering')]]),
      { id: 'locale', type: 'text', label: msg('Locale'), default: 'en-US', placeholder: 'de-DE' },
      { id: 'currency', type: 'text', label: msg('Currency code'), default: 'USD' },
      int('places', msg('Most decimal places'), 2, { max: 20 }),
    ],
    run(input, o) {
      const value = parseNumber(input);
      const config = { maximumFractionDigits: o.places, minimumFractionDigits: 0 };
      if (o.style === 'currency') Object.assign(config, { style: 'currency', currency: o.currency.trim().toUpperCase() });
      else if (o.style === 'percent') config.style = 'percent';
      else if (o.style !== 'decimal') config.notation = o.style;
      try {
        return new Intl.NumberFormat(o.locale.trim() || 'en-US', config).format(value);
      } catch {
        throw new ToolError(t('That locale or currency code is not recognised.'));
      }
    },
    example: { in: '1234567.891', out: '1,234,567.89' },
  },
  {
    id: 'gcd-lcm-calculator', name: msg('GCD & LCM Calculator'), cat: 'calc', eachLine: false,
    desc: msg('Find the greatest common divisor and least common multiple of whole numbers.'),
    tags: ['greatest common factor', 'hcf', 'multiple'],
    run(input) {
      const values = input.split(/[\s,;]+/).filter(Boolean).map((s) => bigInt(s, 200));
      if (values.length < 2 || values.length > 100) throw new ToolError(t('Enter from 2 to 100 whole numbers.'));
      const g = values.reduce(gcdBig);
      const l = values.reduce((a, b) => (a && b ? absBig((a / gcdBig(a, b)) * b) : 0n));
      return `GCD: ${g}\nLCM: ${l}`;
    },
    example: { in: '12, 18, 24', out: 'GCD: 6\nLCM: 72' },
  },
  {
    id: 'prime-checker', name: msg('Prime Number Checker'), cat: 'calc',
    desc: msg('Test whether a whole number is prime, including very large ones, and find the next prime.'),
    tags: ['primality', 'next prime'],
    run(input) {
      const n = bigInt(input, 300);
      const prime = isPrime(n);
      let next = n < 2n ? 2n : n + 1n;
      while (!isPrime(next)) next++;
      return report([[t('Number'), String(n)], [t('Result'), !prime ? t('Not prime') : n < 3317044064679887385961981n ? t('Prime') : t('Probably prime')], [t('Next prime'), String(next)]]);
    },
    example: { in: '97', out: 'Number: 97\nResult: Prime\nNext prime: 101' },
  },
  form('prime-list', msg('Prime Number List'), msg('List every prime number between two limits.'), ['sieve', 'generate primes'],
    [int('start', msg('From'), 1, { max: 10000000 }), int('end', msg('To'), 100, { max: 10000000 }), select('join', msg('Separator'), [['comma', msg('Comma')], ['line', msg('New line')]])],
    (o) => {
      const composite = new Uint8Array(o.end + 1);
      const out = [];
      for (let i = 2; i <= o.end; i++) {
        if (composite[i]) continue;
        if (i >= o.start) out.push(i);
        if (out.length > 100000) throw new ToolError(t('That list is too long.'));
        for (let j = i * i; j <= o.end; j += i) composite[j] = 1;
      }
      if (!out.length) throw new ToolError(t('There are no primes in that range.'));
      return out.join(o.join === 'line' ? '\n' : ', ');
    }, /^2, 3, 5, 7, 11[\s\S]*89, 97$/),
  {
    id: 'prime-factorization', name: msg('Prime Factorization'), cat: 'calc',
    desc: msg('Break a whole number into prime factors and count its divisors.'),
    tags: ['factors', 'divisors'],
    run(input) {
      const big = bigInt(input, 20);
      if (big < 2n || big > BigInt(Number.MAX_SAFE_INTEGER)) throw new ToolError(t('Enter a whole number from 2 to 9007199254740991.'));
      const factors = factorize(Number(big));
      const powers = new Map();
      for (const f of factors) powers.set(f, (powers.get(f) || 0) + 1);
      const divisors = [...powers.values()].reduce((a, b) => a * (b + 1), 1);
      return `${big} = ${[...powers].map(([p, k]) => (k > 1 ? `${p}^${k}` : p)).join(' × ')}\n${report([[t('Number of divisors'), num(divisors)]])}`;
    },
    example: { in: '360', out: '360 = 2^3 × 3^2 × 5\nNumber of divisors: 24' },
  },
  {
    id: 'factorial-calculator', name: msg('Factorial Calculator'), cat: 'calc',
    desc: msg('Calculate exact factorials of whole numbers up to 5,000.'),
    tags: ['n!', 'big integer'],
    run(input) {
      const n = Number(bigInt(input, 6));
      if (n < 0 || n > 5000) throw new ToolError(t('Enter a whole number from 0 to {max}.', { max: 5000 }));
      let r = 1n;
      for (let i = 2n; i <= BigInt(n); i++) r *= i;
      return String(r);
    },
    example: { in: '20', out: '2432902008176640000' },
  },
  form('combinations-calculator', msg('Combinations & Permutations Calculator'), msg('Count combinations and permutations exactly, with and without repetition.'), ['ncr', 'npr', 'probability', 'choose'],
    [int('n', msg('Items to choose from (n)'), 52, { max: 5000 }), int('r', msg('Items chosen (r)'), 5, { max: 5000 })],
    (o) => {
      const n = BigInt(o.n);
      const r = BigInt(o.r);
      const falling = (top, k) => { let v = 1n; for (let i = 0n; i < k; i++) v *= top - i; return v; };
      const choose = (a, k) => (k > a ? 0n : falling(a, k < a - k ? k : a - k) / falling(k < a - k ? k : a - k, k < a - k ? k : a - k));
      return [[t('Combinations'), String(choose(n, r))], [t('Permutations'), String(r > n ? 0n : falling(n, r))],
        [t('Combinations with repetition'), String(n ? choose(n + r - 1n, r) : r ? 0n : 1n)], [t('Permutations with repetition'), String(n ** r)]];
    }, /Combinations: 2598960\nPermutations: 311875200/),
  {
    id: 'fibonacci-calculator', name: msg('Fibonacci Calculator'), cat: 'calc',
    desc: msg('Get an exact Fibonacci number, or the sequence up to that position.'),
    tags: ['sequence'],
    opts: [bool('sequence', msg('List the whole sequence'))],
    run(input, o) {
      const n = Number(bigInt(input, 6));
      const max = o.sequence ? 2000 : 20000;
      if (n < 0 || n > max) throw new ToolError(t('Enter a whole number from 0 to {max}.', { max }));
      let [a, b] = [0n, 1n];
      const all = [];
      for (let i = 0; i < n; i++) { if (o.sequence) all.push(a); [a, b] = [b, a + b]; }
      return o.sequence ? [...all, a].join('\n') : String(a);
    },
    example: { in: '90', out: '2880067194370816120' },
  },
  {
    id: 'number-to-words', name: msg('Number to Words'), cat: 'calc',
    desc: msg('Spell out numbers in English as cardinals, ordinals or currency amounts.'),
    tags: ['spell number', 'check writing', 'ordinal'],
    opts: [
      select('style', msg('Style'), [['cardinal', msg('Cardinal')], ['ordinal', msg('Ordinal')], ['currency', msg('Currency')]]),
      select('currency', msg('Currency'), ['USD', 'EUR', 'GBP']),
      bool('and', msg('British style with "and"')),
      select('casing', msg('Letter case'), [['lower', msg('Lowercase')], ['sentence', msg('Sentence case')], ['title', msg('Title Case')], ['upper', msg('Uppercase')]]),
    ],
    run: numberToWords,
    example: { in: '1234567.05', out: 'one million two hundred thirty-four thousand five hundred sixty-seven point zero five' },
  },
  {
    id: 'fraction-converter', name: msg('Decimal & Fraction Converter'), cat: 'calc',
    desc: msg('Turn decimals into fractions and simplify fractions or mixed numbers.'),
    tags: ['simplify fraction', 'mixed number'],
    opts: [int('max', msg('Largest denominator'), 10000, { min: 1, max: 1000000000 })],
    run(input, o) {
      const m = /^\s*(-)?\s*(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)\s*$/.exec(input);
      let n;
      let d;
      if (m) {
        if (`${m[2] || ''}${m[3]}${m[4]}`.length > 45) throw new ToolError(t('At most {max} digits are supported.', { max: 45 }));
        d = BigInt(m[4]);
        if (!d) throw new ToolError(t('Division by zero, or a result too large to calculate.'));
        n = (BigInt(m[2] || 0) * d + BigInt(m[3])) * (m[1] ? -1n : 1n);
      } else {
        const value = parseNumber(input);
        if (Math.abs(value) > 1e12) throw new ToolError(t('The result is too large to calculate.'));
        [n, d] = toFraction(value, o.max).map(BigInt);
      }
      const g = gcdBig(n, d) || 1n;
      n /= g; d /= g;
      const whole = n / d;
      const rest = absBig(n % d);
      return report([[t('Fraction'), d === 1n ? String(n) : `${n}/${d}`], whole !== 0n && rest !== 0n && [t('Mixed number'), `${whole} ${rest}/${d}`], [t('Decimal'), plain(Number(n) / Number(d))]]);
    },
    example: { in: '1.375', out: 'Fraction: 11/8\nMixed number: 1 3/8\nDecimal: 1.375' },
  },
  form('proportion-calculator', msg('Proportion Calculator'), msg('Solve A is to B as C is to X (the rule of three), direct or inverse.'), ['rule of three', 'cross multiply', 'ratio'],
    [number('a', 'A', 3, { min: -1e15 }), number('b', 'B', 12, { min: -1e15 }), number('c', 'C', 5, { min: -1e15 }), bool('inverse', msg('Inverse proportion'))],
    (o) => {
      const divisor = o.inverse ? o.c : o.a;
      if (!divisor) throw new ToolError(t('Division by zero, or a result too large to calculate.'));
      return [['X', num(o.inverse ? (o.a * o.b) / o.c : (o.b * o.c) / o.a)]];
    }, /X: 20/),
  form('quadratic-solver', msg('Quadratic Equation Solver'), msg('Solve ax² + bx + c = 0, including complex roots, and find the vertex.'), ['roots', 'parabola', 'algebra'],
    [number('a', 'a', 1, { min: -1e12, max: 1e12 }), number('b', 'b', -3, { min: -1e12, max: 1e12 }), number('c', 'c', 2, { min: -1e12, max: 1e12 })],
    (o) => {
      const { a, b, c } = o;
      if (!a) throw new ToolError(t('a cannot be zero.'));
      const d = b * b - 4 * a * c;
      const roots = d >= 0
        ? (() => { const q = -(b + (Math.sign(b) || 1) * Math.sqrt(d)) / 2; return q ? [q / a, c / q] : [0, 0]; })().sort((x, y) => x - y).map((x) => num(x))
        : [-1, 1].map((s) => `${num(-b / (2 * a))} ${s < 0 ? '−' : '+'} ${num(Math.sqrt(-d) / Math.abs(2 * a))}i`);
      return [[t('Discriminant'), num(d)], ['x₁', roots[0]], ['x₂', roots[1]], [t('Vertex'), `(${num(-b / (2 * a))}, ${num(c - (b * b) / (4 * a))})`]];
    }, /x₁: 1\nx₂: 2/),
  form('right-triangle-calculator', msg('Right Triangle Calculator'), msg('Find the missing side, angles, area and perimeter of a right triangle.'), ['pythagorean theorem', 'hypotenuse'],
    [number('a', msg('Side a (0 = unknown)'), 3), number('b', msg('Side b (0 = unknown)'), 4), number('c', msg('Hypotenuse (0 = unknown)'), 0)],
    (o) => {
      let { a, b, c } = o;
      if ([a, b, c].filter((v) => v > 0).length !== 2) throw new ToolError(t('Enter exactly two sides and leave the third as 0.'));
      if (!c) c = Math.hypot(a, b);
      else if ((a || b) >= c) throw new ToolError(t('The hypotenuse must be the longest side.'));
      else if (!a) a = Math.sqrt(c * c - b * b);
      else b = Math.sqrt(c * c - a * a);
      return [[t('Side a'), num(a)], [t('Side b'), num(b)], [t('Hypotenuse'), num(c)], [t('Angle opposite a'), `${num((Math.asin(a / c) * 180) / Math.PI, 4)}°`], [t('Angle opposite b'), `${num((Math.asin(b / c) * 180) / Math.PI, 4)}°`], [t('Area'), num((a * b) / 2)], [t('Perimeter'), num(a + b + c)]];
    }, /Hypotenuse: 5\n/),
  form('circle-calculator', msg('Circle Calculator'), msg('Get radius, diameter, circumference and area from any one of them.'), ['circumference', 'area of a circle', 'pi'],
    [select('known', msg('Known value'), [['radius', msg('Radius')], ['diameter', msg('Diameter')], ['circumference', msg('Circumference')], ['area', msg('Area')]]), number('value', msg('Value'), 5)],
    (o) => {
      const r = { radius: o.value, diameter: o.value / 2, circumference: o.value / (2 * Math.PI), area: Math.sqrt(o.value / Math.PI) }[o.known];
      return [[t('Radius'), num(r)], [t('Diameter'), num(2 * r)], [t('Circumference'), num(2 * Math.PI * r)], [t('Area'), num(Math.PI * r * r)]];
    }, /Diameter: 10\nCircumference: 31\.415927/),
  {
    id: 'weighted-average', name: msg('Weighted Average Calculator'), cat: 'calc', eachLine: false,
    desc: msg('Calculate a weighted average or grade from lines of value and weight.'),
    tags: ['grade calculator', 'gpa', 'weights'],
    placeholder: msg('One per line: value, weight'),
    run(input) {
      const rows = input.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
        const parts = line.split(/\s*[,;|\t]\s*|\s+/);
        if (parts.length < 2) throw new ToolError(t('Each line needs a value and a weight: {line}', { line }));
        return parts.slice(-2).map((p) => parseNumber(p.replace(/%$/, '')));
      });
      if (!rows.length) throw new ToolError(t('Enter some numbers.'));
      const weight = rows.reduce((s, [, w]) => s + w, 0);
      positive(weight, t('Total weight'));
      return report([[t('Weighted average'), num(rows.reduce((s, [v, w]) => s + v * w, 0) / weight, 4)], [t('Total weight'), num(weight)], [t('Simple average'), num(rows.reduce((s, [v]) => s + v, 0) / rows.length, 4)]]);
    },
    example: { in: '90, 30\n80, 70', out: 'Weighted average: 83\nTotal weight: 100\nSimple average: 85' },
  },
];
