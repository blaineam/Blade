// The HTML and CSS validators, including the browser build of html-validate with ajv swapped out.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import { htmlValidateWithoutEval } from '../build/stubs.mjs';
import { validateHtml, validateCss, unbalancedBraces } from '../src/tools/lib/audit/validate.js';
import { toText } from '../src/tools/lib/audit/report.js';
import { ToolError } from '../src/core/values.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const BAD = `<!doctype html><html lang="en"><head></head><body><ul><div id="a"></div></ul><p id="a"></p><img><span><div></div></span><center>x</center>
<button type="push">b</button><table><td rowspan="x">1</td></table><a href="#"><a href="#">n</a></a></body></html>`;

test('the browser build reports the same problems without evaluating code', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'blade-validate-'));
  try {
    const entry = join(dir, 'entry.mjs');
    writeFileSync(entry, `import { validateHtml } from ${JSON.stringify(join(root, 'src/tools/lib/audit/validate.js'))};
for (const bestPractices of [false, true]) console.log(JSON.stringify((await validateHtml(${JSON.stringify(BAD)}, { bestPractices })).findings));`);
    const outfile = join(dir, 'bundle.mjs');
    await esbuild.build({ entryPoints: [entry], outfile, bundle: true, format: 'esm', platform: 'browser', plugins: [htmlValidateWithoutEval], nodePaths: [join(root, 'node_modules')], logLevel: 'silent' });
    const out = execFileSync(process.execPath, ['--disallow-code-generation-from-strings', outfile], { encoding: 'utf8' }).trim().split('\n').map((l) => JSON.parse(l));
    for (const [i, bestPractices] of [false, true].entries()) {
      const expected = (await validateHtml(BAD, { bestPractices })).findings;
      assert.ok(expected.length > 5);
      assert.deepEqual(out[i], expected);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('valid HTML passes, and a snippet skips whole-page rules', async () => {
  const ok = await validateHtml('<!doctype html>\n<html lang="en">\n<head><meta charset="utf-8"><title>Fine</title></head>\n<body><h1>Hi</h1></body>\n</html>\n');
  assert.deepEqual(ok.findings.map((f) => f.severity), ['pass'], toText(ok));
  const part = await validateHtml('<p>Just a paragraph</p>');
  assert.deepEqual(part.findings.map((f) => f.severity), ['pass'], toText(part));
});

test('advice is not reported as a standards error', async () => {
  const page = '<!doctype html>\n<html lang="en">\n<head><title>T</title><link rel="stylesheet" href="https://cdn.example.com/a.css"></head>\n<body><input type="text"></body>\n</html>\n';
  assert.deepEqual((await validateHtml(page)).findings.map((f) => f.severity), ['pass']);
  assert.match(toText(await validateHtml(page, { bestPractices: true })), /label/);
  assert.match(toText(await validateHtml('<html lang="en"><head><title>T</title></head><body><label for="nope">x</label></body></html>')), /\[missing-doctype\]/);
});

test('repeated HTML problems are grouped with their lines', async () => {
  const r = await validateHtml('<div>\n<center>a</center>\n<center>b</center>\n</div>');
  const deprecated = r.findings.find((f) => /deprecated/.test(f.title));
  assert.equal(deprecated.items.length, 2);
  assert.match(deprecated.items[1], /^Line 3, column /);
});

// Valid CSS that an out-of-date checker would be likely to reject.
const MODERN = `@layer base, ui; @property --a { syntax: "<angle>"; inherits: false; initial-value: 0deg; }
@container card (min-width: 400px) { .a { container-type: inline-size; } }
.card { & .t { color: oklch(70% 0.1 200); } &:has(> img) { aspect-ratio: 16/9 } @media (width < 600px) { display: none } }
.b { color: color-mix(in oklab, red 40%, white); background: light-dark(#fff, #000); text-wrap: balance; field-sizing: content; inset: 0 auto; }
.c { width: clamp(1rem, 2vw + 1rem, 3rem); height: 100dvh; margin-inline: auto; gap: var(--g, 1rem); padding: env(safe-area-inset-top); }
.d { -webkit-line-clamp: 2; *zoom: 1; scrollbar-width: none; accent-color: red; overflow: clip; backdrop-filter: blur(3px); translate: 10px 5px; }
.e { grid-template-columns: repeat(auto-fit, minmax(min(100%, 340px), 1fr)); content: "} {"; /* } */ color-scheme: light dark; }
@font-face { font-family: X; src: url(a.woff2) format("woff2"); font-display: swap; unicode-range: U+0000-00FF; }
@keyframes k { from { opacity: 0 } 50% { opacity: .5 } to { opacity: 1 } }
@starting-style { .h { opacity: 0 } }`;

test('modern CSS is accepted', async () => {
  const r = await validateCss(MODERN);
  assert.deepEqual(r.findings.map((f) => f.severity), ['pass'], toText(r));
});

test('CSS mistakes are found with their lines', async () => {
  const text = toText(await validateCss('a {\n colr: red;\n width: 10pz;\n}\n@medai screen {}\nb { color: red }}\nc {\n  top: 0;'));
  for (const pattern of [/Unknown property “colr”/, /Unrecognized value for “width”/, /Unknown at-rule “@medai”/, /has nothing to close/, /is never closed/, /Line 2, column 2: colr/]) assert.match(text, pattern);
});

test('style blocks in a page keep their line numbers', async () => {
  const r = await validateCss('<!doctype html>\n<html><head>\n<style>\n a { colr: red }\n</style></head></html>');
  assert.match(toText(r), /Line 4, column \d+: a \{ colr: red \}/);
  await assert.rejects(validateCss('<html><body></body></html>'), ToolError);
});

test('braces inside strings and comments do not count', () => {
  assert.deepEqual(unbalancedBraces('a::after { content: "{" } /* { */ .\\{ { }'), { open: [], stray: [] });
  assert.deepEqual(unbalancedBraces('/*\n\n*/ a {'), { open: [3], stray: [] });
});

test('empty and oversized input is explained', async () => {
  for (const run of [validateHtml, validateCss]) {
    await assert.rejects(run(''), ToolError);
    await assert.rejects(run(`<p>${'a'.repeat(2_000_001)}`), ToolError);
  }
});
