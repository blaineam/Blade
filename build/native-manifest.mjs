// Writes the list of tools the Apple app offers to Siri, Shortcuts and Spotlight (App Intents): every tool that takes text (or
// nothing) and gives text back, plus the native-only tools. Names and descriptions are English; the app localises nothing here yet.
// usage: node build/native-manifest.mjs <out-dir>
import { writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
process.env.BLADE_NATIVE = '1';
const { loadTools } = await import('./load.mjs');
const { productFor } = await import('../src/core/pro.js');
const tools = (await loadTools()).filter((t) => typeof t.run === 'function' && (t.in === 'text' || t.in === 'none') && !t.folder && (!t.platforms || t.platforms.includes('apple')) && !(t.opts || []).some((o) => o.type === 'file'));
const clean = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
const manifest = tools.map((t) => ({
  id: t.id, name: clean(t.name), desc: clean(t.desc), tags: (t.tags || []).slice(0, 8).map(clean), category: t.cat,
  input: t.in === 'none' ? 'none' : 'text', pro: productFor(t) !== null,
  options: (t.opts || []).map((o) => ({ id: o.id, label: clean(o.label), type: o.type, default: o.default ?? null, choices: o.choices ? o.choices.map((c) => (Array.isArray(c) ? c[0] : c)) : undefined })),
})).sort((a, b) => a.id.localeCompare(b.id));
const out = process.argv[2];
if (!out) { console.error('usage: node build/native-manifest.mjs <out-dir>'); process.exit(2); }
mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'tools-manifest.json'), JSON.stringify(manifest));
console.log(`manifest: ${manifest.length} tools`);
