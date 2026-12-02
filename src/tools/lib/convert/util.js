// Shared by the converters in this folder. DOM-free: HTML is read with parse5 so these run in Node too.
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile } from '../../../core/values.js';

export const MAX_DOC_BYTES = 200 * 1024 * 1024;

export const decodeText = (bytes) => new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
export const baseName = (name) => String(name || 'file').replace(/\.[^./\\]+$/, '') || 'file';
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
/** Decodes the five XML entities in one pass, so "&amp;lt;" becomes "&lt;" and is never decoded twice. */
export const decodeEntities = (s) => String(s).replace(/&(amp|lt|gt|quot|apos);/g, (_, e) => ENTITIES[e]);
export const escapeHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

export function check(file) {
  if (!file?.bytes?.length) throw new ToolError(t('That file is empty.'));
  if (file.bytes.length > MAX_DOC_BYTES) throw new ToolError(t('That file is too large for the browser to work on.'));
  return file;
}

export const page = (title, body) => `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>${escapeHtml(title)}</title>\n</head>\n<body>\n${body}\n</body>\n</html>\n`;

/** Runs another Blade tool by id, so a converter can reuse what the tool already does. */
export async function useTool(id, input, options = {}) {
  const { getTool } = await import('../../../core/registry.js');
  const tool = getTool(id);
  if (!tool?.run) throw new Error(`Missing tool ${id}`);
  const defaults = Object.fromEntries((tool.opts || []).map((o) => [o.id, o.default]));
  return tool.run(input, { ...defaults, ...options }, {});
}

export const htmlToMarkdown = (html) => useTool('html-to-markdown', html);

/** The text of an HTML string, with block elements on their own lines. */
export async function htmlToText(html) {
  const { parse } = await import('parse5');
  const out = [];
  const BLOCK = new Set(['p', 'div', 'br', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'table', 'ul', 'ol', 'hr']);
  const SKIP = new Set(['script', 'style', 'head', 'template']);
  const walk = (node) => {
    if (node.nodeName === '#text') { out.push(node.value); return; }
    const name = node.nodeName;
    if (SKIP.has(name)) return;
    if (name === 'td' || name === 'th') out.push('\t');
    if (BLOCK.has(name)) out.push('\n');
    for (const child of node.childNodes || []) walk(child);
    if (BLOCK.has(name) && name !== 'br') out.push('\n');
  };
  walk(parse(html));
  return out.join('').replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/\t+$/gm, '').trim() + '\n';
}

export const textFile = (name, text, type = 'text/plain') => makeFile(name, text, type);
