import test from 'node:test';
import assert from 'node:assert/strict';
process.env.BLADE_NATIVE = '1';
const { loadTools } = await import('../build/load.mjs');
await loadTools();
const { runHeadless } = await import('../src/core/headless.js');

test('runs a text tool without a page', async () => {
  const out = await runHeadless('base64-encode', 'hello', {});
  assert.equal(out, 'aGVsbG8=');
});

test('runs a generator tool with no input', async () => {
  const out = await runHeadless('uuid-v4', '', {});
  assert.match(out, /[0-9a-f-]{36}/);
});

test('refuses unknown tools and tools that need files', async () => {
  await assert.rejects(() => runHeadless('nope', '', {}), /does not exist/);
  await assert.rejects(() => runHeadless('image-convert', '', {}), /needs a file|makes a file/);
});

test('a native tool without a native shell says so', async () => {
  await assert.rejects(() => runHeadless('native-dns-lookup', 'example.com', {}), /only runs in the Blade app/);
});
