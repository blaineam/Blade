import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import { loadTools } from '../build/load.mjs';
import { getTool } from '../src/core/registry.js';
import { CONVERSIONS, EXTRAS, allConversions, pairId, FORMATS } from '../src/tools/lib/convert/specs.js';
import { build as buildPairs } from '../build/pairs.mjs';
import { readFileSync } from 'node:fs';
import { provideWasm } from '../src/tools/lib/image/codecs.js';

const enc = new TextEncoder();
const dec = new TextDecoder();
const file = (name, data) => ({ name, type: '', bytes: typeof data === 'string' ? enc.encode(data) : data });
const text = (out) => dec.decode((Array.isArray(out) ? out[0] : out).bytes);

before(async () => {
  await loadTools();
  const assets = JSON.parse(readFileSync(new URL('../src/tools/image.assets.json', import.meta.url), 'utf8'));
  for (const [to, from] of Object.entries(assets)) provideWasm(to.slice(5), await WebAssembly.compile(readFileSync(new URL(`../${from}`, import.meta.url))));
});

const run = (id, input, options = {}) => {
  const tool = getTool(id);
  assert.ok(tool, id);
  const defaults = Object.fromEntries((tool.opts || []).map((o) => [o.id, o.default]));
  return tool.run(input, { ...defaults, ...options }, {});
};

test('every conversion is a registered tool with a unique id, and the File Converter knows each one', () => {
  const ids = CONVERSIONS.map(([from, to]) => pairId(from, to));
  assert.equal(new Set(ids).size, ids.length);
  for (const [from, to] of CONVERSIONS) { assert.ok(FORMATS[from], from); assert.ok(FORMATS[to], to); }
  for (const c of allConversions()) assert.ok(getTool(c.tool), c.tool);
  assert.ok(EXTRAS.length > 20 && CONVERSIONS.length > 60);
  const tool = getTool('docx-to-html');
  assert.equal(tool.name, 'DOCX to HTML');
  assert.equal(tool.in, 'file');
});

test('the translated names of the conversion tools are up to date', () => {
  for (const [lang, expected] of Object.entries(buildPairs())) {
    assert.equal(readFileSync(new URL(`../i18n/${lang}/pairs.json`, import.meta.url), 'utf8'), expected, `${lang}: run node build/pairs.mjs`);
  }
});

test('Markdown becomes Word and back, with headings, emphasis, lists and tables', async () => {
  const md = '# Title\n\nHello **bold** and *italic* with a [link](https://example.com).\n\n- one\n- two\n\n1. first\n2. second\n\n| a | b |\n|---|---|\n| 1 | 2 |\n';
  const docx = await run('md-to-docx', file('note.md', md));
  assert.equal(docx.name, 'note.docx');
  assert.equal(docx.bytes[0], 0x50);
  const back = text(await run('docx-to-md', docx));
  assert.match(back, /^# Title/);
  assert.match(back, /\*\*bold\*\*/);
  assert.match(back, /\[link\]\(https:\/\/example\.com\)/);
  assert.match(back, /- one/);
  assert.match(back, /\| 1 \| 2 \|/);
  assert.match(text(await run('docx-to-txt', docx)), /Hello bold and italic/);
  assert.match(text(await run('docx-to-html', docx)), /<h1>Title<\/h1>/);
  await assert.rejects(run('docx-to-html', file('x.docx', 'not a document')), /valid DOCX/);
});

test('RTF is read for its text and emphasis, with accents and paragraphs', async () => {
  const bs = String.fromCharCode(92);
  const rtf = `{${bs}rtf1${bs}ansi${bs}deff0{${bs}fonttbl{${bs}f0 Arial;}}${bs}f0${bs}fs24 Caf${bs}'e9 ${bs}b bold${bs}b0  and ${bs}i italic${bs}i0${bs}par Second ${bs}u8212? paragraph${bs}par}`;
  assert.equal(text(await run('rtf-to-txt', file('a.rtf', rtf))).trim(), 'Café bold and italic\nSecond \u2014 paragraph');
  assert.match(text(await run('rtf-to-html', file('a.rtf', rtf))), /<strong>bold<\/strong>/);
  await assert.rejects(run('rtf-to-txt', file('a.rtf', 'plain text')), /valid RTF/);
});

test('OpenDocument text and EPUB are read, and a book can be made from Markdown or HTML', async () => {
  const { zipSync, strToU8 } = await import('fflate');
  const odt = zipSync({
    mimetype: strToU8('application/vnd.oasis.opendocument.text'),
    'content.xml': strToU8('<?xml version="1.0"?><office:document-content xmlns:office="o" xmlns:text="t" xmlns:xlink="x"><office:body><office:text><text:h text:outline-level="1">Heading</text:h><text:p>Some <text:span>styled</text:span> text with <text:a xlink:href="https://example.com">a link</text:a>.</text:p><text:list><text:list-item><text:p>item</text:p></text:list-item></text:list></office:text></office:body></office:document-content>'),
  });
  const md = text(await run('odt-to-md', file('a.odt', odt)));
  assert.match(md, /^# Heading/);
  assert.match(md, /\[a link\]\(https:\/\/example\.com\)/);
  assert.match(text(await run('odt-to-txt', file('a.odt', odt))), /Some styled text with a link\./);
  const epub = await run('md-to-epub', file('book.md', '# One\n\nFirst chapter.\n\n# Two\n\nSecond chapter.\n'), { title: 'My Book' });
  assert.equal(epub.name, 'book.epub');
  assert.equal(dec.decode(epub.bytes.subarray(30, 38)), 'mimetype');
  const out = text(await run('epub-to-txt', epub));
  assert.match(out, /First chapter\.[\s\S]*Second chapter\./);
  assert.match(text(await run('epub-to-md', epub)), /# One/);
  assert.match(text(await run('html-to-epub', file('p.html', '<html><body><h1>H</h1><p>Body <br>text</p></body></html>')).then((e) => run('epub-to-txt', e))), /Body/);
});

test('3D models keep their triangles through STL, OBJ and PLY', async () => {
  const stl = 'solid t\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nfacet normal 0 0 1\nouter loop\nvertex 1 0 0\nvertex 1 1 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid t\n';
  const obj = await run('stl-to-obj', file('sq.stl', stl));
  assert.equal(text(obj).split('\n').filter((l) => l.startsWith('v ')).length, 4, 'shared corners are welded');
  const ply = await run('obj-to-ply', obj);
  assert.match(text(ply), /element face 2/);
  const binary = await run('ply-to-stl', ply, { binary: true });
  assert.equal(new DataView(binary.bytes.buffer, binary.bytes.byteOffset).getUint32(80, true), 2);
  assert.equal(binary.bytes.length, 84 + 100);
  assert.equal(text(await run('stl-to-obj', binary)), text(obj));
  await assert.rejects(run('stl-to-obj', file('x.stl', 'nothing')), /valid STL/);
});

test('map files convert between GPX, KML, GeoJSON and CSV', async () => {
  const gpx = '<?xml version="1.0"?><gpx version="1.1"><wpt lat="48.8" lon="2.3"><name>Paris</name></wpt><trk><name>Run</name><trkseg><trkpt lat="1" lon="2"><ele>5</ele></trkpt><trkpt lat="1.5" lon="2.5"/></trkseg></trk></gpx>';
  const geo = await run('gpx-to-geojson', file('a.gpx', gpx));
  const data = JSON.parse(text(geo));
  assert.deepEqual(data.features.map((f) => f.geometry.type), ['Point', 'LineString']);
  assert.deepEqual(data.features[1].geometry.coordinates[0], [2, 1, 5]);
  const kml = await run('geojson-to-kml', geo);
  assert.match(text(kml), /<coordinates>2\.3,48\.8<\/coordinates>/);
  assert.deepEqual(JSON.parse(text(await run('kml-to-geojson', kml))).features.map((f) => f.geometry.type), ['Point', 'LineString']);
  assert.match(text(await run('geojson-to-gpx', geo)), /<wpt lat="48\.8" lon="2\.3">/);
  assert.equal(text(await run('geojson-to-csv', geo)).split('\r\n')[1], '48.8,2.3,Paris,');
  const points = JSON.parse(text(await run('csv-to-geojson', file('p.csv', 'name,lat,lon\nA,1,2\nB,x,4\n'))));
  assert.equal(points.features.length, 1);
  await assert.rejects(run('csv-to-geojson', file('p.csv', 'a,b\n1,2\n')), /latitude column/);
});

test('binary data formats round-trip through JSON, and Parquet reads as CSV', async () => {
  const json = '{"a":1,"b":[1,2,{"c":"x"}],"d":"é"}';
  for (const kind of ['msgpack', 'cbor', 'bson']) {
    const packed = await run(`json-to-${kind}`, file('d.json', json));
    assert.deepEqual(JSON.parse(text(await run(`${kind}-to-json`, packed))), JSON.parse(json), kind);
  }
  await assert.rejects(run('json-to-bson', file('d.json', '[1,2]')), /object/);
  await assert.rejects(run('cbor-to-json', file('d.cbor', new Uint8Array([0xff, 0xff]))), /valid CBOR/);
  const { parquetWriteBuffer } = await import('hyparquet-writer');
  const parquet = new Uint8Array(parquetWriteBuffer({ columnData: [{ name: 'id', data: [1, 2], type: 'INT32' }, { name: 'name', data: ['=cmd', 'b'], type: 'STRING' }] }));
  assert.equal(text(await run('parquet-to-csv', file('t.parquet', parquet))), "id,name\r\n1,'=cmd\r\n2,b\r\n");
  assert.deepEqual(JSON.parse(text(await run('parquet-to-json', file('t.parquet', parquet)))), [{ id: 1, name: '=cmd' }, { id: 2, name: 'b' }]);
});

test('subtitles change format and keep their timing', async () => {
  const srt = '1\n00:00:01,000 --> 00:00:03,500\nHello <i>world</i>\n\n2\n00:01:04,000 --> 00:01:05,250\nBye\n';
  const clean = '1\n00:00:01,000 --> 00:00:03,500\nHello world\n\n2\n00:01:04,000 --> 00:01:05,250\nBye\n';
  for (const kind of ['ass', 'sbv', 'ttml']) {
    const there = await run(`srt-to-${kind}`, file('a.srt', srt));
    assert.equal(text(await run(`${kind}-to-srt`, there)), clean, kind);
  }
  const lrc = text(await run('srt-to-lrc', file('a.srt', srt)));
  assert.match(lrc, /^\[00:01\.00\]Hello world\n\[01:04\.00\]Bye/);
  assert.match(text(await run('lrc-to-vtt', file('a.lrc', lrc))), /^WEBVTT\n\n00:00:01\.000 --> 00:01:04\.000\nHello world/);
  await assert.rejects(run('ass-to-srt', file('a.ass', 'nothing here')), /valid ASS/);
});

test('subtitle cleanup removes nested tags and decodes entities once', async () => {
  const sbv = '0:00:01.000,0:00:02.000\n<<b>b>nested</i> {\\an8}x\n';
  assert.match(text(await run('sbv-to-srt', file('a.sbv', sbv))), /\nb>nested x\n/);
  const ttml = '<tt><body><div><p begin="00:00:01.000" end="00:00:02.000">a &amp;lt; b &amp;amp; c</p></div></body></tt>';
  assert.match(text(await run('ttml-to-srt', file('a.ttml', ttml))), /a &lt; b &amp; c/);
});

test('text encodings are read, written and detected, and line endings changed', async () => {
  const tool = getTool('text-encoding-converter');
  const go = (data, o) => tool.run(file('x.txt', data), { from: 'auto', to: 'utf-8', endings: 'keep', bom: false, ...o }, {});
  assert.deepEqual([...(await go('café — ñ\nb', { to: 'windows-1252', endings: 'crlf' })).bytes], [99, 97, 102, 233, 32, 151, 32, 241, 13, 10, 98]);
  const sjis = await go('こんにちは世界', { to: 'shift_jis' });
  assert.equal(new TextDecoder('shift_jis').decode(sjis.bytes), 'こんにちは世界');
  assert.equal(new TextDecoder('gbk').decode((await go('你好，世界', { to: 'gbk' })).bytes), '你好，世界');
  assert.equal(new TextDecoder('big5').decode((await go('你好世界', { to: 'big5' })).bytes), '你好世界');
  assert.equal(new TextDecoder('euc-kr').decode((await go('안녕하세요', { to: 'euc-kr' })).bytes), '안녕하세요');
  const latin = file('l.txt', Uint8Array.from([0x63, 0x61, 0x66, 0xe9]));
  assert.equal(text(await tool.run(latin, { from: 'auto', to: 'utf-8', endings: 'keep', bom: false }, {})), 'café');
  assert.deepEqual([...(await go('a', { bom: true })).bytes], [0xef, 0xbb, 0xbf, 97]);
  assert.deepEqual([...(await go('a', { to: 'utf-16le', bom: true })).bytes], [0xff, 0xfe, 97, 0]);
  assert.equal(text(await go('a\r\nb\rc\nd', { endings: 'lf' })), 'a\nb\nc\nd');
});

test('PDF text is extracted, and a PDF with no text says so', async () => {
  const { PDFDocument, StandardFonts } = await import('pdf-lib');
  const doc = await PDFDocument.create();
  const page = doc.addPage([300, 200]);
  page.drawText('Hello PDF world', { x: 30, y: 100, size: 20, font: await doc.embedFont(StandardFonts.Helvetica) });
  doc.addPage();
  const pdf = file('h.pdf', await doc.save());
  assert.equal(text(await run('pdf-to-txt', pdf)), 'Hello PDF world\n');
  assert.match(text(await run('pdf-to-txt', pdf, { markers: true, pages: '1-2' })), /--- Page 1 ---\nHello PDF world/);
  const blank = await PDFDocument.create();
  blank.addPage();
  await assert.rejects(run('pdf-to-txt', file('b.pdf', await blank.save())), /no text/);
  await assert.rejects(run('pdf-to-txt', file('b.pdf', 'nope')), /valid PDF/);
  await assert.rejects(run('pdf-to-txt', pdf, { pages: 'x' }), /Write pages/);
});

test('pictures Blade could not open before are decoded: Photoshop, TIFF', async () => {
  const { writePsd } = await import('ag-psd');
  const data = new Uint8ClampedArray(4 * 4 * 4).fill(255);
  const psd = file('a.psd', new Uint8Array(writePsd({ width: 4, height: 4, imageData: { width: 4, height: 4, data } }, { generateThumbnail: false })));
  const png = await run('psd-to-png', psd);
  assert.deepEqual([...png.bytes.subarray(1, 4)], [80, 78, 71]);
  assert.equal(png.name, 'a.png');
  const UTIF = (await import('utif2')).default;
  const tiff = file('a.tiff', new Uint8Array(UTIF.encodeImage(new Uint8Array(4 * 4 * 4).fill(200), 4, 4)));
  assert.deepEqual([...(await run('tiff-to-png', tiff)).bytes.subarray(1, 4)], [80, 78, 71]);
  await assert.rejects(run('psd-to-png', file('x.psd', 'nope')), /valid PSD/);
  await assert.rejects(run('tiff-to-png', file('x.tif', 'nope')), /valid TIFF/);
  const bmp = await run('image-to-bmp', file('p.png', png.bytes));
  assert.equal(String.fromCharCode(bmp.bytes[0], bmp.bytes[1]), 'BM');
});

test('empty files and files of the wrong kind are explained, not crashed on', async () => {
  await assert.rejects(run('docx-to-txt', file('e.docx', new Uint8Array(0))), /empty/);
  await assert.rejects(run('ttf-to-woff', file('f.ttf', 'not a font')), /valid font/);
  await assert.rejects(run('odt-to-txt', file('x.odt', 'plain')), /valid ODT/);
  await assert.rejects(run('epub-to-txt', file('x.epub', 'plain')), /valid EPUB/);
});

const fixture = (name) => file(name, new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url))));

test('an old Word file (.doc) gives its text, and can be saved as a newer one', async () => {
  const doc = fixture('old.doc');
  assert.equal(text(await run('doc-to-txt', doc)), 'Hello old Word\n\nSecond paragraph with café — dash.\n');
  assert.match(text(await run('doc-to-md', doc)), /^Hello old Word\n\nSecond paragraph with café — dash\.$/);
  assert.match(text(await run('doc-to-html', doc)), /<p>Hello old Word<\/p>/);
  const docx = await run('doc-to-docx', doc);
  assert.match(text(await run('docx-to-txt', docx)), /Second paragraph with café — dash\./);
  await assert.rejects(run('doc-to-txt', file('x.doc', 'plain text')), /valid DOC/);
});

test('an old Excel file (.xls) gives its sheets with numbers, dates, booleans and long text tables', async () => {
  const xls = fixture('old.xls');
  const csv = await run('xls-to-csv', xls);
  assert.deepEqual(csv.map((f) => f.name), ['old-People.csv', 'old-Second.csv']);
  const people = text(csv[0]).split('\r\n');
  assert.deepEqual(people.slice(0, 2), ['name,age,born,ok', 'Zoë,41.5,1984-03-09,TRUE']);
  assert.equal(people.filter(Boolean).length, 300, 'a shared string table that spans several records');
  assert.equal(people[299], 'row299,,,');
  assert.equal(text(csv[1]), 'x\r\n-12345.678\r\n');
  assert.equal(text(await run('xls-to-csv', xls, { sheet: 'Second' })), 'x\r\n-12345.678\r\n');
  const json = JSON.parse(text(await run('xls-to-json', xls, { sheet: '1', header: true })));
  assert.deepEqual(json[0], { name: 'Zoë', age: '41.5', born: '1984-03-09', ok: 'TRUE' });
  assert.equal(JSON.parse(text(await run('xls-to-json', xls, { header: false, dates: false }))).People[1][2], '30750');
  const xlsx = await run('xls-to-xlsx', xls);
  const back = await run('xlsx-to-csv', xlsx, { sheet: 'People' });
  assert.match(String(back), /^name,age,born,ok\r?\nZoë,41\.5,1984-03-09,TRUE\r?\n/);
  await assert.rejects(run('xls-to-csv', xls, { sheet: 'Nope' }), /no sheet/);
  await assert.rejects(run('xls-to-csv', file('x.xls', 'plain')), /valid XLS/);
});

test('7z and RAR archives are unpacked into a ZIP, and protected or damaged ones are explained', async () => {
  const { unzipSync } = await import('fflate');
  const read = (zip) => Object.fromEntries(Object.entries(unzipSync(zip.bytes)).map(([k, v]) => [k, dec.decode(v)]));
  assert.deepEqual(read(await run('7z-to-zip', fixture('test.7z'))), { 'arch/a.txt': 'hello\n', 'arch/sub/b.txt': 'nested ünï\n' });
  assert.deepEqual(read(await run('rar-to-zip', fixture('store.rar'))), { 'a.txt': 'hello\n', 'sub/b.txt': 'nested\n' });
  const flat = await run('extract-archive', fixture('test.7z'), { flatten: true });
  assert.deepEqual(flat.map((f) => f.name), ['a.txt', 'b.txt']);
  assert.equal(dec.decode(flat[1].bytes), 'nested ünï\n');
  await assert.rejects(run('7z-to-zip', fixture('enc.7z')), /password-protected/);
  await assert.rejects(run('7z-to-zip', file('x.7z', 'not an archive')), /valid 7z/);
});

test('JPEG XL and QOI pictures convert to and from PNG, with the pair pages and the File Converter offering them', async () => {
  const png = file('pic.png', new Uint8Array(readFileSync(new URL('./fixtures/s.png', import.meta.url))));
  for (const kind of ['jxl', 'qoi']) {
    const packed = await run(`png-to-${kind}`, png, { lossless: true });
    assert.equal(packed.name, `pic.${kind}`);
    const back = await run(`${kind}-to-png`, packed);
    assert.equal(back.name, 'pic.png');
    assert.deepEqual([...back.bytes.subarray(1, 4)], [80, 78, 71]);
    const { loadImage } = await import('../src/tools/lib/image/io.js');
    const [before, after] = [await loadImage(png, {}), await loadImage(back, {})];
    // QOI is exact. The WebAssembly JPEG XL build's "lossless" mode is off by one in a few hundredths of a
    // percent of values on smooth gradients, so it is held to that rather than to equality.
    const worst = after.frames[0].data.reduce((m, v, i) => Math.max(m, Math.abs(v - before.frames[0].data[i])), 0);
    assert.ok(worst <= (kind === 'qoi' ? 0 : 1), `${kind}: pixels drifted by ${worst}`);
  }
  assert.ok(getTool('jxl-to-jpg') && getTool('jpg-to-jxl'));
  const offered = allConversions().filter((c) => c.from.includes('jxl')).map((c) => c.toName);
  assert.ok(['PNG', 'JPG', 'WebP', 'GIF', 'AVIF', 'QOI'].every((n) => offered.includes(n)), offered.join());
  await assert.rejects(run('jxl-to-png', file('x.jxl', 'not a picture')), /JPEG XL|not an image/);
});
