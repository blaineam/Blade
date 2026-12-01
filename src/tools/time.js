// Date and time: timestamps, time zones, calendar arithmetic, cron schedules, durations and timers.
import { t, msg, getLanguage } from '../core/i18n.js';
import { ToolError } from '../core/values.js';

// ---- helpers ---------------------------------------------------------------

const DAY = 86400000;
const num = (n, max = 2) => new Intl.NumberFormat(getLanguage(), { maximumFractionDigits: max }).format(n);
const report = (rows) => rows.filter((r) => r || r === '').map((r) => (Array.isArray(r) ? `${r[0]}: ${r[1]}` : r)).join('\n');
const pad = (n, w = 2) => String(n).padStart(w, '0');
const mod = (a, b) => ((a % b) + b) % b;

const text = (id, label, def = '', extra = {}) => ({ id, type: 'text', label, default: def, ...extra });
const area = (id, label, def = '', extra = {}) => ({ id, type: 'textarea', label, default: def, ...extra });
const bool = (id, label, def = false) => ({ id, type: 'bool', label, default: def });
const int = (id, label, def, extra = {}) => ({ id, type: 'int', label, default: def, min: 0, max: 100000, ...extra });
const select = (id, label, choices, def) => ({ id, type: 'select', label, choices, default: def ?? (Array.isArray(choices[0]) ? choices[0][0] : choices[0]) });

const zoneOpt = (id = 'zone', label = msg('Time zone'), def = 'UTC') => text(id, label, def, { help: msg('A name such as Europe/Paris, an offset such as +05:30, or local.') });
const dateHint = msg('YYYY-MM-DD');
const dateTimeHint = msg('YYYY-MM-DD HH:MM');

// ---- time zones ------------------------------------------------------------

const formatters = new Map();
function partsFormatter(name) {
  let f = formatters.get(name);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: name, hourCycle: 'h23', era: 'short', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    if (formatters.size > 200) formatters.clear();
    formatters.set(name, f);
  }
  return f;
}

/** {name, offset(ms)} for an IANA name, a fixed offset such as +05:30, or "local". */
export function getZone(raw) {
  let name = String(raw ?? '').trim() || 'UTC';
  if (/^(utc|gmt|z)$/i.test(name)) return { name: 'UTC', offset: () => 0 };
  const fixed = /^(?:utc|gmt)?\s*([+-])(\d{1,2})(?::?(\d{2}))?$/i.exec(name);
  if (fixed) {
    const minutes = Number(fixed[2]) * 60 + Number(fixed[3] || 0);
    if (minutes > 18 * 60 || Number(fixed[3] || 0) > 59) throw new ToolError(t('Unknown time zone: {zone}', { zone: name }));
    const value = (fixed[1] === '-' ? -1 : 1) * minutes * 60000;
    return { name: `UTC${offsetText(value)}`, offset: () => value };
  }
  if (/^local$/i.test(name)) name = new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  let formatter;
  try { formatter = partsFormatter(name); } catch { throw new ToolError(t('Unknown time zone: {zone}', { zone: name })); }
  return {
    name: formatter.resolvedOptions().timeZone,
    offset(ms) {
      const p = Object.fromEntries(formatter.formatToParts(ms).map((x) => [x.type, x.value]));
      const year = /^B/.test(p.era) ? 1 - Number(p.year) : Number(p.year);
      return utc(year, +p.month, +p.day, +p.hour, +p.minute, +p.second) - Math.floor(ms / 1000) * 1000;
    },
  };
}

/** Like Date.UTC with a 1-based month, and without treating years 0–99 as 1900–1999. */
function utc(y, m, d, h = 0, min = 0, s = 0, ms = 0) {
  const date = new Date(Date.UTC(2000, 0, 1, h, min, s, ms));
  date.setUTCFullYear(y, m - 1, d);
  return date.getTime();
}

function offsetText(ms, colon = true) {
  const total = Math.round(Math.abs(ms) / 60000);
  return `${ms < 0 ? '-' : '+'}${pad(Math.floor(total / 60))}${colon ? ':' : ''}${pad(total % 60)}`;
}

/**
 * The instant for a wall-clock time. A time repeated when clocks go back gives the earlier instant.
 * A time skipped when clocks go forward moves forward, or gives null when `strict`.
 */
export function wallToUtc(wall, zone, strict = false) {
  const before = zone.offset(wall - DAY);
  const after = zone.offset(wall + DAY);
  const hits = [wall - before, wall - after].filter((c) => c + zone.offset(c) === wall);
  if (hits.length) return Math.min(...hits);
  return strict ? null : wall - before;
}

function fields(ms, zone) {
  const offset = zone.offset(ms);
  const d = new Date(ms + offset);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes(), s: d.getUTCSeconds(), ms: d.getUTCMilliseconds(), dow: d.getUTCDay(), offset };
}

const yearText = (y) => (y >= 0 && y <= 9999 ? pad(y, 4) : `${y < 0 ? '-' : '+'}${pad(Math.abs(y), 6)}`);
const dateText = (f) => `${yearText(f.y)}-${pad(f.m)}-${pad(f.d)}`;

function isoInZone(ms, zone) {
  const f = fields(ms, zone);
  return `${dateText(f)}T${pad(f.h)}:${pad(f.min)}:${pad(f.s)}${f.ms ? `.${pad(f.ms, 3)}` : ''}${offsetText(f.offset)}`;
}

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function rfc2822(ms, zone) {
  const f = fields(ms, zone);
  return `${DOW[f.dow]}, ${pad(f.d)} ${MON[f.m - 1]} ${yearText(f.y)} ${pad(f.h)}:${pad(f.min)}:${pad(f.s)} ${offsetText(f.offset, false)}`;
}

/** Human-readable text in the current language. */
const readable = (ms, zone, options = { dateStyle: 'full', timeStyle: 'long' }) => {
  const shown = new Intl.DateTimeFormat(getLanguage(), { ...options, timeZone: 'UTC' }).format(ms + zone.offset(ms));
  return options.timeStyle === 'long' ? shown.replace(/\s*(UTC|GMT)$/, ` UTC${offsetText(zone.offset(ms))}`) : shown;
};
const weekdayName = (day, width = 'long') => new Intl.DateTimeFormat(getLanguage(), { weekday: width, timeZone: 'UTC' }).format(day * DAY);

function relative(ms, now = Date.now()) {
  const seconds = (ms - now) / 1000;
  const units = [['year', 31556952], ['month', 2629746], ['day', 86400], ['hour', 3600], ['minute', 60], ['second', 1]];
  const [unit, size] = units.find(([, s]) => Math.abs(seconds) >= s) || units.at(-1);
  return new Intl.RelativeTimeFormat(getLanguage(), { numeric: 'auto' }).format(Math.round(seconds / size), unit);
}

// ---- parsing dates ---------------------------------------------------------

const badDate = (value) => new ToolError(value ? t('That date was not understood: {value}', { value: value.slice(0, 80) }) : t('Enter a date.'));

function checkCivil(y, m, d) {
  const date = new Date(utc(y, m, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const KEYWORDS = new Map([['now', 0], ['today', 0], ['tomorrow', 1], ['yesterday', -1]]);

/** Reads a date and time; text without its own offset is a wall-clock time in `zone`. */
export function parseDateTime(raw, zone = getZone('UTC')) {
  const s = String(raw ?? '').trim();
  const keyword = KEYWORDS.get(s.toLowerCase());
  if (keyword !== undefined) {
    if (s.toLowerCase() === 'now') return Date.now();
    const f = fields(Date.now(), zone);
    return wallToUtc(utc(f.y, f.m, f.d) + keyword * DAY, zone);
  }
  const m = /^(\d{4}|[+-]\d{6})[-/](\d{1,2})[-/](\d{1,2})(?:(?:T|,?\s+)(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?(?:\s*([ap])\.?m\.?)?\s*(Z|UTC|GMT|[+-]\d{2}(?::?\d{2})?)?)?$/i.exec(s);
  if (m) {
    const [, y, mo, d, hh = '0', mi = '0', se = '0', frac = '', half, off] = m;
    let h = Number(hh);
    if (half) {
      if (h < 1 || h > 12) throw badDate(s);
      h = (h % 12) + (half.toLowerCase() === 'p' ? 12 : 0);
    }
    if (!checkCivil(+y, +mo, +d) || h > 24 || +mi > 59 || +se > 60 || (h === 24 && (+mi || +se))) throw badDate(s);
    const wall = utc(+y, +mo, +d, h, +mi, +se, Number(frac.padEnd(3, '0').slice(0, 3)));
    if (!off) return wallToUtc(wall, zone);
    return wall - getZone(/^z$/i.test(off) ? 'UTC' : off).offset(wall);
  }
  const time = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(s);
  if (time) {
    if (+time[1] > 23 || +time[2] > 59 || +(time[3] || 0) > 59) throw badDate(s);
    const f = fields(Date.now(), zone);
    return wallToUtc(utc(f.y, f.m, f.d, +time[1], +time[2], +(time[3] || 0)), zone);
  }
  // Written dates such as RFC 2822 or "March 5, 2027 14:00".
  if (/[a-z]{3}/i.test(s) && /\d{4}/.test(s)) {
    const explicit = /(\d:\d{2}.*([+-]\d{2}:?\d{2}|\bZ))|\b(GMT|UTC|[ECMP][SD]T)\b/.test(s);
    const value = Date.parse(explicit ? s : `${s} UTC`);
    if (Number.isFinite(value)) return explicit ? value : wallToUtc(value, zone);
  }
  throw badDate(s);
}

/** A calendar date as a day number (days since 1970-01-01). */
export function parseDay(raw, zone = getZone('local')) {
  const s = String(raw ?? '').trim();
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(s);
  if (m) {
    if (!checkCivil(+m[1], +m[2], +m[3])) throw badDate(s);
    return utc(+m[1], +m[2], +m[3]) / DAY;
  }
  const f = fields(parseDateTime(s, zone), zone);
  return utc(f.y, f.m, f.d) / DAY;
}

const civil = (day) => {
  const d = new Date(day * DAY);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), dow: d.getUTCDay() };
};
const dayText = (day) => {
  if (!Number.isFinite(new Date(day * DAY).getTime())) throw new ToolError(t('That date is out of range.'));
  return dateText(civil(day));
};
const daysInMonth = (y, m) => civil(utc(y, m + 1, 0) / DAY).d;
const isLeap = (y) => (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;

/** Adds months, keeping the day of the month where it exists (31 January + 1 month = end of February). */
export function addMonths(day, months) {
  const c = civil(day);
  const total = c.y * 12 + (c.m - 1) + months;
  const y = Math.floor(total / 12);
  const m = mod(total, 12) + 1;
  return utc(y, m, Math.min(c.d, daysInMonth(y, m))) / DAY;
}

export function breakdown(from, to) {
  const a = civil(from);
  const b = civil(to);
  let months = (b.y - a.y) * 12 + (b.m - a.m);
  if (addMonths(from, months) > to) months--;
  return { years: Math.floor(months / 12), months: months % 12, days: to - addMonths(from, months) };
}

const ymd = (b) => t('{years} years, {months} months, {days} days', { years: num(b.years), months: num(b.months), days: num(b.days) });

export function isoWeek(day) {
  const monday = day - mod(civil(day).dow - 1, 7);
  const year = civil(monday + 3).y;
  const first = utc(year, 1, 4) / DAY;
  return { year, week: (monday - (first - mod(civil(first).dow - 1, 7))) / 7 + 1, weekday: mod(civil(day).dow - 1, 7) + 1 };
}
const isoWeekText = (day) => { const w = isoWeek(day); return `${w.year}-W${pad(w.week)}-${w.weekday}`; };
const dayOfYear = (day) => day - utc(civil(day).y, 1, 1) / DAY + 1;

// ---- business days ---------------------------------------------------------

const WEEKENDS = { 'sat-sun': [6, 0], 'fri-sat': [5, 6], sun: [0], none: [] };
const weekendOpt = select('weekend', msg('Weekend'), [['sat-sun', msg('Saturday and Sunday')], ['fri-sat', msg('Friday and Saturday')], ['sun', msg('Sunday only')], ['none', msg('No weekend')]]);
const holidaysOpt = area('holidays', msg('Holidays, one date per line'), '', { placeholder: dateHint });

function workingDay(o) {
  const off = new Set(WEEKENDS[o.weekend]);
  const holidays = new Set(String(o.holidays).split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean).map((s) => parseDay(s)));
  return (day) => !off.has(civil(day).dow) && !holidays.has(day);
}

// ---- timestamps ------------------------------------------------------------

const SCALE = { s: 1000000000n, ms: 1000000n, us: 1000n, ns: 1n };
const floorDiv = (a, b) => a / b - (a % b < 0n ? 1n : 0n);

export function detectUnit(integerDigits) {
  return integerDigits <= 11 ? 's' : integerDigits <= 14 ? 'ms' : integerDigits <= 17 ? 'us' : 'ns';
}

function toNanos(input, unit, zone) {
  const s = String(input).trim().replace(/^@/, '').replace(/[_,](?=\d{3})/g, '');
  const m = /^(-?)(\d{1,25})(?:\.(\d{0,12}))?$/.exec(s);
  if (!m) {
    const ms = parseDateTime(input, zone);
    const extra = /:\d{2}[.,]\d{3}(\d{1,6})/.exec(String(input))?.[1] || '';
    return { ns: BigInt(ms) * 1000000n + BigInt(extra.padEnd(6, '0') || 0), unit: null };
  }
  const used = unit === 'auto' ? detectUnit(m[2].length) : unit;
  const scale = SCALE[used];
  let ns = BigInt(m[2]) * scale;
  if (m[3]) ns += (BigInt(m[3]) * scale) / 10n ** BigInt(m[3].length);
  return { ns: m[1] ? -ns : ns, unit: used };
}

function msFromNanos(ns) {
  const ms = Number(floorDiv(ns, 1000000n));
  if (Math.abs(ms) > 8.64e15 - DAY) throw new ToolError(t('That date is out of range.'));
  return ms;
}

const UNIT_NAMES = { s: msg('Seconds'), ms: msg('Milliseconds'), us: msg('Microseconds'), ns: msg('Nanoseconds') };

function convertTimestamp(input, o) {
  if (!String(input).trim()) throw new ToolError(t('Enter a timestamp or a date.'));
  const zone = getZone(o.zone);
  const { ns, unit } = toNanos(input, o.unit, zone);
  const ms = msFromNanos(ns);
  const outputs = {
    s: () => String(floorDiv(ns, SCALE.s)), ms: () => String(floorDiv(ns, SCALE.ms)), us: () => String(floorDiv(ns, SCALE.us)), ns: () => String(ns),
    iso: () => new Date(ms).toISOString(), local: () => isoInZone(ms, zone), rfc: () => rfc2822(ms, zone),
  };
  if (o.output !== 'report') return outputs[o.output]();
  return report([
    unit && [t('Read as'), t(UNIT_NAMES[unit])],
    [t('Seconds'), outputs.s()], [t('Milliseconds'), outputs.ms()], [t('Microseconds'), outputs.us()], [t('Nanoseconds'), outputs.ns()],
    ['ISO 8601 (UTC)', outputs.iso()],
    zone.name !== 'UTC' && [`ISO 8601 (${zone.name})`, outputs.local()],
    ['RFC 2822', outputs.rfc()],
    [t('Readable'), readable(ms, zone)],
    [t('Relative'), relative(ms)],
  ]);
}

// ---- custom formats --------------------------------------------------------

export function formatPattern(ms, zone, pattern) {
  const f = fields(ms, zone);
  const day = utc(f.y, f.m, f.d) / DAY;
  const name = (options) => new Intl.DateTimeFormat(getLanguage(), { ...options, timeZone: 'UTC' }).format(day * DAY);
  const h12 = f.h % 12 || 12;
  const values = {
    YYYY: () => yearText(f.y), YY: () => pad(mod(f.y, 100)), MMMM: () => name({ month: 'long' }), MMM: () => name({ month: 'short' }), MM: () => pad(f.m), M: () => f.m,
    DDDD: () => pad(dayOfYear(day), 3), DD: () => pad(f.d), D: () => f.d, dddd: () => weekdayName(day), ddd: () => weekdayName(day, 'short'),
    HH: () => pad(f.h), H: () => f.h, hh: () => pad(h12), h: () => h12, mm: () => pad(f.min), m: () => f.min, ss: () => pad(f.s), s: () => f.s, SSS: () => pad(f.ms, 3),
    A: () => (f.h < 12 ? 'AM' : 'PM'), a: () => (f.h < 12 ? 'am' : 'pm'), ZZ: () => offsetText(f.offset, false), Z: () => offsetText(f.offset),
    WW: () => pad(isoWeek(day).week), GGGG: () => isoWeek(day).year, X: () => Math.floor(ms / 1000), x: () => ms,
  };
  return pattern.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|DDDD|DD|D|dddd|ddd|HH|H|hh|h|mm|m|ss|s|SSS|A|a|ZZ|Z|WW|GGGG|X|x/g,
    (token, literal) => (literal !== undefined ? literal : String(values[token]())));
}

// ---- cron ------------------------------------------------------------------

const CRON_FIELDS = [
  { label: msg('Minute'), min: 0, max: 59 },
  { label: msg('Hour'), min: 0, max: 23 },
  { label: msg('Day of month'), min: 1, max: 31 },
  { label: msg('Month'), min: 1, max: 12, names: ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'], base: 1 },
  { label: msg('Day of week'), min: 0, max: 7, names: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'], base: 0 },
];
const MACROS = { '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0', '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *' };

export function parseCron(expression) {
  const source = String(expression).trim().toLowerCase();
  if (!source) throw new ToolError(t('Enter a cron expression.'));
  const parts = (Object.hasOwn(MACROS, source) ? MACROS[source] : source).split(/\s+/);
  if (parts.length !== 5) throw new ToolError(t('A schedule needs five fields: minute, hour, day of month, month and day of week.'));
  const sets = parts.map((part, i) => {
    const spec = CRON_FIELDS[i];
    const bad = () => new ToolError(t('Invalid {field} field: {value}', { field: t(spec.label), value: part.slice(0, 60) }));
    const value = (s) => {
      const named = spec.names ? spec.names.indexOf(s) : -1;
      if (named >= 0) return named + spec.base;
      if (!/^\d{1,2}$/.test(s) || +s < spec.min || +s > spec.max) throw bad();
      return +s;
    };
    const set = new Set();
    if (part.length > 300) throw bad();
    for (const item of part.split(',')) {
      const [range, step, ...rest] = item.split('/');
      if (rest.length || (step !== undefined && !(/^\d{1,2}$/.test(step) && +step > 0))) throw bad();
      let low;
      let high;
      if (range === '*' || (range === '?' && (i === 2 || i === 4))) { low = spec.min; high = i === 4 ? 6 : spec.max; } else {
        const ends = range.split('-');
        if (ends.length > 2) throw bad();
        low = value(ends[0]);
        high = ends.length === 2 ? value(ends[1]) : step !== undefined ? spec.max : low;
        if (i === 4 && ends.length === 2 && high === 0 && low > 0) high = 7;
        if (high < low) throw bad();
      }
      for (let v = low; v <= high; v += Number(step || 1)) set.add(i === 4 ? v % 7 : v);
    }
    return [...set].sort((a, b) => a - b);
  });
  // As in Vixie cron: when both day fields are restricted, either one is enough.
  const star = (p) => p.startsWith('*') || p === '?';
  return { sets, either: !star(parts[2]) && !star(parts[4]) };
}

export function nextRuns(expression, zone, from, count) {
  const { sets: [minutes, hours, days, months, weekdays], either } = parseCron(expression);
  const dayOfMonth = new Set(days);
  const dayOfWeek = new Set(weekdays);
  const month = new Set(months);
  const start = fields(from, zone);
  let day = utc(start.y, start.m, start.d) / DAY - 1;
  const last = day + 366 * 40;
  const out = [];
  for (; day <= last && out.length < count; day++) {
    const c = civil(day);
    if (!month.has(c.m)) continue;
    const a = dayOfMonth.has(c.d);
    const b = dayOfWeek.has(c.dow);
    if (either ? !(a || b) : !(a && b)) continue;
    for (const h of hours) {
      for (const m of minutes) {
        const at = wallToUtc(day * DAY + h * 3600000 + m * 60000, zone, true);
        if (at === null || at <= from) continue;
        out.push(at);
        if (out.length >= count) return out;
      }
    }
  }
  if (!out.length) throw new ToolError(t('This schedule never runs.'));
  return out;
}

async function explainCron(expression) {
  const source = expression.trim();
  if (!source) throw new ToolError(t('Enter a cron expression.'));
  if (source.length > 300) throw new ToolError(t('That cron expression is too long.'));
  if (source.toLowerCase() === '@reboot') return t('Runs once each time the system starts.');
  const expanded = Object.hasOwn(MACROS, source.toLowerCase()) ? MACROS[source.toLowerCase()] : source;
  // Five plain fields are checked strictly; extensions (seconds, L, W, #) are left to the describer.
  const parts = expanded.split(/\s+/);
  const extended = parts.length !== 5 || /#|(^|[\d,\s-])[lw](\b|$)/i.test(expanded);
  if (!extended) parseCron(expanded);
  const m = await import('cronstrue');
  const cronstrue = m.default || m;
  try {
    return cronstrue.toString(expanded, { use24HourTimeFormat: true, verbose: false });
  } catch (error) {
    throw new ToolError(t('That cron expression is not valid: {error}', { error: String(error?.message || error).replace(/^Error:\s*/, '') }));
  }
}

const needsEither = (expression) => {
  try { return parseCron(expression).either; } catch { return false; }
};
const eitherNote = () => t('When both day fields are restricted, the job runs if either one matches.');

// ---- durations -------------------------------------------------------------

export function parseIsoDuration(raw) {
  const m = /^([+-])?P(?:(\d+(?:[.,]\d+)?)Y)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)W)?(?:(\d+(?:[.,]\d+)?)D)?(?:T(?:(\d+(?:[.,]\d+)?)H)?(?:(\d+(?:[.,]\d+)?)M)?(?:(\d+(?:[.,]\d+)?)S)?)?$/i.exec(String(raw).trim());
  if (!m || !m.slice(2).some((v) => v !== undefined) || /T$/i.test(String(raw).trim())) throw new ToolError(t('That is not an ISO 8601 duration, such as P1DT2H30M.'));
  const sign = m[1] === '-' ? -1 : 1;
  const [years, months, weeks, days, hours, minutes, seconds] = m.slice(2).map((v) => Number(String(v || 0).replace(',', '.')));
  return { sign, years, months, weeks, days, hours, minutes, seconds };
}

const UNIT_SECONDS = { w: 604800, d: 86400, h: 3600, m: 60, s: 1, ms: 0.001 };

/** Seconds from "5400", "1:30:00", "1h 30m", "90 minutes" or an ISO 8601 duration. */
export function parseDuration(raw) {
  const s = String(raw).trim().toLowerCase();
  const bad = () => new ToolError(s ? t('That duration was not understood: {value}', { value: s.slice(0, 80) }) : t('Enter a duration.'));
  if (!s || s.length > 200) throw bad();
  if (/^[+-]?p/.test(s)) {
    const d = parseIsoDuration(s);
    return d.sign * (d.years * 31556952 + d.months * 2629746 + d.weeks * 604800 + d.days * 86400 + d.hours * 3600 + d.minutes * 60 + d.seconds);
  }
  const sign = s.startsWith('-') ? -1 : 1;
  const body = s.replace(/^[+-]\s*/, '');
  if (/^\d+(\.\d+)?$/.test(body)) return sign * Number(body);
  const clock = /^(?:(\d+):)?(\d+):(\d{1,2}(?:\.\d+)?)$/.exec(body);
  if (clock) return sign * (Number(clock[1] || 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]));
  let total = 0;
  const rest = body.replace(/(\d+(?:\.\d+)?)\s*(weeks?|w|days?|d|hours?|hrs?|h|milliseconds?|ms|minutes?|mins?|m|seconds?|secs?|s)(?![a-z])/g, (_, n, unit) => {
    total += Number(n) * UNIT_SECONDS[unit.startsWith('ms') || unit.startsWith('milli') ? 'ms' : unit[0]];
    return '';
  });
  if (rest.replace(/[\s,]|and/g, '') || rest === body) throw bad();
  return sign * total;
}

function splitSeconds(value) {
  let ms = Math.round(Math.abs(value) * 1000);
  const take = (size) => { const n = Math.floor(ms / size); ms -= n * size; return n; };
  return { sign: value < 0 && ms ? '-' : '', d: take(DAY), h: take(3600000), m: take(60000), s: take(1000), ms };
}

export function clockText(value, hoursOnly = true) {
  const p = splitSeconds(value);
  const tail = p.ms ? `.${pad(p.ms, 3)}` : '';
  return `${p.sign}${!hoursOnly && p.d ? `${p.d}d ` : ''}${pad(hoursOnly ? p.d * 24 + p.h : p.h)}:${pad(p.m)}:${pad(p.s)}${tail}`;
}

function compact(value) {
  const p = splitSeconds(value);
  const parts = [p.d && `${p.d}d`, p.h && `${p.h}h`, p.m && `${p.m}m`, p.s && `${p.s}s`, p.ms && `${p.ms}ms`].filter(Boolean);
  return p.sign + (parts.join(' ') || '0s');
}

function words(value) {
  const p = splitSeconds(value);
  const unit = (n, name) => new Intl.NumberFormat(getLanguage(), { style: 'unit', unit: name, unitDisplay: 'long' }).format(n);
  const parts = [[p.d, 'day'], [p.h, 'hour'], [p.m, 'minute'], [p.s, 'second'], [p.ms, 'millisecond']].filter(([n]) => n).map(([n, name]) => unit(n, name));
  return p.sign + (parts.length ? new Intl.ListFormat(getLanguage(), { style: 'long', type: 'unit' }).format(parts) : unit(0, 'second'));
}

function isoDuration(value) {
  const p = splitSeconds(value);
  const seconds = p.s + p.ms / 1000;
  const time = `${p.h ? `${p.h}H` : ''}${p.m ? `${p.m}M` : ''}${seconds ? `${seconds}S` : ''}`;
  return `${p.sign}P${p.d ? `${p.d}D` : ''}${time ? `T${time}` : p.d ? '' : 'T0S'}`;
}

function clockMinutes(raw) {
  const m = /^(\d{1,2})(?::?(\d{2}))?\s*([ap])?\.?(?:m\.?)?$/i.exec(raw.trim());
  if (!m) return null;
  let h = Number(m[1]);
  const min = Number(m[2] || 0);
  if (m[3]) {
    if (h < 1 || h > 12) return null;
    h = (h % 12) + (m[3].toLowerCase() === 'p' ? 12 : 0);
  }
  return h > 24 || min > 59 || (h === 24 && min) ? null : h * 60 + min;
}

// ---- calendar --------------------------------------------------------------

const displayWidth = (s) => [...s].reduce((n, c) => n + (/[\u1100-\u115f\u2e80-\u9fff\uac00-\ud7ff\uf900-\ufaff\uff00-\uff60]/.test(c) ? 2 : 1), 0);

function monthGrid(y, m, startDay, showWeeks) {
  const lang = getLanguage();
  const title = new Intl.DateTimeFormat(lang, { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(utc(y, m, 1));
  const cjk = /^(zh|ja|ko)/.test(lang);
  const heads = Array.from({ length: 7 }, (_, i) => {
    // 1970-01-04 was a Sunday.
    const label = [...weekdayName(3 + startDay + i, cjk ? 'narrow' : 'short')].slice(0, 2).join('');
    return ' '.repeat(Math.max(0, 2 - displayWidth(label))) + label;
  });
  const first = utc(y, m, 1) / DAY;
  const lead = mod(civil(first).dow - startDay, 7);
  const length = daysInMonth(y, m);
  const rows = [`${showWeeks ? '    ' : ''}${heads.join(' ')}`];
  for (let at = -lead; at < length; at += 7) {
    const cells = Array.from({ length: 7 }, (_, i) => (at + i >= 0 && at + i < length ? String(at + i + 1).padStart(2) : '  '));
    // The ISO week of the Thursday in the row.
    const thursday = first + at + mod(4 - startDay, 7);
    rows.push(`${showWeeks ? `${pad(isoWeek(thursday).week)}  ` : ''}${cells.join(' ')}`.trimEnd());
  }
  const width = showWeeks ? 24 : 20;
  return `${' '.repeat(Math.max(0, Math.floor((width - displayWidth(title)) / 2)))}${title}\n${rows.join('\n')}`;
}

// ---- time zone lists -------------------------------------------------------

const zoneNames = () => (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : ['UTC', 'America/New_York', 'Europe/London', 'Asia/Tokyo']);
const zoneList = (raw, max = 30) => {
  const list = String(raw).split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);
  if (!list.length) throw new ToolError(t('Enter at least one time zone.'));
  if (list.length > max) throw new ToolError(t('At most {max} time zones are supported.', { max }));
  return list.map(getZone);
};

function transitions(zone, year) {
  const out = [];
  let at = utc(year, 1, 1);
  const end = utc(year + 1, 1, 1);
  let offset = zone.offset(at);
  for (; at < end; at += DAY) {
    const next = zone.offset(Math.min(at + DAY, end));
    if (next === offset) continue;
    let low = at;
    let high = Math.min(at + DAY, end);
    while (high - low > 60000) {
      const mid = low + Math.floor((high - low) / 120000) * 60000;
      if (zone.offset(mid) === offset) low = mid; else high = mid;
    }
    out.push({ at: high, from: offset, to: next });
    offset = next;
  }
  return out;
}

// ---- meeting planner -------------------------------------------------------

function planMeeting(o) {
  const zones = zoneList(o.zones, 12);
  const day = parseDay(o.date || 'today', zones[0]);
  const from = clockMinutes(o.workStart);
  const to = clockMinutes(o.workEnd);
  if (from === null || to === null || to <= from) throw new ToolError(t('Enter working hours such as 09:00 and 17:00.'));
  const start = wallToUtc(day * DAY, zones[0]);
  const rows = [];
  for (let i = 0; i < 24 * (60 / Number(o.step)); i++) {
    const at = start + i * Number(o.step) * 60000;
    const times = zones.map((zone) => {
      const f = fields(at, zone);
      const minute = f.h * 60 + f.min;
      const offsetDays = utc(f.y, f.m, f.d) / DAY - day;
      const working = minute >= from && minute + Number(o.length) <= to && f.dow !== 0 && f.dow !== 6;
      return { text: `${pad(f.h)}:${pad(f.min)}${offsetDays ? ` (${offsetDays > 0 ? '+' : ''}${offsetDays}d)` : ''}`, working };
    });
    rows.push({ at, times, count: times.filter((x) => x.working).length });
  }
  return { zones, day, rows };
}

function meetingText(o) {
  const { zones, day, rows } = planMeeting(o);
  const best = Math.max(...rows.map((r) => r.count));
  const chosen = o.show === 'all' ? rows : rows.filter((r) => r.count === zones.length);
  const line = (r) => `${r.times.map((x, i) => `${zones[i].name} ${x.text}${x.working ? ' ✓' : ''}`).join('  |  ')}`;
  if (!chosen.length) {
    return [t('No time falls within working hours for everyone. The closest times work for {count} of {total} zones.', { count: best, total: zones.length }), '', ...(best ? rows.filter((r) => r.count === best).map(line) : [])].join('\n').trimEnd();
  }
  return [dayText(day), '', ...chosen.map(line)].join('\n');
}

// ---- interactive widgets ---------------------------------------------------

const big = (h, initial) => {
  const el = h('div', initial);
  for (const [k, v] of Object.entries({ 'font-size': 'clamp(2.4rem, 11vw, 5.5rem)', 'font-variant-numeric': 'tabular-nums', 'font-weight': '700', 'text-align': 'center', 'line-height': '1.1' })) el.style.setProperty(k, v);
  return el;
};

function beeper() {
  let audio = null;
  return {
    /** Browsers only allow sound after a click, so this is called from the Start button. */
    arm() {
      const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!audio && Audio) audio = new Audio();
      audio?.resume?.();
    },
    play(times = 3) {
      if (!audio) return;
      for (let i = 0; i < times; i++) {
        const oscillator = audio.createOscillator();
        const gain = audio.createGain();
        const at = audio.currentTime + i * 0.35;
        oscillator.frequency.value = 880;
        gain.gain.setValueAtTime(0.25, at);
        gain.gain.exponentialRampToValueAtTime(0.001, at + 0.25);
        oscillator.connect(gain).connect(audio.destination);
        oscillator.start(at);
        oscillator.stop(at + 0.26);
      }
    },
    close() { audio?.close?.(); audio = null; },
  };
}

const bounded = (value, fallback, min, max) => {
  const n = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(n) ? Math.min(max, Math.max(min, Math.trunc(n))) : fallback;
};

function stopwatchUi(root, { h, button, copy }) {
  let started = null;
  let elapsed = 0;
  let laps = [];
  const stamp = (ms) => {
    const p = splitSeconds(ms / 1000);
    return `${pad(p.d * 24 + p.h)}:${pad(p.m)}:${pad(p.s)}.${pad(Math.floor(p.ms / 10))}`;
  };
  const now = () => elapsed + (started === null ? 0 : performance.now() - started);
  const face = big(h, stamp(0));
  const table = h('tbody');
  const draw = () => { face.textContent = stamp(now()); };
  const drawLaps = () => table.replaceChildren(...laps.map((total, i) => h('tr', h('td', String(i + 1)), h('td', stamp(total - (laps[i - 1] || 0))), h('td', stamp(total)))).reverse());
  const toggle = button(t('Start'), () => {
    if (started === null) { started = performance.now(); toggle.textContent = t('Pause'); } else { elapsed = now(); started = null; toggle.textContent = t('Start'); }
    draw();
  }, 'primary');
  root.append(h('div.box', face, h('div.row.center.big', toggle,
    button(t('Lap'), () => { if (now() > 0 && laps.length < 1000) { laps.push(now()); drawLaps(); } }),
    button(t('Reset'), () => { started = null; elapsed = 0; laps = []; toggle.textContent = t('Start'); draw(); drawLaps(); }),
    button(t('Copy laps'), () => copy(laps.map((total, i) => `${i + 1}\t${stamp(total - (laps[i - 1] || 0))}\t${stamp(total)}`).join('\n') || stamp(now()))))),
  h('div.table-wrap', h('table', h('thead', h('tr', h('th', t('Lap')), h('th', t('Lap time')), h('th', t('Total')))), table)));
  const id = setInterval(() => { if (started !== null) draw(); }, 37);
  return () => clearInterval(id);
}

/** A pausable countdown that stays accurate in background tabs. */
function countdownClock(onTick, onDone) {
  let end = null;
  let left = 0;
  const remaining = () => (end === null ? left : Math.max(0, end - Date.now()));
  const id = setInterval(() => {
    if (end === null) return;
    onTick(remaining());
    if (remaining() <= 0) { end = null; left = 0; onDone(); }
  }, 200);
  return {
    set(ms) { end = null; left = ms; onTick(ms); },
    start() { if (end === null && left > 0) end = Date.now() + left; },
    pause() { left = remaining(); end = null; },
    get running() { return end !== null; },
    get left() { return remaining(); },
    stop() { clearInterval(id); },
  };
}

function numberInput(h, label, value, max) {
  const input = h('input', { type: 'number', min: '0', max: String(max), inputmode: 'numeric', 'aria-label': label });
  input.value = String(value);
  return { input, el: h('div.field', h('label', label), input), get value() { return bounded(input.value, 0, 0, max); } };
}

function timerUi(root, { h, button, toast, params }) {
  const total = bounded(params.seconds, 300, 0, 359999);
  const hours = numberInput(h, t('Hours'), Math.floor(total / 3600), 99);
  const minutes = numberInput(h, t('Minutes'), Math.floor((total % 3600) / 60), 59);
  const seconds = numberInput(h, t('Seconds'), total % 60, 59);
  const title = document.title;
  const sound = beeper();
  const face = big(h, '00:00:00');
  let fresh = true;
  const length = () => (hours.value * 3600 + minutes.value * 60 + seconds.value) * 1000;
  const clock = countdownClock((ms) => {
    face.textContent = clockText(Math.ceil(ms / 1000));
    document.title = clock?.running ? `${face.textContent} · ${title}` : title;
  }, () => { toggle.textContent = t('Start'); fresh = true; document.title = title; sound.play(5); toast(t('Time is up.')); });
  const toggle = button(t('Start'), () => {
    sound.arm();
    if (clock.running) { clock.pause(); toggle.textContent = t('Start'); return; }
    if (fresh) { clock.set(length()); fresh = false; }
    clock.start();
    if (clock.running) toggle.textContent = t('Pause');
    else fresh = true;
  }, 'primary');
  const reset = () => { fresh = true; toggle.textContent = t('Start'); clock.set(length()); document.title = title; };
  for (const field of [hours, minutes, seconds]) field.input.addEventListener('input', reset);
  root.append(h('div.box', h('div.options', hours.el, minutes.el, seconds.el), face, h('div.row.center.big', toggle, button(t('Reset'), reset))));
  reset();
  return () => { clock.stop(); sound.close(); document.title = title; };
}

function pomodoroUi(root, { h, button, toast, params }) {
  const work = numberInput(h, t('Focus minutes'), bounded(params.work, 25, 1, 240), 240);
  const short = numberInput(h, t('Short break minutes'), bounded(params.short, 5, 1, 120), 120);
  const long = numberInput(h, t('Long break minutes'), bounded(params.long, 15, 1, 240), 240);
  const rounds = numberInput(h, t('Rounds before a long break'), bounded(params.rounds, 4, 1, 20), 20);
  const auto = h('input', { type: 'checkbox' });
  auto.checked = true;
  const title = document.title;
  const sound = beeper();
  const face = big(h, '25:00');
  const status = h('div.status');
  let phase = 'work';
  let done = 0;
  const names = { work: () => t('Focus'), short: () => t('Short break'), long: () => t('Long break') };
  const duration = () => Math.max(1, { work: work.value, short: short.value, long: long.value }[phase]) * 60000;
  const label = () => { status.textContent = `${names[phase]()} · ${t('Focus rounds completed: {count}', { count: done })}`; };
  const clock = countdownClock((ms) => {
    face.textContent = clockText(Math.ceil(ms / 1000)).replace(/^00:/, '');
    document.title = clock?.running ? `${face.textContent} ${names[phase]()} · ${title}` : title;
  }, () => advance(true));
  const load = () => { clock.set(duration()); label(); toggle.textContent = t('Start'); document.title = title; };
  const advance = (finished) => {
    if (phase === 'work') {
      if (finished) done++;
      phase = finished && done % Math.max(1, rounds.value) === 0 ? 'long' : 'short';
    } else phase = 'work';
    load();
    if (!finished) return;
    sound.play();
    toast(names[phase]());
    if (auto.checked) { clock.start(); toggle.textContent = t('Pause'); }
  };
  const toggle = button(t('Start'), () => {
    sound.arm();
    if (clock.running) { clock.pause(); toggle.textContent = t('Start'); } else { clock.start(); toggle.textContent = t('Pause'); }
  }, 'primary');
  for (const field of [work, short, long]) field.input.addEventListener('input', () => { if (!clock.running) load(); });
  root.append(h('div.box', status, face, h('div.row.center.big', toggle, button(t('Skip'), () => advance(false)), button(t('Reset'), () => { phase = 'work'; done = 0; load(); }))),
    h('div.box', h('div.options', work.el, short.el, long.el, rounds.el), h('label.inline', auto, t('Start the next period automatically'))));
  load();
  return () => { clock.stop(); sound.close(); document.title = title; };
}

function worldClockUi(root, { h, button, copy, toast, params }) {
  const local = new Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const wanted = typeof params.zones === 'string' ? params.zones.slice(0, 2000).split(',') : [local, 'UTC', 'America/New_York', 'Europe/London', 'Asia/Tokyo'];
  const clocks = [];
  const grid = h('div.stats-grid');
  const draw = () => {
    const now = Date.now();
    for (const c of clocks) {
      c.time.textContent = readable(now, c.zone, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      c.date.textContent = `${readable(now, c.zone, { weekday: 'short', month: 'short', day: 'numeric' })} · UTC${offsetText(c.zone.offset(now))}`;
    }
  };
  const add = (name) => {
    const zone = getZone(name);
    if (clocks.length >= 40 || clocks.some((c) => c.zone.name === zone.name)) return;
    const entry = { zone, time: h('strong'), date: h('span') };
    entry.el = h('div.stat', h('span', zone.name.replace(/_/g, ' ')), entry.time, entry.date, h('div.row', button(t('Remove'), () => {
      clocks.splice(clocks.indexOf(entry), 1);
      entry.el.remove();
    }, 'small')));
    clocks.push(entry);
    grid.append(entry.el);
  };
  for (const name of new Set(wanted.map((s) => s.trim()).filter(Boolean))) {
    try { add(name); } catch { /* a bad zone in a link is skipped */ }
  }
  const listId = 'world-clock-zones';
  const input = h('input', { type: 'text', 'aria-label': t('Time zone'), placeholder: 'Europe/Paris', autocomplete: 'off' });
  input.setAttribute('list', listId);
  const submit = () => {
    const typed = input.value.trim();
    if (!typed) return;
    const match = zoneNames().find((z) => z.toLowerCase().includes(typed.toLowerCase().replace(/ /g, '_')));
    try { add(match || typed); input.value = ''; draw(); } catch (error) { toast(error.message); }
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  root.append(h('div.row', input, h('datalist', { id: listId }, zoneNames().map((z) => h('option', { value: z }))),
    button(t('Add'), submit, 'primary'),
    button(t('Copy times'), () => copy(clocks.map((c) => `${c.zone.name}: ${isoInZone(Math.floor(Date.now() / 1000) * 1000, c.zone)}`).join('\n')))), grid);
  draw();
  const id = setInterval(draw, 1000);
  return () => clearInterval(id);
}

function liveCountdownUi(root, { h, params }) {
  const next = new Date().getFullYear() + 1;
  const input = h('input', { type: 'datetime-local', 'aria-label': t('Target date and time') });
  input.value = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(params.target || '') ? params.target : `${next}-01-01T00:00`;
  const title = h('input', { type: 'text', 'aria-label': t('Title'), placeholder: t('Title'), maxlength: '120' });
  title.value = String(params.title || '').slice(0, 120);
  const heading = h('h2');
  const status = h('small');
  const stats = h('div.stats-grid');
  const cells = [t('Days'), t('Hours'), t('Minutes'), t('Seconds')].map((name) => {
    const value = h('strong', '0');
    stats.append(h('div.stat', value, h('span', name)));
    return value;
  });
  const draw = () => {
    heading.textContent = title.value;
    const target = new Date(input.value).getTime();
    if (!Number.isFinite(target)) { status.textContent = t('Enter a date.'); return; }
    const left = Math.ceil((target - Date.now()) / 1000);
    const p = splitSeconds(Math.abs(left));
    [p.d, p.h, p.m, p.s].forEach((v, i) => { cells[i].textContent = String(v); });
    status.textContent = left >= 0 ? t('Time remaining') : t('Time since then');
  };
  input.addEventListener('input', draw);
  title.addEventListener('input', draw);
  root.append(h('div.options', h('div.field', h('label', t('Target date and time')), input), h('div.field', h('label', t('Title')), title)), h('div.box', heading, status, stats));
  draw();
  const id = setInterval(draw, 250);
  return () => clearInterval(id);
}

// ---- the tools -------------------------------------------------------------

const outputOpt = select('output', msg('Output'), [['report', msg('All formats')], ['s', msg('Unix seconds')], ['ms', msg('Unix milliseconds')], ['us', msg('Unix microseconds')], ['ns', msg('Unix nanoseconds')], ['iso', 'ISO 8601 (UTC)'], ['local', msg('ISO 8601 in the time zone')], ['rfc', 'RFC 2822']]);

export default [
  {
    id: 'timestamp-convert', name: msg('Timestamp Converter'), cat: 'time',
    desc: msg('Convert Unix timestamps to dates and back, detecting seconds, milliseconds, microseconds or nanoseconds.'),
    tags: ['unix time', 'epoch', 'posix', 'date to timestamp'],
    placeholder: msg('A timestamp or a date'),
    opts: [select('unit', msg('Number is in'), [['auto', msg('Detect automatically')], ['s', msg('Seconds')], ['ms', msg('Milliseconds')], ['us', msg('Microseconds')], ['ns', msg('Nanoseconds')]]), zoneOpt(), outputOpt],
    run: convertTimestamp,
    example: { in: '1767225600', match: /Read as: Seconds\nSeconds: 1767225600\nMilliseconds: 1767225600000[\s\S]*ISO 8601 \(UTC\): 2026-01-01T00:00:00\.000Z\nRFC 2822: Thu, 01 Jan 2026 00:00:00 \+0000/ },
  },
  {
    id: 'current-timestamp', name: msg('Current Unix Timestamp'), cat: 'time', in: 'none', live: false,
    desc: msg('Get the current time as a Unix timestamp, ISO 8601 or RFC 2822.'),
    tags: ['epoch now', 'unix time now'],
    opts: [zoneOpt(), outputOpt],
    run: (_, o) => convertTimestamp(String(Date.now()), { ...o, unit: 'ms' }),
    example: { match: /Seconds: \d{10}\n/ },
  },
  {
    id: 'log-timestamp-converter', name: msg('Convert Timestamps in Text'), cat: 'time', eachLine: false,
    desc: msg('Replace or annotate every Unix timestamp found in logs, JSON or other text with a readable date.'),
    tags: ['log file', 'epoch', 'annotate'],
    opts: [zoneOpt(), select('mode', msg('Mode'), [['replace', msg('Replace')], ['annotate', msg('Add after the number')]])],
    run(input, o) {
      const zone = getZone(o.zone);
      let count = 0;
      // Only 10-digit seconds and 13, 16 or 19-digit finer units, which avoids most other numbers.
      const out = input.replace(/(?<![\w.-])(1\d{9}|1\d{12}|1\d{15}|1\d{18})(\.\d+)?(?![\w-]|\.\d)/g, (found) => {
        count++;
        const iso = isoInZone(msFromNanos(toNanos(found, 'auto', zone).ns), zone);
        return o.mode === 'annotate' ? `${found} (${iso})` : iso;
      });
      if (!count) throw new ToolError(t('No timestamps were found.'));
      return out;
    },
    example: { in: 'start=1767225600 id=42 end=1767225660500', out: 'start=2026-01-01T00:00:00+00:00 id=42 end=2026-01-01T00:01:00.500+00:00' },
  },
  {
    id: 'date-formatter', name: msg('Date Format Converter'), cat: 'time',
    desc: msg('Show a date in ISO 8601, RFC 2822, RFC 3339, HTTP, SQL and readable formats.'),
    tags: ['iso 8601', 'rfc 2822', 'rfc 3339', 'http date', 'parse date'],
    opts: [zoneOpt()],
    run(input, o) {
      const zone = getZone(o.zone);
      const ms = parseDateTime(input, zone);
      const f = fields(ms, zone);
      const day = utc(f.y, f.m, f.d) / DAY;
      return report([
        ['ISO 8601', isoInZone(ms, zone)],
        [t('ISO 8601 basic'), `${dateText(f).replace(/(?!^)-/g, '')}T${pad(f.h)}${pad(f.min)}${pad(f.s)}${offsetText(f.offset, false)}`],
        ['RFC 3339 (UTC)', new Date(ms).toISOString().replace('.000Z', 'Z')],
        ['RFC 2822', rfc2822(ms, zone)],
        [t('HTTP date'), new Date(ms).toUTCString()],
        ['SQL', `${dateText(f)} ${pad(f.h)}:${pad(f.min)}:${pad(f.s)}`],
        [t('Unix seconds'), String(Math.floor(ms / 1000))],
        [t('ISO week date'), isoWeekText(day)],
        [t('Ordinal date'), `${yearText(f.y)}-${pad(dayOfYear(day), 3)}`],
        [t('Readable'), readable(ms, zone)],
        [t('Short'), readable(ms, zone, { dateStyle: 'short', timeStyle: 'short' })],
      ]);
    },
    example: { in: 'Fri, 05 Mar 2027 14:30:00 +0100', match: /ISO 8601: 2027-03-05T13:30:00\+00:00[\s\S]*ISO week date: 2027-W09-5/ },
  },
  {
    id: 'custom-date-format', name: msg('Custom Date Formatter'), cat: 'time',
    desc: msg('Format dates with your own pattern using tokens such as YYYY, MM, DD, HH and mm.'),
    tags: ['strftime', 'pattern', 'moment format'],
    opts: [text('pattern', msg('Pattern'), 'YYYY-MM-DD HH:mm:ss', { help: msg('Tokens: YYYY MM DD HH mm ss SSS MMM dddd hh A Z X. Put plain text in [brackets].') }), zoneOpt()],
    run(input, o) {
      const zone = getZone(o.zone);
      return formatPattern(parseDateTime(input, zone), zone, o.pattern);
    },
    example: { in: '2027-03-05 14:30', opts: { pattern: 'DD MMM YYYY [at] h:mm A' }, out: '05 Mar 2027 at 2:30 PM' },
  },
  {
    id: 'time-zone-converter', name: msg('Time Zone Converter'), cat: 'time',
    desc: msg('Convert a date and time from one time zone to several others, with daylight saving applied.'),
    tags: ['timezone', 'utc to est', 'convert time'],
    placeholder: dateTimeHint,
    opts: [zoneOpt('from', msg('From time zone')), text('to', msg('To time zones, separated by commas'), 'America/New_York, Europe/London, Asia/Tokyo')],
    run(input, o) {
      const from = getZone(o.from);
      const ms = parseDateTime(input, from);
      return [from, ...zoneList(o.to)].map((zone) => `${zone.name}: ${isoInZone(ms, zone)}\n  ${readable(ms, zone, { dateStyle: 'full', timeStyle: 'short' })}`).join('\n');
    },
    example: { in: '2027-01-15 12:00', opts: { to: 'America/New_York, +05:30' }, match: /America\/New_York: 2027-01-15T07:00:00-05:00[\s\S]*UTC\+05:30: 2027-01-15T17:30:00\+05:30/ },
  },
  {
    id: 'meeting-planner', name: msg('Meeting Time Planner'), cat: 'time', in: 'none',
    desc: msg('Find meeting times that fall within working hours across several time zones.'),
    tags: ['overlap', 'schedule', 'world meeting'],
    opts: [
      area('zones', msg('Time zones, one per line'), 'America/New_York\nEurope/London\nEurope/Berlin'),
      text('date', msg('Date'), '', { placeholder: dateHint, help: msg('Leave empty for today.') }),
      text('workStart', msg('Work starts'), '09:00'), text('workEnd', msg('Work ends'), '17:00'),
      select('length', msg('Meeting length in minutes'), ['15', '30', '45', '60', '90', '120'], '60'),
      select('step', msg('Time step in minutes'), ['15', '30', '60'], '60'),
      select('show', msg('Show'), [['overlap', msg('Times that suit everyone')], ['all', msg('The whole day')]]),
    ],
    run: (_, o) => meetingText(o),
    view(el, _, o, { h }) {
      const { zones, rows } = planMeeting(o);
      el.append(h('div.table-wrap', h('table', h('thead', h('tr', zones.map((z) => h('th', z.name.replace(/_/g, ' '))))),
        h('tbody', rows.map((r) => h('tr', r.times.map((x) => {
          const cell = h('td', x.text);
          if (x.working) cell.style.setProperty('background', 'color-mix(in srgb, var(--ok) 22%, transparent)');
          return cell;
        })))))));
    },
    example: { opts: { date: '2027-01-15' }, match: /America\/New_York 09:00 ✓ +\| +Europe\/London 14:00 ✓ +\| +Europe\/Berlin 15:00 ✓/ },
  },
  {
    id: 'time-zone-info', name: msg('Time Zone Details'), cat: 'time',
    desc: msg('See a time zone’s current offset, local time and clock changes for a year.'),
    tags: ['daylight saving', 'dst dates', 'utc offset'],
    placeholder: msg('A time zone such as Europe/Paris'),
    opts: [int('year', msg('Year (0 = this year)'), 0, { max: 9999 })],
    run(input, o) {
      if (!input.trim()) throw new ToolError(t('Enter at least one time zone.'));
      const zone = getZone(input);
      const year = o.year || new Date().getUTCFullYear();
      const changes = transitions(zone, year);
      const wall = (ms, offset) => new Date(ms + offset).toISOString().slice(0, 16).replace('T', ' ');
      return report([
        [t('Time zone'), zone.name],
        [t('Time now'), isoInZone(Math.floor(Date.now() / 1000) * 1000, zone)],
        [t('Clock changes in {year}', { year }), changes.length ? '' : t('None')],
        ...changes.map((c) => `  ${wall(c.at, c.from)} → ${wall(c.at, c.to)} (UTC${offsetText(c.from)} → UTC${offsetText(c.to)})`),
      ]);
    },
    example: { in: 'America/New_York', opts: { year: 2027 }, match: /2027-03-14 02:00 → 2027-03-14 03:00 \(UTC-05:00 → UTC-04:00\)\n {2}2027-11-07 02:00 → 2027-11-07 01:00/ },
  },
  {
    id: 'time-zone-list', name: msg('Time Zone List'), cat: 'time', in: 'none',
    desc: msg('List time zone names with their UTC offsets on a chosen date.'),
    tags: ['iana', 'tz database', 'utc offsets'],
    opts: [text('filter', msg('Filter by name'), 'Europe/'), text('date', msg('Date'), '', { placeholder: dateHint, help: msg('Leave empty for today.') }), select('sort', msg('Sort by'), [['name', msg('Name')], ['offset', msg('Offset')]])],
    run(_, o) {
      const at = o.date.trim() ? parseDateTime(o.date) : Date.now();
      const filter = o.filter.trim().toLowerCase().replace(/ /g, '_');
      const rows = zoneNames().filter((z) => z.toLowerCase().includes(filter)).map((name) => ({ name, offset: getZone(name).offset(at) }));
      if (!rows.length) throw new ToolError(t('No time zones match that filter.'));
      if (o.sort === 'offset') rows.sort((a, b) => a.offset - b.offset || a.name.localeCompare(b.name));
      return rows.map((r) => `UTC${offsetText(r.offset)}  ${r.name}`).join('\n');
    },
    example: { opts: { filter: 'Europe/Paris', date: '2027-07-01' }, out: 'UTC+02:00  Europe/Paris' },
  },

  // Calendar arithmetic
  {
    id: 'date-difference', name: msg('Date Difference Calculator'), cat: 'time', in: 'none',
    desc: msg('Find the time between two dates in days, weeks, months and years, down to the second.'),
    tags: ['days between', 'duration between dates'],
    opts: [text('start', msg('Start'), '2027-01-01', { placeholder: dateTimeHint }), text('end', msg('End'), '2027-12-25', { placeholder: dateTimeHint }), bool('inclusive', msg('Count the end date too'))],
    run(_, o) {
      const zone = getZone('UTC');
      let a = parseDateTime(o.start, zone);
      let b = parseDateTime(o.end, zone);
      if (a > b) [a, b] = [b, a];
      if (o.inclusive) b += DAY;
      const first = Math.floor(a / DAY);
      const lastDay = Math.floor(b / DAY) - (mod(b, DAY) < mod(a, DAY) ? 1 : 0);
      const total = (b - a) / 1000;
      return report([
        [t('Calendar difference'), ymd(breakdown(first, lastDay))],
        [t('Days'), num(total / 86400, 4)],
        [t('Weeks and days'), t('{weeks} weeks, {days} days', { weeks: num(Math.floor(total / 604800)), days: num((total % 604800) / 86400, 4) })],
        [t('Hours'), num(total / 3600)], [t('Minutes'), num(total / 60)], [t('Seconds'), num(total)],
        [t('Exact duration'), clockText(total, false)],
      ]);
    },
    example: { match: /Calendar difference: 0 years, 11 months, 24 days\nDays: 358\nWeeks and days: 51 weeks, 1 days/ },
  },
  {
    id: 'date-calculator', name: msg('Add or Subtract Time from a Date'), cat: 'time',
    desc: msg('Add or subtract years, months, weeks, days, hours and minutes from a date.'),
    tags: ['date plus days', 'add duration', 'days from today'],
    placeholder: msg('A date, or today'),
    opts: [
      select('operation', msg('Operation'), [['add', msg('Add')], ['subtract', msg('Subtract')]]),
      int('years', msg('Years'), 0, { max: 10000 }), int('months', msg('Months'), 0), int('weeks', msg('Weeks'), 0), int('days', msg('Days'), 30, { max: 1000000 }),
      int('hours', msg('Hours'), 0, { max: 10000000 }), int('minutes', msg('Minutes'), 0, { max: 100000000 }), int('seconds', msg('Seconds'), 0, { max: 1000000000 }),
    ],
    run(input, o) {
      const zone = getZone('UTC');
      const ms = parseDateTime(input, zone);
      const sign = o.operation === 'add' ? 1 : -1;
      const day = Math.floor(ms / DAY);
      // Years and months are applied first, then the fixed-length units.
      const moved = addMonths(day, sign * (o.years * 12 + o.months)) + sign * (o.weeks * 7 + o.days);
      const result = moved * DAY + mod(ms, DAY) + sign * (o.hours * 3600 + o.minutes * 60 + o.seconds) * 1000;
      if (!Number.isFinite(new Date(result).getTime())) throw new ToolError(t('That date is out of range.'));
      const dateOnly = /^\s*(\d{4}[-/]\d{1,2}[-/]\d{1,2}|today|tomorrow|yesterday)\s*$/i.test(input) && !o.hours && !o.minutes && !o.seconds;
      return dateOnly ? dayText(Math.floor(result / DAY)) : new Date(result).toISOString().replace('.000Z', 'Z');
    },
    example: { in: '2027-01-31', opts: { days: 0, months: 1 }, out: '2027-02-28' },
  },
  {
    id: 'business-days-calculator', name: msg('Business Days Calculator'), cat: 'time', in: 'none',
    desc: msg('Count working days between two dates, skipping weekends and your holidays.'),
    tags: ['working days', 'weekdays', 'holidays'],
    opts: [text('start', msg('Start'), '2027-01-01', { placeholder: dateHint }), text('end', msg('End'), '2027-01-31', { placeholder: dateHint }), bool('includeStart', msg('Count the start date'), true), bool('includeEnd', msg('Count the end date too'), true), weekendOpt, holidaysOpt],
    run(_, o) {
      let a = parseDay(o.start);
      let b = parseDay(o.end);
      if (a > b) [a, b] = [b, a];
      if (b - a > 200000) throw new ToolError(t('That date range is too long.'));
      const works = workingDay(o);
      let business = 0;
      let total = 0;
      for (let day = a + (o.includeStart ? 0 : 1); day <= b - (o.includeEnd ? 0 : 1); day++) { total++; if (works(day)) business++; }
      return report([[t('Business days'), num(business)], [t('Calendar days'), num(total)], [t('Days off'), num(total - business)]]);
    },
    example: { opts: { holidays: '2027-01-01' }, out: 'Business days: 20\nCalendar days: 31\nDays off: 11' },
  },
  {
    id: 'add-business-days', name: msg('Add Business Days'), cat: 'time',
    desc: msg('Find the date a number of working days before or after a date.'),
    tags: ['working days from', 'deadline', 'due date'],
    placeholder: msg('A date, or today'),
    opts: [int('days', msg('Business days (negative goes back)'), 10, { min: -100000, max: 100000 }), weekendOpt, holidaysOpt],
    run(input, o) {
      let day = parseDay(input);
      const works = workingDay(o);
      const direction = o.days < 0 ? -1 : 1;
      for (let left = Math.abs(o.days); left > 0;) { day += direction; if (works(day)) left--; }
      return dayText(day);
    },
    example: { in: '2027-01-15', opts: { days: 3 }, out: '2027-01-20' },
  },
  {
    id: 'age-calculator', name: msg('Age Calculator'), cat: 'time',
    desc: msg('Calculate an exact age from a date of birth, with the next birthday.'),
    tags: ['birthday', 'how old', 'date of birth'],
    placeholder: msg('Date of birth, YYYY-MM-DD'),
    opts: [text('on', msg('Age on this date'), '', { placeholder: dateHint, help: msg('Leave empty for today.') })],
    run(input, o) {
      const birth = parseDay(input);
      const on = parseDay(o.on || 'today');
      if (birth > on) throw new ToolError(t('The date of birth is after the other date.'));
      const age = breakdown(birth, on);
      let years = age.years;
      if (addMonths(birth, years * 12) < on) years++;
      const next = addMonths(birth, years * 12);
      return report([[t('Age'), ymd(age)], [t('Total months'), num(age.years * 12 + age.months)], [t('Total weeks'), num(Math.floor((on - birth) / 7))], [t('Total days'), num(on - birth)],
        [t('Born on a'), weekdayName(birth)], [t('Next birthday'), `${dayText(next)} (${weekdayName(next)})`], [t('Days until then'), num(next - on)]]);
    },
    example: { in: '1990-06-15', opts: { on: '2027-01-01' }, match: /Age: 36 years, 6 months, 17 days[\s\S]*Born on a: Friday\nNext birthday: 2027-06-15 \(Tuesday\)\nDays until then: 165/ },
  },
  {
    id: 'days-until', name: msg('Days Until a Date'), cat: 'time',
    desc: msg('Count the days, weeks and business days from today until a date, or since it.'),
    tags: ['countdown', 'days left', 'days since'],
    placeholder: dateHint,
    opts: [text('from', msg('Count from'), '', { placeholder: dateHint, help: msg('Leave empty for today.') })],
    run(input, o) {
      const target = parseDay(input);
      const from = parseDay(o.from || 'today');
      const days = target - from;
      if (Math.abs(days) > 200000) throw new ToolError(t('That date range is too long.'));
      let business = 0;
      for (let day = Math.min(from, target) + 1; day <= Math.max(from, target); day++) if (![0, 6].includes(civil(day).dow)) business++;
      return report([[days >= 0 ? t('Days until') : t('Days since'), num(Math.abs(days))], [t('Weeks'), num(Math.abs(days) / 7, 1)], [t('Business days'), num(business)], [t('Weekday'), weekdayName(target)]]);
    },
    example: { in: '2027-12-25', opts: { from: '2027-12-01' }, out: 'Days until: 24\nWeeks: 3.4\nBusiness days: 17\nWeekday: Saturday' },
  },
  {
    id: 'live-countdown', name: msg('Live Countdown to a Date'), cat: 'time', in: 'none',
    desc: msg('Watch a live countdown of days, hours, minutes and seconds to any moment.'),
    tags: ['countdown clock', 'event countdown'],
    ui: liveCountdownUi,
  },
  {
    id: 'week-number', name: msg('Week Number Calculator'), cat: 'time',
    desc: msg('Find the ISO and US week numbers for a date.'),
    tags: ['iso week', 'calendar week', 'kw'],
    placeholder: msg('A date, or today'),
    run(input) {
      const day = parseDay(input);
      const w = isoWeek(day);
      const jan1 = utc(civil(day).y, 1, 1) / DAY;
      // US numbering: weeks start on Sunday and week 1 holds 1 January.
      const next = utc(civil(day).y + 1, 1, 1) / DAY;
      const us = day >= next - civil(next).dow ? 1 : Math.floor((day - (jan1 - civil(jan1).dow)) / 7) + 1;
      const monday = day - mod(civil(day).dow - 1, 7);
      return report([[t('ISO week'), `${w.year}-W${pad(w.week)}`], [t('ISO week date'), isoWeekText(day)], [t('US week number'), num(us)], [t('ISO week runs'), `${dayText(monday)} – ${dayText(monday + 6)}`]]);
    },
    example: { in: '2027-01-01', out: 'ISO week: 2026-W53\nISO week date: 2026-W53-5\nUS week number: 1\nISO week runs: 2026-12-28 – 2027-01-03' },
  },
  {
    id: 'week-to-date', name: msg('Week Number to Dates'), cat: 'time',
    desc: msg('Get the seven dates of an ISO week such as 2027-W05.'),
    tags: ['iso week', 'week range'],
    placeholder: msg('A week such as 2027-W05'),
    run(input) {
      const m = /^\s*(\d{4})\s*-?\s*W\s*(\d{1,2})(?:-?([1-7]))?\s*$/i.exec(input);
      const bad = () => new ToolError(t('Write the week like 2027-W05.'));
      if (!m || +m[2] < 1) throw bad();
      const jan4 = utc(+m[1], 1, 4) / DAY;
      const monday = jan4 - mod(civil(jan4).dow - 1, 7) + (+m[2] - 1) * 7;
      if (isoWeek(monday).year !== +m[1]) throw bad();
      if (m[3]) return dayText(monday + +m[3] - 1);
      return Array.from({ length: 7 }, (_, i) => `${dayText(monday + i)}  ${weekdayName(monday + i)}`).join('\n');
    },
    example: { in: '2027-W01-1', out: '2027-01-04' },
  },
  {
    id: 'day-of-year', name: msg('Day of the Year Calculator'), cat: 'time',
    desc: msg('Find a date’s day number, weekday and days remaining, or turn an ordinal date back.'),
    tags: ['ordinal date', 'day number', 'weekday'],
    placeholder: msg('A date, or an ordinal date such as 2027-045'),
    run(input) {
      const ordinal = /^\s*(\d{4})-(\d{3})\s*$/.exec(input);
      let day;
      if (ordinal) {
        if (+ordinal[2] < 1 || +ordinal[2] > (isLeap(+ordinal[1]) ? 366 : 365)) throw badDate(input.trim());
        day = utc(+ordinal[1], 1, 1) / DAY + +ordinal[2] - 1;
      } else day = parseDay(input);
      const length = isLeap(civil(day).y) ? 366 : 365;
      return report([[t('Date'), dayText(day)], [t('Day of the year'), `${dayOfYear(day)}/${length}`], [t('Days remaining'), num(length - dayOfYear(day))], [t('Weekday'), weekdayName(day)], [t('Quarter'), `Q${Math.ceil(civil(day).m / 3)}`]]);
    },
    example: { in: '2027-045', out: 'Date: 2027-02-14\nDay of the year: 45/365\nDays remaining: 320\nWeekday: Sunday\nQuarter: Q1' },
  },
  {
    id: 'leap-year-checker', name: msg('Leap Year Checker'), cat: 'time',
    desc: msg('Check whether a year is a leap year and find the nearest leap years.'),
    tags: ['february 29'],
    run(input) {
      if (!/^\s*\d{1,5}\s*$/.test(input)) throw new ToolError(t('Enter a year.'));
      const year = Number(input);
      let before = year - 1;
      while (before > 0 && !isLeap(before)) before--;
      let after = year + 1;
      while (!isLeap(after)) after++;
      return report([[t('Year'), String(year)], [t('Result'), isLeap(year) ? t('Leap year') : t('Not a leap year')], before > 0 && [t('Previous leap year'), String(before)], [t('Next leap year'), String(after)]]);
    },
    example: { in: '2100', out: 'Year: 2100\nResult: Not a leap year\nPrevious leap year: 2096\nNext leap year: 2104' },
  },
  {
    id: 'calendar-generator', name: msg('Printable Text Calendar'), cat: 'time', in: 'none',
    desc: msg('Print a plain-text calendar for a month or a whole year, with optional week numbers.'),
    tags: ['cal', 'month calendar', 'ascii'],
    opts: [int('year', msg('Year (0 = this year)'), 0, { max: 9999 }), int('month', msg('First month (0 = this month)'), 0, { max: 12 }), int('count', msg('Number of months'), 1, { min: 1, max: 24 }),
      select('weekStart', msg('Week starts on'), [['1', msg('Monday')], ['0', msg('Sunday')], ['6', msg('Saturday')]]), bool('weeks', msg('Show ISO week numbers'))],
    run(_, o) {
      const now = new Date();
      const year = o.year || now.getFullYear();
      const month = o.month || now.getMonth() + 1;
      return Array.from({ length: o.count }, (_, i) => monthGrid(year + Math.floor((month - 1 + i) / 12), ((month - 1 + i) % 12) + 1, Number(o.weekStart), o.weeks)).join('\n\n');
    },
    example: { opts: { year: 2027, month: 2 }, out: '   February 2027\nMo Tu We Th Fr Sa Su\n 1  2  3  4  5  6  7\n 8  9 10 11 12 13 14\n15 16 17 18 19 20 21\n22 23 24 25 26 27 28' },
  },
  {
    id: 'date-range-list', name: msg('Date List Generator'), cat: 'time', in: 'none',
    desc: msg('List every date between two dates by day, week or month, filtered by weekday.'),
    tags: ['date sequence', 'schedule dates'],
    opts: [text('start', msg('Start'), '2027-01-01', { placeholder: dateHint }), text('end', msg('End'), '2027-01-07', { placeholder: dateHint }),
      int('interval', msg('Every'), 1, { min: 1, max: 1000 }), select('unit', msg('Unit'), [['day', msg('Days')], ['week', msg('Weeks')], ['month', msg('Months')]]),
      select('filter', msg('Include'), [['all', msg('All dates')], ['weekdays', msg('Weekdays only')], ['weekends', msg('Weekends only')]]),
      text('pattern', msg('Pattern'), 'YYYY-MM-DD')],
    run(_, o) {
      const a = parseDay(o.start);
      const b = parseDay(o.end);
      if (b < a) throw new ToolError(t('The end is before the start.'));
      const zone = getZone('UTC');
      const out = [];
      for (let i = 0; ; i++) {
        const day = o.unit === 'month' ? addMonths(a, i * o.interval) : a + i * o.interval * (o.unit === 'week' ? 7 : 1);
        if (day > b) break;
        if (i > 20000) throw new ToolError(t('That date range is too long.'));
        const weekend = [0, 6].includes(civil(day).dow);
        if (o.filter === 'all' || (o.filter === 'weekends') === weekend) out.push(formatPattern(day * DAY, zone, o.pattern));
      }
      if (!out.length) throw new ToolError(t('No dates match.'));
      return out.join('\n');
    },
    example: { opts: { filter: 'weekends' }, out: '2027-01-02\n2027-01-03' },
  },
  {
    id: 'nth-weekday-finder', name: msg('Nth Weekday of the Month'), cat: 'time', in: 'none',
    desc: msg('List dates such as the second Tuesday or last Friday of every month in a year.'),
    tags: ['recurring dates', 'patch tuesday', 'last friday'],
    opts: [select('which', msg('Occurrence'), [['1', msg('First')], ['2', msg('Second')], ['3', msg('Third')], ['4', msg('Fourth')], ['5', msg('Fifth')], ['last', msg('Last')]], '2'),
      select('weekday', msg('Weekday'), [['1', msg('Monday')], ['2', msg('Tuesday')], ['3', msg('Wednesday')], ['4', msg('Thursday')], ['5', msg('Friday')], ['6', msg('Saturday')], ['0', msg('Sunday')]], '2'),
      int('year', msg('Year (0 = this year)'), 0, { max: 9999 })],
    run(_, o) {
      const year = o.year || new Date().getFullYear();
      const out = [];
      for (let m = 1; m <= 12; m++) {
        const first = utc(year, m, 1) / DAY;
        const length = daysInMonth(year, m);
        let offset = mod(Number(o.weekday) - civil(first).dow, 7);
        if (o.which === 'last') while (offset + 7 < length) offset += 7;
        else offset += (Number(o.which) - 1) * 7;
        if (offset < length) out.push(dayText(first + offset));
      }
      return out.join('\n');
    },
    example: { opts: { year: 2027 }, match: /^2027-01-12\n2027-02-09\n/ },
  },

  // Cron
  {
    id: 'cron-explainer', name: msg('Cron Expression Explainer'), cat: 'time',
    desc: msg('Explain a cron schedule in plain English.'),
    tags: ['crontab', 'cron to text', 'schedule'],
    placeholder: msg('A cron expression such as 0 9 * * 1-5'),
    async run(input) {
      const explained = await explainCron(input);
      return needsEither(input) ? `${explained}\n${eitherNote()}` : explained;
    },
    example: { in: '0 9 * * 1-5', out: 'At 09:00, Monday through Friday' },
  },
  {
    id: 'cron-next-runs', name: msg('Cron Next Run Times'), cat: 'time',
    desc: msg('Calculate the next times a five-field cron schedule will run in any time zone.'),
    tags: ['crontab', 'schedule preview', 'next execution'],
    placeholder: msg('A cron expression such as 0 9 * * 1-5'),
    opts: [int('count', msg('Number of runs'), 10, { min: 1, max: 500 }), zoneOpt(), text('from', msg('Start after'), '', { placeholder: dateTimeHint, help: msg('Leave empty to start from now.') })],
    run(input, o) {
      const zone = getZone(o.zone);
      const from = o.from.trim() ? parseDateTime(o.from, zone) : Date.now();
      return nextRuns(input, zone, from, o.count).map((ms) => isoInZone(ms, zone)).join('\n');
    },
    example: { in: '0 0 13 * 5', opts: { count: 4, from: '2027-01-01' }, out: '2027-01-08T00:00:00+00:00\n2027-01-13T00:00:00+00:00\n2027-01-15T00:00:00+00:00\n2027-01-22T00:00:00+00:00' },
  },
  {
    id: 'cron-builder', name: msg('Cron Expression Builder'), cat: 'time', in: 'none',
    desc: msg('Build a cron expression from simple choices, with a plain-English description.'),
    tags: ['crontab generator', 'schedule'],
    opts: [
      select('frequency', msg('Repeat'), [['minutes', msg('Every few minutes')], ['hourly', msg('Every few hours')], ['daily', msg('Daily')], ['weekly', msg('Weekly')], ['monthly', msg('Monthly')], ['yearly', msg('Yearly')]], 'daily'),
      int('interval', msg('Interval (minutes or hours)'), 15, { min: 1, max: 59 }),
      int('minute', msg('Minute'), 0, { max: 59 }), int('hour', msg('Hour'), 9, { max: 23 }),
      text('weekdays', msg('Days of week'), '1-5', { help: msg('For weekly, for example 1-5 or mon,thu.') }),
      int('monthDay', msg('Day of month'), 1, { min: 1, max: 31 }), int('month', msg('Month'), 1, { min: 1, max: 12 }),
      bool('explain', msg('Add the description'), true),
    ],
    async run(_, o) {
      const every = (n) => (n > 1 ? `*/${n}` : '*');
      if (o.frequency === 'hourly' && o.interval > 23) throw new ToolError(t('The hour interval must be from 1 to 23.'));
      const expression = {
        minutes: `${every(o.interval)} * * * *`,
        hourly: `${o.minute} ${every(o.interval)} * * *`,
        daily: `${o.minute} ${o.hour} * * *`,
        weekly: `${o.minute} ${o.hour} * * ${o.weekdays.trim().replace(/\s+/g, '') || '1'}`,
        monthly: `${o.minute} ${o.hour} ${o.monthDay} * *`,
        yearly: `${o.minute} ${o.hour} ${o.monthDay} ${o.month} *`,
      }[o.frequency];
      parseCron(expression);
      if (!o.explain) return expression;
      const cycle = o.frequency === 'minutes' ? 60 : o.frequency === 'hourly' ? 24 : 0;
      const uneven = cycle && cycle % o.interval ? `\n${t('This interval does not divide evenly, so the last gap in each cycle is shorter.')}` : '';
      return `${expression}\n${await explainCron(expression)}${uneven}`;
    },
    example: { opts: { frequency: 'weekly', explain: false }, out: '0 9 * * 1-5' },
  },

  // Durations and hours
  {
    id: 'duration-formatter', name: msg('Duration Converter'), cat: 'time',
    desc: msg('Convert durations between seconds, clock time, words and ISO 8601.'),
    tags: ['seconds to hours', 'humanize duration', 'hh:mm:ss'],
    placeholder: msg('For example 5400, 1:30:00, 1h 30m or PT1H30M'),
    opts: [select('output', msg('Output'), [['report', msg('All formats')], ['seconds', msg('Seconds')], ['clock', msg('Clock time')], ['short', msg('Short')], ['words', msg('Words')], ['iso', 'ISO 8601']])],
    run(input, o) {
      const s = parseDuration(input);
      if (!Number.isFinite(s) || Math.abs(s) > 1e12) throw new ToolError(t('That duration is too long.'));
      const all = { seconds: String(Number(s.toFixed(3))), clock: clockText(s), short: compact(s), words: words(s), iso: isoDuration(s) };
      if (o.output !== 'report') return all[o.output];
      return report([[t('Seconds'), all.seconds], [t('Clock time'), all.clock], [t('Short'), all.short], [t('Words'), all.words], ['ISO 8601', all.iso], [t('Minutes'), num(s / 60, 4)], [t('Hours'), num(s / 3600, 4)], [t('Days'), num(s / 86400, 4)]]);
    },
    example: { in: '93784', match: /Clock time: 26:03:04\nShort: 1d 2h 3m 4s\nWords: 1 day, 2 hours, 3 minutes, 4 seconds\nISO 8601: P1DT2H3M4S/ },
  },
  {
    id: 'iso-duration-parser', name: msg('ISO 8601 Duration Parser'), cat: 'time',
    desc: msg('Break an ISO 8601 duration such as P3Y6M4DT12H30M5S into its parts.'),
    tags: ['PT1H', 'period'],
    run(input) {
      const d = parseIsoDuration(input);
      const rows = [[d.years, msg('Years')], [d.months, msg('Months')], [d.weeks, msg('Weeks')], [d.days, msg('Days')], [d.hours, msg('Hours')], [d.minutes, msg('Minutes')], [d.seconds, msg('Seconds')]].filter(([n]) => n).map(([n, name]) => [t(name), num(n, 9)]);
      const total = parseDuration(input.trim());
      return report([d.sign < 0 && t('Negative duration'), ...rows, [t('Total seconds'), num(total, 3)], (d.years || d.months) && t('The total uses average year and month lengths.')]);
    },
    example: { in: 'P1DT2H30M', out: 'Days: 1\nHours: 2\nMinutes: 30\nTotal seconds: 95,400' },
  },
  {
    id: 'sum-durations', name: msg('Add Up Durations'), cat: 'time', eachLine: false,
    desc: msg('Total a list of durations or clock times, one per line; start a line with - to subtract.'),
    tags: ['sum time', 'add hours and minutes', 'total time'],
    placeholder: msg('One per line, for example 1:30:00 or 45m'),
    run(input) {
      const list = input.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      if (!list.length) throw new ToolError(t('Enter a duration.'));
      const values = list.map(parseDuration);
      const total = values.reduce((a, b) => a + b, 0);
      return report([[t('Total'), clockText(total)], [t('Short'), compact(total)], [t('Hours'), num(total / 3600, 4)], [t('Count'), num(values.length)], [t('Mean'), clockText(Math.round((total / values.length) * 1000) / 1000)]]);
    },
    example: { in: '1:30:00\n45m\n-0:05:00', match: /Total: 02:10:00\nShort: 2h 10m/ },
  },
  {
    id: 'work-hours-calculator', name: msg('Work Hours Calculator'), cat: 'time', eachLine: false,
    desc: msg('Total a timesheet from lines such as 09:00-17:30 30, where the last number is break minutes.'),
    tags: ['timesheet', 'time card', 'overtime', 'pay'],
    placeholder: msg('One shift per line: 09:00-17:30 30'),
    opts: [{ id: 'rate', type: 'number', label: msg('Hourly rate (0 = skip)'), default: 0, min: 0, max: 1000000000 }],
    run(input, o) {
      let total = 0;
      const rows = input.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).map((line) => {
        const m = /^(?:(.*?)[:\s]\s+)?(\d[\d:.]*\s*(?:[ap]\.?m?\.?)?)\s*(?:-|–|to)\s*(\d[\d:.]*\s*(?:[ap]\.?m?\.?)?)(?:[\s,;]+(\d{1,4})\s*(?:m|min)?)?$/i.exec(line);
        const from = m && clockMinutes(m[2].replace('.', ':'));
        const to = m && clockMinutes(m[3].replace('.', ':'));
        if (from === null || to === null || !m) throw new ToolError(t('Could not read this shift: {line}', { line: line.slice(0, 80) }));
        // An end before the start means the shift ran past midnight.
        const minutes = (to < from ? to + 1440 : to) - from - Number(m[4] || 0);
        if (minutes < 0) throw new ToolError(t('The break is longer than the shift: {line}', { line: line.slice(0, 80) }));
        total += minutes;
        return `${line}  =  ${Math.floor(minutes / 60)}:${pad(minutes % 60)}`;
      });
      if (!rows.length) throw new ToolError(t('Enter some text first.'));
      return `${rows.join('\n')}\n\n${report([[t('Total'), `${Math.floor(total / 60)}:${pad(total % 60)}`], [t('Decimal hours'), num(total / 60)], o.rate > 0 && [t('Pay'), num((total / 60) * o.rate)]])}`;
    },
    example: { in: '09:00-17:30 30\n10pm - 6am', opts: { rate: 20 }, match: /Total: 16:00\nDecimal hours: 16\nPay: 320/ },
  },
  {
    id: 'decimal-hours-converter', name: msg('Decimal Hours Converter'), cat: 'time',
    desc: msg('Convert hours and minutes such as 7:45 to decimal hours such as 7.75, and back.'),
    tags: ['timesheet', 'minutes to decimal'],
    run(input) {
      const s = input.trim();
      const clock = /^(-)?(\d{1,7}):([0-5]\d)(?::([0-5]\d))?$/.exec(s);
      if (clock) return String(Number(((clock[1] ? -1 : 1) * (+clock[2] + clock[3] / 60 + (clock[4] || 0) / 3600)).toFixed(4)));
      if (!/^-?(\d{1,7}(\.\d+)?|\.\d+)$/.test(s)) throw new ToolError(t('Enter hours as 7:45 or 7.75.'));
      const minutes = Math.round(Math.abs(Number(s)) * 60);
      return `${Number(s) < 0 && minutes ? '-' : ''}${Math.floor(minutes / 60)}:${pad(minutes % 60)}`;
    },
    example: { in: '7:45', out: '7.75' },
  },

  // Other day numbering
  {
    id: 'excel-date-converter', name: msg('Spreadsheet Date Serial Converter'), cat: 'time',
    desc: msg('Convert spreadsheet date serial numbers to dates and dates back to serial numbers.'),
    tags: ['excel date', 'serial number', '1904'],
    opts: [select('system', msg('Date system'), [['1900', '1900'], ['1904', '1904']])],
    run(input, o) {
      const s = input.trim();
      const epoch = (o.system === '1904' ? utc(1904, 1, 1) : utc(1899, 12, 30)) / DAY;
      if (/^\d{1,7}(\.\d+)?$/.test(s)) {
        let serial = Number(s);
        if (serial > 2958465) throw new ToolError(t('That date is out of range.'));
        // The 1900 system counts a 29 February 1900 that never happened.
        if (o.system === '1900' && serial < 60) serial += 1;
        const ms = Math.round((epoch + serial) * 86400) * 1000;
        const out = new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
        return s.includes('.') ? out : out.slice(0, 10);
      }
      const ms = parseDateTime(s);
      let serial = ms / DAY - epoch;
      if (o.system === '1900' && serial < 61) serial -= 1;
      if (serial < 0) throw new ToolError(t('That date is out of range.'));
      return String(Number(serial.toFixed(10)));
    },
    example: { in: '46023', out: '2026-01-01' },
  },
  {
    id: 'julian-date-converter', name: msg('Julian Date Converter'), cat: 'time',
    desc: msg('Convert calendar dates to astronomical Julian dates and back (UTC).'),
    tags: ['jd', 'mjd', 'astronomy'],
    opts: [bool('modified', msg('Modified Julian date'))],
    run(input, o) {
      const s = input.trim();
      const shift = o.modified ? 40587 : 2440587.5;
      if (/^-?\d{1,8}(\.\d+)?$/.test(s)) {
        const date = new Date(Math.round((Number(s) - shift) * 86400) * 1000);
        if (!Number.isFinite(date.getTime())) throw new ToolError(t('That date is out of range.'));
        return date.toISOString().replace('.000Z', 'Z');
      }
      return String(Number((parseDateTime(s) / DAY + shift).toFixed(6)));
    },
    example: { in: '2000-01-01 12:00', out: '2451545' },
  },

  // Interactive clocks
  { id: 'world-clock', name: msg('World Clock'), cat: 'time', in: 'none', desc: msg('Watch the current time in the cities and time zones you choose.'), tags: ['time now', 'time zones'], ui: worldClockUi },
  { id: 'stopwatch', name: msg('Stopwatch'), cat: 'time', in: 'none', desc: msg('Time anything with an online stopwatch and lap times.'), tags: ['laps', 'chronometer'], ui: stopwatchUi },
  { id: 'countdown-timer', name: msg('Countdown Timer'), cat: 'time', in: 'none', desc: msg('Count down hours, minutes and seconds with a sound at the end.'), tags: ['alarm', 'kitchen timer'], ui: timerUi },
  { id: 'pomodoro-timer', name: msg('Pomodoro Timer'), cat: 'time', in: 'none', desc: msg('Work in focused rounds with short and long breaks.'), tags: ['focus', 'productivity'], ui: pomodoroUi },
];
