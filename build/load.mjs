// Registers every tool pack in Node, for the build, the tests and the CLI.
import { readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { register, allTools } from '../src/core/registry.js';

const dir = fileURLToPath(new URL('../src/tools/', import.meta.url));

// ONLY_PACKS=text,color loads just those (plus the reference pack), to work on one pack at a time.
const only = process.env.ONLY_PACKS?.split(',');
// native.js (native-only tools) is part of the app builds only (BLADE_NATIVE=1); the website never has it.
export const packFiles = () => readdirSync(dir).filter((f) => /^[a-z0-9-]+\.js$/.test(f))
  .filter((f) => f !== 'native.js' || process.env.BLADE_NATIVE === '1')
  .filter((f) => !only || f === 'encode-base.js' || only.includes(f.slice(0, -3))).sort();

export async function loadTools() {
  if (!allTools().length) {
    for (const file of packFiles()) {
      const mod = await import(`../src/tools/${file}`);
      if (mod.default) register(mod.default, file.replace(/\.js$/, ''));
    }
  }
  return allTools();
}
