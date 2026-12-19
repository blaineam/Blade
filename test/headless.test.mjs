import test from 'node:test';
import assert from 'node:assert/strict';
process.env.BLADE_NATIVE = '1';
const { loadTools } = await import('../build/load.mjs');
await loadTools();
const { runHeadless, runNative } = await import('../src/core/headless.js');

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

test('the native runner takes files in and gives files out as base64', async () => {
  const hello = Buffer.from('hello').toString('base64');
  const hash = await runNative('file-hash', '', [{ name: 'a.txt', type: 'text/plain', b64: hello }], {});
  assert.match(hash.text, /2cf24dba5fb0a30e26e83b2ac5b9e29e1b161e5c1fa7425e73043362938b9824/);
  const gz = await runNative('gzip', '', [{ name: 'a.txt', type: 'text/plain', b64: Buffer.alloc(4000, 97).toString('base64') }], {});
  assert.equal(gz.files.length, 1);
  assert.equal(gz.files[0].name, 'a.txt.gz');
  const bytes = Buffer.from(gz.files[0].b64, 'base64');
  assert.deepEqual([...bytes.subarray(0, 2)], [0x1f, 0x8b]);
});

test('the native runner runs text tools, needs a file for file tools and refuses widgets', async () => {
  assert.equal((await runNative('base64-encode', 'hello', [], {})).text, 'aGVsbG8=');
  await assert.rejects(() => runNative('file-hash', '', [], {}), /Choose a file/);
  await assert.rejects(() => runNative('nope', '', [], {}), /does not exist/);
});
