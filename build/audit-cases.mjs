// Writes the cases the iOS engine audit runs (DEBUG builds only, never shipped): every runnable tool with its example.
// usage: node build/audit-cases.mjs <out.json>
import { writeFileSync } from 'node:fs';
process.env.BLADE_NATIVE = '1';
const { loadTools } = await import('./load.mjs');
const tools = (await loadTools()).filter((t) => typeof t.run === 'function' && !t.folder && !t.id.startsWith('native-') && !(t.opts || []).some((o) => o.type === 'file'));
const cases = tools.map((t) => {
  const ex = t.example || {};
  return {
    id: t.id, in: t.in, accept: t.accept || '', browser: !!t.browser,
    text: typeof ex.in === 'string' ? ex.in : '', opts: ex.opts || {},
    out: typeof ex.out === 'string' ? ex.out : null, match: ex.match ? ex.match.source : null, node: ex.node !== false,
  };
});
writeFileSync(process.argv[2], JSON.stringify(cases));
console.log(`${cases.length} audit cases`);
