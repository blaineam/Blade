// Writes the list of tools the Apple app offers to Siri, Shortcuts and Spotlight (App Intents): every tool that takes text (or
// nothing) and gives text back, plus the native-only tools. Names and descriptions are English; the app localises nothing here yet.
// usage: node build/native-manifest.mjs <out-dir>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
process.env.BLADE_NATIVE = '1';
const { loadTools } = await import('./load.mjs');
const { dictionary } = await import('./strings.mjs');
const { LANGUAGES, setLanguage, t } = await import('../src/core/i18n.js');
const { CATEGORIES } = await import('../src/core/registry.js');
const { productFor } = await import('../src/core/pro.js');
const { webKind } = await import('../src/core/webinput.js');
const tools = (await loadTools()).filter((t) => typeof t.run === 'function' && (!t.platforms || t.platforms.includes(process.env.BLADE_PLATFORM || 'apple')) && !(t.opts || []).some((o) => o.type === 'file'));
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const build = () => tools.map((t0) => ({
  id: t0.id, name: clean(t(t0.name)), desc: clean(t(t0.desc)), tags: (t0.tags || []).slice(0, 8).map((x) => clean(t(x))), category: t0.cat,
  input: t0.in, accept: t0.accept || null, folder: !!t0.folder, web: webKind(t0.id), pro: productFor(t0) !== null,
  options: (t0.opts || []).map((o) => ({ id: o.id, label: clean(t(o.label)), type: o.type, default: o.default ?? null, min: o.min ?? null, max: o.max ?? null, step: o.step ?? null, placeholder: o.placeholder ? clean(t(o.placeholder)) : null, choices: o.choices ? o.choices.map((c) => (Array.isArray(c) ? c[0] : c)) : undefined })),
})).sort((a, b) => a.id.localeCompare(b.id));
const cats = () => CATEGORIES.map((c) => ({ id: c.id, name: clean(t(c.name)), desc: clean(t(c.desc)), icon: c.icon, hue: c.hue }));
const out = process.argv[2];
if (!out) { console.error('usage: node build/native-manifest.mjs <out-dir>'); process.exit(2); }
mkdirSync(out, { recursive: true });
for (const { code } of LANGUAGES) {
  setLanguage(code, code === 'en' ? {} : dictionary(code));
  const suffix = code === 'en' ? '' : `.${code}`;
  writeFileSync(join(out, `tools-manifest${suffix}.json`), JSON.stringify(build()));
  writeFileSync(join(out, `categories${suffix}.json`), JSON.stringify(cats()));
}
console.log(`manifest: ${tools.length} tools × ${LANGUAGES.length} languages`);
