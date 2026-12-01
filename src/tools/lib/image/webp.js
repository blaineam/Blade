// The WebP container, DOM-free. Reads animated WebP into still frames and composites them, and
// writes animated WebP by encoding each changed rectangle as a still and muxing the RIFF chunks.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { checkSize, makeAnim, mergeIdentical, tick } from './anim.js';

const bad = () => new ToolError(t('This WebP file is damaged or not a WebP.'));
const tag = (b, p) => String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
const le16 = (b, p) => b[p] | (b[p + 1] << 8);
const le24 = (b, p) => b[p] | (b[p + 1] << 8) | (b[p + 2] << 16);
const le32 = (b, p) => (le24(b, p) | (b[p + 3] << 24)) >>> 0;

export function riffChunks(bytes, from = 0, to = bytes.length) {
  const chunks = [];
  let p = from;
  while (p + 8 <= to) {
    const size = le32(bytes, p + 4);
    if (p + 8 + size > to) break;
    chunks.push({ type: tag(bytes, p), data: bytes.subarray(p + 8, p + 8 + size) });
    p += 8 + size + (size & 1);
  }
  return chunks;
}

export function webpChunks(bytes) {
  if (bytes.length < 20 || tag(bytes, 0) !== 'RIFF' || tag(bytes, 8) !== 'WEBP') throw bad();
  const chunks = riffChunks(bytes, 12, Math.min(bytes.length, 8 + le32(bytes, 4)));
  if (!chunks.length) throw bad();
  return chunks;
}

export function riffChunk(type, data) {
  const out = new Uint8Array(8 + data.length + (data.length & 1));
  for (let i = 0; i < 4; i++) out[i] = type.charCodeAt(i);
  new DataView(out.buffer).setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
}

export function riffFile(chunks) {
  const total = chunks.reduce((n, c) => n + c.length, 4);
  const out = new Uint8Array(8 + total);
  out.set([82, 73, 70, 70], 0); // RIFF
  new DataView(out.buffer).setUint32(4, total, true);
  out.set([87, 69, 66, 80], 8); // WEBP
  let at = 12;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

const put24 = (b, p, v) => { b[p] = v & 255; b[p + 1] = (v >> 8) & 255; b[p + 2] = (v >> 16) & 255; };

export function vp8xChunk(flags, width, height) {
  const data = new Uint8Array(10);
  data[0] = flags;
  put24(data, 4, width - 1);
  put24(data, 7, height - 1);
  return riffChunk('VP8X', data);
}

function bitstreamInfo(chunk) {
  const d = chunk.data;
  if (chunk.type === 'VP8L') {
    if (d.length < 5 || d[0] !== 0x2f) throw bad();
    const bits = le32(d, 1);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1, alpha: !!((bits >>> 28) & 1), lossless: true };
  }
  if (d.length < 10) throw bad();
  return { width: le16(d, 6) & 0x3fff, height: le16(d, 8) & 0x3fff, alpha: false, lossless: false };
}

/** The image chunks of a still WebP or of one ANMF payload, wrapped as a standalone still file. */
function stillFrom(chunks) {
  const image = chunks.find((c) => c.type === 'VP8 ' || c.type === 'VP8L');
  if (!image) throw bad();
  const alpha = image.type === 'VP8 ' ? chunks.find((c) => c.type === 'ALPH') : null;
  const info = bitstreamInfo(image);
  const parts = alpha
    ? [vp8xChunk(0x10, info.width, info.height), riffChunk('ALPH', alpha.data), riffChunk('VP8 ', image.data)]
    : [riffChunk(image.type, image.data)];
  return { data: riffFile(parts), ...info, alpha: info.alpha || !!alpha };
}

export function parseWebp(bytes) {
  const chunks = webpChunks(bytes);
  const extended = chunks.find((c) => c.type === 'VP8X');
  const flags = extended?.data[0] ?? 0;
  const anim = chunks.find((c) => c.type === 'ANIM');
  const frames = [];
  for (const c of chunks) {
    if (c.type !== 'ANMF') continue;
    const d = c.data;
    if (d.length < 24) throw bad();
    const still = stillFrom(riffChunks(d, 16));
    frames.push({
      x: le24(d, 0) * 2, y: le24(d, 3) * 2, width: le24(d, 6) + 1, height: le24(d, 9) + 1,
      duration: le24(d, 12), blend: !(d[15] & 2), dispose: !!(d[15] & 1), ...{ data: still.data },
      lossless: still.lossless, alpha: still.alpha,
    });
  }
  const metadata = { icc: !!(flags & 0x20), exif: chunks.some((c) => c.type === 'EXIF'), xmp: chunks.some((c) => c.type === 'XMP ') };
  if (frames.length) {
    if (!extended) throw bad();
    return {
      animated: true, width: le24(extended.data, 4) + 1, height: le24(extended.data, 7) + 1,
      loop: anim ? le16(anim.data, 4) : 0, frames, lossless: frames.every((f) => f.lossless), ...metadata,
    };
  }
  const still = stillFrom(chunks);
  return {
    animated: false,
    width: extended ? le24(extended.data, 4) + 1 : still.width,
    height: extended ? le24(extended.data, 7) + 1 : still.height,
    loop: 0, frames: [], lossless: still.lossless, ...metadata,
  };
}

/** decodeStill(bytes) → Promise<{data, width, height}> for a still WebP file. */
export async function decodeWebp(bytes, decodeStill, ctx) {
  const info = parseWebp(bytes);
  checkSize(info.width, info.height, Math.max(1, info.frames.length));
  if (!info.animated) {
    const image = await decodeStill(bytes);
    return makeAnim(image.width, image.height, [{ data: image.data, delay: 0 }], 0, 'webp');
  }
  const { width, height } = info;
  const canvas = new Uint8Array(width * height * 4);
  const frames = [];
  let previous = null;
  for (let n = 0; n < info.frames.length; n++) {
    await tick(ctx, (n / info.frames.length) * 0.3);
    const f = info.frames[n];
    if (f.x + f.width > width || f.y + f.height > height) throw bad();
    if (previous?.dispose) {
      for (let y = previous.y; y < previous.y + previous.height; y++) {
        canvas.fill(0, (y * width + previous.x) * 4, (y * width + previous.x + previous.width) * 4);
      }
    }
    const image = await decodeStill(f.data);
    if (image.width !== f.width || image.height !== f.height) throw bad();
    for (let y = 0; y < f.height; y++) {
      for (let x = 0; x < f.width; x++) {
        const s = (y * f.width + x) * 4;
        const d = ((y + f.y) * width + x + f.x) * 4;
        const sa = image.data[s + 3];
        if (!f.blend || sa === 255 || canvas[d + 3] === 0) {
          canvas[d] = image.data[s]; canvas[d + 1] = image.data[s + 1]; canvas[d + 2] = image.data[s + 2]; canvas[d + 3] = sa;
        } else if (sa > 0) {
          const a = sa / 255;
          const b = (canvas[d + 3] / 255) * (1 - a);
          const out = a + b;
          for (let c = 0; c < 3; c++) canvas[d + c] = Math.round((image.data[s + c] * a + canvas[d + c] * b) / out);
          canvas[d + 3] = Math.round(out * 255);
        }
      }
    }
    frames.push({ data: canvas.slice(), delay: f.duration <= 10 ? 100 : f.duration });
    previous = f;
  }
  if (frames.length === 1) frames[0].delay = 0;
  return makeAnim(width, height, frames, info.loop, 'webp');
}

/**
 * frames: [{x, y, width, height, duration, blend, dispose, data: still WebP bytes}], x and y even.
 */
export function muxWebp({ width, height, loop = 0, frames, alpha = true }) {
  const control = new Uint8Array(6); // background color (ignored by browsers) and loop count
  control[4] = loop & 255;
  control[5] = (loop >> 8) & 255;
  const parts = [vp8xChunk(0x02 | (alpha ? 0x10 : 0), width, height), riffChunk('ANIM', control)];
  for (const f of frames) {
    const chunks = webpChunks(f.data).filter((c) => ['ALPH', 'VP8 ', 'VP8L'].includes(c.type)).map((c) => riffChunk(c.type, c.data));
    const body = new Uint8Array(chunks.reduce((n, c) => n + c.length, 16));
    put24(body, 0, f.x / 2);
    put24(body, 3, f.y / 2);
    put24(body, 6, f.width - 1);
    put24(body, 9, f.height - 1);
    put24(body, 12, Math.min(0xffffff, Math.max(0, Math.round(f.duration))));
    body[15] = (f.blend ? 0 : 2) | (f.dispose ? 1 : 0);
    let at = 16;
    for (const c of chunks) { body.set(c, at); at += c.length; }
    parts.push(riffChunk('ANMF', body));
  }
  return riffFile(parts);
}

/**
 * encodeStill({data, width, height}) → Promise<Uint8Array> still WebP.
 * options: lossless (then unchanged pixels may be sent as transparent and blended), loop.
 */
export async function encodeAnimatedWebp(anim, encodeStill, options = {}, ctx) {
  const { width, height } = anim;
  if (width > 16383 || height > 16383) throw new ToolError(t('WebP images can be at most 16383 px wide or tall.'));
  const frames = mergeIdentical(anim.frames, 0xffffff);
  const out = [];
  let alpha = false;
  for (let n = 0; n < frames.length; n++) {
    await tick(ctx, 0.5 + (n / frames.length) * 0.49);
    const image = frames[n].data;
    const pixels = new Uint32Array(image.buffer, image.byteOffset, width * height);
    let rect = { x: 0, y: 0, width, height };
    if (n > 0) {
      const before = new Uint32Array(frames[n - 1].data.buffer, frames[n - 1].data.byteOffset, width * height);
      let minX = width; let minY = height; let maxX = -1; let maxY = -1;
      for (let y = 0, p = 0; y < height; y++) {
        for (let x = 0; x < width; x++, p++) {
          if (pixels[p] !== before[p]) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0) rect = { x: 0, y: 0, width: 1, height: 1 };
      else {
        minX -= minX & 1; // frame offsets are stored halved
        minY -= minY & 1;
        rect = { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
      }
    }
    const plain = new Uint8Array(rect.width * rect.height * 4);
    for (let y = 0; y < rect.height; y++) {
      const from = ((y + rect.y) * width + rect.x) * 4;
      plain.set(image.subarray(from, from + rect.width * 4), y * rect.width * 4);
    }
    for (let i = 3; i < plain.length && !alpha; i += 4) if (plain[i] !== 255) alpha = true;
    let data = await encodeStill({ data: plain, width: rect.width, height: rect.height });
    let blend = false;
    // Lossless only: sending unchanged pixels as transparent often compresses much better.
    if (n > 0 && options.lossless) {
      const over = plain.slice();
      const before = frames[n - 1].data;
      let possible = true;
      let unchanged = 0;
      for (let y = 0; y < rect.height && possible; y++) {
        for (let x = 0; x < rect.width; x++) {
          const i = (y * rect.width + x) * 4;
          const j = ((y + rect.y) * width + x + rect.x) * 4;
          if (image[j] === before[j] && image[j + 1] === before[j + 1] && image[j + 2] === before[j + 2] && image[j + 3] === before[j + 3]) {
            over.fill(0, i, i + 4);
            unchanged++;
          } else if (image[j + 3] !== 255) { possible = false; break; }
        }
      }
      if (possible && unchanged) {
        const alternative = await encodeStill({ data: over, width: rect.width, height: rect.height });
        if (alternative.length < data.length) { data = alternative; blend = true; alpha = true; }
      }
    }
    out.push({ ...rect, duration: frames[n].delay, blend, dispose: false, data });
  }
  return muxWebp({ width, height, loop: options.loop ?? anim.loop, frames: out, alpha });
}
