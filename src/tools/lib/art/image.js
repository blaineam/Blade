// Turning RGBA pixels into cells. Pure, so it runs in tests as well as in the browser.

export const RAMPS = {
  standard: ' .:-=+*#%@',
  detailed: ' .\'`^",:;Il!i><~+_-?][}{1)(|\\/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$',
  simple: ' .oO@',
  blocks: ' ░▒▓█',
};

/** Area-averaged resize. Color is weighted by alpha so transparent pixels don't darken edges. */
export function shrink({ data, width, height }, w, h) {
  const out = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) {
    const y0 = Math.floor((y * height) / h);
    const y1 = Math.max(y0 + 1, Math.floor(((y + 1) * height) / h));
    for (let x = 0; x < w; x++) {
      const x0 = Math.floor((x * width) / w);
      const x1 = Math.max(x0 + 1, Math.floor(((x + 1) * width) / w));
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let n = 0;
      for (let j = y0; j < y1; j++) {
        for (let i = x0; i < x1; i++) {
          const at = (j * width + i) * 4;
          const alpha = data[at + 3];
          r += data[at] * alpha;
          g += data[at + 1] * alpha;
          b += data[at + 2] * alpha;
          a += alpha;
          n++;
        }
      }
      out.set(a ? [r / a, g / a, b / a, a / n] : [0, 0, 0, 0], (y * w + x) * 4);
    }
  }
  return out;
}

const luma = (r, g, b) => (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
// Braille dot numbers for a 2 wide, 4 tall block.
const DOTS = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]];
const BAYER = [[0, 8, 2, 10], [12, 4, 14, 6], [3, 11, 1, 9], [15, 7, 13, 5]];

/**
 * @param image {data, width, height} RGBA
 * @param o {columns, style, color: boolean, invert, contrast}
 * Characters get denser where the picture is brighter, which suits a dark terminal; `invert`
 * suits dark ink on a light page.
 */
export function imageToCells(image, { columns = 80, style = 'standard', color = false, invert = false, contrast = 0 } = {}) {
  const cols = Math.max(2, Math.min(400, Math.round(columns)));
  const ratio = image.height / image.width;
  const boost = (v) => Math.min(1, Math.max(0, (v - 0.5) * (1 + contrast / 100) + 0.5));
  const level = (px, at) => {
    const v = boost(luma(px[at], px[at + 1], px[at + 2]));
    return invert ? 1 - v : v;
  };
  const rgb = (px, at) => [px[at], px[at + 1], px[at + 2]];

  if (style === 'halfblock') {
    // Two square pixels per character: the top one colors the glyph, the bottom one the background.
    const rows = Math.max(1, Math.round((cols * ratio) / 2));
    const px = shrink(image, cols, rows * 2);
    return Array.from({ length: Math.min(rows, 500) }, (_, y) => Array.from({ length: cols }, (_, x) => {
      const top = (y * 2 * cols + x) * 4;
      const bottom = top + cols * 4;
      const a = px[top + 3] >= 128;
      const b = px[bottom + 3] >= 128;
      if (!a && !b) return { c: ' ' };
      if (!color) {
        const lit = (at, opaque) => opaque && level(px, at) >= 0.5;
        const [u, l] = [lit(top, a), lit(bottom, b)];
        return { c: u && l ? '█' : u ? '▀' : l ? '▄' : ' ' };
      }
      if (a && b) return { c: '▀', f: rgb(px, top), b: rgb(px, bottom) };
      return a ? { c: '▀', f: rgb(px, top) } : { c: '▄', f: rgb(px, bottom) };
    }));
  }

  const rows = Math.max(1, Math.min(500, Math.round(cols * ratio * 0.5)));
  if (style === 'braille') {
    const px = shrink(image, cols * 2, rows * 4);
    return Array.from({ length: rows }, (_, y) => Array.from({ length: cols }, (_, x) => {
      let bits = 0;
      const sum = [0, 0, 0];
      let seen = 0;
      for (let j = 0; j < 4; j++) {
        for (let i = 0; i < 2; i++) {
          const px_ = x * 2 + i;
          const py = y * 4 + j;
          const at = (py * cols * 2 + px_) * 4;
          if (px[at + 3] < 128) continue;
          // Ordered dithering gives shades from on-off dots.
          if (level(px, at) > (BAYER[py % 4][px_ % 4] + 0.5) / 16) {
            bits |= DOTS[j][i];
            for (let k = 0; k < 3; k++) sum[k] += px[at + k];
            seen++;
          }
        }
      }
      if (!bits) return { c: ' ' };
      return { c: String.fromCodePoint(0x2800 + bits), ...(color ? { f: sum.map((v) => Math.round(v / seen)) } : {}) };
    }));
  }

  const ramp = [...(RAMPS[style] || RAMPS.standard)];
  const px = shrink(image, cols, rows);
  return Array.from({ length: rows }, (_, y) => Array.from({ length: cols }, (_, x) => {
    const at = (y * cols + x) * 4;
    if (px[at + 3] < 64) return { c: ' ' };
    const c = ramp[Math.min(ramp.length - 1, Math.floor(level(px, at) * ramp.length))];
    return { c, ...(color && c !== ' ' ? { f: rgb(px, at) } : {}) };
  }));
}
