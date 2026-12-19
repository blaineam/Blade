import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTools } from '../build/load.mjs';
import { getTool } from '../src/core/registry.js';
import { runTool } from '../src/core/engine.js';
import { PRO_PACKS, PRO_IDS, FREE_IDS, PRODUCT_LAUNCH, productFor, isPro, isLocked, proActive,
  initEntitlements, purchase, restore, priceFor } from '../src/core/pro.js';

const tools = await loadTools();

test('on the web (no bridge) nothing is ever locked', async () => {
  await initEntitlements(undefined);
  assert.equal(proActive(), false);
  assert.ok(tools.some(isPro), 'some tools are Pro in the native apps');
  assert.ok(tools.every((t) => !isLocked(t)));
});

test('the split is data: ids and packs it names must exist, and the free set stays generous', () => {
  const packs = new Set(tools.map((t) => t.pack));
  for (const p of PRO_PACKS) assert.ok(packs.has(p), `unknown pack ${p}`);
  for (const id of [...PRO_IDS, ...FREE_IDS]) assert.ok(getTool(id), `unknown tool ${id}`);
  const pro = tools.filter(isPro).length;
  assert.ok(pro > 0 && pro < tools.length * 0.5, `Pro is ${pro} of ${tools.length}`);
  for (const t of tools) assert.equal(productFor(t) === null, !isPro(t));
});

test('every Pro tool maps to a product id; free tools to none', () => {
  for (const t of tools) assert.ok(productFor(t) === null || productFor(t) === PRODUCT_LAUNCH, t.id);
});

test('a native shell without the purchase locks Pro tools, and the engine refuses to run them', async () => {
  await initEntitlements({ entitlement: async () => [] });
  assert.equal(proActive(), true);
  const proTool = tools.find((t) => isPro(t) && t.run);
  const freeTool = tools.find((t) => !isPro(t) && t.run && t.in === 'text');
  assert.ok(isLocked(proTool));
  assert.ok(!isLocked(freeTool));
  await assert.rejects(() => runTool(proTool, '', {}), (e) => e.name === 'ToolError' && /Blade Pro/.test(e.message));
});

test('purchase and restore unlock; the product id is what counts', async () => {
  let store = [];
  await initEntitlements({
    entitlement: async () => store,
    purchase: async (id) => { store = [id]; return store; },
    restore: async () => store,
    price: async () => '$0.00 test',
  });
  const proTool = tools.find(isPro);
  assert.ok(isLocked(proTool));
  assert.equal(await restore(), false);
  assert.equal(await priceFor(), '$0.00 test');
  assert.equal(await purchase(), true);
  assert.ok(!isLocked(proTool));
  await initEntitlements({ entitlement: async () => ['pack_future'] });
  assert.ok(isLocked(proTool), 'a different product does not unlock launch tools');
});

test('a bridge that fails leaves Pro locked, never open; a malformed answer too', async () => {
  await initEntitlements({ entitlement: async () => { throw new Error('store down'); } });
  assert.ok(isLocked(tools.find(isPro)));
  await initEntitlements({ entitlement: async () => 'pro_launch' });
  assert.ok(isLocked(tools.find(isPro)));
  await initEntitlements(undefined);
});

test('the launch Pro set is frozen: what pro.js calls Pro must match src/core/pro-launch.json', async () => {
  const { readFileSync } = await import('node:fs');
  const frozen = JSON.parse(readFileSync(new URL('../src/core/pro-launch.json', import.meta.url), 'utf8'));
  const now = tools.filter(isPro).map((t) => t.id).filter((id) => !id.startsWith('native-')).sort();
  const added = now.filter((id) => !frozen.ids.includes(id));
  const removed = frozen.ids.filter((id) => !now.includes(id));
  assert.deepEqual({ added, removed }, { added: [], removed: [] },
    'The launch Pro set changed. A tool that is newly Pro belongs to a future purchase (give it its own product id) '
    + 'or goes in FREE_IDS; a tool leaving Pro takes it away from buyers. Update pro-launch.json only on purpose.');
  assert.equal(frozen.count, frozen.ids.length);
});

test('the gift entitlement `all` unlocks every Pro tool, including future products', async () => {
  await initEntitlements({ entitlement: async () => ['all'] });
  assert.ok(tools.filter(isPro).every((t) => !isLocked(t)));
  await initEntitlements(undefined);
});
