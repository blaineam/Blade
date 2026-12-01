// PNG and animated PNG, DOM-free and exact: pixels never go through a canvas.
// upng-js supplies scanline filters, pixel unpacking and color quantisation; the chunk handling,
// frame compositing and writing are here so disposal, blending and loop counts follow the spec.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { checkSize, makeAnim, mergeIdentical, tick } from './anim.js';

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const bad = () => new ToolError(t('This PNG file is damaged or not a PNG.'));

const u32 = (b, p) => ((b[p] << 24) | (b[p + 1] << 16) | (b[p + 2] << 8) | b[p + 3]) >>> 0;
const u16 = (b, p) => (b[p] << 8) | b[p + 1];

async function upng() {
  const m = await import('upng-js');
  return m.default || m;
}

/** [{type, data, start, end}] up to and including IEND. */
export function pngChunks(bytes) {
  if (bytes.length < 8 || SIGNATURE.some((v, i) => bytes[i] !== v)) throw bad();
  const chunks = [];
  let p = 8;
  while (p + 12 <= bytes.length) {
    const length = u32(bytes, p);
    const type = String.fromCharCode(bytes[p + 4], bytes[p + 5], bytes[p + 6], bytes[p + 7]);
    if (p + 12 + length > bytes.length) break;
    chunks.push({ type, data: bytes.subarray(p + 8, p + 8 + length), start: p, end: p + 12 + length });
    p += 12 + length;
    if (type === 'IEND') break;
  }
  if (chunks[0]?.type !== 'IHDR' || chunks[0].data.length < 13) throw bad();
  return chunks;
}

export const isApng = (bytes) => {
  try { return pngChunks(bytes).some((c) => c.type === 'acTL'); } catch { return false; }
};

const join = (parts) => {
  if (parts.length === 1) return parts[0];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

const CHANNELS = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const ADAM7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]];

function rawLength(w, h, bpp, interlace) {
  if (!interlace) return (Math.ceil((w * bpp) / 8) + 1) * h;
  let total = 0;
  for (const [x, y, dx, dy] of ADAM7) {
    const pw = Math.ceil((w - x) / dx);
    const ph = Math.ceil((h - y) / dy);
    if (pw > 0 && ph > 0) total += (Math.ceil((pw * bpp) / 8) + 1) * ph;
  }
  return total;
}

/** Low bit-depth grayscale rows are padded to whole bytes, which needs its own unpacking. */
function unpackGray(data, w, h, depth, transparent) {
  const out = new Uint8Array(w * h * 4);
  const stride = Math.ceil((w * depth) / 8);
  const max = (1 << depth) - 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const bit = x * depth;
      const v = (data[y * stride + (bit >> 3)] >> (8 - depth - (bit & 7))) & max;
      const i = (y * w + x) * 4;
      out[i] = out[i + 1] = out[i + 2] = (v * 255) / max;
      out[i + 3] = v === transparent ? 0 : 255;
    }
  }
  return out;
}

export async function decodePng(bytes, ctx) {
  const UPNG = await upng();
  const { unzlibSync } = await import('fflate');
  const chunks = pngChunks(bytes);
  const ihdr = chunks[0].data;
  const width = u32(ihdr, 0);
  const height = u32(ihdr, 4);
  const [depth, ctype, compression, , interlace] = ihdr.subarray(8, 13);
  if (!(ctype in CHANNELS) || ![1, 2, 4, 8, 16].includes(depth) || compression !== 0 || interlace > 1) throw bad();
  const bpp = CHANNELS[ctype] * depth;
  const actl = chunks.find((c) => c.type === 'acTL');
  const count = actl ? chunks.filter((c) => c.type === 'fcTL').length : 1;
  checkSize(width, height, Math.max(1, count));

  const tabs = {};
  const idat = [];
  const controls = [];
  let current = null;
  let sawIdat = false;
  for (const { type, data } of chunks) {
    if (type === 'PLTE') tabs.PLTE = data;
    else if (type === 'tRNS') {
      if (ctype === 3) tabs.tRNS = data;
      else if (ctype === 0) tabs.tRNS = u16(data, 0);
      else if (ctype === 2) tabs.tRNS = [u16(data, 0), u16(data, 2), u16(data, 4)];
    } else if (type === 'IDAT') {
      sawIdat = true;
      idat.push(data);
      if (current && !current.separate) current.parts.push(data);
    } else if (type === 'fcTL' && actl) {
      if (data.length < 26) throw bad();
      const den = u16(data, 22) || 100;
      current = {
        w: u32(data, 4), h: u32(data, 8), x: u32(data, 12), y: u32(data, 16),
        delay: Math.round((u16(data, 20) * 1000) / den), dispose: data[24], blend: data[25],
        separate: sawIdat, parts: [],
      };
      if (!current.w || !current.h || current.x + current.w > width || current.y + current.h > height) throw bad();
      controls.push(current);
    } else if (type === 'fdAT' && current) current.parts.push(data.subarray(4));
  }
  if (!idat.length || (ctype === 3 && !tabs.PLTE)) throw bad();

  const unpack = (compressed, w, h) => {
    const length = rawLength(w, h, bpp, interlace);
    const header = { width: w, height: h, depth, ctype, interlace, tabs };
    let raw;
    try {
      raw = unzlibSync(compressed, { out: new Uint8Array(length) }); // a fixed buffer stops zip bombs
      if (raw.length < length) throw bad();
      raw = interlace ? UPNG.decode._readInterlace(raw, header) : UPNG.decode._filterZero(raw, header, 0, w, h);
    } catch { throw bad(); }
    if (ctype === 0 && depth < 8) return unpackGray(raw, w, h, depth, tabs.tRNS ?? -1);
    return UPNG.toRGBA8.decodeImage(raw, w, h, header);
  };

  // Color information travels with the pixels so a rewrite does not shift colors. A gray image's
  // profile would be wrong for the color data written back, so it is left out.
  const colorChunks = chunks
    .filter((c) => ['gAMA', 'cHRM', 'sRGB', 'cICP', ...(ctype === 0 || ctype === 4 ? [] : ['iCCP'])].includes(c.type))
    .map((c) => bytes.slice(c.start, c.end));
  const result = (frames, loop) => Object.assign(makeAnim(width, height, frames, loop, 'png'), { colorChunks });

  if (!controls.length) return result([{ data: unpack(join(idat), width, height), delay: 0 }], 0);

  const canvas = new Uint8Array(width * height * 4);
  const frames = [];
  for (let n = 0; n < controls.length; n++) {
    await tick(ctx, (n / controls.length) * 0.3);
    const f = controls[n];
    if (!f.parts.length) throw bad();
    const pixels = unpack(join(f.parts), f.w, f.h);
    // Disposing to "previous" on the first frame means disposing to the empty canvas.
    const dispose = n === 0 && f.dispose === 2 ? 1 : f.dispose;
    const previous = dispose === 2 ? canvas.slice() : null;
    for (let y = 0; y < f.h; y++) {
      for (let x = 0; x < f.w; x++) {
        const s = (y * f.w + x) * 4;
        const d = ((y + f.y) * width + x + f.x) * 4;
        const sa = pixels[s + 3];
        if (f.blend === 0 || sa === 255 || canvas[d + 3] === 0) {
          canvas[d] = pixels[s]; canvas[d + 1] = pixels[s + 1]; canvas[d + 2] = pixels[s + 2]; canvas[d + 3] = sa;
        } else if (sa > 0) {
          const a = sa / 255;
          const b = (canvas[d + 3] / 255) * (1 - a);
          const out = a + b;
          for (let c = 0; c < 3; c++) canvas[d + c] = Math.round((pixels[s + c] * a + canvas[d + c] * b) / out);
          canvas[d + 3] = Math.round(out * 255);
        }
      }
    }
    frames.push({ data: canvas.slice(), delay: f.delay || 100 });
    if (dispose === 1) {
      for (let y = f.y; y < f.y + f.h; y++) canvas.fill(0, (y * width + f.x) * 4, (y * width + f.x + f.w) * 4);
    } else if (previous) canvas.set(previous);
  }
  const loop = actl.data.length >= 8 ? u32(actl.data, 4) : 0;
  if (frames.length === 1) frames[0].delay = 0;
  return result(frames, loop);
}

// ---- encoding ---------------------------------------------------------------

let crcTable;
export function crc32(bytes, start = 0, end = bytes.length) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c;
    }
  }
  let c = 0xffffffff;
  for (let i = start; i < end; i++) c = crcTable[(c ^ bytes[i]) & 255] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function writeU32(b, p, v) { b[p] = v >>> 24; b[p + 1] = (v >>> 16) & 255; b[p + 2] = (v >>> 8) & 255; b[p + 3] = v & 255; }

export function pngChunk(type, data) {
  const out = new Uint8Array(12 + data.length);
  writeU32(out, 0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  writeU32(out, 8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

const paeth = (a, b, c) => {
  const p = a + b - c;
  const pa = Math.abs(p - a); const pb = Math.abs(p - b); const pc = Math.abs(p - c);
  return pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
};

/** Adds a filter byte to every row. `adaptive` picks the filter with the smallest residuals. */
function filterRows(pixels, stride, rows, bpp, adaptive) {
  const out = new Uint8Array((stride + 1) * rows);
  const trial = new Uint8Array(stride);
  const best = new Uint8Array(stride);
  for (let y = 0; y < rows; y++) {
    const at = y * stride;
    let type = 0;
    if (!adaptive) best.set(pixels.subarray(at, at + stride));
    else {
      let score = Infinity;
      for (let f = 0; f < 5; f++) {
        let sum = 0;
        for (let x = 0; x < stride; x++) {
          const left = x >= bpp ? pixels[at + x - bpp] : 0;
          const up = y ? pixels[at + x - stride] : 0;
          const corner = y && x >= bpp ? pixels[at + x - stride - bpp] : 0;
          const predicted = f === 0 ? 0 : f === 1 ? left : f === 2 ? up : f === 3 ? (left + up) >> 1 : paeth(left, up, corner);
          const v = (pixels[at + x] - predicted) & 255;
          trial[x] = v;
          sum += v < 128 ? v : 256 - v;
          if (sum >= score) break;
        }
        if (sum < score) { score = sum; type = f; best.set(trial); }
      }
    }
    out[y * (stride + 1)] = type;
    out.set(best, y * (stride + 1) + 1);
  }
  return out;
}

/**
 * options: colors (0 = lossless, else quantise to at most that many, 2–256), level (zlib 1–9),
 * loop, merge (join identical frames, default true). Returns {bytes, exact}.
 */
export async function encodePng(anim, options = {}, ctx) {
  const { zlibSync } = await import('fflate');
  const { width, height } = anim;
  const frames = options.merge === false ? anim.frames : mergeIdentical(anim.frames, 60_000);
  const loop = options.loop ?? anim.loop;
  const animated = frames.length > 1;
  const level = options.level ?? (animated ? 7 : 9);
  const area = width * height;
  let images = frames.map((f) => new Uint32Array(f.data.slice().buffer));
  let exact = true;

  const collect = () => {
    const map = new Map([]);
    for (const image of images) {
      let last = -1;
      for (let p = 0; p < area; p++) {
        // Every invisible pixel is the same transparent black: hidden color only costs bytes.
        let c = image[p];
        if (c >>> 24 === 0) c = image[p] = 0;
        if (c === last) continue;
        last = c;
        if (!map.has(c)) {
          if (map.size >= 256) return null;
          map.set(c, map.size);
        }
      }
    }
    return map;
  };
  let palette = collect();
  const wanted = Math.min(256, Math.max(0, Math.round(options.colors || 0)));
  if (wanted >= 2 && (!palette || palette.size > wanted)) {
    const UPNG = await upng();
    await tick(ctx, 0.5);
    const hasClear = images.some((image) => image.includes(0));
    const result = UPNG.quantize(images.map((i) => i.slice().buffer), hasClear ? wanted - 1 : wanted);
    images = result.bufs.map((buffer, n) => {
      const out = new Uint32Array(buffer);
      for (let p = 0; p < area; p++) if (images[n][p] === 0) out[p] = 0;
      return out;
    });
    palette = collect();
    exact = false;
  }

  let colorType = 6;
  let bitDepth = 8;
  let table = null;
  if (palette) {
    // The over-blend trick needs a transparent entry.
    if (animated && !palette.has(0) && palette.size < 256) palette.set(0, palette.size);
    // Transparent entries go first so tRNS can stop early.
    table = [...palette.keys()].sort((a, b) => (a >>> 24) - (b >>> 24));
    palette = new Map(table.map((c, i) => [c, i]));
    colorType = 3;
    bitDepth = table.length <= 2 ? 1 : table.length <= 4 ? 2 : table.length <= 16 ? 4 : 8;
  } else if (!animated && images[0].every((c) => c >>> 24 === 255)) colorType = 2;

  const serialise = (pixels, w, h) => {
    let stride;
    let raw;
    if (colorType === 3) {
      stride = Math.ceil((w * bitDepth) / 8);
      raw = new Uint8Array(stride * h);
      for (let y = 0; y < h; y++) {
        for (let x = 0; x < w; x++) {
          const bit = x * bitDepth;
          raw[y * stride + (bit >> 3)] |= palette.get(pixels[y * w + x]) << (8 - bitDepth - (bit & 7));
        }
      }
    } else if (colorType === 2) {
      stride = w * 3;
      raw = new Uint8Array(stride * h);
      const view = new Uint8Array(pixels.buffer);
      for (let p = 0; p < w * h; p++) { raw[p * 3] = view[p * 4]; raw[p * 3 + 1] = view[p * 4 + 1]; raw[p * 3 + 2] = view[p * 4 + 2]; }
    } else {
      stride = w * 4;
      raw = new Uint8Array(pixels.buffer, 0, stride * h);
    }
    const bpp = colorType === 3 ? 1 : colorType === 2 ? 3 : 4;
    return zlibSync(filterRows(raw, stride, h, bpp, colorType !== 3), { level });
  };

  const header = new Uint8Array(13);
  writeU32(header, 0, width);
  writeU32(header, 4, height);
  header[8] = bitDepth;
  header[9] = colorType;
  const parts = [Uint8Array.from(SIGNATURE), pngChunk('IHDR', header), ...(anim.colorChunks || [])];
  if (table) {
    const plte = new Uint8Array(table.length * 3);
    const alpha = [];
    table.forEach((c, i) => {
      plte.set([c & 255, (c >>> 8) & 255, (c >>> 16) & 255], i * 3);
      if (c >>> 24 !== 255) alpha[i] = c >>> 24;
    });
    parts.push(pngChunk('PLTE', plte));
    if (alpha.length) parts.push(pngChunk('tRNS', Uint8Array.from(alpha)));
  }
  if (animated) {
    const actl = new Uint8Array(8);
    writeU32(actl, 0, frames.length);
    writeU32(actl, 4, loop);
    parts.push(pngChunk('acTL', actl));
  }

  let sequence = 0;
  const canOver = colorType === 6 || (palette?.has(0) ?? false);
  for (let n = 0; n < images.length; n++) {
    await tick(ctx, 0.55 + (n / images.length) * 0.44);
    const image = images[n];
    let rect = { x: 0, y: 0, w: width, h: height };
    let pixels = image;
    let blend = 0;
    let data;
    if (n > 0) {
      const before = images[n - 1];
      let minX = width; let minY = height; let maxX = -1; let maxY = -1;
      let overOk = canOver;
      for (let y = 0, p = 0; y < height; y++) {
        for (let x = 0; x < width; x++, p++) {
          if (image[p] !== before[p]) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
            // Blending "over" only reproduces a change when the new pixel is fully opaque.
            if (image[p] >>> 24 !== 255) overOk = false;
          }
        }
      }
      rect = maxX < 0 ? { x: 0, y: 0, w: 1, h: 1 } : { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };
      const plain = new Uint32Array(rect.w * rect.h);
      const over = overOk ? new Uint32Array(rect.w * rect.h) : null;
      for (let y = 0; y < rect.h; y++) {
        for (let x = 0; x < rect.w; x++) {
          const p = (y + rect.y) * width + x + rect.x;
          plain[y * rect.w + x] = image[p];
          if (over) over[y * rect.w + x] = image[p] === before[p] ? 0 : image[p];
        }
      }
      data = serialise(plain, rect.w, rect.h);
      if (over) {
        const alternative = serialise(over, rect.w, rect.h);
        if (alternative.length < data.length) { data = alternative; blend = 1; }
      }
    } else data = serialise(pixels, width, height);

    if (animated) {
      const control = new Uint8Array(26);
      writeU32(control, 0, sequence++);
      writeU32(control, 4, rect.w); writeU32(control, 8, rect.h); writeU32(control, 12, rect.x); writeU32(control, 16, rect.y);
      const delay = Math.max(1, Math.round(frames[n].delay));
      const [num, den] = delay <= 65535 ? [delay, 1000] : [Math.min(65535, Math.round(delay / 10)), 100];
      control[20] = num >> 8; control[21] = num & 255; control[22] = den >> 8; control[23] = den & 255;
      control[24] = 0; // leave the frame in place; the next one writes whatever differs
      control[25] = blend;
      parts.push(pngChunk('fcTL', control));
    }
    if (n === 0) parts.push(pngChunk('IDAT', data));
    else {
      const body = new Uint8Array(4 + data.length);
      writeU32(body, 0, sequence++);
      body.set(data, 4);
      parts.push(pngChunk('fdAT', body));
    }
  }
  parts.push(pngChunk('IEND', new Uint8Array(0)));
  return { bytes: join(parts), exact };
}
