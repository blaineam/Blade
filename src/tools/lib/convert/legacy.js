// Word 97-2003 (.doc) and Excel 97-2003 (.xls) files. Both live inside an OLE container, which `cfb` opens;
// the text of a .doc and the cells of a .xls are then read straight from the documented binary records.
// Only text and cell values are read: fonts, colors, formulas, pictures and charts are not kept.
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile } from '../../../core/values.js';
import { readXlsx, writeXlsx, isDateFormat, serialToDate, sheetNames } from '../tables/xlsx.js';
import { check, baseName, escapeHtml, page, htmlToMarkdown, textFile } from './util.js';
import { htmlToDocxFile } from './docs.js';

const bad = (what) => new ToolError(t('This does not look like a valid {what} file.', { what }));
const MAX_CHARS = 20_000_000;

async function openOle(file, what) {
  check(file);
  const mod = await import('cfb');
  const CFB = mod.default || mod;
  const b = file.bytes;
  if (!(b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0)) throw bad(what);
  try { return { CFB, ole: CFB.read(b, { type: 'array' }) }; } catch { throw bad(what); }
}
const stream = ({ CFB, ole }, ...names) => { for (const n of names) { const e = CFB.find(ole, n); if (e?.content?.length) return Uint8Array.from(e.content); } return null; };

// ---- Word ---------------------------------------------------------------------------------------------

/** The paragraphs of a .doc, from its piece table. */
export async function readDoc(file) {
  const container = await openOle(file, 'DOC');
  const word = stream(container, 'WordDocument');
  if (!word || word.length < 450) throw bad('DOC');
  const v = new DataView(word.buffer, word.byteOffset, word.byteLength);
  if (v.getUint16(0, true) !== 0xA5EC) throw bad('DOC');
  const flags = v.getUint16(0x0A, true);
  if (flags & 0x0100) throw new ToolError(t('This document is password-protected, which is not supported.'));
  const table = stream(container, (flags & 0x0200) ? '1Table' : '0Table');
  if (!table) throw bad('DOC');
  const ccpText = v.getUint32(76, true);
  const fcClx = v.getUint32(418, true);
  const lcbClx = v.getUint32(422, true);
  if (!lcbClx || fcClx + lcbClx > table.length) throw bad('DOC');
  const t32 = new DataView(table.buffer, table.byteOffset, table.byteLength);
  let p = fcClx;
  while (table[p] === 0x01) p += 3 + t32.getUint16(p + 1, true);
  if (table[p] !== 0x02) throw bad('DOC');
  const size = t32.getUint32(p + 1, true);
  const pieces = (size - 4) / 12;
  if (!Number.isInteger(pieces) || pieces < 1) throw bad('DOC');
  const cps = Array.from({ length: pieces + 1 }, (_, i) => t32.getUint32(p + 5 + i * 4, true));
  const pcdAt = p + 5 + (pieces + 1) * 4;
  let text = '';
  for (let i = 0; i < pieces && text.length < MAX_CHARS; i++) {
    const length = cps[i + 1] - cps[i];
    if (cps[i] >= ccpText) break;
    const take = Math.min(length, ccpText - cps[i]);
    const fcRaw = t32.getUint32(pcdAt + i * 8 + 2, true);
    if (fcRaw & 0x40000000) {
      const start = (fcRaw & 0x3fffffff) >>> 1;
      text += new TextDecoder('windows-1252').decode(word.subarray(start, start + take));
    } else {
      const start = fcRaw & 0x3fffffff;
      text += new TextDecoder('utf-16le').decode(word.subarray(start, start + take * 2));
    }
  }
  // Fields: keep what the reader sees (between the separator and the end), drop the instructions.
  let out = '';
  let depth = 0;
  const hidden = [];
  for (const ch of text) {
    if (ch === '\x13') { depth++; hidden.push(true); continue; }
    if (ch === '\x14') { if (hidden.length) hidden[hidden.length - 1] = false; continue; }
    if (ch === '\x15') { depth = Math.max(0, depth - 1); hidden.pop(); continue; }
    if (hidden.some(Boolean)) continue;
    out += ch;
  }
  const paragraphs = out.replace(/\r\n/g, '\r').replace(/[\x01\x08]/g, '').replace(/\x07\x07/g, '\r').replace(/\x07/g, '\t').replace(/\x0B/g, '\n').replace(/\x0C/g, '\r').split('\r');
  while (paragraphs.length && !paragraphs[paragraphs.length - 1].trim()) paragraphs.pop();
  if (!paragraphs.length) throw new ToolError(t('There is nothing in this file to convert.'));
  return paragraphs;
}

const docHtml = (paragraphs) => paragraphs.map((p) => (p.trim() ? `<p>${escapeHtml(p).replace(/\t/g, '&emsp;').replace(/\n/g, '<br>')}</p>` : '')).filter(Boolean).join('\n');

export async function docToText(file) { return textFile(`${baseName(file.name)}.txt`, `${(await readDoc(file)).join('\n').replace(/\n{3,}/g, '\n\n').trim()}\n`); }
export async function docToHtml(file) { return textFile(`${baseName(file.name)}.html`, page(baseName(file.name), docHtml(await readDoc(file))), 'text/html'); }
export async function docToMarkdown(file) { return textFile(`${baseName(file.name)}.md`, await htmlToMarkdown(docHtml(await readDoc(file))), 'text/markdown'); }
export async function docToDocx(file) { return htmlToDocxFile(docHtml(await readDoc(file)), file.name, baseName(file.name)); }

// ---- Excel --------------------------------------------------------------------------------------------

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
const MAX_CELLS = 5_000_000;

/** Excel's 30-bit "RK" number. */
function rk(value) {
  const div = value & 1;
  let n;
  if (value & 2) n = value >> 2;
  else { const buf = new DataView(new ArrayBuffer(8)); buf.setUint32(4, value & 0xfffffffc, true); n = buf.getFloat64(0, true); }
  return div ? n / 100 : n;
}

/** Strings in XLUnicodeRichExtendedString form, read from a list of chunks that may be split across CONTINUE records. */
class Chunks {
  constructor(parts) { this.parts = parts; this.i = 0; this.o = 0; }
  get left() { return this.parts[this.i].length - this.o; }
  nextPart() { this.i++; this.o = 0; return this.i < this.parts.length; }
  u8() { while (this.left === 0 && this.nextPart()); if (this.i >= this.parts.length) throw new Error('end'); return this.parts[this.i][this.o++]; }
  u16() { return this.u8() | (this.u8() << 8); }
  u32() { return (this.u16() | (this.u16() << 16)) >>> 0; }
  // Characters of a string; at a CONTINUE boundary the string restarts with its own width flag byte.
  chars(count, wide) {
    let out = '';
    while (count > 0) {
      if (this.left === 0) { if (!this.nextPart()) throw new Error('end'); wide = (this.parts[this.i][this.o++] & 1) === 1; }
      const part = this.parts[this.i];
      const width = wide ? 2 : 1;
      const can = Math.min(count, Math.floor(this.left / width));
      if (can === 0) { this.o++; continue; }
      out += new TextDecoder(wide ? 'utf-16le' : 'latin1').decode(part.subarray(this.o, this.o + can * width));
      this.o += can * width;
      count -= can;
    }
    return out;
  }
  skip(n) { while (n > 0) { if (this.left === 0 && !this.nextPart()) return; const k = Math.min(n, this.left); this.o += k; n -= k; } }
}

function readSst(parts) {
  const r = new Chunks(parts);
  r.u32();
  const count = r.u32();
  const out = [];
  for (let i = 0; i < count; i++) {
    const length = r.u16();
    const flags = r.u8();
    const runs = flags & 8 ? r.u16() : 0;
    const ext = flags & 4 ? r.u32() : 0;
    out.push(r.chars(length, !!(flags & 1)));
    r.skip(runs * 4 + ext);
  }
  return out;
}

/** Sheets as {name, rows} with every value as text. */
export async function readXls(file, { dates = true } = {}) {
  const container = await openOle(file, 'XLS');
  const book = stream(container, 'Workbook', 'Book');
  if (!book) {
    if (stream(container, 'EncryptedPackage')) throw new ToolError(t('This workbook is password-protected, which is not supported.'));
    throw bad('XLS');
  }
  const view = new DataView(book.buffer, book.byteOffset, book.byteLength);
  const records = [];
  for (let p = 0; p + 4 <= book.length;) {
    const id = view.getUint16(p, true);
    const length = view.getUint16(p + 2, true);
    if (p + 4 + length > book.length) break;
    records.push({ id, at: p, data: book.subarray(p + 4, p + 4 + length) });
    p += 4 + length;
  }
  if (records[0]?.id !== 0x809) throw bad('XLS');
  if (records[0].data.length >= 2 && new DataView(records[0].data.buffer, records[0].data.byteOffset).getUint16(0, true) < 0x600) throw new ToolError(t('This is an Excel 5 or 95 file, which is too old to read here. Open it in Excel and save it as .xlsx.'));

  // Workbook globals.
  const formats = new Map();
  const xfs = [];
  const sheets = [];
  let sst = [];
  let date1904 = false;
  let i = 0;
  for (; i < records.length; i++) {
    const { id, data } = records[i];
    const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
    if (id === 0xFC) {
      const parts = [data];
      while (records[i + 1]?.id === 0x3C) parts.push(records[++i].data);
      try { sst = readSst(parts); } catch { throw bad('XLS'); }
    } else if (id === 0x41E) { const n = dv.getUint16(2, true); formats.set(dv.getUint16(0, true), new TextDecoder(data[4] & 1 ? 'utf-16le' : 'latin1').decode(data.subarray(5, 5 + n * (data[4] & 1 ? 2 : 1)))); } else if (id === 0xE0) xfs.push(dv.getUint16(2, true));
    else if (id === 0x22) date1904 = dv.getUint16(0, true) === 1;
    else if (id === 0x85) {
      const n = data[6];
      const wide = data[7] & 1;
      sheets.push({ offset: dv.getUint32(0, true), hidden: data[4] & 3, type: data[5], name: new TextDecoder(wide ? 'utf-16le' : 'latin1').decode(data.subarray(8, 8 + n * (wide ? 2 : 1))) });
    } else if (id === 0x2F) throw new ToolError(t('This workbook is password-protected, which is not supported.'));
    else if (id === 0x0A) break;
  }
  const isDate = (xf) => { const f = xfs[xf]; return BUILTIN_DATE.has(f) || (formats.has(f) && isDateFormat(formats.get(f))); };

  const byOffset = new Map(records.map((r, index) => [r.at, index]));
  const out = [];
  let cells = 0;
  for (const sheet of sheets.filter((s) => s.type === 0)) {
    const start = byOffset.get(sheet.offset);
    if (start === undefined) continue;
    const rows = [];
    const put = (r, c, value) => {
      if (r > 1_048_575 || c > 16_383) return;
      if (++cells > MAX_CELLS) throw new ToolError(t('This workbook is too large to open here.'));
      (rows[r] ||= [])[c] = value;
    };
    const number = (xf, n) => (dates && isDate(xf) ? serialToDate(n, date1904) : String(Number(n.toPrecision(15))));
    let pendingFormula = null;
    for (let j = start + 1; j < records.length && records[j].id !== 0x0A; j++) {
      const { id, data } = records[j];
      const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
      if (id === 0xFD) put(dv.getUint16(0, true), dv.getUint16(2, true), sst[dv.getUint32(6, true)] ?? '');
      else if (id === 0x203) put(dv.getUint16(0, true), dv.getUint16(2, true), number(dv.getUint16(4, true), dv.getFloat64(6, true)));
      else if (id === 0x27E) put(dv.getUint16(0, true), dv.getUint16(2, true), number(dv.getUint16(4, true), rk(dv.getUint32(6, true))));
      else if (id === 0xBD) {
        const row = dv.getUint16(0, true);
        const first = dv.getUint16(2, true);
        const last = dv.getUint16(data.length - 2, true);
        for (let c = first; c <= last; c++) { const o = 4 + (c - first) * 6; put(row, c, number(dv.getUint16(o, true), rk(dv.getUint32(o + 2, true)))); }
      } else if (id === 0x204) { const n = dv.getUint16(6, true); put(dv.getUint16(0, true), dv.getUint16(2, true), new TextDecoder(data[8] & 1 ? 'utf-16le' : 'latin1').decode(data.subarray(9, 9 + n * (data[8] & 1 ? 2 : 1)))); } else if (id === 0x205) put(dv.getUint16(0, true), dv.getUint16(2, true), data[7] ? '#ERROR' : data[6] ? 'TRUE' : 'FALSE');
      else if (id === 0x06) {
        const row = dv.getUint16(0, true);
        const col = dv.getUint16(2, true);
        if (data[12] === 0xFF && data[13] === 0xFF) {
          if (data[6] === 0) pendingFormula = [row, col];
          else if (data[6] === 1) put(row, col, data[8] ? 'TRUE' : 'FALSE');
          else if (data[6] === 2) put(row, col, '#ERROR');
        } else put(row, col, number(dv.getUint16(4, true), dv.getFloat64(6, true)));
      } else if (id === 0x207 && pendingFormula) {
        const n = dv.getUint16(0, true);
        put(pendingFormula[0], pendingFormula[1], new TextDecoder(data[2] & 1 ? 'utf-16le' : 'latin1').decode(data.subarray(3, 3 + n * (data[2] & 1 ? 2 : 1))));
        pendingFormula = null;
      }
    }
    const width = rows.reduce((n, r) => Math.max(n, r ? r.length : 0), 0);
    out.push({ name: sheet.name, hidden: sheet.hidden, rows: Array.from({ length: rows.length }, (_, r) => Array.from({ length: width }, (_, c) => rows[r]?.[c] ?? '')) });
  }
  if (!out.length) throw new ToolError(t('There is nothing in this file to convert.'));
  return out;
}

const picked = (sheets, wanted) => {
  const w = String(wanted || '').trim();
  if (!w) return sheets;
  const hit = sheets.find((s) => s.name.toLowerCase() === w.toLowerCase()) || (/^\d+$/.test(w) ? sheets[Number(w) - 1] : undefined);
  if (!hit) throw new ToolError(t('There is no sheet “{name}”. The sheets are: {list}', { name: w, list: sheets.map((s) => s.name).join(', ') }));
  return [hit];
};

const csvOf = (rows) => rows.map((r) => r.map((v) => {
  let s = String(v ?? '');
  if (/^[=+\-@\t\r]/.test(s) && Number.isNaN(Number(s))) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}).join(',')).join('\r\n') + '\r\n';

export async function xlsToCsv(file, o = {}) {
  const sheets = picked(await readXls(file, { dates: o.dates !== false }), o.sheet);
  if (sheets.length === 1) return makeFile(`${baseName(file.name)}.csv`, csvOf(sheets[0].rows), 'text/csv');
  const names = sheetNames(sheets.map((s) => s.name));
  return sheets.map((s, i) => makeFile(`${baseName(file.name)}-${names[i].replace(/[\\/]/g, '-')}.csv`, csvOf(s.rows), 'text/csv'));
}

export async function xlsToJson(file, o = {}) {
  const sheets = picked(await readXls(file, { dates: o.dates !== false }), o.sheet);
  const shape = (rows) => {
    if (!o.header) return rows;
    const [head = [], ...rest] = rows;
    const keys = head.map((h, i) => String(h || `column${i + 1}`));
    return rest.map((r) => Object.fromEntries(keys.map((k, i) => [k, r[i] ?? ''])));
  };
  const data = sheets.length === 1 ? shape(sheets[0].rows) : Object.fromEntries(sheets.map((s) => [s.name, shape(s.rows)]));
  return makeFile(`${baseName(file.name)}.json`, `${JSON.stringify(data, null, 2)}\n`, 'application/json');
}

export async function xlsToXlsx(file) {
  const sheets = await readXls(file, { dates: true });
  return writeXlsx(sheets.map((s) => ({ name: s.name, rows: s.rows })), { numbers: true, bold: false, name: `${baseName(file.name)}.xlsx` });
}

// Re-exported so the .xlsx reader stays the one place that explains an old file.
export { readXlsx };
