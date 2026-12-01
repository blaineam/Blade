// PDF operations and the safety limits on archives.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PDFDocument, PDFName, degrees } from 'pdf-lib';
import { zipSync, gzipSync, strToU8, deflateSync } from 'fflate';
import { loadTools } from '../build/load.mjs';
import { getTool } from '../src/core/registry.js';
import { runTool, runPipeline, makeContext } from '../src/core/engine.js';
import { makeFile } from '../src/core/values.js';
import { safePath, readZip, readTar, inflateStream } from '../src/tools/lib/files/zip.js';
import { parsePages, visualBox } from '../src/tools/lib/files/pdf.js';
import { sniff } from '../src/tools/lib/files/sniff.js';

await loadTools();
const ctx = makeContext();
const run = (id, input, opts = {}) => runTool(getTool(id), input, opts, { ctx });
const text = (bytes) => new TextDecoder().decode(bytes);

/** Page widths identify pages after they move around. */
async function pdfWith(count, name = 'a.pdf') {
  const doc = await PDFDocument.create();
  for (let i = 0; i < count; i++) doc.addPage([100 + i, 200]).drawText(`page ${i + 1}`, { x: 5, y: 5, size: 10 });
  doc.setAuthor('Secret Author');
  doc.setTitle('Secret Title');
  return makeFile(name, await doc.save(), 'application/pdf');
}
const widths = async (file) => (await PDFDocument.load(file.bytes, { updateMetadata: false })).getPages().map((p) => p.getWidth());

test('page lists', () => {
  assert.deepEqual(parsePages('1-3, 5, 8-', 9), [0, 1, 2, 4, 7, 8]);
  assert.deepEqual(parsePages('last, -2, 4-3', 4), [3, 0, 1, 3, 2]);
  assert.deepEqual(parsePages('even', 5), [1, 3]);
  assert.deepEqual(parsePages('', 3), [0, 1, 2]);
  for (const bad of ['0', '10', 'x', '1-99', '1.5', 'all,'.repeat(20000)]) assert.throws(() => parsePages(bad, 9), { name: 'ToolError' }, bad.slice(0, 20));
});

test('PDF page operations put the right pages in the right order', async () => {
  const five = await pdfWith(5);
  assert.deepEqual(await widths(await run('pdf-merge', [await pdfWith(2), await pdfWith(3, 'b.pdf')])), [100, 101, 100, 101, 102]);
  assert.deepEqual(await widths(await run('pdf-extract-pages', five, { pages: '4,2,2' })), [103, 101, 101]);
  assert.deepEqual(await widths(await run('pdf-delete-pages', five, { pages: '2-4' })), [100, 104]);
  assert.deepEqual(await widths(await run('pdf-reorder', five, { mode: 'reverse' })), [104, 103, 102, 101, 100]);
  assert.deepEqual(await widths(await run('pdf-reorder', five, { mode: 'custom', pages: '3,1' })), [102, 100, 101, 103, 104]);
  assert.deepEqual(await widths(await run('pdf-reorder', five, { mode: 'interleave' })), [100, 104, 101, 103, 102]);
  const parts = await run('pdf-split', five, { mode: 'ranges', ranges: '1-2; 5' });
  assert.deepEqual(await Promise.all(parts.map(widths)), [[100, 101], [104]]);
  assert.equal((await run('pdf-split', five, { mode: 'every', size: 2 })).length, 3);
  const rotated = await PDFDocument.load((await run('pdf-rotate', five, { angle: '270', pages: '1' })).bytes);
  assert.deepEqual(rotated.getPages().map((p) => p.getRotation().angle), [270, 0, 0, 0, 0]);
  await assert.rejects(run('pdf-delete-pages', five, { pages: 'all' }), { name: 'ToolError' });
});

test('stamps work on rotated pages, and metadata can be edited and removed', async () => {
  const doc = await PDFDocument.create();
  for (const angle of [0, 90, 180, 270]) doc.addPage([200, 300]).setRotation(degrees(angle));
  const file = makeFile('r.pdf', await doc.save());
  await run('pdf-page-numbers', file, {});
  await run('pdf-watermark', file, { tile: true });
  const box = visualBox((await PDFDocument.load(file.bytes)).getPage(1));
  assert.deepEqual([box.width, box.height], [300, 200]);
  assert.deepEqual(box.map(0, 0), { x: 200, y: 0 });
  await assert.rejects(run('pdf-watermark', file, { text: '秘密' }), /Latin/);

  const source = await pdfWith(2);
  assert.match(await run('pdf-info', source), /Secret Author/);
  const clean = await run('pdf-strip-metadata', source);
  assert.doesNotMatch(await run('pdf-info', clean), /Secret/);
  const reloaded = await PDFDocument.load(clean.bytes, { updateMetadata: false });
  // Read the trailer before asking for the author, which would create an empty dictionary.
  assert.equal(reloaded.context.trailerInfo.Info, undefined);
  assert.equal(reloaded.getAuthor(), undefined);
  const objects = reloaded.context.enumerateIndirectObjects().map(([, o]) => String(o)).join('\n');
  assert.ok(!objects.includes('/Author'), 'no orphaned information dictionary');
  assert.equal(reloaded.catalog.get(PDFName.of('Metadata')), undefined);
  const edited = await run('pdf-metadata', source, { title: 'New', replace: true });
  const info = await run('pdf-info', edited);
  assert.match(info, /: New/);
  assert.doesNotMatch(info, /Secret/);
  await assert.rejects(run('pdf-info', makeFile('x.pdf', strToU8('not a pdf'))), { name: 'ToolError' });
});

test('ZIP round trip, including folders, as a Blade', async () => {
  const files = [makeFile('a.txt', 'alpha'), makeFile('a.txt', 'again'), makeFile('dir/b.bin', Uint8Array.from([0, 255, 3]))];
  const zip = await run('zip-create', files, { folder: 'stuff' });
  const out = await run('zip-extract', zip);
  assert.deepEqual(out.map((f) => f.name), ['stuff/a.txt', 'stuff/a-2.txt', 'stuff/dir/b.bin']);
  assert.deepEqual([...out[2].bytes], [0, 255, 3]);
  const { output } = await runPipeline([{ id: 'zip-create', opts: { level: 'store' } }, { id: 'zip-extract', opts: { flatten: true } }], files, ctx);
  assert.equal(output.length, 3);
});

test('archive names cannot escape their folder', async () => {
  for (const [bad, good] of [['../../etc/passwd', 'etc/passwd'], ['/abs/x', 'abs/x'], ['C:\\win\\x', 'win/x'], ['a/./../b', 'a/b'], ['..', 'file'], ['a\u0000\u202eb', 'ab']]) {
    assert.equal(safePath(bad), good);
  }
  const zip = makeFile('e.zip', zipSync({ '../../evil.sh': strToU8('x'), '/root.txt': strToU8('y') }));
  assert.deepEqual((await run('zip-extract', zip)).map((f) => f.name), ['evil.sh', 'root.txt']);
});

test('zip bombs, lying sizes and damaged archives are refused', async () => {
  const bomb = zipSync({ big: new Uint8Array(70 * 1024 * 1024) }, { level: 9 });
  await assert.rejects(run('zip-extract', makeFile('b.zip', bomb)), /zip bomb/);
  // A header that claims a tiny size must not make the unpacker allocate or return more.
  const lie = zipSync({ f: new Uint8Array(100000).fill(7) });
  const view = new DataView(lie.buffer);
  for (let p = 0; p < lie.length - 4; p++) if (view.getUint32(p, true) === 0x02014b50) view.setUint32(p + 24, 10, true);
  await assert.rejects(run('zip-extract', makeFile('l.zip', lie)), { name: 'ToolError' });
  const corrupt = zipSync({ f: strToU8('hello hello hello') }, { level: 0 });
  corrupt[31] ^= 1;
  await assert.rejects(run('zip-extract', makeFile('c.zip', corrupt)), { name: 'ToolError' });
  assert.throws(() => readZip(new Uint8Array(100)), { name: 'ToolError' });
  assert.throws(() => readTar(new Uint8Array(512).fill(65)), { name: 'ToolError' });
});

test('gzip and deflate: round trips, several members, limits and truncation', async () => {
  const data = strToU8('blade '.repeat(10000));
  const packed = await run('gzip', makeFile('notes.txt', data));
  const back = await run('gunzip', packed);
  assert.equal(back.name, 'notes.txt');
  assert.deepEqual(back.bytes, data);
  const twice = Uint8Array.from([...gzipSync(strToU8('one ')), ...gzipSync(strToU8('two'))]);
  assert.equal(text((await run('gunzip', makeFile('m.gz', twice))).bytes), 'one two');
  for (const format of ['zlib', 'raw']) {
    assert.deepEqual((await run('inflate', await run('deflate', makeFile('d', data), { format }), {})).bytes, data);
  }
  await assert.rejects(inflateStream(gzipSync(new Uint8Array(2_000_000)), 'gzip', 1_000_000), /too much/);
  await assert.rejects(run('gunzip', makeFile('t.gz', packed.bytes.slice(0, 30))), { name: 'ToolError' });
  await assert.rejects(run('inflate', makeFile('r', deflateSync(data).slice(0, 20)), { format: 'raw' }), { name: 'ToolError' });
});

test('split and join, type detection and renaming', async () => {
  const file = makeFile('data.bin', Uint8Array.from({ length: 1000 }, (_, i) => i % 251));
  const parts = await run('file-split', file, { size: 300, unit: 'B' });
  assert.equal(parts.length, 4);
  const joined = await run('file-join', [parts[2], parts[0], parts[3], parts[1]]);
  assert.equal(joined.name, 'data.bin');
  assert.deepEqual(joined.bytes, file.bytes);
  const pdf = await pdfWith(1, 'wrong.png');
  assert.match(await run('file-info', pdf), /does not match/);
  assert.equal((await run('file-rename-extension', pdf)).name, 'wrong.pdf');
  assert.equal(sniff(zipSync({ 'word/document.xml': strToU8('<a/>') })).ext, 'docx');
  assert.equal(sniff(strToU8('<?xml version="1.0"?>\n<!-- c -->\n<svg/>')).ext, 'svg');
  assert.equal(sniff(Uint8Array.from([0, 1, 2, 3, 4, 5, 6, 7])), null);
});
