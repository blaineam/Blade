// Pixel work on plain RGBA arrays (not premultiplied). No DOM, so it runs and is tested in Node,
// and animation frames never lose precision on a round trip through a canvas.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { checkSize } from './anim.js';

const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

export function parseColor(input, fallback = [0, 0, 0, 0]) {
  const s = String(input ?? '').trim().toLowerCase();
  if (!s) return fallback;
  if (s === 'transparent' || s === 'none') return [0, 0, 0, 0];
  if (s === 'white') return [255, 255, 255, 255];
  if (s === 'black') return [0, 0, 0, 255];
  let m = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
  if (m) {
    let hex = m[1];
    if (hex.length < 6) hex = [...hex].map((c) => c + c).join('');
    const n = [0, 2, 4, 6].map((i) => (i < hex.length ? parseInt(hex.slice(i, i + 2), 16) : 255));
    return n;
  }
  m = /^rgba?\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)(?:[\s,/]+([\d.]+%?))?\s*\)$/.exec(s);
  if (m) {
    const a = m[4] === undefined ? 1 : m[4].endsWith('%') ? parseFloat(m[4]) / 100 : Number(m[4]);
    return [clamp(+m[1], 0, 255), clamp(+m[2], 0, 255), clamp(+m[3], 0, 255), Math.round(clamp(a, 0, 1) * 255)].map(Math.round);
  }
  throw new ToolError(t('"{color}" is not a color. Use a form like #ff8800.', { color: s.slice(0, 40) }));
}

export const toHex = ([r, g, b]) => `#${[r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('')}`;

export function newImage(width, height, color = [0, 0, 0, 0]) {
  checkSize(width, height);
  const data = new Uint8Array(width * height * 4);
  if (color[3] > 0) {
    for (let i = 0; i < data.length; i += 4) { data[i] = color[0]; data[i + 1] = color[1]; data[i + 2] = color[2]; data[i + 3] = color[3]; }
  }
  return { data, width, height };
}

export function hasAlpha(data) {
  for (let i = 3; i < data.length; i += 4) if (data[i] !== 255) return true;
  return false;
}

export function crop(data, width, height, x, y, w, h) {
  const out = new Uint8Array(w * h * 4);
  const x0 = Math.max(0, x);
  const x1 = Math.min(width, x + w);
  for (let row = Math.max(0, -y); row < h && row + y < height; row++) {
    if (x1 <= x0) break;
    const from = ((row + y) * width + x0) * 4;
    out.set(data.subarray(from, from + (x1 - x0) * 4), (row * w + (x0 - x)) * 4);
  }
  return { data: out, width: w, height: h };
}

/** Copy `src` into `dst` at x,y, replacing what was there. Clipped to the destination. */
export function blit(dst, src, x, y) {
  const x0 = Math.max(0, x);
  const x1 = Math.min(dst.width, x + src.width);
  if (x1 <= x0) return dst;
  for (let row = Math.max(0, -y); row < src.height && row + y < dst.height; row++) {
    const from = (row * src.width + (x0 - x)) * 4;
    dst.data.set(src.data.subarray(from, from + (x1 - x0) * 4), ((row + y) * dst.width + x0) * 4);
  }
  return dst;
}

/** Source-over compositing of non-premultiplied pixels. */
export function composite(dst, src, x, y, opacity = 1) {
  const d = dst.data;
  const s = src.data;
  for (let row = Math.max(0, -y); row < src.height && row + y < dst.height; row++) {
    for (let col = Math.max(0, -x); col < src.width && col + x < dst.width; col++) {
      const i = (row * src.width + col) * 4;
      const j = ((row + y) * dst.width + col + x) * 4;
      const sa = (s[i + 3] / 255) * opacity;
      if (sa <= 0) continue;
      if (sa >= 1) { d[j] = s[i]; d[j + 1] = s[i + 1]; d[j + 2] = s[i + 2]; d[j + 3] = 255; continue; }
      const da = (d[j + 3] / 255) * (1 - sa);
      const oa = sa + da;
      for (let c = 0; c < 3; c++) d[j + c] = Math.round((s[i + c] * sa + d[j + c] * da) / oa);
      d[j + 3] = Math.round(oa * 255);
    }
  }
  return dst;
}

/** Puts the image on a solid color (for formats without transparency). */
export function flattenOn(data, color) {
  const out = new Uint8Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const a = data[i + 3] / 255;
    for (let c = 0; c < 3; c++) out[i + c] = Math.round(data[i + c] * a + color[c] * (1 - a));
    out[i + 3] = 255;
  }
  return out;
}

// ---- resampling -------------------------------------------------------------

const KERNELS = {
  lanczos: [3, (x) => {
    if (x === 0) return 1;
    const p = Math.PI * x;
    return (3 * Math.sin(p) * Math.sin(p / 3)) / (p * p);
  }],
  bilinear: [1, (x) => 1 - x],
};

function contributions(srcLen, dstLen, filter) {
  const [radius, kernel] = KERNELS[filter] || KERNELS.lanczos;
  const scale = srcLen / dstLen;
  const stretch = Math.max(1, scale);
  const support = radius * stretch;
  const out = new Array(dstLen);
  for (let i = 0; i < dstLen; i++) {
    const center = (i + 0.5) * scale - 0.5;
    const first = Math.ceil(center - support);
    const last = Math.floor(center + support);
    const start = Math.max(0, first);
    const weights = new Float32Array(Math.max(1, Math.min(srcLen - 1, last) - start + 1));
    let sum = 0;
    for (let s = first; s <= last; s++) {
      const x = Math.abs((s - center) / stretch);
      const w = x < radius ? kernel(x) : 0;
      weights[clamp(s, 0, srcLen - 1) - start] += w; // edges repeat
      sum += w;
    }
    if (sum) for (let k = 0; k < weights.length; k++) weights[k] /= sum;
    else weights[0] = 1;
    out[i] = { start, weights };
  }
  return out;
}

export function resize(data, sw, sh, dw, dh, filter = 'lanczos') {
  checkSize(dw, dh);
  if (sw === dw && sh === dh) return { data, width: dw, height: dh };
  const out = new Uint8Array(dw * dh * 4);
  if (filter === 'nearest') {
    for (let y = 0; y < dh; y++) {
      const row = Math.min(sh - 1, Math.floor(((y + 0.5) * sh) / dh)) * sw;
      for (let x = 0; x < dw; x++) {
        const i = (row + Math.min(sw - 1, Math.floor(((x + 0.5) * sw) / dw))) * 4;
        out.set(data.subarray(i, i + 4), (y * dw + x) * 4);
      }
    }
    return { data: out, width: dw, height: dh };
  }
  // Two passes over premultiplied values, so transparent pixels never bleed their hidden color.
  const horizontal = contributions(sw, dw, filter);
  const vertical = contributions(sh, dh, filter);
  const rows = new Map(); // only the source rows the current output row needs
  const line = (y) => {
    let r = rows.get(y);
    if (r) return r;
    r = new Float32Array(dw * 4);
    for (let x = 0; x < dw; x++) {
      const { start, weights } = horizontal[x];
      let red = 0; let green = 0; let blue = 0; let alpha = 0;
      for (let k = 0; k < weights.length; k++) {
        const i = (y * sw + start + k) * 4;
        const wa = weights[k] * data[i + 3];
        red += data[i] * wa; green += data[i + 1] * wa; blue += data[i + 2] * wa; alpha += wa;
      }
      r[x * 4] = red; r[x * 4 + 1] = green; r[x * 4 + 2] = blue; r[x * 4 + 3] = alpha;
    }
    rows.set(y, r);
    return r;
  };
  for (let y = 0; y < dh; y++) {
    const { start, weights } = vertical[y];
    for (const key of rows.keys()) if (key < start) rows.delete(key);
    const lines = Array.from(weights, (_, k) => line(start + k));
    for (let x = 0; x < dw * 4; x += 4) {
      let red = 0; let green = 0; let blue = 0; let alpha = 0;
      for (let k = 0; k < weights.length; k++) {
        const w = weights[k]; const r = lines[k];
        red += r[x] * w; green += r[x + 1] * w; blue += r[x + 2] * w; alpha += r[x + 3] * w;
      }
      const i = y * dw * 4 + x;
      const a = Math.round(clamp(alpha, 0, 255));
      if (a > 0) {
        out[i] = Math.round(clamp(red / alpha, 0, 255));
        out[i + 1] = Math.round(clamp(green / alpha, 0, 255));
        out[i + 2] = Math.round(clamp(blue / alpha, 0, 255));
        out[i + 3] = a;
      }
    }
  }
  return { data: out, width: dw, height: dh };
}

/**
 * Works out the geometry for a resize. width/height of 0 means "from the other side".
 * fit: contain (inside the box), cover (fill and crop), pad (inside, then pad), stretch.
 * Returns {width, height} of the output and the scaled size {sw, sh} placed centred in it.
 */
export function fitSize(w, h, { width = 0, height = 0, percent = 100, fit = 'contain', enlarge = true } = {}) {
  if (!width && !height) {
    let scale = percent / 100;
    if (!enlarge) scale = Math.min(1, scale);
    const out = { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
    return { ...out, sw: out.width, sh: out.height };
  }
  if (!width || !height) {
    let scale = width ? width / w : height / h;
    if (!enlarge) scale = Math.min(1, scale);
    const out = { width: Math.max(1, Math.round(w * scale)), height: Math.max(1, Math.round(h * scale)) };
    return { ...out, sw: out.width, sh: out.height };
  }
  if (fit === 'stretch') {
    const out = { width: enlarge ? width : Math.min(width, w), height: enlarge ? height : Math.min(height, h) };
    return { ...out, sw: out.width, sh: out.height };
  }
  let scale = fit === 'cover' ? Math.max(width / w, height / h) : Math.min(width / w, height / h);
  if (!enlarge) scale = Math.min(1, scale);
  const sw = Math.max(1, Math.round(w * scale));
  const sh = Math.max(1, Math.round(h * scale));
  if (fit === 'contain') return { width: sw, height: sh, sw, sh };
  if (fit === 'cover') return { width: Math.min(width, sw), height: Math.min(height, sh), sw, sh };
  return { width, height, sw, sh };
}

export function resizeFit(data, w, h, spec, filter, background = [0, 0, 0, 0]) {
  const size = fitSize(w, h, spec);
  checkSize(size.sw, size.sh);
  const scaled = resize(data, w, h, size.sw, size.sh, filter);
  if (size.sw === size.width && size.sh === size.height) return scaled;
  const x = Math.floor((size.width - size.sw) / 2);
  const y = Math.floor((size.height - size.sh) / 2);
  if (size.width <= size.sw && size.height <= size.sh) return crop(scaled.data, size.sw, size.sh, -x, -y, size.width, size.height);
  return composite(newImage(size.width, size.height, background), scaled, x, y);
}

// ---- geometry ---------------------------------------------------------------

export function flip(data, w, h, horizontal) {
  const out = new Uint8Array(data.length);
  const src = new Uint32Array(data.slice().buffer);
  const dst = new Uint32Array(out.buffer);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) dst[y * w + x] = horizontal ? src[y * w + (w - 1 - x)] : src[(h - 1 - y) * w + x];
  }
  return { data: out, width: w, height: h };
}

/** Clockwise rotation. Right angles are exact; other angles are resampled onto a larger canvas. */
export function rotate(data, w, h, degrees, background = [0, 0, 0, 0]) {
  const angle = ((degrees % 360) + 360) % 360;
  if (angle === 0) return { data, width: w, height: h };
  if (angle % 90 === 0) {
    const nw = angle === 180 ? w : h;
    const nh = angle === 180 ? h : w;
    const src = new Uint32Array(data.slice().buffer);
    const out = new Uint8Array(data.length);
    const dst = new Uint32Array(out.buffer);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const nx = angle === 90 ? h - 1 - y : angle === 180 ? w - 1 - x : y;
        const ny = angle === 90 ? x : angle === 180 ? h - 1 - y : w - 1 - x;
        dst[ny * nw + nx] = src[y * w + x];
      }
    }
    return { data: out, width: nw, height: nh };
  }
  const rad = (angle * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const nw = Math.ceil(Math.abs(w * cos) + Math.abs(h * sin) - 1e-6);
  const nh = Math.ceil(Math.abs(w * sin) + Math.abs(h * cos) - 1e-6);
  const out = newImage(nw, nh);
  const sample = [0, 0, 0, 0];
  for (let y = 0; y < nh; y++) {
    for (let x = 0; x < nw; x++) {
      const dx = x + 0.5 - nw / 2;
      const dy = y + 0.5 - nh / 2;
      const sx = dx * cos + dy * sin + w / 2 - 0.5;
      const sy = -dx * sin + dy * cos + h / 2 - 0.5;
      const ix = Math.floor(sx);
      const iy = Math.floor(sy);
      let a = 0;
      sample.fill(0);
      for (let k = 0; k < 4; k++) {
        const px = ix + (k & 1);
        const py = iy + (k >> 1);
        const weight = (k & 1 ? sx - ix : 1 - (sx - ix)) * (k >> 1 ? sy - iy : 1 - (sy - iy));
        const inside = px >= 0 && py >= 0 && px < w && py < h;
        const i = (py * w + px) * 4;
        const alpha = (inside ? data[i + 3] : background[3]) * weight;
        for (let c = 0; c < 3; c++) sample[c] += (inside ? data[i + c] : background[c]) * alpha;
        a += alpha;
      }
      if (a > 0.5) {
        const j = (y * nw + x) * 4;
        for (let c = 0; c < 3; c++) out.data[j + c] = Math.round(sample[c] / a);
        out.data[j + 3] = Math.round(a);
      }
    }
  }
  return out;
}

export function pad(data, w, h, { top = 0, right = 0, bottom = 0, left = 0 }, background) {
  const out = newImage(w + left + right, h + top + bottom, background);
  return composite(out, { data, width: w, height: h }, left, top);
}

/** Antialiased rounded corners; radius is in pixels. */
export function roundCorners(data, w, h, radius) {
  const r = Math.min(radius, w / 2, h / 2);
  const out = data.slice();
  if (r <= 0) return out;
  const span = Math.ceil(r);
  for (let y = 0; y < h; y++) {
    if (y >= span && y < h - span) continue;
    for (let x = 0; x < w; x++) {
      if (x >= span && x < w - span) continue;
      const cx = clamp(x + 0.5, r, w - r);
      const cy = clamp(y + 0.5, r, h - r);
      const coverage = clamp(r - Math.hypot(x + 0.5 - cx, y + 0.5 - cy) + 0.5, 0, 1);
      if (coverage < 1) {
        const i = (y * w + x) * 4 + 3;
        out[i] = Math.round(out[i] * coverage);
      }
    }
  }
  return out;
}

/** An ellipse that fills the image. */
export function ellipseMask(data, w, h) {
  const out = data.slice();
  const rx = w / 2;
  const ry = h / 2;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const d = Math.hypot((x + 0.5 - rx) / rx, (y + 0.5 - ry) / ry);
      const coverage = clamp((1 - d) * Math.min(rx, ry) + 0.5, 0, 1);
      if (coverage < 1) { const i = (y * w + x) * 4 + 3; out[i] = Math.round(out[i] * coverage); }
    }
  }
  return out;
}

/** The rectangle that is left after trimming a border matching the top-left pixel. */
export function contentBounds(frames, w, h, tolerance = 0) {
  const limit = (tolerance / 100) * 255;
  const first = frames[0];
  const corner = [first[0], first[1], first[2], first[3]];
  let minX = w; let minY = h; let maxX = -1; let maxY = -1;
  for (const data of frames) {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const same = corner[3] === 0 ? data[i + 3] <= limit
          : Math.max(Math.abs(data[i] - corner[0]), Math.abs(data[i + 1] - corner[1]), Math.abs(data[i + 2] - corner[2]), Math.abs(data[i + 3] - corner[3])) <= limit;
        if (!same) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
  }
  return maxX < 0 ? null : { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 };
}

// ---- color ------------------------------------------------------------------

const LUMA = [0.2126, 0.7152, 0.0722];
const IDENTITY = [1, 0, 0, 0, 1, 0, 0, 0, 1];

function saturationMatrix(s) {
  return [0, 1, 2].flatMap((row) => [0, 1, 2].map((col) => LUMA[col] * (1 - s) + (row === col ? s : 0)));
}

function hueMatrix(degrees) {
  const c = Math.cos((degrees * Math.PI) / 180);
  const s = Math.sin((degrees * Math.PI) / 180);
  const [r, g, b] = [0.213, 0.715, 0.072];
  return [
    r + c * (1 - r) - s * r, g - c * g - s * g, b - c * b + s * (1 - b),
    r - c * r + s * 0.143, g + c * (1 - g) + s * 0.14, b - c * b - s * 0.283,
    r - c * r - s * (1 - r), g - c * g + s * g, b + c * (1 - b) + s * b,
  ];
}

const SEPIA = [0.393, 0.769, 0.189, 0.349, 0.686, 0.168, 0.272, 0.534, 0.131];
const mix = (a, b, k) => a.map((v, i) => v + (b[i] - v) * k);
const multiply = (a, b) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[r * 3] * b[c] + a[r * 3 + 1] * b[3 + c] + a[r * 3 + 2] * b[6 + c]));

/** brightness, contrast, saturation: -100…100. hue: degrees. grayscale, sepia: 0…100. */
export function adjust(data, { brightness = 0, contrast = 0, saturation = 0, hue = 0, grayscale = 0, sepia = 0, invert = false } = {}) {
  let matrix = IDENTITY;
  if (saturation) matrix = multiply(saturationMatrix(1 + saturation / 100), matrix);
  if (hue) matrix = multiply(hueMatrix(hue), matrix);
  if (grayscale) matrix = multiply(saturationMatrix(1 - grayscale / 100), matrix);
  if (sepia) matrix = multiply(mix(IDENTITY, SEPIA, sepia / 100), matrix);
  const gain = contrast >= 0 ? 1 + (contrast / 100) * 2 : 1 + contrast / 100;
  const shift = (brightness / 100) * 255;
  const out = data.slice();
  for (let i = 0; i < out.length; i += 4) {
    const r = data[i]; const g = data[i + 1]; const b = data[i + 2];
    for (let c = 0; c < 3; c++) {
      let v = matrix[c * 3] * r + matrix[c * 3 + 1] * g + matrix[c * 3 + 2] * b;
      v = (v - 127.5) * gain + 127.5 + shift;
      if (invert) v = 255 - clamp(v, 0, 255);
      out[i + c] = Math.round(clamp(v, 0, 255));
    }
  }
  return out;
}

export function threshold(data, level) {
  const out = data.slice();
  for (let i = 0; i < out.length; i += 4) {
    const v = data[i] * LUMA[0] + data[i + 1] * LUMA[1] + data[i + 2] * LUMA[2] >= level ? 255 : 0;
    out[i] = out[i + 1] = out[i + 2] = v;
  }
  return out;
}

// ---- regions ----------------------------------------------------------------

export function clipRect(w, h, { x = 0, y = 0, width = 0, height = 0 }) {
  const left = clamp(Math.round(x), 0, w);
  const top = clamp(Math.round(y), 0, h);
  const right = width > 0 ? clamp(Math.round(x + width), 0, w) : w;
  const bottom = height > 0 ? clamp(Math.round(y + height), 0, h) : h;
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

function boxPass(values, out, length, stride, offset, radius) {
  const size = radius * 2 + 1;
  for (let c = 0; c < 4; c++) {
    const at = (i) => values[offset + clamp(i, 0, length - 1) * stride + c];
    let sum = 0;
    for (let i = -radius; i <= radius; i++) sum += at(i);
    for (let i = 0; i < length; i++) {
      out[offset + i * stride + c] = sum / size;
      sum += at(i + radius + 1) - at(i - radius);
    }
  }
}

/** Three box blurs, a close match for a Gaussian. Only the region changes. */
export function blur(data, w, h, radius, region) {
  const r = clipRect(w, h, region || {});
  const out = data.slice();
  if (radius < 1 || !r.width || !r.height) return out;
  let a = new Float32Array(r.width * r.height * 4);
  let b = new Float32Array(a.length);
  for (let y = 0; y < r.height; y++) {
    for (let x = 0; x < r.width; x++) {
      const i = ((y + r.y) * w + x + r.x) * 4;
      const j = (y * r.width + x) * 4;
      const alpha = data[i + 3];
      a[j] = (data[i] * alpha) / 255; a[j + 1] = (data[i + 1] * alpha) / 255; a[j + 2] = (data[i + 2] * alpha) / 255; a[j + 3] = alpha;
    }
  }
  const each = Math.max(1, Math.round(radius / 2));
  for (let pass = 0; pass < 3; pass++) {
    for (let y = 0; y < r.height; y++) boxPass(a, b, r.width, 4, y * r.width * 4, each);
    for (let x = 0; x < r.width; x++) boxPass(b, a, r.height, r.width * 4, x * 4, each);
  }
  for (let y = 0; y < r.height; y++) {
    for (let x = 0; x < r.width; x++) {
      const i = ((y + r.y) * w + x + r.x) * 4;
      const j = (y * r.width + x) * 4;
      const alpha = a[j + 3];
      for (let c = 0; c < 3; c++) out[i + c] = alpha > 0 ? Math.round(clamp((a[j + c] * 255) / alpha, 0, 255)) : 0;
      out[i + 3] = Math.round(alpha);
    }
  }
  return out;
}

/** Replaces each block in the region with its average, which cannot be undone. */
export function pixelate(data, w, h, block, region) {
  const r = clipRect(w, h, region || {});
  const out = data.slice();
  const size = Math.max(1, Math.round(block));
  for (let by = r.y; by < r.y + r.height; by += size) {
    for (let bx = r.x; bx < r.x + r.width; bx += size) {
      const bw = Math.min(size, r.x + r.width - bx);
      const bh = Math.min(size, r.y + r.height - by);
      let red = 0; let green = 0; let blue = 0; let alpha = 0;
      for (let y = by; y < by + bh; y++) {
        for (let x = bx; x < bx + bw; x++) {
          const i = (y * w + x) * 4;
          red += data[i] * data[i + 3]; green += data[i + 1] * data[i + 3]; blue += data[i + 2] * data[i + 3]; alpha += data[i + 3];
        }
      }
      const px = alpha ? [Math.round(red / alpha), Math.round(green / alpha), Math.round(blue / alpha), Math.round(alpha / (bw * bh))] : [0, 0, 0, 0];
      for (let y = by; y < by + bh; y++) for (let x = bx; x < bx + bw; x++) out.set(px, (y * w + x) * 4);
    }
  }
  return out;
}

/** Fills the region with a color. An opaque color replaces the pixels outright. */
export function fillRect(data, w, h, region, color) {
  const r = clipRect(w, h, region);
  const image = { data: data.slice(), width: w, height: h };
  if (!r.width || !r.height) return image.data;
  return composite(image, newImage(r.width, r.height, color), r.x, r.y).data;
}

export function strokeRect(data, w, h, region, color, thickness) {
  const r = clipRect(w, h, region);
  const k = Math.max(1, Math.min(thickness, Math.ceil(Math.min(r.width, r.height) / 2)));
  let out = fillRect(data, w, h, { x: r.x, y: r.y, width: r.width, height: k }, color);
  const side = { width: k, height: Math.max(0, r.height - 2 * k) };
  if (r.height > k) out = fillRect(out, w, h, { x: r.x, y: r.y + r.height - k, width: r.width, height: Math.min(k, r.height - k) }, color);
  if (side.height) {
    out = fillRect(out, w, h, { x: r.x, y: r.y + k, ...side }, color);
    out = fillRect(out, w, h, { x: r.x + r.width - k, y: r.y + k, ...side }, color);
  }
  return out;
}

/**
 * Makes a solid color transparent. 'edges' only removes areas connected to the border, so the same
 * color inside the subject survives; 'all' removes it everywhere. `soft` fades near the cutoff.
 */
export function removeColor(data, w, h, { color, tolerance = 10, soft = 0, mode = 'edges' }) {
  const target = color || [data[0], data[1], data[2]];
  const hard = (tolerance / 100) * 441.7;
  const fade = (soft / 100) * 441.7;
  const dist = (i) => Math.hypot(data[i] - target[0], data[i + 1] - target[1], data[i + 2] - target[2]);
  const keep = (d) => (d <= hard ? 0 : fade && d < hard + fade ? (d - hard) / fade : 1);
  const out = data.slice();
  const apply = (p) => {
    const k = keep(dist(p * 4));
    if (k < 1) out[p * 4 + 3] = Math.round(data[p * 4 + 3] * k);
    return k < 1;
  };
  if (mode === 'all') {
    for (let p = 0; p < w * h; p++) apply(p);
    return out;
  }
  const seen = new Uint8Array(w * h);
  const stack = new Int32Array(w * h);
  let top = 0;
  const visit = (p) => { if (!seen[p]) { seen[p] = 1; stack[top++] = p; } };
  for (let x = 0; x < w; x++) { visit(x); visit((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { visit(y * w); visit(y * w + w - 1); }
  while (top) {
    const p = stack[--top];
    if (data[p * 4 + 3] !== 0 && !apply(p)) continue;
    const x = p % w;
    if (x > 0) visit(p - 1);
    if (x < w - 1) visit(p + 1);
    if (p >= w) visit(p - w);
    if (p < w * (h - 1)) visit(p + w);
  }
  return out;
}

// ---- palette ----------------------------------------------------------------

/** Median cut over a sample of the visible pixels. Returns [{rgb, hex, share}] by share. */
export function extractPalette(frames, count = 6) {
  const histogram = new Map();
  const total = frames.reduce((n, d) => n + d.length / 4, 0);
  const step = Math.max(1, Math.floor(total / 400_000));
  for (const data of frames) {
    for (let i = 0; i < data.length; i += 4 * step) {
      if (data[i + 3] < 128) continue;
      const key = ((data[i] >> 2) << 12) | ((data[i + 1] >> 2) << 6) | (data[i + 2] >> 2);
      let e = histogram.get(key);
      if (!e) histogram.set(key, (e = [0, 0, 0, 0]));
      e[0] += data[i]; e[1] += data[i + 1]; e[2] += data[i + 2]; e[3]++;
    }
  }
  const colors = [...histogram.values()].map(([r, g, b, n]) => [r / n, g / n, b / n, n]);
  if (!colors.length) return [];
  const spread = (box) => {
    let best = { channel: 0, range: -1 };
    for (let c = 0; c < 3; c++) {
      let lo = 256; let hi = -1;
      for (const color of box) { if (color[c] < lo) lo = color[c]; if (color[c] > hi) hi = color[c]; }
      if (hi - lo > best.range) best = { channel: c, range: hi - lo };
    }
    return best;
  };
  const boxes = [{ colors, ...spread(colors) }];
  while (boxes.length < count) {
    let pick = -1; let score = 0;
    boxes.forEach((box, i) => {
      const s = box.range * Math.sqrt(box.colors.reduce((n, c) => n + c[3], 0));
      if (box.colors.length > 1 && s > score) { score = s; pick = i; }
    });
    if (pick < 0) break;
    const { colors: list, channel } = boxes[pick];
    list.sort((a, b) => a[channel] - b[channel]);
    // Cut at the widest gap, weighted toward the middle by population.
    const weight = list.reduce((n, c) => n + c[3], 0);
    let at = 1; let best = -1; let seen = 0;
    for (let i = 1; i < list.length; i++) {
      seen += list[i - 1][3];
      const balance = Math.min(seen, weight - seen) / weight;
      const value = (list[i][channel] - list[i - 1][channel] + 0.5) * (balance + 0.05);
      if (value > best) { best = value; at = i; }
    }
    const halves = [list.slice(0, at), list.slice(at)].map((half) => ({ colors: half, ...spread(half) }));
    boxes.splice(pick, 1, ...halves);
  }
  const sampled = colors.reduce((n, c) => n + c[3], 0);
  return boxes.map((box) => {
    const n = box.colors.reduce((s, c) => s + c[3], 0);
    const rgb = [0, 1, 2].map((c) => Math.round(box.colors.reduce((s, col) => s + col[c] * col[3], 0) / n));
    return { rgb, hex: toHex(rgb), share: n / sampled };
  }).sort((a, b) => b.share - a.share);
}
