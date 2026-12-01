// Header reading and lossless metadata removal: the picture data is copied byte for byte.
// DOM-free.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { pngChunks, pngChunk } from './png.js';
import { webpChunks, riffChunk, riffFile } from './webp.js';

const damaged = () => new ToolError(t('The file is damaged: its structure could not be read.'));
const concat = (parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const startsWith = (data, text) => [...text].every((c, i) => data[i] === c.charCodeAt(0));

/** The marker segments of a JPEG, including entropy data, ending at the first end-of-image. */
export function jpegSegments(bytes) {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw damaged();
  const segments = [];
  let p = 2;
  while (p + 1 < bytes.length) {
    if (bytes[p] !== 0xff) throw damaged();
    while (bytes[p + 1] === 0xff) p++;
    const marker = bytes[p + 1];
    if (marker === 0xd9) { segments.push({ marker, start: p, end: p + 2 }); return segments; }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { segments.push({ marker, start: p, end: p + 2 }); p += 2; continue; }
    const length = (bytes[p + 2] << 8) | bytes[p + 3];
    let end = p + 2 + length;
    if (length < 2 || end > bytes.length) throw damaged();
    const data = bytes.subarray(p + 4, end);
    if (marker === 0xda) {
      // Compressed data follows the scan header until the next real marker.
      while (end < bytes.length && !(bytes[end] === 0xff && bytes[end + 1] !== 0 && !(bytes[end + 1] >= 0xd0 && bytes[end + 1] <= 0xd7))) end++;
    }
    segments.push({ marker, start: p, end, data });
    p = end;
  }
  return segments;
}

export function jpegSize(bytes) {
  const frame = jpegSegments(bytes).find((s) => s.marker >= 0xc0 && s.marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(s.marker));
  if (!frame || frame.data.length < 5) throw damaged();
  return { height: (frame.data[1] << 8) | frame.data[2], width: (frame.data[3] << 8) | frame.data[4] };
}

function exifOrientation(data) {
  if (!startsWith(data, 'Exif\0\0') || data.length < 14) return 1;
  const view = new DataView(data.buffer, data.byteOffset + 6, data.length - 6);
  try {
    const little = view.getUint16(0) === 0x4949;
    const ifd = view.getUint32(4, little);
    const entries = view.getUint16(ifd, little);
    for (let i = 0; i < entries; i++) {
      const at = ifd + 2 + i * 12;
      if (view.getUint16(at, little) === 0x112) {
        const value = view.getUint16(at + 8, little);
        return value >= 1 && value <= 8 ? value : 1;
      }
    }
  } catch { return 1; }
  return 1;
}

export function jpegOrientation(bytes) {
  for (const s of jpegSegments(bytes)) if (s.marker === 0xe1) { const o = exifOrientation(s.data); if (o !== 1) return o; }
  return 1;
}

/** A tiny EXIF block holding nothing but the rotation, so the photo still shows upright. */
function orientationSegment(orientation) {
  return Uint8Array.from([0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
}

export function stripJpeg(bytes, { keepIcc = true } = {}) {
  const segments = jpegSegments(bytes);
  const orientation = jpegOrientation(bytes);
  const parts = [bytes.subarray(0, 2)];
  let placed = orientation === 1;
  for (const s of segments) {
    const app = s.marker >= 0xe0 && s.marker <= 0xef;
    let keep = !app && s.marker !== 0xfe;
    if (s.marker === 0xe0) keep = startsWith(s.data, 'JFIF\0');
    if (s.marker === 0xe2) keep = keepIcc && startsWith(s.data, 'ICC_PROFILE\0');
    if (s.marker === 0xee) keep = startsWith(s.data, 'Adobe'); // says how to read the colors
    if (!placed && s.marker !== 0xe0) { parts.push(orientationSegment(orientation)); placed = true; }
    if (keep) parts.push(bytes.subarray(s.start, s.end));
  }
  // Anything after end-of-image (hidden previews, appended video) is left behind.
  if (segments.at(-1)?.marker !== 0xd9) parts.push(Uint8Array.of(0xff, 0xd9));
  return concat(parts);
}

const PNG_KEEP = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'sBIT', 'cICP', 'bKGD', 'pHYs', 'acTL', 'fcTL', 'fdAT']);

export function stripPng(bytes, { keepIcc = true } = {}) {
  const kept = pngChunks(bytes).filter((c) => PNG_KEEP.has(c.type) && (keepIcc || c.type !== 'iCCP'));
  if (kept.at(-1)?.type !== 'IEND') kept.push({ type: 'IEND', start: -1 });
  return concat([bytes.subarray(0, 8), ...kept.map((c) => (c.start < 0 ? pngChunk('IEND', new Uint8Array(0)) : bytes.subarray(c.start, c.end)))]);
}

export function stripWebp(bytes, { keepIcc = true } = {}) {
  const chunks = webpChunks(bytes);
  const out = [];
  for (const c of chunks) {
    if (c.type === 'EXIF' || c.type === 'XMP ' || (!keepIcc && c.type === 'ICCP')) continue;
    if (!['VP8X', 'ICCP', 'ANIM', 'ANMF', 'ALPH', 'VP8 ', 'VP8L'].includes(c.type)) continue;
    if (c.type === 'VP8X') {
      const data = c.data.slice();
      data[0] &= ~(0x08 | 0x04 | (keepIcc ? 0 : 0x20));
      out.push(riffChunk('VP8X', data));
    } else out.push(riffChunk(c.type, c.data));
  }
  return riffFile(out);
}

/** Drops comments and application blocks such as XMP, keeping the loop setting. */
export function stripGif(bytes, { keepIcc = true } = {}) {
  if (bytes.length < 14 || !startsWith(bytes, 'GIF8')) throw damaged();
  let p = 13 + (bytes[10] & 0x80 ? 3 << ((bytes[10] & 7) + 1) : 0);
  const parts = [bytes.subarray(0, p)];
  const subBlocks = (from) => {
    let q = from;
    while (q < bytes.length && bytes[q] !== 0) q += bytes[q] + 1;
    return Math.min(bytes.length, q + 1);
  };
  while (p < bytes.length) {
    const start = p;
    if (bytes[p] === 0x3b) break;
    if (bytes[p] === 0x21) {
      const label = bytes[p + 1];
      p = subBlocks(p + 2);
      let keep = label !== 0xfe;
      if (label === 0xff) {
        const id = String.fromCharCode(...bytes.subarray(start + 3, start + 14));
        keep = id === 'NETSCAPE2.0' || id === 'ANIMEXTS1.0' || (keepIcc && id === 'ICCRGBG1012');
      }
      if (keep) parts.push(bytes.subarray(start, p));
    } else if (bytes[p] === 0x2c) {
      const flags = bytes[p + 9];
      p = subBlocks(p + 11 + (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0));
      parts.push(bytes.subarray(start, p));
    } else break;
  }
  parts.push(Uint8Array.of(0x3b));
  return concat(parts);
}

export const STRIPPERS = { jpg: stripJpeg, png: stripPng, webp: stripWebp, gif: stripGif };
