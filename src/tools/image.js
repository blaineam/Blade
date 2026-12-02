// Image tools. Everything works on full RGBA frames, so GIF, APNG and animated WebP stay animated
// through every edit. The codecs and decoders live in lib/image/.
import { t, msg } from '../core/i18n.js';
import { ToolError, makeFile, formatBytes, fileToText } from '../core/values.js';
import {
  checkSize, makeAnim, isAnimated, duration, mapFrames, tick, changeSpeed, setDelay, reverse, boomerang, trimFrames,
  MAX_FRAMES, reduceFrames } from './lib/image/anim.js';
import * as px from './lib/image/pixels.js';
import { loadImage, saveImage, optimiseFile, encodeImage, resolveFormat, kindOf, baseName } from './lib/image/io.js';
import { encodeGif } from './lib/image/gif.js';
import { encodePng } from './lib/image/png.js';
import { encodeAnimatedWebp, parseWebp } from './lib/image/webp.js';
import { encodeWebpStill } from './lib/image/codecs.js';
import { STRIPPERS, jpegOrientation } from './lib/image/meta.js';
import { optimiseSvg, isAnimatedSvg } from './lib/image/svg.js';
import { paintLayer, openVideo, canvas2d, readPixels, rasterizeSvg } from './lib/image/browser.js';
import { buildIco } from './lib/image/ico.js';

// ---- shared options ---------------------------------------------------------

const formatOption = (fallback = 'same') => ({
  id: 'format', type: 'select', label: msg('Output format'), default: fallback,
  choices: [['same', msg('Same as input')], ['png', 'PNG / APNG'], ['webp', 'WebP'], ['gif', 'GIF'], ['jpeg', 'JPEG'], ['avif', msg('AVIF (still only)')], ['jxl', msg('JPEG XL (still only)')], ['qoi', msg('QOI (still only)')]],
});
const qualityOption = { id: 'quality', type: 'range', label: msg('Quality (JPEG, WebP, AVIF, JPEG XL)'), default: 85, min: 1, max: 100 };
const backgroundOption = { id: 'background', type: 'color', label: msg('Background color for JPEG'), default: '#ffffff' };
const animatedOption = {
  id: 'animated', type: 'select', label: msg('If an animation meets a still-only format'), default: 'error',
  choices: [['error', msg('Stop and warn me')], ['first', msg('Keep only the first frame')], ['frames', msg('Save every frame as its own file')]],
  help: msg('JPEG can’t animate, and animated AVIF output isn’t supported.'),
};
const output = (fallback) => [formatOption(fallback), qualityOption, backgroundOption, animatedOption];

const animFormatOptions = [
  {
    id: 'format', type: 'select', label: msg('Output format'), default: 'same',
    choices: [['same', msg('Same as input')], ['gif', 'GIF'], ['png', 'APNG'], ['webp', 'WebP']],
  },
  { id: 'quality', type: 'range', label: msg('WebP quality'), default: 85, min: 1, max: 100 },
  { id: 'lossless', type: 'bool', label: msg('Lossless WebP'), default: false },
];

const int = (id, label, fallback, min, max, extra = {}) => ({ id, type: 'int', label, default: fallback, min, max, ...extra });
const range = (id, label, fallback, min, max, extra = {}) => ({ id, type: 'range', label, default: fallback, min, max, ...extra });

const regionOptions = [
  int('x', msg('Left (px)'), 0, 0, 16384),
  int('y', msg('Top (px)'), 0, 0, 16384),
  int('width', msg('Width in px (0 = to the edge)'), 0, 0, 16384),
  int('height', msg('Height in px (0 = to the edge)'), 0, 0, 16384),
];

const POSITIONS = [
  ['top-left', msg('Top left')], ['top', msg('Top')], ['top-right', msg('Top right')],
  ['left', msg('Left')], ['center', msg('Center')], ['right', msg('Right')],
  ['bottom-left', msg('Bottom left')], ['bottom', msg('Bottom')], ['bottom-right', msg('Bottom right')],
];

const ASPECTS = ['1:1', '4:3', '3:2', '16:9', '5:4', '3:4', '2:3', '9:16', '4:5', '2:1', '3:1'];
const aspectOption = (label, none) => ({ id: 'aspect', type: 'select', label, default: 'none', choices: [['none', none], ...ASPECTS] });

/** Where a w×h box goes inside a W×H one for a named position. */
function place(position, W, H, w, h, margin = 0) {
  const x = position.includes('left') ? margin : position.includes('right') ? W - w - margin : Math.round((W - w) / 2);
  const y = position.startsWith('top') ? margin : position.startsWith('bottom') ? H - h - margin : Math.round((H - h) / 2);
  return { x, y };
}

const image = (def) => ({ cat: 'image', in: 'file', accept: 'image/*,.jxl,.qoi', browser: true, ...def });

/** Load, change every frame, save. The frame timing and loop count carry through. */
async function edit(file, o, ctx, frameFn) {
  const anim = await loadImage(file, ctx);
  return saveImage(file, await mapFrames(anim, frameFn, ctx), o, ctx);
}

const frameFile = (anim, index) => ({ ...anim, frames: [{ data: anim.frames[index].data, delay: 0 }] });

function pickFrame(anim, number) {
  if (number > anim.frames.length) throw new ToolError(t('No frames are in that range. The animation has {count}.', { count: anim.frames.length }));
  return anim.frames[number - 1].data;
}

const note = (el, helpers, message) => el.append(helpers.h('div.status.ok', message));

// ---- helpers for several-image tools ----------------------------------------

async function loadAll(files, ctx) {
  const out = [];
  let total = 0;
  for (const file of files) {
    await tick(ctx, (out.length / files.length) * 0.3);
    const anim = await loadImage(file, ctx);
    total += anim.width * anim.height * anim.frames.length;
    if (total > 256_000_000) throw new ToolError(t('These images need too much memory together. Use fewer or smaller ones.'));
    out.push(anim);
  }
  return out;
}

/**
 * One shared timeline for several animations shown side by side: a new frame whenever any of them
 * changes, lasting as long as the longest. Shorter ones loop; stills stay put.
 */
export function timeline(anims) {
  const moving = anims.filter(isAnimated);
  if (!moving.length) return [{ delay: 0, indices: anims.map(() => 0) }];
  const total = Math.max(...moving.map(duration));
  const marks = new Set([0]);
  for (const anim of moving) {
    for (let start = 0; start < total && marks.size <= MAX_FRAMES;) {
      for (const frame of anim.frames) {
        marks.add(start);
        start += Math.max(10, frame.delay);
        if (start >= total) break;
      }
    }
  }
  const times = [...marks].filter((v) => v < total).sort((a, b) => a - b);
  if (times.length > MAX_FRAMES) throw new ToolError(t('Too many frames (the limit is {limit}).', { limit: MAX_FRAMES }));
  const at = (anim, time) => {
    if (!isAnimated(anim)) return 0;
    let rest = time % anim.frames.reduce((n, f) => n + Math.max(10, f.delay), 0);
    for (let i = 0; i < anim.frames.length; i++) {
      rest -= Math.max(10, anim.frames[i].delay);
      if (rest < 0) return i;
    }
    return anim.frames.length - 1;
  };
  return times.map((time, i) => ({ delay: (times[i + 1] ?? total) - time, indices: anims.map((a) => at(a, time)) }));
}

/** Draws several animations onto one canvas. layout: [{x, y, width, height, fit}] per input. */
async function arrange(anims, layout, width, height, background, ctx) {
  const steps = timeline(anims);
  checkSize(width, height, steps.length);
  const cache = anims.map(() => new Map());
  const frames = [];
  for (let s = 0; s < steps.length; s++) {
    await tick(ctx, 0.3 + (s / steps.length) * 0.2);
    const canvas = px.newImage(width, height, background);
    for (let i = 0; i < anims.length; i++) {
      const index = steps[s].indices[i];
      let piece = cache[i].get(index);
      if (!piece) {
        const spot = layout[i];
        piece = px.resizeFit(anims[i].frames[index].data, anims[i].width, anims[i].height,
          { width: spot.width, height: spot.height, fit: spot.fit }, 'lanczos', [0, 0, 0, 0]);
        if (!isAnimated(anims[i])) cache[i].set(index, piece);
      }
      px.composite(canvas, piece, layout[i].x + Math.floor((layout[i].width - piece.width) / 2), layout[i].y + Math.floor((layout[i].height - piece.height) / 2));
    }
    frames.push({ data: canvas.data, delay: steps[s].delay });
  }
  return makeAnim(width, height, frames, 0, anims[0].format);
}

const naturalSort = (files) => [...files].sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true, sensitivity: 'base' }));

// ---- social presets ---------------------------------------------------------

const SOCIAL = {
  'instagram-square': ['Instagram 1080×1080', 1080, 1080],
  'instagram-portrait': ['Instagram 1080×1350', 1080, 1350],
  'instagram-story': [msg('Instagram Stories 1080×1920'), 1080, 1920],
  'facebook-post': ['Facebook 1200×630', 1200, 630],
  'facebook-cover': [msg('Facebook cover 851×315'), 851, 315],
  'x-post': ['X 1600×900', 1600, 900],
  'x-header': [msg('X header 1500×500'), 1500, 500],
  'linkedin-post': ['LinkedIn 1200×627', 1200, 627],
  'linkedin-cover': [msg('LinkedIn cover 1584×396'), 1584, 396],
  'youtube-thumbnail': [msg('YouTube thumbnail 1280×720'), 1280, 720],
  'youtube-banner': [msg('YouTube banner 2560×1440'), 2560, 1440],
  tiktok: ['TikTok 1080×1920', 1080, 1920],
  pinterest: ['Pinterest 1000×1500', 1000, 1500],
  threads: ['Threads 1080×1350', 1080, 1350],
  'open-graph': ['Open Graph 1200×630', 1200, 630],
};

// ---- animation tools --------------------------------------------------------

async function animationEdit(file, o, ctx, change) {
  const anim = await loadImage(file, ctx);
  if (!isAnimated(anim)) throw new ToolError(t('"{name}" is not animated.', { name: file.name }));
  const result = await change(anim);
  return saveImage(file, result, { ...o, format: o.format || 'same' }, ctx);
}

const animTool = (def) => image({ accept: 'image/gif,image/webp,image/png,image/apng', live: false, ...def });

async function encodeFrames(anim, o, ctx) {
  const format = o.format;
  if (format === 'gif') {
    return makeFile('animation.gif', (await encodeGif(anim, { colors: o.colors, lossy: o.lossy, dither: o.dither }, ctx)).bytes);
  }
  if (format === 'png') return makeFile('animation.png', (await encodePng(anim, { colors: o.colors < 256 ? o.colors : 0 }, ctx)).bytes, 'image/png');
  const still = (img) => encodeWebpStill(img, { quality: o.quality, lossless: o.lossless }, ctx);
  const bytes = isAnimated(anim)
    ? await encodeAnimatedWebp(anim, still, { lossless: o.lossless }, ctx)
    : await still({ data: anim.frames[0].data, width: anim.width, height: anim.height });
  return makeFile('animation.webp', bytes);
}

// ---- text outputs -----------------------------------------------------------

function describeValue(value) {
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? '' : value.toISOString();
  if (value instanceof Uint8Array || ArrayBuffer.isView(value)) return value.length > 32 ? `(${value.length} bytes)` : Array.from(value).join(' ');
  if (Array.isArray(value)) return value.map(describeValue).join(', ');
  if (value && typeof value === 'object') return JSON.stringify(value);
  const s = String(value);
  return s.length > 600 ? `${s.slice(0, 600)}…` : s;
}

const jsonSafe = (key, value) => (ArrayBuffer.isView(value) ? describeValue(value) : value);

export default [
  image({
    id: 'image-optimize', name: msg('Optimize Image'),
    desc: msg('Shrink PNG, JPEG, GIF, WebP, AVIF and SVG files. Animations stay animated, and the result is never bigger than the original.'),
    tags: ['compress', 'smaller', 'reduce size', 'gif', 'apng', 'webp', 'tinify'],
    accept: 'image/*,.svg', live: false,
    opts: [
      {
        id: 'mode', type: 'select', label: msg('Compression'), default: 'balanced',
        choices: [['lossless', msg('Lossless')], ['balanced', msg('Balanced')], ['strong', msg('Smallest')]],
      },
      int('quality', msg('Quality for JPEG and WebP (0 = automatic)'), 0, 0, 100),
      int('colors', msg('Colors for PNG and GIF (0 = automatic)'), 0, 0, 256),
    ],
    run: (file, o, ctx) => optimiseFile(file, o, ctx),
    view(el, out, o, helpers) {
      if ([out].flat().some((f) => f.unchanged)) note(el, helpers, t('Blade could not make this smaller, so you get your original file back, unchanged.'));
      else note(el, helpers, t('Embedded metadata such as location is removed.'));
    },
  }),

  image({
    id: 'image-convert', name: msg('Convert Image'),
    desc: msg('Convert between PNG, APNG, JPEG, WebP, AVIF and GIF. GIF, APNG and animated WebP keep their animation, timing and loop.'),
    tags: ['converter', 'gif to webp', 'webp to gif', 'png to jpg', 'jpg to png', 'webp to png', 'heic', 'avif', 'animated'],
    accept: 'image/*,.svg', live: false,
    opts: [
      { ...formatOption('webp'), choices: formatOption().choices.slice(1) },
      qualityOption,
      { id: 'lossless', type: 'bool', label: msg('Lossless (WebP, AVIF and JPEG XL)'), default: false },
      int('colors', msg('Colors for PNG and GIF (0 = automatic)'), 0, 0, 256),
      { id: 'dither', type: 'bool', label: msg('Dither when reducing colors (GIF)'), default: false },
      backgroundOption,
      animatedOption,
    ],
    run: async (file, o, ctx) => saveImage(file, await loadImage(file, ctx, { firstOnly: o.animated === 'first' }), o, ctx),
  }),

  image({
    id: 'image-resize', name: msg('Resize Image'),
    desc: msg('Resize by pixels or percent. Animated GIF, APNG and WebP stay animated.'),
    tags: ['scale', 'shrink', 'enlarge', 'dimensions', 'resize gif', 'thumbnail'],
    opts: [
      int('width', msg('Width in px (0 = automatic)'), 0, 0, 16384),
      int('height', msg('Height in px (0 = automatic)'), 0, 0, 16384),
      { id: 'percent', type: 'number', label: msg('Scale % (used when width and height are 0)'), default: 50, min: 1, max: 1000 },
      {
        id: 'fit', type: 'select', label: msg('When both sizes are set'), default: 'contain',
        choices: [['contain', msg('Fit inside')], ['cover', msg('Fill and crop')], ['pad', msg('Fit and pad')], ['stretch', msg('Stretch')]],
      },
      { id: 'enlarge', type: 'bool', label: msg('Allow enlarging'), default: true },
      {
        id: 'filter', type: 'select', label: msg('Resampling'), default: 'lanczos',
        choices: [['lanczos', msg('Sharp (Lanczos)')], ['bilinear', msg('Smooth (bilinear)')], ['nearest', msg('Pixel art (nearest)')]],
      },
      ...output(),
    ],
    run: (file, o, ctx) => edit(file, o, ctx, (data, w, h) => px.resizeFit(data, w, h, o, o.filter,
      o.format === 'jpeg' ? px.parseColor(o.background) : [0, 0, 0, 0])),
  }),

  image({
    id: 'image-crop', name: msg('Crop Image'),
    desc: msg('Crop to exact pixels or to an aspect ratio, keeping any animation.'),
    tags: ['cut', 'trim', 'aspect ratio', 'square', 'crop gif'],
    opts: [
      aspectOption(msg('Aspect ratio'), msg('Custom rectangle')),
      { id: 'position', type: 'select', label: msg('Keep which part (aspect ratio)'), default: 'center', choices: POSITIONS },
      ...regionOptions,
      ...output(),
    ],
    run: (file, o, ctx) => edit(file, o, ctx, (data, w, h) => {
      let region;
      if (o.aspect !== 'none') {
        const [a, b] = o.aspect.split(':').map(Number);
        const width = Math.max(1, Math.min(w, Math.round((h * a) / b)));
        const height = Math.max(1, Math.min(h, Math.round((w * b) / a)));
        region = { ...place(o.position, w, h, width, height), width, height };
      } else region = px.clipRect(w, h, o);
      if (!region.width || !region.height) throw new ToolError(t('That rectangle is outside the image ({width}×{height} px).', { width: w, height: h }));
      return px.crop(data, w, h, region.x, region.y, region.width, region.height);
    }),
  }),

  image({
    id: 'image-trim', name: msg('Trim Image Borders'),
    desc: msg('Cut away empty or single-color edges. The border color is taken from the top-left pixel.'),
    tags: ['autocrop', 'whitespace', 'transparent edges'],
    opts: [range('tolerance', msg('Color tolerance'), 4, 0, 100), int('margin', msg('Margin to keep (px)'), 0, 0, 2000), ...output()],
    async run(file, o, ctx) {
      const anim = await loadImage(file, ctx);
      const box = px.contentBounds(anim.frames.map((f) => f.data), anim.width, anim.height, o.tolerance);
      if (!box) throw new ToolError(t('The whole image matches the border color, so nothing would be left.'));
      const x = Math.max(0, box.x - o.margin);
      const y = Math.max(0, box.y - o.margin);
      const width = Math.min(anim.width, box.x + box.width + o.margin) - x;
      const height = Math.min(anim.height, box.y + box.height + o.margin) - y;
      return saveImage(file, await mapFrames(anim, (data, w, h) => px.crop(data, w, h, x, y, width, height), ctx), o, ctx);
    },
  }),

  image({
    id: 'image-rotate', name: msg('Rotate Image'),
    desc: msg('Rotate by any angle. Right angles keep every pixel exactly, and animations keep moving.'),
    tags: ['turn', 'orientation', 'straighten', 'rotate gif'],
    opts: [
      { id: 'angle', type: 'number', label: msg('Degrees clockwise'), default: 90, min: -360, max: 360 },
      { id: 'fill', type: 'color', label: msg('Corner fill (other angles)'), default: 'transparent' },
      ...output(),
    ],
    run: (file, o, ctx) => edit(file, o, ctx, (data, w, h) => px.rotate(data, w, h, o.angle, px.parseColor(o.fill))),
  }),

  image({
    id: 'image-flip', name: msg('Flip Image'),
    desc: msg('Mirror an image or animation horizontally or vertically.'),
    tags: ['mirror', 'reflect', 'flip gif'],
    opts: [
      { id: 'direction', type: 'select', label: msg('Direction'), default: 'horizontal', choices: [['horizontal', msg('Horizontal')], ['vertical', msg('Vertical')], ['both', msg('Both')]] },
      ...output(),
    ],
    run: (file, o, ctx) => edit(file, o, ctx, (data, w, h) => {
      const once = px.flip(data, w, h, o.direction !== 'vertical');
      return o.direction === 'both' ? px.flip(once.data, w, h, false) : once;
    }),
  }),

  image({
    id: 'image-adjust', name: msg('Image Filters & Adjustments'),
    desc: msg('Change brightness, contrast, saturation and hue, or apply sepia and invert.'),
    tags: ['filter', 'brightness', 'contrast', 'saturation', 'hue', 'sepia', 'invert', 'negative'],
    opts: [
      range('brightness', msg('Brightness'), 0, -100, 100),
      range('contrast', msg('Contrast'), 0, -100, 100),
      range('saturation', msg('Saturation'), 0, -100, 100),
      range('hue', msg('Hue shift (degrees)'), 0, -180, 180),
      range('sepia', msg('Sepia'), 0, 0, 100),
      { id: 'invert', type: 'bool', label: msg('Invert colors'), default: false },
      ...output(),
    ],
    run: (file, o, ctx) => edit(file, o, ctx, (data, width, height) => ({ data: px.adjust(data, o), width, height })),
  }),

  image({
    id: 'image-grayscale', name: msg('Grayscale Image'),
    desc: msg('Make an image or animation gray, or pure black and white.'),
    tags: ['black and white', 'greyscale', 'monochrome', 'threshold'],
    opts: [
      { id: 'mode', type: 'select', label: msg('Style'), default: 'gray', choices: [['gray', msg('Grayscale')], ['bw', msg('Black and white')]] },
      range('level', msg('Black and white threshold'), 128, 1, 255),
      ...output(),
    ],
    run: (file, o, ctx) => edit(file, o, ctx, (data, width, height) => ({
      data: o.mode === 'bw' ? px.threshold(data, o.level) : px.adjust(data, { grayscale: 100 }), width, height,
    })),
  }),

  image({
    id: 'image-blur', name: msg('Blur Image'),
    desc: msg('Blur the whole picture or one rectangle. For hiding secrets, use solid redaction instead.'),
    tags: ['privacy', 'gaussian', 'soften', 'face'],
    opts: [range('radius', msg('Blur radius (px)'), 12, 1, 200), ...regionOptions, ...output()],
    run: (file, o, ctx) => edit(file, o, ctx, (data, width, height) => ({ data: px.blur(data, width, height, o.radius, o), width, height })),
  }),

  image({
    id: 'image-pixelate', name: msg('Pixelate Image'),
    desc: msg('Turn the picture, or one rectangle, into large blocks.'),
    tags: ['mosaic', 'censor', 'privacy', 'pixel art'],
    opts: [range('block', msg('Block size (px)'), 12, 2, 200), ...regionOptions, ...output()],
    run: (file, o, ctx) => edit(file, o, ctx, (data, width, height) => ({ data: px.pixelate(data, width, height, o.block, o), width, height })),
  }),

  image({
    id: 'image-redact', name: msg('Redact & Annotate Image'),
    desc: msg('Black out, outline, blur or pixelate rectangles. Solid fill is the safe way to hide text; applied to every frame.'),
    tags: ['censor', 'black bar', 'highlight', 'box', 'privacy', 'screenshot'],
    opts: [
      { id: 'areas', type: 'textarea', label: msg('Rectangles: x, y, width, height (one per line)'), default: '10, 10, 120, 40', help: msg('Add % to a number to measure relative to the image.') },
      {
        id: 'style', type: 'select', label: msg('Style'), default: 'fill',
        choices: [['fill', msg('Solid fill')], ['outline', msg('Outline')], ['pixelate', msg('Pixelate')], ['blur', msg('Blur')]],
      },
      { id: 'color', type: 'color', label: msg('Color'), default: '#000000' },
      int('thickness', msg('Outline thickness (px)'), 4, 1, 200),
      ...output(),
    ],
    run: (file, o, ctx) => edit(file, o, ctx, (data, width, height) => {
      const lines = o.areas.split('\n').map((l) => l.trim()).filter(Boolean);
      if (!lines.length || lines.length > 200) throw new ToolError(t('Enter between 1 and 200 rectangles.'));
      const color = px.parseColor(o.color, [0, 0, 0, 255]);
      let out = data;
      for (const line of lines) {
        const parts = line.split(/[,\s]+/).filter(Boolean);
        const values = parts.map((p, i) => {
          const n = parseFloat(p);
          return p.endsWith('%') ? (n / 100) * (i % 2 ? height : width) : n;
        });
        if (values.length !== 4 || !values.every(Number.isFinite) || values[2] <= 0 || values[3] <= 0) {
          throw new ToolError(t('"{line}" is not a rectangle. Write x, y, width, height.', { line: line.slice(0, 60) }));
        }
        const [x, y, w, h] = values;
        const box = px.clipRect(width, height, { x, y, width: w, height: h });
        if (!box.width || !box.height) throw new ToolError(t('That rectangle is outside the image ({width}×{height} px).', { width, height }));
        if (o.style === 'fill') out = px.fillRect(out, width, height, box, color);
        else if (o.style === 'outline') out = px.strokeRect(out, width, height, box, color, o.thickness);
        else if (o.style === 'pixelate') out = px.pixelate(out, width, height, Math.max(8, Math.min(box.width, box.height) / 4), box);
        else out = px.blur(out, width, height, Math.max(8, Math.min(box.width, box.height) / 3), box);
      }
      return { data: out, width, height };
    }),
  }),

  image({
    id: 'image-watermark', name: msg('Text Watermark'),
    desc: msg('Stamp text on an image or every frame of an animation, in one spot or tiled.'),
    tags: ['caption', 'copyright', 'label', 'meme', 'add text to gif'],
    live: false,
    opts: [
      { id: 'text', type: 'textarea', label: msg('Text'), default: '© 2026' },
      { id: 'position', type: 'select', label: msg('Position'), default: 'bottom-right', choices: [...POSITIONS, ['tile', msg('Tiled')]] },
      range('size', msg('Text size (% of width)'), 5, 1, 50),
      { id: 'color', type: 'color', label: msg('Color'), default: '#ffffff' },
      range('opacity', msg('Opacity %'), 60, 1, 100),
      range('angle', msg('Angle (degrees)'), 0, -90, 90),
      { id: 'font', type: 'select', label: msg('Font'), default: 'sans-serif', choices: [['sans-serif', msg('Sans serif')], ['serif', msg('Serif')], ['monospace', msg('Monospace')]] },
      { id: 'shadow', type: 'bool', label: msg('Add a shadow'), default: true },
      ...output(),
    ],
    async run(file, o, ctx) {
      const text = o.text.slice(0, 500);
      if (!text.trim()) throw new ToolError(t('Enter the watermark text.'));
      const anim = await loadImage(file, ctx);
      const { width, height } = anim;
      const color = px.parseColor(o.color, [255, 255, 255, 255]);
      const layer = paintLayer(width, height, (c) => {
        const size = Math.max(6, Math.round((width * o.size) / 100));
        const lines = text.split('\n');
        c.font = `600 ${size}px ${o.font}`;
        c.textBaseline = 'middle';
        c.textAlign = 'center';
        c.fillStyle = `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${color[3] / 255})`;
        if (o.shadow) {
          c.shadowColor = 'rgba(0, 0, 0, 0.6)';
          c.shadowBlur = size / 8;
          c.shadowOffsetY = size / 20;
        }
        const w = Math.ceil(Math.max(...lines.map((l) => c.measureText(l).width)));
        const h = Math.ceil(lines.length * size * 1.25);
        const draw = (cx, cy) => {
          c.save();
          c.translate(cx, cy);
          c.rotate((o.angle * Math.PI) / 180);
          lines.forEach((line, i) => c.fillText(line, 0, (i - (lines.length - 1) / 2) * size * 1.25));
          c.restore();
        };
        if (o.position === 'tile') {
          const stepX = Math.max(w + size * 2, 24);
          const stepY = Math.max(h + size * 2, 24);
          for (let row = 0, y = stepY / 2; y < height + stepY; row++, y += stepY) {
            for (let x = row % 2 ? 0 : stepX / 2; x < width + stepX; x += stepX) draw(x, y);
          }
        } else {
          const spot = place(o.position, width, height, w, h, Math.round(size * 0.6));
          draw(spot.x + w / 2, spot.y + h / 2);
        }
      });
      const marked = await mapFrames(anim, (data) => ({
        data: px.composite({ data: data.slice(), width, height }, layer, 0, 0, o.opacity / 100).data, width, height,
      }), ctx);
      return saveImage(file, marked, o, ctx);
    },
  }),

  image({
    id: 'image-watermark-logo', name: msg('Logo Watermark'),
    desc: msg('Place a logo or sticker on an image or on every frame of an animation.'),
    tags: ['overlay', 'brand', 'stamp', 'composite'],
    opts: [
      { id: 'logo', type: 'file', label: msg('Logo image') },
      { id: 'position', type: 'select', label: msg('Position'), default: 'bottom-right', choices: [...POSITIONS, ['tile', msg('Tiled')]] },
      range('size', msg('Logo width (% of image width)'), 20, 1, 100),
      range('opacity', msg('Opacity %'), 80, 1, 100),
      int('margin', msg('Margin (px)'), 16, 0, 2000),
      ...output(),
    ],
    async run(file, o, ctx) {
      if (!o.logo) throw new ToolError(t('Choose a logo image first.'));
      const [anim, logo] = [await loadImage(file, ctx), await loadImage(o.logo, ctx)];
      const w = Math.max(1, Math.round((anim.width * o.size) / 100));
      const h = Math.max(1, Math.round((logo.height * w) / logo.width));
      const mark = px.resize(logo.frames[0].data, logo.width, logo.height, w, h);
      const layer = px.newImage(anim.width, anim.height);
      if (o.position === 'tile') {
        const stepX = Math.max(8, w + o.margin);
        const stepY = Math.max(8, h + o.margin);
        for (let y = o.margin; y < anim.height; y += stepY) for (let x = o.margin; x < anim.width; x += stepX) px.composite(layer, mark, x, y);
      } else {
        const spot = place(o.position, anim.width, anim.height, w, h, o.margin);
        px.composite(layer, mark, spot.x, spot.y);
      }
      const marked = await mapFrames(anim, (data, width, height) => ({
        data: px.composite({ data: data.slice(), width, height }, layer, 0, 0, o.opacity / 100).data, width, height,
      }), ctx);
      return saveImage(file, marked, o, ctx);
    },
  }),

  image({
    id: 'image-round-corners', name: msg('Round Image Corners'),
    desc: msg('Round the corners or cut a circle, with smooth transparent edges.'),
    tags: ['circle', 'avatar', 'profile picture', 'rounded', 'mask'],
    opts: [
      { id: 'shape', type: 'select', label: msg('Shape'), default: 'rounded', choices: [['rounded', msg('Rounded corners')], ['circle', msg('Circle')], ['ellipse', msg('Ellipse')]] },
      range('radius', msg('Corner radius (% of the short side)'), 12, 1, 50),
      ...output('png'),
    ],
    run: (file, o, ctx) => edit(file, o, ctx, (data, w, h) => {
      if (o.shape === 'ellipse') return { data: px.ellipseMask(data, w, h), width: w, height: h };
      if (o.shape === 'circle') {
        const side = Math.min(w, h);
        const square = px.crop(data, w, h, Math.floor((w - side) / 2), Math.floor((h - side) / 2), side, side);
        return { data: px.ellipseMask(square.data, side, side), width: side, height: side };
      }
      return { data: px.roundCorners(data, w, h, (Math.min(w, h) * o.radius) / 100), width: w, height: h };
    }),
  }),

  image({
    id: 'image-pad', name: msg('Add Padding & Background'),
    desc: msg('Add a border or padding, fit to an aspect ratio, or fill transparent areas with a color.'),
    tags: ['border', 'frame', 'canvas size', 'background color', 'letterbox'],
    opts: [
      int('padding', msg('Padding (px)'), 40, 0, 4000),
      aspectOption(msg('Extend to aspect ratio'), msg('Keep the shape')),
      { id: 'fill', type: 'color', label: msg('Fill color'), default: '#ffffff' },
      ...output(),
    ],
    run: (file, o, ctx) => edit(file, o, ctx, (data, w, h) => {
      let width = w + o.padding * 2;
      let height = h + o.padding * 2;
      if (o.aspect !== 'none') {
        const [a, b] = o.aspect.split(':').map(Number);
        if (width / height < a / b) width = Math.round((height * a) / b);
        else height = Math.round((width * b) / a);
      }
      const left = Math.floor((width - w) / 2);
      const top = Math.floor((height - h) / 2);
      return px.pad(data, w, h, { left, top, right: width - w - left, bottom: height - h - top }, px.parseColor(o.fill));
    }),
  }),

  image({
    id: 'image-remove-background', name: msg('Remove Solid Background'),
    desc: msg('Make a plain background transparent by its color. Best for logos, icons and screenshots, not photos.'),
    tags: ['transparent', 'chroma key', 'green screen', 'white background', 'color key'],
    opts: [
      { id: 'color', type: 'color', label: msg('Background color (empty = top-left pixel)'), default: '' },
      range('tolerance', msg('Color tolerance'), 10, 0, 100),
      range('soft', msg('Soft edge'), 5, 0, 50),
      { id: 'mode', type: 'select', label: msg('Remove'), default: 'edges', choices: [['edges', msg('Only areas touching the edges')], ['all', msg('Everywhere in the image')]] },
      ...output('png'),
    ],
    run: (file, o, ctx) => {
      const color = o.color.trim() ? px.parseColor(o.color) : null;
      let key = color;
      return edit(file, o, ctx, (data, width, height) => {
        key ||= [data[0], data[1], data[2]];
        return { data: px.removeColor(data, width, height, { ...o, color: key }), width, height };
      });
    },
  }),

  image({
    id: 'image-merge', name: msg('Merge Images'), in: 'files',
    desc: msg('Join images side by side or stacked. If any are animated, the result is animated too.'),
    tags: ['combine', 'stitch', 'append', 'side by side', 'concatenate'],
    opts: [
      { id: 'direction', type: 'select', label: msg('Direction'), default: 'row', choices: [['row', msg('Side by side')], ['column', msg('Stacked')]] },
      int('gap', msg('Gap (px)'), 0, 0, 2000),
      { id: 'match', type: 'bool', label: msg('Resize to a matching height or width'), default: true },
      { id: 'fill', type: 'color', label: msg('Fill color'), default: 'transparent' },
      ...output('png'),
    ],
    async run(files, o, ctx) {
      if (files.length < 2) throw new ToolError(t('Add at least two images.'));
      const anims = await loadAll(files, ctx);
      const row = o.direction === 'row';
      const target = Math.min(...anims.map((a) => (row ? a.height : a.width)));
      const sizes = anims.map((a) => {
        if (!o.match) return { width: a.width, height: a.height };
        const scale = target / (row ? a.height : a.width);
        return { width: Math.max(1, Math.round(a.width * scale)), height: Math.max(1, Math.round(a.height * scale)) };
      });
      const across = Math.max(...sizes.map((s) => (row ? s.height : s.width)));
      let along = 0;
      const layout = sizes.map((s) => {
        const spot = row
          ? { x: along, y: Math.floor((across - s.height) / 2), ...s, fit: 'stretch' }
          : { x: Math.floor((across - s.width) / 2), y: along, ...s, fit: 'stretch' };
        along += (row ? s.width : s.height) + o.gap;
        return spot;
      });
      along -= o.gap;
      const merged = await arrange(anims, layout, row ? along : across, row ? across : along, px.parseColor(o.fill), ctx);
      return saveImage({ name: `merged-${files[0].name}` }, merged, o, ctx);
    },
  }),

  image({
    id: 'image-grid', name: msg('Image Collage Grid'), in: 'files',
    desc: msg('Arrange images in a grid collage. Animated inputs keep playing in their cells.'),
    tags: ['collage', 'montage', 'contact sheet', 'tile'],
    opts: [
      int('columns', msg('Columns'), 3, 1, 20),
      int('cell', msg('Cell width (px)'), 400, 16, 4000),
      aspectOption(msg('Cell shape'), msg('Square')),
      { id: 'fit', type: 'select', label: msg('Fit'), default: 'cover', choices: [['cover', msg('Fill and crop')], ['contain', msg('Fit inside')]] },
      int('gap', msg('Gap (px)'), 12, 0, 500),
      { id: 'fill', type: 'color', label: msg('Fill color'), default: '#ffffff' },
      ...output('png'),
    ],
    async run(files, o, ctx) {
      if (files.length > 100) throw new ToolError(t('Use at most {limit} images.', { limit: 100 }));
      const anims = await loadAll(files, ctx);
      const columns = Math.min(o.columns, anims.length);
      const rows = Math.ceil(anims.length / columns);
      const [a, b] = o.aspect === 'none' ? [1, 1] : o.aspect.split(':').map(Number);
      const cellHeight = Math.max(1, Math.round((o.cell * b) / a));
      const layout = anims.map((_, i) => ({
        x: o.gap + (i % columns) * (o.cell + o.gap), y: o.gap + Math.floor(i / columns) * (cellHeight + o.gap),
        width: o.cell, height: cellHeight, fit: o.fit,
      }));
      const merged = await arrange(anims, layout, o.gap + columns * (o.cell + o.gap), o.gap + rows * (cellHeight + o.gap), px.parseColor(o.fill), ctx);
      return saveImage({ name: 'collage' }, merged, o, ctx);
    },
  }),

  image({
    id: 'image-split', name: msg('Split Image into Tiles'),
    desc: msg('Cut an image into a grid of pieces, for carousels or sliced layouts. Animated tiles stay in sync.'),
    tags: ['slice', 'tiles', 'carousel', 'puzzle', 'instagram grid'],
    live: false,
    opts: [int('columns', msg('Columns'), 3, 1, 20), int('rows', msg('Rows'), 1, 1, 20), ...output()],
    async run(file, o, ctx) {
      const anim = await loadImage(file, ctx);
      if (o.columns * o.rows < 2) throw new ToolError(t('Choose at least two tiles.'));
      if (o.columns > anim.width || o.rows > anim.height) throw new ToolError(t('There are more tiles than pixels.'));
      const out = [];
      for (let row = 0; row < o.rows; row++) {
        for (let col = 0; col < o.columns; col++) {
          const x = Math.round((col * anim.width) / o.columns);
          const y = Math.round((row * anim.height) / o.rows);
          const width = Math.round(((col + 1) * anim.width) / o.columns) - x;
          const height = Math.round(((row + 1) * anim.height) / o.rows) - y;
          const tile = await mapFrames(anim, (data, w, h) => px.crop(data, w, h, x, y, width, height), ctx);
          out.push(...[await saveImage({ name: `${baseName(file.name)}-r${row + 1}-c${col + 1}` }, tile, o, ctx)].flat());
          if (out.length > 1000) throw new ToolError(t('That would make too many files.'));
        }
      }
      return out;
    },
  }),

  image({
    id: 'sprite-sheet', name: msg('Sprite Sheet Maker'), in: 'files',
    desc: msg('Pack images, or the frames of an animation, into one sprite sheet with matching CSS and JSON.'),
    tags: ['sprites', 'css sprites', 'game', 'atlas', 'gif to sprite sheet'],
    opts: [
      int('columns', msg('Columns (0 = automatic)'), 0, 0, 100),
      int('gap', msg('Gap (px)'), 0, 0, 200),
      { id: 'prefix', type: 'text', label: msg('CSS class prefix'), default: 'sprite' },
    ],
    async run(files, o, ctx) {
      const anims = await loadAll(files, ctx);
      const cells = anims.flatMap((a, n) => a.frames.map((f, i) => ({
        data: f.data, width: a.width, height: a.height, delay: f.delay,
        name: `${baseName(files[n].name)}${a.frames.length > 1 ? `-${i + 1}` : ''}`,
      })));
      if (cells.length > MAX_FRAMES) throw new ToolError(t('Too many frames (the limit is {limit}).', { limit: MAX_FRAMES }));
      const cw = Math.max(...cells.map((c) => c.width));
      const ch = Math.max(...cells.map((c) => c.height));
      const columns = Math.min(cells.length, o.columns || Math.ceil(Math.sqrt(cells.length)));
      const rows = Math.ceil(cells.length / columns);
      const sheet = px.newImage(columns * (cw + o.gap) - o.gap, rows * (ch + o.gap) - o.gap);
      const prefix = o.prefix.replace(/[^\w-]/g, '').replace(/^(?=\d|$)/, 's') || 'sprite';
      const used = new Set();
      const list = cells.map((cell, i) => {
        const x = (i % columns) * (cw + o.gap);
        const y = Math.floor(i / columns) * (ch + o.gap);
        px.blit(sheet, cell, x, y);
        let slug = cell.name.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '') || String(i + 1);
        for (let n = 2; used.has(slug); n++) slug = `${slug.replace(/-\d+$/, '')}-${n}`;
        used.add(slug);
        return { name: slug, x, y, width: cell.width, height: cell.height, delay: cell.delay };
      });
      const png = await encodeImage(makeAnim(sheet.width, sheet.height, [{ data: sheet.data, delay: 0 }]), 'png', {}, ctx);
      const css = [`.${prefix} { display: inline-block; background: url('sprite.png') no-repeat; }`,
        ...list.map((s) => `.${prefix}-${s.name} { width: ${s.width}px; height: ${s.height}px; background-position: ${-s.x}px ${-s.y}px; }`)].join('\n');
      return [
        makeFile('sprite.png', png),
        makeFile('sprite.css', `${css}\n`),
        makeFile('sprite.json', `${JSON.stringify({ width: sheet.width, height: sheet.height, sprites: list }, null, 2)}\n`),
      ];
    },
  }),

  image({
    id: 'social-image-resize', name: msg('Social Media Image Resizer'),
    desc: msg('Resize to the recommended size for posts, stories, covers and thumbnails. Animations stay animated.'),
    tags: ['instagram', 'facebook', 'linkedin', 'youtube thumbnail', 'twitter header', 'og image', 'story size'],
    opts: [
      { id: 'preset', type: 'select', label: msg('Size'), default: 'instagram-square', choices: Object.entries(SOCIAL).map(([id, [label]]) => [id, label]) },
      { id: 'fit', type: 'select', label: msg('Fit'), default: 'cover', choices: [['cover', msg('Fill and crop')], ['pad', msg('Fit and pad')], ['blur', msg('Fit over a blurred copy')]] },
      { id: 'fill', type: 'color', label: msg('Fill color'), default: '#ffffff' },
      ...output(),
    ],
    async run(file, o, ctx) {
      const [, width, height] = SOCIAL[o.preset];
      const result = await edit(file, o, ctx, (data, w, h) => {
        if (o.fit !== 'blur') return px.resizeFit(data, w, h, { width, height, fit: o.fit }, 'lanczos', px.parseColor(o.fill));
        // Blur a small copy: far quicker, and the softness hides the difference.
        const small = px.resizeFit(data, w, h, { width: Math.ceil(width / 8), height: Math.ceil(height / 8), fit: 'cover' }, 'bilinear');
        const back = px.resize(px.blur(small.data, small.width, small.height, 6), small.width, small.height, width, height, 'bilinear');
        const front = px.resizeFit(data, w, h, { width, height, fit: 'contain' }, 'lanczos');
        px.composite(back, front, Math.floor((width - front.width) / 2), Math.floor((height - front.height) / 2));
        return back;
      });
      const rename = (f) => ({ ...f, name: f.name.replace(/(\.[^.]+)$/, `-${o.preset}$1`) });
      return Array.isArray(result) ? result.map(rename) : rename(result);
    },
  }),

  image({
    id: 'favicon-generator', name: msg('Favicon & App Icon Generator'),
    desc: msg('Make favicon.ico, PNG icons, an Apple touch icon, a web manifest and the HTML snippet from one image.'),
    tags: ['favicon', 'ico', 'app icon', 'pwa', 'apple-touch-icon', 'manifest', 'maskable'],
    accept: 'image/*,.svg', live: false,
    opts: [
      { id: 'appName', type: 'text', label: msg('App name'), default: 'My App' },
      { id: 'fit', type: 'select', label: msg('Non-square images'), default: 'contain', choices: [['contain', msg('Fit inside')], ['cover', msg('Fill and crop')]] },
      { id: 'fill', type: 'color', label: msg('Background for Apple and maskable icons'), default: '#ffffff' },
      range('padding', msg('Maskable icon padding %'), 12, 0, 30),
      int('frame', msg('Frame to use from an animation'), 1, 1, MAX_FRAMES),
      { id: 'path', type: 'text', label: msg('Icon folder on your site'), default: '/' },
    ],
    async run(file, o, ctx) {
      const kind = kindOf(file);
      const svg = kind?.ext === 'svg' ? fileToText(file) : null;
      // Icons are still pictures; for an animation the chosen frame is used, as the option says.
      const anim = await loadImage(file, ctx, { firstOnly: true, svgSize: svg ? { width: 1024 } : undefined });
      const source = pickFrame(anim, o.frame);
      const fill = px.parseColor(o.fill, [255, 255, 255, 255]);
      const icon = (size, { background, inset = 0 } = {}) => {
        const inner = Math.max(1, Math.round(size * (1 - inset * 2)));
        const art = px.resizeFit(source, anim.width, anim.height, { width: inner, height: inner, fit: o.fit === 'cover' ? 'cover' : 'contain' }, 'lanczos');
        const canvas = px.newImage(size, size, background);
        return px.composite(canvas, art, Math.floor((size - art.width) / 2), Math.floor((size - art.height) / 2));
      };
      const png = async (img) => encodeImage(makeAnim(img.width, img.height, [{ data: img.data, delay: 0 }]), 'png', {}, ctx);
      const files = [];
      const small = {};
      for (const size of [16, 32, 48]) small[size] = await png(icon(size));
      files.push(makeFile('favicon.ico', buildIco([16, 32, 48].map((size) => ({ size, png: small[size] })))));
      files.push(makeFile('favicon-16x16.png', small[16]), makeFile('favicon-32x32.png', small[32]));
      await tick(ctx, 0.5);
      files.push(makeFile('apple-touch-icon.png', await png(icon(180, { background: [...fill.slice(0, 3), 255], inset: 0.06 }))));
      files.push(makeFile('icon-192.png', await png(icon(192))), makeFile('icon-512.png', await png(icon(512))));
      files.push(makeFile('icon-maskable-512.png', await png(icon(512, { background: [...fill.slice(0, 3), 255], inset: o.padding / 100 }))));
      if (svg) files.push(makeFile('favicon.svg', svg));
      const base = `${o.path.replace(/["<>\s]/g, '').replace(/\/*$/, '')}/`;
      const name = o.appName.slice(0, 100) || 'App';
      files.push(makeFile('site.webmanifest', `${JSON.stringify({
        name, short_name: name.slice(0, 12), display: 'standalone', background_color: px.toHex(fill), theme_color: px.toHex(fill),
        icons: [
          { src: `${base}icon-192.png`, sizes: '192x192', type: 'image/png' },
          { src: `${base}icon-512.png`, sizes: '512x512', type: 'image/png' },
          { src: `${base}icon-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      }, null, 2)}\n`, 'application/manifest+json'));
      files.push(makeFile('favicon.html', [
        `<link rel="icon" href="${base}favicon.ico" sizes="48x48">`,
        ...(svg ? [`<link rel="icon" href="${base}favicon.svg" type="image/svg+xml">`] : []),
        `<link rel="icon" type="image/png" sizes="32x32" href="${base}favicon-32x32.png">`,
        `<link rel="icon" type="image/png" sizes="16x16" href="${base}favicon-16x16.png">`,
        `<link rel="apple-touch-icon" href="${base}apple-touch-icon.png">`,
        `<link rel="manifest" href="${base}site.webmanifest">`, '',
      ].join('\n')));
      return files;
    },
  }),

  image({
    id: 'image-to-ico', name: msg('Image to ICO'),
    desc: msg('Make a Windows or website .ico file holding one or several sizes.'),
    tags: ['icon', 'windows icon', 'png to ico'],
    accept: 'image/*,.svg',
    opts: [
      {
        id: 'sizes', type: 'select', label: msg('Sizes'), default: 'favicon',
        choices: [['favicon', '16, 32, 48'], ['windows', '16, 24, 32, 48, 64, 128, 256'], ['32', '32'], ['64', '64'], ['256', '256']],
      },
      int('frame', msg('Frame to use from an animation'), 1, 1, MAX_FRAMES),
    ],
    async run(file, o, ctx) {
      const anim = await loadImage(file, ctx, { firstOnly: true });
      const source = pickFrame(anim, o.frame);
      const sizes = { favicon: [16, 32, 48], windows: [16, 24, 32, 48, 64, 128, 256] }[o.sizes] || [Number(o.sizes)];
      const entries = [];
      for (const size of sizes) {
        const art = px.resizeFit(source, anim.width, anim.height, { width: size, height: size, fit: 'pad' }, 'lanczos');
        entries.push({ size, png: await encodeImage(makeAnim(size, size, [{ data: art.data, delay: 0 }]), 'png', {}, ctx) });
      }
      return makeFile(`${baseName(file.name)}.ico`, buildIco(entries));
    },
  }),

  image({
    id: 'image-metadata', name: msg('Image Metadata Viewer'),
    desc: msg('Read EXIF, GPS location, camera, IPTC and XMP data hidden inside a photo.'),
    tags: ['exif', 'gps', 'camera', 'iptc', 'xmp', 'location', 'photo data'],
    opts: [{ id: 'json', type: 'bool', label: msg('Output as JSON'), default: false }],
    async run(file, o) {
      const m = await import('exifr');
      const exifr = m.default || m;
      let data;
      try {
        data = await exifr.parse(file.bytes, { tiff: true, exif: true, gps: true, xmp: true, iptc: true, icc: true, jfif: true, ihdr: true, interop: true, translateValues: true, mergeOutput: true });
      } catch (error) {
        if (!/unknown file format/i.test(error.message)) throw new ToolError(t('The metadata could not be read: {error}', { error: error.message.slice(0, 200) }));
      }
      const entries = Object.entries(data || {});
      if (o.json) return JSON.stringify(data || {}, jsonSafe, 2);
      if (!entries.length) return t('No metadata was found.');
      return entries.map(([key, value]) => `${key}: ${describeValue(value)}`).join('\n');
    },
    view(el, out, o, helpers) {
      if (/"?latitude"?:/.test(out)) el.append(helpers.h('div.status.error', t('This photo contains a GPS location. Use Remove Image Metadata before sharing it.')));
    },
  }),

  image({
    id: 'image-strip-metadata', name: msg('Remove Image Metadata'),
    desc: msg('Delete location, camera details and comments from JPEG, PNG, WebP and GIF without re-encoding the picture.'),
    tags: ['exif remover', 'strip exif', 'gps remove', 'privacy', 'clean photo'],
    opts: [{ id: 'keepProfile', type: 'bool', label: msg('Keep the color profile'), default: true }],
    run(file, o) {
      const kind = kindOf(file);
      const strip = kind && STRIPPERS[kind.ext];
      if (!strip) throw new ToolError(t('Metadata can be removed from JPEG, PNG, WebP and GIF files. Convert other formats first.'));
      return makeFile(file.name, strip(file.bytes, { keepIcc: o.keepProfile }), kind.mime);
    },
    view(el, out, o, helpers) {
      note(el, helpers, t('The picture data is unchanged. A photo’s rotation setting is kept so it still shows upright.'));
    },
  }),

  image({
    id: 'image-info', name: msg('Image Info'),
    desc: msg('See format, size, dimensions, transparency, frame count, timing and loop count.'),
    tags: ['dimensions', 'resolution', 'frames', 'fps', 'animated check'],
    accept: 'image/*,.svg',
    async run(file, o, ctx) {
      const kind = kindOf(file);
      const anim = await loadImage(file, ctx, { firstOnly: true });
      const lines = [
        `${t('Name')}: ${file.name}`,
        `${t('Format')}: ${t(kind.label)}`,
        `${t('File size')}: ${formatBytes(file.bytes.length)} (${file.bytes.length} B)`,
        `${t('Dimensions')}: ${anim.width}×${anim.height} px`,
        `${t('Megapixels')}: ${((anim.width * anim.height) / 1e6).toFixed(2)}`,
        `${t('Transparency')}: ${anim.frames.some((f) => px.hasAlpha(f.data)) ? t('Yes') : t('No')}`,
      ];
      if (kind.ext === 'jpg') lines.push(`${t('EXIF orientation')}: ${jpegOrientation(file.bytes)}`);
      if (kind.ext === 'webp') lines.push(`${t('Lossless')}: ${parseWebp(file.bytes).lossless ? t('Yes') : t('No')}`);
      if (kind.ext === 'avif' && String.fromCharCode(...file.bytes.subarray(8, 12)) === 'avis') {
        lines.push(`${t('Animated')}: ${t('Yes')}`);
      } else if (kind.ext === 'svg') {
        lines.push(`${t('Animated')}: ${isAnimatedSvg(fileToText(file)) ? t('Yes') : t('No')}`);
      } else lines.push(`${t('Animated')}: ${isAnimated(anim) ? t('Yes') : t('No')}`);
      if (isAnimated(anim)) {
        const total = duration(anim);
        lines.push(
          `${t('Frames')}: ${anim.frames.length}`,
          `${t('Duration')}: ${(total / 1000).toFixed(2)} s`,
          `${t('Average frames per second')}: ${((anim.frames.length * 1000) / total).toFixed(1)}`,
          `${t('Frame delays (ms)')}: ${anim.frames.slice(0, 100).map((f) => f.delay).join(', ')}${anim.frames.length > 100 ? ', …' : ''}`,
          `${t('Plays')}: ${anim.loop === 0 ? t('Forever') : anim.loop}`,
        );
      }
      return lines.join('\n');
    },
  }),

  image({
    id: 'image-palette', name: msg('Image Color Palette'),
    desc: msg('Pull the main colors out of an image as hex, RGB, CSS variables or JSON.'),
    tags: ['dominant color', 'color picker', 'swatches', 'extract colors', 'theme'],
    accept: 'image/*,.svg',
    opts: [
      int('count', msg('Number of colors'), 6, 1, 32),
      { id: 'format', type: 'select', label: msg('Output format'), default: 'hex', choices: [['hex', 'HEX'], ['rgb', 'RGB'], ['css', msg('CSS variables')], ['json', 'JSON']] },
      { id: 'share', type: 'bool', label: msg('Show how much of the image each color covers'), default: false },
    ],
    async run(file, o, ctx) {
      const anim = await loadImage(file, ctx, { firstOnly: true });
      const colors = px.extractPalette(anim.frames.map((f) => f.data), o.count);
      if (!colors.length) throw new ToolError(t('The image is completely transparent.'));
      const percent = (c) => `${(c.share * 100).toFixed(1)}%`;
      if (o.format === 'json') return JSON.stringify(colors.map((c) => (o.share ? { hex: c.hex, rgb: c.rgb, share: Number(c.share.toFixed(4)) } : c.hex)), null, 2);
      if (o.format === 'css') return `:root {\n${colors.map((c, i) => `  --color-${i + 1}: ${c.hex};${o.share ? ` /* ${percent(c)} */` : ''}`).join('\n')}\n}`;
      return colors.map((c) => `${o.format === 'rgb' ? `rgb(${c.rgb.join(', ')})` : c.hex}${o.share ? ` ${percent(c)}` : ''}`).join('\n');
    },
    view(el, out, o, helpers) {
      const found = [...out.matchAll(/#[0-9a-f]{6}|rgb\((\d+), (\d+), (\d+)\)/g)].map((m) => (m[1] ? px.toHex([+m[1], +m[2], +m[3]]) : m[0]));
      if (!found.length) return;
      el.append(helpers.h('div.swatches', found.map((hex) => {
        const swatch = helpers.h('button.swatch', { type: 'button', onclick: () => helpers.copy(hex) }, helpers.h('span', hex));
        swatch.style.setProperty('background', hex);
        return swatch;
      })));
    },
  }),

  {
    id: 'placeholder-png', name: msg('Placeholder Image Generator'), cat: 'image', in: 'none', browser: true,
    desc: msg('Create a placeholder PNG, JPEG or WebP at any size with a label.'),
    tags: ['dummy image', 'mockup', 'filler', 'lorem'],
    opts: [
      int('width', msg('Width (px)'), 800, 1, 8000),
      int('height', msg('Height (px)'), 600, 1, 8000),
      { id: 'fill', type: 'color', label: msg('Fill color'), default: '#cccccc' },
      { id: 'color', type: 'color', label: msg('Text color'), default: '#555555' },
      { id: 'text', type: 'text', label: msg('Label (empty = size)'), default: '' },
      { id: 'format', type: 'select', label: msg('Output format'), default: 'png', choices: [['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WebP']] },
    ],
    async run(_, o, ctx) {
      const { width, height } = o;
      checkSize(width, height);
      const css = (c) => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${c[3] / 255})`;
      const text = o.text.slice(0, 200) || `${width} × ${height}`;
      const layer = paintLayer(width, height, (c) => {
        c.fillStyle = css(px.parseColor(o.fill, [204, 204, 204, 255]));
        c.fillRect(0, 0, width, height);
        let size = Math.max(8, Math.floor(Math.min(width, height) / 6));
        c.font = `600 ${size}px sans-serif`;
        const measured = c.measureText(text).width;
        if (measured > width * 0.9) size = Math.max(6, Math.floor((size * width * 0.9) / measured));
        c.font = `600 ${size}px sans-serif`;
        c.fillStyle = css(px.parseColor(o.color, [85, 85, 85, 255]));
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(text, width / 2, height / 2);
      });
      const anim = makeAnim(width, height, [{ data: layer.data, delay: 0 }]);
      const format = resolveFormat(o.format, anim);
      return makeFile(`placeholder-${width}x${height}.${format === 'jpeg' ? 'jpg' : format}`, await encodeImage(anim, format, { quality: 90 }, ctx));
    },
  },

  animTool({
    id: 'gif-optimize', name: msg('Optimize GIF'),
    desc: msg('Shrink animated GIFs with frame differencing, fewer colors and lossy compression. Never returns a bigger file.'),
    tags: ['compress gif', 'reduce gif size', 'lossy gif', 'smaller animation'],
    accept: 'image/gif',
    opts: [
      range('lossy', msg('Lossy compression (0 = off)'), 5, 0, 30),
      int('colors', msg('Maximum colors'), 256, 2, 256),
      int('dropEvery', msg('Drop every Nth frame (0 = keep all)'), 0, 0, 100),
      range('scale', msg('Scale %'), 100, 5, 100),
      { id: 'sharedPalette', type: 'bool', label: msg('One palette for all frames'), default: false },
      { id: 'dither', type: 'bool', label: msg('Dither when reducing colors (GIF)'), default: false },
    ],
    async run(file, o, ctx) {
      if (kindOf(file)?.ext !== 'gif') throw new ToolError(t('That is not a GIF. Use Optimize Image for other formats.'));
      let anim = await loadImage(file, ctx);
      if (o.dropEvery >= 2 && anim.frames.length > 2) {
        const frames = [];
        anim.frames.forEach((f, i) => {
          if ((i + 1) % o.dropEvery === 0 && frames.length) frames.at(-1).delay += f.delay;
          else frames.push({ ...f });
        });
        anim = { ...anim, frames };
      }
      if (o.scale < 100) {
        anim = await mapFrames(anim, (data, w, h) => px.resize(data, w, h,
          Math.max(1, Math.round((w * o.scale) / 100)), Math.max(1, Math.round((h * o.scale) / 100))), ctx);
      }
      const candidates = [(await encodeGif(anim, o, ctx)).bytes];
      // The cheapest wins are only valid when nothing about the picture was meant to change.
      if (o.dropEvery < 2 && o.scale === 100 && o.colors === 256 && !o.dither) candidates.push(STRIPPERS.gif(file.bytes));
      const best = candidates.sort((a, b) => a.length - b.length)[0];
      return best.length < file.bytes.length ? makeFile(file.name, best, 'image/gif') : { ...file, unchanged: true };
    },
    view(el, out, o, helpers) {
      if ([out].flat().some((f) => f.unchanged)) {
        note(el, helpers, t('Blade could not make this smaller, so you get your original file back, unchanged.'));
      }
    },
  }),

  animTool({
    id: 'gif-to-frames', name: msg('GIF to Frames'),
    desc: msg('Split an animated GIF, APNG or WebP into one image per frame, exactly as it appears on screen.'),
    tags: ['extract frames', 'split gif', 'explode', 'apng frames', 'webp frames'],
    opts: [
      { id: 'format', type: 'select', label: msg('Output format'), default: 'png', choices: [['png', 'PNG'], ['webp', 'WebP'], ['jpeg', 'JPEG']] },
      int('first', msg('First frame'), 1, 1, MAX_FRAMES),
      int('last', msg('Last frame (0 = end)'), 0, 0, MAX_FRAMES),
      int('step', msg('Take every Nth frame'), 1, 1, MAX_FRAMES),
      { id: 'timing', type: 'bool', label: msg('Put each frame’s delay in its file name'), default: true },
      backgroundOption,
    ],
    async run(file, o, ctx) {
      const anim = await loadImage(file, ctx);
      if (!isAnimated(anim)) throw new ToolError(t('"{name}" is not animated.', { name: file.name }));
      const last = o.last || anim.frames.length;
      const digits = Math.max(3, String(anim.frames.length).length);
      const ext = o.format === 'jpeg' ? 'jpg' : o.format;
      const out = [];
      for (let i = o.first - 1; i < Math.min(last, anim.frames.length); i += o.step) {
        await tick(ctx, 0.3 + (i / anim.frames.length) * 0.69);
        const bytes = await encodeImage(frameFile(anim, i), o.format, { lossless: true, quality: 92, background: o.background, fast: anim.frames.length > 60 }, ctx);
        const delay = o.timing ? `-${anim.frames[i].delay}ms` : '';
        out.push(makeFile(`${baseName(file.name)}-${String(i + 1).padStart(digits, '0')}${delay}.${ext}`, bytes));
      }
      if (!out.length) throw new ToolError(t('No frames are in that range. The animation has {count}.', { count: anim.frames.length }));
      return out;
    },
  }),

  image({
    id: 'frames-to-animation', name: msg('Frames to Animation'), in: 'files', live: false,
    desc: msg('Build an animated GIF, APNG or WebP from a set of images, with your own timing and loop.'),
    tags: ['gif maker', 'make gif', 'images to gif', 'png to apng', 'animated webp maker', 'slideshow'],
    opts: [
      { id: 'format', type: 'select', label: msg('Output format'), default: 'gif', choices: [['gif', 'GIF'], ['png', 'APNG'], ['webp', 'WebP']] },
      int('delay', msg('Delay per frame in ms (0 = from file names, else 100)'), 0, 0, 60000),
      int('loop', msg('Times to play (0 = forever)'), 0, 0, 65535),
      { id: 'sort', type: 'bool', label: msg('Sort by file name'), default: true },
      { id: 'fit', type: 'select', label: msg('Images of another size'), default: 'contain', choices: [['contain', msg('Fit inside')], ['cover', msg('Fill and crop')], ['stretch', msg('Stretch')]] },
      int('width', msg('Width in px (0 = automatic)'), 0, 0, 4000),
      { id: 'fill', type: 'color', label: msg('Fill color'), default: 'transparent' },
      range('quality', msg('WebP quality'), 85, 1, 100),
      { id: 'lossless', type: 'bool', label: msg('Lossless WebP'), default: false },
      int('colors', msg('Maximum colors'), 256, 2, 256),
      { id: 'dither', type: 'bool', label: msg('Dither when reducing colors (GIF)'), default: false },
    ],
    async run(files, o, ctx) {
      const ordered = o.sort ? naturalSort(files) : files;
      const anims = await loadAll(ordered, ctx);
      const total = anims.reduce((n, a) => n + a.frames.length, 0);
      if (total < 2) throw new ToolError(t('Add at least two images.'));
      const width = o.width || anims[0].width;
      const height = Math.max(1, Math.round((anims[0].height * width) / anims[0].width));
      checkSize(width, height, total);
      const background = px.parseColor(o.fill);
      const frames = [];
      for (let n = 0; n < anims.length; n++) {
        const anim = anims[n];
        const named = /-(\d{1,6})ms\.[^.]+$/.exec(ordered[n].name);
        for (const frame of anim.frames) {
          await tick(ctx, 0.3 + (frames.length / total) * 0.2);
          const art = px.resizeFit(frame.data, anim.width, anim.height, { width, height, fit: o.fit === 'contain' ? 'pad' : o.fit }, 'lanczos', [0, 0, 0, 0]);
          const data = background[3] ? px.composite(px.newImage(width, height, background), art, 0, 0).data : art.data;
          frames.push({ data, delay: o.delay || (anim.frames.length > 1 ? frame.delay : named ? Math.max(10, Number(named[1])) : 100) });
        }
      }
      return encodeFrames(makeAnim(width, height, frames, o.loop), o, ctx);
    },
  }),

  animTool({
    id: 'gif-speed', name: msg('Change GIF Speed'),
    desc: msg('Speed up or slow down an animated GIF, APNG or WebP, or give every frame the same delay.'),
    tags: ['faster gif', 'slower gif', 'frame delay', 'fps', 'animation speed'],
    opts: [
      { id: 'speed', type: 'number', label: msg('Speed (2 = twice as fast)'), default: 2, min: 0.05, max: 20 },
      int('delay', msg('Or set every delay in ms (0 = use speed)'), 0, 0, 60000),
      ...animFormatOptions,
    ],
    run: (file, o, ctx) => animationEdit(file, o, ctx, (anim) => (o.delay ? setDelay(anim, Math.max(20, o.delay)) : changeSpeed(anim, o.speed))),
  }),

  animTool({
    id: 'gif-reverse', name: msg('Reverse GIF'),
    desc: msg('Play an animated GIF, APNG or WebP backwards.'),
    tags: ['backwards', 'rewind', 'reverse animation'],
    opts: animFormatOptions,
    run: (file, o, ctx) => animationEdit(file, o, ctx, reverse),
  }),

  animTool({
    id: 'animation-reduce-frames', name: msg('Reduce Animation Frames'),
    desc: msg('Shrink an animated GIF, WebP, APNG or AVIF by removing frames, while it keeps the same running time.'),
    tags: ['frame count', 'drop frames', 'lower fps', 'frame rate', 'decimate', 'smaller gif', 'compress animation', 'avif'],
    accept: 'image/gif,image/webp,image/png,image/apng,image/avif,.avif',
    opts: [
      { id: 'mode', type: 'select', label: msg('Reduce by'), default: 'every',
        choices: [['every', msg('Keeping every Nth frame')], ['drop', msg('Removing every Nth frame')], ['count', msg('A target number of frames')], ['fps', msg('A maximum frame rate')], ['similar', msg('Merging nearly identical frames')]] },
      { id: 'value', type: 'number', label: msg('N, frame count, frames per second or % difference'), default: 2, min: 0, max: MAX_FRAMES,
        help: msg('For nearly identical frames, start around 0.5 percent. The difference is averaged over the whole picture, so small moving details count for little.') },
      ...animFormatOptions,
    ],
    run: async (file, o, ctx) => {
      const anim = await loadImage(file, ctx);
      if (!isAnimated(anim)) throw new ToolError(t('"{name}" is not animated.', { name: file.name }));
      const result = await reduceFrames(anim, o.mode, o.value, ctx);
      // Blade cannot write animated AVIF, so AVIF comes out as animated WebP unless asked otherwise.
      const format = o.format === 'same' && anim.format === 'avif' ? 'webp' : o.format;
      const saved = await saveImage(file, result, { ...o, format }, ctx);
      return saved;
    },
  }),

  animTool({
    id: 'gif-boomerang', name: msg('Boomerang GIF'),
    desc: msg('Make an animation play forwards and then backwards in a seamless loop.'),
    tags: ['ping pong', 'bounce', 'yoyo', 'loop'],
    opts: animFormatOptions,
    run: (file, o, ctx) => animationEdit(file, o, ctx, boomerang),
  }),

  animTool({
    id: 'gif-trim', name: msg('Trim GIF Frames'),
    desc: msg('Keep only a range of frames from an animation, optionally skipping frames while keeping the timing.'),
    tags: ['cut gif', 'shorten', 'remove frames'],
    opts: [
      int('first', msg('First frame'), 1, 1, MAX_FRAMES),
      int('last', msg('Last frame (0 = end)'), 0, 0, MAX_FRAMES),
      int('step', msg('Take every Nth frame'), 1, 1, MAX_FRAMES),
      ...animFormatOptions,
    ],
    run: (file, o, ctx) => animationEdit(file, o, ctx, (anim) => {
      const out = trimFrames(anim, o.first, o.last, o.step);
      if (out.frames.length === 1) out.frames[0].delay = 0;
      return out;
    }),
  }),

  animTool({
    id: 'gif-loop', name: msg('Set GIF Loop Count'),
    desc: msg('Choose how many times an animated GIF, APNG or WebP plays.'),
    tags: ['repeat', 'play once', 'infinite loop'],
    opts: [int('loop', msg('Times to play (0 = forever)'), 0, 0, 65535), ...animFormatOptions],
    run: (file, o, ctx) => animationEdit(file, o, ctx, (anim) => ({ ...anim, loop: o.loop })),
  }),

  {
    id: 'video-to-gif', name: msg('Video to GIF'), cat: 'image', in: 'file', accept: 'video/*', browser: true, live: false,
    desc: msg('Turn part of a video into an animated GIF, WebP or APNG.'),
    tags: ['mp4 to gif', 'mov to gif', 'webm to gif', 'video to webp', 'screen recording'],
    opts: [
      { id: 'format', type: 'select', label: msg('Output format'), default: 'gif', choices: [['gif', 'GIF'], ['webp', 'WebP'], ['png', 'APNG']] },
      { id: 'start', type: 'number', label: msg('Start at (seconds)'), default: 0, min: 0, max: 86400 },
      { id: 'length', type: 'number', label: msg('Length (seconds)'), default: 5, min: 0.1, max: 60 },
      int('fps', msg('Frames per second'), 10, 1, 30),
      int('width', msg('Width (px)'), 480, 16, 1920),
      int('loop', msg('Times to play (0 = forever)'), 0, 0, 65535),
      int('colors', msg('Maximum colors'), 256, 2, 256),
      range('lossy', msg('Lossy compression (0 = off)'), 4, 0, 30),
      { id: 'dither', type: 'bool', label: msg('Dither when reducing colors (GIF)'), default: true },
      range('quality', msg('WebP quality'), 75, 1, 100),
      { id: 'lossless', type: 'bool', label: msg('Lossless WebP'), default: false },
    ],
    async run(file, o, ctx) {
      const source = await openVideo(file, ctx.signal);
      try {
        if (o.start >= source.duration) throw new ToolError(t('The video is only {seconds} seconds long.', { seconds: source.duration.toFixed(1) }));
        const seconds = Math.min(o.length, source.duration - o.start);
        const count = Math.max(1, Math.round(seconds * o.fps));
        const width = Math.min(o.width, source.width);
        const height = Math.max(1, Math.round((source.height * width) / source.width));
        checkSize(width, height, count);
        const context = canvas2d(width, height);
        const frames = [];
        for (let i = 0; i < count; i++) {
          await tick(ctx, (i / count) * 0.5);
          await source.seek(o.start + i / o.fps);
          context.drawImage(source.video, 0, 0, width, height);
          frames.push({ data: readPixels(context, width, height), delay: Math.round(((i + 1) * 1000) / o.fps) - Math.round((i * 1000) / o.fps) });
        }
        const result = await encodeFrames(makeAnim(width, height, frames, o.loop), o, ctx);
        return { ...result, name: `${baseName(file.name)}.${result.name.split('.').pop()}` };
      } finally {
        source.close();
      }
    },
  },

  {
    id: 'video-frame', name: msg('Grab Video Frame'), cat: 'image', in: 'file', accept: 'video/*', browser: true, live: false,
    desc: msg('Save a still picture from any moment of a video, or several spread across it.'),
    tags: ['screenshot', 'thumbnail', 'poster frame', 'extract frame', 'mp4 to jpg'],
    opts: [
      { id: 'time', type: 'number', label: msg('Start at (seconds)'), default: 0, min: 0, max: 86400 },
      int('count', msg('Number of frames, spread to the end'), 1, 1, 100),
      { id: 'format', type: 'select', label: msg('Output format'), default: 'png', choices: [['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WebP']] },
      int('width', msg('Width in px (0 = automatic)'), 0, 0, 7680),
      range('quality', msg('Quality (JPEG, WebP, AVIF)'), 90, 1, 100),
    ],
    async run(file, o, ctx) {
      const source = await openVideo(file, ctx.signal);
      try {
        const width = o.width || source.width;
        const height = Math.max(1, Math.round((source.height * width) / source.width));
        const context = canvas2d(width, height);
        const out = [];
        const start = Math.min(o.time, source.duration);
        for (let i = 0; i < o.count; i++) {
          await tick(ctx, i / o.count);
          const time = start + ((source.duration - start) * i) / o.count;
          await source.seek(time);
          context.drawImage(source.video, 0, 0, width, height);
          const anim = makeAnim(width, height, [{ data: readPixels(context, width, height), delay: 0 }]);
          const bytes = await encodeImage(anim, o.format, { quality: o.quality, fast: o.count > 20 }, ctx);
          out.push(makeFile(`${baseName(file.name)}-${time.toFixed(2)}s.${o.format === 'jpeg' ? 'jpg' : o.format}`, bytes));
        }
        return out.length === 1 ? out[0] : out;
      } finally {
        source.close();
      }
    },
  },

  {
    id: 'svg-optimize', name: msg('Optimize SVG'), cat: 'image', in: 'file', accept: '.svg,image/svg+xml',
    desc: msg('Minify SVG code. Animated and interactive SVGs get safe steps only, so ids and motion keep working.'),
    tags: ['svgo', 'minify svg', 'compress svg', 'clean svg'],
    opts: [
      range('precision', msg('Decimal places'), 3, 0, 8),
      { id: 'keepIds', type: 'bool', label: msg('Keep all ids'), default: false },
      { id: 'multipass', type: 'bool', label: msg('Optimize repeatedly'), default: true },
      { id: 'pretty', type: 'bool', label: msg('Readable output'), default: false },
      { id: 'removeDimensions', type: 'bool', label: msg('Remove width and height (keep viewBox)'), default: false },
      { id: 'removeScripts', type: 'bool', label: msg('Remove scripts'), default: false },
    ],
    async run(file, o) {
      const text = fileToText(file);
      let { svg } = await optimiseSvg(text, o);
      const asked = o.pretty || o.removeDimensions || o.removeScripts;
      if (!asked && svg.length >= text.length) svg = text;
      // Typed code comes back as text; a file comes back as a file.
      return file.name === 'input.txt' ? svg : makeFile(file.name, svg, 'image/svg+xml');
    },
    view(el, out, o, helpers) {
      const files = [out].flat();
      if (files.length !== 1) return;
      const code = typeof out === 'string' ? out : new TextDecoder().decode(files[0].bytes);
      const img = helpers.h('img', { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(code)}`, alt: t('Preview') });
      el.append(helpers.h('div.stage.checker', img));
      if (isAnimatedSvg(code)) note(el, helpers, t('Animation or scripting found: only safe steps were used.'));
    },
    example: {
      in: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24">\n  <!-- a dot -->\n  <circle cx="12.00000" cy="12.00000" r="8" fill="#ff0000">\n    <animate attributeName="r" values="4;10;4" dur="1s" repeatCount="indefinite"/>\n  </circle>\n</svg>',
      match: /<circle cx="12\.00000"[^>]*><animate attributeName="r"/,
    },
  },

  image({
    id: 'svg-to-png', name: msg('SVG to PNG'),
    desc: msg('Render SVG files to PNG, JPEG or WebP at any size, with transparency.'),
    tags: ['rasterize', 'svg converter', 'svg to jpg', 'export svg'],
    accept: '.svg,image/svg+xml',
    opts: [
      int('width', msg('Width in px (0 = automatic)'), 0, 0, 16384),
      int('height', msg('Height in px (0 = automatic)'), 0, 0, 16384),
      { id: 'scale', type: 'number', label: msg('Scale (used when width and height are 0)'), default: 2, min: 0.1, max: 32 },
      { id: 'format', type: 'select', label: msg('Output format'), default: 'png', choices: [['png', 'PNG'], ['jpeg', 'JPEG'], ['webp', 'WebP']] },
      { id: 'fill', type: 'color', label: msg('Fill color'), default: 'transparent' },
      { id: 'still', type: 'bool', label: msg('For an animated SVG, save one still picture'), default: false },
    ],
    async run(file, o, ctx) {
      const text = fileToText(file);
      if (isAnimatedSvg(text) && !o.still) {
        throw new ToolError(t('This SVG is animated or interactive. A picture would lose that; turn on the still-picture option to continue.'));
      }
      let art = await rasterizeSvg(text, o);
      const fill = px.parseColor(o.fill);
      if (fill[3]) art = px.composite(px.newImage(art.width, art.height, fill), art, 0, 0);
      const anim = makeAnim(art.width, art.height, [{ data: art.data, delay: 0 }]);
      const bytes = await encodeImage(anim, o.format, { quality: 92 }, ctx);
      return makeFile(`${baseName(file.name)}.${o.format === 'jpeg' ? 'jpg' : o.format}`, bytes);
    },
    example: { in: '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="28" fill="#e8590c"/></svg>', node: false },
  }),
];
