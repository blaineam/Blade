// Two ways to write a Blade, both round-trippable:
//   link form     trim/sort-lines;reverse/base64-encode;each
//   command form  trim | sort-lines --reverse | base64-encode --each
// Everything lives in the URL fragment, which browsers never send to a server.
import { getTool } from './registry.js';
import { normalizeOptions } from './engine.js';
import { t } from './i18n.js';
import { ToolError } from './values.js';

const MAX_STEPS = 50;

// encodeURIComponent, but leave characters that are safe in a fragment and keep links readable.
const encodeValue = (s) =>
  encodeURIComponent(s).replace(/%2C/g, ',').replace(/%3A/g, ':').replace(/%40/g, '@').replace(/[!'()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

const safeDecode = (s) => {
  try { return decodeURIComponent(s); } catch { return s; }
};

/**
 * Only the options that differ from their defaults, so links stay short and defaults can improve.
 * Options marked `secret` (passphrases, keys) are never written into a link or command.
 */
export function changedOptions(step) {
  const tool = getTool(step.id);
  if (!tool) return Object.entries(step.opts || {});
  const normal = normalizeOptions(tool, step.opts);
  return tool.opts
    .filter((o) => o.type !== 'file' && !o.secret && String(normal[o.id]) !== String(o.default ?? (o.type === 'bool' ? false : '')))
    .map((o) => [o.id, normal[o.id]]);
}

export function serializeSteps(steps) {
  return steps.map((step) => {
    const parts = [step.id];
    for (const [k, v] of changedOptions(step)) parts.push(v === true ? k : `${k}=${encodeValue(String(v))}`);
    if (step.each) parts.push('each');
    return parts.join(';');
  }).join('/');
}

export function parseSteps(source) {
  const chunks = String(source || '').split('/').filter(Boolean);
  if (chunks.length > MAX_STEPS) throw new ToolError(t('A Blade can have at most {max} steps.', { max: MAX_STEPS }));
  return chunks.map((chunk) => {
    const [id, ...pairs] = chunk.split(';');
    const step = { id: safeDecode(id), opts: Object.create(null), each: false };
    for (const pair of pairs) {
      if (!pair) continue;
      const eq = pair.indexOf('=');
      const key = safeDecode(eq < 0 ? pair : pair.slice(0, eq));
      const value = eq < 0 ? true : safeDecode(pair.slice(eq + 1));
      if (key === 'each') step.each = value === true || value === 'true' || value === '1';
      else step.opts[key] = value;
    }
    step.opts = { ...step.opts };
    return step;
  });
}

// ---- command form ----------------------------------------------------------

function tokenize(line) {
  const tokens = [];
  let current = '';
  let has = false;
  let quote = null;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === quote) quote = null;
      else if (c === '\\' && quote === '"' && (line[i + 1] === '"' || line[i + 1] === '\\')) current += line[++i];
      else current += c;
    } else if (c === '"' || c === "'") {
      quote = c;
      has = true;
    } else if (c === '|') {
      if (has) tokens.push(current);
      tokens.push({ pipe: true });
      current = ''; has = false;
    } else if (/\s/.test(c)) {
      if (has) tokens.push(current);
      current = ''; has = false;
    } else if (c === '\\' && i + 1 < line.length && /[\s"'|\\]/.test(line[i + 1])) {
      current += line[++i]; has = true;
    } else {
      current += c; has = true;
    }
  }
  if (quote) throw new ToolError(t('Missing closing quote.'));
  if (has) tokens.push(current);
  return tokens;
}

export function parseCommand(line) {
  const groups = [[]];
  for (const token of tokenize(line)) {
    if (typeof token === 'object') groups.push([]);
    else groups.at(-1).push(token);
  }
  const used = groups.filter((g) => g.length);
  if (used.length > MAX_STEPS) throw new ToolError(t('A Blade can have at most {max} steps.', { max: MAX_STEPS }));
  return used.map(([id, ...args]) => {
    const tool = getTool(id);
    if (!tool) throw new ToolError(t('Unknown tool "{id}".', { id }));
    const step = { id: tool.id, opts: {}, each: false };
    for (let i = 0; i < args.length; i++) {
      const match = /^--([\w-]+)(?:=([\s\S]*))?$/.exec(args[i]);
      if (!match) throw new ToolError(t('Unexpected "{arg}" after {tool}. Options look like --name=value.', { arg: args[i], tool: id }));
      const [, key, inline] = match;
      if (key === 'each') { step.each = inline !== 'false'; continue; }
      const option = tool.opts.find((o) => o.id === key);
      if (!option) throw new ToolError(t('{tool} has no option --{option}.', { tool: id, option: key }));
      if (inline !== undefined) step.opts[key] = inline;
      else if (option.type === 'bool') step.opts[key] = true;
      else if (i + 1 < args.length) step.opts[key] = args[++i];
      else throw new ToolError(t('--{option} needs a value.', { option: key }));
    }
    return step;
  });
}

const quoteArg = (s) => (/^[\w.,:@%+/=#-]+$/.test(s) ? s : `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`);

export function toCommand(steps) {
  return steps.map((step) => {
    const parts = [step.id];
    for (const [k, v] of changedOptions(step)) parts.push(v === true ? `--${k}` : `--${k}=${quoteArg(String(v))}`);
    if (step.each) parts.push('--each');
    return parts.join(' ');
  }).join(' | ');
}

// ---- whole fragments -------------------------------------------------------

export function base64UrlToText(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, '');
  const binary = atob(b64 + '='.repeat((4 - (b64.length % 4)) % 4));
  return new TextDecoder().decode(Uint8Array.from(binary, (c) => c.charCodeAt(0)));
}

export function textToBase64Url(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Fragment keys:
 *   b / blade  steps in link form          cmd     steps in command form
 *   name       the Blade's title           o.<id>  an option, on a single tool's page
 *   in         input text                  in64    input text as base64url
 *   from       "clipboard"                 run     "1" to run on open
 *   return     name of an Apple Shortcut to hand the result to
 */
export function parseFragment(hash) {
  const result = { steps: null, name: '', input: null, from: '', run: false, returnTo: '', opts: {}, each: false };
  const body = String(hash || '').replace(/^#/, '');
  if (!body) return result;
  for (const pair of body.split('&')) {
    const eq = pair.indexOf('=');
    const key = eq < 0 ? pair : pair.slice(0, eq);
    const raw = eq < 0 ? '' : pair.slice(eq + 1);
    if (key === 'b' || key === 'blade') result.steps = parseSteps(raw);
    else if (key === 'cmd') result.steps = parseCommand(safeDecode(raw));
    else if (key === 'name') result.name = safeDecode(raw).slice(0, 80);
    else if (key === 'in') result.input = safeDecode(raw);
    else if (key === 'in64') {
      try { result.input = base64UrlToText(safeDecode(raw)); } catch { throw new ToolError(t('The input in this link is not valid Base64.')); }
    } else if (key === 'from') result.from = raw === 'clipboard' ? 'clipboard' : '';
    else if (key === 'run') result.run = raw !== '0';
    else if (key === 'return') result.returnTo = safeDecode(raw).slice(0, 120);
    else if (key === 'each') result.each = raw !== '0';
    else if (key.startsWith('o.')) result.opts[safeDecode(key.slice(2))] = eq < 0 ? true : safeDecode(raw);
  }
  return result;
}

export function buildFragment({ steps, name, input }) {
  const parts = [];
  if (steps?.length) parts.push(`b=${serializeSteps(steps)}`);
  if (name) parts.push(`name=${encodeValue(name)}`);
  if (input) parts.push(`in64=${textToBase64Url(input)}`);
  return parts.length ? `#${parts.join('&')}` : '';
}
