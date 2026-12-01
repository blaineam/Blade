// Every translatable string: literal first arguments of t('…') and msg('…') anywhere in src/.
//   node build/strings.mjs            summary and missing counts per language
//   node build/strings.mjs --write    refresh i18n/en/<group>.json, the lists translators work from
import { readdirSync, readFileSync, writeFileSync, mkdirSync, statSync, existsSync, rmSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LANGUAGES } from '../src/core/i18n.js';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));

const walk = (dir) => readdirSync(dir).flatMap((name) => {
  const path = join(dir, name);
  return statSync(path).isDirectory() ? walk(path) : /\.js$/.test(name) && name !== 'tools.gen.js' ? [path] : [];
});

// t('…') / msg("…") / t(`…` without ${})
const CALL = /(?<![\w$.])(?:t|msg|ctx\.t)\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)"|`((?:[^`\\$]|\\.)*)`)\s*[,)]/g;

const unescape = (s) => s.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|[\s\S])/g, (m, c) => {
  if (c[0] === 'u' && c.length > 1) return String.fromCodePoint(parseInt(c.replace(/[u{}]/g, ''), 16));
  if (c[0] === 'x' && c.length > 1) return String.fromCharCode(parseInt(c.slice(1), 16));
  return { n: '\n', t: '\t', r: '\r' }[c] ?? c;
});

export function stringsIn(source) {
  const out = [];
  for (const m of source.matchAll(CALL)) out.push(unescape(m[1] ?? m[2] ?? m[3] ?? ''));
  return out.filter((s) => /\p{L}/u.test(s));
}

const groupOf = (path) => {
  if (path.endsWith('build.mjs')) return 'app';
  const rel = relative(join(ROOT, 'src'), path);
  return rel.startsWith('tools/') ? rel.slice(6, -3).replaceAll('/', '-') : 'app';
};

/** {group: [strings]}, each string listed once, in the first group that uses it (app first). */
export function collect() {
  // build.mjs writes page titles, descriptions and poster text, so its strings count too.
  const files = [...walk(join(ROOT, 'src')), join(ROOT, 'build', 'build.mjs')].sort((a, b) => (groupOf(a) === 'app' ? -1 : 0) - (groupOf(b) === 'app' ? -1 : 0) || a.localeCompare(b));
  const seen = new Set();
  const groups = {};
  for (const file of files) {
    for (const s of stringsIn(readFileSync(file, 'utf8'))) {
      if (seen.has(s)) continue;
      seen.add(s);
      (groups[groupOf(file)] ||= []).push(s);
    }
  }
  return groups;
}

/** All of a language's files merged: i18n/<lang>/*.json, each {english: translation}. */
export function dictionary(lang) {
  const dir = join(ROOT, 'i18n', lang);
  if (!existsSync(dir)) return {};
  return Object.assign({}, ...readdirSync(dir).filter((f) => /^[\w-]+\.json$/.test(f)).sort()
    .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8'))));
}

export const placeholders = (s) => (s.match(/\{\w+\}/g) || []).sort().join(' ');

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const groups = collect();
  const all = Object.values(groups).flat();
  console.log(`${all.length} strings in ${Object.keys(groups).length} groups`);
  if (process.argv.includes('--write')) {
    const dir = join(ROOT, 'i18n', 'en');
    rmSync(dir, { recursive: true, force: true });
    mkdirSync(dir, { recursive: true });
    for (const [group, list] of Object.entries(groups)) writeFileSync(join(dir, `${group}.json`), `${JSON.stringify(list, null, 1)}\n`);
  }
  for (const { code } of LANGUAGES.slice(1)) {
    const dict = dictionary(code);
    console.log(code.padEnd(8), `missing ${all.filter((s) => !dict[s]).length}`);
  }
}
