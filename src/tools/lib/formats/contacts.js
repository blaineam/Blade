// vCard (contacts) and iCalendar (events) to and from table rows.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';

const unfold = (text) => String(text || '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '');

const unescapeValue = (s) => s.replace(/\\([;,nN\\])/g, (_, c) => (c === 'n' || c === 'N' ? '\n' : c));
const escapeValue = (s) => String(s).replace(/\\/g, '\\\\').replace(/\r\n?|\n/g, '\\n').replace(/([;,])/g, '\\$1');
/** Splits on separators that are not escaped, then removes the escapes. */
const split = (s, separator) => {
  const out = [''];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && i + 1 < s.length) out[out.length - 1] += s[i] + s[++i];
    else if (s[i] === separator) out.push('');
    else out[out.length - 1] += s[i];
  }
  return out.map(unescapeValue);
};

function property(line) {
  const m = /^((?:[\w-]+\.)?[\w-]+)((?:;(?:[^;:"]|"[^"]*")*)*):(.*)$/.exec(line);
  if (!m) return null;
  return { name: m[1].replace(/^[\w-]+\./, '').toUpperCase(), params: m[2].toUpperCase(), rawParams: m[2], value: m[3] };
}

function decodeQuotedPrintable(s) {
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    const hex = s[i] === '=' && /^[0-9A-F]{2}$/i.exec(s.slice(i + 1, i + 3));
    if (hex) { bytes.push(parseInt(hex[0], 16)); i += 2; } else bytes.push(...new TextEncoder().encode(s[i]));
  }
  return new TextDecoder().decode(Uint8Array.from(bytes));
}

export const CONTACT_COLUMNS = ['name', 'first_name', 'last_name', 'organization', 'title', 'email', 'phone', 'address', 'url', 'birthday', 'note'];

export function readVcards(text) {
  // vCard 2.1 continues a quoted-printable value with a trailing "=".
  const source = unfold(text).replace(/(ENCODING=QUOTED-PRINTABLE[^\n]*)((?:=\n[^\n]*)+)/gi, (_, a, b) => a + b.replace(/=\n/g, ''));
  const cards = [];
  let card = null;
  const add = (key, value) => { if (value) card[key] = card[key] ? `${card[key]}; ${value}` : value; };
  for (const line of source.split('\n')) {
    if (/^BEGIN:VCARD\s*$/i.test(line)) { card = {}; continue; }
    if (/^END:VCARD\s*$/i.test(line)) { if (card) cards.push(card); card = null; continue; }
    const p = card && property(line);
    if (!p) continue;
    const raw = /QUOTED-PRINTABLE/.test(p.params) ? decodeQuotedPrintable(p.value) : p.value;
    if (p.name === 'FN') add('name', unescapeValue(raw));
    else if (p.name === 'N') { const [last, first] = split(raw, ';'); card.last_name = last || ''; card.first_name = first || ''; }
    else if (p.name === 'ORG') add('organization', split(raw, ';').filter(Boolean).join(', '));
    else if (p.name === 'TITLE') add('title', unescapeValue(raw));
    else if (p.name === 'EMAIL') add('email', unescapeValue(raw));
    else if (p.name === 'TEL') add('phone', unescapeValue(raw).replace(/^tel:/i, ''));
    else if (p.name === 'ADR') add('address', split(raw, ';').filter(Boolean).join(', '));
    else if (p.name === 'URL') add('url', unescapeValue(raw));
    else if (p.name === 'BDAY') add('birthday', raw);
    else if (p.name === 'NOTE') add('note', unescapeValue(raw));
    if (cards.length > 100_000) break;
  }
  if (!cards.length) throw new ToolError(t('No contacts were found. A vCard file starts with BEGIN:VCARD.'));
  for (const c of cards) c.name ||= [c.first_name, c.last_name].filter(Boolean).join(' ');
  return { header: CONTACT_COLUMNS.filter((k) => cards.some((c) => c[k])), rows: cards };
}

/** Content lines are folded at 75 bytes without splitting a character. */
export function fold(line) {
  const out = [''];
  let size = 0;
  for (const c of line) {
    const bytes = new TextEncoder().encode(c).length;
    if (size + bytes > 75) { out.push(' '); size = 1; }
    out[out.length - 1] += c;
    size += bytes;
  }
  return out.join('\r\n');
}

const ALIASES = {
  name: ['name', 'full name', 'fullname', 'full_name', 'display name'], first_name: ['first_name', 'first name', 'firstname', 'given name'],
  last_name: ['last_name', 'last name', 'lastname', 'surname', 'family name'], organization: ['organization', 'organisation', 'company', 'org'],
  title: ['title', 'job title', 'role'], email: ['email', 'e-mail', 'email address'], phone: ['phone', 'telephone', 'mobile', 'phone number', 'tel'],
  address: ['address', 'street address'], url: ['url', 'website', 'web'], birthday: ['birthday', 'bday', 'date of birth'], note: ['note', 'notes'],
};
const EVENT_ALIASES = {
  title: ['title', 'summary', 'subject', 'event', 'name'], start: ['start', 'start date', 'date', 'begin', 'dtstart'], end: ['end', 'end date', 'dtend'],
  location: ['location', 'place', 'where'], description: ['description', 'notes', 'details'], url: ['url', 'link'],
};

function picker(header, aliases) {
  const lower = header.map((x) => x.trim().toLowerCase());
  const at = Object.fromEntries(Object.entries(aliases).map(([key, names]) => [key, lower.findIndex((x) => names.includes(x))]));
  return { has: (key) => at[key] >= 0, get: (row, key) => (at[key] >= 0 ? String(row[at[key]] ?? '').trim() : '') };
}

export function writeVcards(table) {
  const pick = picker(table.header, ALIASES);
  if (!pick.has('name') && !pick.has('first_name') && !pick.has('last_name')) throw new ToolError(t('The table needs a column called {names}.', { names: 'name, first_name, last_name' }));
  return table.rows.map((row) => {
    const g = (k) => pick.get(row, k);
    let first = g('first_name');
    let last = g('last_name');
    const name = g('name') || [first, last].filter(Boolean).join(' ');
    if (!first && !last) { const words = name.split(/\s+/); if (words.length > 1) last = words.pop(); first = words.join(' '); }
    const lines = ['BEGIN:VCARD', 'VERSION:3.0', `N:${escapeValue(last)};${escapeValue(first)};;;`, `FN:${escapeValue(name)}`];
    const each = (value, make) => value.split(/\s*;\s*/).filter(Boolean).forEach((v) => lines.push(make(escapeValue(v))));
    if (g('organization')) lines.push(`ORG:${escapeValue(g('organization'))}`);
    if (g('title')) lines.push(`TITLE:${escapeValue(g('title'))}`);
    each(g('email'), (v) => `EMAIL:${v}`);
    each(g('phone'), (v) => `TEL:${v}`);
    if (g('address')) lines.push(`ADR:;;${escapeValue(g('address'))};;;;`);
    each(g('url'), (v) => `URL:${v}`);
    if (/^\d{4}-?\d{2}-?\d{2}$/.test(g('birthday'))) lines.push(`BDAY:${g('birthday')}`);
    if (g('note')) lines.push(`NOTE:${escapeValue(g('note'))}`);
    lines.push('END:VCARD');
    return lines.map(fold).join('\r\n');
  }).join('\r\n') + '\r\n';
}

const fromStamp = (value) => {
  const m = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)(Z?))?$/.exec(value.trim());
  if (!m) return value;
  return m[4] === undefined ? `${m[1]}-${m[2]}-${m[3]}` : `${m[1]}-${m[2]}-${m[3]} ${m[4]}:${m[5]}${m[6] === '00' ? '' : `:${m[6]}`}${m[7] ? 'Z' : ''}`;
};

export const EVENT_COLUMNS = ['title', 'start', 'end', 'time_zone', 'location', 'description', 'url', 'status', 'repeats', 'uid'];

export function readEvents(text) {
  const events = [];
  let event = null;
  let inner = 0;
  for (const line of unfold(text).split('\n')) {
    if (/^BEGIN:VEVENT\s*$/i.test(line)) { event = {}; inner = 0; continue; }
    if (/^END:VEVENT\s*$/i.test(line)) { if (event) events.push(event); event = null; continue; }
    if (!event) continue;
    // Alarms inside an event have their own descriptions.
    if (/^BEGIN:/i.test(line)) { inner++; continue; }
    if (/^END:/i.test(line)) { inner--; continue; }
    const p = !inner && property(line);
    if (!p) continue;
    if (p.name === 'SUMMARY') event.title = unescapeValue(p.value);
    else if (p.name === 'DTSTART' || p.name === 'DTEND') {
      event[p.name === 'DTSTART' ? 'start' : 'end'] = fromStamp(p.value);
      const zone = /;TZID=("[^"]*"|[^;]*)/i.exec(p.rawParams);
      if (zone) event.time_zone = zone[1].replace(/"/g, '');
    } else if (p.name === 'LOCATION') event.location = unescapeValue(p.value);
    else if (p.name === 'DESCRIPTION') event.description = unescapeValue(p.value);
    else if (p.name === 'URL') event.url = p.value;
    else if (p.name === 'STATUS') event.status = p.value;
    else if (p.name === 'RRULE') event.repeats = p.value;
    else if (p.name === 'UID') event.uid = p.value;
    if (events.length > 100_000) break;
  }
  if (!events.length) throw new ToolError(t('No events were found. A calendar file has BEGIN:VEVENT blocks.'));
  return { header: EVENT_COLUMNS.filter((k) => events.some((e) => e[k])), rows: events };
}

/** "2026-03-01" (all day), "2026-03-01 14:30" (local time) or with a trailing Z (UTC). */
function toStamp(value, row) {
  const m = /^(\d{4})-(\d\d?)-(\d\d?)(?:[ T](\d\d?):(\d\d)(?::(\d\d))?\s*(Z?))?$/i.exec(value);
  const bad = () => new ToolError(t('Row {row}: write dates as 2026-03-01 or 2026-03-01 14:30. Found “{value}”.', { row, value: value.slice(0, 40) }));
  if (!m) throw bad();
  const [, y, mo, d, h, mi, s = '0', z = ''] = m;
  const date = new Date(Date.UTC(+y, mo - 1, +d, +(h || 0), +(mi || 0), +s));
  if (date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== +d || +(h || 0) > 23 || +(mi || 0) > 59) throw bad();
  const stamp = date.toISOString().replace(/[-:]/g, '').slice(0, 15);
  return h === undefined ? { allDay: true, stamp: stamp.slice(0, 8), date } : { allDay: false, stamp: stamp + z.toUpperCase(), date };
}

export function writeEvents(table, { now = new Date() } = {}) {
  const pick = picker(table.header, EVENT_ALIASES);
  if (!pick.has('title') || !pick.has('start')) throw new ToolError(t('The table needs a column called {names}.', { names: 'title + start' }));
  const created = `${now.toISOString().replace(/[-:]/g, '').slice(0, 15)}Z`;
  const events = table.rows.map((row, i) => {
    const g = (k) => pick.get(row, k);
    const start = toStamp(g('start'), i + 1);
    let end = g('end') ? toStamp(g('end'), i + 1) : null;
    const lines = ['BEGIN:VEVENT', `UID:${i + 1}-${start.stamp}@blade`, `DTSTAMP:${created}`, `DTSTART${start.allDay ? ';VALUE=DATE' : ''}:${start.stamp}`];
    // For all-day events the end is the day after the last day.
    if (start.allDay) {
      const last = end?.date || start.date;
      end = { stamp: new Date(last.getTime() + 86_400_000).toISOString().replace(/-/g, '').slice(0, 8) };
    }
    if (end) lines.push(`DTEND${start.allDay ? ';VALUE=DATE' : ''}:${end.stamp}`);
    lines.push(`SUMMARY:${escapeValue(g('title'))}`);
    if (g('location')) lines.push(`LOCATION:${escapeValue(g('location'))}`);
    if (g('description')) lines.push(`DESCRIPTION:${escapeValue(g('description'))}`);
    if (/^https?:\/\/\S+$/.test(g('url'))) lines.push(`URL:${g('url')}`);
    lines.push('END:VEVENT');
    return lines.map(fold).join('\r\n');
  });
  return `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Blade//Table to calendar//EN\r\n${events.join('\r\n')}\r\nEND:VCALENDAR\r\n`;
}
