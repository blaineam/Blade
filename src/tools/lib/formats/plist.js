// XML property lists (Info.plist, entitlements and the like) to and from JSON.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { walkXml } from '../tables/xlsx.js';

const bad = () => new ToolError(t('This is not a valid XML property list.'));
const put = (o, k, v) => Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true });
const MAX_DEPTH = 200;

export function readPlist(text) {
  const source = String(text).replace(/^\ufeff/, '').trim();
  if (source.startsWith('bplist')) throw new ToolError(t('This is a binary property list. On a Mac, convert it first with: plutil -convert xml1 file.plist'));
  if (!/<plist[\s>]/.test(source)) throw bad();
  const stack = [];
  let result;
  let leaf = null;
  const add = (value) => {
    const top = stack.at(-1);
    if (!top) { if (result !== undefined) throw bad(); result = value; return; }
    if (Array.isArray(top.value)) top.value.push(value);
    else {
      if (top.key === null) throw bad();
      put(top.value, top.key, value);
      top.key = null;
    }
  };
  walkXml(source, {
    open: (name) => {
      if (name === 'dict' || name === 'array') {
        const value = name === 'dict' ? {} : [];
        add(value);
        stack.push({ value, key: null });
        if (stack.length > MAX_DEPTH) throw bad();
      } else if (name === 'true' || name === 'false') add(name === 'true');
      else if (['key', 'string', 'integer', 'real', 'date', 'data'].includes(name)) leaf = { name, text: '' };
      else if (name !== 'plist') throw bad();
    },
    close: (name) => {
      if (name === 'dict' || name === 'array') stack.pop();
      else if (leaf && name === leaf.name) {
        const { text: body } = leaf;
        leaf = null;
        if (name === 'key') { if (!stack.length || Array.isArray(stack.at(-1).value)) throw bad(); stack.at(-1).key = body; } else if (name === 'integer' || name === 'real') {
          const n = Number(body.trim());
          // Numbers JSON cannot hold exactly stay as text.
          add(Number.isFinite(n) && (name === 'real' || Number.isSafeInteger(n)) ? n : body.trim());
        } else add(name === 'data' ? body.replace(/\s/g, '') : name === 'date' ? body.trim() : body);
      }
    },
    text: (s) => { if (leaf) leaf.text += s; },
  });
  if (result === undefined || stack.length) throw bad();
  return result;
}

const escape = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

export function writePlist(value) {
  const node = (v, pad, depth) => {
    if (depth > MAX_DEPTH) throw new ToolError(t('The data is nested too deeply.'));
    if (v === null) throw new ToolError(t('Property lists cannot hold null.'));
    if (typeof v === 'boolean') return `${pad}<${v}/>`;
    if (typeof v === 'number') return Number.isInteger(v) ? `${pad}<integer>${v}</integer>` : `${pad}<real>${v}</real>`;
    if (typeof v === 'string') return /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/.test(v) ? `${pad}<date>${v}</date>` : `${pad}<string>${escape(v)}</string>`;
    const inner = `${pad}\t`;
    if (Array.isArray(v)) return v.length ? `${pad}<array>\n${v.map((x) => node(x, inner, depth + 1)).join('\n')}\n${pad}</array>` : `${pad}<array/>`;
    const entries = Object.entries(v);
    return entries.length ? `${pad}<dict>\n${entries.map(([k, x]) => `${inner}<key>${escape(k)}</key>\n${node(x, inner, depth + 1)}`).join('\n')}\n${pad}</dict>` : `${pad}<dict/>`;
  };
  return `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0">\n${node(value, '', 0)}\n</plist>\n`;
}
