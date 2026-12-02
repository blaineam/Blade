// Design and CSS tools: CSS generators with live previews, layout and print calculators, SVG graphics.
// Every color that reaches CSS or SVG output is parsed and re-formatted first, and names are reduced
// to identifiers, so option values from a link cannot break out of the generated markup.
import { t, msg } from '../core/i18n.js';
import { ToolError, removeAll } from '../core/values.js';
import {
  parseColor, hex, format, mix, ramp, rng, seedOption, clamp, round, toOklch, fromOklch, gamutMap,
  readableOn, colorList, svgPreview,
} from './color.js';

// ---- helpers -----------------------------------------------------------------

const n = (v, d = 3) => round(v, d);

function color(value) {
  const c = parseColor(value);
  if (!c) throw new ToolError(t('"{value}" is not a color.', { value: String(value).slice(0, 60) }));
  return c;
}
const css = (c) => (c.a < 0.9995 ? format(c, 'rgb') : hex(c));
const cssColor = (value) => css(color(value));
const alpha = (c, a) => ({ ...c, a: clamp(c.a * a) });
const shade = (c, delta) => {
  const [L, C, H] = toOklch(c);
  return gamutMap(fromOklch([clamp(L + delta), C, H], c.a));
};

const ident = (s, fallback) => String(s).trim().replace(/[^A-Za-z0-9_-]+/g, '-').replace(/^[-\d]+|-+$/g, '') || fallback;

const rule = (selector, decls) => `${selector} {\n${decls.map(([k, v]) => `  ${k}: ${v};`).join('\n')}\n}`;
const declText = (decls) => decls.map(([k, v]) => `${k}: ${v};`).join('\n');

const styled = (el, styles) => {
  for (const [k, v] of Object.entries(styles)) el.style.setProperty(k, String(v));
  return el;
};
const applyDecls = (el, decls) => {
  for (const [k, v] of decls) el.style.setProperty(k, String(v));
  return el;
};

/** A preview box that wears the generated declarations. */
function boxPreview(el, h, decls, { stage = {}, box = {}, text = '' } = {}) {
  const target = styled(h('div', text), { width: '220px', height: '150px', 'max-width': '100%', display: 'grid', 'place-items': 'center', ...box });
  applyDecls(target, decls);
  el.append(styled(h('div.stage', target), stage));
}

/** Hover states, pseudo-elements and keyframes need a stylesheet: preview them in a script-less frame. */
function frame(el, h, styles, markup, { background = '#f4f6f9', height = 220 } = {}) {
  const sheet = `body{margin:0;padding:16px;box-sizing:border-box;min-height:100vh;display:flex;gap:24px;flex-wrap:wrap;align-items:center;justify-content:center;font-family:system-ui,sans-serif;background:${background}}\n${styles}`.replace(/</g, '');
  const node = h('iframe.sandbox', { sandbox: '', title: t('Preview'), srcdoc: `<!doctype html><meta charset="utf-8"><style>${sheet}</style>${markup}` });
  styled(node, { 'min-height': `${height}px`, height: `${height}px` });
  el.append(node);
}
const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const colorOpt = (id, label, def) => ({ id, type: 'color', label, default: def });
const range = (id, label, def, min, max, step = 1) => ({ id, type: 'range', label, default: def, min, max, step });
const int = (id, label, def, min, max) => ({ id, type: 'int', label, default: def, min, max });
const num = (id, label, def, min, max) => ({ id, type: 'number', label, default: def, min, max });
const select = (id, label, def, choices) => ({ id, type: 'select', label, default: def, choices });
const bool = (id, label, def) => ({ id, type: 'bool', label, default: def });
const textOpt = (id, label, def) => ({ id, type: 'text', label, default: def });

/** A generator with no input. */
const gen = (def) => ({ cat: 'design', in: 'none', tags: [], example: { match: /\S/ }, ...def });
/** A CSS generator whose preview wears the declarations `decls(o)` returns. */
const cssGen = ({ decls, selector = '.element', preview, ...def }) => gen({
  run: (_, o) => rule(selector, decls(o)),
  view: (el, output, o, { h }) => boxPreview(el, h, decls(o), typeof preview === 'function' ? preview(o) : preview),
  ...def,
});

const GRADIENT_BG = 'linear-gradient(135deg, #67e8f9, #a5b4fc 45%, #f0abfc 75%, #fcd34d)';

// ---- gradients ---------------------------------------------------------------

/** Splits on commas that are not inside parentheses. */
function splitTop(text) {
  const out = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    else if (text[i] === ')') depth--;
    else if (depth <= 0 && (text[i] === ',' || text[i] === '\n' || text[i] === ';')) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out.map((s) => s.trim()).filter(Boolean);
}

function parseStops(text) {
  const parts = splitTop(String(text));
  if (parts.length > 32) throw new ToolError(t('Too many colors. The limit is {max}.', { max: 32 }));
  const stops = parts.map((part) => {
    const m = /^(.*?)((?:\s+-?\d+(?:\.\d+)?(?:%|px|deg)?){0,2})$/.exec(part);
    const positions = m[2].trim().split(/\s+/).filter(Boolean).map((p) => (/[a-z%]$/.test(p) ? p : `${p}%`));
    return { color: color(m[1]), positions };
  });
  if (stops.length < 2) throw new ToolError(t('Enter at least {count} colors, one per line or separated by commas.', { count: 2 }));
  return stops;
}

const POSITIONS = [['center', msg('Center')], ['top', msg('Top')], ['bottom', msg('Bottom')], ['left', msg('Left')], ['right', msg('Right')],
  ['top left', msg('Top left')], ['top right', msg('Top right')], ['bottom left', msg('Bottom left')], ['bottom right', msg('Bottom right')]];

const gradientOpts = [
  select('type', msg('Type'), 'linear', [['linear', msg('Linear')], ['radial', msg('Radial')], ['conic', msg('Conic')]]),
  range('angle', msg('Angle'), 135, 0, 360),
  select('shape', msg('Radial shape'), 'circle', [['circle', msg('Circle')], ['ellipse', msg('Ellipse')]]),
  select('position', msg('Center position'), 'center', POSITIONS),
  select('space', msg('Blend in'), 'srgb', [['srgb', 'sRGB'], ['oklab', 'OKLab'], ['oklch', 'OKLCH']]),
  bool('repeat', msg('Repeat'), false),
];

function gradient(stops, o, space = o.space) {
  const list = stops.map((s) => [css(s.color), ...s.positions].join(' ')).join(', ');
  const within = space === 'srgb' ? '' : ` in ${space}`;
  const lead = o.type === 'linear' ? `${o.angle}deg` : o.type === 'radial' ? `${o.shape} at ${o.position}` : `from ${o.angle}deg at ${o.position}`;
  return `${o.repeat ? 'repeating-' : ''}${o.type}-gradient(${lead}${within}, ${list})`;
}
function gradientCss(stops, o) {
  const decls = [['background', gradient(stops, o, 'srgb')]];
  if (o.space !== 'srgb') decls.push(['background', gradient(stops, o)]);
  return declText(decls);
}
const gradientView = (el, output, o, { h }) => {
  if (typeof output !== 'string') return;
  const target = styled(h('div.stage'), { 'min-height': '260px' });
  for (const line of output.split('\n')) {
    const m = /^background: (.*);$/.exec(line);
    if (m) target.style.setProperty('background', m[1]);
  }
  el.append(target);
};

function meshLayers(o) {
  const colors = splitTop(o.colors).map(color);
  if (!colors.length) throw new ToolError(t('Enter a color, such as #ff8800, rgb(255, 136, 0) or tomato.'));
  const random = rng(o.seed);
  const layers = Array.from({ length: o.points }, (_, i) => {
    const c = colors[i % colors.length];
    return `radial-gradient(at ${Math.round(random() * 100)}% ${Math.round(random() * 100)}%, ${css(c)} 0px, ${css(alpha(c, 0))} ${o.spread}%)`;
  });
  return [['background-color', cssColor(o.background)], ['background-image', layers.join(',\n    ')]];
}

// ---- shadows and shapes ------------------------------------------------------

function shadowDecls(o) {
  const c = color(o.color);
  const layers = Array.from({ length: o.layers }, (_, i) => {
    // Later layers are larger and softer, which reads more like real light than one flat shadow.
    const f = o.layers === 1 ? 1 : ((i + 1) / o.layers) ** 2;
    return `${o.inset ? 'inset ' : ''}${n(o.x * f, 1)}px ${n(o.y * f, 1)}px ${n(o.blur * f, 1)}px ${n(o.spread * f, 1)}px ${css(alpha(c, o.opacity / 100))}`;
  });
  return [['box-shadow', layers.join(',\n    ')]];
}

function textShadow(o) {
  const c = color(o.color);
  const shadow = css(alpha(c, o.opacity / 100));
  const { x, y, blur } = o;
  if (o.style === 'neon') return [1, 2, 4, 8].map((k) => `0 0 ${n(Math.max(2, blur) * k * 0.6, 1)}px ${shadow}`).join(', ');
  if (o.style === 'extrude') {
    const depth = Math.max(1, Math.min(30, Math.round(Math.max(Math.abs(x), Math.abs(y)))));
    return Array.from({ length: depth }, (_, i) => `${n((x * (i + 1)) / depth, 1)}px ${n((y * (i + 1)) / depth, 1)}px 0 ${shadow}`).join(', ');
  }
  if (o.style === 'outline') {
    const w = Math.max(1, Math.abs(x));
    return [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]].map(([a, b]) => `${a * w}px ${b * w}px 0 ${shadow}`).join(', ');
  }
  if (o.style === 'retro') return `${x}px ${y}px 0 ${shadow}, ${x * 2}px ${y * 2}px 0 ${css(alpha(c, o.opacity / 200))}`;
  return `${x}px ${y}px ${blur}px ${shadow}`;
}

const polygon = (points) => `polygon(${points.map(([x, y]) => `${n(x, 2)}% ${n(y, 2)}%`).join(', ')})`;
const ring = (count, radiusAt, turn = 0) => Array.from({ length: count }, (_, i) => {
  const a = ((i / count) * 360 + turn - 90) * (Math.PI / 180);
  const r = radiusAt(i);
  return [50 + r * Math.cos(a), 50 + r * Math.sin(a)];
});
const SHAPES = [
  ['polygon', msg('Regular polygon')], ['star', msg('Star')], ['circle', msg('Circle')], ['ellipse', msg('Ellipse')], ['rounded', msg('Rounded rectangle')],
  ['triangle', msg('Triangle')], ['rhombus', msg('Diamond')], ['trapezoid', msg('Trapezoid')], ['parallelogram', msg('Parallelogram')],
  ['arrow', msg('Arrow')], ['chevron', msg('Chevron')], ['cross', msg('Cross')], ['message', msg('Speech bubble')], ['bevel', msg('Bevelled corners')],
  ['notch', msg('Notched corners')], ['slant', msg('Slanted section')],
];
function clipShape(o) {
  const k = o.size;
  switch (o.shape) {
    case 'polygon': return polygon(ring(o.sides, () => 50, o.rotate));
    case 'star': return polygon(ring(o.sides * 2, (i) => (i % 2 ? k / 2 : 50), o.rotate));
    case 'circle': return `circle(${k}% at 50% 50%)`;
    case 'ellipse': return `ellipse(50% ${k}% at 50% 50%)`;
    case 'rounded': return `inset(${n(k / 10, 1)}% round ${n(k / 3, 1)}px)`;
    case 'triangle': return polygon([[50, 0], [100, 100], [0, 100]]);
    case 'rhombus': return polygon([[50, 0], [100, 50], [50, 100], [0, 50]]);
    case 'trapezoid': return polygon([[k / 3, 0], [100 - k / 3, 0], [100, 100], [0, 100]]);
    case 'parallelogram': return polygon([[k / 3, 0], [100, 0], [100 - k / 3, 100], [0, 100]]);
    case 'arrow': return polygon([[0, 25], [60, 25], [60, 0], [100, 50], [60, 100], [60, 75], [0, 75]]);
    case 'chevron': return polygon([[0, 0], [75, 0], [100, 50], [75, 100], [0, 100], [25, 50]]);
    case 'cross': return polygon([[35, 0], [65, 0], [65, 35], [100, 35], [100, 65], [65, 65], [65, 100], [35, 100], [35, 65], [0, 65], [0, 35], [35, 35]]);
    case 'message': return polygon([[0, 0], [100, 0], [100, 75], [45, 75], [25, 100], [25, 75], [0, 75]]);
    case 'bevel': { const b = k / 4; return polygon([[b, 0], [100 - b, 0], [100, b], [100, 100 - b], [100 - b, 100], [b, 100], [0, 100 - b], [0, b]]); }
    case 'notch': { const b = k / 4; return polygon([[b, 0], [100 - b, 0], [100 - b, b], [100, b], [100, 100 - b], [100 - b, 100 - b], [100 - b, 100], [b, 100], [b, 100 - b], [0, 100 - b], [0, b], [b, b]]); }
    default: return polygon([[0, 0], [100, 0], [100, 100 - k / 3], [0, 100]]);
  }
}

function neuDecls(o) {
  const base = color(o.color);
  const dark = hex(shade(base, -o.intensity / 300));
  const light = hex(shade(base, o.intensity / 300));
  const d = o.distance;
  const inset = o.shape === 'pressed' ? 'inset ' : '';
  let background = hex(base);
  if (o.shape === 'concave') background = `linear-gradient(145deg, ${hex(shade(base, -0.04))}, ${hex(shade(base, 0.04))})`;
  if (o.shape === 'convex') background = `linear-gradient(145deg, ${hex(shade(base, 0.04))}, ${hex(shade(base, -0.04))})`;
  return [
    ['border-radius', `${o.radius}px`],
    ['background', background],
    ['box-shadow', `${inset}${d}px ${d}px ${d * 2}px ${dark},\n    ${inset}-${d}px -${d}px ${d * 2}px ${light}`],
  ];
}

// ---- animation, loaders and controls -----------------------------------------

const ANIMATIONS = {
  'fade-in': [msg('Fade in'), 'from { opacity: 0; } to { opacity: 1; }'],
  'slide-up': [msg('Slide up'), 'from { opacity: 0; transform: translateY(24px); } to { opacity: 1; transform: none; }'],
  'slide-in': [msg('Slide in from the left'), 'from { opacity: 0; transform: translateX(-48px); } to { opacity: 1; transform: none; }'],
  'zoom-in': [msg('Zoom in'), 'from { opacity: 0; transform: scale(0.6); } to { opacity: 1; transform: none; }'],
  pop: [msg('Pop'), '0% { transform: scale(0.8); } 60% { transform: scale(1.08); } 100% { transform: scale(1); }'],
  bounce: [msg('Bounce'), '0%, 100% { transform: translateY(0); } 40% { transform: translateY(-28px); } 60% { transform: translateY(-14px); }'],
  pulse: [msg('Pulse'), '0%, 100% { transform: scale(1); } 50% { transform: scale(1.08); }'],
  heartbeat: [msg('Heartbeat'), '0%, 40%, 100% { transform: scale(1); } 14% { transform: scale(1.18); } 28% { transform: scale(1); } 32% { transform: scale(1.12); }'],
  shake: [msg('Shake'), '0%, 100% { transform: translateX(0); } 20%, 60% { transform: translateX(-10px); } 40%, 80% { transform: translateX(10px); }'],
  wiggle: [msg('Wiggle'), '0%, 100% { transform: rotate(0); } 25% { transform: rotate(-6deg); } 75% { transform: rotate(6deg); }'],
  spin: [msg('Spin'), 'to { transform: rotate(360deg); }'],
  flip: [msg('Flip'), 'from { transform: perspective(600px) rotateY(0); } to { transform: perspective(600px) rotateY(360deg); }'],
  float: [msg('Float'), '0%, 100% { transform: translateY(0); } 50% { transform: translateY(-12px); }'],
  swing: [msg('Swing'), '20% { transform: rotate(15deg); } 40% { transform: rotate(-10deg); } 60% { transform: rotate(5deg); } 80% { transform: rotate(-5deg); } 100% { transform: rotate(0); }'],
};
const EASINGS = ['ease', 'linear', 'ease-in', 'ease-out', 'ease-in-out', 'cubic-bezier(0.34, 1.56, 0.64, 1)'];

function animationCss(o) {
  const frames = ANIMATIONS[o.preset][1].replace(/\} (?=[\d a-z%,]+\{)/g, '}\n  ');
  const name = o.preset;
  const count = o.iterations === 0 ? 'infinite' : o.iterations;
  const reduced = o.reduced ? '\n\n@media (prefers-reduced-motion: reduce) {\n  .animate { animation: none; }\n}' : '';
  return `@keyframes ${name} {\n  ${frames}\n}\n\n.animate {\n  animation: ${name} ${o.duration}s ${o.easing} ${o.delay}s ${count} both;\n}${reduced}`;
}

function loaderCss(o) {
  const c = cssColor(o.color);
  const s = o.size;
  const d = o.speed;
  const faded = css(alpha(color(o.color), 0.2));
  const b = Math.max(2, Math.round(s / 8));
  const part = Math.round(s / 4);
  switch (o.style) {
    case 'ring': return { html: '<div class="loader"></div>', css: `.loader {\n  width: ${s}px;\n  height: ${s}px;\n  border-radius: 50%;\n  background: conic-gradient(${css(alpha(color(o.color), 0))}, ${c});\n  -webkit-mask: radial-gradient(farthest-side, transparent calc(100% - ${b}px), #000 calc(100% - ${b - 1}px));\n  mask: radial-gradient(farthest-side, transparent calc(100% - ${b}px), #000 calc(100% - ${b - 1}px));\n  animation: loader ${d}s linear infinite;\n}\n\n@keyframes loader {\n  to { transform: rotate(1turn); }\n}` };
    case 'dots': return { html: '<div class="loader"><span></span><span></span><span></span></div>', css: `.loader {\n  display: flex;\n  gap: ${Math.round(part / 2)}px;\n}\n\n.loader span {\n  width: ${part}px;\n  height: ${part}px;\n  border-radius: 50%;\n  background: ${c};\n  animation: loader ${d}s ease-in-out infinite;\n}\n\n.loader span:nth-child(2) { animation-delay: ${n(d * 0.16, 2)}s; }\n.loader span:nth-child(3) { animation-delay: ${n(d * 0.32, 2)}s; }\n\n@keyframes loader {\n  0%, 80%, 100% { transform: scale(0.4); opacity: 0.4; }\n  40% { transform: scale(1); opacity: 1; }\n}` };
    case 'bars': return { html: '<div class="loader"><span></span><span></span><span></span><span></span></div>', css: `.loader {\n  display: flex;\n  align-items: center;\n  gap: ${Math.max(2, Math.round(s / 12))}px;\n  height: ${s}px;\n}\n\n.loader span {\n  width: ${Math.max(3, Math.round(s / 8))}px;\n  height: 100%;\n  background: ${c};\n  animation: loader ${d}s ease-in-out infinite;\n}\n\n.loader span:nth-child(2) { animation-delay: ${n(d * 0.12, 2)}s; }\n.loader span:nth-child(3) { animation-delay: ${n(d * 0.24, 2)}s; }\n.loader span:nth-child(4) { animation-delay: ${n(d * 0.36, 2)}s; }\n\n@keyframes loader {\n  0%, 100% { transform: scaleY(0.35); }\n  50% { transform: scaleY(1); }\n}` };
    case 'pulse': return { html: '<div class="loader"></div>', css: `.loader {\n  width: ${s}px;\n  height: ${s}px;\n  border-radius: 50%;\n  background: ${c};\n  animation: loader ${d}s ease-out infinite;\n}\n\n@keyframes loader {\n  from { transform: scale(0); opacity: 1; }\n  to { transform: scale(1); opacity: 0; }\n}` };
    case 'progress': return { html: '<div class="loader"></div>', css: `.loader {\n  width: ${s * 4}px;\n  max-width: 100%;\n  height: ${b}px;\n  border-radius: ${b}px;\n  background: linear-gradient(${c} 0 0) no-repeat ${faded};\n  background-size: 40% 100%;\n  animation: loader ${d}s ease-in-out infinite alternate;\n}\n\n@keyframes loader {\n  from { background-position: 0 0; }\n  to { background-position: 100% 0; }\n}` };
    default: return { html: '<div class="loader"></div>', css: `.loader {\n  width: ${s}px;\n  height: ${s}px;\n  box-sizing: border-box;\n  border: ${b}px solid ${faded};\n  border-top-color: ${c};\n  border-radius: 50%;\n  animation: loader ${d}s linear infinite;\n}\n\n@keyframes loader {\n  to { transform: rotate(360deg); }\n}` };
  }
}

function toggleCss(o) {
  const w = o.width;
  const hgt = Math.round(w * 0.56);
  const pad = Math.max(2, Math.round(hgt / 10));
  const knob = hgt - pad * 2;
  return `.toggle {\n  appearance: none;\n  -webkit-appearance: none;\n  position: relative;\n  width: ${w}px;\n  height: ${hgt}px;\n  margin: 0;\n  border-radius: ${o.square ? 6 : hgt}px;\n  background: ${cssColor(o.off)};\n  cursor: pointer;\n  transition: background 0.2s;\n}\n\n.toggle::before {\n  content: "";\n  position: absolute;\n  top: ${pad}px;\n  left: ${pad}px;\n  width: ${knob}px;\n  height: ${knob}px;\n  border-radius: ${o.square ? '4px' : '50%'};\n  background: ${cssColor(o.knob)};\n  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);\n  transition: transform 0.2s;\n}\n\n.toggle:checked { background: ${cssColor(o.on)}; }\n.toggle:checked::before { transform: translateX(${w - knob - pad * 2}px); }\n.toggle:focus-visible { outline: 2px solid ${cssColor(o.on)}; outline-offset: 2px; }\n.toggle:disabled { opacity: 0.5; cursor: not-allowed; }\n\n@media (prefers-reduced-motion: reduce) {\n  .toggle, .toggle::before { transition: none; }\n}`;
}

function buttonCss(o) {
  const c = color(o.color);
  const text = hex(readableOn(c));
  const base = [['display', 'inline-flex'], ['align-items', 'center'], ['gap', '8px'], ['padding', `${o.padding}px ${o.padding * 2}px`], ['border', '2px solid transparent'], ['border-radius', `${o.radius}px`], ['font', '600 1rem/1.2 system-ui, sans-serif'], ['cursor', 'pointer'], ['transition', 'transform 0.15s, box-shadow 0.15s, filter 0.15s, background 0.15s']];
  let look;
  let hover = [['filter', 'brightness(1.1)']];
  let active = [['transform', 'translateY(1px)']];
  if (o.style === 'outline') { look = [['background', 'transparent'], ['border-color', css(c)], ['color', css(c)]]; hover = [['background', css(c)], ['color', text]]; }
  else if (o.style === 'soft') { look = [['background', css(alpha(c, 0.15))], ['color', hex(shade(c, -0.12))]]; hover = [['background', css(alpha(c, 0.25))]]; }
  else if (o.style === 'gradient') look = [['background', `linear-gradient(135deg, ${css(c)}, ${css(gamutMap(fromOklch([toOklch(c)[0], toOklch(c)[1], (toOklch(c)[2] + 55) % 360])))})`], ['color', text]];
  else if (o.style === '3d') { look = [['background', css(c)], ['color', text], ['box-shadow', `0 5px 0 ${hex(shade(c, -0.18))}`]]; active = [['transform', 'translateY(4px)'], ['box-shadow', `0 1px 0 ${hex(shade(c, -0.18))}`]]; }
  else if (o.style === 'glow') { look = [['background', css(c)], ['color', text], ['box-shadow', `0 0 12px ${css(alpha(c, 0.6))}`]]; hover = [['box-shadow', `0 0 24px ${css(alpha(c, 0.9))}`]]; }
  else { look = [['background', css(c)], ['color', text]]; hover = [['filter', 'brightness(1.1)'], ['box-shadow', `0 6px 16px ${css(alpha(c, 0.35))}`]]; }
  return [rule('.button', [...base, ...look]), rule('.button:hover', hover), rule('.button:active', active), rule('.button:focus-visible', [['outline', `3px solid ${css(alpha(c, 0.6))}`], ['outline-offset', '2px']])].join('\n\n');
}

const SIDES = [['top', msg('Top')], ['right', msg('Right')], ['bottom', msg('Bottom')], ['left', msg('Left')]];
const OPPOSITE = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };

function patternDecls(o) {
  const a = cssColor(o.color);
  const b = cssColor(o.background);
  const s = o.size;
  const set = (image, extra = []) => [['background-color', b], ['background-image', image], ...extra];
  switch (o.pattern) {
    case 'dots': return set(`radial-gradient(${a} ${n(s / 8, 1)}px, transparent ${n(s / 8 + 0.5, 1)}px)`, [['background-size', `${s}px ${s}px`]]);
    case 'grid': return set(`linear-gradient(${a} 1px, transparent 1px),\n    linear-gradient(90deg, ${a} 1px, transparent 1px)`, [['background-size', `${s}px ${s}px`]]);
    case 'checker': return set(`repeating-conic-gradient(${a} 0% 25%, transparent 0% 50%)`, [['background-size', `${s}px ${s}px`]]);
    case 'zigzag': return set(`linear-gradient(135deg, ${a} 25%, transparent 25%),\n    linear-gradient(225deg, ${a} 25%, transparent 25%),\n    linear-gradient(45deg, ${a} 25%, transparent 25%),\n    linear-gradient(315deg, ${a} 25%, transparent 25%)`, [['background-position', `${s / 2}px 0, ${s / 2}px 0, 0 0, 0 0`], ['background-size', `${s}px ${s}px`]]);
    case 'lines': return set(`repeating-linear-gradient(0deg, ${a} 0 1px, transparent 1px ${s}px)`);
    default: return set(`repeating-linear-gradient(45deg, ${a} 0 ${n(s / 2, 1)}px, transparent ${n(s / 2, 1)}px ${s}px)`);
  }
}

// ---- layout and type ---------------------------------------------------------

const RATIOS = [['1.067', msg('Minor second (1.067)')], ['1.125', msg('Major second (1.125)')], ['1.2', msg('Minor third (1.2)')],
  ['1.25', msg('Major third (1.25)')], ['1.333', msg('Perfect fourth (1.333)')], ['1.414', msg('Augmented fourth (1.414)')],
  ['1.5', msg('Perfect fifth (1.5)')], ['1.618', msg('Golden ratio (1.618)')]];

export function fluid(minPx, maxPx, minVw, maxVw, base = 16) {
  const rem = (v) => `${n(v / base, 4)}rem`;
  if (maxVw <= minVw) throw new ToolError(t('The largest viewport must be wider than the smallest.'));
  const slope = (maxPx - minPx) / (maxVw - minVw);
  const intercept = minPx - slope * minVw;
  if (Math.abs(slope) < 1e-9) return rem(minPx);
  const middle = `${rem(intercept)} ${slope < 0 ? '-' : '+'} ${n(Math.abs(slope) * 100, 4)}vw`;
  return `clamp(${rem(Math.min(minPx, maxPx))}, ${middle}, ${rem(Math.max(minPx, maxPx))})`;
}

function typeSteps(o) {
  const ratio = Number(o.ratio);
  const names = { '-3': '2xs', '-2': 'xs', '-1': 'sm', 0: 'base', 1: 'md', 2: 'lg', 3: 'xl' };
  return Array.from({ length: o.up + o.down + 1 }, (_, k) => {
    const i = o.up - k;
    return { name: names[i] || (i > 3 ? `${i - 2}xl` : `n${-i}`), step: i, px: o.base * ratio ** i, small: o.fluid ? o.minBase * Number(o.minRatio) ** i : 0 };
  });
}

const UNIT_PX = { px: 1, pt: 96 / 72, pc: 16, in: 96, cm: 96 / 2.54, mm: 96 / 25.4, q: 96 / 101.6 };

function numbersIn(text, count, hint) {
  const found = String(text).match(/-?\d+(?:\.\d+)?|-?\.\d+/g)?.map(Number).filter(Number.isFinite) || [];
  if (found.length < count) throw new ToolError(hint);
  return found;
}

function sizeOf(text) {
  const [w, hgt] = numbersIn(text, 2, t('Enter a width and a height, such as 1920x1080.'));
  if (!(w > 0 && hgt > 0 && w <= 1e7 && hgt <= 1e7)) throw new ToolError(t('Enter a width and a height, such as 1920x1080.'));
  return [w, hgt];
}
const gcd = (a, b) => (b ? gcd(b, a % b) : a);

const LENGTHS = [['mm', 'mm'], ['cm', 'cm'], ['in', msg('inches')]];
const MM = { mm: 1, cm: 10, in: 25.4 };
const toPx = (mm, dpi) => Math.round((mm / 25.4) * dpi);

// [name, width mm, height mm]
const PAPER = {
  a: [['A0', 841, 1189], ['A1', 594, 841], ['A2', 420, 594], ['A3', 297, 420], ['A4', 210, 297], ['A5', 148, 210], ['A6', 105, 148], ['A7', 74, 105], ['A8', 52, 74]],
  b: [['B0', 1000, 1414], ['B1', 707, 1000], ['B2', 500, 707], ['B3', 353, 500], ['B4', 250, 353], ['B5', 176, 250], ['B6', 125, 176]],
  c: [['C3', 324, 458], ['C4', 229, 324], ['C5', 162, 229], ['C6', 114, 162], ['DL', 110, 220]],
  us: [['Half Letter', 139.7, 215.9], ['Executive', 184.15, 266.7], ['Letter', 215.9, 279.4], ['Legal', 215.9, 355.6], ['Tabloid', 279.4, 431.8], ['ANSI C', 431.8, 558.8], ['ANSI D', 558.8, 863.6], ['ANSI E', 863.6, 1117.6]],
  photo: [['4×6 in', 101.6, 152.4], ['5×7 in', 127, 177.8], ['8×10 in', 203.2, 254], ['11×14 in', 279.4, 355.6], ['16×20 in', 406.4, 508], ['18×24 in', 457.2, 609.6], ['24×36 in', 609.6, 914.4]],
  cards: [['US 3.5×2 in', 88.9, 50.8], ['EU 85×55', 85, 55], ['ISO ID-1', 85.6, 53.98], ['JP 91×55', 91, 55]],
};

const BREAKPOINTS = {
  tailwind: [['sm', 640], ['md', 768], ['lg', 1024], ['xl', 1280], ['2xl', 1536]],
  bootstrap: [['sm', 576], ['md', 768], ['lg', 992], ['xl', 1200], ['xxl', 1400]],
  material: [['sm', 600], ['md', 840], ['lg', 1200], ['xl', 1600]],
  simple: [['tablet', 600], ['laptop', 1024], ['desktop', 1440]],
};

// [name, CSS width, CSS height, device pixel ratio]: portrait for handhelds, typical default scaling.
const DEVICES = {
  phone: [['iPhone SE (3rd)', 375, 667, 2], ['iPhone 13 mini', 375, 812, 3], ['iPhone 14', 390, 844, 3], ['iPhone 16', 393, 852, 3], ['iPhone 17 / 16 Pro', 402, 874, 3], ['iPhone Air', 420, 912, 3], ['iPhone 16 Plus', 430, 932, 3], ['iPhone 17 Pro Max', 440, 956, 3], ['Galaxy S24', 360, 780, 3], ['Pixel 8', 412, 915, 2.625]],
  tablet: [['iPad mini (A17 Pro)', 744, 1133, 2], ['iPad (A16)', 820, 1180, 2], ['iPad Air 11"', 820, 1180, 2], ['iPad Pro 11" (M4)', 834, 1210, 2], ['iPad Air 13"', 1024, 1366, 2], ['iPad Pro 13" (M4)', 1032, 1376, 2]],
  desktop: [['HD laptop', 1366, 768, 1], ['MacBook Air 13"', 1470, 956, 2], ['MacBook Pro 14"', 1512, 982, 2], ['MacBook Pro 16"', 1728, 1117, 2], ['Full HD', 1920, 1080, 1], ['QHD', 2560, 1440, 1], ['4K @ 150%', 2560, 1440, 1.5]],
};

const tableView = (el, rows, head, h, copy) => {
  el.append(h('div.table-wrap', h('table',
    h('thead', h('tr', head.map((x) => h('th', x)))),
    h('tbody', rows.map((cells) => h('tr', cells.map((x) => h('td', { onclick: () => copy(String(x)), style: { cursor: 'pointer' } }, String(x)))))))));
};
/** Tab-separated output stays easy to paste into a spreadsheet; the view draws it as a table. */
const tsvView = (el, output, o, { h, copy }) => {
  if (typeof output !== 'string') return;
  const [head, ...rows] = output.split('\n').map((r) => r.split('\t'));
  tableView(el, rows, head, h, copy);
};

// ---- SVG ---------------------------------------------------------------------

const svg = (width, height, body, extra = '') => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"${extra}>\n${body}\n</svg>`;
/** SVG paints as separate fill and opacity attributes, which every design app understands. */
const ink = (c, attr = 'fill') => {
  const value = hex({ ...c, a: 1 });
  return `${attr}="${value}"${c.a < 0.9995 ? ` ${attr}-opacity="${n(c.a)}"` : ''}`;
};
const svgView = (el, output, o, { h }) => svgPreview(el, output, h);
const svgGen = (def) => gen({ view: svgView, example: { match: /^<svg[\s\S]*<\/svg>$/ }, ...def });

/** A smooth closed (or open) curve through the points, as cubic Béziers (Catmull-Rom). */
function smooth(points, closed) {
  const count = points.length;
  const at = (i) => points[closed ? (i + count) % count : clamp(i, 0, count - 1)];
  let d = `M${n(points[0][0], 1)} ${n(points[0][1], 1)}`;
  for (let i = 0; i < (closed ? count : count - 1); i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)];
    d += `C${n(p1[0] + (p2[0] - p0[0]) / 6, 1)} ${n(p1[1] + (p2[1] - p0[1]) / 6, 1)} ${n(p2[0] - (p3[0] - p1[0]) / 6, 1)} ${n(p2[1] - (p3[1] - p1[1]) / 6, 1)} ${n(p2[0], 1)} ${n(p2[1], 1)}`;
  }
  return closed ? `${d}Z` : d;
}

function wavePath(width, height, waves, amplitude, style, random, jitter, mid) {
  const count = waves * 2;
  const points = Array.from({ length: count + 1 }, (_, i) => [
    (width * i) / count,
    clamp(mid + (i % 2 ? -1 : 1) * amplitude * (1 - jitter * random()), 0, height),
  ]);
  let top;
  if (style === 'sharp') top = `M${points.map(([x, y]) => `${n(x, 1)} ${n(y, 1)}`).join('L')}`;
  else if (style === 'steps') {
    top = `M0 ${n(points[0][1], 1)}${points.slice(1).map(([x, y]) => `H${n(x, 1)}V${n(y, 1)}`).join('')}`;
  } else top = smooth(points, false);
  return `${top}L${width} ${height}L0 ${height}Z`;
}

export function svgDataUri(source) {
  let s = removeAll(removeAll(source.trim(), /<\?xml[\s\S]*?\?>/), /<!--[\s\S]*?-->/g).trim();
  if (!/^<svg[\s>]/i.test(s)) throw new ToolError(t('Paste SVG markup that starts with <svg.'));
  if (!/^<svg[^>]*\sxmlns=/i.test(s)) s = s.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  s = s.replace(/>\s+</g, '><').replace(/\s+/g, ' ');
  if (!s.includes("'")) s = s.replace(/"/g, "'");
  return `data:image/svg+xml,${s.replace(/[%#<>"{}|\\^`]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`)}`;
}

const XML_TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<![^>]*>|<\/[A-Za-z_][\w:.-]*\s*>|<[A-Za-z_][\w:.-]*(?:\s+[^\s=/<>"']+(?:\s*=\s*(?:"[^"]*"|'[^']*'))?)*\s*\/?>|[^<]+/y;
const camel = (s) => s.replace(/[-:]([a-z])/g, (m, c) => c.toUpperCase());
const jsString = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\r?\n/g, '\\n')}'`;
const decodeXml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
  if (e[0] !== '#') return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e.toLowerCase()];
  const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return code <= 0x10ffff ? String.fromCodePoint(code) : m;
});

function svgToJsx(source, o) {
  const text = source.trim();
  const out = [];
  let depth = 0;
  let root = false;
  let skip = 0;
  XML_TOKEN.lastIndex = 0;
  while (XML_TOKEN.lastIndex < text.length) {
    const m = XML_TOKEN.exec(text);
    if (!m) throw new ToolError(t('That SVG markup could not be parsed.'));
    const token = m[0];
    if (/^<(!--|\?)/.test(token) || (token.startsWith('<!') && !token.startsWith('<![CDATA['))) continue;
    const close = /^<\/([\w:.-]+)/.exec(token);
    const open = /^<([A-Za-z_][\w:.-]*)/.exec(token);
    const self = /\/>$/.test(token);
    if (skip) {
      if (close) skip--;
      else if (open && !self) skip++;
      continue;
    }
    const pad = () => '  '.repeat(depth + 2);
    if (close) {
      depth = Math.max(0, depth - 1);
      out.push(`${pad()}</${close[1]}>`);
    } else if (open) {
      const tag = open[1];
      if (/^script$/i.test(tag) || tag.includes(':')) { if (!self) skip = 1; continue; }
      if (!root && tag.toLowerCase() !== 'svg') throw new ToolError(t('Paste SVG markup that starts with <svg.'));
      const attrs = [];
      for (const a of token.slice(tag.length + 1).matchAll(/([^\s=/<>"']+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'))?/g)) {
        let [, name] = a;
        const value = decodeXml(a[2] ?? a[3] ?? '');
        if (/^on/i.test(name) || /^(inkscape|sodipodi)[:]/.test(name) || /^xmlns:(inkscape|sodipodi|dc|cc|rdf)$/.test(name)) continue;
        if (!/^[A-Za-z_][\w:.-]*$/.test(name)) continue;
        if (!root && o.size && (name === 'width' || name === 'height')) continue;
        if (name === 'style') {
          const props = value.split(';').map((d) => d.split(/:(.*)/s)).filter((d) => d[1] !== undefined && d[0].trim())
            .map(([k, v]) => {
              const key = k.trim();
              return `${key.startsWith('--') ? jsString(key) : /^[a-z-]+$/i.test(key) ? camel(key.replace(/^-ms-/, 'ms-')).replace(/^-/, '').replace(/^./, (c) => (key.startsWith('-') && !key.startsWith('-ms-') ? c.toUpperCase() : c)) : jsString(key)}: ${jsString(v.trim())}`;
            });
          attrs.push(`style={{ ${props.join(', ')} }}`);
          continue;
        }
        if (name === 'class') name = 'className';
        else if (!/^(data|aria)-/.test(name)) name = camel(name);
        let literal = /["\\\n&{}<>]/.test(value) ? `{${jsString(value)}}` : `"${value}"`;
        if (o.currentColor && /^(fill|stroke)$/.test(name) && !/^(none|currentColor|transparent|inherit|url\()/i.test(value)) literal = '"currentColor"';
        attrs.push(`${name}=${literal}`);
      }
      if (!root) {
        root = true;
        if (o.size) attrs.push('width={size}', 'height={size}');
        attrs.push('{...props}');
      }
      out.push(`${pad()}<${[tag, ...attrs].join(' ')}${self ? ' /' : ''}>`);
      if (!self) depth++;
    } else {
      const raw = token.startsWith('<![CDATA[') ? token.slice(9, -3) : decodeXml(token);
      if (raw.trim()) out.push(`${'  '.repeat(depth + 2)}{${jsString(raw.trim())}}`);
    }
  }
  if (!root) throw new ToolError(t('Paste SVG markup that starts with <svg.'));
  let name = String(o.component).replace(/[^A-Za-z0-9]+(.)?/g, (m, c) => (c || '').toUpperCase()).replace(/^\d+/, '');
  name = name ? name[0].toUpperCase() + name.slice(1) : 'Icon';
  const params = o.size ? `{ size = 24, ...props }` : 'props';
  const types = !o.typescript ? '' : o.size ? `: SVGProps<SVGSVGElement> & { size?: number | string }` : ': SVGProps<SVGSVGElement>';
  const head = o.typescript ? "import type { SVGProps } from 'react';\n\n" : '';
  return `${head}export default function ${name}(${params}${types}) {\n  return (\n${out.join('\n')}\n  );\n}`;
}

// ---- SVG path data -----------------------------------------------------------

const ARGS = { M: 2, L: 2, H: 1, V: 1, C: 6, S: 4, Q: 4, T: 2, A: 7, Z: 0 };

/** Path data as [{cmd, rel, args}], one entry per command, implicit repeats expanded. */
export function parsePath(source) {
  let text = String(source).trim();
  const attr = /(?:^|\s)d\s*=\s*(?:"([^"]*)"|'([^']*)')/.exec(text);
  if (attr) text = attr[1] ?? attr[2];
  const bad = () => new ToolError(t('That is not valid SVG path data.'));
  if (!/^\s*[Mm]/.test(text) || text.length > 200_000) throw bad();
  let i = 0;
  const skip = () => { while (i < text.length && /[\s,]/.test(text[i])) i++; };
  const number = /[+-]?(?:\d*\.\d+|\d+\.?)(?:[eE][+-]?\d+)?/y;
  const out = [];
  let letter = '';
  while (true) {
    skip();
    if (i >= text.length) break;
    if (/[A-Za-z]/.test(text[i])) letter = text[i++];
    else if (letter === 'M') letter = 'L';
    else if (letter === 'm') letter = 'l';
    else if (!letter || letter.toUpperCase() === 'Z') throw bad();
    const cmd = letter.toUpperCase();
    if (!Object.hasOwn(ARGS, cmd)) throw bad();
    const args = [];
    for (let k = 0; k < ARGS[cmd]; k++) {
      skip();
      // Arc flags may be written without separators, as in "0 011 1".
      if (cmd === 'A' && (k === 3 || k === 4)) {
        if (text[i] !== '0' && text[i] !== '1') throw bad();
        args.push(Number(text[i++]));
        continue;
      }
      number.lastIndex = i;
      const m = number.exec(text);
      if (!m || !Number.isFinite(Number(m[0]))) throw bad();
      args.push(Number(m[0]));
      i = number.lastIndex;
    }
    out.push({ cmd, rel: letter !== cmd, args });
  }
  if (!out.length) throw bad();
  return out;
}

export function absolutePath(commands) {
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  return commands.map(({ cmd, rel, args }) => {
    const a = [...args];
    if (rel) {
      if (cmd === 'H') a[0] += x;
      else if (cmd === 'V') a[0] += y;
      else if (cmd === 'A') { a[5] += x; a[6] += y; }
      else for (let k = 0; k < a.length; k++) a[k] += k % 2 ? y : x;
    }
    if (cmd === 'Z') { x = sx; y = sy; }
    else if (cmd === 'H') x = a[0];
    else if (cmd === 'V') y = a[0];
    else [x, y] = a.slice(-2);
    if (cmd === 'M') { sx = x; sy = y; }
    return { cmd, rel: false, args: a };
  });
}

function writePath(commands, precision, relative) {
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let out = '';
  const round3 = (v) => n(v, precision);
  commands.forEach(({ cmd, args }, index) => {
    // Rounded positions are tracked, so relative output does not drift.
    const abs = args.map((v, k) => (cmd === 'A' && k < 5 ? (k > 2 ? v : round3(v)) : round3(v)));
    const useRel = relative && index > 0;
    const written = abs.map((v, k) => {
      if (!useRel) return v;
      if (cmd === 'H') return round3(v - x);
      if (cmd === 'V') return round3(v - y);
      if (cmd === 'A') return k < 5 ? v : round3(v - (k === 5 ? x : y));
      return round3(v - (k % 2 ? y : x));
    });
    out += `${useRel ? cmd.toLowerCase() : cmd}${written.join(' ').replace(/ -/g, '-')}`;
    if (cmd === 'Z') { x = sx; y = sy; }
    else if (cmd === 'H') x = abs[0];
    else if (cmd === 'V') y = abs[0];
    else [x, y] = abs.slice(-2);
    if (cmd === 'M') { sx = x; sy = y; }
  });
  return out;
}

/** Bounding box of absolute commands. Curves are sampled finely enough for layout work. */
export function pathBounds(commands) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (px, py) => { minX = Math.min(minX, px); maxX = Math.max(maxX, px); minY = Math.min(minY, py); maxY = Math.max(maxY, py); };
  let x = 0;
  let y = 0;
  let sx = 0;
  let sy = 0;
  let control = null;
  let last = '';
  const STEPS = commands.length > 2000 ? 24 : 200;
  const bezier = (points) => {
    for (let i = 0; i <= STEPS; i++) {
      const u = i / STEPS;
      let p = points;
      while (p.length > 1) p = p.slice(1).map((q, k) => [p[k][0] + (q[0] - p[k][0]) * u, p[k][1] + (q[1] - p[k][1]) * u]);
      add(...p[0]);
    }
  };
  for (const { cmd, args: a } of commands) {
    let nextControl = null;
    if (cmd === 'M') { [x, y] = a; [sx, sy] = a; add(x, y); }
    else if (cmd === 'Z') { x = sx; y = sy; }
    else if (cmd === 'L' || cmd === 'H' || cmd === 'V') {
      x = cmd === 'V' ? x : a[0];
      y = cmd === 'H' ? y : cmd === 'V' ? a[0] : a[1];
      add(x, y);
    } else if (cmd === 'C' || cmd === 'S') {
      const c1 = cmd === 'C' ? [a[0], a[1]] : /[CS]/.test(last) && control ? [2 * x - control[0], 2 * y - control[1]] : [x, y];
      const c2 = cmd === 'C' ? [a[2], a[3]] : [a[0], a[1]];
      const end = a.slice(-2);
      bezier([[x, y], c1, c2, end]);
      nextControl = c2;
      [x, y] = end;
    } else if (cmd === 'Q' || cmd === 'T') {
      const c1 = cmd === 'Q' ? [a[0], a[1]] : /[QT]/.test(last) && control ? [2 * x - control[0], 2 * y - control[1]] : [x, y];
      const end = a.slice(-2);
      bezier([[x, y], c1, end]);
      nextControl = c1;
      [x, y] = end;
    } else if (cmd === 'A') {
      let [rx, ry, rot, large, sweep, ex, ey] = a;
      rx = Math.abs(rx);
      ry = Math.abs(ry);
      add(x, y);
      add(ex, ey);
      if (rx && ry && (ex !== x || ey !== y)) {
        // Endpoint to centre form, from the SVG specification's implementation notes.
        const phi = (rot * Math.PI) / 180;
        const cos = Math.cos(phi);
        const sin = Math.sin(phi);
        const px = (cos * (x - ex)) / 2 + (sin * (y - ey)) / 2;
        const py = (-sin * (x - ex)) / 2 + (cos * (y - ey)) / 2;
        const lambda = (px * px) / (rx * rx) + (py * py) / (ry * ry);
        if (lambda > 1) { rx *= Math.sqrt(lambda); ry *= Math.sqrt(lambda); }
        const den = rx * rx * py * py + ry * ry * px * px;
        const k = (large === sweep ? -1 : 1) * Math.sqrt(Math.max(0, (rx * rx * ry * ry - den) / den));
        const cxp = (k * rx * py) / ry;
        const cyp = (-k * ry * px) / rx;
        const cx = cos * cxp - sin * cyp + (x + ex) / 2;
        const cy = sin * cxp + cos * cyp + (y + ey) / 2;
        const t1 = Math.atan2((py - cyp) / ry, (px - cxp) / rx);
        let delta = Math.atan2((-py - cyp) / ry, (-px - cxp) / rx) - t1;
        if (sweep && delta < 0) delta += 2 * Math.PI;
        if (!sweep && delta > 0) delta -= 2 * Math.PI;
        for (let i = 0; i <= STEPS; i++) {
          const th = t1 + (delta * i) / STEPS;
          add(cx + rx * Math.cos(th) * cos - ry * Math.sin(th) * sin, cy + rx * Math.cos(th) * sin + ry * Math.sin(th) * cos);
        }
      }
      x = ex;
      y = ey;
    }
    control = nextControl;
    last = cmd;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function transformPath(commands, sx, sy, dx, dy) {
  return commands.map(({ cmd, args }) => {
    const a = [...args];
    if (cmd === 'H') a[0] = a[0] * sx + dx;
    else if (cmd === 'V') a[0] = a[0] * sy + dy;
    else if (cmd === 'A') {
      if (Math.abs(Math.abs(sx) - Math.abs(sy)) > 1e-9 && a[2] % 90 !== 0) throw new ToolError(t('Rotated arcs need equal horizontal and vertical scale.'));
      const turned = Math.abs(a[2] % 180) === 90;
      a[0] *= Math.abs(turned ? sy : sx);
      a[1] *= Math.abs(turned ? sx : sy);
      if (sx * sy < 0) { a[4] = a[4] ? 0 : 1; a[2] = -a[2]; }
      a[5] = a[5] * sx + dx;
      a[6] = a[6] * sy + dy;
    } else for (let k = 0; k < a.length; k++) a[k] = k % 2 ? a[k] * sy + dy : a[k] * sx + dx;
    return { cmd, rel: false, args: a };
  });
}

const pathView = (el, output, o, { h }) => {
  if (typeof output !== 'string') return;
  let box;
  let d;
  try {
    d = writePath(absolutePath(parsePath(output)), 3, false);
    box = pathBounds(absolutePath(parsePath(output)));
  } catch { return; }
  const pad = Math.max(box.width, box.height) * 0.05 || 1;
  svgPreview(el, `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="${n(box.x - pad)} ${n(box.y - pad)} ${n(box.width + pad * 2)} ${n(box.height + pad * 2)}"><path d="${d}" fill="#6366f1" fill-opacity="0.25" stroke="#6366f1" stroke-width="${n(pad / 5)}"/></svg>`, h);
};

// ---- symbols -----------------------------------------------------------------

const SYMBOLS = [
  [msg('Arrows'), '← left,→ right,↑ up,↓ down,↔ left right,↕ up down,↖ up left,↗ up right,↘ down right,↙ down left,⇐ double left,⇒ double right,⇑ double up,⇓ double down,⇔ double both,↩ return,↪ forward hook,↻ clockwise reload,↺ counterclockwise undo,⟵ long left,⟶ long right,➜ heavy arrow,➤ arrowhead,⤴ curve up,⤵ curve down,↳ branch,⇧ shift,⇥ tab,⏎ enter'],
  [msg('Punctuation'), '– en dash,— em dash,… ellipsis,‘ left single quote,’ right single quote apostrophe,“ left double quote,” right double quote,‚ low single quote,„ low double quote,« left guillemet,» right guillemet,‹ single guillemet left,› single guillemet right,• bullet,· middle dot,‣ triangle bullet,§ section,¶ pilcrow paragraph,† dagger,‡ double dagger,‽ interrobang,¿ inverted question,¡ inverted exclamation,′ prime feet,″ double prime inches,⁂ asterism,※ reference mark'],
  [msg('Legal and business'), '© copyright,® registered,™ trademark,℠ service mark,℗ sound recording,№ numero number,℅ care of,℃ celsius,℉ fahrenheit,° degree,‰ per mille,✓ check tick,✔ heavy check,✗ cross ballot,✘ heavy cross,☐ checkbox,☑ checked box,☒ crossed box'],
  [msg('Currency'), '$ dollar,¢ cent,£ pound,€ euro,¥ yen yuan,₩ won,₹ rupee,₽ ruble,₺ lira,₫ dong,₱ peso,₪ shekel,₴ hryvnia,₦ naira,฿ baht,₿ bitcoin,¤ currency sign'],
  [msg('Math'), '± plus minus,× multiply times,÷ divide,− minus,≠ not equal,≈ approximately,≤ less or equal,≥ greater or equal,∞ infinity,√ square root,∑ sum,∏ product,∫ integral,∂ partial,∆ delta increment,∇ nabla,∈ element of,∉ not element,⊂ subset,⊃ superset,∪ union,∩ intersection,∅ empty set,∀ for all,∃ exists,∧ and,∨ or,¬ not,≡ identical,∝ proportional,⌀ diameter,µ micro,π pi'],
  [msg('Fractions and numbers'), '½ one half,⅓ one third,⅔ two thirds,¼ one quarter,¾ three quarters,⅕ one fifth,⅛ one eighth,⅜ three eighths,⅝ five eighths,⅞ seven eighths,¹ superscript one,² squared,³ cubed,⁴ superscript four,ⁿ superscript n,₀ subscript zero,₁ subscript one,₂ subscript two,₃ subscript three,① circled one,② circled two,③ circled three'],
  [msg('Greek'), 'α alpha,β beta,γ gamma,δ delta,ε epsilon,ζ zeta,η eta,θ theta,λ lambda,μ mu,ξ xi,ρ rho,σ sigma,τ tau,φ phi,χ chi,ψ psi,ω omega,Γ capital gamma,Θ capital theta,Λ capital lambda,Σ capital sigma,Φ capital phi,Ψ capital psi,Ω omega ohm'],
  [msg('Shapes and stars'), '■ black square,□ white square,▪ small square,● black circle,○ white circle,◉ fisheye,◆ black diamond,◇ white diamond,▲ triangle up,▼ triangle down,◀ triangle left,▶ triangle right play,★ black star,☆ white star,✦ four point star,✧ outline four star,✱ heavy asterisk,✳ eight spoke,❖ diamond cross,♥ heart,♡ outline heart,♠ spade,♣ club,♦ diamond suit,☀ sun,☾ moon,☁ cloud,⚡ lightning,♪ note,♫ notes,✿ flower,❄ snowflake'],
  [msg('Keyboard and interface'), '⌘ command,⌥ option alt,⌃ control,⇧ shift,⇪ caps lock,⌫ delete backspace,⌦ forward delete,⎋ escape,⏏ eject,␣ space,☰ menu hamburger,⋮ vertical ellipsis kebab,⋯ horizontal ellipsis meatballs,✕ close,⚙ settings gear,⌕ search,⎘ copy,✎ pencil edit,✉ envelope mail,☎ phone,⚠ warning,ℹ information,⏵ play,⏸ pause,⏹ stop,⏺ record'],
  [msg('Lines and boxes'), '─ horizontal,│ vertical,┌ top left,┐ top right,└ bottom left,┘ bottom right,├ tee left,┤ tee right,┬ tee top,┴ tee bottom,┼ cross,═ double horizontal,║ double vertical,╭ round top left,╮ round top right,╰ round bottom left,╯ round bottom right,█ full block,▓ dark shade,▒ medium shade,░ light shade,▁ lower eighth,▄ lower half,▀ upper half'],
];

const codeOf = (ch) => [...ch].map((c) => c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'));
const GLYPH_FORMS = {
  char: (c) => c,
  html: (c) => [...c].map((x) => `&#x${x.codePointAt(0).toString(16).toUpperCase()};`).join(''),
  css: (c) => codeOf(c).map((x) => `\\${x}`).join(''),
  js: (c) => [...c].map((x) => `\\u{${x.codePointAt(0).toString(16).toUpperCase()}}`).join(''),
  unicode: (c) => codeOf(c).map((x) => `U+${x}`).join(' '),
};

// ---- tools -------------------------------------------------------------------

export default [
  gen({
    id: 'css-gradient', name: msg('CSS Gradient Generator'),
    desc: msg('Build linear, radial and conic CSS gradients with a live preview.'),
    tags: ['linear-gradient', 'radial-gradient', 'conic-gradient', 'background'],
    opts: [{ id: 'colors', type: 'textarea', label: msg('Color stops'), help: msg('Separate with commas. A position may follow each color, such as #000 20%.'), default: '#ff6b6b, #f06595, #5f3dc4' }, ...gradientOpts],
    run: (_, o) => gradientCss(parseStops(o.colors), o),
    view: gradientView,
    example: { out: 'background: linear-gradient(135deg, #ff6b6b, #f06595, #5f3dc4);' },
  }),
  {
    id: 'gradient-from-colors', name: msg('Palette to CSS Gradient'), cat: 'design', eachLine: false,
    desc: msg('Turn a list of colors from any palette into a CSS gradient.'),
    tags: ['gradient', 'palette', 'background'],
    placeholder: msg('Two or more colors, one per line.'),
    opts: gradientOpts,
    run: (input, o) => gradientCss(colorList(input, { min: 2, max: 64 }).map((i) => ({ color: i.color, positions: [] })), o),
    view: gradientView,
    example: { in: '#000\n#fff', opts: { angle: 90 }, out: 'background: linear-gradient(90deg, #000000, #ffffff);' },
  },
  gen({
    id: 'mesh-gradient', name: msg('Mesh Gradient Generator'),
    desc: msg('Create soft multi-point mesh gradients in pure CSS.'),
    tags: ['aurora', 'blurry background', 'gradient'],
    opts: [
      textOpt('colors', msg('Colors'), '#ff80b5, #9089fc, #67e8f9, #fcd34d'), colorOpt('background', msg('Background'), '#a5b4fc'),
      int('points', msg('Points'), 6, 2, 16), range('spread', msg('Softness (%)'), 55, 20, 90), seedOption,
    ],
    run: (_, o) => rule('.mesh', meshLayers(o)),
    view: (el, output, o, { h }) => boxPreview(el, h, meshLayers(o), { box: { width: '100%', height: '320px', 'border-radius': '12px' } }),
    example: { match: /background-image: radial-gradient\(at \d+% \d+%/ },
  }),
  {
    id: 'text-gradient', cat: 'design', in: 'none', name: msg('Gradient Text CSS'),
    desc: msg('Fill text with a CSS gradient and preview it with your own words.'),
    tags: ['background-clip', 'rainbow text', 'headline'],
    opts: [textOpt('colors', msg('Colors'), '#06b6d4, #8b5cf6, #ec4899'), range('angle', msg('Angle'), 90, 0, 360), textOpt('sample', msg('Preview text'), 'Gradient')],
    run: (_, o) => rule('.gradient-text', [['background', `linear-gradient(${o.angle}deg, ${parseStops(o.colors).map((s) => [css(s.color), ...s.positions].join(' ')).join(', ')})`], ['-webkit-background-clip', 'text'], ['background-clip', 'text'], ['color', 'transparent']]),
    view(el, output, o, { h }) {
      const text = styled(h('div', o.sample), { 'font-size': '3.5rem', 'font-weight': '800', 'line-height': '1.1', background: `linear-gradient(${o.angle}deg, ${parseStops(o.colors).map((s) => [css(s.color), ...s.positions].join(' ')).join(', ')})`, '-webkit-background-clip': 'text', 'background-clip': 'text', color: 'transparent' });
      el.append(h('div.stage', text));
    },
    example: { match: /background-clip: text;/ },
  },
  cssGen({
    id: 'box-shadow', name: msg('Box Shadow Generator'),
    desc: msg('Design smooth layered CSS box shadows with a live preview.'),
    tags: ['drop shadow', 'elevation', 'layered shadow', 'inset'],
    opts: [
      range('x', msg('Horizontal offset'), 0, -100, 100), range('y', msg('Vertical offset'), 20, -100, 100),
      range('blur', msg('Blur'), 40, 0, 200), range('spread', msg('Spread'), 0, -50, 100),
      colorOpt('color', msg('Color'), '#0f172a'), range('opacity', msg('Opacity (%)'), 18, 0, 100),
      int('layers', msg('Layers'), 3, 1, 10), bool('inset', msg('Inner shadow'), false),
    ],
    decls: shadowDecls,
    preview: { stage: { background: '#f8fafc', 'min-height': '300px' }, box: { background: '#fff', 'border-radius': '14px' } },
    example: { opts: { layers: 1 }, out: '.element {\n  box-shadow: 0px 20px 40px 0px rgba(15, 23, 42, 0.18);\n}' },
  }),
  cssGen({
    id: 'text-shadow', name: msg('Text Shadow Generator'),
    desc: msg('Make soft, neon, 3D, outline and retro CSS text shadows.'),
    tags: ['neon text', '3d text', 'glow', 'outline text'],
    opts: [
      select('style', msg('Style'), 'soft', [['soft', msg('Soft')], ['neon', msg('Neon glow')], ['extrude', msg('3D')], ['outline', msg('Outline')], ['retro', msg('Retro')]]),
      colorOpt('color', msg('Color'), '#7c3aed'), range('x', msg('Horizontal offset'), 4, -30, 30), range('y', msg('Vertical offset'), 4, -30, 30),
      range('blur', msg('Blur'), 8, 0, 60), range('opacity', msg('Opacity (%)'), 80, 0, 100),
    ],
    decls: (o) => [['text-shadow', textShadow(o)]],
    preview: (o) => ({ stage: { background: o.style === 'neon' ? '#0b0e14' : '#f8fafc' }, box: { width: 'auto', 'font-size': '3.5rem', 'font-weight': '800', color: o.style === 'neon' || o.style === 'outline' ? '#fff' : '#111827' }, text: 'Blade' }),
    example: { match: /text-shadow: 4px 4px 8px rgba/ },
  }),
  cssGen({
    id: 'border-radius', name: msg('Border Radius Generator'),
    desc: msg('Shape each corner separately, including elliptical corners.'),
    tags: ['rounded corners', 'pill', 'elliptical'],
    opts: [
      int('tl', msg('Top left'), 24, 0, 500), int('tr', msg('Top right'), 24, 0, 500), int('br', msg('Bottom right'), 24, 0, 500), int('bl', msg('Bottom left'), 24, 0, 500),
      select('unit', msg('Unit'), 'px', ['px', '%', 'rem', 'em']),
      textOpt('vertical', msg('Vertical radii (optional, four numbers)'), ''),
    ],
    decls(o) {
      const join = (list) => {
        const v = list.map((x) => `${x}${o.unit}`);
        return v.every((x) => x === v[0]) ? v[0] : v.join(' ');
      };
      const vertical = (o.vertical.match(/\d+(\.\d+)?/g) || []).slice(0, 4);
      return [['border-radius', `${join([o.tl, o.tr, o.br, o.bl])}${vertical.length ? ` / ${vertical.map((x) => `${x}${o.unit}`).join(' ')}` : ''}`]];
    },
    preview: { box: { background: GRADIENT_BG, width: '260px', height: '180px' } },
    example: { out: '.element {\n  border-radius: 24px;\n}' },
  }),
  cssGen({
    id: 'blob-border-radius', name: msg('CSS Blob Shape Generator'),
    desc: msg('Create organic blob shapes using only the border-radius property.'),
    tags: ['organic shape', 'blob', 'fancy border radius'],
    selector: '.blob',
    opts: [seedOption, range('wobble', msg('Irregularity (%)'), 25, 0, 45)],
    decls(o) {
      const random = rng(o.seed);
      const pick = () => Math.round(50 + (random() * 2 - 1) * o.wobble);
      const [a, b, c, d] = [pick(), pick(), pick(), pick()];
      return [['border-radius', `${a}% ${100 - a}% ${b}% ${100 - b}% / ${c}% ${d}% ${100 - d}% ${100 - c}%`]];
    },
    preview: { box: { background: GRADIENT_BG, width: '240px', height: '240px' } },
    example: { match: /border-radius: \d+% \d+% \d+% \d+% \/ / },
  }),
  cssGen({
    id: 'clip-path', name: msg('Clip Path Generator'),
    desc: msg('Cut elements into polygons, stars, arrows and more with CSS clip-path.'),
    tags: ['clip-path', 'polygon', 'shapes', 'mask'],
    opts: [select('shape', msg('Shape'), 'polygon', SHAPES), int('sides', msg('Sides or points'), 6, 3, 24), range('size', msg('Depth'), 40, 5, 100), range('rotate', msg('Rotation'), 0, 0, 360)],
    decls: (o) => [['clip-path', clipShape(o)]],
    preview: { stage: { 'min-height': '300px' }, box: { background: GRADIENT_BG, width: '260px', height: '260px' } },
    example: { opts: { shape: 'rhombus' }, out: '.element {\n  clip-path: polygon(50% 0%, 100% 50%, 50% 100%, 0% 50%);\n}' },
  }),
  cssGen({
    id: 'glassmorphism', name: msg('Glassmorphism Generator'),
    desc: msg('Create frosted glass panels with backdrop blur, tint and a soft border.'),
    tags: ['frosted glass', 'backdrop-filter', 'blur'],
    selector: '.glass',
    opts: [
      colorOpt('tint', msg('Tint'), '#ffffff'), range('opacity', msg('Opacity (%)'), 22, 0, 100), range('blur', msg('Blur'), 12, 0, 60),
      range('saturate', msg('Saturation (%)'), 160, 100, 300), int('radius', msg('Corner radius'), 18, 0, 200),
    ],
    decls(o) {
      const c = color(o.tint);
      const filter = `blur(${o.blur}px) saturate(${o.saturate}%)`;
      return [['background', css(alpha(c, o.opacity / 100))], ['border-radius', `${o.radius}px`], ['box-shadow', '0 8px 32px rgba(0, 0, 0, 0.12)'],
        ['-webkit-backdrop-filter', filter], ['backdrop-filter', filter], ['border', `1px solid ${css(alpha(c, Math.min(1, o.opacity / 100 + 0.15)))}`]];
    },
    preview: { stage: { background: `radial-gradient(circle at 25% 30%, #f43f5e 0 60px, transparent 61px), radial-gradient(circle at 75% 70%, #facc15 0 80px, transparent 81px), linear-gradient(135deg, #4f46e5, #06b6d4)`, 'min-height': '300px' }, box: { width: '300px', height: '190px' } },
    example: { match: /backdrop-filter: blur\(12px\) saturate\(160%\);/ },
  }),
  cssGen({
    id: 'neumorphism', name: msg('Neumorphism Generator'),
    desc: msg('Generate soft UI shadows that make elements look pressed from the background.'),
    tags: ['soft ui', 'neumorphic'],
    selector: '.soft',
    opts: [
      colorOpt('color', msg('Surface color'), '#e0e5ec'), range('distance', msg('Distance'), 10, 1, 60), range('intensity', msg('Intensity (%)'), 30, 1, 100),
      int('radius', msg('Corner radius'), 28, 0, 200), select('shape', msg('Shape'), 'flat', [['flat', msg('Flat')], ['pressed', msg('Pressed')], ['concave', msg('Concave')], ['convex', msg('Convex')]]),
    ],
    decls: neuDecls,
    preview: (o) => ({ stage: { background: cssColor(o.color), 'min-height': '300px' }, box: { width: '180px', height: '180px' } }),
    example: { match: /box-shadow: 10px 10px 20px #[0-9a-f]{6}/ },
  }),
  cssGen({
    id: 'css-filter', name: msg('CSS Filter Generator'),
    desc: msg('Combine blur, brightness, contrast, hue and other CSS filters.'),
    tags: ['image filter', 'grayscale', 'sepia', 'hue-rotate', 'drop-shadow'],
    opts: [
      range('blur', msg('Blur'), 0, 0, 40, 0.5), range('brightness', msg('Brightness (%)'), 100, 0, 300), range('contrast', msg('Contrast (%)'), 100, 0, 300),
      range('saturate', msg('Saturation (%)'), 100, 0, 300), range('hue', msg('Hue shift (degrees)'), 0, -180, 180), range('grayscale', msg('Grayscale (%)'), 0, 0, 100),
      range('sepia', msg('Sepia (%)'), 0, 0, 100), range('invert', msg('Invert (%)'), 0, 0, 100), range('opacity', msg('Opacity (%)'), 100, 0, 100),
    ],
    decls(o) {
      const parts = [[o.blur, 0, `blur(${o.blur}px)`], [o.brightness, 100, `brightness(${o.brightness}%)`], [o.contrast, 100, `contrast(${o.contrast}%)`],
        [o.saturate, 100, `saturate(${o.saturate}%)`], [o.hue, 0, `hue-rotate(${o.hue}deg)`], [o.grayscale, 0, `grayscale(${o.grayscale}%)`],
        [o.sepia, 0, `sepia(${o.sepia}%)`], [o.invert, 0, `invert(${o.invert}%)`], [o.opacity, 100, `opacity(${o.opacity}%)`]]
        .filter(([v, def]) => v !== def).map((p) => p[2]);
      return [['filter', parts.join(' ') || 'none']];
    },
    preview: { box: { width: '300px', height: '200px', 'border-radius': '12px', background: `radial-gradient(circle at 30% 30%, #fde047 0 28px, transparent 29px), radial-gradient(circle at 70% 65%, #f43f5e 0 48px, transparent 49px), ${GRADIENT_BG}`, 'font-size': '1.6rem', 'font-weight': '700', color: '#111' }, text: 'Aa' },
    example: { opts: { blur: 2, sepia: 50 }, out: '.element {\n  filter: blur(2px) sepia(50%);\n}' },
  }),
  cssGen({
    id: 'css-transform', name: msg('CSS Transform Generator'),
    desc: msg('Move, rotate, scale and skew elements in 2D or 3D and copy the CSS.'),
    tags: ['rotate', 'skew', 'translate', '3d', 'perspective'],
    opts: [
      range('x', msg('Move X'), 0, -150, 150), range('y', msg('Move Y'), 0, -150, 150), range('rotate', msg('Rotation'), 0, -180, 180),
      range('scale', msg('Scale (%)'), 100, 10, 300), range('skewx', msg('Skew X'), 0, -60, 60), range('skewy', msg('Skew Y'), 0, -60, 60),
      range('rotatex', msg('Tilt X (3D)'), 0, -80, 80), range('rotatey', msg('Tilt Y (3D)'), 0, -80, 80), int('perspective', msg('Perspective'), 800, 100, 5000),
    ],
    decls(o) {
      const parts = [];
      if (o.rotatex || o.rotatey) parts.push(`perspective(${o.perspective}px)`);
      if (o.x || o.y) parts.push(`translate(${o.x}px, ${o.y}px)`);
      if (o.rotatex) parts.push(`rotateX(${o.rotatex}deg)`);
      if (o.rotatey) parts.push(`rotateY(${o.rotatey}deg)`);
      if (o.rotate) parts.push(`rotate(${o.rotate}deg)`);
      if (o.scale !== 100) parts.push(`scale(${o.scale / 100})`);
      if (o.skewx || o.skewy) parts.push(`skew(${o.skewx}deg, ${o.skewy}deg)`);
      return [['transform', parts.join(' ') || 'none']];
    },
    preview: { stage: { 'min-height': '320px' }, box: { width: '160px', height: '110px', background: GRADIENT_BG, 'border-radius': '12px', 'font-weight': '700', color: '#111' }, text: 'Aa' },
    example: { opts: { rotate: 45, scale: 150 }, out: '.element {\n  transform: rotate(45deg) scale(1.5);\n}' },
  }),
  {
    id: 'cubic-bezier', name: msg('Cubic Bezier Editor'), cat: 'design',
    desc: msg('Drag the handles to shape a CSS easing curve and watch it move.'),
    tags: ['easing', 'timing function', 'transition', 'animation curve'],
    ui(root, ctx) {
      const { h } = ctx;
      const PRESETS = { ease: [0.25, 0.1, 0.25, 1], linear: [0, 0, 1, 1], 'ease-in': [0.42, 0, 1, 1], 'ease-out': [0, 0, 0.58, 1], 'ease-in-out': [0.42, 0, 0.58, 1], snappy: [0.2, 0.8, 0.2, 1], overshoot: [0.34, 1.56, 0.64, 1], anticipate: [0.36, -0.4, 0.66, -0.2], 'back-in-out': [0.68, -0.55, 0.27, 1.55] };
      const LABELS = { snappy: t('Snappy'), overshoot: t('Overshoot'), anticipate: t('Anticipate'), 'back-in-out': t('Back and forth') };
      const wanted = String(ctx.params.curve || ctx.input || '').match(/-?\d*\.?\d+/g)?.slice(0, 4).map(Number);
      const v = wanted?.length === 4 && wanted.every(Number.isFinite) ? wanted : [...PRESETS.ease];
      const clean = () => {
        v[0] = clamp(v[0]); v[2] = clamp(v[2]);
        v[1] = clamp(v[1], -1, 2); v[3] = clamp(v[3], -1, 2);
      };
      clean();
      const NS = 'http://www.w3.org/2000/svg';
      const node = (tag, attrs) => {
        const el = document.createElementNS(NS, tag);
        for (const [k, value] of Object.entries(attrs)) el.setAttribute(k, String(value));
        return el;
      };
      // x runs 0..200, progress y = 0 sits at 200 and y = 1 at 0, with room for overshoot.
      const board = node('svg', { viewBox: '-14 -110 228 420', width: '100%', role: 'img', 'aria-label': t('Easing curve') });
      styled(board, { 'max-width': '300px', 'touch-action': 'none', display: 'block', margin: '0 auto' });
      const grid = node('rect', { x: 0, y: 0, width: 200, height: 200, fill: 'none', stroke: 'currentColor', 'stroke-opacity': 0.25 });
      const diagonal = node('line', { x1: 0, y1: 200, x2: 200, y2: 0, stroke: 'currentColor', 'stroke-opacity': 0.2, 'stroke-dasharray': '4 4' });
      const arms = [node('line', { stroke: '#8b5cf6', 'stroke-width': 2 }), node('line', { stroke: '#ec4899', 'stroke-width': 2 })];
      const curve = node('path', { fill: 'none', stroke: 'currentColor', 'stroke-width': 4, 'stroke-linecap': 'round' });
      const handles = ['#8b5cf6', '#ec4899'].map((fill, i) => node('circle', { r: 11, fill, tabindex: 0, 'aria-label': t('Handle {n}', { n: i + 1 }) }));
      board.append(grid, diagonal, ...arms, curve, ...handles);
      const code = h('code');
      const fields = v.map((_, i) => {
        const el = h('input', { type: 'number', step: '0.01', 'aria-label': ['x1', 'y1', 'x2', 'y2'][i] });
        el.addEventListener('input', () => {
          if (el.value === '' || !Number.isFinite(Number(el.value))) return;
          v[i] = Number(el.value);
          clean();
          update(false);
        });
        return el;
      });
      const dots = [t('Your curve'), 'linear'].map((label) => {
        const dot = styled(h('div'), { width: '28px', height: '28px', 'border-radius': '50%', background: label === 'linear' ? '#94a3b8' : '#8b5cf6' });
        return { dot, el: h('div', h('small', label), styled(h('div', dot), { padding: '4px 0' })) };
      });
      let duration = 1.2;
      const animations = [];
      function play() {
        animations.splice(0).forEach((a) => a.cancel());
        dots.forEach(({ dot }, i) => {
          if (!dot.animate) return;
          const width = Math.max(100, (dot.parentNode.clientWidth || 300) - 28);
          animations.push(dot.animate([{ transform: 'translateX(0)' }, { transform: `translateX(${width}px)` }],
            { duration: duration * 1000, easing: i ? 'linear' : `cubic-bezier(${v.join(', ')})`, iterations: Infinity, direction: 'alternate' }));
        });
      }
      const replay = ctx.debounce(play, 150);
      function update(writeFields = true) {
        const pts = [[v[0] * 200, 200 - v[1] * 200], [v[2] * 200, 200 - v[3] * 200]];
        curve.setAttribute('d', `M0 200C${pts[0].join(' ')} ${pts[1].join(' ')} 200 0`);
        pts.forEach(([x, y], i) => {
          handles[i].setAttribute('cx', String(x));
          handles[i].setAttribute('cy', String(y));
          const from = i ? [200, 0] : [0, 200];
          for (const [k, value] of Object.entries({ x1: from[0], y1: from[1], x2: x, y2: y })) arms[i].setAttribute(k, String(value));
        });
        if (writeFields) fields.forEach((el, i) => { el.value = String(n(v[i], 2)); });
        code.textContent = `cubic-bezier(${v.map((x) => n(x, 2)).join(', ')})`;
        replay();
      }
      let dragging = -1;
      const move = (e) => {
        if (dragging < 0) return;
        const box = board.getBoundingClientRect();
        const x = -14 + ((e.clientX - box.left) / box.width) * 228;
        const y = -110 + ((e.clientY - box.top) / box.height) * 420;
        v[dragging * 2] = n(x / 200, 2);
        v[dragging * 2 + 1] = n((200 - y) / 200, 2);
        clean();
        update();
      };
      handles.forEach((el, i) => {
        styled(el, { cursor: 'grab' });
        el.addEventListener('pointerdown', (e) => { dragging = i; board.setPointerCapture?.(e.pointerId); e.preventDefault(); });
        el.addEventListener('keydown', (e) => {
          const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
          if (!d) return;
          e.preventDefault();
          v[i * 2] = n(v[i * 2] + d[0] * 0.02, 2);
          v[i * 2 + 1] = n(v[i * 2 + 1] + d[1] * 0.02, 2);
          clean();
          update();
        });
      });
      board.addEventListener('pointermove', move);
      board.addEventListener('pointerup', () => { dragging = -1; });
      board.addEventListener('pointercancel', () => { dragging = -1; });
      const speed = h('input', { type: 'range', min: '0.2', max: '4', step: '0.1', 'aria-label': t('Duration (seconds)') });
      speed.value = String(duration);
      speed.addEventListener('input', () => { duration = Number(speed.value); replay(); });
      root.append(h('div.split',
        h('div.box', board),
        h('div.box',
          h('div.row', Object.entries(PRESETS).map(([name, value]) => ctx.button(LABELS[name] || name, () => { v.splice(0, 4, ...value); update(); }, 'small'))),
          h('div.options', fields.map((el, i) => h('div.field', h('label', ['x1', 'y1', 'x2', 'y2'][i]), el))),
          dots.map((d) => d.el),
          h('div.field', h('label', t('Duration (seconds)')), speed),
          h('div.code-block', h('pre', code), ctx.copyButton(() => code.textContent)))));
      update();
      return () => animations.splice(0).forEach((a) => a.cancel());
    },
  },
  gen({
    id: 'css-animation', name: msg('CSS Animation Generator'),
    desc: msg('Pick a keyframe animation preset, tune its timing and copy the CSS.'),
    tags: ['keyframes', 'bounce', 'fade', 'shake', 'pulse', 'spin'],
    opts: [
      select('preset', msg('Animation'), 'slide-up', Object.entries(ANIMATIONS).map(([k, v]) => [k, v[0]])),
      num('duration', msg('Duration (seconds)'), 0.8, 0.05, 60), select('easing', msg('Easing'), 'ease', EASINGS), num('delay', msg('Delay (seconds)'), 0, 0, 60),
      int('iterations', msg('Repeats (0 = forever)'), 1, 0, 1000), bool('reduced', msg('Respect reduced motion'), true),
    ],
    run: (_, o) => animationCss(o),
    view: (el, output, o, { h }) => frame(el, h,
      `${animationCss({ ...o, iterations: 0, reduced: false })}\n.animate{width:96px;height:96px;border-radius:18px;background:linear-gradient(135deg,#6366f1,#ec4899)}`,
      '<div class="animate"></div>'),
    example: { match: /@keyframes slide-up \{[\s\S]*animation: slide-up 0\.8s ease 0s 1 both;/ },
  }),
  gen({
    id: 'css-flexbox', name: msg('Flexbox Playground'),
    desc: msg('Try flexbox settings on a live layout and copy the CSS.'),
    tags: ['flex', 'justify-content', 'align-items', 'layout'],
    opts: [
      select('direction', msg('Direction'), 'row', ['row', 'row-reverse', 'column', 'column-reverse']),
      select('justify', 'justify-content', 'flex-start', ['flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'space-evenly']),
      select('align', 'align-items', 'stretch', ['stretch', 'flex-start', 'center', 'flex-end', 'baseline']),
      select('wrap', 'flex-wrap', 'nowrap', ['nowrap', 'wrap', 'wrap-reverse']),
      select('content', 'align-content', 'normal', ['normal', 'flex-start', 'center', 'flex-end', 'space-between', 'space-around', 'stretch']),
      int('gap', msg('Gap'), 12, 0, 200), int('items', msg('Items'), 4, 1, 24), bool('grow', msg('Items grow to fill'), false),
    ],
    run: (_, o) => {
      const out = rule('.container', [['display', 'flex'], ['flex-direction', o.direction], ['justify-content', o.justify], ['align-items', o.align], ['flex-wrap', o.wrap], ...(o.content === 'normal' ? [] : [['align-content', o.content]]), ['gap', `${o.gap}px`]]);
      return o.grow ? `${out}\n\n${rule('.item', [['flex', '1 1 0']])}` : out;
    },
    view(el, output, o, { h }) {
      const box = styled(h('div.stage'), { display: 'flex', 'flex-direction': o.direction, 'justify-content': o.justify, 'align-items': o.align, 'flex-wrap': o.wrap, 'align-content': o.content, gap: `${o.gap}px`, 'min-height': '320px', 'place-items': 'normal' });
      box.style.setProperty('align-items', o.align);
      box.style.setProperty('justify-content', o.justify);
      for (let i = 0; i < o.items; i++) {
        box.append(styled(h('div', String(i + 1)), { background: `hsl(${(i * 47 + 230) % 360}, 70%, 55%)`, color: '#fff', 'font-weight': '700', padding: `${10 + (i % 3) * 10}px 22px`, 'border-radius': '8px', 'text-align': 'center', ...(o.grow ? { flex: '1 1 0' } : {}) }));
      }
      el.append(box);
    },
    example: { match: /display: flex;\n {2}flex-direction: row;/ },
  }),
  gen({
    id: 'css-grid', name: msg('CSS Grid Generator'),
    desc: msg('Generate fixed or responsive CSS grid layouts with a live preview.'),
    tags: ['grid-template-columns', 'auto-fit', 'minmax', 'responsive grid', 'layout'],
    opts: [
      select('mode', msg('Columns'), 'fixed', [['fixed', msg('Fixed count')], ['auto-fit', msg('Responsive (auto-fit)')], ['auto-fill', msg('Responsive (auto-fill)')]]),
      int('columns', msg('Column count'), 3, 1, 24), int('rows', msg('Row count'), 2, 1, 24), int('min', msg('Minimum column width'), 160, 20, 1200),
      int('gap', msg('Gap'), 16, 0, 200), textOpt('template', msg('Custom column template (optional)'), ''),
    ],
    run: (_, o) => rule('.grid', gridDecls(o)),
    view(el, output, o, { h }) {
      const box = applyDecls(h('div'), gridDecls(o));
      styled(box, { width: '100%' });
      const count = Math.min(96, (o.mode === 'fixed' ? o.columns : 6) * o.rows);
      for (let i = 0; i < count; i++) box.append(styled(h('div', String(i + 1)), { background: 'linear-gradient(135deg,#6366f1,#8b5cf6)', color: '#fff', 'border-radius': '8px', 'min-height': '56px', display: 'grid', 'place-items': 'center', 'font-weight': '700' }));
      el.append(h('div.box', box));
    },
    example: { out: '.grid {\n  display: grid;\n  grid-template-columns: repeat(3, minmax(0, 1fr));\n  grid-template-rows: repeat(2, auto);\n  gap: 16px;\n}' },
  }),
  {
    id: 'css-grid-areas', name: msg('CSS Grid Areas Builder'), cat: 'design', eachLine: false,
    desc: msg('Sketch a page layout with words and get named CSS grid areas.'),
    tags: ['grid-template-areas', 'page layout', 'holy grail'],
    placeholder: msg('One row per line, such as "header header" then "sidebar main".'),
    opts: [int('gap', msg('Gap'), 12, 0, 200)],
    run(input, o) {
      const grid = parseAreas(input);
      const names = [...new Set(grid.flat())].filter((x) => x !== '.');
      return `${rule('.layout', [['display', 'grid'], ['grid-template-columns', `repeat(${grid[0].length}, 1fr)`], ['grid-template-areas', grid.map((r) => `"${r.join(' ')}"`).join('\n    ')], ['gap', `${o.gap}px`]])}\n\n${names.map((name) => `.${name} { grid-area: ${name}; }`).join('\n')}`;
    },
    view(el, output, o, { h, input }) {
      if (typeof input !== 'string') return;
      const grid = parseAreas(input);
      const box = styled(h('div'), { display: 'grid', 'grid-template-columns': `repeat(${grid[0].length}, 1fr)`, 'grid-template-areas': grid.map((r) => `"${r.join(' ')}"`).join(' '), gap: `${o.gap}px` });
      [...new Set(grid.flat())].filter((x) => x !== '.').forEach((name, i) => box.append(styled(h('div', name), { 'grid-area': name, background: `hsl(${(i * 67 + 220) % 360}, 65%, 52%)`, color: '#fff', 'border-radius': '8px', 'min-height': '64px', display: 'grid', 'place-items': 'center', 'font-weight': '700' })));
      el.append(h('div.box', box));
    },
    example: { in: 'header header\nsidebar main', match: /"header header"\n {4}"sidebar main";[\s\S]*\.main \{ grid-area: main; \}/ },
  },
  gen({
    id: 'css-triangle', name: msg('CSS Triangle Generator'),
    desc: msg('Make a CSS triangle pointing any direction with borders or clip-path.'),
    tags: ['arrow', 'caret', 'border trick'],
    opts: [
      select('direction', msg('Direction'), 'top', [...SIDES, ['top-left', msg('Top left')], ['top-right', msg('Top right')], ['bottom-left', msg('Bottom left')], ['bottom-right', msg('Bottom right')]]),
      int('width', msg('Width'), 120, 1, 600), int('height', msg('Height'), 100, 1, 600), colorOpt('color', msg('Color'), '#6366f1'),
      select('method', msg('Method'), 'border', [['border', msg('Borders')], ['clip', 'clip-path']]),
    ],
    run: (_, o) => rule('.triangle', triangleDecls(o)),
    view: (el, output, o, { h }) => boxPreview(el, h, triangleDecls(o), { stage: { 'min-height': '260px' }, box: o.method === 'border' ? { width: '0', height: '0', display: 'block' } : {} }),
    example: { match: /border-color: transparent transparent #6366f1 transparent;/ },
  }),
  gen({
    id: 'css-loader', name: msg('CSS Loader Generator'),
    desc: msg('Create loading spinners, dots and bars in pure CSS.'),
    tags: ['spinner', 'loading animation', 'throbber', 'progress'],
    opts: [
      select('style', msg('Style'), 'spinner', [['spinner', msg('Spinner')], ['ring', msg('Gradient ring')], ['dots', msg('Dots')], ['bars', msg('Bars')], ['pulse', msg('Pulse')], ['progress', msg('Progress bar')]]),
      colorOpt('color', msg('Color'), '#6366f1'), int('size', msg('Size'), 48, 12, 240), num('speed', msg('Duration (seconds)'), 1, 0.2, 10),
    ],
    run: (_, o) => { const x = loaderCss(o); return `/* HTML: ${x.html} */\n\n${x.css}`; },
    view: (el, output, o, { h }) => { const x = loaderCss(o); frame(el, h, x.css, x.html, { height: 200 }); },
    example: { match: /@keyframes loader/ },
  }),
  gen({
    id: 'css-toggle-switch', name: msg('Toggle Switch Generator'),
    desc: msg('Style an accessible checkbox as a toggle switch, with no extra markup.'),
    tags: ['switch', 'checkbox', 'on off'],
    opts: [colorOpt('on', msg('On color'), '#22c55e'), colorOpt('off', msg('Off color'), '#cbd5e1'), colorOpt('knob', msg('Knob color'), '#ffffff'), int('width', msg('Width'), 52, 28, 200), bool('square', msg('Square corners'), false)],
    run: (_, o) => `/* HTML: <input type="checkbox" role="switch" class="toggle"> */\n\n${toggleCss(o)}`,
    view: (el, output, o, { h }) => frame(el, h, toggleCss(o), `<input type="checkbox" role="switch" class="toggle" aria-label="${esc(t('Preview'))}"><input type="checkbox" role="switch" class="toggle" checked aria-label="${esc(t('Preview'))}">`, { height: 150 }),
    example: { match: /\.toggle:checked \{ background: #22c55e; \}/ },
  }),
  gen({
    id: 'css-button', name: msg('CSS Button Generator'),
    desc: msg('Design solid, outline, gradient, 3D and glow buttons with hover and focus states.'),
    tags: ['button style', 'cta', 'hover effect'],
    opts: [
      select('style', msg('Style'), 'solid', [['solid', msg('Solid')], ['outline', msg('Outline')], ['soft', msg('Soft')], ['gradient', msg('Gradient')], ['3d', msg('3D')], ['glow', msg('Neon glow')]]),
      colorOpt('color', msg('Color'), '#4f46e5'), int('radius', msg('Corner radius'), 10, 0, 100), int('padding', msg('Padding'), 12, 2, 60), textOpt('sample', msg('Preview text'), 'Button'),
    ],
    run: (_, o) => buttonCss(o),
    view: (el, output, o, { h }) => frame(el, h, buttonCss(o), `<button type="button" class="button">${esc(o.sample)}</button>`, { height: 150 }),
    example: { match: /\.button:hover \{/ },
  }),
  gen({
    id: 'css-checkbox', name: msg('Custom Checkbox and Radio CSS'),
    desc: msg('Restyle checkboxes and radio buttons with your brand color.'),
    tags: ['form styling', 'radio button'],
    opts: [colorOpt('color', msg('Color'), '#4f46e5'), colorOpt('border', msg('Border color'), '#94a3b8'), int('size', msg('Size'), 22, 12, 96), int('radius', msg('Corner radius'), 6, 0, 48)],
    run: (_, o) => checkboxCss(o),
    view: (el, output, o, { h }) => frame(el, h, checkboxCss(o), ['checkbox', 'checkbox" checked="', 'radio" name="r', 'radio" name="r" checked="'].map((x) => `<input class="check" type="${x}">`).join(''), { height: 150 }),
    example: { match: /\.check:checked/ },
  }),
  gen({
    id: 'css-tooltip', name: msg('CSS Tooltip Generator'),
    desc: msg('Build a CSS-only tooltip with an arrow on any side.'),
    tags: ['hint', 'popover', 'hover'],
    opts: [select('side', msg('Side'), 'top', SIDES), colorOpt('background', msg('Background'), '#111827'), colorOpt('color', msg('Text color'), '#ffffff'), int('radius', msg('Corner radius'), 8, 0, 40)],
    run: (_, o) => `/* HTML: <button class="tooltip" data-tooltip="Hello">Hover me</button> */\n\n${tooltipCss(o)}`,
    view: (el, output, o, { h }) => frame(el, h, `${tooltipCss(o)}\n.tooltip::after,.tooltip::before{opacity:1}`, `<button type="button" class="tooltip" data-tooltip="${esc(t('Tooltip text'))}">${esc(t('Hover me'))}</button>`, { height: 200 }),
    example: { match: /content: attr\(data-tooltip\);/ },
  }),
  cssGen({
    id: 'css-pattern', name: msg('CSS Background Pattern Generator'),
    desc: msg('Make stripes, dots, grids and checkerboards with CSS gradients only.'),
    tags: ['stripes', 'polka dots', 'checkerboard', 'graph paper', 'background'],
    selector: '.pattern',
    opts: [
      select('pattern', msg('Pattern'), 'stripes', [['stripes', msg('Stripes')], ['dots', msg('Dots')], ['grid', msg('Grid')], ['lines', msg('Lines')], ['checker', msg('Checkerboard')], ['zigzag', msg('Zigzag')]]),
      colorOpt('color', msg('Color'), '#6366f1'), colorOpt('background', msg('Background'), '#eef2ff'), int('size', msg('Size'), 24, 4, 300),
    ],
    decls: patternDecls,
    preview: { box: { width: '100%', height: '300px', 'border-radius': '12px' } },
    example: { match: /repeating-linear-gradient\(45deg/ },
  }),
  gen({
    id: 'css-scrollbar', name: msg('Custom Scrollbar CSS'),
    desc: msg('Style scrollbars with standard properties and a WebKit fallback.'),
    tags: ['scrollbar-color', 'webkit-scrollbar'],
    opts: [colorOpt('thumb', msg('Thumb color'), '#94a3b8'), colorOpt('track', msg('Track color'), '#e2e8f0'), int('width', msg('Width'), 10, 2, 40)],
    run: (_, o) => scrollbarCss(o),
    view: (el, output, o, { h }) => frame(el, h, `${scrollbarCss(o)}\n.scroller{height:160px;width:280px;overflow:auto;background:#fff;color:#111;padding:0 12px}`, `<div class="scroller">${`<p>${esc(t('The quick brown fox jumps over the lazy dog. 0123456789'))}</p>`.repeat(8)}</div>`, { height: 210 }),
    example: { match: /::-webkit-scrollbar-thumb/ },
  }),
  {
    id: 'css-line-clamp', name: msg('Text Truncation CSS'), cat: 'design', in: 'none',
    desc: msg('Cut text off with an ellipsis after one line or several lines.'),
    tags: ['ellipsis', 'line-clamp', 'overflow'],
    opts: [int('lines', msg('Lines'), 2, 1, 20)],
    run: (_, o) => rule('.truncate', clampDecls(o)),
    view: (el, output, o, { h }) => boxPreview(el, h, clampDecls(o), { box: { display: o.lines === 1 ? 'block' : '-webkit-box', width: '260px', height: 'auto' }, text: `${t('The quick brown fox jumps over the lazy dog. 0123456789')} `.repeat(8) }),
    example: { match: /-webkit-line-clamp: 2;/ },
  },
  gen({
    id: 'css-centering', name: msg('CSS Centering Snippets'),
    desc: msg('Copy the right CSS to center something horizontally, vertically or both.'),
    tags: ['center a div', 'vertical align', 'middle'],
    opts: [select('method', msg('Method'), 'grid', [['grid', msg('Grid')], ['flex', 'Flexbox'], ['absolute', msg('Absolute position')], ['margin', msg('Auto margins (horizontal)')], ['text', msg('Text')]])],
    run: (_, o) => ({
      grid: '.parent {\n  display: grid;\n  place-items: center;\n}',
      flex: '.parent {\n  display: flex;\n  justify-content: center;\n  align-items: center;\n}',
      absolute: '.parent {\n  position: relative;\n}\n\n.child {\n  position: absolute;\n  inset: 0;\n  margin: auto;\n  width: fit-content;\n  height: fit-content;\n}',
      margin: '.child {\n  width: fit-content;\n  margin-inline: auto;\n}',
      text: '.element {\n  text-align: center;\n  text-wrap: balance;\n}',
    })[o.method],
    example: { match: /place-items: center;/ },
  }),

  // ---- units and typography --------------------------------------------------
  {
    id: 'px-to-rem', name: msg('PX to REM Converter'), cat: 'design', eachLine: false,
    desc: msg('Convert every px value in your CSS to rem. A plain number works too.'),
    tags: ['rem', 'pixels', 'units', 'em'],
    placeholder: msg('Paste CSS, or type a number of pixels.'),
    opts: [num('base', msg('Root font size (px)'), 16, 1, 200), int('precision', msg('Decimal places'), 4, 0, 8),
      select('unit', msg('Unit'), 'rem', ['rem', 'em']), bool('hairline', msg('Keep 1px values'), true)],
    run(input, o) {
      const convert = (v) => `${n(Number(v) / o.base, o.precision)}${o.unit}`;
      if (/^\s*-?\d*\.?\d+\s*$/.test(input)) return convert(input);
      return input.replace(/(url\([^)]*\)|"[^"\n]*"|'[^'\n]*'|@media[^{]*)|(?<![\w.#])(-?\d*\.?\d+)px\b/gi, (m, skip, v) => {
        if (skip) return m;
        return o.hairline && Math.abs(Number(v)) === 1 ? m : convert(v);
      });
    },
    example: { in: 'h1 { margin: 24px 1px 0; font-size: 40px; }', out: 'h1 { margin: 1.5rem 1px 0; font-size: 2.5rem; }' },
  },
  {
    id: 'rem-to-px', name: msg('REM to PX Converter'), cat: 'design', eachLine: false,
    desc: msg('Convert every rem value in your CSS back to pixels.'),
    tags: ['rem', 'pixels', 'units'],
    placeholder: msg('Paste CSS, or type a number of rem.'),
    opts: [num('base', msg('Root font size (px)'), 16, 1, 200), int('precision', msg('Decimal places'), 3, 0, 8)],
    run(input, o) {
      const convert = (v) => `${n(Number(v) * o.base, o.precision)}px`;
      if (/^\s*-?\d*\.?\d+\s*$/.test(input)) return convert(input);
      return input.replace(/(url\([^)]*\)|"[^"\n]*"|'[^'\n]*')|(?<![\w.#-])(-?\d*\.?\d+)rem\b/gi, (m, skip, v) => (skip ? m : convert(v)));
    },
    example: { in: '1.5rem', out: '24px' },
  },
  {
    id: 'css-unit-converter', name: msg('CSS Unit Converter'), cat: 'design',
    desc: msg('Convert a length between px, rem, em, pt, pc, inches, cm, mm and percent.'),
    tags: ['px to pt', 'pt to px', 'em', 'points', 'units'],
    placeholder: msg('A length, such as 24px or 18pt'),
    opts: [num('base', msg('Root font size (px)'), 16, 1, 200), num('parent', msg('Parent font size (px)'), 16, 1, 200)],
    run(input, o) {
      const m = /^\s*(-?\d*\.?\d+)\s*(px|rem|em|pt|pc|in|cm|mm|q|%)?\s*$/i.exec(input);
      if (!m) throw new ToolError(t('Enter a length, such as 24px, 1.5rem or 18pt.'));
      const unit = (m[2] || 'px').toLowerCase();
      const scale = { ...UNIT_PX, rem: o.base, em: o.parent, '%': o.parent / 100 };
      const px = Number(m[1]) * scale[unit];
      return Object.entries(scale).map(([u, k]) => `${n(px / k, 4)}${u === 'q' ? 'Q' : u}`).join('\n');
    },
    example: { in: '24px', match: /^24px\n18pt\n1\.5pc\n0\.25in\n0\.635cm\n6\.35mm\n25\.4Q\n1\.5rem\n1\.5em\n150%$/ },
  },
  gen({
    id: 'fluid-clamp', name: msg('Fluid Typography Calculator'),
    desc: msg('Calculate a CSS clamp() value that scales smoothly between two screen widths.'),
    tags: ['clamp', 'fluid type', 'responsive font size', 'fluid spacing'],
    opts: [
      num('min', msg('Smallest size (px)'), 16, 0, 2000), num('max', msg('Largest size (px)'), 24, 0, 2000),
      num('minvw', msg('Smallest viewport (px)'), 320, 1, 10000), num('maxvw', msg('Largest viewport (px)'), 1280, 1, 10000),
      num('base', msg('Root font size (px)'), 16, 1, 200), select('property', msg('CSS property'), 'font-size', ['font-size', 'padding', 'margin', 'gap', 'width']),
    ],
    run: (_, o) => `${o.property}: ${fluid(o.min, o.max, o.minvw, o.maxvw, o.base)};`,
    view(el, output, o, { h }) {
      const rows = [o.minvw, 480, 768, 1024, 1440, o.maxvw].sort((a, b) => a - b).filter((v, i, all) => v !== all[i - 1]).map((vw) => {
        const f = clamp((vw - o.minvw) / (o.maxvw - o.minvw));
        return [`${vw}px`, `${n(o.min + (o.max - o.min) * f, 2)}px`];
      });
      tableView(el, rows, [t('Viewport'), t('Size')], h, () => {});
      if (o.property === 'font-size') el.append(styled(h('p', t('The quick brown fox jumps over the lazy dog. 0123456789')), { 'font-size': fluid(o.min, o.max, o.minvw, o.maxvw, o.base) }));
    },
    example: { out: 'font-size: clamp(1rem, 0.8333rem + 0.8333vw, 1.5rem);' },
  }),
  gen({
    id: 'type-scale', name: msg('Type Scale Generator'),
    desc: msg('Build a modular type scale as CSS variables, with optional fluid sizes.'),
    tags: ['modular scale', 'typography', 'font sizes', 'headings'],
    opts: [
      num('base', msg('Base size (px)'), 16, 4, 96), select('ratio', msg('Ratio'), '1.25', RATIOS), int('up', msg('Steps up'), 6, 0, 12), int('down', msg('Steps down'), 2, 0, 3),
      bool('fluid', msg('Fluid sizes with clamp()'), false), num('minBase', msg('Small screen base size (px)'), 15, 4, 96), select('minRatio', msg('Small screen ratio'), '1.2', RATIOS),
    ],
    run: (_, o) => `:root {\n${typeSteps(o).map((s) => `  --text-${s.name}: ${o.fluid ? fluid(s.small, s.px, 360, 1280) : `${n(s.px / 16, 4)}rem`}; /* ${o.fluid ? `${n(s.small, 2)}–` : ''}${n(s.px, 2)}px */`).join('\n')}\n}`,
    view(el, output, o, { h, copy }) {
      el.append(h('div.box', typeSteps(o).map((s) => {
        const sample = styled(h('div', t('The quick brown fox')), { 'font-size': `${Math.min(160, s.px)}px`, 'line-height': '1.2', 'white-space': 'nowrap', overflow: 'hidden', 'text-overflow': 'ellipsis', cursor: 'pointer' });
        sample.addEventListener('click', () => copy(`font-size: var(--text-${s.name});`));
        return h('div', h('small', `${s.name} · ${n(s.px, 2)}px`), sample);
      })));
    },
    example: { match: /--text-base: 1rem; \/\* 16px \*\/\n {2}--text-sm: 0\.8rem;/ },
  }),
  gen({
    id: 'line-height-calculator', name: msg('Line Height and Measure Calculator'),
    desc: msg('Get a comfortable line height and line length for any font size.'),
    tags: ['leading', 'line length', 'readability', 'baseline grid', 'characters per line'],
    opts: [num('size', msg('Font size (px)'), 16, 6, 300), int('measure', msg('Characters per line'), 66, 20, 120), int('grid', msg('Baseline grid (px, 0 = off)'), 4, 0, 32)],
    run(_, o) {
      // Body text breathes at about 1.5; display sizes tighten towards 1.1.
      let ratio = clamp(1.5 - (o.size - 16) * 0.009 + (o.measure - 66) * 0.002, 1.1, 1.75);
      let px = o.size * ratio;
      if (o.grid) px = Math.max(Math.ceil((o.size * 1.05) / o.grid), Math.round(px / o.grid)) * o.grid;
      ratio = px / o.size;
      return rule('.text', [['font-size', `${n(o.size / 16, 4)}rem`], ['line-height', String(n(ratio, 3))], ['max-width', `${o.measure}ch`]]) + `\n/* ${t('Line height: {px}px', { px: n(px, 2) })} */`;
    },
    view(el, output, o, { h }) {
      const text = styled(h('p', `${t('The quick brown fox jumps over the lazy dog. 0123456789')} `.repeat(6)), { 'font-size': `${o.size}px`, 'line-height': /line-height: ([\d.]+)/.exec(output)[1], 'max-width': `${o.measure}ch`, margin: '0' });
      el.append(h('div.box', text));
    },
    example: { match: /line-height: 1\.5;\n {2}max-width: 66ch;/ },
  }),
  {
    id: 'tracking-converter', name: msg('Letter Spacing Converter'), cat: 'design',
    desc: msg('Convert design app tracking, percent or pixel letter spacing into CSS em.'),
    tags: ['tracking', 'kerning', 'letter-spacing'],
    placeholder: msg('A value such as 50, 5% or 0.8px'),
    opts: [num('size', msg('Font size (px)'), 16, 1, 1000)],
    run(input, o) {
      const m = /^\s*(-?\d*\.?\d+)\s*(px|em|%)?\s*$/i.exec(input);
      if (!m) throw new ToolError(t('Enter a value such as 50, 5% or 0.8px.'));
      const v = Number(m[1]);
      const unit = (m[2] || '').toLowerCase();
      const em = unit === 'px' ? v / o.size : unit === '%' ? v / 100 : unit === 'em' ? v : v / 1000;
      return `letter-spacing: ${n(em, 4)}em;\n${t('Pixels')}: ${n(em * o.size, 3)}px\n${t('Percent')}: ${n(em * 100, 3)}%\n${t('Tracking (1/1000 em)')}: ${n(em * 1000, 2)}`;
    },
    example: { in: '50', match: /^letter-spacing: 0\.05em;/ },
  },
  {
    id: 'aspect-ratio-calculator', name: msg('Aspect Ratio Calculator'), cat: 'design',
    desc: msg('Find the aspect ratio of a size and scale it to a new width or height.'),
    tags: ['16:9', 'resize dimensions', 'proportions', 'video size'],
    placeholder: msg('A size or ratio, such as 1920x1080 or 16:9'),
    opts: [num('width', msg('New width (0 = off)'), 0, 0, 100000), num('height', msg('New height (0 = off)'), 0, 0, 100000)],
    run(input, o) {
      const [w, hgt] = sizeOf(input);
      const k = 10 ** Math.max(...[w, hgt].map((v) => Math.min(4, (String(v).split('.')[1] || '').length)));
      const d = gcd(Math.round(w * k), Math.round(hgt * k)) || 1;
      const lines = [`${t('Ratio')}: ${Math.round(w * k) / d}:${Math.round(hgt * k) / d}`, `${t('Decimal')}: ${n(w / hgt, 4)}`, `CSS: aspect-ratio: ${n(w)} / ${n(hgt)};`];
      if (o.width) lines.push(`${n(o.width)} × ${n((o.width * hgt) / w, 2)}`);
      if (o.height) lines.push(`${n((o.height * w) / hgt, 2)} × ${n(o.height)}`);
      if (!o.width && !o.height) for (const target of [320, 640, 1080, 1280, 1920, 3840]) lines.push(`${target} × ${Math.round((target * hgt) / w)}`);
      return lines.join('\n');
    },
    view(el, output, o, { h, input }) {
      if (typeof input !== 'string') return;
      let size;
      try { size = sizeOf(input.split('\n')[0]); } catch { return; }
      const ratio = clamp(size[0] / size[1], 0.2, 5);
      el.append(h('div.stage', styled(h('div', `${size[0]} × ${size[1]}`), { 'aspect-ratio': String(ratio), width: `${Math.min(320, 200 * ratio)}px`, background: GRADIENT_BG, color: '#111', display: 'grid', 'place-items': 'center', 'border-radius': '8px', 'font-weight': '700' })));
    },
    example: { in: '1920x1080', opts: { width: 1280 }, match: /: 16:9\n[\s\S]*1280 × 720/ },
  },
  {
    id: 'golden-ratio-calculator', name: msg('Golden Ratio Calculator'), cat: 'design',
    desc: msg('Split or scale a length by the golden ratio for balanced layouts.'),
    tags: ['phi', '1.618', 'fibonacci', 'proportion', 'composition'],
    placeholder: msg('A length, such as 960'),
    run(input) {
      const [v] = numbersIn(input, 1, t('Enter a number.'));
      const phi = (1 + Math.sqrt(5)) / 2;
      return [`${t('Larger: {value}', { value: n(v * phi, 2) })}`, `${t('Smaller: {value}', { value: n(v / phi, 2) })}`,
        `${t('Split: {a} + {b}', { a: n(v / phi, 2), b: n(v - v / phi, 2) })}`,
        `${t('Scale')}: ${[-3, -2, -1, 0, 1, 2, 3].map((i) => n(v * phi ** i, 2)).join(', ')}`].join('\n');
    },
    view(el, output, o, { h }) {
      const row = styled(h('div.row'), { width: '100%', 'flex-wrap': 'nowrap', gap: '4px' });
      for (const [flex, label] of [[1.618, '1.618'], [1, '1']]) row.append(styled(h('div', label), { flex: String(flex), height: '160px', background: flex > 1 ? '#6366f1' : '#ec4899', color: '#fff', display: 'grid', 'place-items': 'center', 'border-radius': '8px', 'font-weight': '700' }));
      el.append(h('div.stage', row));
    },
    example: { in: '1000', match: /1618\.03[\s\S]*618\.03 \+ 381\.97/ },
  },
  gen({
    id: 'ppi-calculator', name: msg('PPI and DPI Calculator'),
    desc: msg('Calculate the pixel density of a screen from its resolution and diagonal size.'),
    tags: ['pixel density', 'screen', 'retina', 'dot pitch'],
    opts: [int('width', msg('Width (px)'), 2560, 1, 100000), int('height', msg('Height (px)'), 1440, 1, 100000), num('diagonal', msg('Diagonal (inches)'), 27, 0.1, 10000)],
    run(_, o) {
      const ppi = Math.hypot(o.width, o.height) / o.diagonal;
      return [`PPI: ${n(ppi, 2)}`, `${t('Dot pitch: {mm} mm', { mm: n(25.4 / ppi, 4) })}`,
        `${t('Screen size: {w} × {h} inches', { w: n(o.width / ppi, 2), h: n(o.height / ppi, 2) })}`,
        `${t('Megapixels: {value}', { value: n((o.width * o.height) / 1e6, 2) })}`].join('\n');
    },
    example: { match: /PPI: 108\.79/ },
  }),
  {
    id: 'print-size-calculator', name: msg('Pixels to Print Size'), cat: 'design',
    desc: msg('See how large an image can print at different resolutions.'),
    tags: ['dpi', 'print resolution', 'photo print', 'inches', 'cm'],
    placeholder: msg('A size in pixels, such as 4032x3024'),
    run(input) {
      const [w, hgt] = sizeOf(input);
      return [`DPI\t${t('inches')}\tcm`, ...[72, 150, 200, 240, 300, 600].map((dpi) => `${dpi}\t${n(w / dpi, 2)} × ${n(hgt / dpi, 2)}\t${n((w / dpi) * 2.54, 2)} × ${n((hgt / dpi) * 2.54, 2)}`)].join('\n');
    },
    view: tsvView,
    eachLine: false,
    example: { in: '3000x2400', match: /300\t10 × 8\t25\.4 × 20\.32/ },
  },
  gen({
    id: 'bleed-calculator', name: msg('Print Bleed and Pixel Calculator'),
    desc: msg('Get document size with bleed, safe area and pixel dimensions for print files.'),
    tags: ['bleed', 'safe area', 'trim', 'inches to pixels', 'cm to pixels', 'print ready'],
    opts: [
      num('width', msg('Trim width'), 210, 0.1, 100000), num('height', msg('Trim height'), 297, 0.1, 100000), select('unit', msg('Unit'), 'mm', LENGTHS),
      num('bleed', msg('Bleed on each side'), 3, 0, 1000), num('margin', msg('Safe margin inside trim'), 5, 0, 1000), int('dpi', 'DPI', 300, 1, 4800),
    ],
    run(_, o) {
      if (o.margin * 2 >= Math.min(o.width, o.height)) throw new ToolError(t('The safe margin is larger than the page.'));
      const row = (label, w, hgt) => `${label}: ${n(w)} × ${n(hgt)} ${o.unit} = ${toPx(w * MM[o.unit], o.dpi)} × ${toPx(hgt * MM[o.unit], o.dpi)} px`;
      return [row(t('With bleed'), o.width + 2 * o.bleed, o.height + 2 * o.bleed), row(t('Trim'), o.width, o.height), row(t('Safe area'), o.width - 2 * o.margin, o.height - 2 * o.margin)].join('\n');
    },
    view(el, output, o, { h }) {
      const W = o.width + 2 * o.bleed;
      const H = o.height + 2 * o.bleed;
      const box = (inset, stroke, dash) => `<rect x="${n(inset)}" y="${n(inset)}" width="${n(W - 2 * inset)}" height="${n(H - 2 * inset)}" fill="none" stroke="${stroke}" stroke-width="${n(Math.max(W, H) / 250)}" stroke-dasharray="${dash ? n(Math.max(W, H) / 60) : 'none'}"/>`;
      const scale = 360 / Math.max(W, H);
      svgPreview(el, `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(W * scale)}" height="${Math.round(H * scale)}" viewBox="0 0 ${n(W)} ${n(H)}"><rect width="100%" height="100%" fill="#fff"/>${box(Math.max(W, H) / 500, '#ef4444')}${box(o.bleed, '#111827')}${box(o.bleed + o.margin, '#3b82f6', true)}</svg>`, h);
    },
    example: { match: /216 × 303 mm = 2551 × 3579 px/ },
  }),
  gen({
    id: 'paper-sizes', name: msg('Paper Size Reference'),
    desc: msg('Look up ISO, US, envelope, photo and business card sizes in mm, inches and pixels.'),
    tags: ['a4', 'letter', 'envelope', 'business card', 'poster size'],
    opts: [select('series', msg('Series'), 'a', [['a', msg('ISO A')], ['b', msg('ISO B')], ['c', msg('Envelopes')], ['us', msg('US sizes')], ['photo', msg('Photos and posters')], ['cards', msg('Business cards')]]), int('dpi', 'DPI', 300, 1, 2400)],
    run: (_, o) => [`${t('Name')}\tmm\t${t('inches')}\tpx @ ${o.dpi} DPI`, ...PAPER[o.series].map(([name, w, hgt]) => `${name}\t${w} × ${hgt}\t${n(w / 25.4, 2)} × ${n(hgt / 25.4, 2)}\t${toPx(w, o.dpi)} × ${toPx(hgt, o.dpi)}`)].join('\n'),
    view: tsvView,
    example: { match: /A4\t210 × 297\t8\.27 × 11\.69\t2480 × 3508/ },
  }),
  gen({
    id: 'responsive-breakpoints', name: msg('Breakpoint and Media Query Generator'),
    desc: msg('Generate media queries from common breakpoint sets or your own widths.'),
    tags: ['media query', 'responsive', 'breakpoints', 'mobile first'],
    opts: [
      select('set', msg('Breakpoint set'), 'tailwind', [['tailwind', 'Tailwind'], ['bootstrap', 'Bootstrap'], ['material', 'Material'], ['simple', msg('Simple')]]),
      textOpt('custom', msg('Custom widths in px (optional)'), ''),
      select('direction', msg('Direction'), 'min', [['min', msg('Mobile first (min-width)')], ['max', msg('Desktop first (max-width)')]]),
      select('output', msg('Output'), 'css', [['css', 'CSS'], ['scss', msg('SCSS mixins')], ['vars', msg('CSS variables')]]),
    ],
    run(_, o) {
      const custom = (o.custom.match(/\d+/g) || []).slice(0, 20).map(Number);
      const list = custom.length ? [...custom].sort((a, b) => a - b).map((v, i) => [`bp${i + 1}`, v]) : BREAKPOINTS[o.set];
      if (o.output === 'vars') return `:root {\n${list.map(([k, v]) => `  --breakpoint-${k}: ${v}px;`).join('\n')}\n}`;
      const ordered = o.direction === 'max' ? [...list].reverse() : list;
      const query = (v) => (o.direction === 'min' ? `(min-width: ${v}px)` : `(max-width: ${n(v - 0.02, 2)}px)`);
      if (o.output === 'scss') return ordered.map(([k, v]) => `@mixin ${/^\d/.test(k) ? `bp-${k}` : k} {\n  @media ${query(v)} { @content; }\n}`).join('\n\n');
      return ordered.map(([k, v]) => `/* ${k} */\n@media ${query(v)} {\n}`).join('\n\n');
    },
    example: { match: /\/\* md \*\/\n@media \(min-width: 768px\)/ },
  }),
  gen({
    id: 'spacing-scale', name: msg('Spacing Scale Generator'),
    desc: msg('Create a consistent spacing system as CSS variables.'),
    tags: ['design tokens', '8pt grid', 'margin', 'padding'],
    opts: [
      num('base', msg('Base unit (px)'), 4, 1, 100), select('method', msg('Method'), 'grid', [['grid', msg('Grid multiples')], ['linear', msg('Linear')], ['geometric', msg('Geometric')], ['fibonacci', 'Fibonacci']]),
      int('steps', msg('Steps'), 10, 2, 24), num('ratio', msg('Ratio'), 1.5, 1.01, 3), textOpt('prefix', msg('Name prefix'), 'space'),
    ],
    run(_, o) {
      const multiples = [1, 2, 3, 4, 6, 8, 12, 16, 24, 32, 40, 48, 64, 80, 96, 128, 160, 192, 224, 256, 320, 384, 448, 512];
      let a = 1;
      let b = 2;
      const values = Array.from({ length: o.steps }, (_, i) => {
        if (o.method === 'linear') return o.base * (i + 1);
        if (o.method === 'geometric') return o.base * o.ratio ** i;
        if (o.method === 'fibonacci') { const v = o.base * a; [a, b] = [b, a + b]; return v; }
        return o.base * multiples[i];
      });
      return `:root {\n${values.map((v, i) => `  --${ident(o.prefix, 'space')}-${i + 1}: ${n(v / 16, 4)}rem; /* ${n(v, 2)}px */`).join('\n')}\n}`;
    },
    view(el, output, o, { h }) {
      el.append(h('div.box', [...String(output).matchAll(/(--[\w-]+): [^;]+; \/\* ([\d.]+)px/g)].map((m) => h('div.row', styled(h('small', `${m[1]} · ${m[2]}px`), { 'min-width': '170px' }), styled(h('div'), { width: `${Math.min(600, Number(m[2]))}px`, 'max-width': '100%', height: '14px', background: '#6366f1', 'border-radius': '3px' })))));
    },
    example: { match: /--space-1: 0\.25rem; \/\* 4px \*\/\n {2}--space-2: 0\.5rem;/ },
  }),
  gen({
    id: 'device-viewports', name: msg('Device Viewport Reference'),
    desc: msg('Look up typical CSS viewport sizes and pixel ratios of phones, tablets and laptops.'),
    tags: ['screen size', 'iphone', 'ipad', 'android', 'resolution', 'dpr'],
    opts: [select('type', msg('Device type'), 'all', [['all', msg('All')], ['phone', msg('Phones')], ['tablet', msg('Tablets')], ['desktop', msg('Laptops and desktops')]]), textOpt('filter', msg('Filter'), '')],
    run(_, o) {
      const q = o.filter.trim().toLowerCase();
      const rows = (o.type === 'all' ? Object.values(DEVICES).flat() : DEVICES[o.type]).filter(([name]) => name.toLowerCase().includes(q));
      if (!rows.length) throw new ToolError(t('No devices match.'));
      return [`${t('Device')}\t${t('CSS viewport')}\tDPR\t${t('Rendered pixels')}`, ...rows.map(([name, w, hgt, dpr]) => `${name}\t${w} × ${hgt}\t${dpr}\t${Math.round(w * dpr)} × ${Math.round(hgt * dpr)}`)].join('\n');
    },
    view: tsvView,
    example: { match: /iPhone 16\t393 × 852\t3\t1179 × 2556/ },
  }),
  gen({
    id: 'layout-grid-calculator', name: msg('Layout Grid Calculator'),
    desc: msg('Work out column widths from a page width, column count, gutters and margins.'),
    tags: ['12 column grid', 'gutter', 'design grid', 'column width'],
    opts: [num('width', msg('Page width'), 1200, 1, 100000), int('columns', msg('Column count'), 12, 1, 48), num('gutter', msg('Gutter'), 24, 0, 1000), num('margin', msg('Outer margin'), 24, 0, 10000)],
    run(_, o) {
      const column = (o.width - 2 * o.margin - (o.columns - 1) * o.gutter) / o.columns;
      if (column <= 0) throw new ToolError(t('The gutters and margins leave no room for columns.'));
      return [t('Column width: {value}', { value: n(column) }), '', `${t('Span')}\t${t('Width')}`, ...Array.from({ length: o.columns }, (_, i) => `${i + 1}\t${n(column * (i + 1) + o.gutter * i)}`)].join('\n');
    },
    view(el, output, o, { h }) {
      const grid = styled(h('div'), { display: 'grid', 'grid-template-columns': `repeat(${o.columns}, 1fr)`, gap: `${n((o.gutter / o.width) * 100)}%`, padding: `0 ${n((o.margin / o.width) * 100)}%`, width: '100%' });
      for (let i = 0; i < o.columns; i++) grid.append(styled(h('div'), { height: '140px', background: '#ec489955', 'border-radius': '2px' }));
      el.append(h('div.box', grid));
    },
    example: { match: /: 74\n/ },
  }),

  // ---- SVG graphics ----------------------------------------------------------
  svgGen({
    id: 'svg-blob', name: msg('SVG Blob Generator'),
    desc: msg('Generate organic blob shapes as clean SVG.'),
    tags: ['blob maker', 'organic shape', 'background shape'],
    opts: [colorOpt('color', msg('Color'), '#7c3aed'), colorOpt('color2', msg('Second color'), '#ec4899'), bool('gradient', msg('Gradient fill'), true),
      int('points', msg('Points'), 7, 3, 24), range('wobble', msg('Irregularity (%)'), 35, 0, 80), int('size', msg('Size'), 500, 16, 4000), bool('outline', msg('Outline only'), false), seedOption],
    run(_, o) {
      const random = rng(o.seed);
      const half = o.size / 2;
      const max = half * 0.9;
      const points = Array.from({ length: o.points }, (_, i) => {
        const a = (i / o.points) * 2 * Math.PI;
        const r = max * (1 - (o.wobble / 100) * random());
        return [half + r * Math.cos(a), half + r * Math.sin(a)];
      });
      const first = color(o.color);
      const defs = o.gradient ? `  <defs>\n    <linearGradient id="blob" x1="0" y1="0" x2="1" y2="1">\n      <stop offset="0" ${ink(first, 'stop-color').replace('stop-color-opacity', 'stop-opacity')}/>\n      <stop offset="1" ${ink(color(o.color2), 'stop-color').replace('stop-color-opacity', 'stop-opacity')}/>\n    </linearGradient>\n  </defs>\n` : '';
      const attr = o.outline ? 'stroke' : 'fill';
      const paintAttr = o.gradient ? `${attr}="url(#blob)"` : ink(first, attr);
      return svg(o.size, o.size, `${defs}  <path d="${smooth(points, true)}" ${paintAttr}${o.outline ? ` fill="none" stroke-width="${n(o.size / 80, 1)}"` : ''}/>`);
    },
  }),
  svgGen({
    id: 'svg-wave', name: msg('SVG Wave Generator'),
    desc: msg('Make wave section dividers as SVG for web page layouts.'),
    tags: ['section divider', 'wave maker', 'separator'],
    opts: [colorOpt('color', msg('Color'), '#6366f1'), select('style', msg('Style'), 'smooth', [['smooth', msg('Smooth')], ['sharp', msg('Sharp')], ['steps', msg('Steps')]]),
      int('waves', msg('Waves'), 3, 1, 60), range('amplitude', msg('Height (%)'), 40, 0, 100), range('jitter', msg('Irregularity (%)'), 20, 0, 100),
      int('width', msg('Width'), 1440, 10, 8000), int('height', msg('Height'), 240, 10, 4000), bool('flip', msg('Flip upside down'), false), seedOption],
    run(_, o) {
      const path = wavePath(o.width, o.height, o.waves, (o.height / 2) * (o.amplitude / 100), o.style, rng(o.seed), o.jitter / 100, o.height / 2);
      return svg(o.width, o.height, `  <path d="${path}" ${ink(color(o.color))}${o.flip ? ` transform="translate(0 ${o.height}) scale(1 -1)"` : ''}/>`, ' preserveAspectRatio="none"');
    },
  }),
  svgGen({
    id: 'svg-layered-waves', name: msg('Layered Waves Generator'),
    desc: msg('Stack colorful waves or peaks into a layered SVG background.'),
    tags: ['hero background', 'mountains', 'wave layers'],
    opts: [colorOpt('from', msg('Back color'), '#c7d2fe'), colorOpt('to', msg('Front color'), '#312e81'), colorOpt('background', msg('Background'), '#eef2ff'),
      int('layers', msg('Layers'), 5, 2, 12), int('waves', msg('Waves'), 3, 1, 30), select('style', msg('Style'), 'smooth', [['smooth', msg('Smooth')], ['sharp', msg('Sharp')], ['steps', msg('Steps')]]),
      int('width', msg('Width'), 1440, 10, 8000), int('height', msg('Height'), 600, 10, 4000), seedOption],
    run(_, o) {
      const random = rng(o.seed);
      const colors = ramp([color(o.from), color(o.to)], o.layers);
      const paths = colors.map((c, i) => {
        const mid = o.height * (0.3 + (0.6 * i) / o.layers);
        return `  <path d="${wavePath(o.width, o.height, o.waves, o.height * 0.1, o.style, random, 0.85, mid)}" ${ink(c)}/>`;
      });
      return svg(o.width, o.height, `  <rect width="100%" height="100%" ${ink(color(o.background))}/>\n${paths.join('\n')}`, ' preserveAspectRatio="none"');
    },
  }),
  svgGen({
    id: 'svg-pattern', name: msg('SVG Pattern Generator'),
    desc: msg('Create repeating dot, stripe, grid and geometric patterns as SVG.'),
    tags: ['seamless pattern', 'tile', 'background', 'hexagons'],
    opts: [select('pattern', msg('Pattern'), 'dots', [['dots', msg('Dots')], ['stripes', msg('Stripes')], ['grid', msg('Grid')], ['crosses', msg('Plus signs')], ['checker', msg('Checkerboard')], ['triangles', msg('Triangles')], ['hexagons', msg('Hexagons')], ['zigzag', msg('Zigzag')], ['waves', msg('Waves')], ['diamonds', msg('Diamonds')]]),
      colorOpt('color', msg('Color'), '#6366f1'), colorOpt('background', msg('Background'), '#eef2ff'), int('size', msg('Tile size'), 40, 4, 500),
      range('weight', msg('Weight (%)'), 20, 2, 100), range('rotate', msg('Rotation'), 0, 0, 180), int('width', msg('Width'), 800, 10, 8000), int('height', msg('Height'), 600, 10, 8000)],
    run(_, o) {
      const c = color(o.color);
      const s = o.size;
      const w = n((s * o.weight) / 200, 2);
      const fill = ink(c);
      const stroke = `fill="none" ${ink(c, 'stroke')} stroke-width="${w}"`;
      let tw = s;
      let th = s;
      let body;
      if (o.pattern === 'dots') body = `<circle cx="${s / 2}" cy="${s / 2}" r="${n(w * 1.2, 2)}" ${fill}/>`;
      else if (o.pattern === 'stripes') body = `<rect width="${n((s * o.weight) / 100, 2)}" height="${s}" ${fill}/>`;
      else if (o.pattern === 'grid') body = `<path d="M${s} 0H0V${s}" ${stroke}/>`;
      else if (o.pattern === 'crosses') body = `<path d="M${s / 2} ${s / 4}V${(s * 3) / 4}M${s / 4} ${s / 2}H${(s * 3) / 4}" ${stroke}/>`;
      else if (o.pattern === 'checker') body = `<path d="M0 0H${s / 2}V${s}H${s}V${s / 2}H0Z" ${fill}/>`;
      else if (o.pattern === 'triangles') body = `<path d="M0 ${s}L${s / 2} 0L${s} ${s}Z" ${stroke}/>`;
      else if (o.pattern === 'diamonds') body = `<path d="M${s / 2} ${n(w, 2)}L${n(s - w, 2)} ${s / 2}L${s / 2} ${n(s - w, 2)}L${n(w, 2)} ${s / 2}Z" ${fill}/>`;
      else if (o.pattern === 'zigzag') body = `<path d="M0 ${n(s * 0.7, 2)}L${s / 2} ${n(s * 0.3, 2)}L${s} ${n(s * 0.7, 2)}" ${stroke}/>`;
      else if (o.pattern === 'waves') body = `<path d="M0 ${s / 2}Q${s / 4} ${s / 4} ${s / 2} ${s / 2}T${s} ${s / 2}" ${stroke}/>`;
      else {
        const r = s / 2;
        const dy = n(r * Math.sqrt(3) / 2, 3);
        tw = r * 3;
        th = n(dy * 2, 3);
        const hexagon = (cx, cy) => `M${n(cx - r, 3)} ${n(cy, 3)}L${n(cx - r / 2, 3)} ${n(cy - dy, 3)}H${n(cx + r / 2, 3)}L${n(cx + r, 3)} ${n(cy, 3)}L${n(cx + r / 2, 3)} ${n(cy + dy, 3)}H${n(cx - r / 2, 3)}Z`;
        body = `<path d="${[[0, 0], [0, th], [tw, 0], [tw, th], [tw / 2, dy]].map(([x, y]) => hexagon(x, y)).join('')}" ${stroke}/>`;
      }
      const turn = o.rotate ? ` patternTransform="rotate(${o.rotate})"` : '';
      return svg(o.width, o.height, `  <defs>\n    <pattern id="p" width="${tw}" height="${th}" patternUnits="userSpaceOnUse"${turn}>\n      ${body}\n    </pattern>\n  </defs>\n  <rect width="100%" height="100%" ${ink(color(o.background))}/>\n  <rect width="100%" height="100%" fill="url(#p)"/>`);
    },
  }),
  svgGen({
    id: 'svg-noise', name: msg('SVG Noise and Grain Generator'),
    desc: msg('Create a film grain or noise texture overlay as a tiny SVG.'),
    tags: ['grain texture', 'noise background', 'feturbulence'],
    opts: [range('frequency', msg('Grain fineness'), 0.8, 0.01, 2, 0.01), int('octaves', msg('Detail'), 3, 1, 6), range('opacity', msg('Opacity (%)'), 35, 1, 100),
      select('type', msg('Type'), 'fractalNoise', [['fractalNoise', msg('Grain')], ['turbulence', msg('Turbulence')]]), bool('mono', msg('Monochrome'), true),
      colorOpt('background', msg('Background'), '#6366f1'), bool('transparent', msg('Transparent background'), false), int('size', msg('Size'), 400, 16, 2000), seedOption],
    run(_, o) {
      const seed = Math.floor(rng(o.seed)() * 10000);
      const gray = o.mono ? '\n    <feColorMatrix type="saturate" values="0"/>' : '';
      const base = o.transparent ? '' : `  <rect width="100%" height="100%" ${ink(color(o.background))}/>\n`;
      return svg(o.size, o.size, `  <filter id="noise" x="0" y="0" width="100%" height="100%">\n    <feTurbulence type="${o.type}" baseFrequency="${n(o.frequency)}" numOctaves="${o.octaves}" seed="${seed}" stitchTiles="stitch"/>${gray}\n  </filter>\n${base}  <rect width="100%" height="100%" filter="url(#noise)" opacity="${n(o.opacity / 100)}"/>`);
    },
  }),
  svgGen({
    id: 'svg-dot-grid', name: msg('SVG Dot Grid Generator'),
    desc: msg('Make a dot grid or halftone fade as individual SVG circles.'),
    tags: ['halftone', 'dots', 'decoration'],
    opts: [colorOpt('color', msg('Color'), '#111827'), int('columns', msg('Column count'), 16, 1, 100), int('rows', msg('Row count'), 10, 1, 100), int('gap', msg('Spacing'), 24, 2, 200),
      num('radius', msg('Dot radius'), 3, 0.2, 100), select('fade', msg('Size fade'), 'none', [['none', msg('None')], ['right', msg('To the right')], ['down', msg('Downwards')], ['center', msg('From the center')]])],
    run(_, o) {
      const fill = ink(color(o.color));
      const dots = [];
      for (let y = 0; y < o.rows; y++) {
        for (let x = 0; x < o.columns; x++) {
          const fx = o.columns > 1 ? x / (o.columns - 1) : 0;
          const fy = o.rows > 1 ? y / (o.rows - 1) : 0;
          const k = o.fade === 'right' ? 1 - fx * 0.9 : o.fade === 'down' ? 1 - fy * 0.9 : o.fade === 'center' ? clamp(1 - Math.hypot(fx - 0.5, fy - 0.5) * 1.35, 0.08, 1) : 1;
          dots.push(`<circle cx="${n(o.gap * (x + 0.5), 1)}" cy="${n(o.gap * (y + 0.5), 1)}" r="${n(o.radius * k, 2)}"/>`);
        }
      }
      return svg(o.columns * o.gap, o.rows * o.gap, `  <g ${fill}>\n    ${dots.join('\n    ')}\n  </g>`);
    },
  }),
  svgGen({
    id: 'svg-low-poly', name: msg('Low Poly Background Generator'),
    desc: msg('Generate a triangulated low poly SVG background from your colors.'),
    tags: ['polygon background', 'triangles', 'geometric'],
    opts: [textOpt('colors', msg('Colors'), '#0ea5e9, #6366f1, #ec4899'), int('cell', msg('Triangle size'), 100, 24, 600), range('jitter', msg('Irregularity (%)'), 70, 0, 100),
      int('width', msg('Width'), 1200, 24, 4000), int('height', msg('Height'), 700, 24, 4000), seedOption],
    run(_, o) {
      const colors = splitTop(o.colors).map(color);
      if (!colors.length) throw new ToolError(t('Enter a color, such as #ff8800, rgb(255, 136, 0) or tomato.'));
      const cols = Math.min(60, Math.ceil(o.width / o.cell));
      const rows = Math.min(60, Math.ceil(o.height / o.cell));
      const random = rng(o.seed);
      const points = Array.from({ length: rows + 1 }, (_, y) => Array.from({ length: cols + 1 }, (_, x) => {
        const j = (edge) => (edge ? 0 : (random() - 0.5) * (o.jitter / 100) * 0.8);
        return [((x + j(x === 0 || x === cols)) * o.width) / cols, ((y + j(y === 0 || y === rows)) * o.height) / rows];
      }));
      const shapes = [];
      for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
          const [a, b, c, d] = [points[y][x], points[y][x + 1], points[y + 1][x + 1], points[y + 1][x]];
          for (const tri of random() < 0.5 ? [[a, b, c], [a, c, d]] : [[a, b, d], [b, c, d]]) {
            const mx = (tri[0][0] + tri[1][0] + tri[2][0]) / 3 / o.width;
            const my = (tri[0][1] + tri[1][1] + tri[2][1]) / 3 / o.height;
            const at = clamp((mx + my) / 2 + (random() - 0.5) * 0.15);
            const k = Math.min(colors.length - 2, Math.floor(at * (colors.length - 1)));
            const value = hex(colors.length === 1 ? shade(colors[0], (random() - 0.5) * 0.2) : mix(colors[k], colors[k + 1], at * (colors.length - 1) - k));
            shapes.push(`  <path d="M${tri.map((p) => `${n(p[0], 1)} ${n(p[1], 1)}`).join('L')}Z" fill="${value}" stroke="${value}"/>`);
          }
        }
      }
      return svg(o.width, o.height, shapes.join('\n'));
    },
  }),
  svgGen({
    id: 'svg-shape', name: msg('SVG Polygon and Star Generator'),
    desc: msg('Draw regular polygons, stars and bursts as SVG with rounded joins.'),
    tags: ['star maker', 'hexagon', 'badge', 'burst'],
    opts: [select('shape', msg('Shape'), 'star', [['polygon', msg('Regular polygon')], ['star', msg('Star')], ['burst', msg('Wavy badge')]]), int('sides', msg('Sides or points'), 5, 3, 100),
      range('inner', msg('Inner radius (%)'), 45, 5, 100), range('rotate', msg('Rotation'), 0, 0, 360), range('round', msg('Corner rounding'), 0, 0, 40),
      colorOpt('color', msg('Color'), '#f59e0b'), int('size', msg('Size'), 400, 16, 4000)],
    run(_, o) {
      const k = o.size / 100;
      const radius = 48 - o.round / 4;
      const star = o.shape !== 'polygon';
      const points = ring(star ? o.sides * 2 : o.sides, (i) => (star && i % 2 ? (radius * o.inner) / 100 : radius), o.rotate).map(([x, y]) => [x * k, y * k]);
      const d = o.shape === 'burst' ? smooth(points, true) : `M${points.map(([x, y]) => `${n(x, 2)} ${n(y, 2)}`).join('L')}Z`;
      const c = color(o.color);
      return svg(o.size, o.size, `  <path d="${d}" ${ink(c)}${o.round && o.shape !== 'burst' ? ` ${ink(c, 'stroke')} stroke-width="${n((o.round / 2) * k, 2)}" stroke-linejoin="round"` : ''}/>`);
    },
  }),
  svgGen({
    id: 'svg-placeholder', name: msg('SVG Placeholder Image'),
    desc: msg('Create a lightweight placeholder image of any size with its own label.'),
    tags: ['dummy image', 'mockup', 'placeholder'],
    opts: [int('width', msg('Width'), 600, 1, 10000), int('height', msg('Height'), 400, 1, 10000), colorOpt('background', msg('Background'), '#e2e8f0'),
      colorOpt('color', msg('Text color'), '#475569'), textOpt('text', msg('Label (blank shows the size)'), '')],
    run(_, o) {
      const label = (o.text || `${o.width} × ${o.height}`).slice(0, 200);
      const size = Math.max(6, Math.round(Math.min(o.height / 4, (o.width * 1.5) / Math.max(4, label.length), 96)));
      return svg(o.width, o.height, `  <rect width="100%" height="100%" ${ink(color(o.background))}/>\n  <text x="50%" y="50%" ${ink(color(o.color))} font-family="system-ui, sans-serif" font-size="${size}" font-weight="600" text-anchor="middle" dominant-baseline="central">${esc(label)}</text>`);
    },
    example: { opts: { width: 100, height: 50 }, match: />100 × 50<\/text>/ },
  }),
  {
    id: 'svg-initials-avatar', name: msg('Initials Avatar Generator'), cat: 'design',
    desc: msg('Turn a name into an SVG avatar with initials and a consistent color.'),
    tags: ['profile picture', 'monogram', 'letter avatar'],
    placeholder: msg('A name, such as Ada Lovelace'),
    eachLine: false,
    opts: [int('size', msg('Size'), 256, 16, 2000), select('shape', msg('Shape'), 'circle', [['circle', msg('Circle')], ['rounded', msg('Rounded rectangle')], ['square', msg('Square')]])],
    run(input, o) {
      const words = input.trim().split(/\s+/).filter(Boolean);
      if (!words.length) throw new ToolError(t('Type a name.'));
      const first = (w) => [...w][0];
      const initials = (first(words[0]) + (words.length > 1 ? first(words.at(-1)) : '')).toUpperCase();
      let hash = 0;
      for (const ch of words.join(' ').toLowerCase()) hash = (Math.imul(hash, 31) + ch.codePointAt(0)) | 0;
      const bg = hex(gamutMap(fromOklch([0.52, 0.15, Math.abs(hash) % 360])));
      const half = o.size / 2;
      const back = o.shape === 'circle' ? `<circle cx="${half}" cy="${half}" r="${half}" fill="${bg}"/>` : `<rect width="${o.size}" height="${o.size}" rx="${o.shape === 'rounded' ? n(o.size / 6, 1) : 0}" fill="${bg}"/>`;
      return svg(o.size, o.size, `  ${back}\n  <text x="50%" y="50%" fill="#ffffff" font-family="system-ui, sans-serif" font-size="${n(o.size * 0.4, 1)}" font-weight="600" text-anchor="middle" dominant-baseline="central">${esc(initials)}</text>`);
    },
    view: svgView,
    example: { in: 'Ada Lovelace', match: />AL<\/text>/ },
  },
  {
    id: 'svg-sparkline', name: msg('SVG Sparkline Generator'), cat: 'design', eachLine: false,
    desc: msg('Turn a list of numbers into a small SVG line or bar chart.'),
    tags: ['mini chart', 'trend line', 'bar chart'],
    placeholder: msg('Numbers separated by spaces, commas or new lines.'),
    opts: [select('type', msg('Type'), 'line', [['line', msg('Line')], ['smooth', msg('Smooth')], ['bar', msg('Bars')]]), colorOpt('color', msg('Color'), '#6366f1'), bool('area', msg('Fill under the line'), true),
      bool('dot', msg('Mark the last point'), true), int('width', msg('Width'), 240, 10, 4000), int('height', msg('Height'), 60, 10, 2000), num('stroke', msg('Line width'), 2, 0.2, 40)],
    run(input, o) {
      const values = numbersIn(input, 2, t('Enter at least two numbers.'));
      if (values.length > 5000) throw new ToolError(t('Too many values. The limit is {max}.', { max: 5000 }));
      const bar = o.type === 'bar';
      const min = Math.min(...values, ...(bar ? [0] : []));
      const max = Math.max(...values, ...(bar ? [0] : []));
      const pad = o.stroke * 1.6;
      const y = (v) => n(max === min ? o.height / 2 : pad + (1 - (v - min) / (max - min)) * (o.height - 2 * pad), 2);
      const c = color(o.color);
      if (bar) {
        const w = o.width / values.length;
        return svg(o.width, o.height, `  <g ${ink(c)}>\n${values.map((v, i) => `    <rect x="${n(i * w + w * 0.1, 2)}" y="${Math.min(y(v), y(0))}" width="${n(w * 0.8, 2)}" height="${n(Math.max(1, Math.abs(y(v) - y(0))), 2)}"/>`).join('\n')}\n  </g>`);
      }
      const points = values.map((v, i) => [n(pad + (i / (values.length - 1)) * (o.width - 2 * pad), 2), y(v)]);
      const d = o.type === 'smooth' ? smooth(points, false) : `M${points.map((p) => p.join(' ')).join('L')}`;
      const parts = [];
      if (o.area) parts.push(`  <path d="${d}L${points.at(-1)[0]} ${o.height}L${points[0][0]} ${o.height}Z" ${ink(alpha(c, 0.18))}/>`);
      parts.push(`  <path d="${d}" fill="none" ${ink(c, 'stroke')} stroke-width="${o.stroke}" stroke-linecap="round" stroke-linejoin="round"/>`);
      if (o.dot) parts.push(`  <circle cx="${points.at(-1)[0]}" cy="${points.at(-1)[1]}" r="${n(o.stroke * 1.5, 2)}" ${ink(c)}/>`);
      return svg(o.width, o.height, parts.join('\n'));
    },
    view: svgView,
    example: { in: '1, 5, 3, 9, 6', match: /^<svg[\s\S]*<circle/ },
  },
  {
    id: 'svg-to-data-uri', name: msg('SVG to CSS Data URI'), cat: 'design', eachLine: false,
    desc: msg('Encode SVG as a compact data URI for CSS backgrounds, masks or image tags.'),
    tags: ['background-image', 'inline svg', 'encode svg'],
    placeholder: msg('Paste SVG markup.'),
    opts: [select('output', msg('Output'), 'background', [['background', msg('CSS background')], ['mask', msg('CSS mask (recolorable icon)')], ['uri', 'Data URI'], ['img', msg('HTML image tag')]])],
    run(input, o) {
      const uri = svgDataUri(input);
      if (o.output === 'uri') return uri;
      if (o.output === 'img') return `<img src="${uri}" alt="">`;
      if (o.output === 'mask') return `.icon {\n  width: 1em;\n  height: 1em;\n  background-color: currentColor;\n  -webkit-mask: url("${uri}") center / contain no-repeat;\n  mask: url("${uri}") center / contain no-repeat;\n}`;
      return `.element {\n  background-image: url("${uri}");\n}`;
    },
    view(el, output, o, { h, input }) {
      if (typeof input === 'string') svgPreview(el, input.trim().replace(/^<\?xml[\s\S]*?\?>\s*/, ''), h);
    },
    example: { in: '<svg viewBox="0 0 1 1"><path fill="#f00" d="M0 0h1v1z"/></svg>', opts: { output: 'uri' }, out: "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 1 1'%3E%3Cpath fill='%23f00' d='M0 0h1v1z'/%3E%3C/svg%3E" },
  },
  {
    id: 'svg-to-react', name: msg('SVG to React Component'), cat: 'design', eachLine: false,
    desc: msg('Convert SVG markup into a clean React component in JSX or TypeScript.'),
    tags: ['jsx', 'tsx', 'icon component', 'svgr'],
    placeholder: msg('Paste SVG markup.'),
    opts: [textOpt('component', msg('Component name'), 'Icon'), bool('typescript', 'TypeScript', true), bool('size', msg('Add a size prop'), false), bool('currentColor', msg('Use currentColor for fill and stroke'), false)],
    run: (input, o) => svgToJsx(input, o),
    example: { in: '<svg viewBox="0 0 2 2"><path stroke-width="1" class="a" d="M0 0"/></svg>', opts: { typescript: false }, out: 'export default function Icon(props) {\n  return (\n    <svg viewBox="0 0 2 2" {...props}>\n      <path strokeWidth="1" className="a" d="M0 0" />\n    </svg>\n  );\n}' },
  },
  {
    id: 'svg-recolor', name: msg('SVG Recolor'), cat: 'design', eachLine: false,
    desc: msg('Swap the colors inside an SVG, or switch an icon to currentColor.'),
    tags: ['change svg color', 'currentcolor', 'icon color'],
    placeholder: msg('Paste SVG markup.'),
    opts: [select('mode', msg('Method'), 'current', [['current', msg('Use currentColor')], ['single', msg('One new color')], ['map', msg('Replace in order')]]),
      textOpt('colors', msg('New colors'), '#6366f1')],
    run(input, o) {
      if (!/<svg[\s>]/i.test(input)) throw new ToolError(t('Paste SVG markup that starts with <svg.'));
      const next = o.mode === 'current' ? [] : splitTop(o.colors).map(cssColor);
      if (o.mode !== 'current' && !next.length) throw new ToolError(t('Enter a color, such as #ff8800, rgb(255, 136, 0) or tomato.'));
      const seen = [];
      return input.replace(/((?<![\w-])(?:fill|stroke|stop-color|flood-color|lighting-color|color)\s*(?:=\s*["']|:\s*))([^"';}<>]+)/gi, (m, lead, value) => {
        const c = parseColor(value);
        if (!c || c.a === 0) return m;
        if (o.mode === 'current') return `${lead}currentColor`;
        const key = hex(c);
        if (!seen.includes(key)) seen.push(key);
        return `${lead}${next[o.mode === 'single' ? 0 : seen.indexOf(key) % next.length]}`;
      });
    },
    view: (el, output, o, { h }) => { if (typeof output === 'string') svgPreview(el, output.trim().replace(/^<\?xml[\s\S]*?\?>\s*/, ''), h); },
    example: { in: '<svg><path fill="#f00" style="stroke: blue" /><g fill="none"/></svg>', out: '<svg><path fill="currentColor" style="stroke: currentColor" /><g fill="none"/></svg>' },
  },
  {
    id: 'svg-viewbox', name: msg('SVG viewBox Fixer'), cat: 'design', eachLine: false,
    desc: msg('Make an SVG scale properly by adding a viewBox, then keep, set or remove its size.'),
    tags: ['responsive svg', 'resize svg', 'width height'],
    placeholder: msg('Paste SVG markup.'),
    opts: [select('size', msg('Width and height'), 'remove', [['remove', msg('Remove (fills its container)')], ['keep', msg('Keep')], ['set', msg('Set new width')]]),
      num('width', msg('New width'), 24, 1, 100000), textOpt('viewbox', msg('Replace viewBox (optional)'), '')],
    run(input, o) {
      const tag = /<svg(?=[\s/>])(?:[^>"']|"[^"]*"|'[^']*')*>/i.exec(input);
      if (!tag) throw new ToolError(t('Paste SVG markup that starts with <svg.'));
      const attr = (name) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`);
      const read = (name) => { const m = attr(name).exec(tag[0]); return m ? (m[1] ?? m[2]) : null; };
      const length = (v) => (v != null && /^\s*\d*\.?\d+\s*(px)?\s*$/.test(v) ? parseFloat(v) : null);
      const w = length(read('width'));
      const hgt = length(read('height'));
      let box = o.viewbox.trim() || read('viewBox') || (w && hgt ? `0 0 ${w} ${hgt}` : null);
      const parts = box?.trim().split(/[\s,]+/).map(Number);
      if (!parts || parts.length !== 4 || !parts.every(Number.isFinite) || parts[2] <= 0 || parts[3] <= 0) throw new ToolError(t('There is no usable viewBox or pixel size. Enter a viewBox such as 0 0 24 24.'));
      box = parts.join(' ');
      let next = tag[0].replace(attr('viewBox'), '');
      if (o.size !== 'keep') next = next.replace(attr('width'), '').replace(attr('height'), '');
      const size = o.size === 'set' ? ` width="${n(o.width)}" height="${n((o.width * parts[3]) / parts[2])}"` : '';
      next = next.replace(/^<svg/i, `<svg viewBox="${box}"${size}`);
      return input.slice(0, tag.index) + next + input.slice(tag.index + tag[0].length);
    },
    example: { in: '<svg width="24" height="24"><path d="M0 0"/></svg>', out: '<svg viewBox="0 0 24 24"><path d="M0 0"/></svg>' },
  },
  {
    id: 'svg-path-formatter', name: msg('SVG Path Formatter'), cat: 'design',
    desc: msg('Round, shorten and convert SVG path data between absolute and relative commands.'),
    tags: ['path d', 'minify path', 'absolute relative'],
    placeholder: msg('Path data, such as M10 10 L20 20'),
    opts: [select('mode', msg('Commands'), 'absolute', [['absolute', msg('Absolute')], ['relative', msg('Relative')]]), int('precision', msg('Decimal places'), 2, 0, 8), bool('lines', msg('One command per line'), false)],
    run(input, o) {
      const out = writePath(absolutePath(parsePath(input)), o.precision, o.mode === 'relative');
      return o.lines ? out.replace(/(?!^)([A-DF-Za-df-z])/g, '\n$1') : out;
    },
    view: pathView,
    example: { in: 'm10.123 10 l5 5 h-2.5 z', opts: { precision: 1 }, out: 'M10.1 10L15.1 15H12.6Z' },
  },
  {
    id: 'svg-path-transform', name: msg('SVG Path Scale and Move'), cat: 'design',
    desc: msg('Scale, flip and move SVG path data, or fit it into a new box.'),
    tags: ['resize path', 'translate path', 'normalize icon'],
    placeholder: msg('Path data, such as M10 10 L20 20'),
    opts: [num('scalex', msg('Scale X'), 1, -10000, 10000), num('scaley', msg('Scale Y'), 1, -10000, 10000), num('dx', msg('Move X'), 0, -1000000, 1000000), num('dy', msg('Move Y'), 0, -1000000, 1000000),
      num('fit', msg('Fit into a square of this size (0 = off)'), 0, 0, 100000), int('precision', msg('Decimal places'), 3, 0, 8)],
    run(input, o) {
      let commands = absolutePath(parsePath(input));
      if (o.fit) {
        const box = pathBounds(commands);
        const k = o.fit / (Math.max(box.width, box.height) || 1);
        commands = transformPath(commands, k, k, (o.fit - box.width * k) / 2 - box.x * k, (o.fit - box.height * k) / 2 - box.y * k);
      } else commands = transformPath(commands, o.scalex, o.scaley, o.dx, o.dy);
      return writePath(commands, o.precision, false);
    },
    view: pathView,
    example: { in: 'M0 0 L10 10 A5 5 0 0 1 20 10', opts: { scalex: 2, scaley: 2, dx: 1 }, out: 'M1 0L21 20A10 10 0 0 1 41 20' },
  },
  {
    id: 'svg-path-bounds', name: msg('SVG Path Bounding Box'), cat: 'design',
    desc: msg('Measure the bounding box of path data and get a tight viewBox.'),
    tags: ['viewbox calculator', 'bbox', 'crop icon'],
    placeholder: msg('Path data, such as M10 10 L20 20'),
    opts: [num('padding', msg('Padding'), 0, 0, 100000)],
    run(input, o) {
      const box = pathBounds(absolutePath(parsePath(input)));
      return `viewBox="${n(box.x - o.padding)} ${n(box.y - o.padding)} ${n(box.width + 2 * o.padding)} ${n(box.height + 2 * o.padding)}"\n${t('Width')}: ${n(box.width)}\n${t('Height')}: ${n(box.height)}`;
    },
    view: (el, output, o, { h, input }) => { if (typeof input === 'string') pathView(el, input.split('\n')[0], o, { h }); },
    example: { in: 'M2 3 H12 V8 H2 Z', match: /^viewBox="2 3 10 5"/ },
  },

  // ---- glyphs ----------------------------------------------------------------
  {
    id: 'symbol-reference', name: msg('Symbols and Glyphs'), cat: 'design',
    desc: msg('Find arrows, math, currency, keyboard and other symbols and copy them with one click.'),
    tags: ['special characters', 'unicode', 'glyph', 'copy paste symbols', 'html entities', 'arrows'],
    ui(root, ctx) {
      const { h } = ctx;
      let form = Object.hasOwn(GLYPH_FORMS, ctx.params.format) ? ctx.params.format : 'char';
      const search = h('input', { type: 'text', spellcheck: 'false', 'aria-label': t('Search'), placeholder: t('Search, such as arrow or euro') });
      search.value = String(ctx.params.q || ctx.input || '').slice(0, 80);
      const pick = h('select', { 'aria-label': t('Copy as') },
        [['char', t('Character')], ['html', t('HTML code')], ['css', t('CSS escape')], ['js', t('JavaScript escape')], ['unicode', 'Unicode']].map(([v, label]) => h('option', { value: v }, label)));
      pick.value = form;
      pick.addEventListener('change', () => { form = pick.value; });
      const list = h('div');
      function draw() {
        const q = search.value.trim().toLowerCase();
        const sections = SYMBOLS.map(([title, data]) => {
          const label = t(title);
          const items = data.split(',').map((entry) => {
            const at = entry.indexOf(' ');
            return [entry.slice(0, at), entry.slice(at + 1)];
          }).filter(([glyph, words]) => !q || glyph === q || words.includes(q) || label.toLowerCase().includes(q) || codeOf(glyph)[0].toLowerCase() === q.replace(/^u\+/, ''));
          if (!items.length) return null;
          const grid = styled(h('div'), { display: 'grid', 'grid-template-columns': 'repeat(auto-fill, minmax(52px, 1fr))', gap: '6px' });
          grid.append(...items.map(([glyph, words]) => {
            const button = h('button.btn', { type: 'button', title: `${words} · U+${codeOf(glyph)[0]}`, 'aria-label': words, onclick: () => ctx.copy(GLYPH_FORMS[form](glyph)) }, glyph);
            return styled(button, { 'font-size': '1.4rem', 'min-height': '52px', padding: '0' });
          }));
          return h('section', h('h3', label), grid);
        }).filter(Boolean);
        list.replaceChildren(...(sections.length ? sections : [h('div.status', t('Nothing found.'))]));
      }
      search.addEventListener('input', draw);
      root.append(h('div.options', h('div.field', h('label', t('Search')), search), h('div.field', h('label', t('Copy as')), pick)), list);
      draw();
    },
  },
  {
    id: 'glyph-codes', name: msg('Character to CSS and HTML Codes'), cat: 'design',
    desc: msg('Get the Unicode, HTML, CSS and JavaScript codes for any character.'),
    tags: ['css content', 'unicode lookup', 'escape', 'icon font'],
    placeholder: msg('Paste one or more characters.'),
    eachLine: false,
    run(input) {
      const chars = [...input.replace(/\s/g, '')];
      if (!chars.length) throw new ToolError(t('Paste one or more characters.'));
      if (chars.length > 500) throw new ToolError(t('Too many characters. The limit is {max}.', { max: 500 }));
      return [`${t('Character')}\tUnicode\tHTML\tCSS\tJavaScript`, ...chars.map((c) => ['char', 'unicode', 'html', 'css', 'js'].map((k) => GLYPH_FORMS[k](c)).join('\t'))].join('\n');
    },
    view: tsvView,
    example: { in: '→', match: /→\tU\+2192\t&#x2192;\t\\2192\t\\u\{2192\}/ },
  },
];

// ---- builders used above -----------------------------------------------------

function gridDecls(o) {
  const custom = o.template.trim();
  // Only the characters grid templates need, so a link cannot smuggle in url() or extra rules.
  const safe = custom && /^[\w\s.%(),-]+$/.test(custom) && !/url|image/i.test(custom);
  if (custom && !safe) throw new ToolError(t('That column template has characters that are not allowed.'));
  const columns = safe ? custom : o.mode === 'fixed' ? `repeat(${o.columns}, minmax(0, 1fr))` : `repeat(${o.mode}, minmax(min(${o.min}px, 100%), 1fr))`;
  return [['display', 'grid'], ['grid-template-columns', columns], ...(o.mode === 'fixed' ? [['grid-template-rows', `repeat(${o.rows}, auto)`]] : []), ['gap', `${o.gap}px`]];
}

function parseAreas(input) {
  const grid = String(input).split('\n').map((line) => line.replace(/["';]/g, ' ').trim().split(/\s+/).filter(Boolean)).filter((r) => r.length);
  const hint = () => new ToolError(t('Every row needs the same number of cells. Use a dot for an empty cell.'));
  if (!grid.length || grid.length > 40 || grid[0].length > 24 || grid.some((r) => r.length !== grid[0].length)) throw hint();
  const cells = new Map();
  grid.forEach((r, y) => r.forEach((name, x) => {
    if (name === '.') return;
    if (!/^[A-Za-z_][\w-]*$/.test(name)) throw new ToolError(t('"{value}" is not a valid area name.', { value: name.slice(0, 40) }));
    if (!cells.has(name)) cells.set(name, []);
    cells.get(name).push([x, y]);
  }));
  for (const [name, list] of cells) {
    const xs = list.map((c) => c[0]);
    const ys = list.map((c) => c[1]);
    if ((Math.max(...xs) - Math.min(...xs) + 1) * (Math.max(...ys) - Math.min(...ys) + 1) !== list.length) throw new ToolError(t('The area "{name}" must form a rectangle.', { name }));
  }
  return grid;
}

function triangleDecls(o) {
  const c = cssColor(o.color);
  const { width: w, height: hgt, direction: dir } = o;
  if (o.method === 'clip') {
    const shapes = { top: '50% 0%, 100% 100%, 0% 100%', bottom: '0% 0%, 100% 0%, 50% 100%', left: '0% 50%, 100% 0%, 100% 100%', right: '0% 0%, 100% 50%, 0% 100%', 'top-left': '0% 0%, 100% 0%, 0% 100%', 'top-right': '0% 0%, 100% 0%, 100% 100%', 'bottom-left': '0% 0%, 100% 100%, 0% 100%', 'bottom-right': '100% 0%, 100% 100%, 0% 100%' };
    return [['width', `${w}px`], ['height', `${hgt}px`], ['background', c], ['clip-path', `polygon(${shapes[dir]})`]];
  }
  const T = 'transparent';
  const table = {
    top: [`0 ${w / 2}px ${hgt}px ${w / 2}px`, [T, T, c, T]],
    bottom: [`${hgt}px ${w / 2}px 0 ${w / 2}px`, [c, T, T, T]],
    left: [`${hgt / 2}px ${w}px ${hgt / 2}px 0`, [T, c, T, T]],
    right: [`${hgt / 2}px 0 ${hgt / 2}px ${w}px`, [T, T, T, c]],
    'top-left': [`${hgt}px ${w}px 0 0`, [c, T, T, T]],
    'top-right': [`0 ${w}px ${hgt}px 0`, [T, c, T, T]],
    'bottom-left': [`${hgt}px 0 0 ${w}px`, [T, T, T, c]],
    'bottom-right': [`0 0 ${hgt}px ${w}px`, [T, T, c, T]],
  };
  return [['width', '0'], ['height', '0'], ['border-style', 'solid'], ['border-width', table[dir][0]], ['border-color', table[dir][1].join(' ')]];
}

function checkboxCss(o) {
  const c = cssColor(o.color);
  const s = o.size;
  return `.check {\n  appearance: none;\n  -webkit-appearance: none;\n  display: inline-grid;\n  place-content: center;\n  width: ${s}px;\n  height: ${s}px;\n  margin: 0;\n  border: 2px solid ${cssColor(o.border)};\n  border-radius: ${o.radius}px;\n  background: #ffffff;\n  cursor: pointer;\n}\n\n.check[type="radio"] { border-radius: 50%; }\n.check:checked { border-color: ${c}; background: ${c}; }\n\n.check:checked::before {\n  content: "";\n  width: ${n(s * 0.28, 1)}px;\n  height: ${n(s * 0.52, 1)}px;\n  margin-top: -${n(s * 0.1, 1)}px;\n  border: solid ${hex(readableOn(color(o.color)))};\n  border-width: 0 ${Math.max(2, Math.round(s / 9))}px ${Math.max(2, Math.round(s / 9))}px 0;\n  transform: rotate(45deg);\n}\n\n.check[type="radio"]:checked { background: #ffffff; }\n\n.check[type="radio"]:checked::before {\n  width: ${n(s * 0.45, 1)}px;\n  height: ${n(s * 0.45, 1)}px;\n  margin: 0;\n  border: 0;\n  border-radius: 50%;\n  background: ${c};\n  transform: none;\n}\n\n.check:focus-visible { outline: 2px solid ${c}; outline-offset: 2px; }`;
}

function tooltipCss(o) {
  const bg = cssColor(o.background);
  const side = o.side;
  const horizontal = side === 'left' || side === 'right';
  const centre = horizontal ? [['top', '50%'], ['transform', 'translateY(-50%)']] : [['left', '50%'], ['transform', 'translateX(-50%)']];
  return [
    rule('.tooltip', [['position', 'relative']]),
    rule('.tooltip::after', [['content', 'attr(data-tooltip)'], ['position', 'absolute'], [OPPOSITE[side], 'calc(100% + 10px)'], ...centre, ['padding', '6px 10px'], ['border-radius', `${o.radius}px`], ['background', bg], ['color', cssColor(o.color)], ['font', '500 13px/1.3 system-ui, sans-serif'], ['white-space', 'nowrap'], ['pointer-events', 'none'], ['opacity', '0'], ['transition', 'opacity 0.15s']]),
    rule('.tooltip::before', [['content', '""'], ['position', 'absolute'], [OPPOSITE[side], 'calc(100% - 2px)'], ...centre, ['border', '6px solid transparent'], [`border-${side}-color`, bg], ['pointer-events', 'none'], ['opacity', '0'], ['transition', 'opacity 0.15s']]),
    '.tooltip:hover::after, .tooltip:hover::before,\n.tooltip:focus-visible::after, .tooltip:focus-visible::before {\n  opacity: 1;\n}',
  ].join('\n\n');
}

function scrollbarCss(o) {
  const thumb = cssColor(o.thumb);
  const track = cssColor(o.track);
  return `.scroller::-webkit-scrollbar { width: ${o.width}px; height: ${o.width}px; }\n.scroller::-webkit-scrollbar-track { background: ${track}; }\n.scroller::-webkit-scrollbar-thumb { background: ${thumb}; border-radius: ${o.width}px; }\n\n@supports not selector(::-webkit-scrollbar) {\n  .scroller {\n    scrollbar-color: ${thumb} ${track};\n    scrollbar-width: ${o.width < 9 ? 'thin' : 'auto'};\n  }\n}`;
}

function clampDecls(o) {
  return o.lines === 1
    ? [['overflow', 'hidden'], ['white-space', 'nowrap'], ['text-overflow', 'ellipsis']]
    : [['display', '-webkit-box'], ['-webkit-box-orient', 'vertical'], ['-webkit-line-clamp', String(o.lines)], ['line-clamp', String(o.lines)], ['overflow', 'hidden']];
}
