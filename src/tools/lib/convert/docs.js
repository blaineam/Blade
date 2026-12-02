// Document converters: Word, OpenDocument, RTF, EPUB and plain text/Markdown/HTML in every direction that
// is useful. Everything is read and written here, in the page; nothing is uploaded.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { readZip, checkArchive, unzipEntry } from '../files/zip.js';
import { check, baseName, decodeText, escapeHtml, page, htmlToMarkdown, htmlToText, useTool, textFile } from './util.js';

const damaged = (what) => new ToolError(t('This does not look like a valid {what} file.', { what }));

// ---- Word --------------------------------------------------------------------------------------------

async function mammothHtml(file, images) {
  const mammoth = (await import('mammoth')).default || (await import('mammoth'));
  // The browser build reads an ArrayBuffer, the Node build a Buffer.
  const source = typeof Buffer !== 'undefined' ? { buffer: Buffer.from(file.bytes) } : { arrayBuffer: file.bytes.buffer.slice(file.bytes.byteOffset, file.bytes.byteOffset + file.bytes.byteLength) };
  try {
    const options = images ? {} : { convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: '' })) };
    return (await mammoth.convertToHtml(source, options)).value;
  } catch (error) {
    throw damaged('DOCX');
  }
}

export async function docxToHtml(file, o = {}) {
  check(file);
  return textFile(`${baseName(file.name)}.html`, page(baseName(file.name), await mammothHtml(file, o.images !== false)), 'text/html');
}
export async function docxToMarkdown(file) {
  check(file);
  return textFile(`${baseName(file.name)}.md`, (await htmlToMarkdown(await mammothHtml(file, false))).replace(/!\[[^\]]*\]\(\)/g, ''), 'text/markdown');
}
export async function docxToText(file) {
  check(file);
  return textFile(`${baseName(file.name)}.txt`, await htmlToText(await mammothHtml(file, false)));
}

// ---- HTML or Markdown to Word ------------------------------------------------------------------------

export async function htmlToDocxFile(html, name, title) {
  const docx = await import('docx');
  const { parse } = await import('parse5');
  const { Document, Packer, Paragraph, TextRun, HeadingLevel, ExternalHyperlink, Table, TableRow, TableCell, WidthType, AlignmentType } = docx;
  const HEADINGS = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3, HeadingLevel.HEADING_4, HeadingLevel.HEADING_5, HeadingLevel.HEADING_6];
  const attr = (node, key) => node.attrs?.find((a) => a.name === key)?.value;

  // Inline content becomes runs; `style` carries bold/italic/etc. down through nested tags.
  const runs = (node, style = {}) => {
    const out = [];
    for (const child of node.childNodes || []) {
      if (child.nodeName === '#text') {
        const text = child.value.replace(/\s+/g, ' ');
        if (text) out.push(new TextRun({ text, ...style }));
      } else if (child.nodeName === 'br') out.push(new TextRun({ break: 1 }));
      else if (['strong', 'b'].includes(child.nodeName)) out.push(...runs(child, { ...style, bold: true }));
      else if (['em', 'i'].includes(child.nodeName)) out.push(...runs(child, { ...style, italics: true }));
      else if (child.nodeName === 'u') out.push(...runs(child, { ...style, underline: {} }));
      else if (['s', 'del', 'strike'].includes(child.nodeName)) out.push(...runs(child, { ...style, strike: true }));
      else if (['code', 'kbd', 'samp'].includes(child.nodeName)) out.push(...runs(child, { ...style, font: 'Courier New' }));
      else if (child.nodeName === 'a' && /^(https?:|mailto:)/i.test(attr(child, 'href') || '')) out.push(new ExternalHyperlink({ link: attr(child, 'href'), children: runs(child, { ...style, style: 'Hyperlink', color: '0563C1', underline: {} }) }));
      else if (child.nodeName === 'img') { const alt = attr(child, 'alt'); if (alt) out.push(new TextRun({ text: `[${alt}]`, ...style })); } else if (!['script', 'style'].includes(child.nodeName)) out.push(...runs(child, style));
    }
    return out;
  };

  const INLINE = new Set(['#text', 'strong', 'b', 'em', 'i', 'u', 's', 'del', 'strike', 'code', 'kbd', 'samp', 'a', 'span', 'br', 'img', 'small', 'sub', 'sup', 'mark']);
  const blocks = (node, ctx = {}) => {
    const out = [];
    let loose = [];
    const flush = () => {
      if (loose.some((n) => n.nodeName !== '#text' || n.value.trim())) out.push(new Paragraph({ children: runs({ childNodes: loose }), ...ctx.paragraph }));
      loose = [];
    };
    for (const child of node.childNodes || []) {
      if (INLINE.has(child.nodeName)) { loose.push(child); continue; }
      flush();
      const name = child.nodeName;
      if (/^h[1-6]$/.test(name)) out.push(new Paragraph({ heading: HEADINGS[Number(name[1]) - 1], children: runs(child) }));
      else if (name === 'p') out.push(new Paragraph({ children: runs(child), ...ctx.paragraph }));
      else if (name === 'ul' || name === 'ol') {
        for (const li of (child.childNodes || []).filter((n) => n.nodeName === 'li')) {
          const inner = (li.childNodes || []).filter((n) => !['ul', 'ol'].includes(n.nodeName));
          out.push(new Paragraph({ children: runs({ childNodes: inner }), bullet: name === 'ul' ? { level: ctx.level || 0 } : undefined, numbering: name === 'ol' ? { reference: 'blade-numbers', level: ctx.level || 0 } : undefined }));
          for (const nested of (li.childNodes || []).filter((n) => ['ul', 'ol'].includes(n.nodeName))) out.push(...blocks({ childNodes: [nested] }, { level: Math.min(8, (ctx.level || 0) + 1) }));
        }
      } else if (name === 'blockquote') out.push(...blocks(child, { paragraph: { indent: { left: 720 } } }));
      else if (name === 'pre') out.push(...runs(child).length ? [new Paragraph({ children: [new TextRun({ text: textOf(child), font: 'Courier New' })] })] : []);
      else if (name === 'hr') out.push(new Paragraph({ border: { bottom: { style: 'single', size: 6, color: '999999', space: 1 } } }));
      else if (name === 'table') out.push(table(child));
      else if (!['script', 'style', 'head', 'title', 'meta', 'link'].includes(name)) out.push(...blocks(child, ctx));
    }
    flush();
    return out;
  };
  const textOf = (node) => (node.nodeName === '#text' ? node.value : (node.childNodes || []).map(textOf).join(''));
  const find = (node, names, out = []) => { for (const c of node.childNodes || []) { if (names.includes(c.nodeName)) out.push(c); else find(c, names, out); } return out; };
  const table = (node) => {
    const rows = find(node, ['tr']).filter((tr) => find(node, ['table']).length >= 0);
    const cols = Math.max(1, ...rows.map((tr) => (tr.childNodes || []).filter((c) => ['td', 'th'].includes(c.nodeName)).length));
    return new Table({
      width: { size: 100, type: WidthType.PERCENTAGE },
      rows: rows.map((tr) => new TableRow({
        children: Array.from({ length: cols }, (_, i) => {
          const cell = (tr.childNodes || []).filter((c) => ['td', 'th'].includes(c.nodeName))[i];
          return new TableCell({ children: cell ? (blocks(cell).length ? blocks(cell) : [new Paragraph('')]) : [new Paragraph('')] });
        }),
      })),
    });
  };

  const tree = parse(html);
  const body = find(tree, ['body'])[0] || tree;
  const children = blocks(body);
  if (!children.length) throw new ToolError(t('There is nothing in this file to convert.'));
  const doc = new Document({
    title,
    numbering: { config: [{ reference: 'blade-numbers', levels: Array.from({ length: 9 }, (_, level) => ({ level, format: 'decimal', text: `%${level + 1}.`, alignment: AlignmentType.START, style: { paragraph: { indent: { left: 720 * (level + 1), hanging: 360 } } } })) }] },
    sections: [{ children }],
  });
  const bytes = new Uint8Array(await Packer.toArrayBuffer(doc));
  return { name: `${baseName(name)}.docx`, bytes, type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' };
}

export async function htmlToDocx(file) {
  check(file);
  return htmlToDocxFile(decodeText(file.bytes), file.name, baseName(file.name));
}
export async function markdownToDocx(file) {
  check(file);
  const { Marked } = await import('marked');
  return htmlToDocxFile(new Marked({ gfm: true }).parse(decodeText(file.bytes), { async: false }), file.name, baseName(file.name));
}
export async function textToDocx(file) {
  check(file);
  const html = decodeText(file.bytes).split(/\n{2,}/).map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('');
  return htmlToDocxFile(html, file.name, baseName(file.name));
}

// ---- RTF ---------------------------------------------------------------------------------------------

const RTF_SKIP = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'pict', 'object', 'header', 'footer', 'headerl', 'headerr', 'footerl', 'footerr', 'footnote', 'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'generator', 'listtable', 'listoverridetable', 'rsidtbl', 'xmlnstbl', 'mmathPr', 'fldinst']);

/** A small RTF reader: text, paragraphs, bold, italic and underline. Pictures and fields' codes are dropped. */
export function parseRtf(source) {
  if (!/^\s*\{\\rtf/i.test(source)) throw damaged('RTF');
  const paragraphs = [];
  let runs = [];
  const state = { bold: false, italic: false, underline: false, skip: 0, uc: 1 };
  const stack = [];
  let skipDepth = -1;
  let pendingSkip = 0;
  let text = '';
  const emit = () => { if (text) { runs.push({ text, bold: state.bold, italic: state.italic, underline: state.underline }); text = ''; } };
  const endParagraph = () => { emit(); paragraphs.push(runs); runs = []; };
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    if (c === '{') { stack.push({ ...state }); i++; if (source.startsWith('\\*', i)) { skipDepth = skipDepth < 0 ? stack.length : skipDepth; } } else if (c === '}') {
      emit();
      Object.assign(state, stack.pop() || {});
      if (skipDepth > stack.length) skipDepth = -1;
      i++;
    } else if (c === '\\') {
      const next = source[i + 1];
      if (next === '\n' || next === '\r') { if (skipDepth < 0) endParagraph(); i += 2; } else if (next === '\\' || next === '{' || next === '}') { if (skipDepth < 0) text += next; i += 2; } else if (next === '\'') {
        const code = parseInt(source.slice(i + 2, i + 4), 16);
        if (skipDepth < 0 && pendingSkip === 0) text += new TextDecoder('windows-1252').decode(Uint8Array.of(code));
        else if (pendingSkip > 0) pendingSkip--;
        i += 4;
      } else if (next === '~') { if (skipDepth < 0) text += ' '; i += 2; } else if (next === '-' || next === '_') { i += 2; } else if (next === '*') { i += 2; } else {
        const m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(source.slice(i, i + 40));
        if (!m) { i += 2; continue; }
        const [all, word, arg] = m;
        i += all.length;
        const n = arg === undefined ? undefined : Number(arg);
        if (RTF_SKIP.has(word)) skipDepth = skipDepth < 0 ? stack.length : skipDepth;
        if (skipDepth >= 0) continue;
        if (word === 'par' || word === 'sect' || word === 'page') endParagraph();
        else if (word === 'line') text += '\n';
        else if (word === 'tab') text += '\t';
        else if (word === 'emdash') text += '—';
        else if (word === 'endash') text += '–';
        else if (word === 'lquote') text += '‘';
        else if (word === 'rquote') text += '’';
        else if (word === 'ldblquote') text += '“';
        else if (word === 'rdblquote') text += '”';
        else if (word === 'bullet') text += '•';
        else if (word === 'b') { emit(); state.bold = n !== 0; } else if (word === 'i') { emit(); state.italic = n !== 0; } else if (word === 'ul') { emit(); state.underline = n !== 0; } else if (word === 'ulnone') { emit(); state.underline = false; } else if (word === 'plain') { emit(); state.bold = state.italic = state.underline = false; } else if (word === 'uc') state.uc = n ?? 1;
        else if (word === 'u') {
          text += String.fromCodePoint(((n ?? 0) + 65536) % 65536);
          pendingSkip = state.uc;
        }
      }
    } else if (c === '\r' || c === '\n') i++;
    else {
      if (skipDepth < 0) { if (pendingSkip > 0) pendingSkip--; else text += c; }
      i++;
    }
  }
  endParagraph();
  return paragraphs.filter((p, index) => p.length || (index > 0 && paragraphs[index - 1].length));
}

const rtfHtml = (paragraphs) => paragraphs.map((runs) => `<p>${runs.map((r) => {
  let s = escapeHtml(r.text).replace(/\n/g, '<br>');
  if (r.underline) s = `<u>${s}</u>`;
  if (r.italic) s = `<em>${s}</em>`;
  if (r.bold) s = `<strong>${s}</strong>`;
  return s;
}).join('')}</p>`).join('\n');

export async function rtfToText(file) {
  check(file);
  return textFile(`${baseName(file.name)}.txt`, `${parseRtf(new TextDecoder('windows-1252').decode(file.bytes)).map((p) => p.map((r) => r.text).join('')).join('\n').trim()}\n`);
}
export async function rtfToHtml(file) {
  check(file);
  return textFile(`${baseName(file.name)}.html`, page(baseName(file.name), rtfHtml(parseRtf(new TextDecoder('windows-1252').decode(file.bytes)))), 'text/html');
}
export async function rtfToMarkdown(file) {
  check(file);
  return textFile(`${baseName(file.name)}.md`, await htmlToMarkdown(rtfHtml(parseRtf(new TextDecoder('windows-1252').decode(file.bytes)))), 'text/markdown');
}

// ---- zip-based formats (OpenDocument, EPUB, PowerPoint) -------------------------------------------------

async function zipFiles(file, what) {
  check(file);
  let entries;
  try { entries = readZip(file.bytes); } catch { throw damaged(what); }
  checkArchive(entries, file.bytes.length);
  const find = (name) => entries.find((e) => e.name === name);
  const text = async (name) => { const e = find(name); return e ? decodeText(await unzipEntry(file.bytes, e)) : null; };
  return { entries, find, text, bytes: async (name) => { const e = find(name); return e ? unzipEntry(file.bytes, e) : null; } };
}

// OpenDocument text becomes HTML by walking its XML in document order.
async function odtToHtmlString(file) {
  const zip = await zipFiles(file, 'ODT');
  const xml = await zip.text('content.xml');
  if (!xml) throw damaged('ODT');
  const { XMLParser } = await import('fast-xml-parser');
  const doc = new XMLParser({ preserveOrder: true, ignoreAttributes: false, attributeNamePrefix: '@', trimValues: false, processEntities: true }).parse(xml);
  const nameOf = (node) => Object.keys(node).find((k) => k !== ':@' && k !== '#text');
  const attrOf = (node, k) => node[':@']?.[`@${k}`];
  const inline = (nodes) => nodes.map((n) => {
    if ('#text' in n) return escapeHtml(n['#text']);
    const name = nameOf(n);
    const kids = n[name];
    if (name === 'text:span') return inline(kids);
    if (name === 'text:a') return `<a href="${escapeHtml(attrOf(n, 'xlink:href') || '#')}">${inline(kids)}</a>`;
    if (name === 'text:s') return ' '.repeat(Math.min(50, Number(attrOf(n, 'text:c')) || 1));
    if (name === 'text:tab') return '\t';
    if (name === 'text:line-break') return '<br>';
    return '';
  }).join('');
  const block = (nodes) => nodes.map((n) => {
    const name = nameOf(n);
    const kids = n[name] || [];
    if (name === 'text:h') return `<h${Math.min(6, Math.max(1, Number(attrOf(n, 'text:outline-level')) || 1))}>${inline(kids)}</h${Math.min(6, Math.max(1, Number(attrOf(n, 'text:outline-level')) || 1))}>`;
    if (name === 'text:p') return `<p>${inline(kids)}</p>`;
    if (name === 'text:list') return `<ul>${kids.map((item) => `<li>${block(item['text:list-item'] || [])}</li>`).join('')}</ul>`;
    if (name === 'table:table') return `<table>${kids.filter((k) => k['table:table-row']).map((row) => `<tr>${row['table:table-row'].filter((c) => c['table:table-cell']).map((cell) => `<td>${block(cell['table:table-cell'])}</td>`).join('')}</tr>`).join('')}</table>`;
    if (['office:text', 'office:body', 'office:document-content', 'text:section'].includes(name)) return block(kids);
    return '';
  }).join('\n');
  const root = doc.find((n) => nameOf(n) === 'office:document-content');
  if (!root) throw damaged('ODT');
  return block(root['office:document-content']);
}

export async function odtToHtml(file) {
  return textFile(`${baseName(file.name)}.html`, page(baseName(file.name), await odtToHtmlString(file)), 'text/html');
}
export async function odtToMarkdown(file) {
  return textFile(`${baseName(file.name)}.md`, await htmlToMarkdown(await odtToHtmlString(file)), 'text/markdown');
}
export async function odtToText(file) {
  return textFile(`${baseName(file.name)}.txt`, await htmlToText(await odtToHtmlString(file)));
}

async function epubChapters(file) {
  const zip = await zipFiles(file, 'EPUB');
  const container = await zip.text('META-INF/container.xml');
  const opfPath = container && /full-path="([^"]+)"/.exec(container)?.[1];
  const opf = opfPath && (await zip.text(opfPath));
  if (!opf) throw damaged('EPUB');
  const dir = opfPath.includes('/') ? opfPath.slice(0, opfPath.lastIndexOf('/') + 1) : '';
  const items = new Map([...opf.matchAll(/<item\b[^>]*>/g)].map((m) => [/\bid="([^"]*)"/.exec(m[0])?.[1], /\bhref="([^"]*)"/.exec(m[0])?.[1]]));
  const order = [...opf.matchAll(/<itemref\b[^>]*\bidref="([^"]*)"/g)].map((m) => items.get(m[1])).filter(Boolean);
  const title = /<dc:title[^>]*>([^<]*)</.exec(opf)?.[1] || baseName(file.name);
  const chapters = [];
  for (const href of order) {
    const path = decodeURIComponent((dir + href).split('#')[0]).replace(/[^/]+\/\.\.\//g, '');
    const html = await zip.text(path);
    if (html) chapters.push(/<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] || html);
  }
  if (!chapters.length) throw damaged('EPUB');
  return { title, html: chapters.join('\n<hr>\n') };
}
export async function epubToHtml(file) { const { title, html } = await epubChapters(file); return textFile(`${baseName(file.name)}.html`, page(title, html), 'text/html'); }
export async function epubToMarkdown(file) { const { html } = await epubChapters(file); return textFile(`${baseName(file.name)}.md`, await htmlToMarkdown(html), 'text/markdown'); }
export async function epubToText(file) { const { html } = await epubChapters(file); return textFile(`${baseName(file.name)}.txt`, await htmlToText(html)); }

/** HTML (or Markdown or text, turned into HTML first) becomes an EPUB, one chapter per top-level heading. */
async function buildEpub(html, name, o = {}) {
  const { zipSync, strToU8 } = await import('fflate');
  const { parse, serializeOuter } = await import('parse5');
  const tree = parse(html);
  const find = (n, tag) => (n.nodeName === tag ? n : (n.childNodes || []).map((c) => find(c, tag)).find(Boolean));
  const body = find(tree, 'body');
  const title = o.title || find(tree, 'title')?.childNodes?.[0]?.value || baseName(name);
  const xhtml = (nodes) => nodes.map((n) => (n.nodeName === '#text' ? escapeHtml(n.value) : serializeOuter ? serializeOuter(n) : '')).join('');
  const chapters = [];
  let current = { title, nodes: [] };
  for (const node of body?.childNodes || []) {
    if (/^h[12]$/.test(node.nodeName) && current.nodes.some((x) => x.nodeName !== '#text' || x.value.trim())) { chapters.push(current); current = { title: '', nodes: [] }; }
    if (/^h[12]$/.test(node.nodeName) && !current.title) current.title = (node.childNodes || []).map((c) => c.value || '').join('').trim() || title;
    current.nodes.push(node);
  }
  chapters.push(current);
  const id = `urn:uuid:${crypto.randomUUID()}`;
  const doc = (heading, inner) => `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><head><meta charset="utf-8"/><title>${escapeHtml(heading)}</title></head><body>${inner}</body></html>`;
  const files = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8('<?xml version="1.0"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'),
    'OEBPS/nav.xhtml': strToU8(doc(title, `<nav epub:type="toc"><ol>${chapters.map((c, i) => `<li><a href="c${i + 1}.xhtml">${escapeHtml(c.title || `${i + 1}`)}</a></li>`).join('')}</ol></nav>`)),
    'OEBPS/content.opf': strToU8(`<?xml version="1.0" encoding="utf-8"?><package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="id"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="id">${id}</dc:identifier><dc:title>${escapeHtml(title)}</dc:title><dc:language>${escapeHtml(o.language || 'en')}</dc:language><meta property="dcterms:modified">${new Date().toISOString().slice(0, 19)}Z</meta></metadata><manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>${chapters.map((c, i) => `<item id="c${i + 1}" href="c${i + 1}.xhtml" media-type="application/xhtml+xml"/>`).join('')}</manifest><spine>${chapters.map((c, i) => `<itemref idref="c${i + 1}"/>`).join('')}</spine></package>`),
  };
  chapters.forEach((c, i) => { files[`OEBPS/c${i + 1}.xhtml`] = strToU8(doc(c.title || title, xhtml(c.nodes).replace(/<(br|hr|img)([^>]*?)\s*\/?>/g, '<$1$2/>'))); });
  return { name: `${baseName(name)}.epub`, bytes: zipSync(files), type: 'application/epub+zip' };
}
export async function htmlToEpub(file, o) { check(file); return buildEpub(decodeText(file.bytes), file.name, o); }
export async function markdownToEpub(file, o) {
  check(file);
  const { Marked } = await import('marked');
  return buildEpub(`<html><body>${new Marked({ gfm: true }).parse(decodeText(file.bytes), { async: false })}</body></html>`, file.name, o);
}
export async function textToEpub(file, o) {
  check(file);
  return buildEpub(`<html><body>${decodeText(file.bytes).split(/\n{2,}/).map((p) => `<p>${escapeHtml(p).replace(/\n/g, '<br/>')}</p>`).join('')}</body></html>`, file.name, o);
}

export async function pptxToText(file) {
  const zip = await zipFiles(file, 'PPTX');
  const slides = zip.entries.filter((e) => /^ppt\/slides\/slide\d+\.xml$/.test(e.name)).sort((a, b) => Number(a.name.match(/\d+/)[0]) - Number(b.name.match(/\d+/)[0]));
  if (!slides.length) throw damaged('PPTX');
  const out = [];
  for (const [i, entry] of slides.entries()) {
    const xml = decodeText(await unzipEntry(file.bytes, entry));
    const paragraphs = [...xml.matchAll(/<a:p\b[\s\S]*?<\/a:p>/g)].map((p) => [...p[0].matchAll(/<a:t[^>]*>([^<]*)<\/a:t>/g)].map((m) => m[1]).join('')).filter(Boolean);
    out.push(`# ${t('Slide {n}', { n: i + 1 })}\n\n${paragraphs.map((s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")).join('\n')}\n`);
  }
  return textFile(`${baseName(file.name)}.txt`, out.join('\n'));
}

export const useMarkdownTool = useTool;
