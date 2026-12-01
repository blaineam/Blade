// Server logs, version numbers, address lists and front matter.
import { t } from '../../../core/i18n.js';
import { ToolError, formatBytes } from '../../../core/values.js';
import { createReport, num } from '../audit/report.js';

// Common and combined log formats, as written by most web servers.
const LOG_LINE = /^(\S+) \S+ (?:\S+) \[([^\]]+)\] "((?:[^"\\]|\\.)*)" (\d{3}) (\d+|-)(?: "((?:[^"\\]|\\.)*)" "((?:[^"\\]|\\.)*)")?/;

export function analyzeLog(text, { queries = false } = {}) {
  const lines = String(text || '').split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) throw new ToolError(t('The input is empty.'));
  const tally = () => new Map();
  const add = (map, key) => { if (key && (map.has(key) || map.size < 100_000)) map.set(key, (map.get(key) || 0) + 1); };
  const maps = { path: tally(), ip: tally(), status: tally(), referrer: tally(), agent: tally(), missing: tally(), errors: tally(), hour: tally() };
  let parsed = 0;
  let bytes = 0;
  for (const line of lines) {
    const m = LOG_LINE.exec(line);
    if (!m) continue;
    parsed++;
    const [, ip, time, request, status, size, referrer, agent] = m;
    let path = request.split(' ')[1] || request;
    if (!queries) path = path.replace(/\?.*$/, '');
    path = path.slice(0, 300);
    bytes += size === '-' ? 0 : Number(size);
    add(maps.ip, ip);
    add(maps.status, status);
    add(maps.path, path);
    if (referrer && referrer !== '-') add(maps.referrer, (queries ? referrer : referrer.replace(/\?.*$/, '')).slice(0, 300));
    if (agent && agent !== '-') add(maps.agent, agent.slice(0, 200));
    if (status === '404') add(maps.missing, path);
    if (status[0] === '5') add(maps.errors, `${status} ${path}`);
    add(maps.hour, time.replace(/^(\d+\/\w+\/\d+):(\d\d).*$/, '$1 $2:00'));
  }
  if (!parsed) throw new ToolError(t('No access log lines were recognized. Blade reads the common and combined log formats.'));
  const r = createReport(t('Access log report'));
  r.stat(t('Requests'), num(parsed));
  r.stat(t('Visitor addresses'), num(maps.ip.size));
  r.stat(t('Transferred'), formatBytes(bytes));
  const total = (prefix) => [...maps.status].filter(([s]) => s[0] === prefix).reduce((n, [, c]) => n + c, 0);
  const server = total('5');
  const client = total('4');
  if (server) r.error(t('Server errors: {count}', { count: num(server) }), '', [...maps.errors].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, c]) => `${c} × ${k}`));
  else r.pass(t('No server errors'));
  if (client) r.warning(t('Requests that failed on the visitor’s side (4xx): {count}', { count: num(client) }));
  if (parsed < lines.length) r.notice(t('Lines that were not recognized: {count}', { count: num(lines.length - parsed) }));
  const top = (map, title, label, limit = 15) => r.section(title, [label, t('Requests')], [...map].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([k, c]) => [k, num(c)]));
  top(maps.status, t('Status codes'), t('Status'), 30);
  top(maps.path, t('Most requested paths'), t('Path'));
  top(maps.missing, t('Paths not found (404)'), t('Path'));
  top(maps.ip, t('Busiest visitor addresses'), t('IP address'));
  top(maps.referrer, t('Top referrers'), t('Referring page'));
  top(maps.agent, t('Top browsers and bots'), t('User agent'), 10);
  r.section(t('Requests by hour'), [t('Hour'), t('Requests')], [...maps.hour].slice(-48).map(([k, c]) => [k, num(c)]));
  r.limit(t('Access logs hold visitor addresses. They are read only on this device.'));
  return r.report;
}

const SEMVER = /^v?(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-((?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*)(?:\.(?:0|[1-9]\d*|\d*[a-zA-Z-][0-9a-zA-Z-]*))*))?(?:\+[0-9a-zA-Z-]+(?:\.[0-9a-zA-Z-]+)*)?$/;

export function parseVersion(text) {
  const m = SEMVER.exec(text.trim());
  if (!m) return null;
  return { text: text.trim(), numbers: [BigInt(m[1]), BigInt(m[2]), BigInt(m[3])], pre: m[4] ? m[4].split('.') : [] };
}

/** Precedence as Semantic Versioning 2.0.0 defines it. Build metadata does not count. */
export function compareVersions(a, b) {
  for (let i = 0; i < 3; i++) if (a.numbers[i] !== b.numbers[i]) return a.numbers[i] < b.numbers[i] ? -1 : 1;
  if (!a.pre.length || !b.pre.length) return a.pre.length ? -1 : b.pre.length ? 1 : 0;
  for (let i = 0; i < Math.min(a.pre.length, b.pre.length); i++) {
    const x = a.pre[i];
    const y = b.pre[i];
    if (x === y) continue;
    const nx = /^\d+$/.test(x);
    const ny = /^\d+$/.test(y);
    if (nx && ny) return BigInt(x) < BigInt(y) ? -1 : 1;
    if (nx !== ny) return nx ? -1 : 1;
    return x < y ? -1 : 1;
  }
  return Math.sign(a.pre.length - b.pre.length);
}

export function sortVersions(text, { order = 'asc', unique = false, stable = false } = {}) {
  const items = String(text || '').split(/[\s,]+/).filter(Boolean);
  if (!items.length) throw new ToolError(t('The input is empty.'));
  let list = items.map((item) => {
    const v = parseVersion(item);
    if (!v) throw new ToolError(t('“{value}” is not a semantic version such as 1.4.0 or 2.0.0-rc.1.', { value: item.slice(0, 60) }));
    return v;
  });
  if (stable) list = list.filter((v) => !v.pre.length);
  list.sort(compareVersions);
  if (unique) list = list.filter((v, i) => !i || compareVersions(v, list[i - 1]) !== 0);
  if (order === 'desc') list.reverse();
  return list.map((v) => v.text).join('\n');
}

const EMAIL = /^[^\s@<>()[\]\\,;:"]+@[^\s@<>()[\]\\,;:"]+\.[^\s@<>()[\]\\,;:".]{2,}$/;

/** "Ada Lovelace <ada@example.com>, bob@example.com" → {name, email, valid} rows. */
export function parseAddresses(text) {
  const out = [];
  // Separators inside quotes or angle brackets belong to the name.
  for (const m of String(text || '').matchAll(/(?:"(?:[^"\\]|\\.)*"|<[^<>]*>|[^,;\n"<])+/g)) {
    const item = m[0].trim();
    if (!item) continue;
    const angle = /^(.*?)<([^<>]*)>\s*$/.exec(item);
    const email = (angle ? angle[2] : item).trim().replace(/^mailto:/i, '');
    const name = angle ? angle[1].trim().replace(/^"(.*)"$/, '$1').replace(/\\(.)/g, '$1') : '';
    out.push({ name, email, valid: EMAIL.test(email) });
    if (out.length > 200_000) break;
  }
  if (!out.length) throw new ToolError(t('The input is empty.'));
  return out;
}

/** The metadata block at the top of a Markdown file, and the text after it. */
export async function readFrontMatter(text) {
  const source = String(text || '').replace(/^\ufeff/, '');
  const m = /^(---|\+\+\+)[ \t]*\r?\n([\s\S]*?)\r?\n\1[ \t]*(?:\r?\n|$)/.exec(source);
  if (!m) throw new ToolError(t('No front matter was found. It sits between --- or +++ lines at the very top.'));
  let data;
  try {
    if (m[1] === '+++') data = (await import('smol-toml')).parse(m[2]);
    else {
      const yaml = await import('js-yaml');
      const api = yaml.default || yaml;
      data = api.load(m[2], { schema: api.CORE_SCHEMA }) ?? {};
    }
  } catch (error) {
    throw new ToolError(t('Invalid {format}: {error}', { format: m[1] === '+++' ? 'TOML' : 'YAML', error: error.message.split('\n')[0] }));
  }
  return { data, body: source.slice(m[0].length) };
}
