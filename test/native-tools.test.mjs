// Native-only tools exist only in app builds (BLADE_NATIVE=1) and are always Pro.
process.env.BLADE_NATIVE = '1';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTools, packFiles } from '../build/load.mjs';
import { productFor, PRODUCT_LAUNCH, initEntitlements } from '../src/core/pro.js';
import { runTool } from '../src/core/engine.js';

const tools = await loadTools();
const native = tools.filter((t) => t.id.startsWith('native-'));

test('native tools are loaded only for app builds', () => {
  assert.ok(native.length >= 6);
  assert.ok(packFiles().includes('native.js'));
  process.env.BLADE_NATIVE = '0';
  assert.ok(!packFiles().includes('native.js'), 'the website build never has them');
  process.env.BLADE_NATIVE = '1';
});

test('every native tool is Pro, flagged native, and well formed', () => {
  for (const t of native) {
    assert.equal(productFor(t), PRODUCT_LAUNCH, t.id);
    assert.ok(t.native, t.id);
    assert.equal(t.eachLine, false, `${t.id}: a line-by-line run would fire many requests`);
    assert.ok(t.desc.length <= 170, `${t.id}: description length`);
  }
  assert.equal(new Set(native.map((t) => t.id)).size, native.length);
});

test('a native tool sends its id, input and options to the shell and shows the shell\'s refusal as a plain error', async () => {
  const seen = [];
  await initEntitlements({ entitlement: async () => ['pro_launch'] });
  globalThis.BladeNative = { entitlement: async () => ['pro_launch'], runNative: async (id, input, o) => { seen.push([id, input, o]); return `ok ${id}`; } };
  const dns = native.find((t) => t.id === 'native-dns-lookup');
  assert.equal(await runTool(dns, 'example.com', { type: 'MX', resolver: '' }), 'ok native-dns-lookup');
  assert.deepEqual(seen[0], ['native-dns-lookup', 'example.com', { type: 'MX', resolver: '' }]);
  globalThis.BladeNative.runNative = async () => { throw new Error('Enter a host name or an IP address.'); };
  await assert.rejects(() => runTool(dns, '', { type: 'A', resolver: '' }), (e) => e.name === 'ToolError' && /host name/.test(e.message));
  delete globalThis.BladeNative;
  await assert.rejects(() => runTool(dns, 'x.com', { type: 'A', resolver: '' }), (e) => e.name === 'ToolError');
});
