// Any image in, any supported format out, plus the optimiser. Only the formats that need the
// browser's decoders (JPEG, AVIF, BMP, SVG…) touch browser code.
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile, renameExt } from '../../../core/values.js';
import { sniff } from '../files/sniff.js';
import { checkSize, stillAnim, isAnimated } from './anim.js';
import { decodeGif, encodeGif } from './gif.js';
import { decodePng, encodePng } from './png.js';
import { decodeWebp, encodeAnimatedWebp, parseWebp } from './webp.js';
import { encodeWebpStill, decodeWebpStill, encodeJpeg, encodeAvif, encodeJxl, decodeJxl, optimisePng } from './codecs.js';
import { encodeQoi, decodeQoi } from './qoi.js';
import { STRIPPERS, jpegSize } from './meta.js';
import { flattenOn, parseColor } from './pixels.js';
import { decodeBitmap, rasterizeSvg, decodeAnimation } from './browser.js';
import { optimiseSvg, isAnimatedSvg } from './svg.js';

export const MAX_FILE_BYTES = 300 * 1024 * 1024;

export function kindOf(file) {
  if (file.bytes.length > MAX_FILE_BYTES) throw new ToolError(t('"{name}" is too large (the limit is {limit} MB).', { name: file.name, limit: 300 }));
  return sniff(file.bytes);
}

const isAnimatedAvif = (bytes) => String.fromCharCode(...bytes.subarray(8, 12)) === 'avis';

/** firstOnly: the caller has been told that only one frame of an animated AVIF or SVG is read. */
export async function loadImage(file, ctx, { firstOnly = false, svgSize } = {}) {
  const kind = kindOf(file);
  if (!kind || !(kind.mime.startsWith('image/'))) throw new ToolError(t('"{name}" is not an image Blade can read.', { name: file.name }));
  switch (kind.ext) {
    case 'gif': return decodeGif(file.bytes, ctx);
    case 'png': return decodePng(file.bytes, ctx);
    case 'webp': {
      const info = parseWebp(file.bytes);
      const anim = await decodeWebp(file.bytes, (b) => decodeWebpStill(b, ctx), ctx);
      return Object.assign(anim, { lossless: info.lossless });
    }
    case 'jxl': {
      const image = await decodeJxl(file.bytes, ctx);
      checkSize(image.width, image.height);
      return stillAnim(image.width, image.height, image.data, 'jxl');
    }
    case 'qoi': {
      const image = decodeQoi(file.bytes);
      return stillAnim(image.width, image.height, image.data, 'qoi');
    }
    case 'svg': {
      const text = new TextDecoder().decode(file.bytes);
      if (!firstOnly && isAnimatedSvg(text)) {
        throw new ToolError(t('"{name}" is an animated SVG, and turning it into pixels would keep only one still. SVG to PNG can do that if you ask it to.', { name: file.name }));
      }
      const image = await rasterizeSvg(text, svgSize);
      return stillAnim(image.width, image.height, image.data, 'svg');
    }
    default: {
      if (kind.ext === 'avif' && isAnimatedAvif(file.bytes) && !firstOnly) {
        if (typeof ImageDecoder === 'function' && await ImageDecoder.isTypeSupported('image/avif')) return decodeAnimation(file.bytes, 'image/avif', 'avif', ctx);
        throw new ToolError(t('"{name}" is an animated AVIF, which this browser can’t read frame by frame. Try a Chromium-based browser, or use Convert Image to keep only the first frame.', { name: file.name }));
      }
      if (kind.ext === 'jpg') { const size = jpegSize(file.bytes); checkSize(size.width, size.height); }
      if (kind.ext === 'bmp') {
        const view = new DataView(file.bytes.buffer, file.bytes.byteOffset);
        if (file.bytes.length > 26) checkSize(Math.abs(view.getInt32(18, true)), Math.abs(view.getInt32(22, true)));
      }
      const image = await decodeBitmap(file.bytes, kind.mime);
      return stillAnim(image.width, image.height, image.data, kind.ext === 'jpg' ? 'jpeg' : kind.ext);
    }
  }
}

export const ENCODABLE = ['png', 'jpeg', 'webp', 'gif', 'avif', 'jxl', 'qoi'];
export const ANIMATABLE = new Set(['png', 'webp', 'gif']);
const EXTENSIONS = { png: 'png', jpeg: 'jpg', webp: 'webp', gif: 'gif', avif: 'avif', jxl: 'jxl', qoi: 'qoi' };
const MIMES = { png: 'image/png', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', avif: 'image/avif', jxl: 'image/jxl', qoi: 'image/qoi' };
export const NAMES = { png: 'PNG', jpeg: 'JPEG', webp: 'WebP', gif: 'GIF', avif: 'AVIF', jxl: 'JPEG XL', qoi: 'QOI' };

export const resolveFormat = (choice, anim) => (choice && choice !== 'same' ? choice : ENCODABLE.includes(anim.format) ? anim.format : 'png');

/** The bytes of `anim` in `format`. Throws rather than dropping frames. */
export async function encodeImage(anim, format, o = {}, ctx) {
  const animated = isAnimated(anim);
  if (animated && !ANIMATABLE.has(format)) {
    throw new ToolError(t('{format} can’t hold an animation.', { format: NAMES[format] }));
  }
  const first = { data: anim.frames[0].data, width: anim.width, height: anim.height };
  const quality = o.quality ?? 85;
  switch (format) {
    case 'gif':
      return (await encodeGif(anim, { colors: o.colors || 256, lossy: o.lossy, dither: o.dither, sharedPalette: o.sharedPalette }, ctx)).bytes;
    case 'png': {
      const { bytes } = await encodePng(anim, { colors: o.colors }, ctx);
      if (animated || o.fast) return bytes;
      try {
        const smaller = await optimisePng(bytes, { level: o.effort ?? 2 }, ctx);
        return smaller.length < bytes.length ? smaller : bytes;
      } catch { return bytes; } // the PNG is already complete without this extra pass
    }
    case 'webp': {
      const still = (image) => encodeWebpStill(image, { quality, lossless: o.lossless }, ctx);
      if (!animated) return still(first);
      return encodeAnimatedWebp(anim, still, { lossless: o.lossless }, ctx);
    }
    case 'jpeg': {
      const background = parseColor(o.background, [255, 255, 255, 255]);
      return encodeJpeg({ ...first, data: flattenOn(first.data, background) }, { quality }, ctx);
    }
    case 'avif':
      return encodeAvif(first, { quality, lossless: o.lossless }, ctx);
    case 'jxl':
      return encodeJxl(first, { quality, lossless: o.lossless }, ctx);
    case 'qoi':
      return encodeQoi(first);
    default:
      throw new ToolError(t('Blade can’t write that format.'));
  }
}

const pad = (n, width) => String(n).padStart(width, '0');
export const baseName = (name) => String(name || 'image').replace(/\.[^./\\]+$/, '') || 'image';

/**
 * Encodes and names the result. When an animation meets a still-only format, o.animated decides:
 * 'error' (default) stops with an explanation, 'first' keeps one frame and says so in the file
 * name, 'frames' writes one file per frame.
 */
export async function saveImage(file, anim, o, ctx) {
  const format = resolveFormat(o.format, anim);
  if (anim.lossless && format === 'webp' && (o.format === 'same' || !o.format)) o = { ...o, lossless: true };
  const ext = EXTENSIONS[format];
  const one = async (a, name) => makeFile(name, await encodeImage(a, format, o, ctx), MIMES[format]);
  if (!isAnimated(anim) || ANIMATABLE.has(format)) return one(anim, renameExt(file.name, ext));
  const frame = (i) => ({ ...anim, frames: [{ data: anim.frames[i].data, delay: 0 }] });
  if (o.animated === 'first') return one(frame(0), `${baseName(file.name)}-frame-1.${ext}`);
  if (o.animated === 'frames') {
    const digits = String(anim.frames.length).length;
    const out = [];
    for (let i = 0; i < anim.frames.length; i++) {
      ctx?.progress?.(i / anim.frames.length);
      out.push(await one(frame(i), `${baseName(file.name)}-${pad(i + 1, digits)}.${ext}`));
    }
    return out;
  }
  throw new ToolError(t('This image is animated ({count} frames) and {format} can’t animate. Choose GIF, PNG or WebP to keep it moving, or change the “If an animation meets a still-only format” option.', { count: anim.frames.length, format: NAMES[format] }));
}

// ---- optimise ---------------------------------------------------------------

const LEVELS = {
  lossless: { quality: 0, colors: 0, lossy: 0 },
  balanced: { quality: 78, colors: 256, lossy: 5 },
  strong: { quality: 62, colors: 128, lossy: 10 },
};

/**
 * Returns a file no larger than the input. When nothing beats it, the very same bytes come back
 * with `unchanged: true`. Animation, frame timing and loop count are always kept.
 */
export async function optimiseFile(file, { mode = 'balanced', quality = 0, colors = 0 } = {}, ctx) {
  const kind = kindOf(file);
  const level = LEVELS[mode] || LEVELS.balanced;
  const q = quality || level.quality;
  const palette = colors || level.colors;
  const lossy = mode !== 'lossless';
  const candidates = [];
  const done = (extra = {}) => {
    const best = candidates.filter((c) => c && c.length < file.bytes.length).sort((a, b) => a.length - b.length)[0];
    if (!best) return { ...file, unchanged: true, ...extra };
    return { ...makeFile(file.name, best, kind.mime), ...extra };
  };

  if (kind?.ext === 'svg') {
    const { svg } = await optimiseSvg(new TextDecoder().decode(file.bytes));
    candidates.push(new TextEncoder().encode(svg));
    return done();
  }
  if (!kind || !['png', 'jpg', 'gif', 'webp', 'avif'].includes(kind.ext)) {
    throw new ToolError(t('Blade can optimize PNG, JPEG, GIF, WebP, AVIF and SVG files.'));
  }
  if (kind.ext === 'avif') {
    if (lossy && !isAnimatedAvif(file.bytes)) {
      const anim = await loadImage(file, ctx);
      candidates.push(await encodeImage(anim, 'avif', { quality: quality || (mode === 'strong' ? 45 : 60) }, ctx));
    }
    return done();
  }

  try { candidates.push(STRIPPERS[kind.ext](file.bytes)); } catch { /* the decoder below reports damage */ }

  if (kind.ext === 'jpg') {
    if (lossy) {
      const anim = await loadImage(file, ctx);
      candidates.push(await encodeImage(anim, 'jpeg', { quality: q }, ctx));
    }
    return done();
  }

  const anim = await loadImage(file, ctx);
  const animated = isAnimated(anim);

  if (kind.ext === 'gif') {
    const plain = await encodeGif(anim, {}, ctx);
    if (plain.exact) candidates.push(plain.bytes);
    if (lossy) candidates.push((await encodeGif(anim, { colors: palette, lossy: level.lossy }, ctx)).bytes);
  } else if (kind.ext === 'png') {
    if (!animated) {
      try { candidates.push(await optimisePng(candidates[0] || file.bytes, { level: 3 }, ctx)); } catch { /* the re-encode below still runs */ }
    }
    const rewrite = async (n) => {
      candidates.push(await encodeImage(anim, 'png', { colors: n, effort: 3 }, ctx));
    };
    // Rewriting stores 8 bits per channel, so for deeper images it does not count as lossless.
    const deep = file.bytes[24] === 16;
    if (!deep) await rewrite(0);
    if (lossy) await rewrite(palette);
  } else if (kind.ext === 'webp') {
    if (anim.lossless) candidates.push(await encodeImage(anim, 'webp', { lossless: true }, ctx));
    if (lossy) candidates.push(await encodeImage(anim, 'webp', { quality: q }, ctx));
  }
  return done();
}
