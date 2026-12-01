import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTools } from '../build/load.mjs';
import { getTool, chainable, canRunEach } from '../src/core/registry.js';
import { runPipeline, normalizeOptions } from '../src/core/engine.js';
import { parseSteps, serializeSteps, parseCommand, toCommand, parseFragment, buildFragment } from '../src/core/link.js';
import presets from '../src/core/presets.js';
import { makeFile } from '../src/core/values.js';

await loadTools();

test('each-line runs a text tool once per line and keeps blank lines', async () => {
  const { output } = await runPipeline(parseSteps('base64-encode;each'), 'a\n\nb\n');
  assert.equal(output, 'YQ==\n\nYg==\n');
});

test('link and command forms round-trip, including awkward values', () => {
  const steps = parseCommand('base64-encode --wrap=4 --urlsafe --each | base64-decode');
  assert.deepEqual(parseSteps(serializeSteps(steps)), parseSteps('base64-encode;urlsafe;wrap=4;each/base64-decode'));
  assert.equal(toCommand(parseSteps(serializeSteps(steps))), 'base64-encode --urlsafe --wrap=4 --each | base64-decode');
});

test('secrets are never written into a link or command', async () => {
  const { allTools } = await import('../src/core/registry.js');
  let checked = 0;
  for (const tool of allTools()) {
    for (const option of tool.opts.filter((o) => o.secret)) {
      const step = { id: tool.id, opts: { [option.id]: 'hunter2-secret' }, each: false };
      assert.ok(!serializeSteps([step]).includes('hunter2'), `${tool.id}.${option.id} in link`);
      assert.ok(!toCommand([step]).includes('hunter2'), `${tool.id}.${option.id} in command`);
      checked++;
    }
  }
  assert.ok(checked >= 4);
});

// An option that sounds like a credential has to say so.
test('credential-like options are marked secret', async () => {
  const { allTools } = await import('../src/core/registry.js');
  const unmarked = allTools().flatMap((tool) => tool.opts
    .filter((o) => ['text', 'textarea'].includes(o.type) && !o.secret && /^(password|passphrase|secret|pepper|token|apikey|privatekey)$/i.test(o.id))
    .map((o) => `${tool.id}.${o.id}`));
  assert.deepEqual(unmarked, []);
});

test('input survives a link, including emoji and separators', () => {
  const input = 'héllo 🗡️ a&b=c#d/e;f|g\n';
  const link = parseFragment(buildFragment({ steps: parseSteps('base64-encode'), name: 'A & B', input }));
  assert.equal(link.input, input);
  assert.equal(link.name, 'A & B');
});

test('run links accept URL-encoded input appended after in=', () => {
  const link = parseFragment('#b=base64-encode&run=1&return=My%20Shortcut&in=a%26b%0Ac');
  assert.equal(link.input, 'a&b\nc');
  assert.equal(link.returnTo, 'My Shortcut');
  assert.equal(link.run, true);
});

test('options from links are coerced and clamped', () => {
  const opts = normalizeOptions(getTool('base64-encode'), { wrap: '999999', urlsafe: 'nonsense', extra: 'x' });
  assert.deepEqual(opts, { urlsafe: false, wrap: 1000 });
});

test('a link cannot name a prototype key or run too many steps', async () => {
  await assert.rejects(runPipeline(parseSteps('__proto__'), 'x'), /Unknown tool/);
  await assert.rejects(runPipeline(parseSteps('constructor'), 'x'), /Unknown tool/);
  assert.throws(() => parseSteps(Array(60).fill('base64-encode').join('/')), /at most/);
});

test('errors name the failing step and line', async () => {
  await assert.rejects(runPipeline(parseSteps('base64-decode;each'), 'YQ==\n!!!'), /Step 1 .*Line 2/);
});

test('a list of files runs as a batch', async () => {
  const { output } = await runPipeline(parseSteps('base64-encode'), [makeFile('a.txt', 'a'), makeFile('b.txt', 'b')]);
  assert.equal(output, 'YQ==\nYg==');
});

for (const preset of presets) {
  test(`preset Blade "${preset.id}" runs on its sample`, async () => {
    const steps = parseSteps(preset.steps);
    for (const step of steps) {
      const tool = getTool(step.id);
      assert.ok(tool && chainable(tool), `${step.id} is a chainable tool`);
      for (const key of Object.keys(step.opts)) assert.ok(tool.opts.some((o) => o.id === key), `${step.id} has option ${key}`);
      if (step.each) assert.ok(canRunEach(tool));
    }
    const { output } = await runPipeline(steps, preset.sample);
    assert.ok(output.length > 0);
  });
}
