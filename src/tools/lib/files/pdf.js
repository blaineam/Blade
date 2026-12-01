// Shared PDF work on top of pdf-lib. DOM-free.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';

export const MAX_PAGE_LIST = 20_000;

export const pdfLib = () => import('pdf-lib');

export async function openPdf(file, { allowEncrypted = false } = {}) {
  const { PDFDocument } = await pdfLib();
  const head = String.fromCharCode(...file.bytes.subarray(0, 1024));
  if (!head.includes('%PDF-')) throw new ToolError(t('"{name}" is not a PDF.', { name: file.name }));
  let doc;
  try {
    doc = await PDFDocument.load(file.bytes, { updateMetadata: false, ignoreEncryption: true });
    doc.getPageCount();
  } catch {
    throw new ToolError(t('"{name}" is damaged and could not be read.', { name: file.name }));
  }
  if (doc.isEncrypted && !allowEncrypted) {
    throw new ToolError(t('"{name}" is password-protected or restricted. Save an unprotected copy first.', { name: file.name }));
  }
  return doc;
}

/**
 * "1-3, 5, 8-, last, odd, even, all" → zero-based page indices in the order written.
 * "5-1" counts down. An empty list means every page.
 */
export function parsePages(spec, count) {
  const out = [];
  const text = String(spec ?? '').trim().toLowerCase() || 'all';
  const number = (s, fallback) => {
    if (s === '') return fallback;
    const n = s === 'last' || s === 'end' ? count : Number(s);
    if (!Number.isInteger(n) || n < 1 || n > count) {
      throw new ToolError(t('There is no page "{page}". The document has {count}.', { page: s.slice(0, 20), count }));
    }
    return n;
  };
  for (const part of text.split(/[,;]+/).map((s) => s.trim()).filter(Boolean)) {
    if (part === 'all' || part === 'odd' || part === 'even') {
      for (let i = 0; i < count; i++) if (part === 'all' || (i % 2 === 0) === (part === 'odd')) out.push(i);
    } else {
      const range = /^(\d+|last|end)?\s*(-|–|\.\.)\s*(\d+|last|end)?$/.exec(part);
      if (range) {
        const a = number(range[1] || '', 1);
        const b = number(range[3] || '', count);
        const step = a <= b ? 1 : -1;
        for (let n = a; n !== b + step; n += step) {
          out.push(n - 1);
          if (out.length > MAX_PAGE_LIST) break;
        }
      } else out.push(number(part.replace(/\s+/g, ''), 1) - 1);
    }
    if (out.length > MAX_PAGE_LIST) throw new ToolError(t('That page list is too long.'));
  }
  if (!out.length) throw new ToolError(t('No pages are selected.'));
  return out;
}

/** A new document holding the given pages of `source`, in that order. */
export async function pickPages(source, indices) {
  const { PDFDocument } = await pdfLib();
  const doc = await PDFDocument.create();
  // Copying one unique list keeps shared fonts and pictures stored only once.
  const unique = [...new Set(indices)];
  const copies = await doc.copyPages(source, unique);
  const used = new Set();
  for (const index of indices) {
    if (!used.has(index)) doc.addPage(copies[unique.indexOf(index)]);
    else doc.addPage((await doc.copyPages(source, [index]))[0]);
    used.add(index);
  }
  return doc;
}

/**
 * How a page looks on screen: its displayed size, and a function that turns a point measured from
 * the displayed bottom-left corner into page coordinates.
 */
export function visualBox(page) {
  const { x, y, width: w, height: h } = page.getCropBox();
  const rotation = ((Math.round(page.getRotation().angle / 90) * 90) % 360 + 360) % 360;
  const turned = rotation === 90 || rotation === 270;
  const map = (u, v) => {
    if (rotation === 90) return { x: x + w - v, y: y + u };
    if (rotation === 180) return { x: x + w - u, y: y + h - v };
    if (rotation === 270) return { x: x + v, y: y + h - u };
    return { x: x + u, y: y + v };
  };
  return { width: turned ? h : w, height: turned ? w : h, rotation, map };
}

export function checkText(font, text) {
  try { font.encodeText(text.replace(/[\r\n]+/g, ' ')); } catch {
    throw new ToolError(t('The built-in PDF fonts only cover Latin letters. Remove other characters and emoji.'));
  }
}

const INFO_KEYS = ['Metadata', 'PieceInfo', 'LastModified'];

/** Removes the document information, XMP streams and editing-app data. */
export async function removeMetadata(doc) {
  const { PDFName, PDFRef } = await pdfLib();
  const { context } = doc;
  const drop = (dict, key) => {
    const value = dict.get(PDFName.of(key));
    if (value instanceof PDFRef) context.delete(value);
    dict.delete(PDFName.of(key));
  };
  const info = context.trailerInfo.Info;
  if (info instanceof PDFRef) context.delete(info);
  delete context.trailerInfo.Info;
  delete context.trailerInfo.ID;
  for (const [, object] of context.enumerateIndirectObjects()) {
    const dict = object?.dict ?? object;
    if (typeof dict?.get === 'function' && typeof dict?.delete === 'function' && dict.get(PDFName.of('Metadata'))) drop(dict, 'Metadata');
  }
  for (const key of INFO_KEYS) {
    drop(doc.catalog, key);
    for (const page of doc.getPages()) drop(page.node, key);
  }
}
