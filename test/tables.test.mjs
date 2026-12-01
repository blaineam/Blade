// Tables and the text file formats: round trips, edge cases and hostile input.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadTools } from '../build/load.mjs';
import { getTool } from '../src/core/registry.js';
import { runTool, runPipeline, makeContext } from '../src/core/engine.js';
import { makeFile, ToolError } from '../src/core/values.js';
import { scan, sniffDelimiter } from '../src/tools/lib/tables/scan.js';
import { toNumber, summarize, addColumn, replaceInColumns, checkCsv, splitTable } from '../src/tools/lib/tables/ops.js';
import { readXlsx, writeXlsx, serialToDate, isDateFormat, sheetNames, columnLetters, columnNumber } from '../src/tools/lib/tables/xlsx.js';
import { createReport, toText } from '../src/tools/lib/audit/report.js';
import { readAppleStrings, writeAppleStrings, readAndroidStrings, writeAndroidStrings, readPo, writePo, readStringCatalog } from '../src/tools/lib/formats/localization.js';
import { readPlist, writePlist } from '../src/tools/lib/formats/plist.js';
import { readVcards, writeVcards, readEvents, writeEvents, fold } from '../src/tools/lib/formats/contacts.js';
import { parseSubtitles, writeSrt, writeVtt } from '../src/tools/lib/formats/subtitles.js';
import { parseVersion, compareVersions } from '../src/tools/lib/formats/misc.js';

await loadTools();
const run = (id, input, opts) => runTool(getTool(id), input, opts, { ctx: makeContext() });

test('tab-separated input stays tab-separated through the CSV tools', async () => {
  const tsv = 'name\tcity\nAnn\tOslo, Norway, Europe\nBob\tRome';
  for (const id of ['csv-sort', 'csv-filter', 'csv-dedupe', 'csv-select-columns', 'csv-clean']) assert.equal(await run(id, tsv, {}), tsv, id);
  assert.equal(await run('csv-sort', tsv, { output: ',' }), 'name,city\nAnn,"Oslo, Norway, Europe"\nBob,Rome');
  assert.equal(await run('csv-sort', 'a;b\n2;1\n1;2', {}), 'a;b\n1;2\n2;1');
  const { output } = await runPipeline([{ id: 'csv-sort', opts: {} }, { id: 'csv-select-columns', opts: { columns: 'city' } }], tsv);
  assert.equal(output, 'city\nOslo, Norway, Europe\nRome');
});

test('joining keeps quotes, delimiters and line breaks inside cells', async () => {
  const out = await run('join-by-key', 'k,v\n1,"say ""hi"", then\nleave"', { other: 'k,w\n1,"5"" pipe"', delimiter: 'comma' });
  const { records, problems } = scan(out, ',');
  assert.deepEqual(problems, []);
  assert.deepEqual(records.map((r) => r.cells), [['k', 'v', 'w'], ['1', 'say "hi", then\nleave', '5" pipe']]);
  await assert.rejects(run('join-by-key', '1,"open', { other: '1,x', delimiter: 'comma' }), /Line 1/);
});

test('the scanner reports where CSV goes wrong', () => {
  assert.deepEqual(scan('a,b\n"x"y,2\nz"q,3\n"never,4\n5', ',').problems, [{ kind: 'after', line: 2 }, { kind: 'stray', line: 3 }, { kind: 'unclosed', line: 4 }]);
  assert.deepEqual(scan('a,b,\r\n\r\n"m\nn",2', ',').records, [{ cells: ['a', 'b', ''], line: 1 }, { cells: [''], line: 2 }, { cells: ['m\nn', '2'], line: 3 }]);
  assert.equal(sniffDelimiter('"a,b";c;d'), ';');
  const text = toText(checkCsv(createReport('x'), 'a,b\n1\n=cmd(),-5\n 2 ,3'));
  for (const pattern of [/wrong number of columns[\s\S]*Line 2: 1 columns instead of 2/, /formulas[\s\S]*=cmd\(\)/, /spaces at the start/]) assert.match(text, pattern);
  assert.doesNotMatch(text, /"-5"/);
});

test('numbers are read strictly and added without float noise', async () => {
  assert.deepEqual(['1,234.5', '-.5', '1e3', ' 7 ', '1,23', '0x10', '', 'Infinity', '$5'].map(toNumber), [1234.5, -0.5, 1000, 7, null, null, null, null, null]);
  assert.equal(summarize('sum', ['0.1', '0.2', ''], 'n'), '0.3');
  assert.equal(summarize('median', ['3', '1', '2', '10'], 'n'), '2.5');
  assert.equal(summarize('sum', ['', ' '], 'n'), '');
  await assert.rejects(run('csv-group', 'k,n\na,twelve', { values: 'n' }), /twelve.*“n”/);
  await assert.rejects(run('csv-pivot', 'a,b\n1,2', {}), ToolError);
});

test('cell text is never read as part of a formula or replacement', () => {
  const table = { header: ['a', 'b'], rows: [['{b}', 'process.exit(1)'], ['$&', '2']] };
  assert.deepEqual(addColumn(table, { formula: '{a}|{b}|{nope!}'.replace('|{nope!}', ''), kind: 'text' }).rows[0], ['{b}', 'process.exit(1)', '{b}|process.exit(1)']);
  assert.throws(() => addColumn(table, { formula: '{b} * 2', kind: 'math' }), ToolError);
  assert.deepEqual(replaceInColumns(table, { columns: 'a', find: '$&', replace: "$1 $' $$" }).rows[1], ["$1 $' $$", '2']);
  assert.deepEqual(replaceInColumns(table, { columns: 'a', find: '(\\$)(&)', replace: '$2$1', regex: true }).rows[1], ['&$', '2']);
});

test('split files get safe, unique names', async () => {
  const files = await run('csv-split', 'k,n\n../../etc,1\nA,2\na,3\n,4\nCON/x,5', { by: 'column', column: 'k' });
  const names = files.map((f) => f.name);
  assert.equal(new Set(names.map((n) => n.toLowerCase())).size, 5, names.join(' '));
  assert.ok(names.every((n) => !/[\\/]|^\./.test(n)), names.join(' '));
  assert.throws(() => splitTable({ header: ['a'], rows: Array.from({ length: 1001 }, () => ['x']) }, { size: 1 }), ToolError);
});

test('stacking matches columns by name', async () => {
  const out = await run('csv-stack', [makeFile('a.csv', 'x,y\n1,2'), makeFile('b.tsv', 'y\tz\n3\t4')], {});
  assert.equal(out, 'x,y,z\n1,2,\n,3,4');
});

test('Excel workbooks round trip, and text never becomes a formula', async () => {
  const rows = [['id', 'n', 'f', 'odd'], ['00123', '-4.5', '=1+1', 'x_x0041_ <&> "q"\u0001\r\n😀'], ['12345678901234567890', '7', '', ' sp ']];
  const file = await writeXlsx([{ name: 'a/b:c', rows }, { name: 'a/b:c', rows: [['y']] }]);
  const sheets = await readXlsx(file.bytes);
  assert.deepEqual(sheets.map((s) => s.name), ['a b c', 'a b c 2']);
  assert.deepEqual(sheets[0].rows, rows);
  const { unzipSync, strFromU8 } = await import('fflate');
  assert.doesNotMatch(strFromU8(unzipSync(file.bytes)['xl/worksheets/sheet1.xml']), /<f[ >]/);
  const csv = await run('xlsx-to-csv', file, { sheet: '1' });
  assert.match(csv, /^id,n,f,odd\n/);
  assert.equal((await run('xlsx-to-csv', file, {})).length, 2);
  await assert.rejects(run('xlsx-to-csv', file, { sheet: 'zzz' }), /a b c, a b c 2/);
  const made = await run('csv-to-xlsx', [makeFile('one.csv', 'a\n1'), makeFile('two.tsv', 'b\tc\n2\t3')], {});
  assert.deepEqual((await readXlsx(made.bytes)).map((s) => [s.name, s.rows]), [['one', [['a'], ['1']]], ['two', [['b', 'c'], ['2', '3']]]]);
});

test('damaged and old workbooks are explained', async () => {
  const { zipSync } = await import('fflate');
  for (const bytes of [new Uint8Array(), new TextEncoder().encode('a,b'), zipSync({ 'x.txt': new Uint8Array(3) }), new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0, 0])]) {
    await assert.rejects(readXlsx(bytes), ToolError);
  }
  const huge = zipSync({ 'xl/workbook.xml': new TextEncoder().encode('<workbook><sheets><sheet name="a" r:id="r1"/></sheets></workbook>'), 'xl/worksheets/sheet1.xml': new TextEncoder().encode('<worksheet><sheetData><row r="99999999"><c r="A99999999"><v>1</v></c></row></sheetData></worksheet>') });
  await assert.rejects(readXlsx(huge), ToolError);
});

test('spreadsheet dates and column names', () => {
  assert.deepEqual([1, 59, 61, 25569, 46082.604166666664, 0.5].map((n) => serialToDate(n)), ['1900-01-01', '1900-02-28', '1900-03-01', '1970-01-01', '2026-03-01 14:30:00', '12:00:00']);
  assert.equal(serialToDate(0, true), '1904-01-01');
  assert.ok(['yyyy-mm-dd', 'h:mm AM/PM', '[h]:mm', 'd "of" mmm'].every(isDateFormat));
  assert.ok(!['General', '#,##0.00 "days"', '0%', '[Red]0.00', '0.00E+00'].some(isDateFormat));
  assert.deepEqual([0, 25, 26, 701, 702, 16383].map(columnLetters), ['A', 'Z', 'AA', 'ZZ', 'AAA', 'XFD']);
  assert.equal(columnNumber('XFD12'), 16383);
  assert.ok(sheetNames(['x'.repeat(40), 'x'.repeat(40), "'", '']).every((n) => n.length <= 31 && n.length));
});

const TRICKY = { plain: 'Hi', quotes: 'say "no" don\'t', lines: 'a\nb\tc', slashes: 'C:\\new\\u0041', markup: '<b>&amp;</b>', lead: '  spaced  ', at: '@string/x', q: '?attr', uni: 'é 日 😀', empty: '', __proto__x: '1' };

test('translation files round trip exactly', () => {
  assert.deepEqual(readAppleStrings(writeAppleStrings(TRICKY)), TRICKY);
  assert.deepEqual(readAndroidStrings(writeAndroidStrings(TRICKY)), TRICKY);
  const nested = { list: ['a', "b's"], plural: { one: '%d file', other: '%d files' } };
  assert.deepEqual(readAndroidStrings(writeAndroidStrings(nested)), nested);
  const entries = [{ id: 'a "q"\n\\n', translation: 'x\ty' }, { fuzzy: true, context: 'menu', id: 'file', plural: 'files', translation: ['f', 'fs'] }];
  assert.deepEqual(readPo(writePo(entries)), entries);
  assert.deepEqual(Object.keys(readAppleStrings('__proto__ = "x";')), ['__proto__']);
  assert.equal({}.x, undefined);
});

test('string catalogs list plural forms on their own rows', () => {
  const table = readStringCatalog(JSON.stringify({ sourceLanguage: 'en', strings: { '%d files': { comment: 'count', localizations: { de: { variations: { plural: { one: { stringUnit: { value: '1 Datei' } }, other: { stringUnit: { value: '%d Dateien' } } } } } } }, Empty: {} } }));
  assert.deepEqual(table.header, ['key', 'comment', 'en', 'de']);
  assert.deepEqual(table.rows, [['%d files[plural:one]', 'count', '', '1 Datei'], ['%d files[plural:other]', 'count', '', '%d Dateien'], ['Empty', '', 'Empty', '']]);
});

test('property lists round trip', () => {
  const value = { a: 1, b: 1.5, c: [true, false, [], {}], d: '<&>"\n', e: '2026-03-01T10:00:00Z', 'k&<': '' };
  assert.deepEqual(readPlist(writePlist(value)), value);
  for (const bad of ['', 'bplist00xx', '<plist><dict><string>x</string></dict></plist>', '<plist><dict>', '<plist><blob/></plist>']) assert.throws(() => readPlist(bad), ToolError, bad);
  assert.throws(() => writePlist({ a: null }), ToolError);
  assert.throws(() => readPlist(`<plist>${'<array>'.repeat(5000)}`), ToolError);
});

test('contacts and events round trip, and values cannot add fields', () => {
  const header = ['name', 'email', 'note'];
  const rows = [['Ann\r\nEMAIL:evil@x.test', 'a@x.test; b@x.test', `semi; comma, back\\slash ${'long é😀 '.repeat(20)}`]];
  const vcf = writeVcards({ header, rows });
  assert.ok(vcf.split('\r\n').every((l) => new TextEncoder().encode(l).length <= 75));
  const back = readVcards(vcf).rows[0];
  assert.equal(back.email, 'a@x.test; b@x.test');
  assert.equal(back.note, rows[0][2].trim());
  assert.equal(back.name, 'Ann\nEMAIL:evil@x.test');
  const ics = writeEvents({ header: ['title', 'start', 'end'], rows: [['A,b\nDTSTART:19990101', '2026-12-31', ''], ['Call', '2026-01-05 09:00Z', '2026-01-05 10:00Z']] }, { now: new Date(0) });
  assert.match(ics, /DTSTART;VALUE=DATE:20261231\r\nDTEND;VALUE=DATE:20270101/);
  assert.deepEqual(readEvents(ics).rows.map((e) => [e.title, e.start]), [['A,b\nDTSTART:19990101', '2026-12-31'], ['Call', '2026-01-05 09:00Z']]);
  for (const start of ['tomorrow', '2026-02-30', '2026-01-01 25:00']) assert.throws(() => writeEvents({ header: ['title', 'start'], rows: [['x', start]] }), ToolError, start);
  assert.equal(fold('x'.repeat(80)).split('\r\n ').join(''), 'x'.repeat(80));
});

test('subtitles survive a trip through the other format', () => {
  const srt = '1\n00:00:01,000 --> 00:00:02,000\n<i>One</i>\ntwo\n\n2\n01:02:03,004 --> 01:02:04,000\nThree\n';
  assert.equal(writeSrt(parseSubtitles(writeVtt(parseSubtitles(srt)))), srt);
});

test('version precedence follows the Semantic Versioning example', () => {
  const ordered = ['1.0.0-alpha', '1.0.0-alpha.1', '1.0.0-alpha.beta', '1.0.0-beta', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1', '1.0.0', '2.0.0', '2.1.0', '2.1.1'];
  assert.deepEqual([...ordered].reverse().map(parseVersion).sort(compareVersions).map((v) => v.text), ordered);
});

test('hostile or empty input to the new tools raises a plain error', async () => {
  const ids = ['csv-group', 'csv-pivot', 'csv-validate', 'csv-split', 'srt-to-vtt', 'vcard-to-csv', 'ics-to-csv', 'apple-strings-to-json', 'android-strings-to-json', 'po-to-json', 'xcstrings-to-csv', 'plist-to-json', 'apply-patch', 'front-matter-to-json', 'access-log-analyzer', 'semver-sort', 'email-list-to-csv'];
  const inputs = ['', '\u0000', '{', '<', '"', '---', `<resources><string name="a">${'&#99999999;'.repeat(100)}</string></resources>`, '{"strings":{"a":null,"b":{"localizations":{"x":null}}}}', 'BEGIN:VCARD\n:::\nEND:VCARD'];
  for (const id of ids) {
    for (const input of inputs) {
      try { await run(id, input, {}); } catch (error) { assert.ok(!['TypeError', 'ReferenceError', 'RangeError'].includes(error.name), `${id} ${JSON.stringify(input.slice(0, 30))}: ${error.stack}`); }
    }
  }
});
