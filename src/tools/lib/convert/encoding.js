// Text encodings. Browsers can read many legacy encodings (TextDecoder) but write only UTF-8, so the
// reverse tables for writing are built from the decoder itself, once, when first needed.
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile } from '../../../core/values.js';
import { check, baseName } from './util.js';

export const ENCODINGS = [
  ['auto', 'Auto-detect'], ['utf-8', 'UTF-8'], ['utf-16le', 'UTF-16 LE'], ['utf-16be', 'UTF-16 BE'], ['windows-1252', 'Windows-1252 (Western)'], ['iso-8859-1', 'ISO-8859-1'],
  ['iso-8859-15', 'ISO-8859-15'], ['windows-1250', 'Windows-1250 (Central European)'], ['windows-1251', 'Windows-1251 (Cyrillic)'], ['koi8-r', 'KOI8-R'],
  ['windows-1253', 'Windows-1253 (Greek)'], ['windows-1254', 'Windows-1254 (Turkish)'], ['windows-1255', 'Windows-1255 (Hebrew)'], ['windows-1256', 'Windows-1256 (Arabic)'],
  ['shift_jis', 'Shift_JIS (Japanese)'], ['euc-jp', 'EUC-JP (Japanese)'], ['gbk', 'GBK (Simplified Chinese)'], ['gb18030', 'GB18030'], ['big5', 'Big5 (Traditional Chinese)'], ['euc-kr', 'EUC-KR (Korean)'],
];
const SINGLE = new Set(['windows-1252', 'iso-8859-1', 'iso-8859-15', 'windows-1250', 'windows-1251', 'koi8-r', 'windows-1253', 'windows-1254', 'windows-1255', 'windows-1256']);
const MULTI = new Set(['shift_jis', 'euc-jp', 'gbk', 'big5', 'euc-kr']);

const tables = new Map();
function reverse(label) {
  if (tables.has(label)) return tables.get(label);
  const decoder = new TextDecoder(label);
  const map = new Map();
  if (SINGLE.has(label)) {
    for (let b = 0; b < 256; b++) { const c = decoder.decode(Uint8Array.of(b)); if (c !== '�' && !map.has(c)) map.set(c, [b]); }
  } else {
    for (let b = 0; b < 128; b++) map.set(String.fromCharCode(b), [b]);
    if (label === 'shift_jis') for (let b = 0xA1; b <= 0xDF; b++) map.set(decoder.decode(Uint8Array.of(b)), [b]);
    for (let lead = 0x81; lead <= 0xFE; lead++) {
      for (let trail = 0x40; trail <= 0xFE; trail++) {
        const c = decoder.decode(Uint8Array.of(lead, trail));
        if (c.length === 1 && c !== '�' && !map.has(c)) map.set(c, [lead, trail]);
      }
    }
  }
  tables.set(label, map);
  return map;
}

function detect(bytes) {
  if (bytes[0] === 0xEF && bytes[1] === 0xBB && bytes[2] === 0xBF) return 'utf-8';
  if (bytes[0] === 0xFF && bytes[1] === 0xFE) return 'utf-16le';
  if (bytes[0] === 0xFE && bytes[1] === 0xFF) return 'utf-16be';
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return 'utf-8'; } catch { return 'windows-1252'; }
}

export function decodeBytes(bytes, from) {
  const label = from === 'auto' ? detect(bytes) : from;
  return { label, text: new TextDecoder(label).decode(bytes).replace(/^﻿/, '') };
}

export function encodeText(text, to, replacement = '?') {
  if (to === 'utf-8') return new TextEncoder().encode(text);
  if (to === 'utf-16le' || to === 'utf-16be') {
    const out = new Uint8Array(text.length * 2);
    const view = new DataView(out.buffer);
    for (let i = 0; i < text.length; i++) view.setUint16(i * 2, text.charCodeAt(i), to === 'utf-16le');
    return out;
  }
  if (to === 'gb18030') throw new ToolError(t('Writing GB18030 is not supported. Choose GBK or UTF-8.'));
  const map = reverse(to);
  const out = [];
  for (const ch of text) {
    const bytes = map.get(ch);
    if (bytes) out.push(...bytes);
    else out.push(...(map.get(replacement) || [63]));
  }
  return Uint8Array.from(out);
}

const ENDINGS = { lf: '\n', crlf: '\r\n', cr: '\r' };

export async function convertEncoding(file, o = {}) {
  check(file);
  if (!SINGLE.has(o.to) && !MULTI.has(o.to) && !['utf-8', 'utf-16le', 'utf-16be', 'gb18030'].includes(o.to)) throw new ToolError(t('Unknown encoding.'));
  const { label, text } = decodeBytes(file.bytes, o.from || 'auto');
  const endings = ENDINGS[o.endings];
  const body = endings ? text.replace(/\r\n|\r|\n/g, endings) : text;
  let bytes = encodeText(body, o.to);
  if (o.bom && ['utf-8', 'utf-16le', 'utf-16be'].includes(o.to)) {
    const mark = o.to === 'utf-8' ? [0xEF, 0xBB, 0xBF] : o.to === 'utf-16le' ? [0xFF, 0xFE] : [0xFE, 0xFF];
    bytes = Uint8Array.of(...mark, ...bytes);
  }
  const ext = /\.[^./\\]+$/.exec(file.name)?.[0] || '.txt';
  void label;
  return makeFile(`${baseName(file.name)}${ext}`, bytes, 'text/plain');
}
