// File formats that are text underneath: subtitles, contacts, calendars, app translations,
// property lists, patches and logs. The parsers are in lib/formats.
import { t, msg } from '../core/i18n.js';
import { ToolError } from '../core/values.js';
import { readCsv, writeCsv, delimiterIn, delimiterOut } from './lib/tables/csv.js';
import { parseSubtitles, writeSrt, writeVtt, retime, transcript } from './lib/formats/subtitles.js';
import { readVcards, writeVcards, readEvents, writeEvents } from './lib/formats/contacts.js';
import {
  readJsonText, readAppleStrings, writeAppleStrings, readAndroidStrings, writeAndroidStrings, readPo, writePo, readStringCatalog,
} from './lib/formats/localization.js';
import { readPlist, writePlist } from './lib/formats/plist.js';
import { analyzeLog, sortVersions, parseAddresses, readFrontMatter } from './lib/formats/misc.js';
import { emit, reportView } from './lib/audit/report.js';

const bool = (id, label, def = false) => ({ id, type: 'bool', label, default: def });
const select = (id, label, choices, def) => ({ id, type: 'select', label, choices, default: def ?? choices[0][0] });
const json = (v) => JSON.stringify(v, null, 2);

const tool = (id, cat, name, desc, tags, rest) => ({ id, cat, name, desc, tags, eachLine: false, opts: [], ...rest });

/** {header, rows: object[]} → delimited text. */
const objectsToCsv = (table, o) => writeCsv({ header: table.header, rows: table.rows.map((r) => table.header.map((k) => r[k] ?? '')) }, { delimiter: o.output, safe: o.safe });
const tableOpts = () => [delimiterOut(','), bool('safe', msg('Neutralise spreadsheet formulas'))];
const cuesOpt = '1\n00:00:01,000 --> 00:00:02,500\n<i>Hello</i>\n\n2\n00:00:03,000 --> 00:00:04,000\nGoodbye\n';

const toJsonTool = (id, name, desc, tags, read, example) => tool(id, 'data', name, desc, tags, { run: (input) => json(read(input)), example });
const fromJsonTool = (id, name, desc, tags, write, example) => tool(id, 'data', name, desc, tags, { run: (input) => write(readJsonText(input)), example });

export default [
  // ---- subtitles -------------------------------------------------------------
  tool('srt-to-vtt', 'text', msg('SRT to VTT'), msg('Convert SubRip (.srt) subtitles to WebVTT for web video.'), ['subtitles', 'captions', 'webvtt', 'subrip'], {
    run: (input) => writeVtt(parseSubtitles(input)),
    example: { in: cuesOpt, match: /^WEBVTT\n\n00:00:01\.000 --> 00:00:02\.500\n<i>Hello<\/i>/ },
  }),
  tool('vtt-to-srt', 'text', msg('VTT to SRT'), msg('Convert WebVTT captions to SubRip (.srt) files for video players and editors.'), ['subtitles', 'captions', 'webvtt', 'subrip'], {
    run: (input) => writeSrt(parseSubtitles(input)),
    example: { in: 'WEBVTT\n\nNOTE x\n\n00:01.000 --> 00:02.000 align:start\n<v Ann>Hi &amp; bye\n', out: '1\n00:00:01,000 --> 00:00:02,000\nHi & bye\n' },
  }),
  tool('subtitle-shift', 'text', msg('Subtitle Time Shifter'), msg('Fix subtitles that are early or late, or drift, by shifting and stretching every timestamp.'), ['sync subtitles', 'srt delay', 'offset', 'captions', 'frame rate'], {
    opts: [
      { id: 'seconds', type: 'number', label: msg('Shift in seconds (negative = earlier)'), default: 0, min: -360000, max: 360000 },
      { id: 'speed', type: 'number', label: msg('Stretch times by (1 = no change)'), default: 1, min: 0.5, max: 2 },
      select('format', msg('Output format'), [['srt', 'SRT'], ['vtt', 'WebVTT']]),
    ],
    run: (input, o) => (o.format === 'vtt' ? writeVtt : writeSrt)(retime(parseSubtitles(input), o)),
    example: { in: cuesOpt, opts: { seconds: -2 }, out: '1\n00:00:00,000 --> 00:00:00,500\n<i>Hello</i>\n\n2\n00:00:01,000 --> 00:00:02,000\nGoodbye\n' },
  }),
  tool('subtitle-to-text', 'text', msg('Subtitles to Transcript'), msg('Strip the timestamps and tags from SRT or VTT files to get a clean transcript.'), ['srt to text', 'captions to text', 'transcript', 'subtitles'], {
    opts: [bool('paragraphs', msg('Join into one paragraph'))],
    run: (input, o) => transcript(parseSubtitles(input), o),
    example: { in: cuesOpt, out: 'Hello\nGoodbye' },
  }),

  // ---- contacts and calendars -----------------------------------------------
  tool('vcard-to-csv', 'data', msg('vCard to CSV'), msg('Turn a .vcf contact export into a spreadsheet of names, emails, phone numbers and more.'), ['vcf to csv', 'contacts', 'address book', 'excel'], {
    opts: tableOpts(),
    run: (input, o) => objectsToCsv(readVcards(input), o),
    example: { in: 'BEGIN:VCARD\nVERSION:3.0\nN:Lovelace;Ada;;;\nFN:Ada Lovelace\nEMAIL;TYPE=work:ada@example.com\nEND:VCARD', out: 'name,first_name,last_name,email\nAda Lovelace,Ada,Lovelace,ada@example.com' },
  }),
  tool('csv-to-vcard', 'data', msg('CSV to vCard'), msg('Make a .vcf file of contacts from a spreadsheet with columns such as name, email and phone.'), ['csv to vcf', 'contacts', 'address book', 'import'], {
    opts: [delimiterIn()],
    run: async (input, o) => writeVcards(await readCsv(input, o)),
    example: { in: 'name,email\nAda Lovelace,ada@example.com', match: /FN:Ada Lovelace[\s\S]*EMAIL:ada@example\.com/ },
  }),
  tool('ics-to-csv', 'data', msg('Calendar (ICS) to CSV'), msg('List the events in an .ics calendar file as a spreadsheet with titles, dates and places.'), ['ical', 'ics to excel', 'events', 'export calendar'], {
    opts: tableOpts(),
    run: (input, o) => objectsToCsv(readEvents(input), o),
    example: { in: 'BEGIN:VCALENDAR\nBEGIN:VEVENT\nDTSTART;VALUE=DATE:20260301\nSUMMARY:Launch\\, day one\nEND:VEVENT\nEND:VCALENDAR', out: 'title,start\n"Launch, day one",2026-03-01' },
  }),
  tool('csv-to-ics', 'data', msg('CSV to Calendar (ICS)'), msg('Turn a spreadsheet of events with title and start columns into an .ics file you can import.'), ['ical', 'excel to calendar', 'events', 'import calendar'], {
    opts: [delimiterIn()],
    run: async (input, o) => writeEvents(await readCsv(input, o)),
    example: { in: 'title,start,end\nStandup,2026-03-02 09:00,2026-03-02 09:15', match: /DTSTART:20260302T090000\r\nDTEND:20260302T091500\r\nSUMMARY:Standup/ },
  }),

  // ---- app translation files --------------------------------------------------
  toJsonTool('apple-strings-to-json', msg('Apple .strings to JSON'), msg('Convert an iOS or macOS Localizable.strings file into JSON.'), ['localizable', 'ios', 'localization', 'i18n', 'translation'], readAppleStrings,
    { in: '/* greeting */\n"hello" = "Hi \\"you\\"";', out: '{\n  "hello": "Hi \\"you\\""\n}' }),
  fromJsonTool('json-to-apple-strings', msg('JSON to Apple .strings'), msg('Convert a JSON object of text into an iOS or macOS Localizable.strings file.'), ['localizable', 'ios', 'localization', 'i18n', 'translation'], writeAppleStrings,
    { in: '{"hello":"Hi\\nthere"}', out: '"hello" = "Hi\\nthere";\n' }),
  toJsonTool('android-strings-to-json', msg('Android strings.xml to JSON'), msg('Convert Android string resources, including arrays and plurals, into JSON.'), ['strings.xml', 'android', 'localization', 'i18n', 'translation'], readAndroidStrings,
    { in: '<resources><string name="hi">Don\\\'t &amp; do</string><plurals name="n"><item quantity="one">%d file</item></plurals></resources>', out: '{\n  "hi": "Don\'t & do",\n  "n": {\n    "one": "%d file"\n  }\n}' }),
  fromJsonTool('json-to-android-strings', msg('JSON to Android strings.xml'), msg('Convert JSON into Android string resources with correct escaping, arrays and plurals.'), ['strings.xml', 'android', 'localization', 'i18n', 'translation'], writeAndroidStrings,
    { in: '{"hi":"Don\'t <stop>"}', match: /<string name="hi">Don\\'t &lt;stop&gt;<\/string>/ }),
  toJsonTool('po-to-json', msg('PO to JSON'), msg('Convert a gettext .po translation file into JSON, keeping contexts and plural forms.'), ['gettext', 'pot', 'localization', 'i18n', 'translation'], readPo,
    { in: 'msgid ""\nmsgstr "x: y\\n"\n\nmsgid "Hello"\nmsgstr "Bon"\n"jour"', out: '[\n  {\n    "id": "Hello",\n    "translation": "Bonjour"\n  }\n]' }),
  fromJsonTool('json-to-po', msg('JSON to PO'), msg('Make a gettext .po file from JSON translations.'), ['gettext', 'localization', 'i18n', 'translation'], writePo,
    { in: '{"Hello":"Bonjour"}', match: /msgid "Hello"\nmsgstr "Bonjour"/ }),
  tool('xcstrings-to-csv', 'data', msg('Xcode String Catalog to CSV'), msg('Turn a .xcstrings catalog into a spreadsheet with one column per language, to review translations.'), ['xcstrings', 'xcode', 'localization', 'i18n', 'translation', 'excel'], {
    opts: tableOpts(),
    run: (input, o) => {
      const table = readStringCatalog(input);
      return writeCsv(table, { delimiter: o.output, safe: o.safe });
    },
    example: { in: '{"sourceLanguage":"en","strings":{"Hi":{"localizations":{"fr":{"stringUnit":{"value":"Salut"}}}}}}', out: 'key,comment,en,fr\nHi,,Hi,Salut' },
  }),

  // ---- property lists --------------------------------------------------------
  toJsonTool('plist-to-json', msg('Plist to JSON'), msg('Convert an XML property list, such as Info.plist or entitlements, into JSON.'), ['property list', 'info.plist', 'apple', 'ios', 'xml'], readPlist,
    { in: '<plist version="1.0"><dict><key>Name</key><string>A &amp; B</string><key>On</key><true/><key>N</key><integer>3</integer></dict></plist>', out: '{\n  "Name": "A & B",\n  "On": true,\n  "N": 3\n}' }),
  fromJsonTool('json-to-plist', msg('JSON to Plist'), msg('Convert JSON into an Apple XML property list.'), ['property list', 'info.plist', 'apple', 'ios', 'xml'], writePlist,
    { in: '{"a":[1,"<x>"],"b":false}', match: /<array>\n\t\t<integer>1<\/integer>\n\t\t<string>&lt;x&gt;<\/string>[\s\S]*<false\/>/ }),

  // ---- developer text --------------------------------------------------------
  tool('apply-patch', 'text', msg('Apply Patch'), msg('Apply a unified diff to the original text, or undo it, and get the result.'), ['unified diff', 'patch file', 'git diff', 'revert'], {
    opts: [
      { id: 'patch', type: 'textarea', label: msg('Patch (unified diff)'), default: '' },
      bool('reverse', msg('Undo the patch')),
      { id: 'fuzz', type: 'int', label: msg('Lines of context that may differ'), default: 0, min: 0, max: 20 },
    ],
    run: async (input, o) => {
      if (!o.patch.trim()) throw new ToolError(t('Paste the patch in the options.'));
      const diff = await import('diff');
      let patches;
      // A patch pasted into a box often loses its last newline.
      try { patches = diff.parsePatch(`${o.patch.replace(/\r\n/g, '\n').replace(/\n+$/, '')}\n`); } catch (error) { throw new ToolError(t('The patch is not valid: {error}', { error: error.message.slice(0, 200) })); }
      if (patches.length !== 1 || !patches[0].hunks.length) throw new ToolError(t('The patch must change exactly one file.'));
      const patch = o.reverse ? diff.reversePatch(patches[0]) : patches[0];
      const result = diff.applyPatch(input, patch, { fuzzFactor: o.fuzz });
      if (result === false) throw new ToolError(t('The patch does not fit this text. Check that it is the original, or allow some context to differ.'));
      return result;
    },
    example: { in: 'one\ntwo\n', opts: { patch: '--- a\n+++ b\n@@ -1,2 +1,2 @@\n one\n-two\n+2\n' }, out: 'one\n2\n' },
  }),
  tool('front-matter-to-json', 'data', msg('Front Matter Reader'), msg('Read the YAML or TOML front matter of a Markdown file as JSON, or return the text without it.'), ['markdown metadata', 'yaml header', 'jekyll', 'hugo', 'static site'], {
    opts: [select('part', msg('Return'), [['data', msg('Front matter as JSON')], ['body', msg('Text without front matter')]])],
    run: async (input, o) => {
      const { data, body } = await readFrontMatter(input);
      return o.part === 'body' ? body : json(data);
    },
    example: { in: '---\ntitle: Hi\ntags: [a]\n---\n# Body\n', out: '{\n  "title": "Hi",\n  "tags": [\n    "a"\n  ]\n}' },
  }),
  tool('access-log-analyzer', 'web', msg('Access Log Analyzer'), msg('Summarize a web server access log: top pages, visitors, status codes, errors, referrers and bots.'), ['apache log', 'nginx log', 'log parser', 'traffic', '404', 'server logs'], {
    opts: [bool('queries', msg('Show query strings (they can contain private tokens)')), select('format', msg('Output'), [['report', msg('Readable report')], ['json', 'JSON']])],
    accept: '.log,.txt,text/plain',
    run: (input, o) => emit(analyzeLog(input, o), o.format),
    view: reportView,
    example: { in: '203.0.113.9 - - [01/Mar/2026:10:00:00 +0000] "GET /a?key=1 HTTP/1.1" 200 512 "-" "curl/8"\n203.0.113.9 - - [01/Mar/2026:10:00:01 +0000] "GET /b HTTP/1.1" 500 9 "-" "curl/8"', match: /Server errors: 1[\s\S]*1 × 500 \/b/ },
  }),
  tool('semver-sort', 'code', msg('Version Number Sorter'), msg('Sort and check semantic version numbers in the correct order, including pre-releases.'), ['semver', 'semantic versioning', 'compare versions', 'release tags'], {
    opts: [select('order', msg('Order'), [['asc', msg('Ascending')], ['desc', msg('Descending')]]), bool('unique', msg('Remove duplicates')), bool('stable', msg('Leave out pre-releases'))],
    run: (input, o) => sortVersions(input, o),
    example: { in: '1.10.0\n1.2.0\nv1.2.0-rc.2\n1.2.0-rc.10', out: 'v1.2.0-rc.2\n1.2.0-rc.10\n1.2.0\n1.10.0' },
  }),
  tool('email-list-to-csv', 'marketing', msg('Email List to CSV'), msg('Split a pasted list of “Name <address>” recipients into a CSV, removing duplicates and flagging bad ones.'), ['recipients', 'parse emails', 'mailing list', 'contacts', 'validate'], {
    opts: [bool('dedupe', msg('Remove duplicates'), true), ...tableOpts()],
    run: (input, o) => {
      let list = parseAddresses(input);
      if (o.dedupe) {
        const seen = new Set();
        list = list.filter((x) => !seen.has(x.email.toLowerCase()) && seen.add(x.email.toLowerCase()));
      }
      return writeCsv({ header: ['name', 'email', 'looks_valid'], rows: list.map((x) => [x.name, x.email, x.valid ? 'yes' : 'no']) }, { delimiter: o.output, safe: o.safe });
    },
    example: { in: '"Doe, Jane" <jane@example.com>, bob@example.com; JANE@example.com\nnope', out: 'name,email,looks_valid\n"Doe, Jane",jane@example.com,yes\n,bob@example.com,yes\n,nope,no' },
  }),
];
