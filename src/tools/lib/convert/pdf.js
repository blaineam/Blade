// PDF to text and to pictures, with PDF.js. Its worker file is served from Blade's own files
// (listed in convert.assets.json), so it works offline and nothing is fetched from elsewhere.
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile } from '../../../core/values.js';
import { check, baseName } from './util.js';

const MAX_PAGES = 500;

async function open(file, ctx) {
  check(file);
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (typeof window !== 'undefined' && ctx?.asset) pdfjs.GlobalWorkerOptions.workerSrc = ctx.asset('wasm/pdf.worker.js');
  const task = pdfjs.getDocument({ data: file.bytes.slice(), isEvalSupported: false, useSystemFonts: true, disableFontFace: false, verbosity: 0 });
  try { const pdf = await task.promise; pdf.close = () => task.destroy(); return pdf; } catch (error) {
    if (error?.name === 'PasswordException') throw new ToolError(t('This PDF is password-protected, which is not supported.'));
    throw new ToolError(t('This does not look like a valid {what} file.', { what: 'PDF' }));
  }
}

/** "1-3,5" → [1,2,3,5], limited to the pages that exist. */
export function pageList(text, count) {
  const s = String(text || '').trim();
  if (!s) return Array.from({ length: Math.min(count, MAX_PAGES) }, (_, i) => i + 1);
  const out = new Set();
  for (const part of s.split(',')) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+))?\s*$/.exec(part);
    if (!m) throw new ToolError(t('Write pages like 1-3, 5.'));
    const a = Number(m[1]);
    const b = Number(m[2] || m[1]);
    for (let p = Math.max(1, Math.min(a, b)); p <= Math.min(count, Math.max(a, b)); p++) out.add(p);
  }
  if (!out.size) throw new ToolError(t('None of those pages exist in this PDF.'));
  return [...out].slice(0, MAX_PAGES);
}

export async function pdfToText(file, o = {}, ctx) {
  const pdf = await open(file, ctx);
  const pages = pageList(o.pages, pdf.numPages);
  const out = [];
  for (const [i, number] of pages.entries()) {
    const page = await pdf.getPage(number);
    const content = await page.getTextContent();
    let line = '';
    const lines = [];
    for (const item of content.items) {
      line += item.str;
      if (item.hasEOL) { lines.push(line); line = ''; }
    }
    if (line) lines.push(line);
    out.push(lines.join('\n'));
    ctx?.progress?.((i + 1) / pages.length);
  }
  await pdf.close();
  const text = out.map((p, i) => (pages.length > 1 && o.markers ? `--- ${t('Page {n}', { n: pages[i] })} ---\n${p}` : p)).join('\n\n').trim();
  if (!text) throw new ToolError(t('This PDF has no text to extract. It may be scanned pictures.'));
  return makeFile(`${baseName(file.name)}.txt`, `${text}\n`, 'text/plain');
}

export const pdfToImages = (format) => async (file, o = {}, ctx) => {
  const pdf = await open(file, ctx);
  const pages = pageList(o.pages, pdf.numPages);
  const scale = Math.min(6, Math.max(0.5, (Number(o.dpi) || 150) / 72));
  const mime = format === 'jpg' ? 'image/jpeg' : 'image/png';
  const out = [];
  for (const [i, number] of pages.entries()) {
    const page = await pdf.getPage(number);
    const viewport = page.getViewport({ scale });
    if (viewport.width * viewport.height > 80_000_000) throw new ToolError(t('That page is too large at this resolution. Choose a lower one.'));
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport }).promise;
    const blob = await new Promise((resolve) => { canvas.toBlob(resolve, mime, 0.92); });
    out.push(makeFile(`${baseName(file.name)}-${String(number).padStart(String(pdf.numPages).length, '0')}.${format}`, new Uint8Array(await blob.arrayBuffer()), mime));
    canvas.width = canvas.height = 0;
    ctx?.progress?.((i + 1) / pages.length);
  }
  await pdf.close();
  return out.length === 1 ? out[0] : out;
};
