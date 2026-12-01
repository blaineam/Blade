// PDF, archive and file tools. Everything happens in memory on this device.
import { t, msg } from '../core/i18n.js';
import { ToolError, makeFile, renameExt, extensionOf, formatBytes, mimeFor } from '../core/values.js';
import { sniff, looksLikeText } from './lib/files/sniff.js';
import { safePath, uniqueName, readZip, checkArchive, unzipEntry, readTar, inflateStream, LIMITS } from './lib/files/zip.js';
import { pdfLib, openPdf, parsePages, pickPages, visualBox, checkText, removeMetadata } from './lib/files/pdf.js';
import { loadImage, encodeImage } from './lib/image/io.js';
import { jpegOrientation, jpegSize } from './lib/image/meta.js';
import { parseColor } from './lib/image/pixels.js';
import { crc32 } from './lib/image/png.js';

const MAX_OUTPUTS = 2000;

const pdf = (def) => ({ cat: 'files', in: 'file', accept: '.pdf,application/pdf', live: false, ...def });
const tool = (def) => ({ cat: 'files', in: 'file', ...def });

const stem = (name) => String(name || 'file').replace(/\.[^./\\]+$/, '') || 'file';
const saved = async (doc, name) => makeFile(name, await doc.save(), 'application/pdf');
const pagesOption = (label, fallback = '', help = msg('Examples: 1-3, 5, 8- · odd · even · last')) =>
  ({ id: 'pages', type: 'text', label, default: fallback, help });
const naturalSort = (files) => [...files].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }));
const colorOption = (fallback) => ({ id: 'color', type: 'color', label: msg('Color'), default: fallback });

// Small text PDFs, so "Try an example" works without a file.
const samplePdf = (pages) => `%PDF-1.4
1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj
2 0 obj<</Type/Pages/Count ${pages}/Kids[${Array.from({ length: pages }, (_, i) => `${i + 3} 0 R`).join(' ')}]>>endobj
${Array.from({ length: pages }, (_, i) => `${i + 3} 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 300 400]>>endobj`).join('\n')}
trailer<</Root 1 0 R>>
%%EOF`;

const SAMPLE_ZIP = 'UEsDBBQAAAAAAABgIVigslWtDQAAAA0AAAAJAAAAaGVsbG8udHh0SGVsbG8sIEJsYWRlIVBLAQIUABQAAAAAAABgIVigslWtDQAAAA0AAAAJAAAAAAAAAAAAAAAAAAAAAABoZWxsby50eHRQSwUGAAAAAAEAAQA3AAAANAAAAAAA';

/** Archives typed or pasted as Base64 are accepted too, which is handy in a pipeline. */
function binaryInput(file, looksRight) {
  if (file.name !== 'input.txt') return { file, typed: false };
  const text = new TextDecoder().decode(file.bytes).replace(/\s+/g, '');
  if (text.length >= 8 && /^[A-Za-z0-9+/]+={0,2}$/.test(text) && text.length % 4 !== 1) {
    const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    if (looksRight(bytes)) return { file: makeFile('input.bin', bytes), typed: true };
  }
  return { file, typed: false };
}

const isGzip = (b) => b[0] === 0x1f && b[1] === 0x8b;
const isZlib = (b) => b.length > 2 && (b[0] & 15) === 8 && b[0] >> 4 <= 7 && ((b[0] << 8) | b[1]) % 31 === 0;
const isZip = (b) => b[0] === 0x50 && b[1] === 0x4b;

/** Typed input that unpacks to text comes back as text; everything else is a file. */
function unpacked(bytes, name, typed) {
  if (typed && looksLikeText(bytes)) return new TextDecoder().decode(bytes);
  const kind = sniff(bytes);
  return makeFile(name, bytes, mimeFor(name) === 'application/octet-stream' ? kind?.mime : undefined);
}

function gzipName(bytes) {
  if (bytes.length < 11 || !(bytes[3] & 8)) return '';
  let p = 10;
  if (bytes[3] & 4) p += 2 + bytes[10] + (bytes[11] << 8);
  const end = bytes.indexOf(0, p);
  return end > p ? safePath(new TextDecoder('latin1').decode(bytes.subarray(p, end))).split('/').pop() : '';
}

const compressed = new Set(['zip', 'gz', 'bz2', 'xz', 'zst', '7z', 'rar', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'heic', 'mp4', 'mov', 'webm', 'mkv', 'mp3', 'm4a', 'ogg', 'flac', 'woff', 'woff2', 'docx', 'xlsx', 'pptx', 'epub', 'apk', 'jar']);

function entropy(bytes) {
  const counts = new Float64Array(256);
  for (const b of bytes) counts[b]++;
  let h = 0;
  for (const c of counts) if (c) h -= (c / bytes.length) * Math.log2(c / bytes.length);
  return h;
}

// ---- images into PDF pages ----------------------------------------------------

const PAPER = { a4: [595.28, 841.89], a3: [841.89, 1190.55], a5: [419.53, 595.28], letter: [612, 792], legal: [612, 1008] };

/** The pictures a file becomes: the original JPEG or PNG when possible, else one PNG per frame. */
async function pdfPictures(file, o, ctx) {
  const kind = sniff(file.bytes);
  if (kind?.ext === 'jpg' && jpegOrientation(file.bytes) === 1) {
    jpegSize(file.bytes);
    return [{ type: 'jpg', bytes: file.bytes }];
  }
  const anim = await loadImage(file, ctx);
  if (kind?.ext === 'png' && anim.frames.length === 1) return [{ type: 'png', bytes: file.bytes }];
  if (anim.frames.length > 1 && o.firstOnly) anim.frames.length = 1;
  const out = [];
  for (const frame of anim.frames) {
    const one = { ...anim, frames: [{ data: frame.data, delay: 0 }] };
    // A rotated photo is stored upright again, as JPEG so the PDF stays small.
    if (kind?.ext === 'jpg') out.push({ type: 'jpg', bytes: await encodeImage(one, 'jpeg', { quality: 92 }, ctx) });
    else out.push({ type: 'png', bytes: await encodeImage(one, 'png', { fast: true }, ctx) });
  }
  return out;
}

export default [
  pdf({
    id: 'pdf-merge', name: msg('Merge PDFs'), in: 'files',
    desc: msg('Join several PDF files into one, in order, without uploading them.'),
    tags: ['combine pdf', 'join pdf', 'append', 'concatenate'],
    opts: [{ id: 'sort', type: 'bool', label: msg('Sort by file name'), default: false }],
    async run(files, o, ctx) {
      const { PDFDocument } = await pdfLib();
      const merged = await PDFDocument.create();
      const ordered = o.sort ? naturalSort(files) : files;
      for (let i = 0; i < ordered.length; i++) {
        ctx.progress(i / ordered.length);
        const source = await openPdf(ordered[i]);
        for (const page of await merged.copyPages(source, source.getPageIndices())) merged.addPage(page);
      }
      return saved(merged, 'merged.pdf');
    },
    example: { in: samplePdf(2) },
  }),

  pdf({
    id: 'pdf-split', name: msg('Split PDF'),
    desc: msg('Split a PDF into single pages, fixed-size chunks or your own page ranges.'),
    tags: ['separate pages', 'burst', 'divide'],
    opts: [
      { id: 'mode', type: 'select', label: msg('Split by'), default: 'each', choices: [['each', msg('Every page')], ['every', msg('Every N pages')], ['ranges', msg('Page ranges (one file each)')]] },
      { id: 'size', type: 'int', label: msg('Pages per file'), default: 2, min: 1, max: 10000 },
      { id: 'ranges', type: 'text', label: msg('Ranges, separated by semicolons'), default: '', placeholder: msg('1-3; 4-6; 7-') },
    ],
    async run(file, o, ctx) {
      const source = await openPdf(file);
      const count = source.getPageCount();
      let groups;
      if (o.mode === 'ranges') {
        groups = o.ranges.split(/[;\n]+/).filter((s) => s.trim()).map((s) => parsePages(s, count));
        if (!groups.length) throw new ToolError(t('Enter at least one page range.'));
      } else {
        const size = o.mode === 'every' ? o.size : 1;
        groups = Array.from({ length: Math.ceil(count / size) }, (_, i) => source.getPageIndices().slice(i * size, (i + 1) * size));
      }
      if (groups.length > MAX_OUTPUTS) throw new ToolError(t('That would make too many files.'));
      const digits = String(groups.length).length;
      const out = [];
      for (let i = 0; i < groups.length; i++) {
        ctx.progress(i / groups.length);
        if (ctx.signal?.aborted) throw new ToolError(t('Cancelled.'));
        out.push(await saved(await pickPages(source, groups[i]), `${stem(file.name)}-${String(i + 1).padStart(digits, '0')}.pdf`));
      }
      return out;
    },
    example: { in: samplePdf(3) },
  }),

  pdf({
    id: 'pdf-extract-pages', name: msg('Extract PDF Pages'),
    desc: msg('Copy chosen pages into a new PDF.'),
    tags: ['select pages', 'save page', 'subset'],
    opts: [pagesOption(msg('Pages to keep'), '1')],
    async run(file, o) {
      const source = await openPdf(file);
      return saved(await pickPages(source, parsePages(o.pages, source.getPageCount())), `${stem(file.name)}-pages.pdf`);
    },
    example: { in: samplePdf(2) },
  }),

  pdf({
    id: 'pdf-delete-pages', name: msg('Delete PDF Pages'),
    desc: msg('Remove chosen pages from a PDF. For secrets, check the result: shared fonts and pictures can remain inside.'),
    tags: ['remove pages'],
    opts: [pagesOption(msg('Pages to delete'), '1')],
    async run(file, o) {
      const source = await openPdf(file);
      const gone = new Set(parsePages(o.pages, source.getPageCount()));
      const keep = source.getPageIndices().filter((i) => !gone.has(i));
      if (!keep.length) throw new ToolError(t('That would delete every page.'));
      // Rebuilding drops the removed pages' own content rather than only unlinking it.
      return saved(await pickPages(source, keep), file.name);
    },
    example: { in: samplePdf(2) },
  }),

  pdf({
    id: 'pdf-rotate', name: msg('Rotate PDF Pages'),
    desc: msg('Turn all or some pages of a PDF by 90, 180 or 270 degrees.'),
    tags: ['orientation', 'landscape', 'portrait', 'sideways scan'],
    opts: [
      { id: 'angle', type: 'select', label: msg('Degrees clockwise'), default: '90', choices: ['90', '180', '270'] },
      pagesOption(msg('Pages (empty = all)')),
    ],
    async run(file, o) {
      const { degrees } = await pdfLib();
      const doc = await openPdf(file);
      for (const i of new Set(parsePages(o.pages, doc.getPageCount()))) {
        const page = doc.getPage(i);
        page.setRotation(degrees((((page.getRotation().angle + Number(o.angle)) % 360) + 360) % 360));
      }
      return saved(doc, file.name);
    },
    example: { in: samplePdf(1) },
  }),

  pdf({
    id: 'pdf-reorder', name: msg('Reorder PDF Pages'),
    desc: msg('Reverse a PDF, put pages in a new order, or interleave two-sided scans.'),
    tags: ['rearrange', 'sort pages', 'reverse', 'interleave', 'duplex scan'],
    opts: [
      { id: 'mode', type: 'select', label: msg('Order'), default: 'reverse', choices: [['reverse', msg('Reverse')], ['custom', msg('My own order')], ['interleave', msg('Interleave: fronts, then backs reversed')]] },
      pagesOption(msg('New order'), '', msg('Example: 3, 1, 2, 4-')),
      { id: 'rest', type: 'bool', label: msg('Add pages you did not list at the end'), default: true },
    ],
    async run(file, o) {
      const source = await openPdf(file);
      const count = source.getPageCount();
      let order;
      if (o.mode === 'reverse') order = source.getPageIndices().reverse();
      else if (o.mode === 'interleave') {
        const fronts = Math.ceil(count / 2);
        order = [];
        for (let i = 0; i < fronts; i++) {
          order.push(i);
          if (count - 1 - i >= fronts) order.push(count - 1 - i);
        }
      } else {
        if (!o.pages.trim()) throw new ToolError(t('Enter the new page order.'));
        order = parsePages(o.pages, count);
        if (o.rest) {
          const listed = new Set(order);
          order = order.concat(source.getPageIndices().filter((i) => !listed.has(i)));
        }
      }
      return saved(await pickPages(source, order), file.name);
    },
    example: { in: samplePdf(3) },
  }),

  {
    id: 'images-to-pdf', name: msg('Images to PDF'), cat: 'files', in: 'files', accept: 'image/*', browser: true, live: false,
    desc: msg('Turn photos and pictures into a PDF, one per page. Every frame of an animation gets its own page.'),
    tags: ['jpg to pdf', 'png to pdf', 'photos to pdf', 'scan to pdf'],
    opts: [
      { id: 'paper', type: 'select', label: msg('Page size'), default: 'fit', choices: [['fit', msg('Match each picture')], ['a4', 'A4'], ['letter', 'Letter'], ['legal', 'Legal'], ['a3', 'A3'], ['a5', 'A5']] },
      { id: 'orientation', type: 'select', label: msg('Orientation'), default: 'auto', choices: [['auto', msg('Automatic')], ['portrait', msg('Portrait')], ['landscape', msg('Landscape')]] },
      { id: 'margin', type: 'number', label: msg('Margin (points)'), default: 0, min: 0, max: 200 },
      { id: 'sort', type: 'bool', label: msg('Sort by file name'), default: false },
      { id: 'firstOnly', type: 'bool', label: msg('Only the first frame of animations'), default: false },
    ],
    async run(files, o, ctx) {
      const { PDFDocument } = await pdfLib();
      const doc = await PDFDocument.create();
      const ordered = o.sort ? naturalSort(files) : files;
      for (let n = 0; n < ordered.length; n++) {
        ctx.progress(n / ordered.length);
        for (const picture of await pdfPictures(ordered[n], o, ctx)) {
          let image;
          try { image = picture.type === 'jpg' ? await doc.embedJpg(picture.bytes) : await doc.embedPng(picture.bytes); } catch {
            throw new ToolError(t('"{name}" could not be placed in the PDF.', { name: ordered[n].name }));
          }
          let [width, height] = [image.width * 0.75 + o.margin * 2, image.height * 0.75 + o.margin * 2]; // 96 px per inch
          if (o.paper !== 'fit') {
            [width, height] = PAPER[o.paper];
            const landscape = o.orientation === 'landscape' || (o.orientation === 'auto' && image.width > image.height);
            if (landscape) [width, height] = [height, width];
          }
          const scale = Math.max(0, Math.min((width - o.margin * 2) / image.width, (height - o.margin * 2) / image.height));
          const w = image.width * scale;
          const h = image.height * scale;
          doc.addPage([width, height]).drawImage(image, { x: (width - w) / 2, y: (height - h) / 2, width: w, height: h });
          if (doc.getPageCount() > MAX_OUTPUTS) throw new ToolError(t('That would make too many pages.'));
        }
      }
      return saved(doc, ordered.length === 1 ? renameExt(ordered[0].name, 'pdf') : 'images.pdf');
    },
  },

  pdf({
    id: 'pdf-page-numbers', name: msg('Add PDF Page Numbers'),
    desc: msg('Stamp page numbers on a PDF, in the corner and style you choose.'),
    tags: ['numbering', 'pagination', 'bates', 'footer'],
    opts: [
      { id: 'template', type: 'text', label: msg('Text ({n} = page, {total} = count)'), default: '{n} / {total}' },
      {
        id: 'position', type: 'select', label: msg('Position'), default: 'bottom',
        choices: [['bottom-left', msg('Bottom left')], ['bottom', msg('Bottom')], ['bottom-right', msg('Bottom right')], ['top-left', msg('Top left')], ['top', msg('Top')], ['top-right', msg('Top right')]],
      },
      { id: 'size', type: 'number', label: msg('Text size (points)'), default: 11, min: 4, max: 96 },
      { id: 'margin', type: 'number', label: msg('Margin (points)'), default: 28, min: 0, max: 300 },
      { id: 'start', type: 'int', label: msg('First number'), default: 1, min: 0, max: 1000000 },
      { id: 'skip', type: 'int', label: msg('Pages to skip at the start'), default: 0, min: 0, max: 10000 },
      colorOption('#000000'),
    ],
    async run(file, o) {
      const { StandardFonts, rgb, degrees } = await pdfLib();
      const doc = await openPdf(file);
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const [r, g, b] = parseColor(o.color, [0, 0, 0, 255]);
      const pages = doc.getPages();
      const total = o.start + Math.max(0, pages.length - o.skip) - 1;
      for (let i = o.skip; i < pages.length; i++) {
        const text = o.template.slice(0, 200).replace(/\{n\}/g, String(o.start + i - o.skip)).replace(/\{total\}/g, String(total));
        checkText(font, text);
        const box = visualBox(pages[i]);
        const width = font.widthOfTextAtSize(text, o.size);
        const u = o.position.endsWith('left') ? o.margin : o.position.endsWith('right') ? box.width - o.margin - width : (box.width - width) / 2;
        const v = o.position.startsWith('top') ? box.height - o.margin - o.size : o.margin;
        pages[i].drawText(text, { ...box.map(u, v), size: o.size, font, color: rgb(r / 255, g / 255, b / 255), rotate: degrees(box.rotation) });
      }
      return saved(doc, file.name);
    },
    example: { in: samplePdf(2) },
  }),

  pdf({
    id: 'pdf-watermark', name: msg('Watermark PDF'),
    desc: msg('Stamp text such as DRAFT or CONFIDENTIAL across PDF pages.'),
    tags: ['stamp', 'draft', 'confidential', 'overlay'],
    opts: [
      { id: 'text', type: 'text', label: msg('Text'), default: 'DRAFT' },
      { id: 'size', type: 'number', label: msg('Text size (points)'), default: 72, min: 4, max: 500 },
      { id: 'angle', type: 'number', label: msg('Angle (degrees)'), default: 45, min: -180, max: 180 },
      { id: 'opacity', type: 'range', label: msg('Opacity %'), default: 25, min: 1, max: 100 },
      colorOption('#cc0000'),
      { id: 'tile', type: 'bool', label: msg('Repeat across the page'), default: false },
      pagesOption(msg('Pages (empty = all)')),
    ],
    async run(file, o) {
      const { StandardFonts, rgb, degrees } = await pdfLib();
      const doc = await openPdf(file);
      const font = await doc.embedFont(StandardFonts.HelveticaBold);
      const text = o.text.slice(0, 200);
      if (!text.trim()) throw new ToolError(t('Enter the watermark text.'));
      checkText(font, text);
      const [r, g, b] = parseColor(o.color, [204, 0, 0, 255]);
      const width = font.widthOfTextAtSize(text, o.size);
      const rad = (o.angle * Math.PI) / 180;
      for (const i of new Set(parsePages(o.pages, doc.getPageCount()))) {
        const page = doc.getPage(i);
        const box = visualBox(page);
        const draw = (cu, cv) => {
          // Start so that the middle of the text lands on the chosen point.
          const u = cu - (Math.cos(rad) * width) / 2 + (Math.sin(rad) * o.size * 0.35);
          const v = cv - (Math.sin(rad) * width) / 2 - (Math.cos(rad) * o.size * 0.35);
          page.drawText(text, { ...box.map(u, v), size: o.size, font, color: rgb(r / 255, g / 255, b / 255), opacity: o.opacity / 100, rotate: degrees(o.angle + box.rotation) });
        };
        if (!o.tile) draw(box.width / 2, box.height / 2);
        else {
          const stepX = Math.max(width + o.size * 2, box.width / 12);
          const stepY = Math.max(o.size * 4, box.height / 20);
          for (let row = 0, v = stepY / 2; v < box.height + stepY; row++, v += stepY) {
            for (let u = row % 2 ? 0 : stepX / 2; u < box.width + stepX / 2; u += stepX) draw(u, v);
          }
        }
      }
      return saved(doc, file.name);
    },
    example: { in: samplePdf(1) },
  }),

  pdf({
    id: 'pdf-metadata', name: msg('Edit PDF Metadata'),
    desc: msg('Set the title, author, subject and keywords of a PDF.'),
    tags: ['properties', 'title', 'author', 'document info'],
    opts: [
      { id: 'title', type: 'text', label: msg('Title'), default: '' },
      { id: 'author', type: 'text', label: msg('Author'), default: '' },
      { id: 'subject', type: 'text', label: msg('Subject'), default: '' },
      { id: 'keywords', type: 'text', label: msg('Keywords (comma separated)'), default: '' },
      { id: 'creator', type: 'text', label: msg('Creating app'), default: '' },
      { id: 'replace', type: 'bool', label: msg('Remove all other metadata first'), default: false },
    ],
    async run(file, o) {
      const { PDFName } = await pdfLib();
      const doc = await openPdf(file);
      if (o.replace) await removeMetadata(doc);
      // An XMP block would keep showing the old values in some readers.
      doc.catalog.delete(PDFName.of('Metadata'));
      if (o.title) doc.setTitle(o.title);
      if (o.author) doc.setAuthor(o.author);
      if (o.subject) doc.setSubject(o.subject);
      if (o.keywords) doc.setKeywords(o.keywords.split(',').map((s) => s.trim()).filter(Boolean));
      if (o.creator) doc.setCreator(o.creator);
      return saved(doc, file.name);
    },
    example: { in: samplePdf(1), opts: { title: 'Report' } },
  }),

  pdf({
    id: 'pdf-strip-metadata', name: msg('Remove PDF Metadata'),
    desc: msg('Delete author, title, dates, software names and XMP data from a PDF. Page content is not changed.'),
    tags: ['privacy', 'clean pdf', 'anonymize', 'sanitize'],
    async run(file) {
      const doc = await openPdf(file);
      await removeMetadata(doc);
      return saved(doc, file.name);
    },
    example: { in: samplePdf(1) },
  }),

  pdf({
    id: 'pdf-info', name: msg('PDF Info'),
    desc: msg('See page count, page sizes, version, protection and document details of a PDF.'),
    tags: ['page count', 'properties', 'page size', 'pdf version'],
    async run(file) {
      const doc = await openPdf(file, { allowEncrypted: true });
      const version = /%PDF-(\d\.\d)/.exec(String.fromCharCode(...file.bytes.subarray(0, 1024)))?.[1] || '?';
      const sizes = new Map();
      for (const page of doc.getPages()) {
        const box = visualBox(page);
        const mm = (v) => Math.round((v * 25.4) / 72);
        const paper = Object.entries({ A3: [297, 420], A4: [210, 297], A5: [148, 210], Letter: [216, 279], Legal: [216, 356] })
          .find(([, [a, b]]) => Math.abs(Math.min(mm(box.width), mm(box.height)) - a) <= 1 && Math.abs(Math.max(mm(box.width), mm(box.height)) - b) <= 1);
        const key = `${Math.round(box.width * 100) / 100}×${Math.round(box.height * 100) / 100} pt (${mm(box.width)}×${mm(box.height)} mm${paper ? `, ${paper[0]}` : ''})`;
        sizes.set(key, (sizes.get(key) || 0) + 1);
      }
      const lines = [
        `${t('Name')}: ${file.name}`,
        `${t('File size')}: ${formatBytes(file.bytes.length)} (${file.bytes.length} B)`,
        `${t('PDF version')}: ${version}`,
        `${t('Pages')}: ${doc.getPageCount()}`,
        `${t('Encrypted')}: ${doc.isEncrypted ? t('Yes') : t('No')}`,
        ...[...sizes].slice(0, 30).map(([size, count]) => `${t('Page size')}: ${size} × ${count}`),
      ];
      // Encrypted documents keep their details as scrambled bytes, so leave them out.
      if (!doc.isEncrypted) {
        const details = [[t('Title'), 'getTitle'], [t('Author'), 'getAuthor'], [t('Subject'), 'getSubject'], [t('Keywords'), 'getKeywords'],
          [t('Creating app'), 'getCreator'], [t('Producer'), 'getProducer'], [t('Created'), 'getCreationDate'], [t('Modified'), 'getModificationDate']];
        for (const [label, getter] of details) {
          let value;
          try { value = doc[getter](); } catch { continue; }
          if (value instanceof Date) value = Number.isNaN(value.getTime()) ? '' : value.toISOString();
          if (value) lines.push(`${label}: ${value}`);
        }
      }
      return lines.join('\n');
    },
    example: { in: samplePdf(2), match: /: 2\n/ },
  }),

  // ---- archives ---------------------------------------------------------------

  tool({
    id: 'zip-create', name: msg('Create ZIP'), in: 'files', live: false,
    desc: msg('Pack files into a ZIP archive.'),
    tags: ['compress files', 'archive', 'make zip'],
    opts: [
      { id: 'filename', type: 'text', label: msg('Archive name'), default: 'archive.zip' },
      { id: 'level', type: 'select', label: msg('Compression'), default: 'normal', choices: [['normal', msg('Normal')], ['best', msg('Smallest')], ['fast', msg('Fast')], ['store', msg('None (store only)')]] },
      { id: 'folder', type: 'text', label: msg('Put files in this folder (optional)'), default: '' },
    ],
    async run(files, o) {
      const { zipSync } = await import('fflate');
      if (files.length > LIMITS.entries) throw new ToolError(t('This archive has too many files (the limit is {limit}).', { limit: LIMITS.entries }));
      const level = { store: 0, fast: 1, normal: 6, best: 9 }[o.level];
      const folder = o.folder.trim() ? `${safePath(o.folder)}/` : '';
      const used = new Set();
      const entries = Object.create(null);
      for (const file of files) {
        const name = uniqueName(folder + safePath(file.name), used);
        // Already compressed files only grow, so they are stored as they are.
        entries[name] = [file.bytes, { level: compressed.has(extensionOf(name)) ? 0 : level }];
      }
      const name = safePath(o.filename || 'archive').split('/').pop();
      return makeFile(/\.zip$/i.test(name) ? name : `${name}.zip`, zipSync(entries), 'application/zip');
    },
    example: { in: 'Hello, Blade!' },
  }),

  tool({
    id: 'zip-extract', name: msg('Extract ZIP'), accept: '.zip,application/zip',
    desc: msg('Unpack a ZIP archive, safely: unsafe paths are cleaned and zip bombs are refused.'),
    tags: ['unzip', 'open zip', 'decompress archive'],
    opts: [
      { id: 'match', type: 'text', label: msg('Only names containing (optional)'), default: '', placeholder: '.png' },
      { id: 'flatten', type: 'bool', label: msg('Drop folder names'), default: false },
    ],
    async run(input, o, ctx) {
      const { file } = binaryInput(input, isZip);
      const needle = o.match.toLowerCase();
      const entries = readZip(file.bytes).filter((e) => !e.directory && (!needle || e.name.toLowerCase().includes(needle)));
      if (!entries.length) throw new ToolError(t('No matching files are in this archive.'));
      checkArchive(entries, file.bytes.length);
      const used = new Set();
      const out = [];
      for (let i = 0; i < entries.length; i++) {
        if (ctx.signal?.aborted) throw new ToolError(t('Cancelled.'));
        ctx.progress(i / entries.length);
        let name = safePath(entries[i].name);
        if (o.flatten) name = name.split('/').pop();
        out.push(makeFile(uniqueName(name, used), await unzipEntry(file.bytes, entries[i])));
      }
      return out;
    },
    example: { in: SAMPLE_ZIP, match: /Hello, Blade!/ },
  }),

  tool({
    id: 'zip-list', name: msg('List ZIP Contents'), accept: '.zip,application/zip',
    desc: msg('See the files inside a ZIP, with sizes and dates, without unpacking it.'),
    tags: ['inspect zip', 'zip viewer'],
    run(input) {
      const { file } = binaryInput(input, isZip);
      const entries = readZip(file.bytes);
      const total = entries.reduce((n, e) => n + e.size, 0);
      return [
        t('{count} entries · {size} unpacked', { count: entries.length, size: formatBytes(total) }),
        ...entries.slice(0, 10000).map((e) => `${String(e.size).padStart(11)}  ${e.date.padEnd(16)}  ${e.name.replace(/[\u0000-\u001f\u202a-\u202e]/g, '?')}${e.encrypted ? ` ${t('(password-protected)')}` : ''}`),
      ].join('\n');
    },
    example: { in: SAMPLE_ZIP, match: /13 .*hello\.txt/ },
  }),

  tool({
    id: 'tar-extract', name: msg('Extract TAR'), accept: '.tar,.tgz,.gz,application/x-tar,application/gzip',
    desc: msg('Unpack .tar and .tar.gz archives. Links are skipped and unsafe paths are cleaned.'),
    tags: ['untar', 'tar.gz', 'tgz'],
    async run(input) {
      let { file } = binaryInput(input, (b) => isGzip(b) || sniff(b)?.ext === 'tar');
      const bytes = isGzip(file.bytes) ? await inflateStream(file.bytes, 'gzip') : file.bytes;
      const used = new Set();
      const files = readTar(bytes).map((f) => makeFile(uniqueName(safePath(f.name), used), f.bytes));
      if (!files.length) throw new ToolError(t('No matching files are in this archive.'));
      return files;
    },
    example: { in: 'H4sIAAAAAAAAA8tIzcnJ1yupKGGgHTAAAjMTEzANBOi0gYGhKYINFjc3MzBlUDCgoZvgoLS4JLEIaCU97BqEwAMU/zoKTjmJKamKA+2YUTAKRsEoGAV0AwA+NM5tAAgAAA==', match: /Hello, Blade!/ },
  }),

  tool({
    id: 'gzip', name: msg('Gzip Compress'),
    desc: msg('Compress any file or text with gzip.'),
    tags: ['gz', 'compress'],
    opts: [{ id: 'level', type: 'range', label: msg('Compression level'), default: 9, min: 1, max: 9 }],
    async run(file, o) {
      const { gzipSync } = await import('fflate');
      const name = file.name === 'input.txt' ? '' : file.name.split(/[/\\]/).pop();
      const options = { level: o.level, mtime: 0, ...(name && /^[\x20-\x7e]+$/.test(name) ? { filename: name } : {}) };
      return makeFile(`${file.name}.gz`, gzipSync(file.bytes, options), 'application/gzip');
    },
    example: { in: 'Hello, Blade!' },
  }),

  tool({
    id: 'gunzip', name: msg('Gunzip Decompress'), accept: '.gz,.tgz,application/gzip',
    desc: msg('Decompress a .gz file, or gzip data pasted as Base64.'),
    tags: ['ungzip', 'gz', 'decompress'],
    async run(input) {
      const { file, typed } = binaryInput(input, isGzip);
      if (!isGzip(file.bytes)) throw new ToolError(t('That is not gzip data.'));
      const bytes = await inflateStream(file.bytes, 'gzip');
      const tail = new DataView(file.bytes.buffer, file.bytes.byteOffset + file.bytes.length - 8, 8);
      if (tail.getUint32(4, true) === bytes.length >>> 0 && tail.getUint32(0, true) !== crc32(bytes)) {
        throw new ToolError(t('The compressed data is damaged or in another format.'));
      }
      const fallback = /\.tgz$/i.test(file.name) ? renameExt(file.name, 'tar') : /\.gz$/i.test(file.name) ? file.name.slice(0, -3) : `${file.name}.out`;
      return unpacked(bytes, gzipName(file.bytes) || fallback || 'file', typed);
    },
    example: { in: 'H4sIAAAAAAAAA/NIzcnJ11FwyklMSVUEAKCyVa0NAAAA', out: 'Hello, Blade!' },
  }),

  tool({
    id: 'deflate', name: msg('Deflate Compress'),
    desc: msg('Compress data with raw DEFLATE or zlib.'),
    tags: ['zlib', 'compress'],
    opts: [
      { id: 'format', type: 'select', label: msg('Format'), default: 'zlib', choices: [['zlib', 'zlib'], ['raw', msg('Raw DEFLATE')]] },
      { id: 'level', type: 'range', label: msg('Compression level'), default: 9, min: 1, max: 9 },
    ],
    async run(file, o) {
      const { deflateSync, zlibSync } = await import('fflate');
      const raw = o.format === 'raw';
      return makeFile(`${file.name}.${raw ? 'deflate' : 'zz'}`, (raw ? deflateSync : zlibSync)(file.bytes, { level: o.level }));
    },
    example: { in: 'Hello, Blade!' },
  }),

  tool({
    id: 'inflate', name: msg('Inflate Decompress'),
    desc: msg('Decompress zlib, raw DEFLATE or gzip data, from a file or pasted as Base64.'),
    tags: ['zlib', 'deflate', 'decompress'],
    opts: [{ id: 'format', type: 'select', label: msg('Format'), default: 'auto', choices: [['auto', msg('Automatic')], ['zlib', 'zlib'], ['raw', msg('Raw DEFLATE')], ['gzip', 'gzip']] }],
    async run(input, o) {
      const { file, typed } = binaryInput(input, () => true);
      const format = o.format !== 'auto' ? o.format : isGzip(file.bytes) ? 'gzip' : isZlib(file.bytes) ? 'zlib' : 'raw';
      return unpacked(await inflateStream(file.bytes, format), file.name.replace(/\.(zz|zlib|deflate|gz)$/i, '') || 'file', typed);
    },
    example: { in: 'eJzzSM3JyddRcMpJTElVBAAetwQ6', out: 'Hello, Blade!' },
  }),

  // ---- files ------------------------------------------------------------------

  tool({
    id: 'file-info', name: msg('File Type Detector'),
    desc: msg('Find out what a file really is from its first bytes, whatever its name says.'),
    tags: ['magic bytes', 'mime type', 'identify file', 'file signature', 'file info'],
    run(file) {
      const kind = sniff(file.bytes);
      const head = [...file.bytes.subarray(0, 16)];
      const extension = extensionOf(file.name);
      const same = { jpeg: 'jpg', apng: 'png', htm: 'html', tgz: 'gz', tif: 'tiff' };
      const lines = [
        `${t('Name')}: ${file.name}`,
        `${t('File size')}: ${formatBytes(file.bytes.length)} (${file.bytes.length} B)`,
        `${t('Detected type')}: ${kind ? t(kind.label) : t('Unknown')}`,
        `${t('MIME type')}: ${kind?.mime || 'application/octet-stream'}`,
      ];
      if (kind) {
        lines.push(`${t('Usual extension')}: .${kind.ext}`);
        if (extension && (same[extension] || extension) !== kind.ext && kind.ext !== 'txt') lines.push(t('The name ends in .{extension}, which does not match the content.', { extension }));
      }
      lines.push(`${t('First bytes')}: ${head.map((b) => b.toString(16).padStart(2, '0')).join(' ')}`);
      lines.push(`ASCII: ${head.map((b) => (b >= 32 && b < 127 ? String.fromCharCode(b) : '·')).join('')}`);
      const sample = file.bytes.subarray(0, 4_000_000);
      if (sample.length) lines.push(`${t('Randomness (bits per byte)')}: ${entropy(sample).toFixed(2)} / 8`);
      return lines.join('\n');
    },
    example: { in: 'Hello, Blade!', match: /text\/plain/ },
  }),

  tool({
    id: 'file-rename-extension', name: msg('Fix File Extension'),
    desc: msg('Rename files to match their real type, or to an extension you choose. The content is not converted.'),
    tags: ['rename', 'change extension', 'wrong extension'],
    opts: [{ id: 'extension', type: 'text', label: msg('New extension (empty = detect)'), default: '' }],
    run(file, o) {
      let extension = o.extension.trim().replace(/^\.+/, '').replace(/[^\w.+-]/g, '').slice(0, 20);
      if (!extension) {
        const kind = sniff(file.bytes);
        if (!kind) throw new ToolError(t('The type of "{name}" was not recognized.', { name: file.name }));
        extension = kind.ext;
      }
      const name = renameExt(file.name, extension);
      return makeFile(name, file.bytes, mimeFor(name) === 'application/octet-stream' ? sniff(file.bytes)?.mime : undefined);
    },
    example: { in: '{"a": 1}', out: '{"a": 1}' },
  }),

  tool({
    id: 'file-split', name: msg('Split File'),
    desc: msg('Cut a large file into numbered parts of a set size. Join File Parts puts them back together.'),
    tags: ['chunk', 'break up', 'upload limit'],
    live: false,
    opts: [
      { id: 'size', type: 'number', label: msg('Part size'), default: 10, min: 0.001, max: 100000 },
      { id: 'unit', type: 'select', label: msg('Unit'), default: 'MB', choices: ['B', 'KB', 'MB'] },
    ],
    run(file, o) {
      const size = Math.max(1, Math.floor(o.size * { B: 1, KB: 1024, MB: 1048576 }[o.unit]));
      const count = Math.max(1, Math.ceil(file.bytes.length / size));
      if (count > 999) throw new ToolError(t('That would make too many files.'));
      return Array.from({ length: count }, (_, i) => makeFile(`${file.name}.part${String(i + 1).padStart(3, '0')}`, file.bytes.slice(i * size, (i + 1) * size), 'application/octet-stream'));
    },
    example: { in: 'abcdef', opts: { size: 4, unit: 'B' } },
  }),

  tool({
    id: 'file-join', name: msg('Join File Parts'), in: 'files', live: false,
    desc: msg('Combine numbered parts back into one file.'),
    tags: ['merge files', 'concatenate', 'reassemble'],
    opts: [
      { id: 'sort', type: 'bool', label: msg('Sort by file name'), default: true },
      { id: 'filename', type: 'text', label: msg('Output name (empty = automatic)'), default: '' },
    ],
    run(files, o) {
      const ordered = o.sort ? naturalSort(files) : files;
      const total = ordered.reduce((n, f) => n + f.bytes.length, 0);
      if (total > LIMITS.total) throw new ToolError(t('The result would be too large to build here.'));
      const out = new Uint8Array(total);
      let at = 0;
      for (const f of ordered) { out.set(f.bytes, at); at += f.bytes.length; }
      const name = o.filename.trim() ? safePath(o.filename).split('/').pop() : ordered[0].name.replace(/\.(part)?\d{1,4}$/i, '');
      return makeFile(name, out, mimeFor(name) === 'application/octet-stream' ? sniff(out)?.mime : undefined);
    },
    example: { in: 'Hello, Blade!', out: 'Hello, Blade!' },
  }),

];
