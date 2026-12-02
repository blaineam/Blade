// Marketing and SEO: campaign links, tags, structured data, copy checks, share links and metrics.
import { t, msg, getLanguage } from '../core/i18n.js';
import { ToolError, makeFile } from '../core/values.js';

// ---- helpers ---------------------------------------------------------------

const num = (n, max = 2, min = 0) => new Intl.NumberFormat(getLanguage(), { maximumFractionDigits: max, minimumFractionDigits: min }).format(n);
const money = (n) => num(n, 2, 2);
const pct = (ratio, digits = 2) => `${num(ratio * 100, digits)}%`;
const report = (rows) => rows.filter((r) => r || r === '').map((r) => (Array.isArray(r) ? `${r[0]}: ${r[1]}` : r)).join('\n');
const lines = (s) => String(s || '').split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
const need = (value, field) => {
  const s = String(value ?? '').trim();
  if (!s) throw new ToolError(t('Enter a value for: {field}', { field }));
  return s;
};
const positive = (value, field) => {
  if (!(value > 0)) throw new ToolError(t('{field} must be greater than zero.', { field }));
  return value;
};
const needText = (input) => {
  if (!String(input || '').trim()) throw new ToolError(t('Enter some text first.'));
  return String(input);
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const enc = (s) => encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
const query = (pairs) => pairs.filter(([, v]) => v !== '' && v != null).map(([k, v]) => `${k}=${enc(v)}`).join('&');

/** A validated web address. The string is kept as typed, apart from adding a missing https://. */
function webUrl(raw) {
  let s = String(raw || '').trim();
  if (!s) throw new ToolError(t('Enter a URL.'));
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s.replace(/^\/+/, '')}`;
  let url;
  try { url = new URL(s); } catch { throw new ToolError(t('That is not a valid URL: {url}', { url: s })); }
  if (!/^https?:$/.test(url.protocol) || /\s/.test(s) || !/[.[]|^localhost$/.test(url.hostname)) {
    throw new ToolError(t('That is not a valid URL: {url}', { url: s }));
  }
  return s;
}
const optionalUrl = (raw) => (String(raw || '').trim() ? webUrl(raw) : '');

const text = (id, label, def = '', extra = {}) => ({ id, type: 'text', label, default: def, ...extra });
const area = (id, label, def = '', extra = {}) => ({ id, type: 'textarea', label, default: def, ...extra });
const bool = (id, label, def = false) => ({ id, type: 'bool', label, default: def });
const select = (id, label, choices, def) => ({ id, type: 'select', label, choices, default: def ?? (Array.isArray(choices[0]) ? choices[0][0] : choices[0]) });
const number = (id, label, def, extra = {}) => ({ id, type: 'number', label, default: def, min: 0, max: 1e15, ...extra });
const int = (id, label, def, extra = {}) => ({ id, type: 'int', label, default: def, min: 0, max: 1e12, ...extra });

// ---- UTM -------------------------------------------------------------------

const UTM_KEYS = ['source', 'medium', 'campaign', 'term', 'content', 'id'];

function splitUrl(url) {
  const hashAt = url.indexOf('#');
  const hash = hashAt < 0 ? '' : url.slice(hashAt);
  const rest = hashAt < 0 ? url : url.slice(0, hashAt);
  const q = rest.indexOf('?');
  return { base: q < 0 ? rest : rest.slice(0, q), params: q < 0 ? [] : rest.slice(q + 1).split('&').filter(Boolean), hash };
}
const joinUrl = ({ base, params, hash }) => `${base}${params.length ? `?${params.join('&')}` : ''}${hash}`;
const safeDecode = (s) => { try { return decodeURIComponent(s.replace(/\+/g, ' ')); } catch { return s; } };
const paramName = (p) => safeDecode(p.split('=')[0]);

function addUtm(rawUrl, values, { lowercase = false, spaces = '%20' } = {}) {
  const parts = splitUrl(webUrl(rawUrl));
  const added = [];
  for (const key of UTM_KEYS) {
    let v = String(values[key] || '').trim();
    if (!v) continue;
    if (lowercase) v = v.toLowerCase();
    if (spaces !== '%20') v = v.replace(/\s+/g, spaces);
    // Template placeholders such as {{ad.id}} or {keyword} must reach the ad platform unencoded.
    added.push([`utm_${key}`, enc(v).replace(/%7B/g, '{').replace(/%7D/g, '}')]);
  }
  if (!added.length) throw new ToolError(t('Add at least one campaign value.'));
  const replaced = new Set(added.map(([k]) => k));
  parts.params = [...parts.params.filter((p) => !replaced.has(paramName(p))), ...added.map(([k, v]) => `${k}=${v}`)];
  return joinUrl(parts);
}

const TRACKING = /^(utm_[a-z_]+|gclid|gclsrc|dclid|gbraid|wbraid|fbclid|msclkid|ttclid|twclid|li_fat_id|igshid|mc_cid|mc_eid|yclid|_hsenc|_hsmi|mkt_tok|vero_id|oly_anon_id|oly_enc_id|s_cid|epik|rdt_cid|sccid)$/i;

function parseUtm(input) {
  const url = webUrl(input);
  const parts = splitUrl(url);
  const all = parts.params.map((p) => {
    const at = p.indexOf('=');
    return [safeDecode(at < 0 ? p : p.slice(0, at)), safeDecode(at < 0 ? '' : p.slice(at + 1))];
  });
  return {
    url: joinUrl({ ...parts, params: parts.params.filter((p) => !TRACKING.test(paramName(p))) }),
    tracking: all.filter(([k]) => TRACKING.test(k)),
    other: all.filter(([k]) => !TRACKING.test(k)),
  };
}

const csvCell = (v) => (/[",\n\r]/.test(v) ? `"${String(v).replace(/"/g, '""')}"` : String(v));

// ---- text measurement ------------------------------------------------------

const segmenter = () => new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const graphemes = (s) => [...segmenter().segment(s)].map((x) => x.segment);

// Advance widths (per 1000 em) of a Helvetica/Arial-style sans for printable ASCII, from space to ~.
const WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278,
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611,
  278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500,
  334, 260, 334, 584];
const WIDE = /[\u1100-\u115f\u2e80-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\ufe30-\ufe4f\uff00-\uff60\uffe0-\uffe6]|\p{Extended_Pictographic}/u;

export function pixelWidth(s, size) {
  let units = 0;
  for (const g of graphemes(String(s))) {
    if (WIDE.test(g)) { units += 1000; continue; }
    const code = g.normalize('NFD').charCodeAt(0);
    units += code >= 32 && code <= 126 ? WIDTHS[code - 32] : 556;
  }
  return Math.round((units * size) / 1000);
}

function truncateToWidth(s, size, max) {
  if (pixelWidth(s, size) <= max) return s;
  const parts = graphemes(s);
  while (parts.length && pixelWidth(`${parts.join('')} …`, size) > max) parts.pop();
  return `${parts.join('').replace(/\s+\S*$/, '') || parts.join('')} …`;
}

const SERP = { title: { size: 20, max: 580, chars: [30, 60] }, description: { size: 14, max: 920, chars: [70, 160] } };

function lengthVerdict(s, kind) {
  const spec = SERP[kind];
  const count = graphemes(s).length;
  const px = pixelWidth(s, spec.size);
  const verdict = px > spec.max ? t('Likely to be cut off') : count < spec.chars[0] ? t('Short: there is room for more') : t('Good length');
  return report([
    [t('Characters'), num(count)],
    [t('Estimated width'), t('{width} of about {max} px', { width: num(px), max: num(spec.max) })],
    [t('Result'), verdict],
  ]);
}

// Posts on X count most CJK characters and every emoji as 2, and every link as 23.
export function xLength(s) {
  let total = 0;
  const rest = String(s).normalize('NFC').replace(/https?:\/\/[^\s]+/gi, () => { total += 23; return ''; });
  for (const g of graphemes(rest)) {
    if (/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u20e3/u.test(g)) { total += 2; continue; }
    for (const ch of g) {
      const c = ch.codePointAt(0);
      total += c <= 4351 || (c >= 8192 && c <= 8205) || (c >= 8208 && c <= 8223) || (c >= 8242 && c <= 8247) ? 1 : 2;
    }
  }
  return total;
}

const LIMITS = [
  { id: 'x', label: () => t('X post (standard account)'), max: 280, count: xLength },
  { id: 'bluesky', label: () => t('Bluesky post'), max: 300 },
  { id: 'threads', label: () => t('Threads post'), max: 500 },
  { id: 'mastodon', label: () => t('Mastodon post (default server)'), max: 500 },
  { id: 'instagram', label: () => t('Instagram caption'), max: 2200 },
  { id: 'instagram-bio', label: () => t('Instagram bio'), max: 150 },
  { id: 'tiktok', label: () => t('TikTok caption'), max: 4000 },
  { id: 'linkedin', label: () => t('LinkedIn post'), max: 3000 },
  { id: 'linkedin-headline', label: () => t('LinkedIn headline'), max: 220 },
  { id: 'facebook', label: () => t('Facebook post'), max: 63206 },
  { id: 'youtube-title', label: () => t('YouTube title'), max: 100 },
  { id: 'youtube-description', label: () => t('YouTube description'), max: 5000 },
  { id: 'pinterest-title', label: () => t('Pinterest title'), max: 100 },
  { id: 'pinterest-description', label: () => t('Pinterest description'), max: 800 },
];

function splitThread(input, o) {
  const source = needText(input).trim();
  const measure = o.counting === 'x' ? xLength : (s) => graphemes(s).length;
  // Reserve room for the counter using the largest one a thread could need.
  const suffix = o.numbering === 'none' ? 0 : o.numbering === 'slash' ? 8 : 6;
  const room = o.limit - suffix;
  if (room < 10) throw new ToolError(t('The limit is too small.'));
  const posts = [];
  let current = '';
  const flush = () => { if (current.trim()) posts.push(current.trim()); current = ''; };
  const pieces = [];
  for (const paragraph of source.split(/\n\s*\n/)) {
    const sentences = o.sentences ? paragraph.match(/[^.!?。！？]+(?:[.!?。！？]+["'”’)\]]*|$)\s*/g) || [paragraph] : [paragraph];
    sentences.forEach((s, i) => pieces.push({ text: s.trim(), gap: i ? ' ' : '\n\n' }));
    if (o.paragraphs) pieces.push({ break: true });
  }
  const add = (piece, gap) => {
    const joined = current ? current + gap + piece : piece;
    if (measure(joined) <= room) { current = joined; return true; }
    return false;
  };
  for (const piece of pieces) {
    if (piece.break) { flush(); continue; }
    if (!piece.text || add(piece.text, piece.gap)) continue;
    flush();
    if (add(piece.text, '')) continue;
    for (const word of piece.text.split(/(?<=\s)/)) {
      const w = word.trim();
      if (!w) continue;
      if (add(w, ' ')) continue;
      flush();
      if (add(w, '')) continue;
      for (const g of graphemes(w)) if (!add(g, '')) { flush(); current = g; }
    }
  }
  flush();
  if (posts.length > 999) throw new ToolError(t('That text is too long to split.'));
  return posts.map((p, i) => (o.numbering === 'slash' ? `${p} ${i + 1}/${posts.length}` : o.numbering === 'start' ? `${i + 1}. ${p}` : p)).join('\n\n---\n\n');
}

// ---- hashtags --------------------------------------------------------------

const capital = (w) => w.charAt(0).toUpperCase() + w.slice(1);

function toHashtag(phrase, style) {
  const words = phrase.replace(/^#+/, '').replace(/['’]/g, '').split(/[^\p{L}\p{M}\p{N}_]+/u).filter(Boolean);
  if (!words.length) return '';
  let tag;
  if (style === 'lower') tag = words.join('').toLowerCase();
  else if (style === 'camel') tag = words.map((w, i) => (i ? capital(w.toLowerCase()) : w.toLowerCase())).join('');
  else if (style === 'underscore') tag = words.join('_').toLowerCase();
  else tag = words.map(capital).join('');
  return /^\p{N}+$/u.test(tag) ? '' : `#${tag}`;
}

// ---- keywords ----------------------------------------------

const STOP = new Set(('a about above after again against all am an and any are as at be because been before being below between both but by can could did do does doing down during each few for from further had has have having he her here hers herself him himself his how i if in into is it its itself just me more most my myself no nor not now of off on once only or other our ours ourselves out over own same she should so some such than that the their theirs them themselves then there these they this those through to too under until up very was we were what when where which while who whom why will with would you your yours yourself yourselves').split(' '));
const words = (s) => String(s).toLowerCase().match(/[\p{L}\p{M}\p{N}]+(?:['’-][\p{L}\p{M}\p{N}]+)*/gu) || [];

// ---- headline and subject heuristics ---------------------------------------

const POWER = new Set('amazing best bonus brilliant certified complete critical easy effortless essential exclusive expert fast free guaranteed hidden huge important incredible instantly insider limited new powerful proven quick remarkable revealed secret simple stunning surprising ultimate unique urgent valuable'.split(' '));
const EMOTION = new Set('afraid angry awesome beautiful boring brave confident crazy curious danger delight dread excited fail fear fun happy hate hope hurt joy love lucky mistake nervous never painful panic proud regret sad safe scary shocking smart struggle stupid success terrible thrilling trust warning win worry worst wrong'.split(' '));

function analyzeHeadline(input) {
  const headline = needText(input).trim();
  const list = words(headline);
  const chars = graphemes(headline).length;
  const power = list.filter((w) => POWER.has(w));
  const emotion = list.filter((w) => EMOTION.has(w));
  const common = list.filter((w) => STOP.has(w)).length;
  const checks = [
    [25, chars >= 40 && chars <= 65, t('Length is 40 to 65 characters')],
    [20, list.length >= 6 && list.length <= 12, t('Has 6 to 12 words')],
    [10, /\d/.test(headline), t('Contains a number')],
    [15, power.length > 0, t('Contains a power word')],
    [10, emotion.length > 0, t('Contains an emotional word')],
    [10, /^(how|why|what|when|where|which|who)\b|\?$|\b(you|your)\b/i.test(headline), t('Asks a question, explains how, or addresses the reader')],
    [10, !/\b[A-Z]{4,}\b.*\b[A-Z]{4,}\b|!!|\?!/.test(headline), t('Avoids shouting capitals and stacked punctuation')],
  ];
  const score = checks.reduce((s, [w, ok]) => s + (ok ? w : 0), 0);
  return report([
    [t('Score'), `${score}/100`],
    [t('Characters'), num(chars)],
    [t('Words'), num(list.length)],
    [t('Common words'), pct(list.length ? common / list.length : 0, 0)],
    power.length && [t('Power words'), power.join(', ')],
    emotion.length && [t('Emotional words'), emotion.join(', ')],
    '',
    ...checks.map(([weight, ok, label]) => `${ok ? '✓' : '✗'} ${label} (${weight})`),
    '',
    t('This score is a simple checklist, not a prediction of clicks.'),
  ]);
}

const SPAM = ['100% free', 'act now', 'apply now', 'buy now', 'call now', 'cash bonus', 'cheap', 'click here', 'congratulations', 'credit card', 'double your', 'earn money', 'free gift', 'free money', 'guarantee', 'limited time', 'make money', 'no cost', 'no obligation', 'order now', 'risk free', 'risk-free', 'urgent', 'winner', 'you have been selected', '$$$'];

function checkSubject(input) {
  const subject = needText(input).trim();
  const chars = graphemes(subject).length;
  const lower = subject.toLowerCase();
  const spam = SPAM.filter((p) => lower.includes(p));
  const emoji = graphemes(subject).filter((g) => /\p{Extended_Pictographic}/u.test(g)).length;
  const letters = subject.match(/\p{L}/gu) || [];
  const upper = letters.filter((c) => c !== c.toLowerCase()).length;
  const notes = [];
  if (chars > 60) notes.push(t('Over 60 characters: many inboxes will cut it off.'));
  else if (chars > 40) notes.push(t('Over 40 characters: phones may cut it off.'));
  if (chars < 15) notes.push(t('Very short: say what is inside.'));
  if (spam.length) notes.push(t('Phrases often seen in spam: {list}', { list: spam.join(', ') }));
  if (letters.length > 5 && upper / letters.length > 0.5) notes.push(t('Mostly capital letters.'));
  if ((subject.match(/!/g) || []).length > 1) notes.push(t('More than one exclamation mark.'));
  if (emoji > 1) notes.push(t('More than one emoji.'));
  if (/^(re|fwd?):/i.test(subject)) notes.push(t('Looks like a reply or forward. Faking that loses trust.'));
  return report([
    [t('Characters'), num(chars)],
    [t('Words'), num(words(subject).length)],
    [t('Preview on a phone (about 40 characters)'), graphemes(subject).slice(0, 40).join('')],
    '',
    ...(notes.length ? notes.map((n) => `• ${n}`) : [t('No common problems found.')]),
  ]);
}

// ---- structured data -------------------------------------------------------

function prune(value) {
  if (Array.isArray(value)) {
    const out = value.map(prune).filter((v) => v !== undefined);
    return out.length ? out : undefined;
  }
  if (value && typeof value === 'object') {
    const entries = Object.entries(value).map(([k, v]) => [k, prune(v)]).filter(([, v]) => v !== undefined);
    return entries.some(([k]) => k !== '@type') ? Object.fromEntries(entries) : undefined;
  }
  if (typeof value === 'string') return value.trim() || undefined;
  return value ?? undefined;
}

function jsonLd(type, body, o) {
  const json = JSON.stringify({ '@context': 'https://schema.org', '@type': type, ...prune(body) }, null, 2).replace(/</g, '\\u003c');
  return o.wrap ? `<script type="application/ld+json">\n${json}\n</script>` : json;
}

const wrapOpt = bool('wrap', msg('Wrap in a script tag'), true);
const isoDate = (value) => {
  const s = String(value || '').trim();
  if (s && !/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?(Z|[+-]\d{2}:?\d{2})?)?$/.test(s)) throw new ToolError(t('Write dates as YYYY-MM-DD: {value}', { value: s }));
  return s.replace(' ', 'T');
};
const rating = (value, count) => (count > 0 ? { '@type': 'AggregateRating', ratingValue: value, ratingCount: count } : undefined);
const ratingOpts = [
  number('ratingValue', msg('Average rating'), 0, { max: 5 }),
  int('ratingCount', msg('Number of ratings (0 = leave out)'), 0),
];
const minutes = (n) => (n > 0 ? `PT${Math.floor(n / 60) ? `${Math.floor(n / 60)}H` : ''}${n % 60 ? `${n % 60}M` : ''}` : '');
const cells = (line) => line.split('|').map((s) => s.trim());

function schemaTool(id, name, desc, type, opts, build, example, extra = {}) {
  return {
    id, name, desc, cat: 'marketing', in: 'none', tags: ['json-ld', 'schema.org', 'structured data', 'rich results'],
    opts: [...opts, wrapOpt],
    run: (_, o) => jsonLd(typeof type === 'function' ? type(o) : type, build(o), o),
    example, ...extra,
  };
}

function parseFaq(input) {
  const pairs = [];
  const source = needText(input).trim();
  if (/^\s*Q[:.]/im.test(source)) {
    let current = null;
    let field = 'q';
    for (const line of source.split(/\r?\n/)) {
      const m = /^\s*([QA])[:.]\s*(.*)$/i.exec(line);
      if (m && m[1].toUpperCase() === 'Q') { current = { q: m[2], a: '' }; pairs.push(current); field = 'q'; }
      else if (m && current) { field = 'a'; current.a += m[2]; }
      else if (current && line.trim()) current[field] += `${current[field] ? ' ' : ''}${line.trim()}`;
    }
  } else {
    for (const block of source.split(/\n\s*\n/)) {
      const [q, ...a] = lines(block);
      if (q) pairs.push({ q, a: a.join(' ') });
    }
  }
  if (!pairs.length || pairs.some((p) => !p.q || !p.a)) throw new ToolError(t('Every question needs an answer.'));
  return pairs;
}

// ---- robots.txt ------------------------------------------------------------

/** Wildcard path matching without a backtracking regular expression. */
function robotsMatch(pattern, path) {
  const anchored = pattern.endsWith('$');
  const parts = (anchored ? pattern.slice(0, -1) : pattern).split('*');
  if (!path.startsWith(parts[0])) return false;
  let at = parts[0].length;
  for (let i = 1; i < parts.length; i++) {
    if (anchored && i === parts.length - 1) return path.length - parts[i].length >= at && path.endsWith(parts[i]);
    const found = path.indexOf(parts[i], at);
    if (found < 0) return false;
    at = found + parts[i].length;
  }
  return !anchored || at === path.length;
}

export function testRobots(source, agent, path) {
  const groups = [];
  let current = null;
  let open = false;
  source.split(/\r?\n/).forEach((raw, index) => {
    const m = /^\s*([A-Za-z-]+)\s*:\s*(.*)$/.exec(raw.replace(/#.*/, '').trim());
    if (!m) return;
    const key = m[1].toLowerCase();
    const value = m[2].trim();
    if (key === 'user-agent') {
      if (!open) { current = { agents: [], rules: [] }; groups.push(current); open = true; }
      current.agents.push(value.toLowerCase());
    } else if (key === 'allow' || key === 'disallow') {
      open = false;
      if (current && value) current.rules.push({ allow: key === 'allow', path: value, line: index + 1 });
    }
  });
  const name = agent.toLowerCase();
  let best = -1;
  for (const g of groups) for (const a of g.agents) if (a !== '*' && name.includes(a)) best = Math.max(best, a.length);
  const chosen = groups.filter((g) => (best < 0 ? g.agents.includes('*') : g.agents.some((a) => a.length === best && name.includes(a))));
  let hit = null;
  for (const rule of chosen.flatMap((g) => g.rules)) {
    if (!robotsMatch(rule.path, path)) continue;
    if (!hit || rule.path.length > hit.path.length || (rule.path.length === hit.path.length && rule.allow)) hit = rule;
  }
  return { allowed: !hit || hit.allow, rule: hit };
}

const xmlEsc = (s) => esc(s).replace(/'/g, '&apos;');

// ---- phone, mail, calendar, contact ----------------------------------------

function phoneDigits(raw) {
  const s = need(raw, t('Phone number')).replace(/[\s().-]/g, '');
  if (!/^\+?\d{3,18}$/.test(s)) throw new ToolError(t('That is not a valid phone number.'));
  return s;
}
function intlPhone(raw) {
  const digits = phoneDigits(raw).replace(/^\+|^00/, '');
  if (digits.startsWith('0')) throw new ToolError(t('Include the country code, for example +44.'));
  return digits;
}
const linkOutput = (url, label, o) => (o.format === 'html' ? `<a href="${esc(url)}">${esc(label || url)}</a>` : o.format === 'markdown' ? `[${(label || url).replace(/[[\]\\]/g, '\\$&')}](${url})` : url);
const linkOpts = [
  select('format', msg('Output format'), [['url', 'URL'], ['html', 'HTML'], ['markdown', 'Markdown']]),
  text('linkText', msg('Link text')),
];

function mailtoUrl(to, o) {
  const address = (s) => String(s || '').split(/[,;\s]+/).filter(Boolean).map((a) => {
    if (!/^[^@\s<>]+@[^@\s<>]+$/.test(a)) throw new ToolError(t('That is not a valid email address: {value}', { value: a }));
    return enc(a).replace(/%40/g, '@').replace(/%2B/g, '+');
  }).join(',');
  const q = [['cc', address(o.cc)], ['bcc', address(o.bcc)]].filter(([, v]) => v).map(([k, v]) => `${k}=${v}`);
  if (o.subject) q.push(`subject=${enc(o.subject)}`);
  if (o.body) q.push(`body=${enc(o.body.replace(/\\n/g, '\n').replace(/\r?\n/g, '\r\n'))}`);
  return `mailto:${address(to)}${q.length ? `?${q.join('&')}` : ''}`;
}

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** Offset in ms of an IANA zone at an instant. */
function zoneOffset(zone, ms) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(ms).map((p) => [p.type, p.value]));
  return Date.UTC(+parts.year, parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - Math.floor(ms / 1000) * 1000;
}

function eventTimes(o) {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{1,2}):(\d{2}))?$/.exec(need(o.start, t('Start')));
  const bad = () => new ToolError(t('Write the start as YYYY-MM-DD HH:MM.'));
  if (!m) throw bad();
  const [, y, mo, d, hh = '0', mm = '0'] = m;
  const wall = Date.UTC(+y, mo - 1, +d, +hh, +mm);
  const check = new Date(wall);
  if (check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== +d || +hh > 23 || +mm > 59) throw bad();
  if (o.allDay) {
    const day = (ms) => new Date(ms).toISOString().slice(0, 10).replace(/-/g, '');
    return { allDay: true, start: day(wall), end: day(wall + Math.max(1, Math.ceil(o.duration / 1440)) * 86400000) };
  }
  if (!m[4]) throw bad();
  const zone = String(o.zone || 'UTC').trim();
  let first;
  try { first = wall - zoneOffset(zone, wall); } catch { throw new ToolError(t('Unknown time zone: {zone}', { zone })); }
  const start = wall - zoneOffset(zone, first);
  const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '');
  return { allDay: false, start: stamp(start), end: stamp(start + o.duration * 60000), startMs: start, endMs: start + o.duration * 60000 };
}

const icsText = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Content lines are folded at 75 octets without splitting a character. */
function fold(line) {
  const out = [];
  let current = '';
  let size = 0;
  for (const ch of line) {
    const bytes = new TextEncoder().encode(ch).length;
    if (size + bytes > 75) { out.push(current); current = ' '; size = 1; }
    current += ch;
    size += bytes;
  }
  out.push(current);
  return out.join('\r\n');
}

const eventOpts = [
  text('title', msg('Event title'), 'Team meeting'),
  text('start', msg('Start'), '2027-01-15 14:00', { placeholder: msg('YYYY-MM-DD HH:MM') }),
  int('duration', msg('Duration in minutes'), 60, { min: 1, max: 525600 }),
  text('zone', msg('Time zone'), 'UTC', { help: msg('A name such as Europe/Paris or America/New_York.') }),
  bool('allDay', msg('All-day event')),
  text('location', msg('Location')),
  area('details', msg('Description')),
  text('url', 'URL'),
];

function buildIcs(o) {
  const title = need(o.title, t('Event title'));
  const times = eventTimes(o);
  let hash = 0;
  for (const c of `${title}|${times.start}|${o.location}`) hash = (Math.imul(hash, 31) + c.charCodeAt(0)) >>> 0;
  const kind = times.allDay ? ';VALUE=DATE' : '';
  return `${[
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Blade//Calendar//EN', 'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:${times.start}-${hash.toString(16)}@blade`,
    `DTSTAMP:${new Date().toISOString().replace(/[-:]|\.\d{3}/g, '')}`,
    `DTSTART${kind}:${times.start}`,
    `DTEND${kind}:${times.end}`,
    `SUMMARY:${icsText(title)}`,
    o.location && `LOCATION:${icsText(o.location)}`,
    o.details && `DESCRIPTION:${icsText(o.details)}`,
    o.url && `URL:${webUrl(o.url)}`,
    o.reminder > 0 && `BEGIN:VALARM\r\nACTION:DISPLAY\r\nDESCRIPTION:${icsText(title)}\r\nTRIGGER:-PT${o.reminder}M\r\nEND:VALARM`,
    'END:VEVENT', 'END:VCALENDAR',
  ].filter(Boolean).flatMap((l) => l.split('\r\n')).map(fold).join('\r\n')}\r\n`;
}

function calendarLinks(o) {
  const title = need(o.title, t('Event title'));
  const times = eventTimes(o);
  const details = [o.details, optionalUrl(o.url)].filter(Boolean).join('\n\n');
  const iso = (s) => `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}${s.length > 8 ? `T${s.slice(9, 11)}:${s.slice(11, 13)}:${s.slice(13, 15)}Z` : ''}`;
  const outlook = (host) => `https://${host}/calendar/0/deeplink/compose?${query([['path', '/calendar/action/compose'], ['rru', 'addevent'], ['subject', title], ['startdt', iso(times.start)], ['enddt', iso(times.end)], ['allday', times.allDay ? 'true' : ''], ['location', o.location], ['body', details]])}`;
  return [
    `Google Calendar\nhttps://calendar.google.com/calendar/render?${query([['action', 'TEMPLATE'], ['text', title]])}&dates=${times.start}/${times.end}${[['location', o.location], ['details', details]].filter(([, v]) => v).map(([k, v]) => `&${k}=${enc(v)}`).join('')}`,
    `Outlook.com\n${outlook('outlook.live.com')}`,
    `Microsoft 365\n${outlook('outlook.office.com')}`,
    `Yahoo Calendar\nhttps://calendar.yahoo.com/?${query([['v', '60'], ['title', title], ['st', times.start], ['et', times.end], ['dur', times.allDay ? 'allday' : ''], ['in_loc', o.location], ['desc', details]])}`,
  ].join('\n\n');
}

const SHARE = [
  ['X', (u, s) => `https://twitter.com/intent/tweet?${query([['url', u], ['text', s]])}`],
  ['Facebook', (u) => `https://www.facebook.com/sharer/sharer.php?${query([['u', u]])}`],
  ['LinkedIn', (u) => `https://www.linkedin.com/sharing/share-offsite/?${query([['url', u]])}`],
  ['Reddit', (u, s) => `https://www.reddit.com/submit?${query([['url', u], ['title', s]])}`],
  ['WhatsApp', (u, s) => `https://wa.me/?${query([['text', [s, u].filter(Boolean).join(' ')]])}`],
  ['Telegram', (u, s) => `https://t.me/share/url?${query([['url', u], ['text', s]])}`],
  ['Bluesky', (u, s) => `https://bsky.app/intent/compose?${query([['text', [s, u].filter(Boolean).join(' ')]])}`],
  ['Threads', (u, s) => `https://www.threads.net/intent/post?${query([['text', [s, u].filter(Boolean).join(' ')]])}`],
  ['Pinterest', (u, s) => `https://pinterest.com/pin/create/button/?${query([['url', u], ['description', s]])}`],
  ['Hacker News', (u, s) => `https://news.ycombinator.com/submitlink?${query([['u', u], ['t', s]])}`],
  ['Email', (u, s) => `mailto:?${query([['subject', s], ['body', u]])}`],
];

const hexColor = (s, fallback) => (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(String(s).trim()) ? String(s).trim() : fallback);

function signatureHtml(o) {
  const name = need(o.fullName, t('Name'));
  const accent = hexColor(o.color, '#0b6f86');
  const link = (href, label) => `<a href="${esc(href)}" style="color:${accent};text-decoration:none">${esc(label)}</a>`;
  const role = [o.jobTitle, o.company].filter(Boolean).map(esc).join(' · ');
  const contacts = [
    o.email && link(`mailto:${o.email.trim()}`, o.email.trim()),
    o.phone && link(`tel:${o.phone.replace(/[^\d+]/g, '')}`, o.phone),
    o.website && link(webUrl(o.website), o.website.replace(/^https?:\/\//i, '').replace(/\/$/, '')),
  ].filter(Boolean).join(' &nbsp;|&nbsp; ');
  const socials = lines(o.links).map((l) => {
    const [label, href] = cells(l);
    return link(webUrl(href || label), href ? label : label.replace(/^https?:\/\//i, ''));
  }).join(' &nbsp;|&nbsp; ');
  const logo = optionalUrl(o.logo);
  const rows = [
    `<div style="font-size:16px;font-weight:bold;color:#1a1a1a">${esc(name)}</div>`,
    role && `<div style="color:#555555">${role}</div>`,
    contacts && `<div style="margin-top:6px">${contacts}</div>`,
    o.address && `<div style="color:#555555">${esc(o.address)}</div>`,
    socials && `<div style="margin-top:6px">${socials}</div>`,
  ].filter(Boolean);
  return [
    '<table cellpadding="0" cellspacing="0" border="0" style="font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:1.5">',
    '  <tr>',
    logo && `    <td style="vertical-align:top;padding-right:14px"><img src="${esc(logo)}" alt="${esc(o.company || name)}" width="${o.logoWidth}" style="display:block;border:0"></td>`,
    `    <td style="vertical-align:top;border-left:3px solid ${accent};padding-left:14px">`,
    ...rows.map((r) => `      ${r}`),
    '    </td>',
    '  </tr>',
    '</table>',
  ].filter(Boolean).join('\n');
}

const vcardText = (s) => String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

// ---- statistics ------------------------------------------------------------

/** Standard normal cumulative distribution. */
export function normalCdf(z) {
  const x = Math.abs(z) / Math.SQRT2;
  const k = 1 / (1 + 0.5 * x);
  const erfc = k * Math.exp(-x * x - 1.26551223 + k * (1.00002368 + k * (0.37409196 + k * (0.09678418 + k * (-0.18628806
    + k * (0.27886807 + k * (-1.13520398 + k * (1.48851587 + k * (-0.82215223 + k * 0.17087277)))))))));
  return z >= 0 ? 1 - erfc / 2 : erfc / 2;
}

/** Inverse of the standard normal distribution, by bisection. */
export function normalQuantile(p) {
  let low = -10;
  let high = 10;
  for (let i = 0; i < 80; i++) {
    const mid = (low + high) / 2;
    if (normalCdf(mid) < p) low = mid; else high = mid;
  }
  return (low + high) / 2;
}

export function sampleSize(baseline, target, alpha, power, twoSided = true) {
  const za = normalQuantile(1 - alpha / (twoSided ? 2 : 1));
  const zb = normalQuantile(power);
  const mean = (baseline + target) / 2;
  return Math.ceil((za * Math.sqrt(2 * mean * (1 - mean)) + zb * Math.sqrt(baseline * (1 - baseline) + target * (1 - target))) ** 2 / (target - baseline) ** 2);
}

function metric(id, name, desc, tags, opts, build, match) {
  return { id, name, desc, cat: 'marketing', in: 'none', tags, opts, run: (_, o) => report(build(o)), example: { match } };
}

// ---- previews --------------------------------------------------------------

function styled(h, tag, css, ...children) {
  const el = h(tag, ...children);
  for (const [k, v] of Object.entries(css)) el.style.setProperty(k, v);
  return el;
}

function serpView(el, _, o, { h }) {
  let host = o.url.trim();
  try {
    const u = new URL(webUrl(o.url));
    host = [u.hostname, ...u.pathname.split('/').filter(Boolean)].join(' › ');
  } catch { /* shown as typed */ }
  el.append(styled(h, 'div', { background: '#fff', color: '#202124', 'border-radius': '10px', padding: '14px 16px', 'max-width': '632px', 'font-family': 'Arial, sans-serif', border: '1px solid #dadce0' },
    styled(h, 'div', { 'font-size': '12px', 'overflow-wrap': 'anywhere' }, host),
    styled(h, 'div', { 'font-size': '20px', color: '#1a0dab', margin: '4px 0', 'line-height': '1.3' }, truncateToWidth(o.title, SERP.title.size, SERP.title.max)),
    styled(h, 'div', { 'font-size': '14px', color: '#4d5156', 'line-height': '1.58' }, truncateToWidth(o.description, SERP.description.size, SERP.description.max))));
}

// The preview never fetches the image: it shows a placeholder with its address.
function cardView(el, _, o, { h, t: tr }) {
  let host = '';
  try { host = new URL(webUrl(o.url)).hostname; } catch { /* no URL yet */ }
  el.append(styled(h, 'div', { border: '1px solid var(--line)', 'border-radius': '14px', overflow: 'hidden', 'max-width': '520px', background: 'var(--surface)' },
    styled(h, 'div', { 'aspect-ratio': '1.91 / 1', display: 'flex', 'flex-direction': 'column', 'justify-content': 'center', 'align-items': 'center', padding: '12px', background: 'var(--surface-2)', color: 'var(--muted)', 'text-align': 'center', 'overflow-wrap': 'anywhere' },
      h('strong', tr('Image placeholder')), h('small', o.image)),
    styled(h, 'div', { padding: '10px 14px' },
      h('small', host),
      styled(h, 'div', { 'font-weight': '700', 'overflow-wrap': 'anywhere' }, o.title),
      styled(h, 'div', { color: 'var(--muted)', 'font-size': '.85rem', 'overflow-wrap': 'anywhere' }, o.description))));
}

const SAMPLE_PAGE = [
  text('title', msg('Title'), 'Blade: a web toolbox that runs in your browser'),
  area('description', msg('Description'), 'Hundreds of free tools for developers, designers and marketers. Nothing is uploaded, there are no ads, and it works offline.'),
  text('url', 'URL', 'https://example.com/tools'),
];

const APP_FIELDS = {
  apple: [['name', () => t('App name'), 30], ['subtitle', () => t('Subtitle'), 30], ['keywords', () => t('Keywords'), 100], ['promo', () => t('Promotional text'), 170], ['description', () => t('Description'), 4000], ['notes', () => t('Release notes'), 4000]],
  play: [['name', () => t('App name'), 30], ['short', () => t('Short description'), 80], ['description', () => t('Description'), 4000], ['notes', () => t('Release notes'), 500]],
};

// ---- the tools -------------------------------------------------------------

export default [
  // Campaign links
  {
    id: 'utm-builder', name: msg('UTM Builder'), cat: 'marketing',
    desc: msg('Add UTM campaign parameters to a URL, or to many URLs with one per line.'),
    tags: ['campaign url', 'tracking link', 'analytics', 'bulk utm'],
    opts: [
      text('source', msg('Source'), '', { placeholder: 'newsletter' }),
      text('medium', msg('Medium'), '', { placeholder: 'email' }),
      text('campaign', msg('Campaign name'), '', { placeholder: 'spring_sale' }),
      text('term', msg('Term')),
      text('content', msg('Content')),
      text('id', msg('Campaign ID')),
      bool('lowercase', msg('Lowercase values')),
      select('spaces', msg('Replace spaces with'), ['%20', '_', '-'], '_'),
    ],
    run: (input, o) => (input.includes('\n') ? input.split(/\r?\n/).map((l) => (l.trim() ? addUtm(l, o, o) : '')).join('\n') : addUtm(input, o, o)),
    example: { in: 'https://example.com/page?ref=1#top', opts: { source: 'newsletter', medium: 'email', campaign: 'Spring Sale', lowercase: true }, out: 'https://example.com/page?ref=1&utm_source=newsletter&utm_medium=email&utm_campaign=spring_sale#top' },
  },
  {
    id: 'utm-parser', name: msg('UTM Parser'), cat: 'marketing',
    desc: msg('Break a campaign URL into its tracking parameters, other parameters and clean address.'),
    tags: ['inspect link', 'click id', 'query string'],
    opts: [select('format', msg('Output format'), [['report', msg('Report')], ['json', 'JSON']])],
    run(input, o) {
      const r = parseUtm(input);
      if (o.format === 'json') return JSON.stringify({ url: r.url, tracking: Object.fromEntries(r.tracking), other: Object.fromEntries(r.other) }, null, 2);
      return report([
        [t('Clean URL'), r.url], '',
        t('Tracking parameters'),
        ...(r.tracking.length ? r.tracking.map(([k, v]) => `  ${k} = ${v}`) : [`  ${t('None')}`]), '',
        t('Other parameters'),
        ...(r.other.length ? r.other.map(([k, v]) => `  ${k} = ${v}`) : [`  ${t('None')}`]),
      ]);
    },
    example: { in: 'https://example.com/?id=7&utm_source=ads&gclid=abc', match: /Clean URL: https:\/\/example\.com\/\?id=7\n[\s\S]*utm_source = ads[\s\S]*gclid = abc/ },
  },
  {
    id: 'utm-link-list', name: msg('UTM Link List'), cat: 'marketing',
    desc: msg('Make one tagged link for each channel in a list, as plain links or a CSV table.'),
    tags: ['bulk campaign', 'variants', 'spreadsheet'],
    eachLine: false,
    opts: [
      area('variants', msg('Variants, one per line: source, medium, content'), 'newsletter, email\nlinkedin, social, post-a\nlinkedin, social, post-b'),
      text('campaign', msg('Campaign name'), 'launch'),
      select('format', msg('Output format'), [['links', msg('Links only')], ['csv', 'CSV']], 'csv'),
      bool('lowercase', msg('Lowercase values'), true),
      select('spaces', msg('Replace spaces with'), ['%20', '_', '-'], '_'),
    ],
    run(input, o) {
      const urls = lines(needText(input));
      const variants = lines(o.variants).map((l) => l.split(/\s*[,\t|]\s*/));
      if (!variants.length) throw new ToolError(t('Add at least one campaign value.'));
      if (urls.length * variants.length > 20000) throw new ToolError(t('That would make too many rows.'));
      const rows = urls.flatMap((url) => variants.map(([source = '', medium = '', content = '']) => ({
        source, medium, content, link: addUtm(url, { source, medium, content, campaign: o.campaign }, o),
      })));
      if (o.format === 'links') return rows.map((r) => r.link).join('\n');
      return ['source,medium,campaign,content,url', ...rows.map((r) => [r.source, r.medium, o.campaign, r.content, r.link].map(csvCell).join(','))].join('\n');
    },
    example: { in: 'example.com', opts: { variants: 'news, email', campaign: 'launch' }, out: 'source,medium,campaign,content,url\nnews,email,launch,,https://example.com?utm_source=news&utm_medium=email&utm_campaign=launch' },
  },
  {
    id: 'campaign-name-builder', name: msg('Campaign Name Builder'), cat: 'marketing', in: 'none',
    desc: msg('Build consistent campaign names from date, brand, channel, audience and offer.'),
    tags: ['naming convention', 'taxonomy', 'utm_campaign'],
    opts: [
      text('date', msg('Date or period'), '2027-q1'),
      text('brand', msg('Brand or product'), 'Blade'),
      text('region', msg('Region'), 'US'),
      text('channel', msg('Channel'), 'Paid Social'),
      text('objective', msg('Objective'), 'Signups'),
      text('audience', msg('Audience')),
      text('offer', msg('Offer or creative')),
      select('separator', msg('Separator'), ['_', '-', '|', '.'], '_'),
      bool('lowercase', msg('Lowercase values'), true),
    ],
    run(_, o) {
      const join = o.separator === '-' ? '' : '-';
      const parts = ['date', 'brand', 'region', 'channel', 'objective', 'audience', 'offer']
        .map((k) => o[k].trim()).filter(Boolean)
        .map((v) => v.replace(/[^\p{L}\p{M}\p{N}]+/gu, join || '-').replace(/^-+|-+$/g, ''))
        .map((v) => (o.separator === '-' ? v : v.split(o.separator).join(join)));
      if (!parts.length) throw new ToolError(t('Add at least one campaign value.'));
      const name = parts.join(o.separator);
      return o.lowercase ? name.toLowerCase() : name;
    },
    example: { out: '2027-q1_blade_us_paid-social_signups' },
  },

  // Page tags and search
  {
    id: 'meta-tag-generator', name: msg('Meta Tag Generator'), cat: 'marketing', in: 'none',
    desc: msg('Generate the essential HTML head tags: title, description, robots, viewport and canonical.'),
    tags: ['seo', 'html head', 'noindex'],
    opts: [
      ...SAMPLE_PAGE,
      text('author', msg('Author')),
      bool('index', msg('Allow search indexing'), true),
      bool('follow', msg('Allow following links'), true),
      bool('base', msg('Include charset and viewport'), true),
      text('themeColor', msg('Theme color'), '', { placeholder: '#0b6f86' }),
    ],
    run(_, o) {
      const meta = (name, content) => content && `<meta name="${name}" content="${esc(content)}">`;
      const url = optionalUrl(o.url);
      return [
        o.base && '<meta charset="utf-8">',
        o.base && '<meta name="viewport" content="width=device-width, initial-scale=1">',
        `<title>${esc(need(o.title, t('Title')))}</title>`,
        meta('description', o.description.trim()),
        meta('author', o.author),
        meta('robots', `${o.index ? 'index' : 'noindex'}, ${o.follow ? 'follow' : 'nofollow'}`),
        meta('theme-color', o.themeColor),
        url && `<link rel="canonical" href="${esc(url)}">`,
      ].filter(Boolean).join('\n');
    },
    example: { opts: { title: 'A & B', description: '', url: '', base: false }, out: '<title>A &amp; B</title>\n<meta name="robots" content="index, follow">' },
  },
  {
    id: 'social-card-tags', name: msg('Open Graph & Twitter Card Generator'), cat: 'marketing', in: 'none',
    desc: msg('Create Open Graph and Twitter card tags with a preview of the shared link.'),
    tags: ['og tags', 'social preview', 'link preview', 'x card'],
    opts: [
      ...SAMPLE_PAGE,
      text('image', msg('Image URL'), 'https://example.com/card.png'),
      text('imageAlt', msg('Image description')),
      text('siteName', msg('Site name')),
      select('type', msg('Type'), ['website', 'article', 'product', 'profile']),
      select('card', msg('Card style'), [['summary_large_image', msg('Large image')], ['summary', msg('Summary')]]),
      text('handle', msg('X account'), '', { placeholder: '@name' }),
      text('locale', msg('Locale'), '', { placeholder: 'en_US' }),
    ],
    run(_, o) {
      const url = optionalUrl(o.url);
      const image = optionalUrl(o.image);
      const tag = (attr, key, value) => value && `<meta ${attr}="${key}" content="${esc(value)}">`;
      const handle = o.handle.trim() && `@${o.handle.trim().replace(/^@/, '')}`;
      return [
        tag('property', 'og:type', o.type),
        tag('property', 'og:title', need(o.title, t('Title'))),
        tag('property', 'og:description', o.description.trim()),
        tag('property', 'og:url', url),
        tag('property', 'og:image', image),
        image && tag('property', 'og:image:alt', o.imageAlt),
        tag('property', 'og:site_name', o.siteName),
        tag('property', 'og:locale', o.locale),
        tag('name', 'twitter:card', o.card),
        tag('name', 'twitter:site', handle),
        tag('name', 'twitter:title', o.title.trim()),
        tag('name', 'twitter:description', o.description.trim()),
        tag('name', 'twitter:image', image),
        image && tag('name', 'twitter:image:alt', o.imageAlt),
      ].filter(Boolean).join('\n');
    },
    view: cardView,
    example: { match: /og:title[\s\S]*twitter:card" content="summary_large_image"/ },
  },
  {
    id: 'serp-preview', name: msg('Search Result Preview'), cat: 'marketing', in: 'none',
    desc: msg('Preview how a page may look in search results, with estimated pixel widths.'),
    tags: ['serp', 'snippet', 'google preview', 'title tag'],
    opts: SAMPLE_PAGE,
    run: (_, o) => `${t('Title')}\n${lengthVerdict(o.title.trim(), 'title')}\n\n${t('Description')}\n${lengthVerdict(o.description.trim(), 'description')}\n\n${t('Widths are estimates. Search engines may rewrite or shorten what they show.')}`,
    view: serpView,
    example: { match: /Characters: 46[\s\S]*Good length/ },
  },
  {
    id: 'title-length-checker', name: msg('Title Tag Length Checker'), cat: 'marketing',
    desc: msg('Check the character count and estimated pixel width of a page title.'),
    tags: ['seo title', 'pixel width'],
    run: (input) => lengthVerdict(needText(input).trim(), 'title'),
    example: { in: 'Free Online Tools That Respect Your Privacy', match: /Characters: 43[\s\S]*Good length/ },
  },
  {
    id: 'meta-description-checker', name: msg('Meta Description Length Checker'), cat: 'marketing',
    desc: msg('Check the character count and estimated pixel width of a meta description.'),
    tags: ['seo description', 'pixel width'],
    run: (input) => lengthVerdict(needText(input).trim(), 'description'),
    example: { in: 'Too short.', match: /Characters: 10[\s\S]*Short/ },
  },
  {
    id: 'canonical-tag', name: msg('Canonical Tag Generator'), cat: 'marketing',
    desc: msg('Turn URLs into canonical link tags or HTTP Link headers, with optional cleanup.'),
    tags: ['rel canonical', 'duplicate content'],
    opts: [
      bool('stripTracking', msg('Remove tracking parameters'), true),
      bool('stripQuery', msg('Remove all parameters')),
      select('format', msg('Output format'), [['html', 'HTML'], ['header', msg('HTTP header')]]),
    ],
    run(input, o) {
      let url = webUrl(input).replace(/#.*$/, '');
      if (o.stripTracking) url = parseUtm(url).url;
      if (o.stripQuery) url = url.replace(/\?.*$/, '');
      return o.format === 'header' ? `Link: <${url}>; rel="canonical"` : `<link rel="canonical" href="${esc(url)}">`;
    },
    example: { in: 'https://example.com/a?utm_source=x#top', out: '<link rel="canonical" href="https://example.com/a">' },
  },
  {
    id: 'hreflang-generator', name: msg('Hreflang Tag Generator'), cat: 'marketing', eachLine: false,
    desc: msg('Create hreflang tags from lines of language code and URL, as HTML, headers or sitemap XML.'),
    tags: ['international seo', 'alternate language', 'x-default'],
    opts: [select('format', msg('Output format'), [['html', 'HTML'], ['header', msg('HTTP header')], ['sitemap', msg('Sitemap XML')]])],
    run(input, o) {
      const seen = new Set();
      const list = lines(needText(input)).map((line) => {
        const m = /^(\S+?)[\s,|]+(\S+)$/.exec(line);
        if (!m || !/^(x-default|[a-z]{2,3}(-[a-z]{4})?(-([a-z]{2}|\d{3}))?)$/i.test(m[1])) throw new ToolError(t('Each line needs a language code and a URL: {line}', { line }));
        const code = m[1].toLowerCase().split('-').map((p, i) => (i === 0 ? p : m[1].toLowerCase() === 'x-default' ? p : p.length === 4 ? capital(p) : p.toUpperCase())).join('-');
        if (seen.has(code)) throw new ToolError(t('Duplicate language code: {code}', { code }));
        seen.add(code);
        return [code, webUrl(m[2])];
      });
      const links = (indent, tag) => list.map(([c, u]) => `${indent}<${tag} rel="alternate" hreflang="${c}" href="${esc(u)}"${tag === 'link' ? '>' : '/>'}`).join('\n');
      if (o.format === 'header') return `Link: ${list.map(([c, u]) => `<${u}>; rel="alternate"; hreflang="${c}"`).join(', ')}`;
      if (o.format === 'sitemap') {
        return list.filter(([c]) => c !== 'x-default').map(([, u]) => `<url>\n  <loc>${xmlEsc(u)}</loc>\n${links('  ', 'xhtml:link')}\n</url>`).join('\n');
      }
      return links('', 'link');
    },
    example: { in: 'en-us https://example.com/\nfr https://example.com/fr/', out: '<link rel="alternate" hreflang="en-US" href="https://example.com/">\n<link rel="alternate" hreflang="fr" href="https://example.com/fr/">' },
  },
  {
    id: 'robots-txt-tester', name: msg('robots.txt Tester'), cat: 'marketing', eachLine: false,
    desc: msg('Check whether a crawler may fetch a path according to your robots.txt rules.'),
    tags: ['crawler', 'blocked url', 'validator'],
    placeholder: msg('Paste robots.txt here'),
    opts: [text('agent', msg('Crawler name'), 'Googlebot'), text('path', msg('Path or URL to test'), '/')],
    run(input, o) {
      needText(input);
      let path = o.path.trim() || '/';
      if (/^https?:\/\//i.test(path)) { const u = new URL(webUrl(path)); path = u.pathname + u.search; } else if (!path.startsWith('/')) path = `/${path}`;
      const r = testRobots(input, o.agent.trim() || '*', path);
      return report([
        [t('Path'), path],
        [t('Result'), r.allowed ? t('Allowed') : t('Blocked')],
        [t('Matching rule'), r.rule ? `${r.rule.allow ? 'Allow' : 'Disallow'}: ${r.rule.path} (${t('line {line}', { line: r.rule.line })})` : t('None')],
      ]);
    },
    example: { in: 'User-agent: *\nDisallow: /private/\nAllow: /private/open/', opts: { path: '/private/a.html' }, match: /Result: Blocked\nMatching rule: Disallow: \/private\/ \(line 2\)/ },
  },
  {
    id: 'sitemap-generator', name: msg('XML Sitemap Generator'), cat: 'marketing', eachLine: false,
    desc: msg('Turn a list of URLs into an XML sitemap, with duplicates removed.'),
    tags: ['sitemap.xml', 'seo', 'urlset'],
    opts: [
      text('lastmod', msg('Last modified date'), '', { placeholder: msg('YYYY-MM-DD') }),
      select('changefreq', msg('Change frequency'), [['', msg('Leave out')], ['always', msg('Always')], ['hourly', msg('Hourly')], ['daily', msg('Daily')], ['weekly', msg('Weekly')], ['monthly', msg('Monthly')], ['yearly', msg('Yearly')], ['never', msg('Never')]], ''),
      text('priority', msg('Priority (0.0 to 1.0)')),
      bool('download', msg('Download as a file')),
    ],
    run(input, o) {
      const urls = [...new Set(lines(needText(input)).map(webUrl))];
      if (urls.length > 50000) throw new ToolError(t('A sitemap can list at most 50,000 URLs.'));
      if (o.priority && !(Number(o.priority) >= 0 && Number(o.priority) <= 1)) throw new ToolError(t('Priority must be between 0.0 and 1.0.'));
      const extra = [['lastmod', isoDate(o.lastmod)], ['changefreq', o.changefreq], ['priority', o.priority.trim()]].filter(([, v]) => v).map(([k, v]) => `    <${k}>${xmlEsc(v)}</${k}>\n`).join('');
      const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls.map((u) => `  <url>\n    <loc>${xmlEsc(new URL(u).href)}</loc>\n${extra}  </url>\n`).join('')}</urlset>\n`;
      return o.download ? makeFile('sitemap.xml', xml) : xml;
    },
    example: { in: 'https://example.com/\nhttps://example.com/a?b=1&c=2', match: /<loc>https:\/\/example\.com\/a\?b=1&amp;c=2<\/loc>/ },
  },
  {
    id: 'sitemap-url-extractor', name: msg('Sitemap URL Extractor'), cat: 'marketing', eachLine: false,
    desc: msg('Pull the list of URLs out of an XML sitemap or sitemap index.'),
    tags: ['sitemap to list', 'loc'],
    run(input) {
      const found = [...needText(input).matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\]]+?)(?:\]\]>)?\s*<\/loc>/gi)].map((m) => m[1].trim()
        .replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e])));
      if (!found.length) throw new ToolError(t('No URLs were found.'));
      return found.join('\n');
    },
    example: { in: '<urlset><url><loc>https://example.com/?a=1&amp;b=2</loc></url></urlset>', out: 'https://example.com/?a=1&b=2' },
  },

  // Structured data
  schemaTool('schema-article', msg('Article Schema Generator'), msg('Create JSON-LD structured data for an article, blog post or news story.'),
    (o) => o.type,
    [
      select('type', msg('Type'), ['Article', 'BlogPosting', 'NewsArticle']),
      text('headline', msg('Headline'), 'How to build a faster website'),
      area('description', msg('Description')),
      text('author', msg('Author'), 'Jane Doe'),
      text('published', msg('Date published'), '2027-01-15', { placeholder: msg('YYYY-MM-DD') }),
      text('modified', msg('Date modified'), '', { placeholder: msg('YYYY-MM-DD') }),
      text('image', msg('Image URL')),
      text('publisher', msg('Publisher')),
      text('url', msg('Page URL')),
    ],
    (o) => ({
      headline: need(o.headline, t('Headline')), description: o.description,
      author: { '@type': 'Person', name: o.author }, datePublished: isoDate(o.published), dateModified: isoDate(o.modified),
      image: optionalUrl(o.image), publisher: { '@type': 'Organization', name: o.publisher }, mainEntityOfPage: optionalUrl(o.url),
    }),
    { match: /"@type": "Article"[\s\S]*"datePublished": "2027-01-15"/ }),
  schemaTool('schema-product', msg('Product Schema Generator'), msg('Create JSON-LD structured data for a product with price, stock and rating.'),
    'Product',
    [
      text('productName', msg('Product name'), 'Steel Water Bottle'),
      area('description', msg('Description')),
      text('image', msg('Image URL')),
      text('brand', msg('Brand')),
      text('sku', 'SKU'),
      text('gtin', 'GTIN'),
      text('price', msg('Price'), '24.90'),
      text('currency', msg('Currency code'), 'USD'),
      select('availability', msg('Availability'), [['InStock', msg('In stock')], ['OutOfStock', msg('Out of stock')], ['PreOrder', msg('Pre-order')], ['BackOrder', msg('Back order')]]),
      text('url', msg('Page URL')),
      ...ratingOpts,
    ],
    (o) => ({
      name: need(o.productName, t('Product name')), description: o.description, image: optionalUrl(o.image),
      brand: { '@type': 'Brand', name: o.brand }, sku: o.sku, gtin: o.gtin,
      offers: o.price.trim() ? { '@type': 'Offer', price: o.price.trim(), priceCurrency: o.currency.trim().toUpperCase(), availability: `https://schema.org/${o.availability}`, url: optionalUrl(o.url) } : undefined,
      aggregateRating: rating(o.ratingValue, o.ratingCount),
    }),
    { match: /"priceCurrency": "USD"/ }),
  {
    id: 'schema-faq', name: msg('FAQ Schema Generator'), cat: 'marketing', eachLine: false,
    desc: msg('Create FAQPage JSON-LD from questions and answers, written as Q: and A: lines or blank-line blocks.'),
    tags: ['json-ld', 'structured data', 'questions'],
    opts: [wrapOpt],
    run: (input, o) => jsonLd('FAQPage', { mainEntity: parseFaq(input).map((p) => ({ '@type': 'Question', name: p.q, acceptedAnswer: { '@type': 'Answer', text: p.a } })) }, o),
    example: { in: 'Q: Is it free?\nA: Yes.', match: /"name": "Is it free\?"[\s\S]*"text": "Yes\."/ },
  },
  schemaTool('schema-local-business', msg('Local Business Schema Generator'), msg('Create JSON-LD structured data for a local business with address and opening hours.'),
    (o) => o.type,
    [
      select('type', msg('Type'), ['LocalBusiness', 'Restaurant', 'Store', 'CafeOrCoffeeShop', 'Dentist', 'MedicalBusiness', 'HairSalon', 'AutoRepair', 'Hotel', 'ProfessionalService']),
      text('businessName', msg('Business name'), 'Corner Bakery'),
      text('street', msg('Street address')),
      text('city', msg('City'), 'Springfield'),
      text('state', msg('State or region')),
      text('postal', msg('Postal code')),
      text('country', msg('Country code'), 'US'),
      text('phone', msg('Phone number')),
      text('url', msg('Website')),
      text('image', msg('Image URL')),
      text('priceRange', msg('Price range'), '', { placeholder: '$$' }),
      text('latitude', msg('Latitude')),
      text('longitude', msg('Longitude')),
      area('hours', msg('Opening hours, one per line'), 'Mo-Fr 08:00-18:00\nSa 09:00-14:00'),
    ],
    (o) => ({
      name: need(o.businessName, t('Business name')),
      address: { '@type': 'PostalAddress', streetAddress: o.street, addressLocality: o.city, addressRegion: o.state, postalCode: o.postal, addressCountry: o.country },
      telephone: o.phone, url: optionalUrl(o.url), image: optionalUrl(o.image), priceRange: o.priceRange,
      geo: o.latitude.trim() && o.longitude.trim() ? { '@type': 'GeoCoordinates', latitude: Number(o.latitude) || 0, longitude: Number(o.longitude) || 0 } : undefined,
      openingHours: lines(o.hours),
    }),
    { match: /"openingHours": \[\n\s+"Mo-Fr 08:00-18:00"/ }),
  schemaTool('schema-organization', msg('Organization Schema Generator'), msg('Create JSON-LD structured data for a company or organization and its profiles.'),
    'Organization',
    [
      text('orgName', msg('Organization name'), 'Example Co'),
      text('url', msg('Website'), 'https://example.com'),
      text('logo', msg('Logo URL')),
      area('description', msg('Description')),
      area('profiles', msg('Profile URLs, one per line')),
      text('email', msg('Email')),
      text('phone', msg('Phone number')),
      text('contactType', msg('Contact type'), 'customer service'),
    ],
    (o) => ({
      name: need(o.orgName, t('Organization name')), url: optionalUrl(o.url), logo: optionalUrl(o.logo), description: o.description,
      sameAs: lines(o.profiles).map(webUrl),
      contactPoint: o.email.trim() || o.phone.trim() ? { '@type': 'ContactPoint', contactType: o.contactType, email: o.email, telephone: o.phone } : undefined,
    }),
    { match: /"name": "Example Co"/ }),
  {
    id: 'schema-breadcrumb', name: msg('Breadcrumb Schema Generator'), cat: 'marketing', eachLine: false,
    desc: msg('Create BreadcrumbList JSON-LD from lines of page name and URL separated by a bar.'),
    tags: ['json-ld', 'structured data', 'navigation'],
    opts: [wrapOpt],
    run: (input, o) => jsonLd('BreadcrumbList', {
      itemListElement: lines(needText(input)).map((line, i) => {
        const [name, url] = cells(line);
        return { '@type': 'ListItem', position: i + 1, name, item: optionalUrl(url) };
      }),
    }, o),
    example: { in: 'Home | https://example.com/\nTools', match: /"position": 2,\n\s+"name": "Tools"/ },
  },
  schemaTool('schema-event', msg('Event Schema Generator'), msg('Create JSON-LD structured data for an in-person or online event.'),
    'Event',
    [
      text('eventName', msg('Event title'), 'Product Launch'),
      area('description', msg('Description')),
      text('start', msg('Start'), '2027-03-01T18:00', { placeholder: msg('YYYY-MM-DD HH:MM') }),
      text('end', msg('End'), '', { placeholder: msg('YYYY-MM-DD HH:MM') }),
      select('mode', msg('Attendance'), [['Offline', msg('In person')], ['Online', msg('Online')], ['Mixed', msg('In person and online')]]),
      select('status', msg('Status'), [['EventScheduled', msg('Scheduled')], ['EventCancelled', msg('Cancelled')], ['EventPostponed', msg('Postponed')], ['EventRescheduled', msg('Rescheduled')], ['EventMovedOnline', msg('Moved online')]]),
      text('venue', msg('Venue name'), 'City Hall'),
      text('address', msg('Street address')),
      text('onlineUrl', msg('Online event URL')),
      text('image', msg('Image URL')),
      text('organizer', msg('Organizer')),
      text('price', msg('Price')),
      text('currency', msg('Currency code'), 'USD'),
      text('ticketUrl', msg('Ticket URL')),
    ],
    (o) => {
      const place = { '@type': 'Place', name: o.venue, address: o.address };
      const online = o.onlineUrl.trim() ? { '@type': 'VirtualLocation', url: webUrl(o.onlineUrl) } : undefined;
      return {
        name: need(o.eventName, t('Event title')), description: o.description,
        startDate: isoDate(need(o.start, t('Start'))), endDate: isoDate(o.end),
        eventAttendanceMode: `https://schema.org/${o.mode}EventAttendanceMode`, eventStatus: `https://schema.org/${o.status}`,
        location: o.mode === 'Offline' ? place : o.mode === 'Online' ? online : [place, online],
        image: optionalUrl(o.image), organizer: { '@type': 'Organization', name: o.organizer },
        offers: o.price.trim() ? { '@type': 'Offer', price: o.price.trim(), priceCurrency: o.currency.trim().toUpperCase(), url: optionalUrl(o.ticketUrl) } : undefined,
      };
    },
    { match: /"startDate": "2027-03-01T18:00"/ }),
  schemaTool('schema-recipe', msg('Recipe Schema Generator'), msg('Create JSON-LD structured data for a recipe with ingredients, steps and times.'),
    'Recipe',
    [
      text('recipeName', msg('Recipe name'), 'Tomato Soup'),
      area('description', msg('Description')),
      text('image', msg('Image URL')),
      text('author', msg('Author')),
      int('prep', msg('Preparation time in minutes'), 10, { max: 100000 }),
      int('cook', msg('Cooking time in minutes'), 30, { max: 100000 }),
      text('servings', msg('Servings'), '4'),
      text('category', msg('Category')),
      text('cuisine', msg('Cuisine')),
      text('calories', msg('Calories per serving')),
      area('ingredients', msg('Ingredients, one per line'), '6 tomatoes\n1 onion'),
      area('steps', msg('Steps, one per line'), 'Chop the vegetables.\nSimmer and blend.'),
      ...ratingOpts,
    ],
    (o) => ({
      name: need(o.recipeName, t('Recipe name')), description: o.description, image: optionalUrl(o.image),
      author: { '@type': 'Person', name: o.author }, prepTime: minutes(o.prep), cookTime: minutes(o.cook), totalTime: minutes(o.prep + o.cook),
      recipeYield: o.servings, recipeCategory: o.category, recipeCuisine: o.cuisine,
      nutrition: o.calories.trim() ? { '@type': 'NutritionInformation', calories: `${o.calories.trim()} calories` } : undefined,
      recipeIngredient: lines(o.ingredients), recipeInstructions: lines(o.steps).map((s) => ({ '@type': 'HowToStep', text: s })),
      aggregateRating: rating(o.ratingValue, o.ratingCount),
    }),
    { match: /"totalTime": "PT40M"/ }),
  schemaTool('schema-how-to', msg('How-To Schema Generator'), msg('Create JSON-LD structured data for step-by-step instructions.'),
    'HowTo',
    [
      text('howtoName', msg('Title'), 'How to change a bike tube'),
      area('description', msg('Description')),
      int('total', msg('Total time in minutes'), 20, { max: 100000 }),
      area('supplies', msg('Supplies, one per line')),
      area('tools', msg('Tools, one per line')),
      area('steps', msg('Steps, one per line'), 'Remove the wheel.\nSwap the tube.\nRefit the wheel.'),
    ],
    (o) => {
      if (!lines(o.steps).length) throw new ToolError(t('Enter a value for: {field}', { field: t('Steps, one per line') }));
      return {
        name: need(o.howtoName, t('Title')), description: o.description, totalTime: minutes(o.total),
        supply: lines(o.supplies).map((name) => ({ '@type': 'HowToSupply', name })), tool: lines(o.tools).map((name) => ({ '@type': 'HowToTool', name })),
        step: lines(o.steps).map((s, i) => ({ '@type': 'HowToStep', position: i + 1, text: s })),
      };
    },
    { match: /"totalTime": "PT20M"/ }),
  schemaTool('schema-software-app', msg('Software App Schema Generator'), msg('Create JSON-LD structured data for a mobile, desktop or web application.'),
    'SoftwareApplication',
    [
      text('appName', msg('App name'), 'Blade'),
      area('description', msg('Description')),
      text('os', msg('Operating system'), 'Web'),
      text('category', msg('Category'), 'DeveloperApplication'),
      text('price', msg('Price'), '0'),
      text('currency', msg('Currency code'), 'USD'),
      text('url', msg('Website')),
      text('version', msg('Version')),
      ...ratingOpts,
    ],
    (o) => ({
      name: need(o.appName, t('App name')), description: o.description, operatingSystem: o.os, applicationCategory: o.category,
      url: optionalUrl(o.url), softwareVersion: o.version,
      offers: o.price.trim() ? { '@type': 'Offer', price: o.price.trim(), priceCurrency: o.currency.trim().toUpperCase() } : undefined,
      aggregateRating: rating(o.ratingValue, o.ratingCount),
    }),
    { match: /"@type": "SoftwareApplication"/ }),
  schemaTool('schema-video', msg('Video Schema Generator'), msg('Create VideoObject JSON-LD with thumbnail, upload date and length.'),
    'VideoObject',
    [
      text('videoName', msg('Title'), 'Product tour'),
      area('description', msg('Description'), 'A short tour of the product.'),
      text('thumbnail', msg('Thumbnail URL'), 'https://example.com/thumb.jpg'),
      text('uploaded', msg('Upload date'), '2027-01-15', { placeholder: msg('YYYY-MM-DD') }),
      int('seconds', msg('Length in seconds'), 95, { max: 1000000 }),
      text('contentUrl', msg('Video file URL')),
      text('embedUrl', msg('Embed URL')),
    ],
    (o) => ({
      name: need(o.videoName, t('Title')), description: o.description, thumbnailUrl: optionalUrl(o.thumbnail), uploadDate: isoDate(o.uploaded),
      duration: o.seconds ? `PT${Math.floor(o.seconds / 60) ? `${Math.floor(o.seconds / 60)}M` : ''}${o.seconds % 60 ? `${o.seconds % 60}S` : ''}` : '',
      contentUrl: optionalUrl(o.contentUrl), embedUrl: optionalUrl(o.embedUrl),
    }),
    { match: /"duration": "PT1M35S"/ }),

  // Copy
  {
    id: 'social-character-counter', name: msg('Social Media Character Counter'), cat: 'marketing', eachLine: false,
    desc: msg('Count your text against the character limits of the major social networks.'),
    tags: ['post length', 'caption limit', 'tweet'],
    run(input) {
      needText(input);
      const plain = graphemes(input).length;
      return [
        report([[t('Characters'), num(plain)], [t('Words'), num(words(input).length)], [t('Hashtags'), num((input.match(/(?<![\p{L}\p{N}_&])#[\p{L}\p{M}\p{N}_]+/gu) || []).length)]]),
        '',
        ...LIMITS.map((l) => {
          const n = l.count ? l.count(input) : plain;
          return `${n <= l.max ? '✓' : '✗'} ${l.label()}: ${num(n)}/${num(l.max)}`;
        }),
        '',
        t('Platforms change their limits from time to time.'),
      ].join('\n');
    },
    example: { in: 'Hello world #launch', match: /✓ X post \(standard account\): 19\/280/ },
  },
  {
    id: 'x-post-counter', name: msg('X Post Length Counter'), cat: 'marketing',
    desc: msg('Count a post the way X does: links count as 23 and wide characters and emoji as 2.'),
    tags: ['tweet', 'twitter', '280'],
    opts: [int('limit', msg('Character limit'), 280, { min: 1, max: 100000 })],
    run(input, o) {
      const n = xLength(needText(input));
      return report([[t('Weighted length'), num(n)], [t('Remaining'), num(o.limit - n)]]);
    },
    example: { in: 'Read this https://example.com/a-very-long-path 🎉', out: 'Weighted length: 36\nRemaining: 244' },
  },
  {
    id: 'sms-segment-counter', name: msg('SMS Segment Counter'), cat: 'marketing', eachLine: false,
    desc: msg('See how many SMS segments a message uses and which characters force the shorter encoding.'),
    tags: ['text message', 'gsm-7', 'ucs-2', '160'],
    run(input) {
      needText(input);
      const basic = '@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&\'()*+,-./0123456789:;<=>?¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà';
      const extended = '^{}\\[~]|€\f';
      const text = input.replace(/\r\n/g, '\n');
      const outside = [...new Set([...text].filter((c) => !basic.includes(c) && !extended.includes(c)))];
      const gsm = !outside.length;
      const sizes = gsm ? [...text].map((c) => (extended.includes(c) ? 2 : 1)) : [...text].map((c) => c.length);
      const units = sizes.reduce((a, b) => a + b, 0);
      const [single, multi] = gsm ? [160, 153] : [70, 67];
      let segments = 1;
      let used = units;
      if (units > single) {
        // A two-unit character cannot be split between segments.
        used = 0;
        for (const s of sizes) { if (used + s > multi) { segments++; used = 0; } used += s; }
      }
      return report([
        [t('Encoding'), gsm ? 'GSM-7' : 'UCS-2'],
        [t('Units'), num(units)],
        [t('Segments'), num(segments)],
        [t('Remaining in the last segment'), num((segments > 1 ? multi : single) - used)],
        !gsm && [t('Characters outside GSM-7'), outside.join(' ')],
      ]);
    },
    example: { in: 'Sale ends today!', out: 'Encoding: GSM-7\nUnits: 16\nSegments: 1\nRemaining in the last segment: 144' },
  },
  {
    id: 'thread-splitter', name: msg('Thread Splitter'), cat: 'marketing', eachLine: false,
    desc: msg('Split long text into numbered posts that fit a character limit without breaking words.'),
    tags: ['tweet thread', 'x thread', 'chunk'],
    opts: [
      int('limit', msg('Character limit'), 280, { min: 20, max: 100000 }),
      select('counting', msg('Counting method'), [['x', msg('X weighted')], ['plain', msg('Plain characters')]]),
      select('numbering', msg('Numbering'), [['slash', '1/5'], ['start', '1.'], ['none', msg('None')]]),
      bool('sentences', msg('Keep sentences together'), true),
      bool('paragraphs', msg('Start a new post for each paragraph')),
    ],
    run: splitThread,
    example: { in: 'First sentence here. Second sentence here.', opts: { limit: 32 }, out: 'First sentence here. 1/2\n\n---\n\nSecond sentence here. 2/2' },
  },
  {
    id: 'hashtag-generator', name: msg('Hashtag Generator'), cat: 'marketing', eachLine: false,
    desc: msg('Turn keywords and phrases, separated by commas or lines, into clean hashtags.'),
    tags: ['tags', 'instagram', 'format hashtags'],
    opts: [
      select('style', msg('Style'), [['pascal', '#PascalCase'], ['camel', '#camelCase'], ['lower', '#lowercase'], ['underscore', '#snake_case']]),
      select('join', msg('Separator'), [['space', msg('Space')], ['line', msg('New line')]]),
      int('max', msg('Most to keep (0 = all)'), 0, { max: 1000 }),
    ],
    run(input, o) {
      const seen = new Map();
      for (const part of needText(input).split(/[,\n;]+/)) {
        const tag = toHashtag(part.trim(), o.style);
        if (tag && !seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
      }
      const tags = [...seen.values()].slice(0, o.max || undefined);
      if (!tags.length) throw new ToolError(t('No hashtags were found.'));
      return tags.join(o.join === 'line' ? '\n' : ' ');
    },
    example: { in: 'web design, small business, web design', out: '#WebDesign #SmallBusiness' },
  },
  {
    id: 'headline-analyzer', name: msg('Headline Analyzer'), cat: 'marketing',
    desc: msg('Score a headline with a transparent checklist: length, words, numbers and wording (English).'),
    tags: ['title score', 'copywriting', 'blog title'],
    run: analyzeHeadline,
    example: { in: '7 Simple Ways to Make Your Website Faster Today', match: /Score: 90\/100/ },
  },
  {
    id: 'email-subject-checker', name: msg('Email Subject Line Checker'), cat: 'marketing',
    desc: msg('Check an email subject line for length, phone preview and common spam signals.'),
    tags: ['newsletter', 'spam words', 'inbox'],
    run: checkSubject,
    example: { in: 'ACT NOW!! FREE GIFT INSIDE', match: /spam: act now, free gift[\s\S]*capital/ },
  },
  {
    id: 'keyword-density', name: msg('Keyword Density Checker'), cat: 'marketing', eachLine: false,
    desc: msg('Find the most frequent words and phrases in your copy and how dense they are.'),
    tags: ['seo', 'frequency', 'n-gram'],
    opts: [
      int('size', msg('Words per phrase'), 1, { min: 1, max: 5 }),
      int('top', msg('Rows to show'), 20, { min: 1, max: 500 }),
      int('minimum', msg('Minimum count'), 1, { min: 1, max: 1000 }),
      bool('stop', msg('Ignore common English words'), true),
      text('target', msg('Keyword to check')),
    ],
    run(input, o) {
      const list = words(needText(input));
      if (!list.length) throw new ToolError(t('Enter some text first.'));
      const counts = new Map();
      for (let i = 0; i + o.size <= list.length; i++) {
        const gram = list.slice(i, i + o.size);
        if (o.stop && (o.size === 1 ? STOP.has(gram[0]) : STOP.has(gram[0]) || STOP.has(gram.at(-1)))) continue;
        const key = gram.join(' ');
        counts.set(key, (counts.get(key) || 0) + 1);
      }
      const head = [[t('Total words'), num(list.length)]];
      const target = words(o.target);
      if (target.length) {
        let hits = 0;
        for (let i = 0; i + target.length <= list.length; i++) if (target.every((w, j) => list[i + j] === w)) hits++;
        head.push([target.join(' '), `${num(hits)} (${pct((hits * target.length) / list.length)})`]);
      }
      const rows = [...counts].filter(([, n]) => n >= o.minimum).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, o.top);
      return [report(head), '', ...rows.map(([key, n]) => `${n}\t${pct((n * o.size) / list.length)}\t${key}`)].join('\n');
    },
    example: { in: 'Fresh coffee. We roast fresh coffee daily.', opts: { size: 2, minimum: 2 }, out: 'Total words: 7\n\n2\t57.14%\tfresh coffee' },
  },

  // Contact and share links
  {
    id: 'mailto-link', name: msg('Mailto Link Generator'), cat: 'marketing', in: 'none',
    desc: msg('Build a mailto link with recipients, subject and message filled in.'),
    tags: ['email link'],
    opts: [
      text('to', msg('To'), 'hello@example.com'), text('cc', 'Cc'), text('bcc', 'Bcc'),
      text('subject', msg('Subject'), 'Hello there'), area('body', msg('Message')), ...linkOpts,
    ],
    run: (_, o) => linkOutput(mailtoUrl(o.to, o), o.linkText || o.to, o),
    example: { out: 'mailto:hello@example.com?subject=Hello%20there' },
  },
  {
    id: 'tel-link', name: msg('Phone Link Generator'), cat: 'marketing',
    desc: msg('Turn phone numbers into click-to-call tel links.'),
    tags: ['click to call', 'tel:'],
    opts: linkOpts,
    run: (input, o) => linkOutput(`tel:${phoneDigits(input)}`, o.linkText || input.trim(), o),
    example: { in: '+1 (555) 010-2000', out: 'tel:+15550102000' },
  },
  {
    id: 'sms-link', name: msg('SMS Link Generator'), cat: 'marketing', in: 'none',
    desc: msg('Create a link that opens a text message with the number and wording filled in.'),
    tags: ['text message link', 'sms:'],
    opts: [text('phone', msg('Phone number'), '+15550102000'), area('message', msg('Message')), ...linkOpts],
    run: (_, o) => linkOutput(`sms:${phoneDigits(o.phone)}${o.message ? `?body=${enc(o.message)}` : ''}`, o.linkText || o.phone, o),
    example: { opts: { message: 'Hi there' }, out: 'sms:+15550102000?body=Hi%20there' },
  },
  {
    id: 'whatsapp-link', name: msg('WhatsApp Link Generator'), cat: 'marketing', in: 'none',
    desc: msg('Create a click-to-chat WhatsApp link with an optional prefilled message.'),
    tags: ['wa.me', 'click to chat'],
    opts: [text('phone', msg('Phone number'), '+15550102000', { help: msg('Include the country code, for example +44.') }), area('message', msg('Message')), ...linkOpts],
    run: (_, o) => linkOutput(`https://wa.me/${intlPhone(o.phone)}${o.message ? `?text=${enc(o.message)}` : ''}`, o.linkText, o),
    example: { opts: { message: 'Hello!' }, out: 'https://wa.me/15550102000?text=Hello%21' },
  },
  {
    id: 'telegram-link', name: msg('Telegram Link Generator'), cat: 'marketing', in: 'none',
    desc: msg('Create a link to a Telegram username, with an optional prefilled message.'),
    tags: ['t.me', 'click to chat'],
    opts: [text('username', msg('Username'), 'example_channel'), area('message', msg('Message')), ...linkOpts],
    run(_, o) {
      const user = need(o.username, t('Username')).replace(/^@|^https?:\/\/t\.me\//i, '');
      if (!/^\w{3,32}$/.test(user)) throw new ToolError(t('That is not a valid username.'));
      return linkOutput(`https://t.me/${user}${o.message ? `?text=${enc(o.message)}` : ''}`, o.linkText, o);
    },
    example: { out: 'https://t.me/example_channel' },
  },
  {
    id: 'share-link-generator', name: msg('Social Share Link Generator'), cat: 'marketing',
    desc: msg('Create share links for a page on the major social networks and by email, with no scripts.'),
    tags: ['share buttons', 'intent url'],
    eachLine: false,
    opts: [text('title', msg('Title or message')), select('format', msg('Output format'), [['list', msg('List')], ['html', 'HTML']])],
    run(input, o) {
      const url = webUrl(input);
      if (o.format === 'html') return `<ul>\n${SHARE.map(([name, f]) => `  <li><a href="${esc(f(url, o.title))}" target="_blank" rel="noopener noreferrer">${name}</a></li>`).join('\n')}\n</ul>`;
      return SHARE.map(([name, f]) => `${name}\n${f(url, o.title)}`).join('\n\n');
    },
    example: { in: 'https://example.com/post', opts: { title: 'Read this' }, match: /intent\/tweet\?url=https%3A%2F%2Fexample\.com%2Fpost&text=Read%20this/ },
  },
  {
    id: 'ics-event-generator', name: msg('Calendar Event File (.ics) Generator'), cat: 'marketing', in: 'none',
    desc: msg('Make an .ics calendar file for an event, with time zone, location and reminder.'),
    tags: ['ical', 'invite', 'calendar'],
    opts: [...eventOpts, int('reminder', msg('Reminder, minutes before (0 = none)'), 0, { max: 40320 }), bool('download', msg('Download as a file'), true)],
    run: (_, o) => (o.download ? makeFile('event.ics', buildIcs(o), 'text/calendar') : buildIcs(o)),
    example: { match: /DTSTART:20270115T140000Z\r\nDTEND:20270115T150000Z\r\nSUMMARY:Team meeting/ },
  },
  {
    id: 'add-to-calendar-links', name: msg('Add to Calendar Links'), cat: 'marketing', in: 'none',
    desc: msg('Create add-to-calendar links for Google, Outlook, Microsoft 365 and Yahoo calendars.'),
    tags: ['event link', 'google calendar'],
    opts: eventOpts,
    run: (_, o) => calendarLinks(o),
    example: { match: /dates=20270115T140000Z\/20270115T150000Z/ },
  },
  {
    id: 'email-signature-generator', name: msg('Email Signature Generator'), cat: 'marketing', in: 'none',
    desc: msg('Build a table-based HTML email signature that works in common mail apps.'),
    tags: ['html signature', 'footer'],
    opts: [
      text('fullName', msg('Name'), 'Jane Doe'), text('jobTitle', msg('Job title'), 'Marketing Lead'), text('company', msg('Company'), 'Example Co'),
      text('email', msg('Email'), 'jane@example.com'), text('phone', msg('Phone number')), text('website', msg('Website'), 'https://example.com'),
      text('address', msg('Address')), area('links', msg('Links, one per line: label | URL')),
      text('logo', msg('Logo URL')), int('logoWidth', msg('Logo width in px'), 80, { min: 16, max: 600 }),
      { id: 'color', type: 'color', label: msg('Accent color'), default: '#0b6f86' },
    ],
    run: (_, o) => signatureHtml(o),
    view(el, output, o, { h, t: tr }) {
      // Remote images are never loaded here, so the logo is shown as a placeholder.
      const safe = String(output).replace(/<img [^>]*width="(\d+)"[^>]*>/, '<div style="width:$1px;height:$1px;border:1px dashed #999"></div>');
      el.append(h('iframe.sandbox', { sandbox: '', srcdoc: safe, title: tr('Preview') }));
    },
    example: { match: /<table[\s\S]*Jane Doe[\s\S]*mailto:jane@example\.com/ },
  },
  {
    id: 'vcard-generator', name: msg('vCard Generator'), cat: 'marketing', in: 'none',
    desc: msg('Create a vCard contact file that phones and address books can import.'),
    tags: ['vcf', 'contact card', 'business card'],
    opts: [
      text('first', msg('First name'), 'Jane'), text('last', msg('Last name'), 'Doe'), text('company', msg('Company')), text('jobTitle', msg('Job title')),
      text('email', msg('Email')), text('mobile', msg('Mobile number')), text('phone', msg('Work phone')), text('website', msg('Website')),
      text('street', msg('Street address')), text('city', msg('City')), text('state', msg('State or region')), text('postal', msg('Postal code')), text('country', msg('Country')),
      area('note', msg('Note')), bool('download', msg('Download as a file'), true),
    ],
    run(_, o) {
      const full = [o.first, o.last].map((s) => s.trim()).filter(Boolean).join(' ') || o.company.trim();
      if (!full) throw new ToolError(t('Enter a value for: {field}', { field: t('Name') }));
      const field = (key, value) => value.trim() && `${key}:${vcardText(value.trim())}`;
      const address = [o.street, o.city, o.state, o.postal, o.country];
      const card = `${[
        'BEGIN:VCARD', 'VERSION:3.0', `N:${vcardText(o.last)};${vcardText(o.first)};;;`, `FN:${vcardText(full)}`,
        field('ORG', o.company), field('TITLE', o.jobTitle), field('EMAIL;TYPE=INTERNET', o.email), field('TEL;TYPE=CELL', o.mobile), field('TEL;TYPE=WORK', o.phone),
        o.website.trim() && `URL:${webUrl(o.website)}`,
        address.some((s) => s.trim()) && `ADR;TYPE=WORK:;;${address.map((s) => vcardText(s.trim())).join(';')}`,
        field('NOTE', o.note), 'END:VCARD',
      ].filter(Boolean).map(fold).join('\r\n')}\r\n`;
      return o.download ? makeFile(`${full.replace(/[^\p{L}\p{N}]+/gu, '-')}.vcf`, card, 'text/vcard') : card;
    },
    example: { match: /N:Doe;Jane;;;\r\nFN:Jane Doe/ },
  },

  // App stores
  {
    id: 'app-store-keyword-optimizer', name: msg('App Store Keyword Optimizer'), cat: 'marketing', eachLine: false,
    desc: msg('Tidy an app keyword field: drop spaces, duplicates and words already in the name, and fit the limit.'),
    tags: ['aso', 'ios keywords', '100 characters'],
    placeholder: msg('Keywords separated by commas or lines'),
    opts: [
      text('appName', msg('App name')), text('subtitle', msg('Subtitle')),
      int('limit', msg('Character limit'), 100, { min: 1, max: 4000 }),
      bool('split', msg('Split phrases into single words')),
      bool('plurals', msg('Drop simple English plurals'), true),
      select('format', msg('Output format'), [['report', msg('Report')], ['field', msg('Keyword field only')]]),
    ],
    run(input, o) {
      const used = new Set(words(`${o.appName} ${o.subtitle}`));
      let terms = needText(input).split(/[,，、\n;]+/).map((s) => s.trim().toLowerCase().replace(/\s+/g, ' ')).filter(Boolean);
      if (o.split) terms = terms.flatMap((s) => s.split(' '));
      const seen = new Set();
      const kept = [];
      const dropped = [];
      const over = [];
      let length = 0;
      const singular = (s) => (o.plurals && s.length > 3 && s.endsWith('s') && !s.endsWith('ss') ? s.slice(0, -1) : s);
      const usedBase = new Set([...used].map(singular));
      for (const term of terms) {
        if (seen.has(singular(term)) || usedBase.has(singular(term))) { dropped.push(term); continue; }
        seen.add(singular(term));
        const cost = [...term].length + (kept.length ? 1 : 0);
        if (length + cost > o.limit) { over.push(term); continue; }
        length += cost;
        kept.push(term);
      }
      const field = kept.join(',');
      if (o.format === 'field') return field;
      return report([
        field, '',
        [t('Characters used'), `${num(length)}/${num(o.limit)}`],
        [t('Keywords kept'), num(kept.length)],
        dropped.length && [t('Removed as repeats'), dropped.join(', ')],
        over.length && [t('Did not fit'), over.join(', ')],
      ]);
    },
    example: { in: 'Photo, editor, photos, filters, photo', opts: { appName: 'Snap Editor', format: 'field' }, out: 'photo,filters' },
  },
  {
    id: 'app-store-metadata-checker', name: msg('App Store Listing Length Checker'), cat: 'marketing', in: 'none',
    desc: msg('Check app names, subtitles, keywords and descriptions against store length limits.'),
    tags: ['aso', 'google play', 'app store', 'metadata'],
    opts: [
      select('store', msg('Store'), [['apple', 'Apple App Store'], ['play', 'Google Play']]),
      text('appName', msg('App name'), 'Blade Toolbox'),
      text('subtitle', msg('Subtitle'), '', { help: msg('Apple only.') }),
      text('keywords', msg('Keywords'), '', { help: msg('Apple only.') }),
      text('short', msg('Short description'), '', { help: msg('Google Play only.') }),
      area('promo', msg('Promotional text'), '', { help: msg('Apple only.') }),
      area('description', msg('Description')),
      area('notes', msg('Release notes')),
    ],
    run: (_, o) => APP_FIELDS[o.store].map(([key, label, max]) => {
      const n = [...String(o[key === 'name' ? 'appName' : key] || '')].length;
      return `${n <= max ? '✓' : '✗'} ${label()}: ${num(n)}/${num(max)}`;
    }).join('\n'),
    example: { match: /✓ App name: 13\/30/ },
  },

  // Experiments and metrics
  {
    id: 'ab-test-significance', name: msg('A/B Test Significance Calculator'), cat: 'marketing', in: 'none',
    desc: msg('Test whether two conversion rates really differ, using a two-proportion z-test.'),
    tags: ['split test', 'p-value', 'statistics', 'confidence'],
    opts: [
      int('visitorsA', msg('Visitors, variant A'), 1000), int('conversionsA', msg('Conversions, variant A'), 100),
      int('visitorsB', msg('Visitors, variant B'), 1000), int('conversionsB', msg('Conversions, variant B'), 130),
      select('confidence', msg('Confidence level'), [['90', '90%'], ['95', '95%'], ['99', '99%']], '95'),
    ],
    run(_, o) {
      positive(o.visitorsA, t('Visitors, variant A'));
      positive(o.visitorsB, t('Visitors, variant B'));
      if (o.conversionsA > o.visitorsA || o.conversionsB > o.visitorsB) throw new ToolError(t('Conversions cannot exceed visitors.'));
      const a = o.conversionsA / o.visitorsA;
      const b = o.conversionsB / o.visitorsB;
      const pooled = (o.conversionsA + o.conversionsB) / (o.visitorsA + o.visitorsB);
      const se = Math.sqrt(pooled * (1 - pooled) * (1 / o.visitorsA + 1 / o.visitorsB));
      const z = se ? (b - a) / se : 0;
      const p = Math.min(1, 2 * normalCdf(-Math.abs(z)));
      const level = Number(o.confidence) / 100;
      const margin = normalQuantile(1 - (1 - level) / 2) * Math.sqrt((a * (1 - a)) / o.visitorsA + (b * (1 - b)) / o.visitorsB);
      return report([
        [t('Conversion rate A'), pct(a)],
        [t('Conversion rate B'), pct(b)],
        a > 0 && [t('Relative change'), pct(b / a - 1)],
        [t('Difference, percentage points'), num((b - a) * 100, 2)],
        [t('Confidence interval for the difference'), `${num((b - a - margin) * 100, 2)} … ${num((b - a + margin) * 100, 2)}`],
        [t('z-score'), num(z, 4)],
        [t('p-value (two-sided)'), num(p, 4)],
        [t('Result'), p < 1 - level ? t('Statistically significant') : t('Not statistically significant')],
        Math.min(o.conversionsA, o.conversionsB, o.visitorsA - o.conversionsA, o.visitorsB - o.conversionsB) < 5 && t('The sample is very small, so this test is unreliable.'),
      ]);
    },
    example: { match: /Relative change: 30%[\s\S]*z-score: 2\.1027[\s\S]*p-value \(two-sided\): 0\.0355\nResult: Statistically significant/ },
  },
  {
    id: 'ab-test-sample-size', name: msg('A/B Test Sample Size Calculator'), cat: 'marketing', in: 'none',
    desc: msg('Work out how many visitors each variant needs to detect a given improvement.'),
    tags: ['split test', 'power', 'mde', 'duration'],
    opts: [
      number('baseline', msg('Baseline conversion rate (%)'), 10, { max: 100 }),
      number('effect', msg('Smallest change to detect (%)'), 20, { max: 100000 }),
      select('mode', msg('Change is'), [['relative', msg('Relative')], ['absolute', msg('Percentage points')]]),
      select('confidence', msg('Confidence level'), [['90', '90%'], ['95', '95%'], ['99', '99%']], '95'),
      select('power', msg('Statistical power'), [['80', '80%'], ['90', '90%'], ['95', '95%']], '80'),
      int('variants', msg('Number of variants'), 2, { min: 2, max: 20 }),
      int('daily', msg('Daily visitors (0 = unknown)'), 0),
    ],
    run(_, o) {
      const base = o.baseline / 100;
      const target = o.mode === 'relative' ? base * (1 + o.effect / 100) : base + o.effect / 100;
      if (!(base > 0 && base < 1 && target > 0 && target < 1 && target !== base)) throw new ToolError(t('The rates must be between 0% and 100%, and the change cannot be zero.'));
      const n = sampleSize(base, target, 1 - o.confidence / 100, o.power / 100);
      return report([
        [t('Target conversion rate'), pct(target)],
        [t('Visitors per variant'), num(n)],
        [t('Total visitors'), num(n * o.variants)],
        o.daily > 0 && [t('Estimated days'), num(Math.ceil((n * o.variants) / o.daily))],
        o.variants > 2 && t('No correction for comparing several variants is applied.'),
      ]);
    },
    example: { match: /Target conversion rate: 12%\nVisitors per variant: 3,841/ },
  },
  metric('conversion-rate-calculator', msg('Conversion Rate Calculator'), msg('Find the conversion rate from visitors and conversions, and what a better rate would add.'),
    ['cvr', 'goal'],
    [int('visitors', msg('Visitors'), 5000), int('conversions', msg('Conversions'), 150), number('goal', msg('Target conversion rate (%)'), 0, { max: 100 })],
    (o) => {
      const rate = o.conversions / positive(o.visitors, t('Visitors'));
      return [[t('Conversion rate'), pct(rate)], [t('Visitors per conversion'), o.conversions ? num(o.visitors / o.conversions) : '—'],
        o.goal > 0 && [t('Conversions at the target rate'), num((o.visitors * o.goal) / 100, 0)]];
    }, /Conversion rate: 3%/),
  metric('ctr-calculator', msg('CTR Calculator'), msg('Calculate click-through rate from impressions and clicks.'),
    ['click-through rate'],
    [int('impressions', msg('Impressions'), 20000), int('clicks', msg('Clicks'), 450)],
    (o) => [[t('Click-through rate'), pct(o.clicks / positive(o.impressions, t('Impressions')))], [t('Impressions per click'), o.clicks ? num(o.impressions / o.clicks) : '—']],
    /2\.25%/),
  metric('cpm-calculator', msg('CPM Calculator'), msg('Calculate cost per thousand impressions, and the budget needed for a number of impressions.'),
    ['cost per mille', 'ad cost'],
    [number('cost', msg('Ad spend'), 500), int('impressions', msg('Impressions'), 100000), int('target', msg('Planned impressions (0 = skip)'), 0)],
    (o) => {
      const cpm = (o.cost / positive(o.impressions, t('Impressions'))) * 1000;
      return [['CPM', money(cpm)], [t('Cost per impression'), num(cpm / 1000, 6)], o.target > 0 && [t('Budget for planned impressions'), money((cpm * o.target) / 1000)]];
    }, /CPM: 5\.00/),
  metric('cpc-calculator', msg('CPC Calculator'), msg('Calculate cost per click, and how many clicks a budget buys.'),
    ['cost per click', 'ppc'],
    [number('cost', msg('Ad spend'), 500), int('clicks', msg('Clicks'), 400), number('budget', msg('Planned budget (0 = skip)'), 0)],
    (o) => {
      const cpc = o.cost / positive(o.clicks, t('Clicks'));
      return [['CPC', money(cpc)], o.budget > 0 && cpc > 0 && [t('Clicks for the planned budget'), num(o.budget / cpc, 0)]];
    }, /CPC: 1\.25/),
  metric('cpa-calculator', msg('CPA Calculator'), msg('Calculate cost per acquisition from spend and conversions.'),
    ['cost per action', 'cost per lead', 'cpl'],
    [number('cost', msg('Ad spend'), 1200), int('conversions', msg('Conversions'), 48)],
    (o) => [['CPA', money(o.cost / positive(o.conversions, t('Conversions')))]], /CPA: 25\.00/),
  metric('roas-calculator', msg('ROAS Calculator'), msg('Calculate return on ad spend and the break-even ROAS for your margin.'),
    ['return on ad spend'],
    [number('revenue', msg('Revenue from ads'), 6000), number('cost', msg('Ad spend'), 1500), number('margin', msg('Gross margin (%)'), 40, { max: 100 })],
    (o) => {
      const roas = o.revenue / positive(o.cost, t('Ad spend'));
      return [['ROAS', `${num(roas)}x (${pct(roas)})`],
        o.margin > 0 && [t('Break-even ROAS'), `${num(100 / o.margin)}x`],
        o.margin > 0 && [t('Profit after ad spend'), money((o.revenue * o.margin) / 100 - o.cost)]];
    }, /ROAS: 4x \(400%\)\nBreak-even ROAS: 2\.5x\nProfit after ad spend: 900\.00/),
  metric('roi-calculator', msg('ROI Calculator'), msg('Calculate return on investment, total and per year.'),
    ['return on investment', 'marketing roi'],
    [number('invested', msg('Amount invested'), 10000), number('returned', msg('Amount returned'), 14000), number('years', msg('Years held (0 = skip)'), 2, { max: 1000 })],
    (o) => {
      const ratio = o.returned / positive(o.invested, t('Amount invested'));
      return [[t('Net gain'), money(o.returned - o.invested)], ['ROI', pct(ratio - 1)], o.years > 0 && [t('Annualised ROI'), pct(ratio ** (1 / o.years) - 1)]];
    }, /ROI: 40%\nAnnualised ROI: 18\.32%/),
  metric('ltv-calculator', msg('Customer Lifetime Value Calculator'), msg('Estimate customer lifetime value from revenue per customer, margin and churn.'),
    ['ltv', 'clv', 'saas'],
    [number('arpu', msg('Monthly revenue per customer'), 50), number('margin', msg('Gross margin (%)'), 80, { max: 100 }), number('churn', msg('Monthly churn rate (%)'), 4, { max: 100 }), number('cac', msg('Acquisition cost (0 = skip)'), 300)],
    (o) => {
      const months = 100 / positive(o.churn, t('Monthly churn rate (%)'));
      const monthly = (o.arpu * o.margin) / 100;
      const ltv = monthly * months;
      return [[t('Expected lifetime in months'), num(months, 1)], ['LTV', money(ltv)],
        o.cac > 0 && [t('LTV to CAC ratio'), `${num(ltv / o.cac)}:1`],
        o.cac > 0 && monthly > 0 && [t('Months to recover acquisition cost'), num(o.cac / monthly, 1)]];
    }, /LTV: 1,000\.00\nLTV to CAC ratio: 3\.33:1\nMonths to recover acquisition cost: 7\.5/),
  metric('cac-calculator', msg('Customer Acquisition Cost Calculator'), msg('Calculate acquisition cost from sales and marketing spend and new customers.'),
    ['cac', 'saas'],
    [number('marketing', msg('Marketing spend'), 20000), number('sales', msg('Sales spend'), 15000), number('other', msg('Other costs'), 0), int('customers', msg('New customers'), 100)],
    (o) => [['CAC', money((o.marketing + o.sales + o.other) / positive(o.customers, t('New customers')))], [t('Total spend'), money(o.marketing + o.sales + o.other)]],
    /CAC: 350\.00/),
  metric('churn-calculator', msg('Churn Rate Calculator'), msg('Calculate customer churn and retention for a period, with the yearly equivalent.'),
    ['retention', 'attrition', 'saas'],
    [int('start', msg('Customers at the start'), 500), int('lost', msg('Customers lost'), 25), int('gained', msg('New customers'), 40), select('period', msg('Period'), [['month', msg('Month')], ['quarter', msg('Quarter')], ['year', msg('Year')]])],
    (o) => {
      positive(o.start, t('Customers at the start'));
      if (o.lost > o.start) throw new ToolError(t('Customers lost cannot exceed customers at the start.'));
      const churn = o.lost / o.start;
      const perYear = { month: 12, quarter: 4, year: 1 }[o.period];
      return [[t('Churn rate'), pct(churn)], [t('Retention rate'), pct(1 - churn)], [t('Yearly churn at this rate'), pct(1 - (1 - churn) ** perYear)],
        [t('Customers at the end'), num(o.start - o.lost + o.gained)], [t('Net growth'), pct((o.gained - o.lost) / o.start)]];
    }, /Churn rate: 5%\nRetention rate: 95%\nYearly churn at this rate: 45\.96%/),
  metric('break-even-calculator', msg('Break-Even Calculator'), msg('Find how many units and how much revenue you need to cover your costs.'),
    ['contribution margin', 'pricing'],
    [number('fixed', msg('Fixed costs'), 12000), number('price', msg('Price per unit'), 40), number('variable', msg('Variable cost per unit'), 16), number('profit', msg('Target profit'), 0)],
    (o) => {
      const contribution = o.price - o.variable;
      if (!(contribution > 0)) throw new ToolError(t('The price must be higher than the variable cost.'));
      const units = Math.ceil((o.fixed + o.profit) / contribution - 1e-9);
      return [[t('Contribution per unit'), money(contribution)], [t('Contribution margin'), pct(contribution / o.price)], [t('Units needed'), num(units)], [t('Revenue needed'), money(units * o.price)]];
    }, /Units needed: 500\nRevenue needed: 20,000\.00/),
  metric('margin-markup-calculator', msg('Margin & Markup Calculator'), msg('Work out price, profit, margin and markup from a cost and any one of the others.'),
    ['profit margin', 'pricing'],
    [number('cost', msg('Cost'), 60), select('known', msg('Known value'), [['price', msg('Selling price')], ['margin', msg('Margin (%)')], ['markup', msg('Markup (%)')]]), number('value', msg('Value'), 100)],
    (o) => {
      if (o.known === 'margin' && o.value >= 100) throw new ToolError(t('Margin must be below 100%.'));
      const price = o.known === 'price' ? o.value : o.known === 'margin' ? o.cost / (1 - o.value / 100) : o.cost * (1 + o.value / 100);
      return [[t('Cost'), money(o.cost)], [t('Selling price'), money(price)], [t('Profit'), money(price - o.cost)],
        price > 0 && [t('Margin'), pct((price - o.cost) / price)], o.cost > 0 && [t('Markup'), pct((price - o.cost) / o.cost)]];
    }, /Selling price: 100\.00\nProfit: 40\.00\nMargin: 40%\nMarkup: 66\.67%/),
  metric('engagement-rate-calculator', msg('Engagement Rate Calculator'), msg('Calculate a social post engagement rate by followers, reach or impressions.'),
    ['social media', 'influencer'],
    [int('likes', msg('Likes'), 320), int('comments', msg('Comments'), 24), int('shares', msg('Shares'), 18), int('saves', msg('Saves'), 38), int('clicks', msg('Clicks'), 0),
      int('followers', msg('Followers'), 10000), int('reach', msg('Reach (0 = skip)'), 0), int('impressions', msg('Impressions'), 0)],
    (o) => {
      const total = o.likes + o.comments + o.shares + o.saves + o.clicks;
      if (!o.followers && !o.reach && !o.impressions) positive(0, t('Followers'));
      return [[t('Total engagements'), num(total)], o.followers > 0 && [t('Rate by followers'), pct(total / o.followers)],
        o.reach > 0 && [t('Rate by reach'), pct(total / o.reach)], o.impressions > 0 && [t('Rate by impressions'), pct(total / o.impressions)]];
    }, /Total engagements: 400\nRate by followers: 4%/),
  metric('email-campaign-metrics', msg('Email Campaign Metrics Calculator'), msg('Turn send, open, click and unsubscribe counts into delivery, open and click rates.'),
    ['open rate', 'click to open', 'bounce rate', 'newsletter'],
    [int('sent', msg('Emails sent'), 10000), int('bounced', msg('Bounced'), 200), int('opens', msg('Unique opens'), 2940), int('clicks', msg('Unique clicks'), 441), int('unsubscribes', msg('Unsubscribes'), 20), int('complaints', msg('Spam complaints'), 3), number('revenue', msg('Revenue (0 = skip)'), 0)],
    (o) => {
      const delivered = positive(o.sent, t('Emails sent')) - o.bounced;
      positive(delivered, t('Delivered'));
      return [[t('Delivered'), num(delivered)], [t('Delivery rate'), pct(delivered / o.sent)], [t('Bounce rate'), pct(o.bounced / o.sent)],
        [t('Open rate'), pct(o.opens / delivered)], [t('Click-through rate'), pct(o.clicks / delivered)], o.opens > 0 && [t('Click-to-open rate'), pct(o.clicks / o.opens)],
        [t('Unsubscribe rate'), pct(o.unsubscribes / delivered)], [t('Complaint rate'), pct(o.complaints / delivered, 3)],
        o.revenue > 0 && [t('Revenue per delivered email'), num(o.revenue / delivered, 4)]];
    }, /Delivered: 9,800[\s\S]*Open rate: 30%\nClick-through rate: 4\.5%\nClick-to-open rate: 15%/),
  {
    id: 'funnel-calculator', name: msg('Marketing Funnel Calculator'), cat: 'marketing', eachLine: false,
    desc: msg('Show the conversion and drop-off between funnel stages, one stage and count per line.'),
    tags: ['drop-off', 'pipeline', 'stages'],
    placeholder: msg('One stage per line: name, count'),
    run(input) {
      const stages = lines(needText(input)).map((line) => {
        const m = /^(.*?)[\s,;:|\t]+([\d,._ ]*\d)$/.exec(line);
        const count = m && Number(m[2].replace(/[,_ ]/g, ''));
        if (!m || !Number.isFinite(count)) throw new ToolError(t('Each line needs a stage name and a count: {line}', { line }));
        return [m[1].trim(), count];
      });
      const share = (a, b) => (b ? pct(a / b) : '—');
      return stages.map(([name, n], i) => (i
        ? t('{stage}: {count} ({step} of previous, {total} of first, {drop} lost)', { stage: name, count: num(n), step: share(n, stages[i - 1][1]), total: share(n, stages[0][1]), drop: num(stages[i - 1][1] - n) })
        : `${name}: ${num(n)}`)).join('\n');
    },
    example: { in: 'Visits 10000\nSignups 800\nPaid 40', out: 'Visits: 10,000\nSignups: 800 (8% of previous, 8% of first, 9,200 lost)\nPaid: 40 (5% of previous, 0.4% of first, 760 lost)' },
  },
  metric('ad-budget-planner', msg('Ad Budget Planner'), msg('Estimate the budget, clicks and traffic needed to reach a sales or lead target.'),
    ['media plan', 'forecast'],
    [int('goal', msg('Target conversions'), 100), number('cvr', msg('Conversion rate (%)'), 2.5, { max: 100 }), number('cpc', msg('Cost per click'), 1.2), number('ctr', msg('Click-through rate (%)'), 1.5, { max: 100 }), number('value', msg('Value per conversion (0 = skip)'), 0)],
    (o) => {
      const clicks = Math.ceil(o.goal / (positive(o.cvr, t('Conversion rate (%)')) / 100) - 1e-9);
      const budget = clicks * o.cpc;
      return [[t('Clicks needed'), num(clicks)], o.ctr > 0 && [t('Impressions needed'), num(Math.ceil(clicks / (o.ctr / 100) - 1e-9))],
        [t('Budget needed'), money(budget)], o.goal > 0 && ['CPA', money(budget / o.goal)],
        o.value > 0 && budget > 0 && ['ROAS', `${num((o.goal * o.value) / budget)}x`]];
    }, /Clicks needed: 4,000\nImpressions needed: 266,667\nBudget needed: 4,800\.00\nCPA: 48\.00/),
];
