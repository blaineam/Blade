// Colored text art as rows of cells, and the ways to write it out.
// A cell is {c: character, f?: color, b?: color, bold?: true}. A color is [r, g, b], or a number
// 0–255 meaning that entry of the terminal's own palette.
//
// Everything pasted into a shell is built from cells, never from anyone's raw bytes, so the only
// control codes that can come out are the color codes written here.

const BASE16 = [[0, 0, 0], [205, 49, 49], [13, 188, 121], [229, 229, 16], [36, 114, 200], [188, 63, 188], [17, 168, 205], [204, 204, 204],
  [102, 102, 102], [241, 76, 76], [35, 209, 139], [245, 245, 67], [59, 142, 234], [214, 112, 214], [41, 184, 219], [255, 255, 255]];
const CUBE = [0, 95, 135, 175, 215, 255];

export function paletteRgb(n) {
  if (n < 16) return BASE16[n];
  if (n < 232) { const v = n - 16; return [CUBE[Math.floor(v / 36)], CUBE[Math.floor(v / 6) % 6], CUBE[v % 6]]; }
  const g = 8 + (n - 232) * 10;
  return [g, g, g];
}

export const rgbOf = (color) => (Array.isArray(color) ? color : paletteRgb(color));

const distance = (a, b) => 2 * (a[0] - b[0]) ** 2 + 4 * (a[1] - b[1]) ** 2 + 3 * (a[2] - b[2]) ** 2;
const cache = new Map();
function nearest(rgb, from, to) {
  const key = `${from}:${(rgb[0] << 16) | (rgb[1] << 8) | rgb[2]}`;
  let best = cache.get(key);
  if (best === undefined) {
    let score = Infinity;
    for (let i = from; i <= to; i++) {
      const d = distance(rgb, paletteRgb(i));
      if (d < score) { score = d; best = i; }
    }
    if (cache.size > 50_000) cache.clear();
    cache.set(key, best);
  }
  return best;
}

/** The SGR parameters for one color at the chosen depth: 'truecolor', '256' or '16'. */
function colorCode(color, depth, background) {
  const own = !Array.isArray(color);
  let n = own ? color : null;
  if (depth === '16') n = own && color < 16 ? color : nearest(rgbOf(color), 0, 15);
  else if (depth === '256' && !own) n = nearest(color, 16, 255);
  if (n === null) return `${background ? 48 : 38};2;${color.join(';')}`;
  if (n < 8) return String((background ? 40 : 30) + n);
  if (n < 16) return String((background ? 100 : 90) + n - 8);
  return `${background ? 48 : 38};5;${n}`;
}

export const plainLines = (rows) => rows.map((row) => row.map((cell) => cell.c).join('').replace(/\s+$/, ''));

/** Each row as text with ANSI color codes, reset at the end of every line. */
export function ansiLines(rows, depth = 'truecolor') {
  if (depth === 'none') return plainLines(rows);
  return rows.map((row) => {
    let out = '';
    let current = '';
    let background = false;
    for (const cell of row) {
      const codes = [];
      if (cell.bold) codes.push('1');
      if (cell.f !== undefined) codes.push(colorCode(cell.f, depth, false));
      if (cell.b !== undefined) codes.push(colorCode(cell.b, depth, true));
      const style = codes.join(';');
      // A plain space looks the same under any text color, so it need not change anything.
      const invisible = cell.c === ' ' && cell.b === undefined && !background;
      if (style !== current && !invisible) {
        out += `\u001b[0${style ? `;${style}` : ''}m`;
        current = style;
        background = cell.b !== undefined;
      }
      out += cell.c;
    }
    return current ? `${out}\u001b[0m` : out;
  });
}

/**
 * One argument for `printf '%b'`, inside single quotes: nothing is expanded by the shell, and the
 * only escapes printf sees are the color codes. \0033 is the form every POSIX printf accepts.
 */
export const shellQuote = (line) => `'${line.replace(/\\/g, '\\\\').replace(/\u001b/g, '\\0033').replace(/'/g, "'\\''")}'`;

const printLines = (lines, indent = '') => `${indent}printf '%b\\n' \\\n${lines.map((l) => `${indent}  ${shellQuote(l)}`).join(' \\\n')}\n`;

/** A printf command that draws the art, with or without the script header. */
export function shellArt(lines, { header = true } = {}) {
  return `${header ? '#!/usr/bin/env bash\n' : ''}${printLines(lines)}`;
}

/** Plays frames in a terminal. It runs in a subshell, so Ctrl-C leaves your shell as it was. */
export function shellAnimation(frames, { header = true, loops = 3 } = {}) {
  const body = frames.map((f, i) => `  frame${i}() {\n    printf '\\033[H'\n${printLines(f.lines, '    ')}  }\n`).join('');
  const play = frames.map((f, i) => `    frame${i}; sleep ${(Math.max(20, f.delay) / 1000).toFixed(2)}\n`).join('');
  const loop = loops > 0 ? `  n=0\n  while [ "$n" -lt ${Math.round(loops)} ]; do\n${play}    n=$((n + 1))\n  done\n` : `  while :; do\n${play}  done\n`;
  return `${header ? '#!/usr/bin/env bash\n' : ''}(\n  trap 'printf "\\033[?25h\\033[0m"' EXIT\n  trap 'exit 130' INT TERM\n  printf '\\033[?25l\\033[2J'\n${body}${loop})\n`;
}

const css = (color) => `rgb(${rgbOf(color).join(',')})`;
const escapeHtml = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));

/** Runs of identically styled cells. */
export function runs(row) {
  const out = [];
  for (const cell of row) {
    const style = [cell.f === undefined ? '' : `color:${css(cell.f)}`, cell.b === undefined ? '' : `background:${css(cell.b)}`, cell.bold ? 'font-weight:700' : ''].filter(Boolean).join(';');
    if (out.length && out.at(-1).style === style) out.at(-1).text += cell.c;
    else out.push({ style, text: cell.c });
  }
  return out;
}

export const htmlArt = (rows) => `<pre style="background:#0b0e14;color:#e8ecf4;font:14px/1.15 ui-monospace,Menlo,Consolas,monospace;padding:12px">\n${
  rows.map((row) => runs(row).map((r) => (r.style ? `<span style="${r.style}">${escapeHtml(r.text)}</span>` : escapeHtml(r.text))).join('')).join('\n')}\n</pre>`;

/** Draws cells on the page with DOM nodes only. */
export function drawCells(el, rows, h) {
  const pre = h('pre.art-preview');
  for (const row of rows) {
    for (const run of runs(row)) {
      if (!run.style) { pre.append(run.text); continue; }
      const span = h('span', run.text);
      for (const rule of run.style.split(';')) {
        const [property, value] = rule.split(':');
        span.style.setProperty(property, value);
      }
      pre.append(span);
    }
    pre.append('\n');
  }
  el.append(pre);
}

const ESC_SPELLED = /\\(?:x1[bB]|0?033|e|u001[bB])/g;
const BEL_SPELLED = /\\(?:x07|0?007|a|u0007)/g;

/**
 * Reads text that may hold ANSI color codes (real ones, or spelled \x1b, \033 or \e). Colors and
 * bold are kept; every other escape sequence and control character is thrown away.
 */
export function parseAnsi(text, { spelled = true } = {}) {
  // Text with real escape characters is already ANSI; a backslash in it is just a backslash.
  const typed = spelled && !text.includes('\u001b');
  const source = (typed ? text.replace(ESC_SPELLED, '\u001b').replace(BEL_SPELLED, '\u0007') : text).replace(/\r\n?/g, '\n');
  const rows = [[]];
  let style = {};
  // Whole sequences are consumed: CSI, then OSC and other strings, then two-character escapes.
  const token = /\u001b\[([0-?]*)[ -/]*([@-~])|\u001b[\]PX^_][\s\S]*?(?:\u0007|\u001b\\|$)|\u001b[ -/]*[0-~]?|[\s\S]/gu;
  let count = 0;
  for (const m of source.matchAll(token)) {
    const part = m[0];
    if (m[2] !== undefined) {
      if (m[2] === 'm') style = applySgr(style, m[1]);
      continue;
    }
    if (part[0] === '\u001b') continue;
    if (part === '\n') { rows.push([]); continue; }
    if (part === '\t') {
      do rows.at(-1).push({ c: ' ', ...style }); while (rows.at(-1).length % 8);
      continue;
    }
    // Control characters, and the characters that reorder text on screen.
    if (/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/.test(part)) continue;
    rows.at(-1).push({ c: part, ...style });
    if (++count > 400_000) break;
  }
  if (rows.length > 1 && !rows.at(-1).length) rows.pop();
  return rows;
}

function applySgr(style, params) {
  const codes = params.split(/[;:]/).map((n) => Number(n || 0));
  let next = { ...style };
  for (let i = 0; i < codes.length; i++) {
    const n = codes[i];
    if (n === 0) next = {};
    else if (n === 1) next.bold = true;
    else if (n === 22) delete next.bold;
    else if (n >= 30 && n <= 37) next.f = n - 30;
    else if (n >= 90 && n <= 97) next.f = n - 82;
    else if (n >= 40 && n <= 47) next.b = n - 40;
    else if (n >= 100 && n <= 107) next.b = n - 92;
    else if (n === 39) delete next.f;
    else if (n === 49) delete next.b;
    else if (n === 38 || n === 48) {
      const key = n === 38 ? 'f' : 'b';
      if (codes[i + 1] === 5) { next[key] = Math.min(255, codes[i + 2] || 0); i += 2; } else if (codes[i + 1] === 2) { next[key] = [codes[i + 2], codes[i + 3], codes[i + 4]].map((v) => Math.min(255, v || 0)); i += 4; }
    }
  }
  return next;
}
