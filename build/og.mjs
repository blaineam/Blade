// Share posters (1200×630 PNG), drawn as SVG and rasterised with bundled fonts so that every
// machine produces the same bytes.
import { Resvg } from '@resvg/resvg-js';
import UPNG from 'upng-js';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';

const require = createRequire(import.meta.url);
const pkgDir = (name) => dirname(require.resolve(`${name}/package.json`));

function fontFiles(lang) {
  const pick = (pkg, weight, file) => join(pkgDir(pkg), weight, file);
  const files = [
    pick('@expo-google-fonts/inter', '800ExtraBold', 'Inter_800ExtraBold.ttf'),
    pick('@expo-google-fonts/inter', '500Medium', 'Inter_500Medium.ttf'),
    pick('@expo-google-fonts/jetbrains-mono', '700Bold', 'JetBrainsMono_700Bold.ttf'),
  ];
  const cjk = { ja: ['jp', 'JP'], ko: ['kr', 'KR'], 'zh-Hans': ['sc', 'SC'] }[lang];
  if (cjk) {
    for (const [weight, name] of [['800ExtraBold', '800ExtraBold'], ['500Medium', '500Medium']]) {
      const file = pick(`@expo-google-fonts/noto-sans-${cjk[0]}`, weight, `NotoSans${cjk[1]}_${name}.ttf`);
      if (existsSync(file)) files.push(file);
    }
  }
  return files;
}

const CJK_FAMILY = { ja: 'Noto Sans JP', ko: 'Noto Sans KR', 'zh-Hans': 'Noto Sans SC' };
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// Width in "latin character" units: CJK glyphs are roughly twice as wide.
const widthOf = (s) => [...s].reduce((n, c) => n + (/[ᄀ-ᇿ　-鿿가-힯＀-｠]/.test(c) ? 1.75 : 1), 0);

function wrap(text, max, lines) {
  const cjk = /[぀-ヿ一-鿿]/.test(text);
  const words = cjk ? [...text] : text.split(/\s+/);
  const out = [''];
  for (const word of words) {
    const next = out.at(-1) ? `${out.at(-1)}${cjk ? '' : ' '}${word}` : word;
    if (widthOf(next) <= max || !out.at(-1)) out[out.length - 1] = next;
    else out.push(word);
  }
  if (out.length > lines) {
    out.length = lines;
    out[lines - 1] = `${out[lines - 1].replace(/[\s.,;:、。]+$/, '')}…`;
  }
  return out;
}

export function renderPoster({ title, desc, label, icon, hue = 190, footer, lang = 'en' }) {
  const family = CJK_FAMILY[lang] ? `'${CJK_FAMILY[lang]}', 'Inter'` : `'Inter'`;
  let size = 92;
  let titleLines = wrap(title, 19, 2);
  if (titleLines.length > 1 || widthOf(title) > 17) { size = 80; titleLines = wrap(title, 22, 2); }
  const descLines = wrap(desc, 56, 3);
  const titleTop = 285 - (titleLines.length - 1) * size * 0.5;
  const descTop = titleTop + (titleLines.length - 1) * size * 1.08 + 76;
  const text = (x, y, s, attrs) => `<text x="${x}" y="${y}" ${attrs}>${escape(s)}</text>`;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
<defs>
<linearGradient id="e" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#67e8f9"/><stop offset=".45" stop-color="#a5b4fc"/><stop offset=".75" stop-color="#f0abfc"/><stop offset="1" stop-color="#fcd34d"/></linearGradient>
</defs>
<rect width="1200" height="630" fill="#0b0e14"/>
<path d="M1200 0V360C1090 430 975 520 880 630H760C860 430 1000 150 1200 0Z" fill="hsl(${hue},55%,16%)"/>
<path d="M1200 360C1090 430 975 520 880 630H860C965 505 1080 408 1200 338Z" fill="url(#e)"/>
<rect x="0" y="0" width="1200" height="10" fill="url(#e)"/>
<g transform="translate(80,68) scale(0.14)">${readFileSync(new URL('../src/ui/icon.svg', import.meta.url), 'utf8').replace(/<\/?svg[^>]*>/g, '')}</g>
${text(170, 117, 'Blade', `font-family="Inter" font-weight="800" font-size="40" fill="#e8ecf4"`)}
<rect x="1000" y="68" width="120" height="120" rx="28" fill="hsl(${hue},65%,28%)"/>
${text(1060, 148, icon, `font-family="JetBrains Mono" font-weight="700" font-size="${icon.length > 2 ? 40 : 56}" fill="#ffffff" text-anchor="middle"`)}
${titleLines.map((l, i) => text(80, titleTop + i * size * 1.08, l, `font-family="${family}" font-weight="800" font-size="${size}" fill="#ffffff" letter-spacing="-1.5"`)).join('')}
${descLines.map((l, i) => text(82, descTop + i * 46, l, `font-family="${family}" font-weight="500" font-size="33" fill="#aab4c8"`)).join('')}
${text(80, 566, label, `font-family="${family}" font-weight="800" font-size="27" fill="hsl(${hue},85%,72%)"`)}
${text(80, 603, footer, `font-family="${family}" font-weight="500" font-size="23" fill="#7d879b"`)}
</svg>`;
  const image = new Resvg(svg, {
    font: { fontFiles: fontFiles(lang), loadSystemFonts: false, defaultFontFamily: 'Inter' },
    fitTo: { mode: 'width', value: 1200 },
  }).render();
  // An indexed 128-colour PNG is less than half the size and looks the same for flat art.
  const pixels = new Uint8Array(image.pixels);
  return Buffer.from(UPNG.encode([pixels.buffer], image.width, image.height, 128));
}

export function renderIcon(size, { padding = 0 } = {}) {
  let svg = readFileSync(new URL('../src/ui/icon.svg', import.meta.url), 'utf8');
  if (padding) {
    const inner = svg.replace(/<\/?svg[^>]*>/g, '');
    svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><rect width="512" height="512" fill="#0b0e14"/><g transform="translate(${padding} ${padding}) scale(${(512 - 2 * padding) / 512})">${inner}</g></svg>`;
  }
  return new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
}
