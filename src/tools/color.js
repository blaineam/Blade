// Color tools. The maths follows CSS Color 4 (sRGB, CIELAB with a D50 white, OKLab) and is exported
// for the design pack. Colors are {r, g, b, a} with gamma-encoded sRGB channels in 0..1; they may
// fall outside that range until they are gamut-mapped for output.
import { t, msg } from '../core/i18n.js';
import { ToolError, makeFile } from '../core/values.js';

// ---- basics ------------------------------------------------------------------

export const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
export const round = (v, d = 2) => { const r = Number(v.toFixed(d)); return r === 0 ? 0 : r; };
const wrapHue = (h) => ((h % 360) + 360) % 360;
export const rgb = (r, g, b, a = 1) => ({ r, g, b, a });
const mul = (m, v) => m.map((row) => row[0] * v[0] + row[1] * v[1] + row[2] * v[2]);

const toLinear = (c) => (Math.abs(c) <= 0.04045 ? c / 12.92 : Math.sign(c) * ((Math.abs(c) + 0.055) / 1.055) ** 2.4);
const fromLinear = (c) => (Math.abs(c) <= 0.0031308 ? c * 12.92 : Math.sign(c) * (1.055 * Math.abs(c) ** (1 / 2.4) - 0.055));
const linearOf = (c) => [toLinear(c.r), toLinear(c.g), toLinear(c.b)];
const ofLinear = ([r, g, b], a = 1) => rgb(fromLinear(r), fromLinear(g), fromLinear(b), a);

const RGB_XYZ = [
  [506752 / 1228815, 87881 / 245763, 12673 / 70218],
  [87098 / 409605, 175762 / 245763, 12673 / 175545],
  [7918 / 409605, 87881 / 737289, 1001167 / 1053270],
];
const XYZ_RGB = [
  [12831 / 3959, -329 / 214, -1974 / 3959],
  [-851781 / 878810, 1648619 / 878810, 36519 / 878810],
  [705 / 12673, -2585 / 12673, 705 / 667],
];
const D65_D50 = [
  [1.0479297925449969, 0.022946870601609652, -0.05019226628920524],
  [0.02962780877005599, 0.9904344267538799, -0.017073799063418826],
  [-0.009243040646204504, 0.015055191490298152, 0.7518742814281371],
];
const D50_D65 = [
  [0.955473421488075, -0.02309845494876471, 0.06325924320057072],
  [-0.0283697093338637, 1.0099953980813041, 0.021041441191917323],
  [0.012314014864481998, -0.020507649298898964, 1.330365926242124],
];
const P3_XYZ = [
  [608311 / 1250200, 189793 / 714400, 198249 / 1000160],
  [35783 / 156275, 247089 / 357200, 198249 / 2500400],
  [0, 32229 / 714400, 5220557 / 5000800],
];
const XYZ_P3 = [
  [446124 / 178915, -333277 / 357830, -72051 / 178915],
  [-14852 / 17905, 63121 / 35810, 423 / 17905],
  [11844 / 330415, -50337 / 660830, 316169 / 330415],
];
const D50 = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];

export function toLab(c) {
  const xyz = mul(D65_D50, mul(RGB_XYZ, linearOf(c)));
  const f = xyz.map((v, i) => {
    const x = v / D50[i];
    return x > 216 / 24389 ? Math.cbrt(x) : ((24389 / 27) * x + 16) / 116;
  });
  return [116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])];
}
export function fromLab([L, a, b], alpha = 1) {
  const fy = (L + 16) / 116;
  const f = [fy + a / 500, fy, fy - b / 200];
  const inv = (v) => (v ** 3 > 216 / 24389 ? v ** 3 : (116 * v - 16) / (24389 / 27));
  const xyz = [inv(f[0]) * D50[0], L > 8 ? fy ** 3 : L / (24389 / 27), inv(f[2]) * D50[2]];
  return ofLinear(mul(XYZ_RGB, mul(D50_D65, xyz)), alpha);
}

export function toOklab(c) {
  const [r, g, b] = linearOf(c);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
export function fromOklab([L, a, b], alpha = 1) {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return ofLinear([
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ], alpha);
}

// A hue is meaningless at (near) zero chroma, so those report 0.
const polar = ([L, a, b], eps) => {
  const C = Math.hypot(a, b);
  return [L, C, C < eps ? 0 : wrapHue((Math.atan2(b, a) * 180) / Math.PI)];
};
const unpolar = ([L, C, H]) => [L, C * Math.cos((H * Math.PI) / 180), C * Math.sin((H * Math.PI) / 180)];
export const toLch = (c) => polar(toLab(c), 0.02);
export const fromLch = (v, a = 1) => fromLab(unpolar(v), a);
export const toOklch = (c) => polar(toOklab(c), 0.0002);
export const fromOklch = (v, a = 1) => fromOklab(unpolar(v), a);

const hueOf = (r, g, b, max, d) => {
  if (d < 1e-9) return 0;
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return h * 60;
};
export function toHsl(c) {
  const [r, g, b] = [c.r, c.g, c.b].map((v) => clamp(v));
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  const l = (max + min) / 2;
  const s = d < 1e-9 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return [hueOf(r, g, b, max, d), clamp(s) * 100, l * 100];
}
export function fromHsl([h, s, l], a = 1) {
  s = clamp(s / 100); l = clamp(l / 100);
  const f = (n) => {
    const k = (n + wrapHue(h) / 30) % 12;
    return l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1));
  };
  return rgb(f(0), f(8), f(4), a);
}
export function toHsv(c) {
  const [r, g, b] = [c.r, c.g, c.b].map((v) => clamp(v));
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  return [hueOf(r, g, b, max, d), max < 1e-9 ? 0 : (d / max) * 100, max * 100];
}
export function fromHsv([h, s, v], a = 1) {
  s = clamp(s / 100); v = clamp(v / 100);
  const f = (n) => {
    const k = (n + wrapHue(h) / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return rgb(f(5), f(3), f(1), a);
}
export const toHwb = (c) => {
  const [h] = toHsv(c);
  return [h, clamp(Math.min(c.r, c.g, c.b)) * 100, (1 - clamp(Math.max(c.r, c.g, c.b))) * 100];
};
export function fromHwb([h, w, b], a = 1) {
  w = clamp(w / 100); b = clamp(b / 100);
  if (w + b >= 1) { const g = w / (w + b); return rgb(g, g, g, a); }
  const pure = fromHsl([h, 100, 50]);
  const f = (v) => v * (1 - w - b) + w;
  return rgb(f(pure.r), f(pure.g), f(pure.b), a);
}
/** The textbook CMYK formula: no ink profile, so it is a starting point, not a press proof. */
export function toCmyk(c) {
  const [r, g, b] = [c.r, c.g, c.b].map((v) => clamp(v));
  const k = 1 - Math.max(r, g, b);
  if (k > 1 - 1e-9) return [0, 0, 0, 100];
  return [(1 - r - k) / (1 - k), (1 - g - k) / (1 - k), (1 - b - k) / (1 - k), k].map((v) => v * 100);
}
export const fromCmyk = ([c, m, y, k], a = 1) => {
  const f = (v) => (1 - clamp(v / 100)) * (1 - clamp(k / 100));
  return rgb(f(c), f(m), f(y), a);
};

// ---- gamut -------------------------------------------------------------------

export const inGamut = (c, eps = 0.0001) => [c.r, c.g, c.b].every((v) => v >= -eps && v <= 1 + eps);
export const inP3 = (c, eps = 0.0001) => mul(XYZ_P3, mul(RGB_XYZ, linearOf(c))).every((v) => v >= -eps && v <= 1 + eps);
const clip = (c) => rgb(clamp(c.r), clamp(c.g), clamp(c.b), c.a);
export const deltaOK = (x, y) => {
  const a = toOklab(x);
  const b = toOklab(y);
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
};
/** CSS Color 4 gamut mapping: keep lightness and hue, reduce OKLCH chroma until clipping is invisible. */
export function gamutMap(c) {
  if (inGamut(c)) return clip(c);
  const [L, C, H] = toOklch(c);
  if (L >= 1) return rgb(1, 1, 1, c.a);
  if (L <= 0) return rgb(0, 0, 0, c.a);
  let lo = 0;
  let hi = C;
  let best = clip(c);
  if (deltaOK(best, c) < 0.02) return best;
  for (let i = 0; i < 24 && hi - lo > 0.0001; i++) {
    const mid = (lo + hi) / 2;
    const candidate = fromOklch([L, mid, H], c.a);
    if (inGamut(candidate)) { lo = mid; best = clip(candidate); continue; }
    best = clip(candidate);
    if (deltaOK(best, candidate) < 0.02) lo = mid;
    else hi = mid;
  }
  return best;
}

// ---- names -------------------------------------------------------------------

export const NAMED = Object.fromEntries((
  'aliceblue:f0f8ff antiquewhite:faebd7 aqua:00ffff aquamarine:7fffd4 azure:f0ffff beige:f5f5dc bisque:ffe4c4 black:000000 ' +
  'blanchedalmond:ffebcd blue:0000ff blueviolet:8a2be2 brown:a52a2a burlywood:deb887 cadetblue:5f9ea0 chartreuse:7fff00 ' +
  'chocolate:d2691e coral:ff7f50 cornflowerblue:6495ed cornsilk:fff8dc crimson:dc143c cyan:00ffff darkblue:00008b ' +
  'darkcyan:008b8b darkgoldenrod:b8860b darkgray:a9a9a9 darkgreen:006400 darkgrey:a9a9a9 darkkhaki:bdb76b darkmagenta:8b008b ' +
  'darkolivegreen:556b2f darkorange:ff8c00 darkorchid:9932cc darkred:8b0000 darksalmon:e9967a darkseagreen:8fbc8f ' +
  'darkslateblue:483d8b darkslategray:2f4f4f darkslategrey:2f4f4f darkturquoise:00ced1 darkviolet:9400d3 deeppink:ff1493 ' +
  'deepskyblue:00bfff dimgray:696969 dimgrey:696969 dodgerblue:1e90ff firebrick:b22222 floralwhite:fffaf0 forestgreen:228b22 ' +
  'fuchsia:ff00ff gainsboro:dcdcdc ghostwhite:f8f8ff gold:ffd700 goldenrod:daa520 gray:808080 green:008000 greenyellow:adff2f ' +
  'grey:808080 honeydew:f0fff0 hotpink:ff69b4 indianred:cd5c5c indigo:4b0082 ivory:fffff0 khaki:f0e68c lavender:e6e6fa ' +
  'lavenderblush:fff0f5 lawngreen:7cfc00 lemonchiffon:fffacd lightblue:add8e6 lightcoral:f08080 lightcyan:e0ffff ' +
  'lightgoldenrodyellow:fafad2 lightgray:d3d3d3 lightgreen:90ee90 lightgrey:d3d3d3 lightpink:ffb6c1 lightsalmon:ffa07a ' +
  'lightseagreen:20b2aa lightskyblue:87cefa lightslategray:778899 lightslategrey:778899 lightsteelblue:b0c4de ' +
  'lightyellow:ffffe0 lime:00ff00 limegreen:32cd32 linen:faf0e6 magenta:ff00ff maroon:800000 mediumaquamarine:66cdaa ' +
  'mediumblue:0000cd mediumorchid:ba55d3 mediumpurple:9370db mediumseagreen:3cb371 mediumslateblue:7b68ee ' +
  'mediumspringgreen:00fa9a mediumturquoise:48d1cc mediumvioletred:c71585 midnightblue:191970 mintcream:f5fffa ' +
  'mistyrose:ffe4e1 moccasin:ffe4b5 navajowhite:ffdead navy:000080 oldlace:fdf5e6 olive:808000 olivedrab:6b8e23 ' +
  'orange:ffa500 orangered:ff4500 orchid:da70d6 palegoldenrod:eee8aa palegreen:98fb98 paleturquoise:afeeee ' +
  'palevioletred:db7093 papayawhip:ffefd5 peachpuff:ffdab9 peru:cd853f pink:ffc0cb plum:dda0dd powderblue:b0e0e6 ' +
  'purple:800080 rebeccapurple:663399 red:ff0000 rosybrown:bc8f8f royalblue:4169e1 saddlebrown:8b4513 salmon:fa8072 ' +
  'sandybrown:f4a460 seagreen:2e8b57 seashell:fff5ee sienna:a0522d silver:c0c0c0 skyblue:87ceeb slateblue:6a5acd ' +
  'slategray:708090 slategrey:708090 snow:fffafa springgreen:00ff7f steelblue:4682b4 tan:d2b48c teal:008080 thistle:d8bfd8 ' +
  'tomato:ff6347 turquoise:40e0d0 violet:ee82ee wheat:f5deb3 white:ffffff whitesmoke:f5f5f5 yellow:ffff00 yellowgreen:9acd32'
).split(' ').map((pair) => pair.split(':')));

// ---- parsing -----------------------------------------------------------------

function fromHexDigits(d) {
  if (d.length < 6) d = [...d].map((c) => c + c).join('');
  const n = (i) => parseInt(d.slice(i, i + 2), 16) / 255;
  return rgb(n(0), n(2), n(4), d.length === 8 ? n(6) : 1);
}

const NUMBER = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|rad|grad|turn)?$/;

function parseFunction(name, body) {
  let args;
  let alphaText;
  let space = '';
  const slash = body.split('/');
  if (slash.length > 2) return null;
  if (slash.length === 2) alphaText = slash[1].trim();
  args = slash[0].trim().split(/[\s,]+/).filter(Boolean);
  if (name === 'color') space = args.shift() || '';
  const count = name === 'cmyk' || name === 'device-cmyk' ? 4 : 3;
  if (alphaText === undefined && args.length === count + 1) alphaText = args.pop();
  if (args.length !== count) return null;
  const read = (text) => {
    if (text === 'none') return { v: 0, unit: '' };
    const m = NUMBER.exec(text);
    if (!m || !Number.isFinite(Number(m[1]))) return null;
    return { v: Number(m[1]), unit: m[2] || '' };
  };
  const p = args.map(read);
  if (p.some((x) => !x)) return null;
  let a = 1;
  if (alphaText !== undefined) {
    const x = read(alphaText);
    if (!x) return null;
    a = clamp(x.unit === '%' ? x.v / 100 : x.v);
  }
  const num = (i, full) => (p[i].unit === '%' ? (p[i].v / 100) * full : p[i].v);
  const hue = (i) => {
    const { v, unit } = p[i];
    return unit === 'turn' ? v * 360 : unit === 'rad' ? (v * 180) / Math.PI : unit === 'grad' ? v * 0.9 : v;
  };
  // Absurd magnitudes would overflow the maths, so they are clamped well beyond any real color.
  const lim = (v, m) => clamp(v, -m, m);
  switch (name) {
    case 'rgb': case 'rgba':
      return rgb(clamp(num(0, 255) / 255), clamp(num(1, 255) / 255), clamp(num(2, 255) / 255), a);
    case 'hsl': case 'hsla': return fromHsl([hue(0), p[1].v, p[2].v], a);
    case 'hsv': case 'hsb': case 'hsva': return fromHsv([hue(0), p[1].v, p[2].v], a);
    case 'hwb': return fromHwb([hue(0), p[1].v, p[2].v], a);
    case 'cmyk': case 'device-cmyk': {
      // Bare numbers up to 1 are fractions only when every channel is one and none carries a percent sign.
      const fraction = name === 'device-cmyk' && p.every((x) => !x.unit && x.v <= 1);
      return fromCmyk(p.map((x) => (fraction ? x.v * 100 : x.v)), a);
    }
    case 'lab': return fromLab([clamp(num(0, 100), 0, 100), lim(num(1, 125), 500), lim(num(2, 125), 500)], a);
    case 'lch': return fromLch([clamp(num(0, 100), 0, 100), clamp(num(1, 150), 0, 500), hue(2)], a);
    case 'oklab': return fromOklab([clamp(num(0, 1), 0, 1), lim(num(1, 0.4), 2), lim(num(2, 0.4), 2)], a);
    case 'oklch': return fromOklch([clamp(num(0, 1), 0, 1), clamp(num(1, 0.4), 0, 2), hue(2)], a);
    case 'color': {
      const v = [lim(num(0, 1), 5), lim(num(1, 1), 5), lim(num(2, 1), 5)];
      if (space === 'srgb') return rgb(...v, a);
      if (space === 'srgb-linear') return ofLinear(v, a);
      if (space === 'display-p3') return ofLinear(mul(XYZ_RGB, mul(P3_XYZ, v.map(toLinear))), a);
      return null;
    }
    default: return null;
  }
}

const FUNCTION_NAMES = 'rgba?|hsla?|hsva?|hsb|hwb|device-cmyk|cmyk|oklab|oklch|lab|lch|color';

/** One color written in full, or null. */
export function parseColor(source) {
  const s = String(source ?? '').trim().replace(/;$/, '').trim().toLowerCase();
  if (!s || s.length > 200) return null;
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(s)) return fromHexDigits(s.slice(1));
  if (/^(?:0x)?(?:[0-9a-f]{6}|[0-9a-f]{8})$/.test(s)) return fromHexDigits(s.replace(/^0x/, ''));
  if (/^[0-9a-f]{3}$/.test(s) && /\d/.test(s)) return fromHexDigits(s);
  if (Object.hasOwn(NAMED, s)) return fromHexDigits(NAMED[s]);
  if (s === 'transparent') return rgb(0, 0, 0, 0);
  const m = new RegExp(`^(${FUNCTION_NAMES})\\(([^()]*)\\)$`).exec(s);
  return m ? parseFunction(m[1], m[2]) : null;
}

const SCAN = new RegExp(`(?<![\\w&-])(?:#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\\w-])|(?:${FUNCTION_NAMES})\\([^()\\n]{1,160}\\))`, 'gi');

/** Every hex or functional color in a piece of text, as {index, text, color}. */
export function scanColors(text) {
  const out = [];
  for (const m of String(text).matchAll(SCAN)) {
    // "#add {" is an id selector, not a color.
    if (m[0][0] === '#' && /^\s*\{/.test(text.slice(m.index + m[0].length, m.index + m[0].length + 40))) continue;
    const color = parseColor(m[0]);
    if (color) out.push({ index: m.index, text: m[0], color });
  }
  return out;
}

const cleanName = (s) => s.replace(/^[\s*>-]*(--|\$|@)?/, '').trim().toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '');

const MAX_LIST = 256;

/** A list of colors from loose input: one per line or comma, optionally "name: color". */
export function colorList(text, { min = 1, max = MAX_LIST } = {}) {
  const out = [];
  for (const line of String(text ?? '').split('\n')) {
    if (out.length > max) break;
    const label = /^\s*["']?((?:--|\$|@)?[\p{L}\p{N}_ -]{1,48}?)["']?\s*[:=]/u.exec(line);
    const rest = label ? line.slice(label[0].length) : line;
    const found = scanColors(rest);
    // Blank out what was found, then look for names and bare hex among the other items.
    let left = '';
    let end = 0;
    for (const f of found) {
      left += rest.slice(end, f.index) + ';'.repeat(f.text.length);
      end = f.index + f.text.length;
    }
    left += rest.slice(end);
    let at = 0;
    for (const segment of left.split(/([;,|"'[\]{}])/)) {
      const words = segment.trim().split(/\s+/).filter(Boolean);
      const colors = words.map(parseColor);
      if (words.length && colors.every(Boolean)) {
        let from = at;
        words.forEach((word, i) => {
          const index = left.indexOf(word, from);
          from = index + word.length;
          found.push({ index, text: word, color: colors[i] });
        });
      }
      at += segment.length;
    }
    found.sort((a, b) => a.index - b.index);
    const name = label && found.length === 1 ? cleanName(label[1]) : '';
    for (const f of found) out.push({ name, color: f.color, source: f.text });
  }
  if (out.length < min) {
    if (min > 1) throw new ToolError(t('Enter at least {count} colors, one per line or separated by commas.', { count: min }));
    throw new ToolError(t('Enter a color, such as #ff8800, rgb(255, 136, 0) or tomato.'));
  }
  if (out.length > max) throw new ToolError(t('Too many colors. The limit is {max}.', { max }));
  return out;
}

/** The single color a tool works from: the whole input, or the first color found in it. */
export function oneColor(text) {
  return parseColor(text) || scanColors(String(text).slice(0, 20_000))[0]?.color || colorList(String(text).slice(0, 4000), { max: 5000 })[0].color;
}

// ---- formatting --------------------------------------------------------------

const byte = (v) => Math.round(clamp(v) * 255);
export function hex(c) {
  const m = gamutMap(c);
  const two = (v) => byte(v).toString(16).padStart(2, '0');
  return `#${two(m.r)}${two(m.g)}${two(m.b)}${m.a < 0.9995 ? two(m.a) : ''}`;
}
/** The 8-bit color that will actually be written out. */
export const snap = (c) => parseColor(hex(c));

export const nameOf = (() => {
  let byHex;
  return (c) => {
    if (!byHex) {
      byHex = {};
      for (const [name, value] of Object.entries(NAMED)) byHex[`#${value}`] ||= name;
    }
    return byHex[hex(c)] || '';
  };
})();

export function nearestNames(c, count = 1) {
  const seen = new Set();
  const target = toLab(gamutMap(c));
  return Object.entries(NAMED)
    .filter(([, value]) => !seen.has(value) && seen.add(value))
    .map(([name, value]) => ({ name, hex: `#${value}`, delta: deltaE2000(target, toLab(fromHexDigits(value))) }))
    .sort((a, b) => a.delta - b.delta)
    .slice(0, count);
}

export const FORMATS = ['hex', 'rgb', 'hsl', 'hsv', 'hwb', 'cmyk', 'lab', 'lch', 'oklab', 'oklch', 'name'];
const FORMAT_LABELS = { hex: 'HEX', rgb: 'RGB', hsl: 'HSL', hsv: 'HSV', hwb: 'HWB', cmyk: 'CMYK', lab: 'Lab', lch: 'LCH', oklab: 'OKLab', oklch: 'OKLCH' };

export function format(c, fmt = 'hex') {
  const alpha = c.a < 0.9995 ? round(c.a, 3) : null;
  const slash = alpha == null ? '' : ` / ${alpha}`;
  const m = gamutMap(c);
  const R = [byte(m.r), byte(m.g), byte(m.b)];
  const triple = (v, d = 1) => v.map((x) => round(x, d));
  switch (fmt) {
    case 'rgb': return alpha == null ? `rgb(${R.join(', ')})` : `rgba(${R.join(', ')}, ${alpha})`;
    case 'hsl': {
      const [h, s, l] = triple(toHsl(m));
      return alpha == null ? `hsl(${h}, ${s}%, ${l}%)` : `hsla(${h}, ${s}%, ${l}%, ${alpha})`;
    }
    case 'hsv': { const [h, s, v] = triple(toHsv(m)); return `hsv(${h}, ${s}%, ${v}%)`; }
    case 'hwb': { const [h, w, b] = triple(toHwb(m)); return `hwb(${h} ${w}% ${b}%${slash})`; }
    case 'cmyk': return `cmyk(${triple(toCmyk(m)).map((v) => `${v}%`).join(', ')})`;
    case 'lab': { const [L, a, b] = triple(toLab(c), 2); return `lab(${L}% ${a} ${b}${slash})`; }
    case 'lch': { const [L, C, H] = triple(toLch(c), 2); return `lch(${L}% ${C} ${H}${slash})`; }
    case 'oklab': { const [L, a, b] = toOklab(c); return `oklab(${round(L * 100, 2)}% ${round(a, 4)} ${round(b, 4)}${slash})`; }
    case 'oklch': { const [L, C, H] = toOklch(c); return `oklch(${round(L * 100, 2)}% ${round(C, 4)} ${round(H, 2)}${slash})`; }
    case 'name': return nameOf(c) || nearestNames(c)[0].name;
    default: return hex(c);
  }
}

// ---- measuring ---------------------------------------------------------------

export function luminance(c) {
  const f = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const m = gamutMap(c);
  return 0.2126 * f(m.r) + 0.7152 * f(m.g) + 0.0722 * f(m.b);
}
/** Alpha compositing over an opaque backdrop, in sRGB, as browsers do it. */
export function flatten(top, under) {
  const f = (x, y) => x * top.a + y * (1 - top.a);
  return rgb(f(top.r, under.r), f(top.g, under.g), f(top.b, under.b), 1);
}
export function contrast(fg, bg) {
  const back = bg.a < 1 ? flatten(bg, rgb(1, 1, 1)) : bg;
  const a = luminance(fg.a < 1 ? flatten(fg, back) : fg);
  const b = luminance(back);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
/** Truncated, so 4.4999 is never shown as a passing 4.5. */
export const ratioText = (r) => (Math.floor(r * 100 + 1e-7) / 100).toFixed(2);

/** APCA lightness contrast (Lc), constants of the 0.0.98G-4g / 0.1.9 sRGB formula. */
export function apca(fg, bg) {
  const back = bg.a < 1 ? flatten(bg, rgb(1, 1, 1)) : gamutMap(bg);
  const text = fg.a < 1 ? flatten(fg, back) : gamutMap(fg);
  const y = (c) => {
    const v = 0.2126729 * clamp(c.r) ** 2.4 + 0.7151522 * clamp(c.g) ** 2.4 + 0.072175 * clamp(c.b) ** 2.4;
    return v > 0.022 ? v : v + (0.022 - v) ** 1.414;
  };
  const yt = y(text);
  const yb = y(back);
  if (Math.abs(yb - yt) < 0.0005) return 0;
  if (yb > yt) {
    const s = (yb ** 0.56 - yt ** 0.57) * 1.14;
    return s < 0.1 ? 0 : (s - 0.027) * 100;
  }
  const s = (yb ** 0.65 - yt ** 0.62) * 1.14;
  return s > -0.1 ? 0 : (s + 0.027) * 100;
}

export function deltaE2000([L1, a1, b1], [L2, a2, b2]) {
  const rad = Math.PI / 180;
  const cBar = (Math.hypot(a1, b1) + Math.hypot(a2, b2)) / 2;
  const G = 0.5 * (1 - Math.sqrt(cBar ** 7 / (cBar ** 7 + 25 ** 7)));
  const ap1 = (1 + G) * a1;
  const ap2 = (1 + G) * a2;
  const C1 = Math.hypot(ap1, b1);
  const C2 = Math.hypot(ap2, b2);
  const h = (a, b) => (a === 0 && b === 0 ? 0 : wrapHue(Math.atan2(b, a) / rad));
  const h1 = h(ap1, b1);
  const h2 = h(ap2, b2);
  const zero = C1 * C2 === 0;
  let dh = zero ? 0 : h2 - h1;
  if (dh > 180) dh -= 360;
  else if (dh < -180) dh += 360;
  const dH = 2 * Math.sqrt(C1 * C2) * Math.sin((dh / 2) * rad);
  const Lm = (L1 + L2) / 2;
  const Cm = (C1 + C2) / 2;
  let hm = h1 + h2;
  if (!zero) hm = Math.abs(h1 - h2) <= 180 ? hm / 2 : hm < 360 ? (hm + 360) / 2 : (hm - 360) / 2;
  const T = 1 - 0.17 * Math.cos((hm - 30) * rad) + 0.24 * Math.cos(2 * hm * rad) + 0.32 * Math.cos((3 * hm + 6) * rad) - 0.2 * Math.cos((4 * hm - 63) * rad);
  const SL = 1 + (0.015 * (Lm - 50) ** 2) / Math.sqrt(20 + (Lm - 50) ** 2);
  const SC = 1 + 0.045 * Cm;
  const SH = 1 + 0.015 * Cm * T;
  const RT = -2 * Math.sqrt(Cm ** 7 / (Cm ** 7 + 25 ** 7)) * Math.sin(60 * rad * Math.exp(-(((hm - 275) / 25) ** 2)));
  const l = (L2 - L1) / SL;
  const c = (C2 - C1) / SC;
  const hh = dH / SH;
  return Math.sqrt(l * l + c * c + hh * hh + RT * c * hh);
}

// ---- mixing and schemes ------------------------------------------------------

const SPACES = {
  oklab: [toOklab, fromOklab],
  oklch: [toOklch, fromOklch, 2],
  srgb: [(c) => [c.r, c.g, c.b], (v, a) => rgb(v[0], v[1], v[2], a)],
  linear: [linearOf, ofLinear],
  lab: [toLab, fromLab],
  hsl: [toHsl, fromHsl, 0],
};
export const SPACE_CHOICES = [['oklab', 'OKLab'], ['oklch', 'OKLCH'], ['srgb', 'sRGB'], ['linear', msg('Linear RGB')], ['lab', 'Lab'], ['hsl', 'HSL']];

/** Interpolate the way CSS color-mix() does: premultiplied alpha, shorter hue arc. */
export function mix(a, b, amount, space = 'oklab') {
  const [to, from, hueIndex] = SPACES[space] || SPACES.oklab;
  const x = to(a);
  const y = to(b);
  const alpha = a.a + (b.a - a.a) * amount;
  const out = x.map((v, i) => {
    if (i === hueIndex) {
      const chroma = (arr) => arr[1] > (space === 'hsl' ? 0.01 : 0.0002);
      const h1 = chroma(x) ? v : y[i];
      const h2 = chroma(y) ? y[i] : h1;
      const d = ((h2 - h1 + 540) % 360) - 180;
      return wrapHue(h1 + d * amount);
    }
    return alpha ? (v * a.a * (1 - amount) + y[i] * b.a * amount) / alpha : v + (y[i] - v) * amount;
  });
  return from(out, alpha);
}

/** n colors running through every stop in order, ends included. */
export function ramp(colors, n, space = 'oklab') {
  if (colors.length === 1) return Array.from({ length: n }, () => colors[0]);
  return Array.from({ length: n }, (_, i) => {
    const at = n === 1 ? 0.5 : (i / (n - 1)) * (colors.length - 1);
    const k = Math.min(colors.length - 2, Math.floor(at));
    return mix(colors[k], colors[k + 1], at - k, space);
  });
}

// Painter's-wheel angle -> screen (HSL) hue, every 15 degrees.
const RYB = [0, 8, 17, 26, 34, 41, 48, 54, 60, 81, 103, 123, 138, 155, 171, 187, 204, 219, 234, 251, 267, 282, 298, 329, 360];
const piece = (x, from, to) => {
  const i = Math.max(0, from.findIndex((v) => v >= x) - 1);
  return to[i] + ((x - from[i]) / (from[i + 1] - from[i])) * (to[i + 1] - to[i]);
};
const STEPS15 = RYB.map((_, i) => i * 15);
const rgbToRyb = (h) => piece(wrapHue(h), RYB, STEPS15);
const rybToRgb = (a) => piece(wrapHue(a), STEPS15, RYB);

export function rotate(c, degrees, wheel = 'hsl') {
  if (!degrees) return { ...c };
  if (wheel === 'oklch') {
    const [L, C, H] = toOklch(c);
    return gamutMap(fromOklch([L, C, wrapHue(H + degrees)], c.a));
  }
  const [h, s, l] = toHsl(c);
  return fromHsl([wheel === 'ryb' ? rybToRgb(rgbToRyb(h) + degrees) : h + degrees, s, l], c.a);
}

export const SCHEMES = {
  complementary: { label: msg('Complementary'), angles: [0, 180] },
  split: { label: msg('Split complementary'), angles: [0, 150, 210] },
  analogous: { label: msg('Analogous'), angles: [-30, 0, 30] },
  triadic: { label: msg('Triadic'), angles: [0, 120, 240] },
  tetradic: { label: msg('Tetradic (rectangle)'), angles: [0, 60, 180, 240] },
  square: { label: msg('Square'), angles: [0, 90, 180, 270] },
  monochrome: { label: msg('Monochromatic'), angles: null },
};

export function monochrome(c, count = 5) {
  const [L, C, H] = toOklch(c);
  // Spread the other lightness steps over 0.25..0.95 and put the original in its place.
  const levels = Array.from({ length: count }, (_, i) => 0.25 + (0.7 * i) / Math.max(1, count - 1));
  const nearest = levels.reduce((best, v, i) => (Math.abs(v - L) < Math.abs(levels[best] - L) ? i : best), 0);
  return levels.map((v, i) => (i === nearest ? { ...c } : gamutMap(fromOklch([v, C * clamp(1 - Math.abs(v - L) * 0.6, 0.3, 1), H], c.a))));
}

export function harmony(c, scheme, wheel = 'hsl', spread = 30) {
  if (scheme === 'monochrome') return monochrome(c);
  let angles = SCHEMES[scheme].angles;
  if (scheme === 'analogous') angles = [-spread, 0, spread];
  if (scheme === 'split') angles = [0, 180 - spread, 180 + spread];
  return angles.map((a) => rotate(c, a, wheel));
}

const WHITE = rgb(1, 1, 1);
const BLACK = rgb(0, 0, 0);
const GRAY = rgb(0.5, 0.5, 0.5);

/** count steps from the color towards white, black or gray, excluding the target itself. */
export function toward(c, target, count, space = 'oklab') {
  const goal = { white: WHITE, black: BLACK, gray: GRAY }[target];
  return Array.from({ length: count + 1 }, (_, i) => mix(c, { ...goal, a: c.a }, i / (count + 1), space));
}

export const SCALE_STOPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950];
const SCALE_L = [0.971, 0.936, 0.885, 0.808, 0.715, 0.637, 0.567, 0.495, 0.43, 0.38, 0.27];
const SCALE_C = [0.07, 0.16, 0.3, 0.55, 0.83, 1, 0.98, 0.87, 0.73, 0.59, 0.41];

/** An 11 step UI scale in OKLCH. With keep, the base color appears unchanged at the closest step. */
export function scale(c, keep = true) {
  const [L, C, H] = toOklch(c);
  let anchor = 5;
  if (keep) anchor = SCALE_L.reduce((best, v, i) => (Math.abs(v - L) < Math.abs(SCALE_L[best] - L) ? i : best), 0);
  const peak = Math.min(0.37, C / (keep ? Math.max(SCALE_C[anchor], 0.45) : 1));
  const hi = Math.max(SCALE_L[0], keep ? L : 0);
  const lo = Math.min(SCALE_L[10], keep ? L : 1);
  return SCALE_STOPS.map((stop, i) => {
    if (keep && i === anchor) return { stop, color: { ...c }, base: true };
    let light = SCALE_L[i];
    if (keep) {
      light = i < anchor
        ? L + ((hi - L) * (SCALE_L[i] - SCALE_L[anchor])) / (SCALE_L[0] - SCALE_L[anchor] || 1)
        : L - ((L - lo) * (SCALE_L[anchor] - SCALE_L[i])) / (SCALE_L[anchor] - SCALE_L[10] || 1);
    }
    return { stop, color: gamutMap(fromOklch([clamp(light), peak * SCALE_C[i], H], c.a)) };
  });
}

// ---- randomness --------------------------------------------------------------

/** Seeded generator; seed 0 picks a fresh one each run. */
export function rng(seed) {
  let a = (seed || Math.floor(Math.random() * 2 ** 31) + 1) >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}
export const seedOption = { id: 'seed', type: 'int', label: msg('Seed'), help: msg('Change it for a new variation. 0 is random every time.'), default: 7, min: 0, max: 999999 };

export const PALETTE_STYLES = [
  ['harmonious', msg('Harmonious')], ['pastel', msg('Pastel')], ['vivid', msg('Vivid')], ['muted', msg('Muted')],
  ['dark', msg('Dark')], ['earthy', msg('Earthy')], ['mono', msg('Monochromatic')], ['any', msg('Surprise me')],
];

export function randomPalette(count, style, random) {
  const base = random() * 360;
  const between = (lo, hi) => lo + random() * (hi - lo);
  const step = [30, 47, 72, 137.5, 180][Math.floor(random() * 5)];
  return Array.from({ length: count }, (_, i) => {
    const spreadL = count > 1 ? i / (count - 1) : 0.5;
    let L = 0.35 + spreadL * 0.55 + between(-0.05, 0.05);
    let C = between(0.07, 0.17);
    let H = base + i * step + between(-8, 8);
    if (style === 'pastel') { L = between(0.82, 0.93); C = between(0.04, 0.1); }
    else if (style === 'vivid') { L = between(0.6, 0.8); C = between(0.18, 0.28); }
    else if (style === 'muted') { C = between(0.025, 0.075); }
    else if (style === 'dark') { L = 0.2 + spreadL * 0.3; C = between(0.04, 0.14); }
    else if (style === 'earthy') { H = between(35, 135); C = between(0.04, 0.11); }
    else if (style === 'mono') { H = base + between(-4, 4); C = between(0.08, 0.13); }
    else if (style === 'any') { L = between(0.25, 0.95); C = between(0.02, 0.28); H = between(0, 360); }
    return gamutMap(fromOklch([clamp(L, 0.12, 0.97), C, wrapHue(H)]));
  });
}

// ---- color vision ------------------------------------------------------------

// Machado, Oliveira and Fernandes (2009), full severity, applied to linear RGB.
const VISION = {
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  tritan: [[1.255528, -0.076749, -0.178779], [-0.078411, 0.930809, 0.147602], [0.004733, 0.691367, 0.3039]],
  achroma: [[0.2126, 0.7152, 0.0722], [0.2126, 0.7152, 0.0722], [0.2126, 0.7152, 0.0722]],
};
const VISION_LABELS = {
  protan: msg('Protanopia (no red cones)'),
  deutan: msg('Deuteranopia (no green cones)'),
  tritan: msg('Tritanopia (no blue cones)'),
  achroma: msg('Achromatopsia (no color)'),
};
const VISION_CHOICES = Object.entries(VISION_LABELS);

export function simulate(c, type, severity = 1) {
  const m = VISION[type];
  const lin = linearOf(gamutMap(c));
  const seen = mul(m, lin).map((v, i) => clamp(lin[i] + (v - lin[i]) * severity));
  return ofLinear(seen, c.a);
}

// ---- shared preview helpers --------------------------------------------------

export function paint(el, color) {
  const css = hex(color);
  el.style.setProperty('background', color.a < 1
    ? `linear-gradient(${css}, ${css}), repeating-conic-gradient(#bbb 0% 25%, #fff 0% 50%) 0 0 / 16px 16px`
    : css);
}

/** Clickable swatches. items: [{color, label?, copy?}] */
export function swatches(h, copy, items) {
  return h('div.swatches', items.map((item) => {
    const value = item.copy ?? hex(item.color);
    const el = h('button.swatch', { type: 'button', title: t('Copy {value}', { value }), onclick: () => copy(value) },
      h('span', item.label ?? value));
    paint(el, item.color);
    return el;
  }));
}

/** Turns text output into rows of swatches: each "Label: colors" line becomes a labelled row. */
export function swatchView(el, output, opts, { h, copy }) {
  if (typeof output !== 'string') return;
  const rows = [];
  let loose = [];
  let total = 0;
  const flush = () => { if (loose.length) { rows.push(swatches(h, copy, loose)); loose = []; } };
  for (const line of output.split('\n')) {
    if (total > 400) break;
    const found = scanColors(line);
    const head = /^([^#():{}]{1,60}):\s+/.exec(line);
    let items = found.map((f) => ({ color: f.color, copy: f.text, label: f.text }));
    if (!items.length) {
      items = line.slice(head ? head[0].length : 0).split(/[\s,;]+/).filter((w) => Object.hasOwn(NAMED, w))
        .map((w) => ({ color: parseColor(w), copy: w, label: w }));
    }
    if (!items.length) continue;
    total += items.length;
    if (head && items.length > 1) {
      flush();
      rows.push(h('h3', head[1]), swatches(h, copy, items));
    } else loose.push(...items);
  }
  flush();
  el.append(...rows);
}

// ---- option and report pieces ------------------------------------------------

export const formatOption = (def = 'hex') => ({
  id: 'format', type: 'select', label: msg('Color format'), default: def,
  choices: FORMATS.filter((f) => f !== 'name').map((f) => [f, FORMAT_LABELS[f]]),
});
const wheelOption = {
  id: 'wheel', type: 'select', label: msg('Color wheel'), default: 'hsl',
  choices: [['hsl', msg('Screen (HSL)')], ['ryb', msg('Artist (red, yellow, blue)')], ['oklch', msg('Perceptual (OKLCH)')]],
};
const spaceOption = { id: 'space', type: 'select', label: msg('Mix in'), default: 'oklab', choices: SPACE_CHOICES };

const line = (colors, fmt) => colors.map((c) => format(c, fmt)).join(fmt === 'hex' ? ' ' : ', ');
const listOut = (colors, fmt) => colors.map((c) => format(c, fmt)).join('\n');
const eachColor = (text, fn) => colorList(text).map((item, i) => fn(item.color, item, i)).join('\n');

const yesNo = (ok) => (ok ? t('pass') : t('fail'));
const wcagReport = (fg, bg) => {
  const r = contrast(fg, bg);
  return [
    t('Contrast ratio: {ratio}:1', { ratio: ratioText(r) }),
    t('AA normal text (4.5:1): {result}', { result: yesNo(r >= 4.5) }),
    t('AA large text (3:1): {result}', { result: yesNo(r >= 3) }),
    t('AAA normal text (7:1): {result}', { result: yesNo(r >= 7) }),
    t('AAA large text (4.5:1): {result}', { result: yesNo(r >= 4.5) }),
    t('UI components and graphics (3:1): {result}', { result: yesNo(r >= 3) }),
  ].join('\n');
};

const apcaAdvice = (lc) => {
  const v = Math.abs(lc);
  if (v >= 90) return t('Preferred for body text');
  if (v >= 75) return t('Minimum for body text');
  if (v >= 60) return t('Fine for larger content text');
  if (v >= 45) return t('Headlines and large text only');
  if (v >= 30) return t('Placeholder or disabled text only');
  if (v >= 15) return t('Non-text elements only');
  return t('Effectively invisible');
};

const textPreview = (h, fg, bg) => {
  const box = h('div.stage', h('div',
    h('p', t('Large heading text')),
    h('p', t('The quick brown fox jumps over the lazy dog. 0123456789')),
    h('small', t('Small print stays readable only with strong contrast.'))));
  box.style.setProperty('background', hex(bg));
  box.style.setProperty('min-height', '150px');
  box.style.setProperty('text-align', 'center');
  const inner = box.firstChild;
  inner.style.setProperty('color', hex(fg));
  inner.firstChild.style.setProperty('font-size', '1.7rem');
  inner.firstChild.style.setProperty('font-weight', '700');
  inner.lastChild.style.setProperty('color', hex(fg));
  return box;
};

const pairOf = (text) => {
  const [a, b] = colorList(text, { min: 2 });
  return [a.color, b.color];
};

const pairView = (el, output, opts, { h, input }) => {
  if (typeof input !== 'string') return;
  const [fg, bg] = pairOf(input);
  el.append(textPreview(h, fg, bg));
};

/** The closest OKLCH lightness change that reaches the target ratio, or null. */
export function fixContrast(color, against, target, asBackground = false) {
  const test = (c) => (asBackground ? contrast(against, c) : contrast(c, against));
  if (test(snap(color)) >= target) return snap(color);
  const [L, C, H] = toOklch(color);
  for (let d = 0.001; d <= 1; d += 0.001) {
    const options = [];
    for (const light of [L - d, L + d]) {
      if (light < 0 || light > 1) continue;
      const c = snap(fromOklch([light, C, H], color.a));
      const r = test(c);
      if (r >= target) options.push({ c, r });
    }
    if (options.length) return options.sort((a, b) => a.r - b.r)[0].c;
  }
  return [snap(fromOklch([0, 0, H])), snap(fromOklch([1, 0, H]))].find((c) => test(c) >= target) || null;
}

export const readableOn = (bg) => (contrast(BLACK, bg) >= contrast(WHITE, bg) ? BLACK : WHITE);

// ---- palette files -----------------------------------------------------------

const named = (items, prefix) => {
  const used = new Set();
  return items.map((item, i) => {
    const base = item.name || `${prefix}-${i + 1}`;
    let name = base;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}`;
    used.add(name);
    return { name, color: item.color };
  });
};
const ident = (s, fallback = 'color') => cleanName(String(s)) || fallback;
const prefixOption = { id: 'prefix', type: 'text', label: msg('Name prefix'), default: 'color' };

export function writeAse(items) {
  const bytes = [];
  const u16 = (v) => bytes.push((v >> 8) & 255, v & 255);
  const u32 = (v) => { u16((v >>> 16) & 0xffff); u16(v & 0xffff); };
  const f32 = (v) => { const b = new DataView(new ArrayBuffer(4)); b.setFloat32(0, v); bytes.push(...new Uint8Array(b.buffer)); };
  bytes.push(0x41, 0x53, 0x45, 0x46);
  u16(1); u16(0); u32(items.length);
  for (const item of items) {
    const name = item.name.slice(0, 120);
    u16(1);
    u32(2 + (name.length + 1) * 2 + 4 + 12 + 2);
    u16(name.length + 1);
    for (let i = 0; i < name.length; i++) u16(name.charCodeAt(i));
    u16(0);
    bytes.push(0x52, 0x47, 0x42, 0x20);
    const c = gamutMap(item.color);
    f32(c.r); f32(c.g); f32(c.b);
    u16(2);
  }
  return new Uint8Array(bytes);
}

export function readAse(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (at) => String.fromCharCode(...bytes.subarray(at, at + 4));
  const bad = () => new ToolError(t('That swatch file could not be read.'));
  if (bytes.length < 12 || tag(0) !== 'ASEF') throw bad();
  const count = view.getUint32(8);
  const out = [];
  let at = 12;
  try {
    for (let i = 0; i < count && at < bytes.length && out.length < 5000; i++) {
      const type = view.getUint16(at);
      const length = view.getUint32(at + 2);
      let p = at + 6;
      at = p + length;
      if (type !== 1) continue;
      const chars = view.getUint16(p);
      p += 2;
      let name = '';
      for (let k = 0; k < chars - 1; k++) name += String.fromCharCode(view.getUint16(p + k * 2));
      p += chars * 2;
      const model = tag(p).trim().toUpperCase();
      p += 4;
      const f = (k) => view.getFloat32(p + k * 4);
      let color;
      if (model === 'RGB') color = rgb(f(0), f(1), f(2));
      else if (model === 'CMYK') color = fromCmyk([f(0) * 100, f(1) * 100, f(2) * 100, f(3) * 100]);
      else if (model === 'LAB') color = fromLab([f(0) * 100, f(1), f(2)]);
      else if (model === 'GRAY') color = rgb(f(0), f(0), f(0));
      else continue;
      if ([color.r, color.g, color.b].every(Number.isFinite)) out.push({ name, color });
    }
  } catch {
    throw bad();
  }
  if (!out.length) throw bad();
  return out;
}

function readPaletteFile(file) {
  if (String.fromCharCode(...file.bytes.subarray(0, 4)) === 'ASEF') return readAse(file.bytes);
  const text = new TextDecoder().decode(file.bytes);
  if (/^GIMP Palette/.test(text)) {
    const out = [];
    for (const row of text.split(/\r?\n/)) {
      const m = /^\s*(\d{1,3})\s+(\d{1,3})\s+(\d{1,3})(?:\s+(.*))?$/.exec(row);
      if (m && out.length < 5000) out.push({ name: (m[4] || '').trim(), color: rgb(...[1, 2, 3].map((i) => clamp(Number(m[i]) / 255))) });
    }
    if (out.length) return out;
    throw new ToolError(t('That swatch file could not be read.'));
  }
  return colorList(text, { max: 5000 });
}

export function paletteSvg(items, columns = 5) {
  const cols = Math.max(1, Math.min(columns, items.length));
  const w = 160;
  const hgt = 180;
  const rows = Math.ceil(items.length / cols);
  const esc = (s) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const cells = items.map((item, i) => {
    const x = (i % cols) * w;
    const y = Math.floor(i / cols) * hgt;
    const value = hex(item.color);
    return `  <rect x="${x + 8}" y="${y + 8}" width="${w - 16}" height="120" rx="10" fill="${value}"/>\n` +
      `  <text x="${x + 10}" y="${y + 148}" font-size="13" font-weight="600" fill="#111111">${esc(item.name)}</text>\n` +
      `  <text x="${x + 10}" y="${y + 166}" font-size="12" font-family="monospace" fill="#555555">${value}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${cols * w}" height="${rows * hgt}" viewBox="0 0 ${cols * w} ${rows * hgt}" font-family="sans-serif">\n` +
    `  <rect width="100%" height="100%" fill="#ffffff"/>\n${cells.join('\n')}\n</svg>`;
}

export function svgPreview(el, svg, h) {
  if (typeof svg !== 'string' || !svg.startsWith('<svg')) return;
  el.append(h('div.stage.checker', h('img', { src: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`, alt: t('Preview'), style: { 'max-width': '100%', 'max-height': '420px' } })));
}

const inputSwatchView = (el, output, opts, { h, copy, input }) => {
  if (typeof input !== 'string') return;
  el.append(swatches(h, copy, colorList(input).map((i) => ({ color: i.color }))));
};

const PALETTE_IN = 'tomato\n#2a9d8f\n#264653';

// ---- tools -------------------------------------------------------------------

const harmonyTool = (id, scheme, name, desc, tags) => ({
  id, name, desc, cat: 'color', tags,
  placeholder: msg('A color, such as #ff8800'),
  opts: [wheelOption, formatOption(),
    ...(scheme === 'split' || scheme === 'analogous' ? [{ id: 'spread', type: 'range', label: msg('Spread (degrees)'), default: 30, min: 5, max: 80 }] : [])],
  run: (input, o) => listOut(harmony(oneColor(input), scheme, o.wheel, o.spread ?? 30), o.format),
  view: swatchView,
  example: { in: '#ff0000', match: /^#ff0000$/m },
});

const variantTool = (id, target, name, desc, tags, out) => ({
  id, name, desc, cat: 'color', tags,
  placeholder: msg('A color, such as #ff8800'),
  opts: [{ id: 'steps', type: 'int', label: msg('Steps'), default: 9, min: 1, max: 50 }, { ...spaceOption, default: 'srgb' }, formatOption()],
  run: (input, o) => listOut(toward(oneColor(input), target, o.steps, o.space), o.format),
  view: swatchView,
  example: { in: '#ff0000', opts: { steps: 1 }, out },
});

const converterTool = (id, fmt, name, desc, tags, input, out) => ({
  id, name, desc, cat: 'color', tags,
  run: (text) => eachColor(text, (c) => format(c, fmt)),
  view: inputSwatchView,
  eachLine: false,
  example: { in: input, out },
});

const exportTool = (id, name, desc, tags, extraOpts, build, example) => ({
  id, name, desc, cat: 'color', tags, eachLine: false,
  placeholder: msg('Colors, one per line. Use "name: color" to name them.'),
  opts: extraOpts,
  run: (input, o) => build(named(colorList(input), ident(o.prefix ?? 'color')), o),
  view: inputSwatchView,
  example: { in: PALETTE_IN, ...example },
});

const tools = [
  {
    id: 'color-converter', name: msg('Color Converter'), cat: 'color',
    desc: msg('Convert any color between HEX, RGB, HSL, HSV, HWB, CMYK, Lab, LCH, OKLab, OKLCH and CSS names.'),
    tags: ['hex to rgb', 'rgb to hsl', 'oklch', 'cmyk', 'color code'],
    placeholder: msg('A color, such as #ff8800'),
    opts: [{ id: 'to', type: 'select', label: msg('Output'), default: 'all',
      choices: [['all', msg('All formats')], ...FORMATS.map((f) => [f, FORMAT_LABELS[f] || msg('CSS name')])] }],
    run(input, o) {
      const c = oneColor(input);
      if (o.to !== 'all') return format(c, o.to);
      const rows = FORMATS.filter((f) => f !== 'name').map((f) => `${FORMAT_LABELS[f].padEnd(7)}${format(c, f)}`);
      const exact = nameOf(c);
      rows.push(exact ? `${t('CSS name')}: ${exact}` : `${t('Nearest CSS name')}: ${nearestNames(c)[0].name}`);
      if (!inGamut(c)) rows.push(t('This color is outside sRGB. HEX, RGB and HSL show the closest in-gamut color.'));
      return rows.join('\n');
    },
    view(el, output, o, { h, copy, input }) {
      if (typeof input !== 'string') return;
      let c;
      try { c = oneColor(input); } catch { return swatchView(el, output, o, { h, copy }); }
      el.append(swatches(h, copy, [{ color: c }]));
      el.append(h('div.table-wrap', h('table', h('tbody', FORMATS.map((f) => {
        const value = format(c, f);
        return h('tr', h('th', f === 'name' ? t('CSS name') : FORMAT_LABELS[f]), h('td', h('code', value)),
          h('td', h('button.btn.small', { type: 'button', onclick: () => copy(value) }, t('Copy'))));
      })))));
    },
    example: { in: '#ff8800', match: /RGB {4}rgb\(255, 136, 0\)\nHSL {4}hsl\(32, 100%, 50%\)/ },
  },
  {
    id: 'color-picker', name: msg('Color Picker'), cat: 'color',
    desc: msg('Pick a color with sliders or the screen eyedropper and copy it in any format.'),
    tags: ['eyedropper', 'dropper', 'choose color', 'hsv'],
    ui(root, ctx) {
      const { h } = ctx;
      let color = parseColor(ctx.params.color) || parseColor(ctx.input) || parseColor(ctx.handoff) || parseColor('#3b82f6');
      let [hu, sa, va] = toHsv(gamutMap(color));
      let alpha = color.a;
      const preview = h('div.stage');
      const area = h('div', { tabindex: '0', role: 'slider', 'aria-label': t('Saturation and brightness') });
      const dot = h('div');
      area.append(dot);
      for (const [k, v] of Object.entries({ position: 'relative', height: '220px', 'border-radius': '12px', cursor: 'crosshair', 'touch-action': 'none' })) area.style.setProperty(k, v);
      for (const [k, v] of Object.entries({ position: 'absolute', width: '16px', height: '16px', margin: '-8px 0 0 -8px', 'border-radius': '50%', border: '2px solid #fff', 'box-shadow': '0 0 0 1px #000', 'pointer-events': 'none' })) dot.style.setProperty(k, v);
      const slider = (label, max, step, onValue) => {
        const el = h('input', { type: 'range', min: '0', max: String(max), step: String(step), 'aria-label': label });
        el.addEventListener('input', () => { onValue(Number(el.value)); update(); });
        return el;
      };
      const hueSlider = slider(t('Hue'), 360, 1, (v) => { hu = v; });
      const alphaSlider = slider(t('Opacity'), 1, 0.01, (v) => { alpha = v; });
      const text = h('input', { type: 'text', spellcheck: 'false', 'aria-label': t('Color') });
      text.addEventListener('input', () => {
        const parsed = parseColor(text.value);
        if (parsed) { set(parsed, false); }
      });
      const rows = h('tbody');
      const recent = h('div');
      const history = [];
      function set(c, writeText = true) {
        color = c;
        [hu, sa, va] = toHsv(gamutMap(c));
        alpha = c.a;
        update(writeText, c);
      }
      function update(writeText = true, exact) {
        color = exact || fromHsv([hu, sa, va], alpha);
        paint(preview, color);
        area.style.setProperty('background', `linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, hsl(${round(hu)}, 100%, 50%))`);
        dot.style.setProperty('left', `${sa}%`);
        dot.style.setProperty('top', `${100 - va}%`);
        hueSlider.value = String(Math.round(hu));
        alphaSlider.value = String(alpha);
        if (writeText) text.value = hex(color);
        native.value = hex({ ...color, a: 1 });
        rows.replaceChildren(...FORMATS.map((f) => {
          const value = format(color, f);
          return h('tr', h('th', f === 'name' ? t('Nearest CSS name') : FORMAT_LABELS[f]), h('td', h('code', value)),
            h('td', ctx.button(t('Copy'), () => { remember(); ctx.copy(value); }, 'small')));
        }));
      }
      function remember() {
        const value = hex(color);
        if (history[0] === value) return;
        history.unshift(value);
        history.length = Math.min(history.length, 12);
        recent.replaceChildren(swatches(h, ctx.copy, history.map((v) => ({ color: parseColor(v) }))));
      }
      const move = (e) => {
        const box = area.getBoundingClientRect();
        sa = clamp((e.clientX - box.left) / box.width) * 100;
        va = (1 - clamp((e.clientY - box.top) / box.height)) * 100;
        update();
      };
      area.addEventListener('pointerdown', (e) => { area.setPointerCapture?.(e.pointerId); move(e); });
      area.addEventListener('pointermove', (e) => { if (e.buttons) move(e); });
      area.addEventListener('keydown', (e) => {
        const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
        if (!d) return;
        e.preventDefault();
        sa = clamp(sa + d[0] * 2, 0, 100);
        va = clamp(va + d[1] * 2, 0, 100);
        update();
      });
      const hasDropper = typeof globalThis.EyeDropper === 'function';
      const dropper = ctx.button(t('Pick from screen'), async () => {
        try {
          const result = await new globalThis.EyeDropper().open();
          set(parseColor(result.sRGBHex));
          remember();
        } catch { /* cancelled */ }
      }, 'primary');
      dropper.disabled = !hasDropper;
      const native = h('input', { type: 'color', 'aria-label': t('System color picker') });
      native.addEventListener('input', () => { const c = parseColor(native.value); if (c) set(c); });
      root.append(h('div.split',
        h('div.box', area,
          h('div.field', h('label', t('Hue')), hueSlider),
          h('div.field', h('label', t('Opacity')), alphaSlider),
          h('div.row', dropper, native, ctx.button(t('Save swatch'), remember)),
          !hasDropper && h('small', t('The screen eyedropper is not available in this browser.')),
          recent),
        h('div.box', preview, h('div.field', h('label', t('Color')), text), h('div.table-wrap', h('table', rows)))));
      set(color);
    },
  },
  {
    id: 'color-wheel', name: msg('Color Wheel'), cat: 'color',
    desc: msg('Drag on an interactive color wheel to find complementary and coordinating colors.'),
    tags: ['harmony', 'complementary colors', 'matching colors', 'color scheme', 'coordinating'],
    ui(root, ctx) {
      const { h } = ctx;
      const start = parseColor(ctx.params.color) || parseColor(ctx.input) || parseColor(ctx.handoff) || parseColor('#e4572e');
      let [hu, sa, li] = toHsl(gamutMap(start));
      let scheme = Object.hasOwn(SCHEMES, ctx.params.scheme) ? ctx.params.scheme : 'complementary';
      let wheel = ['hsl', 'ryb'].includes(ctx.params.wheel) ? ctx.params.wheel : 'hsl';
      const angleOf = (hue) => (wheel === 'ryb' ? rgbToRyb(hue) : wrapHue(hue));
      const hueAt = (angle) => (wheel === 'ryb' ? rybToRgb(angle) : wrapHue(angle));

      const disc = h('div', { tabindex: '0', role: 'slider', 'aria-label': t('Hue and saturation') });
      for (const [k, v] of Object.entries({ position: 'relative', width: 'min(100%, 320px)', 'aspect-ratio': '1', 'border-radius': '50%', margin: '0 auto', cursor: 'crosshair', 'touch-action': 'none' })) disc.style.setProperty(k, v);
      const out = h('div');
      const code = h('code');
      const field = h('input', { type: 'text', spellcheck: 'false', 'aria-label': t('Color') });
      field.addEventListener('input', () => {
        const c = parseColor(field.value);
        if (c) { [hu, sa, li] = toHsl(gamutMap(c)); update(false); }
      });
      const light = h('input', { type: 'range', min: '5', max: '95', 'aria-label': t('Lightness') });
      light.addEventListener('input', () => { li = Number(light.value); update(); });
      let current = [];
      function paintWheel() {
        const stops = STEPS15.map((a) => `hsl(${round(hueAt(a % 360), 1)}, 100%, 50%) ${a}deg`).join(', ');
        disc.style.setProperty('background', `radial-gradient(closest-side, #888, transparent), conic-gradient(${stops})`);
      }
      function update(writeText = true) {
        const base = fromHsl([hu, sa, li]);
        current = harmony(base, scheme, wheel);
        disc.replaceChildren(...current.map((c, i) => {
          const [ch, cs] = toHsl(c);
          const a = (angleOf(ch) * Math.PI) / 180;
          const radius = (cs / 100) * 44;
          const isBase = hex(c) === hex(base);
          const dot = h('div', { title: hex(c) });
          const size = isBase ? 30 : 20;
          const style = {
            position: 'absolute', width: `${size}px`, height: `${size}px`, margin: `-${size / 2}px 0 0 -${size / 2}px`,
            'border-radius': '50%', border: '3px solid #fff', 'box-shadow': '0 1px 6px #0008', 'pointer-events': 'none',
            left: `${50 + radius * Math.sin(a)}%`, top: `${50 - radius * Math.cos(a)}%`, background: hex(c), 'z-index': isBase ? '2' : '1',
          };
          for (const [k, v] of Object.entries(style)) dot.style.setProperty(k, v);
          return dot;
        }));
        if (writeText) field.value = hex(base);
        light.value = String(Math.round(li));
        out.replaceChildren(swatches(h, ctx.copy, current.map((c) => ({ color: c }))));
        code.textContent = current.map((c) => hex(c)).join(' ');
      }
      const move = (e) => {
        const box = disc.getBoundingClientRect();
        const x = e.clientX - box.left - box.width / 2;
        const y = e.clientY - box.top - box.height / 2;
        hu = hueAt(wrapHue((Math.atan2(x, -y) * 180) / Math.PI));
        sa = clamp(Math.hypot(x, y) / (box.width * 0.44)) * 100;
        update();
      };
      disc.addEventListener('pointerdown', (e) => { disc.setPointerCapture?.(e.pointerId); move(e); });
      disc.addEventListener('pointermove', (e) => { if (e.buttons) move(e); });
      disc.addEventListener('keydown', (e) => {
        const d = { ArrowLeft: -3, ArrowRight: 3, ArrowUp: 3, ArrowDown: -3 }[e.key];
        if (!d) return;
        e.preventDefault();
        hu = hueAt(angleOf(hu) + d);
        update();
      });
      const select = (label, choices, value, onValue) => {
        const el = h('select', { 'aria-label': label }, choices.map(([v, text]) => h('option', { value: v }, text)));
        el.value = value;
        el.addEventListener('change', () => { onValue(el.value); paintWheel(); update(); });
        return h('div.field', h('label', label), el);
      };
      root.append(h('div.split',
        h('div.box', disc),
        h('div.box',
          h('div.options',
            h('div.field', h('label', t('Base color')), field),
            select(t('Scheme'), Object.entries(SCHEMES).map(([k, v]) => [k, t(v.label)]), scheme, (v) => { scheme = v; }),
            select(t('Color wheel'), [['hsl', t('Screen (HSL)')], ['ryb', t('Artist (red, yellow, blue)')]], wheel, (v) => { wheel = v; }),
            h('div.field', h('label', t('Lightness')), light)),
          out,
          h('div.code-block', h('pre', code), ctx.copyButton(() => code.textContent)),
          h('div.row', ctx.copyButton(() => current.map((c, i) => `--color-${i + 1}: ${hex(c)};`).join('\n'), t('Copy CSS variables'))))));
      paintWheel();
      update();
    },
  },
  {
    id: 'color-harmony', name: msg('Color Harmony Generator'), cat: 'color',
    desc: msg('Find complementary, analogous, triadic and other coordinating colors for any color.'),
    tags: ['complementary colors', 'matching colors', 'color scheme', 'coordinating', 'split complementary', 'tetradic'],
    placeholder: msg('A color, such as #ff8800'),
    opts: [
      { id: 'scheme', type: 'select', label: msg('Scheme'), default: 'all',
        choices: [['all', msg('All schemes')], ...Object.entries(SCHEMES).map(([k, v]) => [k, v.label])] },
      wheelOption, formatOption(),
    ],
    run(input, o) {
      const c = oneColor(input);
      if (o.scheme !== 'all') return listOut(harmony(c, o.scheme, o.wheel), o.format);
      return Object.entries(SCHEMES).map(([key, s]) => `${t(s.label)}: ${line(harmony(c, key, o.wheel), o.format)}`).join('\n');
    },
    view: swatchView,
    example: { in: '#ff0000', opts: { scheme: 'triadic' }, out: '#ff0000\n#00ff00\n#0000ff' },
  },
  harmonyTool('complementary-color', 'complementary', msg('Complementary Color'),
    msg('Find the color that sits opposite yours on the color wheel.'), ['opposite color', 'contrast color']),
  harmonyTool('split-complementary-colors', 'split', msg('Split Complementary Colors'),
    msg('Pair your color with the two neighbours of its complement.'), ['color scheme', 'harmony']),
  harmonyTool('analogous-colors', 'analogous', msg('Analogous Colors'),
    msg('Get the neighbouring hues that blend naturally with your color.'), ['color scheme', 'harmony', 'similar colors']),
  harmonyTool('triadic-colors', 'triadic', msg('Triadic Colors'),
    msg('Build a three color scheme spaced evenly around the wheel.'), ['color scheme', 'harmony', 'triad']),
  harmonyTool('tetradic-colors', 'tetradic', msg('Tetradic Colors'),
    msg('Build a four color rectangle scheme of two complementary pairs.'), ['color scheme', 'rectangle', 'double complementary']),
  harmonyTool('square-colors', 'square', msg('Square Color Scheme'),
    msg('Build a four color scheme with hues 90 degrees apart.'), ['color scheme', 'harmony', 'quad']),
  harmonyTool('monochromatic-colors', 'monochrome', msg('Monochromatic Colors'),
    msg('Make a set of lighter and darker versions of a single hue.'), ['monochrome', 'one color palette']),
  {
    id: 'color-shades', name: msg('Tints, Shades and Tones'), cat: 'color',
    desc: msg('Mix a color with white, black and gray to get its tints, shades and tones.'),
    tags: ['lighter', 'darker', 'variations', 'ramp'],
    placeholder: msg('A color, such as #ff8800'),
    opts: [
      { id: 'mode', type: 'select', label: msg('Show'), default: 'all',
        choices: [['all', msg('Tints, shades and tones')], ['tints', msg('Tints')], ['shades', msg('Shades')], ['tones', msg('Tones')]] },
      { id: 'steps', type: 'int', label: msg('Steps'), default: 9, min: 1, max: 50 },
      { ...spaceOption, default: 'srgb' }, formatOption(),
    ],
    run(input, o) {
      const c = oneColor(input);
      const sets = { tints: ['white', msg('Tints')], shades: ['black', msg('Shades')], tones: ['gray', msg('Tones')] };
      if (o.mode !== 'all') return listOut(toward(c, sets[o.mode][0], o.steps, o.space), o.format);
      return Object.values(sets).map(([target, label]) => `${t(label)}: ${line(toward(c, target, o.steps, o.space), o.format)}`).join('\n');
    },
    view: swatchView,
    example: { in: '#ff0000', opts: { mode: 'shades', steps: 1 }, out: '#ff0000\n#800000' },
  },
  variantTool('color-tints', 'white', msg('Tint Generator'), msg('Lighten a color step by step by mixing in white.'), ['lighter colors', 'pastel'], '#ff0000\n#ff8080'),
  variantTool('color-tones', 'gray', msg('Tone Generator'), msg('Soften a color step by step by mixing in gray.'), ['muted colors', 'desaturate'], '#ff0000\n#bf4040'),
  {
    id: 'tailwind-color-scale', name: msg('50–950 Color Scale Generator'), cat: 'color',
    desc: msg('Turn one brand color into a full 50 to 950 scale for Tailwind or any design system.'),
    tags: ['tailwind', 'design tokens', 'shades', 'ui palette', 'scale'],
    eachLine: false,
    placeholder: msg('A color, such as #ff8800'),
    opts: [
      { id: 'output', type: 'select', label: msg('Output'), default: 'css',
        choices: [['css', msg('CSS variables')], ['theme', 'Tailwind @theme'], ['config', msg('Tailwind config')], ['json', 'JSON'], ['list', msg('Plain list')]] },
      { id: 'label', type: 'text', label: msg('Color name'), default: 'brand' },
      formatOption(),
      { id: 'keep', type: 'bool', label: msg('Keep the exact input color in the scale'), default: true },
    ],
    run(input, o) {
      const name = ident(o.label, 'brand');
      const steps = scale(oneColor(input), o.keep).map((s) => [s.stop, format(s.color, o.format)]);
      if (o.output === 'json') return JSON.stringify({ [name]: Object.fromEntries(steps) }, null, 2);
      if (o.output === 'config') {
        return `export default {\n  theme: {\n    extend: {\n      colors: {\n        '${name}': {\n${steps.map(([s, v]) => `          ${s}: '${v}',`).join('\n')}\n        },\n      },\n    },\n  },\n};`;
      }
      if (o.output === 'list') return steps.map(([s, v]) => `${s}: ${v}`).join('\n');
      const open = o.output === 'theme' ? '@theme {' : ':root {';
      const lead = o.output === 'theme' ? 'color-' : '';
      return `${open}\n${steps.map(([s, v]) => `  --${lead}${name}-${s}: ${v};`).join('\n')}\n}`;
    },
    view: swatchView,
    example: { in: '#3b82f6', match: /--brand-50: #[0-9a-f]{6};[\s\S]*#3b82f6[\s\S]*--brand-950/ },
  },
];

tools.push(
  {
    id: 'palette-generator', name: msg('Palette Generator'), cat: 'color',
    desc: msg('Generate color palettes, lock the colors you like and shuffle the rest.'),
    tags: ['random palette', 'color scheme', 'lock', 'inspiration'],
    ui(root, ctx) {
      const { h } = ctx;
      const style0 = PALETTE_STYLES.some(([v]) => v === ctx.params.style) ? ctx.params.style : 'harmonious';
      let style = style0;
      let preset = [];
      const source = ctx.params.colors || ctx.input || (typeof ctx.handoff === 'string' ? ctx.handoff : '');
      if (source) { try { preset = colorList(String(source), { max: 5000 }).slice(0, 10); } catch { preset = []; } }
      const random = rng(0);
      const slots = preset.length
        ? preset.map((p) => ({ color: p.color, locked: false }))
        : randomPalette(5, style, random).map((color) => ({ color, locked: false }));
      const past = [];
      const strip = h('div');
      for (const [k, v] of Object.entries({ display: 'flex', 'flex-wrap': 'wrap', gap: '8px' })) strip.style.setProperty(k, v);
      const snapshot = () => slots.map((s) => ({ ...s }));
      function shuffle() {
        past.push(snapshot());
        if (past.length > 50) past.shift();
        const fresh = randomPalette(slots.length, style, random);
        // New colors take after the first locked one, so the locked color still belongs.
        const anchor = slots.find((s) => s.locked);
        const offset = anchor ? toOklch(anchor.color)[2] - toOklch(fresh[slots.indexOf(anchor)])[2] : 0;
        slots.forEach((s, i) => { if (!s.locked) s.color = rotate(fresh[i], offset, 'oklch'); });
        draw();
      }
      function draw() {
        strip.replaceChildren(...slots.map((slot, i) => {
          const value = hex(slot.color);
          const card = h('div.box');
          card.style.setProperty('flex', '1 1 130px');
          card.style.setProperty('padding', '6px');
          const face = h('button.swatch', { type: 'button', title: t('Copy {value}', { value }), onclick: () => ctx.copy(value) }, h('span', value));
          paint(face, slot.color);
          face.style.setProperty('width', '100%');
          face.style.setProperty('height', '180px');
          const picker = h('input', { type: 'color', 'aria-label': t('Edit color') });
          picker.value = value.slice(0, 7);
          picker.addEventListener('change', () => { past.push(snapshot()); slot.color = parseColor(picker.value); slot.locked = true; draw(); });
          const lock = ctx.button(slot.locked ? t('Locked') : t('Lock'), () => { slot.locked = !slot.locked; draw(); }, slot.locked ? 'primary' : 'small');
          lock.setAttribute('aria-pressed', String(slot.locked));
          const remove = ctx.button('×', () => { past.push(snapshot()); slots.splice(i, 1); draw(); }, 'icon');
          remove.setAttribute('aria-label', t('Remove'));
          remove.disabled = slots.length <= 2;
          card.append(face, h('small', nearestNames(slot.color)[0].name), h('div.row', lock, picker, remove));
          return card;
        }));
      }
      const values = () => slots.map((s) => hex(s.color));
      const styleSelect = h('select', { 'aria-label': t('Style') }, PALETTE_STYLES.map(([v, label]) => h('option', { value: v }, t(label))));
      styleSelect.value = style;
      styleSelect.addEventListener('change', () => { style = styleSelect.value; shuffle(); });
      styleSelect.style.setProperty('width', 'auto');
      const onKey = (e) => {
        if (e.code !== 'Space' || e.repeat || /^(INPUT|TEXTAREA|SELECT|BUTTON|A|SUMMARY)$/.test(e.target?.tagName) || e.target?.isContentEditable) return;
        e.preventDefault();
        shuffle();
      };
      document.addEventListener('keydown', onKey);
      root.append(
        h('div.row',
          ctx.button(t('Shuffle'), shuffle, 'primary'),
          styleSelect,
          ctx.button(t('Add color'), () => {
            if (slots.length >= 10) return;
            past.push(snapshot());
            slots.push({ color: randomPalette(1, style, random)[0], locked: false });
            draw();
          }),
          ctx.button(t('Undo'), () => { const last = past.pop(); if (last) { slots.splice(0, slots.length, ...last); draw(); } }),
          h('small', t('Press the space bar to shuffle.'))),
        strip,
        h('div.row',
          ctx.copyButton(() => values().join('\n'), t('Copy HEX list')),
          ctx.copyButton(() => `:root {\n${values().map((v, i) => `  --color-${i + 1}: ${v};`).join('\n')}\n}`, t('Copy CSS variables')),
          ctx.button(t('Download SVG'), () => ctx.download(ctx.makeFile('palette.svg', paletteSvg(named(slots, 'color')), 'image/svg+xml'))),
          ctx.button(t('Download ASE'), () => ctx.download(ctx.makeFile('palette.ase', writeAse(named(slots, 'color')), 'application/octet-stream')))));
      draw();
      return () => document.removeEventListener('keydown', onKey);
    },
  },
  {
    id: 'random-palette', name: msg('Random Palette'), cat: 'color', in: 'none',
    desc: msg('Generate a reproducible color palette in a chosen style.'),
    tags: ['color scheme', 'inspiration'],
    opts: [
      { id: 'count', type: 'int', label: msg('Number of colors'), default: 5, min: 2, max: 24 },
      { id: 'style', type: 'select', label: msg('Style'), default: 'harmonious', choices: PALETTE_STYLES },
      seedOption, formatOption(),
    ],
    run: (_, o) => listOut(randomPalette(o.count, o.style, rng(o.seed)), o.format),
    view: swatchView,
    example: { match: /^(#[0-9a-f]{6}\n){4}#[0-9a-f]{6}$/ },
  },
  {
    id: 'random-color', name: msg('Random Color'), cat: 'color', in: 'none',
    desc: msg('Generate one or many random colors.'),
    tags: ['random hex'],
    opts: [{ id: 'count', type: 'int', label: msg('Number of colors'), default: 1, min: 1, max: 500 }, { ...seedOption, default: 0 }, formatOption()],
    run(_, o) {
      const random = rng(o.seed);
      return listOut(Array.from({ length: o.count }, () => rgb(random(), random(), random())), o.format);
    },
    view: swatchView,
    example: { opts: { seed: 3, count: 2 }, match: /^#[0-9a-f]{6}\n#[0-9a-f]{6}$/ },
  },
  {
    id: 'distinct-colors', name: msg('Chart Color Generator'), cat: 'color', in: 'none',
    desc: msg('Generate clearly different colors for charts, tags and data series.'),
    tags: ['categorical', 'data visualization', 'series colors'],
    opts: [
      { id: 'count', type: 'int', label: msg('Number of colors'), default: 8, min: 2, max: 48 },
      { id: 'lightness', type: 'range', label: msg('Lightness'), default: 65, min: 30, max: 90 },
      { id: 'chroma', type: 'range', label: msg('Colorfulness'), default: 50, min: 0, max: 100 },
      { id: 'start', type: 'range', label: msg('Starting hue'), default: 25, min: 0, max: 359 },
      formatOption(),
    ],
    run(_, o) {
      const colors = Array.from({ length: o.count }, (_, i) => {
        // Golden-angle steps keep neighbours apart; alternating lightness separates near hues.
        const hue = wrapHue(o.start + i * 137.508);
        const light = clamp(o.lightness / 100 + [0, -0.12, 0.1][i % 3]);
        return gamutMap(fromOklch([light, (o.chroma / 100) * 0.28, hue]));
      });
      return listOut(colors, o.format);
    },
    view: swatchView,
    example: { opts: { count: 3 }, match: /^(#[0-9a-f]{6}\n?){3}$/ },
  },
  {
    id: 'color-theme-generator', name: msg('UI Theme Generator'), cat: 'color', eachLine: false,
    desc: msg('Build light and dark theme tokens from one brand color, with readable text colors.'),
    tags: ['design tokens', 'dark mode', 'css variables', 'brand'],
    placeholder: msg('A color, such as #ff8800'),
    run(input) {
      const brand = oneColor(input);
      const [, , H] = toOklch(brand);
      const at = (L, C, hue = H) => snap(fromOklch([L, C, hue]));
      const build = (dark) => {
        const bg = dark ? at(0.17, 0.012) : at(0.985, 0.004);
        const surface = dark ? at(0.22, 0.016) : at(1, 0);
        const text = fixContrast(dark ? at(0.95, 0.008) : at(0.23, 0.02), surface, 7) || readableOn(surface);
        const muted = fixContrast(dark ? at(0.72, 0.02) : at(0.52, 0.025), surface, 4.5) || text;
        const border = dark ? at(0.33, 0.02) : at(0.9, 0.012);
        const primary = fixContrast(brand, bg, 3) || snap(brand);
        const set = { background: bg, surface, text, 'text-muted': muted, border, primary, 'on-primary': readableOn(primary) };
        for (const [key, hue] of [['success', 150], ['warning', 80], ['danger', 27], ['info', 245]]) {
          set[key] = fixContrast(at(dark ? 0.75 : 0.55, 0.16, hue), surface, 4.5) || text;
        }
        return Object.entries(set).map(([k, v]) => `  --${k}: ${hex(v)};`).join('\n');
      };
      return `:root {\n${build(false)}\n}\n\n@media (prefers-color-scheme: dark) {\n:root {\n${build(true)}\n}\n}`;
    },
    view(el, output, o, { h, copy }) {
      if (typeof output !== 'string') return;
      const blocks = output.split('@media');
      el.append(h('div.split', blocks.map((block, i) => {
        const vars = Object.fromEntries([...block.matchAll(/--([\w-]+): (#[0-9a-f]+);/g)].map((m) => [m[1], m[2]]));
        const style = (node, props) => { for (const [k, v] of Object.entries(props)) node.style.setProperty(k, v); return node; };
        const button = style(h('span', t('Primary button')), { background: vars.primary, color: vars['on-primary'], padding: '7px 14px', 'border-radius': '8px', 'font-weight': '600', display: 'inline-block' });
        const card = style(h('div',
          h('strong', i ? t('Dark theme') : t('Light theme')),
          style(h('p', t('The quick brown fox jumps over the lazy dog. 0123456789')), { color: vars['text-muted'] }),
          button),
        { background: vars.surface, color: vars.text, border: `1px solid ${vars.border}`, 'border-radius': '12px', padding: '16px' });
        const wrap = style(h('div', card, swatches(h, copy, Object.entries(vars).map(([k, v]) => ({ color: parseColor(v), label: k, copy: v })))),
          { background: vars.background, padding: '14px', 'border-radius': '12px' });
        return wrap;
      })));
    },
    example: { in: '#7c3aed', match: /--primary: #[0-9a-f]{6};[\s\S]*prefers-color-scheme: dark/ },
  },
  {
    id: 'dark-mode-colors', name: msg('Dark Mode Color Converter'), cat: 'color', eachLine: false,
    desc: msg('Get dark mode versions of your colors by flipping lightness and keeping the hue.'),
    tags: ['dark theme', 'invert lightness'],
    placeholder: msg('Colors, one per line or separated by commas.'),
    opts: [formatOption()],
    run: (input, o) => eachColor(input, (c) => {
      const [L, C, H] = toOklch(c);
      return format(gamutMap(fromOklch([clamp(0.17 + (1 - L) * 0.8), C * 0.9, H], c.a)), o.format);
    }),
    view: swatchView,
    example: { in: '#ffffff\n#1e3a8a', match: /^#[0-9a-f]{6}\n#[0-9a-f]{6}$/ },
  },
  {
    id: 'tinted-grays', name: msg('Tinted Gray Scale'), cat: 'color',
    desc: msg('Make neutral grays with a subtle tint of your brand color, from 50 to 950.'),
    tags: ['neutral palette', 'warm gray', 'cool gray'],
    eachLine: false,
    placeholder: msg('A color, such as #ff8800'),
    opts: [{ id: 'tint', type: 'range', label: msg('Tint strength'), default: 30, min: 0, max: 100 }, formatOption()],
    run(input, o) {
      const [, C, H] = toOklch(oneColor(input));
      const chroma = C < 0.001 ? 0 : (o.tint / 100) * 0.045;
      return SCALE_STOPS.map((stop, i) => `${stop}: ${format(gamutMap(fromOklch([SCALE_L[i] - (i === 10 ? 0.08 : i > 6 ? 0.03 : 0), chroma, H])), o.format)}`).join('\n');
    },
    view: swatchView,
    example: { in: '#3b82f6', match: /^50: #[0-9a-f]{6}[\s\S]*950: #/ },
  },
  {
    id: 'color-mixer', name: msg('Color Mixer'), cat: 'color', eachLine: false,
    desc: msg('Mix two or more colors in the color space you choose.'),
    tags: ['blend', 'color-mix', 'average color', 'combine'],
    placeholder: msg('Two or more colors, one per line.'),
    opts: [
      { id: 'amount', type: 'range', label: msg('Share of the second color (%)'), help: msg('With three or more colors, all are mixed equally.'), default: 50, min: 0, max: 100 },
      spaceOption, formatOption(),
    ],
    run(input, o) {
      const colors = colorList(input, { min: 2 }).map((i) => i.color);
      if (colors.length === 2) return format(mix(colors[0], colors[1], o.amount / 100, o.space), o.format);
      return format(colors.reduce((acc, c, i) => (i ? mix(acc, c, 1 / (i + 1), o.space) : c)), o.format);
    },
    view(el, output, o, { h, copy, input }) {
      if (typeof input !== 'string') return;
      const colors = colorList(input, { min: 2 }).map((i) => i.color);
      el.append(swatches(h, copy, [...colors.map((color) => ({ color })), ...scanColors(output).map((f) => ({ color: f.color, label: `= ${f.text}`, copy: f.text }))]));
    },
    example: { in: '#ff0000\n#0000ff', opts: { space: 'srgb' }, out: '#800080' },
  },
  {
    id: 'color-gradient-steps', name: msg('Colors Between Colors'), cat: 'color', eachLine: false,
    desc: msg('Generate evenly spaced in-between colors across two or more colors.'),
    tags: ['gradient steps', 'interpolate', 'ramp', 'blend scale'],
    placeholder: msg('Two or more colors, one per line.'),
    opts: [{ id: 'steps', type: 'int', label: msg('Number of colors'), default: 7, min: 2, max: 100 }, spaceOption, formatOption()],
    run: (input, o) => listOut(ramp(colorList(input, { min: 2 }).map((i) => i.color), o.steps, o.space), o.format),
    view: swatchView,
    example: { in: '#000000\n#ffffff', opts: { steps: 3, space: 'srgb' }, out: '#000000\n#808080\n#ffffff' },
  },
  {
    id: 'color-adjust', name: msg('Adjust Colors'), cat: 'color', eachLine: false,
    desc: msg('Lighten, darken, saturate, shift the hue or change the opacity of many colors at once.'),
    tags: ['lighten', 'darken', 'saturate', 'desaturate', 'hue shift', 'opacity'],
    placeholder: msg('Colors, one per line or separated by commas.'),
    opts: [
      { id: 'lightness', type: 'range', label: msg('Lightness change'), default: 0, min: -100, max: 100 },
      { id: 'chroma', type: 'range', label: msg('Saturation change'), default: 0, min: -100, max: 100 },
      { id: 'hue', type: 'range', label: msg('Hue shift (degrees)'), default: 0, min: -180, max: 180 },
      { id: 'alpha', type: 'range', label: msg('Opacity (%)'), default: 100, min: 0, max: 100 },
      formatOption(),
    ],
    run: (input, o) => eachColor(input, (c) => {
      const [L, C, H] = toOklch(c);
      const a = c.a * (o.alpha / 100);
      if (!o.lightness && !o.chroma && !o.hue) return format({ ...c, a }, o.format);
      return format(gamutMap(fromOklch([clamp(L + o.lightness / 100), Math.max(0, C * (1 + o.chroma / 100)), wrapHue(H + o.hue)], a)), o.format);
    }),
    view: swatchView,
    example: { in: '#ff8800', opts: { alpha: 50 }, out: '#ff880080' },
  },
  {
    id: 'invert-color', name: msg('Invert Colors'), cat: 'color', eachLine: false,
    desc: msg('Invert each color to its photographic negative.'),
    tags: ['negative', 'opposite'],
    opts: [formatOption()],
    run: (input, o) => eachColor(input, (c) => { const m = gamutMap(c); return format(rgb(1 - m.r, 1 - m.g, 1 - m.b, m.a), o.format); }),
    view: swatchView,
    example: { in: '#ff8800', out: '#0077ff' },
  },
  {
    id: 'grayscale-color', name: msg('Color to Grayscale'), cat: 'color', eachLine: false,
    desc: msg('Find the gray that matches the lightness of each color.'),
    tags: ['greyscale', 'black and white', 'desaturate', 'luminance'],
    opts: [{ id: 'method', type: 'select', label: msg('Method'), default: 'luminance',
      choices: [['luminance', msg('Same luminance (WCAG)')], ['oklab', msg('Same perceived lightness')], ['average', msg('Channel average')]] }, formatOption()],
    run: (input, o) => eachColor(input, (c) => {
      const m = gamutMap(c);
      let gray;
      if (o.method === 'average') { const v = (m.r + m.g + m.b) / 3; gray = rgb(v, v, v, m.a); }
      else if (o.method === 'oklab') gray = fromOklab([toOklab(m)[0], 0, 0], m.a);
      else { const v = fromLinear(luminance(m)); gray = rgb(v, v, v, m.a); }
      return format(gray, o.format);
    }),
    view: swatchView,
    example: { in: '#ff0000', out: '#7f7f7f' },
  },
  {
    id: 'alpha-blend', name: msg('Flatten Transparent Color'), cat: 'color', eachLine: false,
    desc: msg('Find the solid color you get when a transparent color sits on a background.'),
    tags: ['rgba to hex', 'alpha', 'composite', 'opacity to solid'],
    placeholder: msg('Colors, one per line or separated by commas.'),
    opts: [
      { id: 'background', type: 'color', label: msg('Background'), default: '#ffffff' },
      { id: 'opacity', type: 'range', label: msg('Opacity (%)'), help: msg('Multiplies any opacity the color already has.'), default: 100, min: 0, max: 100 },
      formatOption(),
    ],
    run(input, o) {
      const bg = { ...oneColor(o.background), a: 1 };
      return eachColor(input, (c) => format(flatten({ ...c, a: c.a * (o.opacity / 100) }, bg), o.format));
    },
    view: swatchView,
    example: { in: 'rgba(255, 0, 0, 0.5)', out: '#ff8080' },
  },
  {
    id: 'nearest-color-name', name: msg('Nearest Color Name'), cat: 'color',
    desc: msg('Find the CSS color names closest to any color, ranked by visual difference.'),
    tags: ['name that color', 'color names', 'what color is this'],
    placeholder: msg('A color, such as #ff8800'),
    opts: [{ id: 'count', type: 'int', label: msg('Matches to show'), default: 5, min: 1, max: 30 }],
    run: (input, o) => nearestNames(oneColor(input), o.count).map((m) => `${m.name}  ${m.hex}  ΔE ${m.delta.toFixed(2)}`).join('\n'),
    view(el, output, o, { h, copy, input }) {
      if (typeof input !== 'string') return;
      let c;
      try { c = oneColor(input); } catch { return; }
      el.append(swatches(h, copy, [{ color: c }, ...nearestNames(c, o.count).map((m) => ({ color: parseColor(m.hex), label: m.name, copy: m.name }))]));
    },
    example: { in: '#ff0000', opts: { count: 1 }, out: 'red  #ff0000  ΔE 0.00' },
  },
  {
    id: 'css-color-names', name: msg('CSS Color Names'), cat: 'color', in: 'none',
    desc: msg('Browse every named CSS color with its HEX value. Click a swatch to copy it.'),
    tags: ['named colors', 'html colors', 'reference', 'x11'],
    opts: [
      { id: 'filter', type: 'text', label: msg('Filter'), default: '', placeholder: msg('such as blue') },
      { id: 'sort', type: 'select', label: msg('Sort by'), default: 'name', choices: [['name', msg('Name')], ['hue', msg('Hue')], ['lightness', msg('Lightness')]] },
    ],
    run(_, o) {
      const q = o.filter.trim().toLowerCase();
      const rows = Object.entries(NAMED).filter(([name, v]) => name.includes(q) || `#${v}`.includes(q));
      if (!rows.length) throw new ToolError(t('No color names match.'));
      if (o.sort !== 'name') {
        const key = (v) => {
          const [L, C, H] = toOklch(fromHexDigits(v));
          return o.sort === 'lightness' ? L : C < 0.03 ? -1 + L : H;
        };
        rows.sort((a, b) => key(a[1]) - key(b[1]));
      }
      return rows.map(([name, v]) => `${name}: #${v}`).join('\n');
    },
    view(el, output, o, { h, copy }) {
      if (typeof output !== 'string') return;
      el.append(swatches(h, copy, output.split('\n').map((row) => {
        const [name, value] = row.split(': ');
        return { color: parseColor(value), label: name, copy: name };
      })));
    },
    example: { opts: { filter: 'rebecca' }, out: 'rebeccapurple: #663399' },
  },
  converterTool('hex-to-rgb', 'rgb', msg('HEX to RGB'), msg('Convert one or many HEX color codes to RGB.'), ['hex2rgb'], '#ff8800\n#336699', 'rgb(255, 136, 0)\nrgb(51, 102, 153)'),
  converterTool('rgb-to-hex', 'hex', msg('RGB to HEX'), msg('Convert one or many RGB colors to HEX codes.'), ['rgb2hex'], 'rgb(255, 136, 0)', '#ff8800'),
  converterTool('hex-to-hsl', 'hsl', msg('HEX to HSL'), msg('Convert one or many HEX color codes to HSL.'), ['hex2hsl'], '#ff0000', 'hsl(0, 100%, 50%)'),
  converterTool('hsl-to-hex', 'hex', msg('HSL to HEX'), msg('Convert one or many HSL colors to HEX codes.'), ['hsl2hex'], 'hsl(120, 100%, 25%)', '#008000'),
  converterTool('hex-to-cmyk', 'cmyk', msg('HEX to CMYK'), msg('Get approximate CMYK values for print from screen colors. No ink profile is applied.'), ['rgb to cmyk', 'print color'], '#ff0000', 'cmyk(0%, 100%, 100%, 0%)'),
  converterTool('cmyk-to-hex', 'hex', msg('CMYK to HEX'), msg('Preview CMYK values as HEX screen colors. No ink profile is applied.'), ['cmyk to rgb'], 'cmyk(0%, 100%, 100%, 0%)', '#ff0000'),
  converterTool('hex-to-oklch', 'oklch', msg('HEX to OKLCH'), msg('Convert HEX, RGB or any CSS color to modern OKLCH.'), ['oklch converter', 'tailwind v4'], '#ff0000', 'oklch(62.8% 0.2577 29.23)'),
  {
    id: 'batch-color-converter', name: msg('Convert All Colors in CSS'), cat: 'color', eachLine: false,
    desc: msg('Rewrite every color found in a stylesheet or any text into one format.'),
    tags: ['batch', 'css colors', 'hex to oklch', 'find and replace', 'scss', 'svg'],
    placeholder: msg('Paste CSS, SCSS, SVG or any text with colors.'),
    opts: [formatOption('oklch'), { id: 'names', type: 'bool', label: msg('Also convert CSS color names used as values'), default: false }],
    run(input, o) {
      if (!input) return '';
      let out = '';
      let at = 0;
      for (const f of scanColors(input)) {
        out += input.slice(at, f.index) + format(f.color, o.format);
        at = f.index + f.text.length;
      }
      out += input.slice(at);
      if (o.names) {
        // Only inside a declaration value, so property names and selectors are left alone.
        out = out.replace(/(:)([^;{}\n]+)(?=;|\}|\n|$)/g, (m, colon, value) =>
          colon + value.replace(/(?<![\w$#.-])[a-z]+(?![\w(-])/gi, (word) =>
            (Object.hasOwn(NAMED, word.toLowerCase()) ? format(parseColor(word), o.format) : word)));
      }
      return out;
    },
    view: (el, output, o, helpers) => {
      if (typeof output !== 'string') return;
      const unique = [...new Map(scanColors(output).map((f) => [hex(f.color), f])).values()].slice(0, 60);
      if (unique.length) el.append(swatches(helpers.h, helpers.copy, unique.map((f) => ({ color: f.color, copy: f.text }))));
    },
    example: { in: 'a { color: #f00; background: rgb(0, 0, 255); }', opts: { format: 'hex' }, out: 'a { color: #ff0000; background: #0000ff; }' },
  },
  {
    id: 'extract-colors', name: msg('Extract Colors from CSS'), cat: 'color', eachLine: false,
    desc: msg('List every unique color in CSS, SVG or code, with how often each appears.'),
    tags: ['css palette', 'find colors', 'audit', 'stylesheet'],
    placeholder: msg('Paste CSS, SCSS, SVG or any text with colors.'),
    opts: [
      { id: 'sort', type: 'select', label: msg('Sort by'), default: 'count', choices: [['count', msg('Most used')], ['order', msg('First seen')], ['hue', msg('Hue')], ['lightness', msg('Lightness')]] },
      { id: 'counts', type: 'bool', label: msg('Show counts'), default: true },
      formatOption(),
    ],
    run(input, o) {
      const found = new Map();
      const add = (color) => {
        const key = hex(color);
        const row = found.get(key);
        if (row) row.count++;
        else found.set(key, { color, count: 1 });
      };
      for (const f of scanColors(input)) add(f.color);
      for (const m of input.matchAll(/(?:(?<![-\w])(?:color|background|fill|stroke|border|outline|shadow)[\w-]*\s*[:=]\s*)([^;{}\n<>]+)/gi)) {
        for (const word of m[1].replace(/#[\w-]+|[\w-]+\([^()]*\)/g, ' ').split(/[\s,"']+/)) {
          if (Object.hasOwn(NAMED, word.toLowerCase())) add(parseColor(word));
        }
      }
      if (!found.size) throw new ToolError(t('No colors were found.'));
      const rows = [...found.values()];
      if (o.sort === 'count') rows.sort((a, b) => b.count - a.count);
      else if (o.sort !== 'order') {
        const k = o.sort === 'hue' ? 2 : 0;
        rows.sort((a, b) => toOklch(a.color)[k] - toOklch(b.color)[k]);
      }
      return rows.map((r) => (o.counts ? `${format(r.color, o.format)}  ×${r.count}` : format(r.color, o.format))).join('\n');
    },
    view: swatchView,
    example: { in: '.a{color:#f00;border:1px solid red}.b{fill:#000}', out: '#ff0000  ×2\n#000000  ×1' },
  },
  {
    id: 'sort-colors', name: msg('Sort Colors'), cat: 'color', eachLine: false,
    desc: msg('Sort a list of colors by hue, lightness, colorfulness or luminance.'),
    tags: ['order palette', 'rainbow sort'],
    placeholder: msg('Colors, one per line or separated by commas.'),
    opts: [
      { id: 'by', type: 'select', label: msg('Sort by'), default: 'hue', choices: [['hue', msg('Hue')], ['lightness', msg('Lightness')], ['chroma', msg('Colorfulness')], ['luminance', msg('Luminance')]] },
      { id: 'reverse', type: 'bool', label: msg('Reverse order'), default: false },
      formatOption(),
    ],
    run(input, o) {
      const key = (c) => {
        const [L, C, H] = toOklch(c);
        if (o.by === 'lightness') return L;
        if (o.by === 'chroma') return C;
        if (o.by === 'luminance') return luminance(c);
        return C < 0.02 ? 400 + L : H;
      };
      const colors = colorList(input).map((i) => i.color).sort((a, b) => key(a) - key(b));
      if (o.reverse) colors.reverse();
      return listOut(colors, o.format);
    },
    view: swatchView,
    example: { in: '#ffffff, #000000, #808080', opts: { by: 'lightness' }, out: '#000000\n#808080\n#ffffff' },
  },
  {
    id: 'merge-similar-colors', name: msg('Merge Similar Colors'), cat: 'color', eachLine: false,
    desc: msg('Shrink a messy list of near-identical colors into a clean palette.'),
    tags: ['dedupe colors', 'simplify palette', 'cleanup', 'design system audit'],
    placeholder: msg('Colors, one per line or separated by commas.'),
    opts: [{ id: 'threshold', type: 'range', label: msg('Merge below this difference (ΔE 2000)'), default: 3, min: 0, max: 40, step: 0.5 }, formatOption()],
    run(input, o) {
      const kept = [];
      for (const { color } of colorList(input, { max: 2000 })) {
        const lab = toLab(color);
        if (!kept.some((k) => Math.abs(k.color.a - color.a) < 0.02 && deltaE2000(k.lab, lab) <= o.threshold)) kept.push({ color, lab });
      }
      return listOut(kept.map((k) => k.color), o.format);
    },
    view: swatchView,
    example: { in: '#ff0000\n#fe0101\n#0000ff', out: '#ff0000\n#0000ff' },
  },
  {
    id: 'contrast-checker', name: msg('Contrast Checker'), cat: 'color',
    desc: msg('Check text and background colors against WCAG and APCA, with a live preview and one-click fixes.'),
    tags: ['wcag', 'accessibility', 'a11y', 'apca', 'contrast ratio', 'aa', 'aaa'],
    ui(root, ctx) {
      const { h } = ctx;
      let fg = parseColor(ctx.params.fg) || parseColor('#4b5563');
      let bg = parseColor(ctx.params.bg) || parseColor('#ffffff');
      const carried = ctx.input || (typeof ctx.handoff === 'string' ? ctx.handoff : '');
      if (carried && !ctx.params.fg) {
        try { const list = colorList(carried, { max: 5000 }); fg = list[0].color; if (list[1]) bg = list[1].color; } catch { /* keep defaults */ }
      }
      const preview = h('div');
      const stats = h('div.stats-grid');
      const checks = h('tbody');
      const fixes = h('div.row');
      const control = (label, get, put) => {
        const text = h('input', { type: 'text', spellcheck: 'false', 'aria-label': label });
        const picker = h('input', { type: 'color', 'aria-label': label });
        const sync = (writeText) => {
          if (writeText) text.value = hex(get());
          picker.value = hex({ ...get(), a: 1 });
        };
        text.addEventListener('input', () => { const c = parseColor(text.value); if (c) { put(c); sync(false); update(); } });
        picker.addEventListener('input', () => { put(parseColor(picker.value)); sync(true); update(); });
        return { el: h('div.field', h('label', label), h('div.color-field', picker, text)), sync };
      };
      const fgControl = control(t('Text color'), () => fg, (c) => { fg = c; });
      const bgControl = control(t('Background'), () => bg, (c) => { bg = c; });
      const stat = (value, label) => h('div.stat', h('strong', value), h('span', label));
      function update() {
        const r = contrast(fg, bg);
        const lc = apca(fg, bg);
        preview.replaceChildren(textPreview(h, fg, bg));
        stats.replaceChildren(stat(`${ratioText(r)}:1`, t('WCAG 2 contrast ratio')), stat(`Lc ${lc.toFixed(1)}`, t('APCA (draft method)')), stat(apcaAdvice(lc), t('APCA guidance')));
        checks.replaceChildren(...[[t('Normal text'), 4.5, 7], [t('Large text'), 3, 4.5], [t('UI components and graphics'), 3, null]].map(([label, aa, aaa]) => {
          const cell = (need) => {
            if (!need) return h('td', '–');
            return h('td', h(`span.status.${r >= need ? 'ok' : 'error'}`, `${r >= need ? '✓' : '✕'} ${r >= need ? t('pass') : t('fail')}`));
          };
          return h('tr', h('th', label), cell(aa), cell(aaa));
        }));
        const buttons = [];
        for (const target of [4.5, 7]) {
          if (r >= target) continue;
          for (const asBg of [false, true]) {
            const fixed = fixContrast(asBg ? bg : fg, asBg ? fg : bg, target, asBg);
            if (!fixed) continue;
            const label = asBg ? t('Background {color} for {ratio}:1', { color: hex(fixed), ratio: target }) : t('Text {color} for {ratio}:1', { color: hex(fixed), ratio: target });
            buttons.push(ctx.button(label, () => {
              if (asBg) { bg = fixed; bgControl.sync(true); } else { fg = fixed; fgControl.sync(true); }
              update();
            }, 'small'));
          }
        }
        fixes.replaceChildren(...buttons);
      }
      root.append(
        h('div.box', h('div.options', fgControl.el, bgControl.el),
          h('div.row', ctx.button(t('Swap colors'), () => { [fg, bg] = [bg, fg]; fgControl.sync(true); bgControl.sync(true); update(); }),
            ctx.copyButton(() => `color: ${hex(fg)};\nbackground-color: ${hex(bg)};`, t('Copy CSS')))),
        preview, stats,
        h('div.table-wrap', h('table', h('thead', h('tr', h('th', ''), h('th', 'AA'), h('th', 'AAA'))), checks)),
        fixes);
      fgControl.sync(true);
      bgControl.sync(true);
      update();
    },
  },
  {
    id: 'contrast-ratio', name: msg('WCAG Contrast Ratio'), cat: 'color', eachLine: false,
    desc: msg('Report the WCAG contrast ratio and pass or fail levels for two colors.'),
    tags: ['accessibility', 'a11y', 'wcag 2.2'],
    placeholder: msg('Text color, then background color.'),
    run: (input) => wcagReport(...pairOf(input)),
    view: pairView,
    example: { in: '#000000 #ffffff', match: /21\.00:1/ },
  },
  {
    id: 'apca-contrast', name: msg('APCA Contrast'), cat: 'color', eachLine: false,
    desc: msg('Calculate the APCA lightness contrast of text on a background. APCA is a draft method, not WCAG 2.'),
    tags: ['wcag 3', 'lc', 'perceptual contrast', 'accessibility'],
    placeholder: msg('Text color, then background color.'),
    run(input) {
      const lc = apca(...pairOf(input));
      return `Lc ${lc.toFixed(1)}\n${apcaAdvice(lc)}`;
    },
    view: pairView,
    example: { in: '#888888 #ffffff', match: /^Lc 63\.1\n/ },
  },
  {
    id: 'accessible-color-fixer', name: msg('Accessible Color Fixer'), cat: 'color', eachLine: false,
    desc: msg('Find the closest shade of your color that passes WCAG contrast, keeping its hue.'),
    tags: ['wcag', 'a11y', 'fix contrast', 'passing color'],
    placeholder: msg('Text color, then background color.'),
    opts: [
      { id: 'target', type: 'select', label: msg('Target'), default: '4.5', choices: [['3', msg('3:1 (large text and UI)')], ['4.5', msg('4.5:1 (AA text)')], ['7', msg('7:1 (AAA text)')]] },
      { id: 'adjust', type: 'select', label: msg('Change'), default: 'text', choices: [['text', msg('Text color')], ['background', msg('Background')]] },
      formatOption(),
    ],
    run(input, o) {
      const [fg, bg] = pairOf(input);
      const asBg = o.adjust === 'background';
      const fixed = fixContrast(asBg ? bg : fg, asBg ? fg : bg, Number(o.target), asBg);
      if (!fixed) throw new ToolError(t('No shade can reach {ratio}:1 against that color. Change the other color too.', { ratio: o.target }));
      return `${format(fixed, o.format)}\n${t('Contrast ratio: {ratio}:1', { ratio: ratioText(asBg ? contrast(fg, fixed) : contrast(fixed, bg)) })}`;
    },
    view(el, output, o, { h, copy, input }) {
      if (typeof input !== 'string' || typeof output !== 'string') return;
      const [fg, bg] = pairOf(input);
      const found = scanColors(output.split('\n')[0])[0];
      if (!found) return;
      const asBg = o.adjust === 'background';
      el.append(h('div.split', h('div', h('h3', t('Before')), textPreview(h, fg, bg)), h('div', h('h3', t('After')), textPreview(h, asBg ? fg : found.color, asBg ? found.color : bg))));
      el.append(swatches(h, copy, [{ color: asBg ? bg : fg }, { color: found.color, copy: found.text }]));
    },
    example: { in: '#999999 #ffffff', match: /^#7[0-9a-f]{5}\n.*4\.5\d:1/ },
  },
  {
    id: 'text-color-for-background', name: msg('Black or White Text?'), cat: 'color', eachLine: false,
    desc: msg('Find out whether black or white text reads better on each background color.'),
    tags: ['readable text color', 'contrast color', 'label color'],
    placeholder: msg('Background colors, one per line.'),
    run: (input) => eachColor(input, (c) => {
      const text = readableOn(c);
      return `${hex(c)} → ${hex(text)} (${ratioText(contrast(text, c))}:1)`;
    }),
    view(el, output, o, { h, copy, input }) {
      if (typeof input !== 'string') return;
      el.append(swatches(h, copy, colorList(input).map((i) => ({ color: i.color, label: t('Sample text') }))));
      colorList(input).forEach((i, n) => {
        const span = el.lastChild.children[n]?.firstChild;
        if (!span) return;
        span.style.setProperty('background', 'transparent');
        span.style.setProperty('color', hex(readableOn(i.color)));
      });
    },
    example: { in: '#ffee00', match: /→ #000000/ },
  },
  {
    id: 'contrast-matrix', name: msg('Contrast Matrix'), cat: 'color', eachLine: false,
    desc: msg('Test every color pair in your palette and see which combinations are accessible.'),
    tags: ['accessibility', 'palette contrast', 'wcag grid'],
    placeholder: msg('Colors, one per line or separated by commas.'),
    opts: [{ id: 'min', type: 'select', label: msg('List pairs from'), default: '4.5', choices: [['1', msg('All pairs')], ['3', msg('3:1 (large text and UI)')], ['4.5', msg('4.5:1 (AA text)')], ['7', msg('7:1 (AAA text)')]] }],
    run(input, o) {
      const colors = colorList(input, { min: 2, max: 24 }).map((i) => i.color);
      const pairs = [];
      for (let i = 0; i < colors.length; i++) {
        for (let k = i + 1; k < colors.length; k++) pairs.push({ a: colors[i], b: colors[k], r: contrast(colors[i], colors[k]) });
      }
      const passing = pairs.filter((p) => p.r >= Number(o.min)).sort((x, y) => y.r - x.r);
      if (!passing.length) return t('No pair reaches that ratio.');
      return passing.map((p) => `${hex(p.a)} + ${hex(p.b)}  ${ratioText(p.r)}:1`).join('\n');
    },
    view(el, output, o, { h, copy, input }) {
      if (typeof input !== 'string') return;
      const colors = colorList(input, { min: 2, max: 24 }).map((i) => i.color);
      const cell = (fg, bg) => {
        const r = contrast(fg, bg);
        const ok = r >= Number(o.min);
        const td = h('td', { title: `${hex(fg)} / ${hex(bg)}`, onclick: () => copy(`color: ${hex(fg)};\nbackground-color: ${hex(bg)};`) },
          h('strong', 'Aa'), ' ', ratioText(r));
        td.style.setProperty('background', hex(bg));
        td.style.setProperty('color', hex(fg));
        td.style.setProperty('cursor', 'pointer');
        if (!ok) td.style.setProperty('opacity', '0.25');
        return td;
      };
      el.append(h('div.table-wrap', h('table', h('tbody',
        h('tr', h('th', ''), colors.map((c) => h('th', hex(c)))),
        colors.map((bg) => h('tr', h('th', hex(bg)), colors.map((fg) => cell(fg, bg))))))));
    },
    example: { in: '#000000 #ffffff #777777', opts: { min: '7' }, out: '#000000 + #ffffff  21.00:1' },
  },
  {
    id: 'color-blindness-simulator', name: msg('Color Blindness Simulator'), cat: 'color', eachLine: false,
    desc: msg('See how your colors look with different kinds of color vision deficiency.'),
    tags: ['accessibility', 'protanopia', 'deuteranopia', 'tritanopia', 'daltonism', 'cvd'],
    placeholder: msg('Colors, one per line or separated by commas.'),
    opts: [{ id: 'severity', type: 'range', label: msg('Severity (%)'), default: 100, min: 0, max: 100 }],
    run(input, o) {
      const colors = colorList(input, { max: 60 }).map((i) => i.color);
      return [`${t('Original')}: ${colors.map(hex).join(' ')}`,
        ...VISION_CHOICES.map(([key, label]) => `${t(label)}: ${colors.map((c) => hex(simulate(c, key, o.severity / 100))).join(' ')}`)].join('\n');
    },
    view(el, output, o, { h, copy }) {
      if (typeof output !== 'string') return;
      for (const row of output.split('\n')) {
        const found = scanColors(row);
        if (!found.length) continue;
        el.append(h('h3', row.slice(0, row.indexOf(': '))), swatches(h, copy, found.map((f) => ({ color: f.color }))));
      }
    },
    example: { in: '#ff0000', match: /: #5f4d00|: #5e4e00|: #6[0-9a-f]{3}00/ },
  },
  {
    id: 'color-blind-palette-check', name: msg('Color Blind Safe Palette Check'), cat: 'color', eachLine: false,
    desc: msg('Find color pairs in your palette that become hard to tell apart with color blindness.'),
    tags: ['accessibility', 'charts', 'distinguishable', 'cvd'],
    placeholder: msg('Colors, one per line or separated by commas.'),
    opts: [{ id: 'threshold', type: 'range', label: msg('Warn below this difference (ΔE 2000)'), default: 11, min: 1, max: 40 }],
    run(input, o) {
      const colors = colorList(input, { min: 2, max: 40 }).map((i) => i.color);
      const problems = [];
      for (const [key, label] of [[null, msg('Typical vision')], ...VISION_CHOICES]) {
        const labs = colors.map((c) => toLab(key ? simulate(c, key) : gamutMap(c)));
        for (let i = 0; i < colors.length; i++) {
          for (let k = i + 1; k < colors.length; k++) {
            const d = deltaE2000(labs[i], labs[k]);
            if (d < o.threshold) problems.push(`${t(label)}: ${hex(colors[i])} + ${hex(colors[k])}  ΔE ${d.toFixed(1)}`);
          }
        }
      }
      return problems.length ? problems.join('\n') : t('Every pair stays distinct.');
    },
    view: inputSwatchView,
    example: { in: '#000000\n#010101', match: /ΔE 0\.\d/ },
  },
  {
    id: 'color-blindness-image', name: msg('Image Color Blindness Preview'), cat: 'color', in: 'file', accept: 'image/*', browser: true, live: false,
    desc: msg('Preview a screenshot or design as people with color vision deficiency see it.'),
    tags: ['accessibility', 'simulate', 'daltonize', 'screenshot'],
    opts: [
      { id: 'type', type: 'select', label: msg('Type'), default: 'deutan', choices: VISION_CHOICES },
      { id: 'severity', type: 'range', label: msg('Severity (%)'), default: 100, min: 0, max: 100 },
    ],
    async run(file, o) {
      let bitmap;
      try { bitmap = await createImageBitmap(new Blob([file.bytes], { type: file.type })); }
      catch { throw new ToolError(t('That image could not be read.')); }
      const fit = Math.min(1, Math.sqrt(24e6 / (bitmap.width * bitmap.height)));
      const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * fit)), Math.max(1, Math.round(bitmap.height * fit)));
      const g = canvas.getContext('2d');
      g.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close?.();
      const image = g.getImageData(0, 0, canvas.width, canvas.height);
      const lin = Float64Array.from({ length: 256 }, (_, i) => toLinear(i / 255));
      const back = new Uint8ClampedArray(4097);
      for (let i = 0; i <= 4096; i++) back[i] = fromLinear(i / 4096) * 255;
      const m = VISION[o.type];
      const s = o.severity / 100;
      const d = image.data;
      for (let p = 0; p < d.length; p += 4) {
        const r = lin[d[p]];
        const gr = lin[d[p + 1]];
        const b = lin[d[p + 2]];
        for (let c = 0; c < 3; c++) {
          const v = m[c][0] * r + m[c][1] * gr + m[c][2] * b;
          const own = c === 0 ? r : c === 1 ? gr : b;
          d[p + c] = back[Math.round(clamp(own + (v - own) * s) * 4096)];
        }
      }
      g.putImageData(image, 0, 0);
      const blob = await canvas.convertToBlob({ type: 'image/png' });
      return makeFile(`${file.name.replace(/\.[^.]*$/, '')}-${o.type}.png`, await blob.arrayBuffer(), 'image/png');
    },
  },
  {
    id: 'delta-e', name: msg('Color Difference (Delta E)'), cat: 'color', eachLine: false,
    desc: msg('Measure how different two colors look with CIEDE2000 and other Delta E formulas.'),
    tags: ['deltae', 'ciede2000', 'color match', 'brand color tolerance'],
    placeholder: msg('Two colors.'),
    run(input) {
      const [a, b] = pairOf(input);
      const x = toLab(a);
      const y = toLab(b);
      const e2000 = deltaE2000(x, y);
      const e76 = Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]);
      const C1 = Math.hypot(x[1], x[2]);
      const dC = C1 - Math.hypot(y[1], y[2]);
      const dH2 = Math.max(0, (x[1] - y[1]) ** 2 + (x[2] - y[2]) ** 2 - dC ** 2);
      const e94 = Math.sqrt((x[0] - y[0]) ** 2 + (dC / (1 + 0.045 * C1)) ** 2 + dH2 / (1 + 0.015 * C1) ** 2);
      const verdict = e2000 < 1 ? t('Not visible to most people') : e2000 < 2 ? t('Visible on close inspection')
        : e2000 < 10 ? t('Visible at a glance') : e2000 < 50 ? t('Clearly different') : t('Very different');
      return `ΔE 2000: ${e2000.toFixed(2)}\nΔE 94: ${e94.toFixed(2)}\nΔE 76: ${e76.toFixed(2)}\nΔE OK: ${deltaOK(a, b).toFixed(4)}\n${verdict}`;
    },
    view: inputSwatchView,
    example: { in: '#000000 #ffffff', match: /ΔE 2000: 100\.00/ },
  },
  {
    id: 'color-gamut-check', name: msg('sRGB and P3 Gamut Check'), cat: 'color', eachLine: false,
    desc: msg('Check whether OKLCH, Lab or P3 colors fit in sRGB and Display P3, and get safe fallbacks.'),
    tags: ['display-p3', 'wide gamut', 'fallback', 'oklch'],
    placeholder: msg('Colors, one per line.'),
    run: (input) => eachColor(input, (c, item) => {
      const where = inGamut(c) ? t('fits sRGB') : inP3(c) ? t('needs Display P3') : t('outside Display P3');
      return `${item.source}: ${where}${inGamut(c) ? '' : ` → ${t('sRGB fallback')} ${hex(c)}`}`;
    }),
    view: inputSwatchView,
    example: { in: 'oklch(70% 0.3 145)\n#ff0000', match: /oklch.*→.*#[0-9a-f]{6}\n#ff0000: fits sRGB/ },
  },
  {
    id: 'oklch-picker', name: msg('OKLCH Color Picker'), cat: 'color',
    desc: msg('Edit lightness, chroma and hue in perceptual OKLCH with gamut warnings.'),
    tags: ['oklch', 'perceptual', 'p3', 'css color 4'],
    ui(root, ctx) {
      const { h } = ctx;
      const start = parseColor(ctx.params.color) || parseColor(ctx.input) || parseColor(ctx.handoff) || parseColor('#7c3aed');
      const v = toOklch(start);
      const preview = h('div.stage');
      const status = h('div.status');
      const code = h('code');
      const fallback = h('code');
      const specs = [[t('Lightness'), 1, 0.001], [t('Chroma'), 0.4, 0.001], [t('Hue'), 360, 0.1]];
      const tracks = specs.map(([label, max, step], i) => {
        const out = h('output');
        const input = h('input', { type: 'range', min: '0', max: String(max), step: String(step), 'aria-label': label });
        const bar = h('div');
        bar.style.setProperty('height', '18px');
        bar.style.setProperty('border-radius', '9px');
        input.value = String(Math.min(max, v[i]));
        input.addEventListener('input', () => { v[i] = Number(input.value); update(); });
        return { el: h('div.field', h('label', label), bar, h('div.range-field', input, out)), out, bar, max };
      });
      function update() {
        const color = fromOklch(v);
        paint(preview, gamutMap(color));
        code.textContent = `oklch(${round(v[0] * 100, 2)}% ${round(v[1], 4)} ${round(v[2], 2)})`;
        fallback.textContent = hex(color);
        status.textContent = inGamut(color) ? t('fits sRGB') : inP3(color) ? t('needs Display P3') : t('outside Display P3');
        status.className = `status ${inGamut(color) ? 'ok' : ''}`;
        tracks.forEach((track, i) => {
          track.out.textContent = String(round(v[i], i === 2 ? 1 : 3));
          const stops = Array.from({ length: 13 }, (_, k) => {
            const w = [...v];
            w[i] = (k / 12) * track.max;
            return hex(fromOklch(w));
          });
          track.bar.style.setProperty('background', `linear-gradient(to right, ${stops.join(', ')})`);
        });
      }
      root.append(h('div.split',
        h('div.box', tracks.map((x) => x.el)),
        h('div.box', preview, status,
          h('div.code-block', h('pre', code), ctx.copyButton(() => code.textContent)),
          h('small', t('sRGB fallback')),
          h('div.code-block', h('pre', fallback), ctx.copyButton(() => fallback.textContent)))));
      update();
    },
  },
  {
    id: 'kelvin-to-rgb', name: msg('Color Temperature to RGB'), cat: 'color',
    desc: msg('Convert a color temperature in kelvin to an approximate screen color.'),
    tags: ['kelvin', 'white balance', 'warm light', 'blackbody'],
    placeholder: msg('Temperature in kelvin, such as 3200'),
    opts: [formatOption()],
    run(input, o) {
      const T = Number(String(input).trim().replace(/\s*k$/i, ''));
      if (!String(input).trim() || !Number.isFinite(T) || T < 1667 || T > 25000) throw new ToolError(t('Enter a temperature from 1667 to 25000 K.'));
      // Cubic fit of the Planckian locus (Kim et al.).
      const x = T <= 4000
        ? -0.2661239e9 / T ** 3 - 0.2343589e6 / T ** 2 + 0.8776956e3 / T + 0.17991
        : -3.0258469e9 / T ** 3 + 2.1070379e6 / T ** 2 + 0.2226347e3 / T + 0.24039;
      const y = T <= 2222 ? -1.1063814 * x ** 3 - 1.3481102 * x ** 2 + 2.18555832 * x - 0.20219683
        : T <= 4000 ? -0.9549476 * x ** 3 - 1.37418593 * x ** 2 + 2.09137015 * x - 0.16748867
          : 3.081758 * x ** 3 - 5.8733867 * x ** 2 + 3.75112997 * x - 0.37001483;
      const lin = mul(XYZ_RGB, [x / y, 1, (1 - x - y) / y]).map((v) => Math.max(0, v));
      const peak = Math.max(...lin);
      return format(ofLinear(lin.map((v) => v / peak)), o.format);
    },
    view: swatchView,
    example: { in: '3200', match: /^#ff[a-f][0-9a-f]{3}$/ },
  },
  exportTool('palette-to-css', msg('Palette to CSS Variables'), msg('Turn a list of colors into CSS custom properties.'), ['custom properties', 'export', 'design tokens'],
    [prefixOption, formatOption()],
    (items, o) => `:root {\n${items.map((i) => `  --${i.name}: ${format(i.color, o.format)};`).join('\n')}\n}`,
    { out: ':root {\n  --color-1: #ff6347;\n  --color-2: #2a9d8f;\n  --color-3: #264653;\n}' }),
  exportTool('palette-to-scss', msg('Palette to SCSS'), msg('Turn a list of colors into SCSS variables and a map.'), ['sass', 'export', 'variables'],
    [prefixOption, formatOption(), { id: 'map', type: 'bool', label: msg('Add a Sass map'), default: true }],
    (items, o) => {
      const vars = items.map((i) => `$${/^\d/.test(i.name) ? 'color-' : ''}${i.name}: ${format(i.color, o.format)};`).join('\n');
      return o.map ? `${vars}\n\n$palette: (\n${items.map((i) => `  "${i.name}": ${format(i.color, o.format)},`).join('\n')}\n);` : vars;
    },
    { match: /\$color-1: #ff6347;[\s\S]*\$palette: \(/ }),
  exportTool('palette-to-json', msg('Palette to JSON'), msg('Export a list of colors as JSON or design tokens.'), ['design tokens', 'export', 'figma tokens'],
    [prefixOption, formatOption(), { id: 'shape', type: 'select', label: msg('Structure'), default: 'map', choices: [['map', msg('Name and value')], ['tokens', msg('Design tokens')], ['array', msg('Array')]] }],
    (items, o) => {
      const value = (i) => format(i.color, o.format);
      const data = o.shape === 'array' ? items.map(value)
        : Object.fromEntries(items.map((i) => [i.name, o.shape === 'tokens' ? { $type: 'color', $value: value(i) } : value(i)]));
      return JSON.stringify(data, null, 2);
    },
    { match: /"color-2": "#2a9d8f"/ }),
  exportTool('palette-to-tailwind', msg('Palette to Tailwind Config'), msg('Export a list of colors as a Tailwind config or @theme block.'), ['tailwind', 'export', 'theme'],
    [prefixOption, formatOption(), { id: 'version', type: 'select', label: msg('Output'), default: 'config', choices: [['config', msg('Tailwind config')], ['theme', 'Tailwind @theme']] }],
    (items, o) => (o.version === 'theme'
      ? `@theme {\n${items.map((i) => `  --color-${i.name.replace(/^color-/, '')}: ${format(i.color, o.format)};`).join('\n')}\n}`
      : `export default {\n  theme: {\n    extend: {\n      colors: {\n${items.map((i) => `        '${i.name}': '${format(i.color, o.format)}',`).join('\n')}\n      },\n    },\n  },\n};`),
    { match: /'color-3': '#264653',/ }),
  {
    ...exportTool('palette-to-svg', msg('Palette to SVG Swatches'), msg('Draw a labelled SVG swatch sheet from a list of colors.'), ['swatch sheet', 'style guide', 'export'],
      [prefixOption, { id: 'columns', type: 'int', label: msg('Columns'), default: 5, min: 1, max: 20 }],
      (items, o) => paletteSvg(items, o.columns), { match: /^<svg[\s\S]*#2a9d8f[\s\S]*<\/svg>$/ }),
    view: (el, output, o, { h }) => svgPreview(el, output, h),
  },
  exportTool('palette-to-gpl', msg('Palette to GPL Swatch File'), msg('Export colors as a .gpl palette for design and painting apps.'), ['gimp palette', 'inkscape', 'krita', 'swatches'],
    [prefixOption, { id: 'title', type: 'text', label: msg('Palette name'), default: 'Blade' }],
    (items, o) => makeFile('palette.gpl', `GIMP Palette\nName: ${o.title.replace(/[\r\n]/g, ' ')}\n#\n${items.map((i) => {
      const c = gamutMap(i.color);
      return `${[c.r, c.g, c.b].map((v) => String(byte(v)).padStart(3)).join(' ')}\t${i.name}`;
    }).join('\n')}\n`, 'text/plain'),
    { match: /^GIMP Palette\nName: Blade\n#\n255 {2}99 {2}71\tcolor-1\n/ }),
  exportTool('palette-to-ase', msg('Palette to ASE Swatch File'), msg('Export colors as an .ase swatch file for design apps.'), ['adobe swatch exchange', 'illustrator', 'photoshop', 'affinity'],
    [prefixOption],
    (items) => makeFile('palette.ase', writeAse(items), 'application/octet-stream'), {}),
  {
    id: 'swatch-file-to-colors', name: msg('Read a Swatch File'), cat: 'color', in: 'file', accept: '.ase,.gpl,.txt,.css,.json,.svg',
    desc: msg('Open an ASE or GPL swatch file and list its colors.'),
    tags: ['import ase', 'import gpl', 'open palette'],
    opts: [{ id: 'names', type: 'bool', label: msg('Include names'), default: true }, formatOption()],
    run: (file, o) => readPaletteFile(file).map((i) => `${o.names && i.name ? `${i.name.replace(/[:\n]/g, ' ')}: ` : ''}${format(i.color, o.format)}`).join('\n'),
    view: swatchView,
    example: { in: 'GIMP Palette\nName: x\n#\n255   0   0\tRed\n', out: 'Red: #ff0000' },
  },
);

export default tools;
