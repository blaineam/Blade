// Runs every tool's `example`. An example is {in?, opts?, out?, match?, node?}:
//   out   exact expected text      match  a RegExp the text must match      node:false  browser-only
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTools } from '../build/load.mjs';
import { chainable, choiceValue, canRunEach } from '../src/core/registry.js';
import { runTool, makeContext, normalizeOptions } from '../src/core/engine.js';
import { isFile, isFileList, toText } from '../src/core/values.js';

const tools = await loadTools();

test('the catalog is well formed', () => {
  for (const tool of tools) {
    assert.ok(tool.desc.length <= 170, `${tool.id}: keep desc under 170 characters`);
    const ids = tool.opts.map((o) => o.id);
    assert.equal(new Set(ids).size, ids.length, `${tool.id}: duplicate option id`);
    for (const o of tool.opts) {
      assert.ok(o.label, `${tool.id}.${o.id}: needs a label`);
      assert.match(o.id, /^[a-z][a-zA-Z0-9-]*$/, `${tool.id}.${o.id}: bad option id`);
      if (o.type === 'select' && o.default !== undefined) {
        assert.ok(o.choices.map(choiceValue).includes(o.default), `${tool.id}.${o.id}: default is not a choice`);
      }
      assert.ok(o.type === 'file' || o.default !== undefined, `${tool.id}.${o.id}: needs a default`);
    }
  }
});

test('every tool that can run outside a browser has an example', () => {
  const missing = tools.filter((t) => chainable(t) && !t.example && !t.browser && !t.native).map((t) => t.id);
  assert.deepEqual(missing, [], 'add an example, or mark the tool browser: true');
});

test('aliases used by file suggestions exist', async () => {
  const { suggestFor } = await import('../src/ui/search.js');
  const { getTool } = await import('../src/core/registry.js');
  const samples = ['eyJhbGciOiJIUzI1NiJ9.eyJhIjoxfQ.x', '{"a":1}', '<svg></svg>', '<div></div>', '<?xml version="1.0"?><a/>', 'https://example.com/a%20b', 'aGVsbG8gd29ybGQ=', '1700000000', '#ff8800', 'select 1 from x', 'a: 1\nb: 2', 'a,b\n1,2'];
  const files = ['image/gif', 'image/svg+xml', 'image/png', 'application/pdf', 'video/mp4', 'application/zip', 'application/octet-stream']
    .map((type) => ({ name: type.endsWith('zip') ? 'a.zip' : 'a', type, bytes: new Uint8Array() }));
  files.push({ name: 'a.gz', type: 'application/gzip', bytes: new Uint8Array() });
  const missing = new Set([...samples, ...files].flatMap((s) => suggestFor(s)).filter((id) => !getTool(id)));
  assert.deepEqual([...missing], []);
});

for (const tool of tools.filter((t) => chainable(t) && t.example && t.example.node !== false && !t.browser)) {
  test(`${tool.id} example`, async () => {
    const { in: input = '', opts = {}, out, match } = tool.example;
    const result = await runTool(tool, tool.in === 'none' ? undefined : input, opts, { ctx: makeContext() });
    assert.ok(typeof result === 'string' || isFile(result) || (isFileList(result) && result.length), `returns text or files, got ${typeof result}`);
    if (out !== undefined) assert.equal(toText(result), out);
    if (match) assert.match(toText(result), match);
    if (typeof result === 'string') assert.ok(!/\[object Object\]|(^|\W)undefined(\W|$)|NaN/.test(result) || out !== undefined || match !== undefined, `suspicious output: ${result.slice(0, 200)}`);
  });
}

// A shared link can put anything in an option. Tools must fail with an error, never hang or crash.
test('empty input never throws anything but an Error', async () => {
  for (const tool of tools.filter((t) => chainable(t) && t.in === 'text' && !t.browser && t.example?.node !== false)) {
    try {
      await runTool(tool, '', normalizeOptions(tool), { each: canRunEach(tool) });
      await runTool(tool, '', {});
    } catch (error) {
      assert.ok(error instanceof Error && error.message, `${tool.id} threw a non-Error`);
      assert.ok(!['TypeError', 'ReferenceError', 'RangeError'].includes(error.name), `${tool.id} on empty input: ${error.name}: ${error.message}`);
    }
  }
});
