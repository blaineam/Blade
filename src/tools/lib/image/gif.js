// Animated GIF in and out, DOM-free. Decoding composites every frame the way browsers do.
// Encoding writes only what changes: each frame is cropped to the changed rectangle, unchanged
// pixels are transparent, and disposal is chosen so pixels can become transparent again.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { checkSize, makeAnim, tick } from './anim.js';

const bad = () => new ToolError(t('This GIF file is damaged or not a GIF.'));

async function gifuct() {
  const m = await import('gifuct-js');
  return m.parseGIF ? m : m.default;
}

async function gifenc() {
  const m = await import('gifenc');
  return m.GIFEncoder && m.quantize ? m : m.default;
}

export async function decodeGif(bytes, ctx) {
  const { parseGIF, decompressFrame } = await gifuct();
  let parsed;
  try { parsed = parseGIF(bytes.slice().buffer); } catch { throw bad(); }
  if (parsed?.header?.signature !== 'GIF') throw bad();
  const images = parsed.frames.filter((f) => f.image);
  if (!images.length) throw bad();
  const width = parsed.lsd.width || images[0].image.descriptor.width;
  const height = parsed.lsd.height || images[0].image.descriptor.height;
  checkSize(width, height, images.length);

  // NETSCAPE repeat count N means N+1 plays, 0 means forever, no block means once.
  let loop = 1;
  for (const f of parsed.frames) {
    const app = f.application;
    if (app && /^(NETSCAPE|ANIMEXTS)/.test(app.id || '') && app.blocks?.[0] === 1) {
      const repeat = app.blocks[1] | (app.blocks[2] << 8);
      loop = repeat === 0 ? 0 : repeat + 1;
    }
  }

  const canvas = new Uint8Array(width * height * 4);
  const frames = [];
  for (let n = 0; n < images.length; n++) {
    await tick(ctx, (n / images.length) * 0.3);
    const { descriptor } = images[n].image;
    if (descriptor.width * descriptor.height > 50_000_000) throw bad();
    let frame;
    try { frame = decompressFrame(images[n], parsed.gct, false); } catch { throw bad(); }
    const { dims, pixels, colorTable, transparentIndex, disposalType = 0 } = frame;
    if (!colorTable) throw bad();
    const previous = disposalType === 3 ? canvas.slice() : null;
    for (let y = 0; y < dims.height && y + dims.top < height; y++) {
      for (let x = 0; x < dims.width && x + dims.left < width; x++) {
        const index = pixels[y * dims.width + x];
        if (index === transparentIndex) continue;
        const color = colorTable[index] || [0, 0, 0];
        const i = ((y + dims.top) * width + x + dims.left) * 4;
        canvas[i] = color[0]; canvas[i + 1] = color[1]; canvas[i + 2] = color[2]; canvas[i + 3] = 255;
      }
    }
    // Browsers show delays of 10 ms or less as 100 ms, so that is what the file means in practice.
    const delay = !frame.delay || frame.delay <= 10 ? 100 : frame.delay;
    frames.push({ data: canvas.slice(), delay: images.length > 1 ? delay : 0 });
    if (disposalType === 2) {
      for (let y = dims.top; y < Math.min(height, dims.top + dims.height); y++) {
        canvas.fill(0, (y * width + dims.left) * 4, (y * width + Math.min(width, dims.left + dims.width)) * 4);
      }
    } else if (previous) canvas.set(previous);
  }
  return makeAnim(width, height, frames, loop, 'gif');
}

// ---- encoding ---------------------------------------------------------------

/** One-bit alpha: a pixel is either fully opaque or fully transparent (stored as 0). */
function toBinaryAlpha(data, out) {
  let exact = true;
  const view = new Uint8Array(out.buffer);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3];
    if (a >= 128) {
      view[i] = data[i]; view[i + 1] = data[i + 1]; view[i + 2] = data[i + 2]; view[i + 3] = 255;
      if (a !== 255) exact = false;
    } else {
      out[i >> 2] = 0;
      if (a !== 0) exact = false;
    }
  }
  return exact;
}

// Packed pixels are little-endian ABGR; 0 is transparent.
const distance = (a, b) => {
  const dr = (a & 255) - (b & 255);
  const dg = ((a >>> 8) & 255) - ((b >>> 8) & 255);
  const db = ((a >>> 16) & 255) - ((b >>> 16) & 255);
  return 2 * dr * dr + 4 * dg * dg + 3 * db * db;
};

const unpack = (c) => [c & 255, (c >>> 8) & 255, (c >>> 16) & 255];
const tableBits = (length) => Math.max(1, Math.ceil(Math.log2(length)));

function nearestFinder(palette) {
  const cache = new Map();
  return (r, g, b) => {
    const key = (r << 16) | (g << 8) | b;
    let best = cache.get(key);
    if (best === undefined) {
      let score = Infinity;
      for (let i = 0; i < palette.length; i++) {
        const [pr, pg, pb] = palette[i];
        const d = 2 * (r - pr) ** 2 + 4 * (g - pg) ** 2 + 3 * (b - pb) ** 2;
        if (d < score) { score = d; best = i; }
      }
      cache.set(key, best);
    }
    return best;
  };
}

/** Distinct colors among the values, or null when there are more than `limit`. */
function distinct(values, count, limit, into = new Map()) {
  let last = -1;
  for (let i = 0; i < count; i++) {
    const c = values[i];
    if (c === 0 || c === last) continue;
    last = c;
    if (!into.has(c)) {
      if (into.size >= limit) return null;
      into.set(c, into.size);
    }
  }
  return into;
}

/**
 * options: colors (2–256), lossy (0–30, how different a pixel may be and still be reused),
 * dither, sharedPalette (one palette for all frames even when colors must be reduced), loop.
 * Returns {bytes, exact}: exact means every frame decodes to the input pixels.
 */
export async function encodeGif(anim, options = {}, ctx) {
  const { GIFEncoder, quantize } = await gifenc();
  const colors = Math.min(256, Math.max(2, Math.round(options.colors || 256)));
  const lossy = Math.max(0, options.lossy || 0);
  const tolerance = lossy * lossy * 9;
  const loop = options.loop ?? anim.loop;
  const { width, height, frames } = anim;
  if (width > 65535 || height > 65535) checkSize(width, height);
  const area = width * height;
  const count = frames.length;
  let exact = true;

  const load = (i, into) => {
    if (!toBinaryAlpha(frames[i].data, into)) exact = false;
    return into;
  };

  // A single palette for the whole animation when the source has few enough colors (always exact).
  let shared = new Map();
  const scratch = new Uint32Array(area);
  for (let i = 0; i < count && shared; i++) {
    await tick(ctx, 0.5 + (i / count) * 0.05);
    shared = distinct(load(i, scratch), area, Math.min(colors, 256) - 1, shared);
  }
  let sharedPalette = shared ? [...shared.keys()].map(unpack) : null;
  let sharedLookup = shared ? (c) => shared.get(c) : null;
  if (!sharedPalette && options.sharedPalette) {
    const sampleEvery = Math.max(1, Math.ceil((area * count) / 1_000_000));
    const sample = [];
    let offset = 0;
    for (let i = 0; i < count; i++) {
      load(i, scratch);
      for (; offset < area; offset += sampleEvery) if (scratch[offset]) sample.push(scratch[offset]);
      offset -= area;
    }
    if (!sample.length) sample.push(0xff000000);
    sharedPalette = quantize(new Uint8Array(Uint32Array.from(sample).buffer), colors - 1, { format: 'rgb565' });
    const find = nearestFinder(sharedPalette);
    sharedLookup = (c) => find(...unpack(c));
    exact = false;
  }
  if (sharedPalette && !sharedPalette.length) sharedPalette = [[0, 0, 0]];

  // The transparent entry sits just after the colors.
  const globalTransparent = sharedPalette ? sharedPalette.length : -1;
  const globalTable = sharedPalette ? [...sharedPalette, [0, 0, 0]] : null;

  const chunks = [];
  const encoder = GIFEncoder({ auto: false, initialCapacity: 4096 });
  let elapsed = 0;
  let writtenCs = 0;
  let pending = null;
  const flush = () => {
    if (!pending) return;
    elapsed += pending.delay;
    // Keep rounding errors from piling up, and stay at 2/100 s or more (browsers slow down 1).
    const cs = Math.min(65535, Math.max(2, Math.round(elapsed / 10) - writtenCs));
    writtenCs += cs;
    const { indices, rect, palette, transparentIndex, dispose } = pending;
    encoder.reset();
    const tableLength = palette ? palette.length : globalTable.length;
    encoder.writeFrame(indices, rect.w, rect.h, {
      palette, delay: count > 1 ? cs * 10 : 0, dispose,
      transparent: transparentIndex >= 0, transparentIndex: Math.max(0, transparentIndex),
      colorDepth: Math.max(2, tableBits(tableLength)),
    });
    const bytes = encoder.bytes();
    // gifenc always places frames at 0,0: set the real position in the image descriptor.
    bytes[9] = rect.x & 255; bytes[10] = rect.x >> 8; bytes[11] = rect.y & 255; bytes[12] = rect.y >> 8;
    chunks.push(bytes);
    pending = null;
  };

  const shownFrom = new Uint32Array(area); // the source value each canvas pixel was painted from
  let current = load(0, new Uint32Array(area));
  const first = current.slice();
  let upcoming = new Uint32Array(area);
  for (let i = 0; i < count; i++) {
    await tick(ctx, 0.55 + (i / count) * 0.44);
    const next = i + 1 < count ? load(i + 1, upcoming) : first;
    const paint = new Uint8Array(area);
    let minX = width; let minY = height; let maxX = -1; let maxY = -1;
    let clears = false;
    const grow = (x, y) => {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    };
    for (let y = 0, p = 0; y < height; y++) {
      for (let x = 0; x < width; x++, p++) {
        const c = current[p];
        const ref = shownFrom[p];
        if (c !== ref && !(tolerance && c && ref && distance(c, ref) <= tolerance)) {
          paint[p] = 1;
          grow(x, y);
        }
        // Visible now and transparent next: only "restore to background" can erase it.
        if (c && !next[p] && count > 1) { clears = true; grow(x, y); }
      }
    }
    // A frame that changes nothing just extends the one before, unless that one is about to be
    // erased by its disposal, which would make the extra time show the wrong picture.
    if (i > 0 && maxX < 0 && pending && pending.dispose !== 2 && pending.delay + frames[i].delay <= 600_000) {
      pending.delay += frames[i].delay;
    } else {
      flush();
      let rect;
      if (i === 0) rect = { x: 0, y: 0, w: width, h: height };
      else if (maxX < 0) rect = { x: 0, y: 0, w: 1, h: 1 };
      else rect = { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 };

      const size = rect.w * rect.h;
      const values = new Uint32Array(size); // pixels to draw; 0 = transparent index
      let needsTransparent = false;
      for (let y = 0, q = 0; y < rect.h; y++) {
        for (let x = 0; x < rect.w; x++, q++) {
          const p = (y + rect.y) * width + x + rect.x;
          if (paint[p] && current[p]) { values[q] = current[p]; shownFrom[p] = current[p]; }
          else {
            needsTransparent = true;
            if (paint[p]) shownFrom[p] = 0;
          }
        }
      }

      let palette = null;
      let lookup = sharedLookup;
      let transparentIndex = needsTransparent ? globalTransparent : -1;
      if (!sharedPalette) {
        const room = needsTransparent ? colors - 1 : colors;
        const own = distinct(values, size, room);
        if (own) {
          palette = [...own.keys()].map(unpack);
          lookup = (c) => own.get(c);
        } else {
          const solid = values.filter((v) => v !== 0);
          palette = quantize(new Uint8Array(solid.buffer), room, { format: 'rgb565' });
          const find = nearestFinder(palette);
          lookup = (c) => find(...unpack(c));
          exact = false;
        }
        if (!palette.length) palette = [[0, 0, 0]];
        transparentIndex = needsTransparent ? palette.length : -1;
        if (needsTransparent) palette = [...palette, [0, 0, 0]];
        if (palette.length < 2) palette = [...palette, [0, 0, 0]];
      }
      const table = palette || globalTable;
      const usable = table.length - (transparentIndex >= 0 || !palette ? 1 : 0);
      const clear = Math.max(0, transparentIndex);
      const indices = new Uint8Array(size);
      const approximate = !!lossy || (options.dither && !exact);
      if (options.dither && !exact) {
        dither(values, indices, rect.w, rect.h, table, nearestFinder(table.slice(0, usable)), clear);
      } else {
        let previous = -1;
        for (let q = 0; q < size; q++) {
          const c = values[q];
          if (!c) { indices[q] = clear; previous = -1; continue; }
          let index = lookup(c);
          // Lossy: repeat the neighbour's color when it is close enough, which compresses better.
          if (approximate && tolerance && previous >= 0 && index !== previous) {
            const [r, g, b] = table[previous];
            if (distance(c, (r | (g << 8) | (b << 16)) >>> 0) <= tolerance) { index = previous; exact = false; }
          }
          indices[q] = index;
          previous = index;
        }
      }

      const dispose = clears ? 2 : 1;
      if (clears) for (let y = rect.y; y < rect.y + rect.h; y++) shownFrom.fill(0, y * width + rect.x, y * width + rect.x + rect.w);
      pending = {
        indices, rect, palette: sharedPalette ? null : palette, transparentIndex, dispose, delay: frames[i].delay,
      };
    }
    if (i + 1 < count) { const spare = current; current = upcoming; upcoming = spare; }
  }
  flush();
  if (lossy) exact = false;

  const header = [71, 73, 70, 56, 57, 97, width & 255, width >> 8, height & 255, height >> 8];
  if (globalTable) {
    const bits = tableBits(globalTable.length);
    header.push(0x80 | 0x70 | (bits - 1), 0, 0);
    for (let i = 0; i < 1 << bits; i++) header.push(...(globalTable[i] || [0, 0, 0]));
  } else header.push(0x70, 0, 0);
  if (count > 1 && loop !== 1) {
    const repeat = loop === 0 ? 0 : Math.min(65535, loop - 1);
    header.push(0x21, 0xff, 11, ...'NETSCAPE2.0'.split('').map((c) => c.charCodeAt(0)), 3, 1, repeat & 255, repeat >> 8, 0);
  }
  const total = header.length + chunks.reduce((n, c) => n + c.length, 0) + 1;
  const bytes = new Uint8Array(total);
  bytes.set(header, 0);
  let offset = header.length;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  bytes[offset] = 0x3b;
  return { bytes, exact };
}

/** Floyd–Steinberg over the pixels being drawn; transparent ones neither take nor pass error. */
function dither(values, indices, w, h, table, find, clear) {
  let here = new Float32Array((w + 2) * 3);
  let below = new Float32Array((w + 2) * 3);
  const rgb = [0, 0, 0];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const q = y * w + x;
      const c = values[q];
      if (!c) { indices[q] = clear; continue; }
      for (let k = 0; k < 3; k++) rgb[k] = Math.max(0, Math.min(255, Math.round(((c >>> (8 * k)) & 255) + here[(x + 1) * 3 + k])));
      const index = find(rgb[0], rgb[1], rgb[2]);
      indices[q] = index;
      for (let k = 0; k < 3; k++) {
        const error = (rgb[k] - table[index][k]) * 0.85;
        here[(x + 2) * 3 + k] += (error * 7) / 16;
        below[x * 3 + k] += (error * 3) / 16;
        below[(x + 1) * 3 + k] += (error * 5) / 16;
        below[(x + 2) * 3 + k] += error / 16;
      }
    }
    [here, below] = [below, here];
    below.fill(0);
  }
}
