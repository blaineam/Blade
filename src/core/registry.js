// The tool registry. A tool is plain data plus a `run` (pipeline-capable) or a `ui` (interactive
// widget). Definitions must import cleanly in Node: no DOM access at module level, and heavy
// libraries are loaded with `await import()` inside run/ui/view.

import { msg } from './i18n.js';

export const CATEGORIES = [
  { id: 'text', name: msg('Text'), icon: 'Aa', hue: 205, desc: msg('Clean, sort, transform and analyse text and lists.') },
  { id: 'encode', name: msg('Encode & Decode'), icon: '%', hue: 265, desc: msg('Base64, URL, HTML entities, escapes, ciphers and number bases.') },
  { id: 'security', name: msg('Security & Crypto'), icon: '#', hue: 350, desc: msg('Hashes, HMAC, encryption, keys, passwords and tokens.') },
  { id: 'data', name: msg('Data & Formats'), icon: '{}', hue: 165, desc: msg('Convert, validate and query JSON, YAML, TOML, CSV and XML.') },
  { id: 'code', name: msg('Code'), icon: '</>', hue: 225, desc: msg('Format, prettify, minify and convert source code.') },
  { id: 'web', name: msg('Web & Network'), icon: '⌘', hue: 190, desc: msg('URLs, headers, status codes, DNS-free network math and server config.') },
  { id: 'generate', name: msg('Generators'), icon: '✦', hue: 45, desc: msg('IDs, passwords, placeholder content, QR codes and barcodes.') },
  { id: 'color', name: msg('Color'), icon: '◐', hue: 320, desc: msg('Pick, convert, harmonise and check colors.') },
  { id: 'design', name: msg('Design & CSS'), icon: '▦', hue: 285, desc: msg('CSS generators, type scales, layout helpers and SVG graphics.') },
  { id: 'image', name: msg('Images'), icon: '▣', hue: 25, desc: msg('Convert, compress, resize and edit images, keeping animation where possible.') },
  { id: 'files', name: msg('PDF & Files'), icon: '⎙', hue: 10, desc: msg('Work with PDFs, archives and files without uploading them.') },
  { id: 'marketing', name: msg('Marketing & SEO'), icon: '↗', hue: 135, desc: msg('Campaign links, meta tags, social previews, copy checks and metrics.') },
  { id: 'audit', name: msg('Site Audits'), icon: '◎', hue: 175, desc: msg('Check a website’s SEO, accessibility and speed, without uploading anything.') },
  { id: 'media', name: msg('Audio & Video'), icon: '♪', hue: 245, desc: msg('Convert, trim and compress audio and video on your device, without uploading them.') },
  { id: 'art', name: msg('Emoji & ASCII Art'), icon: ':)', hue: 335, desc: msg('Find emoji, and turn pictures and words into text art for terminals.') },
  { id: 'calc', name: msg('Calculators & Units'), icon: '∑', hue: 95, desc: msg('Units, finance, statistics and everyday math.') },
  { id: 'time', name: msg('Date & Time'), icon: '◷', hue: 55, desc: msg('Timestamps, time zones, durations, cron and calendars.') },
];

const tools = new Map();
const aliases = new Map();

const INPUTS = new Set(['text', 'file', 'files', 'none']);
const OPTION_TYPES = new Set(['bool', 'select', 'number', 'int', 'text', 'textarea', 'color', 'range', 'file']);
export const RESERVED_IDS = new Set(['forge', 'run', 'shortcuts', 'about', 'blades', 'c', 'assets', 'og', 'sw', 'wasm',
  'zh-hans', 'ja', 'de', 'fr', 'es', 'ko', 'pt-br', 'it', 'en', 'all']);

export function register(defs, pack = 'core') {
  for (const def of defs) {
    // A tool one app cannot do is not listed there: the shell says which platform it is, and the site (no shell) lists everything it builds.
    const shell = globalThis.BladeNative?.platform;
    if (def.platforms && shell && !def.platforms.includes(shell)) continue;
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(def.id)) throw new Error(`Bad tool id: ${def.id}`);
    if (tools.has(def.id) || aliases.has(def.id) || RESERVED_IDS.has(def.id)) throw new Error(`Duplicate or reserved tool id: ${def.id}`);
    if (!CATEGORIES.some((c) => c.id === def.cat)) throw new Error(`${def.id}: unknown category ${def.cat}`);
    const tool = { in: 'text', out: 'text', opts: [], tags: [], ...def, pack };
    if (!INPUTS.has(tool.in)) throw new Error(`${def.id}: unknown input kind ${tool.in}`);
    if (!tool.run && !tool.ui) throw new Error(`${def.id}: needs run or ui`);
    if (!tool.name || !tool.desc) throw new Error(`${def.id}: needs name and desc`);
    for (const o of tool.opts) {
      if (!OPTION_TYPES.has(o.type)) throw new Error(`${def.id}: option ${o.id} has unknown type ${o.type}`);
      if (['in', 'each', 'name', 'run'].includes(o.id)) throw new Error(`${def.id}: option id ${o.id} is reserved`);
      if (o.type === 'select' && !o.choices?.length) throw new Error(`${def.id}: select ${o.id} needs choices`);
    }
    tools.set(tool.id, tool);
    for (const a of tool.aliases || []) {
      if (tools.has(a) || aliases.has(a)) throw new Error(`${def.id}: alias ${a} is taken`);
      aliases.set(a, tool.id);
    }
  }
}

export const getTool = (id) => tools.get(id) || tools.get(aliases.get(id));
export const allTools = () => [...tools.values()];
export const getCategory = (id) => CATEGORIES.find((c) => c.id === id);
export const chainable = (tool) => typeof tool.run === 'function';

/** Choices may be 'value' or ['value', 'Label']. */
export const choiceValue = (c) => (Array.isArray(c) ? c[0] : c);
export const choiceLabel = (c) => (Array.isArray(c) ? c[1] : c);

export function canRunEach(tool) {
  return chainable(tool) && tool.in === 'text' && tool.eachLine !== false;
}
