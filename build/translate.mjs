// Translation helper. Translators work from numbered chunks so every line can be matched and checked.
//   node build/translate.mjs chunks <dir>   write <dir>/NN.json = {"0": "English", …} of missing strings
//   node build/translate.mjs merge <lang> <chunkDir> <translatedDir> [name]
//        check <translatedDir>/NN.json = {"0": "translation", …} against the chunks and save
//        i18n/<lang>/<name>.json = {"English": "translation"}
import { readdirSync, readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, collect, dictionary, placeholders } from './strings.mjs';

const [command, ...args] = process.argv.slice(2);
const read = (path) => JSON.parse(readFileSync(path, 'utf8'));

if (command === 'chunks') {
  const [dir] = args;
  const SIZE = 300;
  const all = Object.values(collect()).flat();
  const done = dictionary('de');
  const missing = all.filter((s) => !done[s]);
  mkdirSync(dir, { recursive: true });
  for (let i = 0, n = 1; i < missing.length; i += SIZE, n++) {
    writeFileSync(join(dir, `${String(n).padStart(2, '0')}.json`),
      `${JSON.stringify(Object.fromEntries(missing.slice(i, i + SIZE).map((s, j) => [j, s])), null, 1)}\n`);
  }
  console.log(`${missing.length} strings in ${Math.ceil(missing.length / SIZE)} chunk(s)`);
} else if (command === 'merge') {
  const [lang, chunkDir, translatedDir, name = 'strings'] = args;
  const out = {};
  const problems = [];
  for (const file of readdirSync(chunkDir).filter((f) => f.endsWith('.json')).sort()) {
    const source = read(join(chunkDir, file));
    if (!existsSync(join(translatedDir, file))) { problems.push(`${file}: not translated`); continue; }
    let target;
    try { target = read(join(translatedDir, file)); } catch (error) { problems.push(`${file}: invalid JSON: ${error.message}`); continue; }
    for (const [key, english] of Object.entries(source)) {
      const value = target[key];
      if (typeof value !== 'string' || !value.trim()) problems.push(`${file} #${key}: missing`);
      else if (placeholders(value) !== placeholders(english)) problems.push(`${file} #${key}: placeholders differ: ${JSON.stringify(english)} → ${JSON.stringify(value)}`);
      else out[english] = value;
    }
    const extra = Object.keys(target).filter((k) => !(k in source));
    if (extra.length) problems.push(`${file}: unexpected keys ${extra.slice(0, 5).join(', ')}`);
  }
  if (problems.length) {
    console.error(`${problems.length} problem(s):\n${problems.slice(0, 40).join('\n')}`);
    process.exit(1);
  }
  mkdirSync(join(ROOT, 'i18n', lang), { recursive: true });
  writeFileSync(join(ROOT, 'i18n', lang, `${name}.json`), `${JSON.stringify(out, null, 1)}\n`);
  console.log(`${lang}: ${Object.keys(out).length} strings saved`);
} else {
  console.error('usage: translate.mjs chunks <dir> | merge <lang> <chunkDir> <translatedDir> [name]');
  process.exit(2);
}
