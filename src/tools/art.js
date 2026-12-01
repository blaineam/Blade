// Emoji and text art. The engines live in lib/art and are loaded only when used.
import { t, msg } from '../core/i18n.js';
import { ToolError } from '../core/values.js';
import { parseColor } from './lib/image/pixels.js';
import { ansiLines, shellArt, shellAnimation, htmlArt, parseAnsi, drawCells } from './lib/art/cells.js';
import { imageToCells } from './lib/art/image.js';

const bool = (id, label, def = false) => ({ id, type: 'bool', label, default: def });
const int = (id, label, def, min, max, extra = {}) => ({ id, type: 'int', label, default: def, min, max, ...extra });
const select = (id, label, choices, def) => ({ id, type: 'select', label, choices, default: def ?? choices[0][0] });

const colorDepth = (def) => select('color', msg('Colors'), [['none', msg('No color')], ['truecolor', msg('Full color (24-bit)')], ['256', msg('256 colors')], ['16', msg('16 colors')]], def);
const colorHelp = msg('Older terminal apps may need 256 colors.');
const outputOption = (def) => select('output', msg('Output'), [['text', msg('Text')], ['script', msg('Bash script')], ['paste', msg('Command to paste into a terminal')], ['html', 'HTML']], def);

// The preview draws from cells, remembered by the output they produced.
const made = new Map();
const remember = (output, rows) => {
  made.set(output, rows);
  if (made.size > 6) made.delete(made.keys().next().value);
  return output;
};
const view = (el, output, _o, { h }) => { const rows = made.get(output); if (rows) drawCells(el, rows, h); };

/** Cells written out the way the person chose. */
function write(rows, o) {
  const depth = o.color;
  if (o.output === 'html') return remember(htmlArt(depth === 'none' ? rows.map((r) => r.map((c) => ({ c: c.c }))) : rows), rows);
  const lines = ansiLines(rows, depth);
  const out = o.output === 'script' || o.output === 'paste' ? shellArt(lines, { header: o.output === 'script' }) : lines.join('\n');
  return remember(out, depth === 'none' ? rows.map((r) => r.map((c) => ({ c: c.c }))) : rows);
}

const MAX_OUTPUT = 4_000_000;
const MAX_ANIMATION_FRAMES = 120;

// ---- banners ----------------------------------------------------------------

const FONTS = {
  Standard: () => import('figlet/importable-fonts/Standard.js'),
  Big: () => import('figlet/importable-fonts/Big.js'),
  Slant: () => import('figlet/importable-fonts/Slant.js'),
  Small: () => import('figlet/importable-fonts/Small.js'),
  'Small Slant': () => import('figlet/importable-fonts/Small Slant.js'),
  Doom: () => import('figlet/importable-fonts/Doom.js'),
  Banner: () => import('figlet/importable-fonts/Banner.js'),
  Block: () => import('figlet/importable-fonts/Block.js'),
  Shadow: () => import('figlet/importable-fonts/Shadow.js'),
  'ANSI Shadow': () => import('figlet/importable-fonts/ANSI Shadow.js'),
  'ANSI Regular': () => import('figlet/importable-fonts/ANSI Regular.js'),
  Mini: () => import('figlet/importable-fonts/Mini.js'),
  'Star Wars': () => import('figlet/importable-fonts/Star Wars.js'),
};

const hue = (h) => {
  const f = (n) => { const k = (n + h * 6) % 6; return Math.round(255 * (1 - 0.8 * Math.max(0, Math.min(k, 4 - k, 1)))); };
  return [f(5), f(3), f(1)];
};

function paint(lines, o) {
  const rows = lines.map((line) => [...line].map((c) => ({ c })));
  if (o.color === 'none') return rows;
  const first = parseColor(o.from, [34, 211, 238, 255]);
  const last = parseColor(o.to, [232, 121, 249, 255]);
  const width = Math.max(2, ...rows.map((r) => r.length));
  rows.forEach((row, y) => row.forEach((cell, x) => {
    if (cell.c === ' ') return;
    const at = o.direction === 'vertical' ? y / Math.max(1, rows.length - 1) : x / (width - 1);
    if (o.paint === 'rainbow') cell.f = hue(at * 0.85);
    else if (o.paint === 'gradient') cell.f = [0, 1, 2].map((i) => Math.round(first[i] + (last[i] - first[i]) * at));
    else cell.f = first.slice(0, 3);
  }));
  return rows;
}

export default [
  {
    id: 'emoji-lookup',
    name: msg('Emoji Lookup'),
    cat: 'art',
    desc: msg('Search every emoji by name or keyword, copy it with a click, and get its code points and shortcodes.'),
    tags: ['emoji picker', 'emoji search', 'emoticon', 'unicode', 'shortcode', 'smiley', 'symbols', 'copy emoji'],
    in: 'none',
    ui: async (root, ctx) => (await import('./lib/art/emoji.js')).emojiLookup(root, ctx),
  },
  {
    id: 'image-to-ascii',
    name: msg('Image to ASCII Art'),
    cat: 'art',
    desc: msg('Turn a picture or animated GIF into ASCII, Braille or block art, plain or in color, ready to paste into a terminal.'),
    tags: ['ascii art', 'ansi art', 'photo to text', 'braille art', 'terminal art', 'bash', 'shell', 'motd', 'gif to ascii'],
    in: 'file',
    accept: 'image/*',
    browser: true,
    live: false,
    opts: [
      int('columns', msg('Width in characters'), 80, 2, 400),
      select('style', msg('Style'), [['standard', msg('ASCII')], ['detailed', msg('ASCII, more shades')], ['simple', msg('ASCII, few shades')], ['blocks', msg('Shade blocks')], ['braille', msg('Braille dots')], ['halfblock', msg('Half blocks (sharpest in color)')]]),
      { ...colorDepth('none'), help: colorHelp },
      outputOption('text'),
      bool('invert', msg('Invert (for light backgrounds)')),
      { id: 'contrast', type: 'range', label: msg('Contrast'), default: 0, min: -50, max: 200 },
      bool('animate', msg('Play animations (needs a script or command output)'), true),
      int('loops', msg('Times to play (0 = until Ctrl-C)'), 3, 0, 1000),
    ],
    run: async (file, o, ctx) => {
      const { loadImage } = await import('./lib/image/io.js');
      const shell = o.output === 'script' || o.output === 'paste';
      const anim = await loadImage(file, ctx, { firstOnly: !(shell && o.animate), svgSize: /svg/.test(file.type) ? { width: 1024 } : undefined });
      const cells = (frame) => imageToCells({ data: frame.data, width: anim.width, height: anim.height }, { ...o, color: o.color !== 'none' });
      if (!(shell && o.animate && anim.frames.length > 1)) return write(cells(anim.frames[0]), o);
      let { frames } = anim;
      if (frames.length > MAX_ANIMATION_FRAMES) {
        const { reduceFrames } = await import('./lib/image/anim.js');
        ({ frames } = await reduceFrames(anim, 'count', MAX_ANIMATION_FRAMES, ctx));
      }
      const drawn = frames.map((f) => ({ rows: cells(f), delay: f.delay }));
      const out = shellAnimation(drawn.map((d) => ({ lines: ansiLines(d.rows, o.color), delay: d.delay })), { header: o.output === 'script', loops: o.loops });
      if (out.length > MAX_OUTPUT) throw new ToolError(t('That animation makes too large a script. Use fewer characters, fewer colors or a shorter animation.'));
      return remember(out, drawn[0].rows);
    },
    view,
  },
  {
    id: 'ascii-banner',
    name: msg('ASCII Banner Text'),
    cat: 'art',
    desc: msg('Make large lettering from text for README files and terminals, with solid, gradient or rainbow color.'),
    tags: ['figlet', 'ascii text', 'big text', 'ascii art generator', 'terminal banner', 'motd', 'bash', 'shell'],
    eachLine: false,
    opts: [
      select('font', msg('Font'), Object.keys(FONTS).map((f) => [f, f]), 'Standard'),
      int('width', msg('Wrap at this many characters'), 100, 20, 400),
      { ...colorDepth('none'), help: colorHelp },
      select('paint', msg('Coloring'), [['gradient', msg('Gradient')], ['solid', msg('One color')], ['rainbow', msg('Rainbow')]]),
      { id: 'from', type: 'color', label: msg('First color'), default: '#22d3ee' },
      { id: 'to', type: 'color', label: msg('Second color'), default: '#e879f9' },
      select('direction', msg('Direction'), [['horizontal', msg('Left to right')], ['vertical', msg('Top to bottom')]]),
      outputOption('text'),
    ],
    run: async (input, o) => {
      const source = String(input).replace(/\r/g, '');
      if (!source.trim()) throw new ToolError(t('Enter some text first.'));
      if (source.length > 500) throw new ToolError(t('Keep banner text under {max} characters.', { max: 500 }));
      const module = await import('figlet');
      const figlet = module.default || module;
      const font = await (FONTS[o.font] || FONTS.Standard)();
      figlet.parseFont(o.font, font.default || font);
      const drawn = figlet.textSync(source, { font: o.font, width: o.width, whitespaceBreak: true });
      const lines = drawn.split('\n');
      while (lines.length && !lines.at(-1).trim()) lines.pop();
      if (!lines.length) throw new ToolError(t('This font has no letters for that text. It covers mostly English letters, numbers and punctuation.'));
      return write(paint(lines.map((l) => l.replace(/\s+$/, '')), o), o);
    },
    view,
    example: { in: 'Hi', match: /\|_/ },
  },
  {
    id: 'ansi-converter',
    name: msg('ANSI Art Converter'),
    cat: 'art',
    desc: msg('Preview colored terminal text and turn it into a safe Bash script, a pasteable command, HTML or plain text.'),
    tags: ['ansi', 'escape codes', 'terminal colors', 'ansi to html', 'bash script', 'strip colors', 'preview'],
    eachLine: false,
    opts: [
      { ...colorDepth('truecolor'), help: colorHelp },
      outputOption('script'),
      bool('spelled', msg('Read codes typed as \\033, \\x1b or \\e'), true),
    ],
    run: (input, o) => {
      if (!input) throw new ToolError(t('Enter some text first.'));
      if (input.length > 1_000_000) throw new ToolError(t('The result would be too large.'));
      return write(parseAnsi(input, { spelled: o.spelled }), o);
    },
    view,
    example: { in: '\\033[31mred\\033[0m it\'s', opts: { color: '16', output: 'paste' }, out: "printf '%b\\n' \\\n  '\\0033[0;31mred \\0033[0mit'\\''s'\n" },
  },
];

