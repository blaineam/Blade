// Reading and writing .xlsx workbooks: cell values only. Workbooks are untrusted, so the ZIP is
// checked before unpacking, XML is read by a small scanner that expands no custom entities, and
// formulas are never run: the value the spreadsheet saved is used.
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile, utf8 } from '../../../core/values.js';
import { readZip, checkArchive, unzipEntry } from '../files/zip.js';

export const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const MAX_PART = 150 * 1024 * 1024;
const MAX_CELLS = 3_000_000;
export const MAX_ROWS = 1_048_576;
export const MAX_COLUMNS = 16_384;

const notXlsx = () => new ToolError(t('This is not a readable .xlsx workbook.'));

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s) => (s.includes('&') ? s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) => {
  if (e[0] !== '#') return ENTITIES[e] ?? m;
  const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : m;
}) : s);

export const attributes = (source) => {
  const out = Object.create(null);
  for (const m of source.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) out[m[1]] = decode(m[2] ?? m[3]);
  return out;
};

/** Walks the XML once. Namespace prefixes are dropped from element names. */
export function walkXml(xml, { open, close, text }) {
  const token = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<(\/?)([\w:.-]+)((?:[^>"']|"[^"]*"|'[^']*')*?)(\/?)>|([^<]+)/g;
  for (const m of xml.matchAll(token)) {
    if (m[1] !== undefined) text?.(m[1]);
    else if (m[3] !== undefined) {
      const name = m[3].slice(m[3].indexOf(':') + 1);
      if (m[2]) close?.(name);
      else {
        open?.(name, m[4]);
        if (m[5]) close?.(name);
      }
    } else if (m[6] !== undefined) text?.(decode(m[6]));
  }
}

/** Excel writes characters XML cannot hold as _x000D_. */
const unescapeCell = (s) => s.replace(/_x([0-9a-fA-F]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

export const columnNumber = (ref) => {
  let n = 0;
  for (const c of /^[A-Z]*/.exec(ref)[0]) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
};
export const columnLetters = (index) => {
  let s = '';
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
};

const BUILTIN_DATE = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58]);
export const isDateFormat = (code) => /[ymdhs]/i.test(String(code).replace(/"[^"]*"|\\.|\[(?!h+\]|m+\]|s+\])[^\]]*\]|_.|\*./gi, '').replace(/general/gi, ''));

/** A spreadsheet date serial as ISO text. */
export function serialToDate(serial, date1904 = false) {
  const time = serial >= 0 && serial < 1;
  // The 1900 system counts a 29 February 1900 that never happened.
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, serial < 60 ? 31 : 30);
  const date = new Date(epoch + Math.round(serial * 86400) * 1000);
  if (Number.isNaN(date.getTime()) || serial < 0 || serial > 2_958_465.99999) return String(serial);
  const iso = date.toISOString();
  if (time && !date1904) return iso.slice(11, 19);
  return iso.slice(11, 19) === '00:00:00' ? iso.slice(0, 10) : `${iso.slice(0, 10)} ${iso.slice(11, 19)}`;
}

/** @returns {Promise<{name: string, rows: string[][]}[]>} */
export async function readXlsx(bytes, { dates = true } = {}) {
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new ToolError(t('This is an old .xls file or a password-protected workbook. Save it as an unprotected .xlsx file.'));
  let entries;
  try { entries = readZip(bytes); } catch { throw notXlsx(); }
  checkArchive(entries, bytes.length);
  const byName = new Map(entries.map((e) => [e.name.replace(/^\//, '').toLowerCase(), e]));
  const part = async (name) => {
    const entry = byName.get(name.toLowerCase());
    if (!entry) return null;
    if (entry.size > MAX_PART) throw new ToolError(t('This workbook is too large to open here.'));
    return new TextDecoder().decode(await unzipEntry(bytes, entry));
  };

  const workbook = await part('xl/workbook.xml');
  if (!workbook) throw notXlsx();
  const sheets = [];
  let date1904 = false;
  walkXml(workbook, { open: (name, a) => {
    if (name === 'sheet') { const x = attributes(a); sheets.push({ name: x.name || `Sheet${sheets.length + 1}`, id: x['r:id'] || x[Object.keys(x).find((k) => k.endsWith(':id'))] }); }
    if (name === 'workbookPr') date1904 = /^(1|true)$/.test(attributes(a).date1904 || '');
  } });
  const targets = new Map();
  walkXml((await part('xl/_rels/workbook.xml.rels')) || '', { open: (name, a) => {
    if (name !== 'Relationship') return;
    const x = attributes(a);
    targets.set(x.Id, x.Target?.startsWith('/') ? x.Target.slice(1) : `xl/${x.Target}`);
  } });

  const shared = [];
  {
    let current = null;
    let inText = false;
    let phonetic = 0;
    walkXml((await part('xl/sharedStrings.xml')) || '', {
      open: (name) => { if (name === 'si') current = ''; else if (name === 't') inText = true; else if (name === 'rPh') phonetic++; },
      close: (name) => { if (name === 'si') shared.push(unescapeCell(current ?? '')); else if (name === 't') inText = false; else if (name === 'rPh') phonetic--; },
      text: (s) => { if (inText && !phonetic) current += s; },
    });
  }

  const dateStyles = new Set();
  {
    const custom = new Map();
    let inStyles = false;
    let index = 0;
    walkXml((await part('xl/styles.xml')) || '', {
      open: (name, a) => {
        if (name === 'numFmt') { const x = attributes(a); custom.set(Number(x.numFmtId), x.formatCode); }
        if (name === 'cellXfs') inStyles = true;
        else if (inStyles && name === 'xf') {
          const id = Number(attributes(a).numFmtId || 0);
          if (BUILTIN_DATE.has(id) || (custom.has(id) && isDateFormat(custom.get(id)))) dateStyles.add(index);
          index++;
        }
      },
      close: (name) => { if (name === 'cellXfs') inStyles = false; },
    });
  }

  const out = [];
  let cells = 0;
  for (const sheet of sheets) {
    const xml = await part(targets.get(sheet.id) || `xl/worksheets/sheet${out.length + 1}.xml`);
    if (xml === null) continue;
    const rows = [];
    let row = -1;
    let column = -1;
    let cell = null;
    let reading = false;
    let phonetic = 0;
    walkXml(xml, {
      open: (name, a) => {
        if (name === 'row') {
          const r = Number(attributes(a).r);
          row = r > 0 ? r - 1 : row + 1;
          column = -1;
        } else if (name === 'c') {
          const x = attributes(a);
          column = x.r ? columnNumber(x.r) : column + 1;
          cell = { type: x.t || 'n', style: Number(x.s || 0), value: '', has: false };
        } else if ((name === 'v' || name === 't') && cell) reading = true;
        else if (name === 'rPh') phonetic++;
      },
      close: (name) => {
        if (name === 'v' || name === 't') reading = false;
        else if (name === 'rPh') phonetic--;
        else if (name === 'c' && cell) {
          let { value } = cell;
          if (cell.has) {
            if (cell.type === 's') value = shared[Number(value)] ?? '';
            else if (cell.type === 'b') value = value === '1' ? 'TRUE' : 'FALSE';
            else if (cell.type === 'n') {
              const n = Number(value);
              if (Number.isFinite(n)) value = dates && dateStyles.has(cell.style) ? serialToDate(n, date1904) : String(Number(n.toPrecision(15)));
            } else value = unescapeCell(value);
            if (value !== '') {
              if (row >= MAX_ROWS || column >= MAX_COLUMNS || column < 0) throw notXlsx();
              (rows[row] ||= [])[column] = value;
            }
          }
          cell = null;
        }
      },
      text: (s) => { if (reading && cell && !phonetic) { cell.value += s; cell.has = true; } },
    });
    // Fill the gaps so every row is the same width.
    let width = 0;
    for (const r of rows) if (r && r.length > width) width = r.length;
    if ((cells += rows.length * width) > MAX_CELLS) throw new ToolError(t('This workbook is too large to open here.'));
    out.push({ name: sheet.name, rows: Array.from({ length: rows.length }, (_, i) => Array.from({ length: width }, (_, k) => rows[i]?.[k] ?? '')) });
  }
  if (!out.length) throw notXlsx();
  return out;
}

const xml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const cellXml = (s) => xml(String(s)
  // Text that looks like an escape must be escaped itself, then characters XML cannot hold.
  .replace(/_(?=x[0-9a-fA-F]{4}_)/g, '_x005F_')
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\r\ud800-\udfff￾￿](?:(?<=[\ud800-\udbff])[\udc00-\udfff])?/g,
    (c) => (c.length === 2 ? c : `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`)));

/** Excel's rules for sheet names: 31 characters, no []:*?/\, unique. */
export function sheetNames(names) {
  const used = new Set();
  return names.map((raw, i) => {
    const base = String(raw).replace(/[[\]:*?/\\\u0000-\u001f]/g, ' ').replace(/^'+|'+$/g, '').trim().slice(0, 31) || `Sheet${i + 1}`;
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
    used.add(name.toLowerCase());
    return name;
  });
}

// Only plain numbers become numbers: leading zeros and very long digit strings are usually codes.
const asNumber = (s) => (/^-?(0|[1-9]\d{0,14})(\.\d{1,15})?$/.test(s) && s.replace(/\D/g, '').length <= 15 ? s : null);

export async function writeXlsx(sheets, { numbers = true, bold = true, name = 'table.xlsx' } = {}) {
  const { zipSync } = await import('fflate');
  const names = sheetNames(sheets.map((s) => s.name));
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
  const files = {};
  sheets.forEach((sheet, i) => {
    if (sheet.rows.length > MAX_ROWS || sheet.rows.some((r) => r.length > MAX_COLUMNS)) throw new ToolError(t('A sheet can hold at most {rows} rows and {columns} columns.', { rows: MAX_ROWS, columns: MAX_COLUMNS }));
    const body = sheet.rows.map((row, r) => `<row r="${r + 1}">${row.map((value, c) => {
      const s = String(value);
      if (s === '') return '';
      if (s.length > 32767) throw new ToolError(t('A cell has more than {max} characters, which a spreadsheet cannot hold.', { max: 32767 }));
      const style = bold && r === 0 ? ' s="1"' : '';
      const ref = `${columnLetters(c)}${r + 1}`;
      const number = numbers && !(bold && r === 0) ? asNumber(s) : null;
      // Text is stored as text, so nothing typed into a cell can become a formula.
      return number !== null ? `<c r="${ref}"><v>${number}</v></c>` : `<c r="${ref}" t="inlineStr"${style}><is><t xml:space="preserve">${cellXml(s)}</t></is></c>`;
    }).join('')}</row>`).join('');
    files[`xl/worksheets/sheet${i + 1}.xml`] = utf8(`${head}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`);
  });
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  files['[Content_Types].xml'] = utf8(`${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${names.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`);
  files['_rels/.rels'] = utf8(`${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  files['xl/workbook.xml'] = utf8(`${head}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets>${names.map((n, i) => `<sheet name="${xml(n)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`);
  files['xl/_rels/workbook.xml.rels'] = utf8(`${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${names.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`);
  files['xl/styles.xml'] = utf8(`${head}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf fontId="1" xfId="0" applyFont="1"/></cellXfs></styleSheet>`);
  return makeFile(name, zipSync(files, { level: 6 }), XLSX_TYPE);
}
