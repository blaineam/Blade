#!/usr/bin/env node
// Run a Blade in the terminal:  echo "b\na" | node bin/blade.mjs 'sort-lines | base64-encode --each'
//   -i <file>   read input from a file (repeatable)      -o <dir>   where file results are written
//   --list      list every tool that can run in a Blade
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { loadTools } from '../build/load.mjs';
import { chainable, getTool } from '../src/core/registry.js';
import { parseCommand, parseFragment } from '../src/core/link.js';
import { runPipeline } from '../src/core/engine.js';
import { makeFile } from '../src/core/values.js';

const tools = await loadTools();
const args = process.argv.slice(2);
const inputs = [];
let out = '.';
const rest = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '-i') inputs.push(args[++i]);
  else if (args[i] === '-o') out = args[++i];
  else rest.push(args[i]);
}

if (rest[0] === '--list') {
  for (const t of tools.filter(chainable)) console.log(`${t.id.padEnd(32)}${t.desc}`);
} else if (!rest.length || rest[0] === '--help') {
  console.log("Usage: blade [-i file] [-o dir] '<tool> [--option=value] | <tool> …'\n       blade --list\nA full Blade link also works in place of the command.");
  process.exitCode = rest.length ? 0 : 2;
} else {
  try {
    const source = rest.join(' ');
    const link = source.includes('#') && /^https?:/.test(source) ? parseFragment(source.slice(source.indexOf('#'))) : null;
    const steps = link?.steps || parseCommand(source);
    let input;
    if (inputs.length) {
      const files = inputs.map((p) => makeFile(basename(p), new Uint8Array(readFileSync(p))));
      input = files.length === 1 ? files[0] : files;
    } else if (link?.input != null) input = link.input;
    else if (steps.length && getTool(steps[0].id).in !== 'none') {
      const bytes = process.stdin.isTTY ? new Uint8Array() : new Uint8Array(readFileSync(0));
      try { input = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { input = makeFile('stdin.bin', bytes); }
    }
    const { output } = await runPipeline(steps, input);
    if (typeof output === 'string') process.stdout.write(output.endsWith('\n') || !process.stdout.isTTY ? output : `${output}\n`);
    else {
      mkdirSync(out, { recursive: true });
      for (const file of [output].flat()) {
        const path = join(out, basename(file.name));
        writeFileSync(path, file.bytes, { flag: 'wx' });
        console.log(path);
      }
    }
  } catch (error) {
    console.error(error.code === 'EEXIST' ? `Not overwriting ${error.path}. Choose another folder with -o.` : error.message);
    process.exitCode = 1;
  }
}
