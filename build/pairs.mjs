// Writes i18n/<lang>/pairs.json: the name and description of every "X to Y" conversion tool, in each language.
// The names of formats stay as they are; only the words around them are translated (the templates below).
//   node build/pairs.mjs            write the files
//   node build/pairs.mjs --check    fail if they are out of date (the tests run this)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './strings.mjs';
import { CONVERSIONS, pairName, pairDesc } from '../src/tools/lib/convert/specs.js';

export const TEMPLATES = {
  de: ['{from} in {to}', '{from} auf Ihrem Gerät in {to} umwandeln. Es wird nichts hochgeladen.'],
  es: ['{from} a {to}', 'Convierte {from} a {to} en tu dispositivo. No se sube nada.'],
  fr: ['{from} en {to}', 'Convertissez {from} en {to} sur votre appareil. Rien n’est envoyé.'],
  it: ['{from} in {to}', 'Converti {from} in {to} sul tuo dispositivo. Non viene caricato nulla.'],
  ja: ['{from} → {to}', '{from}を{to}に変換します。お使いのデバイス上で処理され、何もアップロードされません。'],
  ko: ['{from} → {to}', '{from} 파일을 {to} 형식으로 변환합니다. 기기에서 처리되며 아무것도 업로드되지 않습니다.'],
  'pt-BR': ['{from} para {to}', 'Converta {from} para {to} no seu dispositivo. Nada é enviado.'],
  'zh-Hans': ['{from} 转 {to}', '在你的设备上将 {from} 转换为 {to}。不会上传任何内容。'],
};

const fill = (template, from, to) => template.replace('{from}', from).replace('{to}', to);

export function build() {
  const out = {};
  for (const [lang, [name, desc]] of Object.entries(TEMPLATES)) {
    const dict = {};
    for (const [from, to] of CONVERSIONS) {
      const [a, b] = [pairName(from, to).split(' to ')[0], pairName(from, to).split(' to ')[1]];
      dict[pairName(from, to)] = fill(name, a, b);
      dict[pairDesc(from, to)] = fill(desc, a, b);
    }
    out[lang] = `${JSON.stringify(dict, null, 1)}\n`;
  }
  return out;
}

if (process.argv[1] === new URL(import.meta.url).pathname) {
  const files = build();
  const stale = [];
  for (const [lang, text] of Object.entries(files)) {
    const path = join(ROOT, 'i18n', lang, 'pairs.json');
    if (!existsSync(path) || readFileSync(path, 'utf8') !== text) stale.push(lang);
    if (!process.argv.includes('--check')) { mkdirSync(join(ROOT, 'i18n', lang), { recursive: true }); writeFileSync(path, text); }
  }
  if (process.argv.includes('--check') && stale.length) { console.error(`Out of date (run node build/pairs.mjs): ${stale.join(', ')}`); process.exit(1); }
  console.log(process.argv.includes('--check') ? 'Pair translations are up to date.' : `Wrote pair translations for ${Object.keys(files).length} languages.`);
}
