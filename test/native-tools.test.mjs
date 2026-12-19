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

test('native tools never run by themselves: only the Run button starts them', async () => {
  const { readFile } = await import('node:fs/promises');
  const src = await readFile(new URL('../src/ui/views/tool.js', import.meta.url), 'utf8');
  assert.match(src, /if \(tool\.native\) return;/, 'typing or changing an option must not fire a lookup or open a folder picker');
  assert.match(src, /!tool\.native && \(tool\.in === 'none'/, 'opening the tool must not run it');
});

test('folder tools stay out of Siri and Shortcuts, and a tool one app cannot do is not listed there', async () => {
  const folder = native.filter((t) => t.folder).map((t) => t.id).sort();
  assert.deepEqual(folder, ['native-bulk-rename', 'native-duplicates', 'native-ocr', 'native-remove-bg', 'native-transcode', 'native-upscale']);
  const { runHeadless } = await import('../src/core/headless.js');
  for (const id of folder) await assert.rejects(runHeadless(id, '', {}), /cannot run from Siri/);
  for (const t of native) assert.ok(!t.platforms || t.platforms.every((p) => ['apple', 'android'].includes(p)), `${t.id}: unknown platform`);
});

test('refusals from the app shell are shown in the person’s language', async () => {
  const { setLanguage } = await import('../src/core/i18n.js');
  const fs = await import('node:fs');
  const de = JSON.parse(fs.readFileSync(new URL('../i18n/de/native.json', import.meta.url), 'utf8'));
  const run = (message) => { globalThis.BladeNative = { runNative: async () => { throw new Error(message); } }; return native.find((t) => t.id === 'native-ocr').run('', {}).then(() => null, (e) => e.message); };
  try {
    setLanguage('de', de);
    assert.equal(await run('No folder was chosen.'), 'Es wurde kein Ordner ausgewählt.');
    assert.equal(await run('That folder has more than 500 images. Choose a smaller folder.'), 'Dieser Ordner enthält mehr als 500 Bilder. Wähle einen kleineren Ordner.');
    assert.equal(await run('No registration record was found for example.org.'), 'Für example.org wurde kein Registrierungseintrag gefunden.');
    assert.equal(await run('Something nobody wrote a translation for.'), 'Something nobody wrote a translation for.');   // unknown text passes through untouched
    setLanguage('en', {});
    assert.equal(await run('No folder was chosen.'), 'No folder was chosen.');
  } finally { setLanguage('en', {}); delete globalThis.BladeNative; }
});

test('result reports from the app shell are translated line by line', async () => {
  const { setLanguage } = await import('../src/core/i18n.js');
  const fs = await import('node:fs');
  const de = JSON.parse(fs.readFileSync(new URL('../i18n/de/native.json', import.meta.url), 'utf8'));
  const run = (id, output) => { globalThis.BladeNative = { runNative: async () => output }; return native.find((x) => x.id === id).run('', {}); };
  try {
    setLanguage('de', de);
    const enlarge = 'Enlarged 2 of 3 images 4x with high-quality resampling into "Blade upscaled" inside Pics: 1.2 MB -> 9.8 MB. Skipped 1.\nYour original files were not changed.\n\na/b.jpg: 600 KB -> 4.9 MB in 1.2 s\nc.png: already done, skipped\nd.heic: failed (Disk full)';
    assert.equal(await run('native-upscale', enlarge),
      'Vergrößert: 2 von 3 Bildern auf das 4-Fache mit hochwertiger Neuberechnung, abgelegt in „Blade upscaled“ in Pics: 1.2 MB -> 9.8 MB. 1 übersprungen.\nDeine Originaldateien wurden nicht verändert.\n\na/b.jpg: 600 KB -> 4.9 MB in 1.2 s\nc.png: bereits erledigt, übersprungen\nd.heic: fehlgeschlagen (Disk full)');
    assert.match(await run('native-remove-bg', 'Cut out the subject in 1 of 2 images on this device, as PNG files with a transparent background in "Blade cutouts" inside Pics. No subject found in 1. Failed 1.\nx.jpg: no subject was found, skipped'),
      /^Das Motiv wurde in 1 von 2 Bildern .* in Pics\. Bei 1 wurde kein Motiv gefunden\. 1 fehlgeschlagen\.\nx\.jpg: Kein Motiv gefunden, übersprungen$/);
    assert.equal((await run('native-duplicates', 'Looked at 9 files (1 KB) in D: 2 sets of identical files, 1 KB could be freed by keeping one of each.\n\n1. 2 copies, 1 KB each\n   and 3 more\n\nNothing was changed or deleted.')).split('\n').slice(2).join('|'), '1. 2 Kopien, je 1 KB|   und 3 weitere||Es wurde nichts verändert oder gelöscht.');
    assert.match(await run('native-mdns', 'Looked for 5 common service types for 3 s: 2 found\nTV  _airplay._tcp'), /^5 gängige Diensttypen 3 s lang gesucht: 2 gefunden\nTV/);
    // The text found in pictures is never touched, only the report line.
    assert.equal(await run('native-ocr', 'Read 2 images in P on this device: text found in 1.\n\n== a.png ==\nand 5 more\n(no text found)'),
      '2 Bilder in P auf diesem Gerät gelesen: In 1 wurde Text gefunden.\n\n== a.png ==\nand 5 more\n(kein Text gefunden)');
    // A web response is never touched.
    assert.equal(await run('native-http-request', 'and 5 more\nNothing was changed or deleted.'), 'and 5 more\nNothing was changed or deleted.');
    setLanguage('en', {});
    assert.equal(await run('native-upscale', enlarge), enlarge);
  } finally { setLanguage('en', {}); delete globalThis.BladeNative; }
});
