// File conversions between documents, pictures, fonts, 3D models, maps, data and subtitles. The list is
// src/tools/lib/convert/specs.js; each entry becomes a tool here. The code for each loads on first use.
import { msg } from '../core/i18n.js';
import { CONVERSIONS, FORMATS, pairId, pairName, pairDesc, acceptOf } from './lib/convert/specs.js';
import { ENCODINGS, convertEncoding } from './lib/convert/encoding.js';

const SHARED = {
  jpegOpts: [
    { id: 'quality', type: 'range', label: msg('Quality (JPEG)'), default: 90, min: 1, max: 100 },
    { id: 'background', type: 'color', label: msg('Background color for transparent areas'), default: '#ffffff' },
  ],
  jxlOpts: [
    { id: 'quality', type: 'range', label: msg('Quality (JPEG XL)'), default: 75, min: 1, max: 100 },
    { id: 'lossless', type: 'bool', label: msg('Lossless'), default: false },
  ],
  pdfImages: [
    { id: 'pages', type: 'text', label: msg('Pages (for example 1-3, 5; empty for all)'), default: '' },
    { id: 'dpi', type: 'select', label: msg('Resolution (dots per inch)'), default: '150', choices: ['72', '96', '150', '200', '300'] },
  ],
  xlsOpts: [
    { id: 'sheet', type: 'text', label: msg('Sheet name or number (blank for all)'), default: '' },
    { id: 'dates', type: 'bool', label: msg('Show dates as dates'), default: true },
  ],
  xlsJsonOpts: [
    { id: 'sheet', type: 'text', label: msg('Sheet name or number (blank for all)'), default: '' },
    { id: 'header', type: 'bool', label: msg('First row is a header'), default: true },
    { id: 'dates', type: 'bool', label: msg('Show dates as dates'), default: true },
  ],
  archiveOpts: [
    { id: 'level', type: 'range', label: msg('ZIP compression (0 to 9)'), default: 6, min: 0, max: 9 },
  ],
  stlOpts: [{ id: 'binary', type: 'bool', label: msg('Write a binary STL (smaller)'), default: true }],
};

const optionsOf = (opts) => (typeof opts === 'string' ? SHARED[opts] : (opts || []));

const tools = CONVERSIONS.map(([from, to, cat, run, extra = {}]) => ({
  id: pairId(from, to),
  name: pairName(from, to),
  desc: pairDesc(from, to),
  cat,
  in: 'file',
  accept: acceptOf(from),
  browser: true,
  live: false,
  tags: [FORMATS[from].name, FORMATS[to].name, 'convert', `${from} to ${to}`, ...(extra.tags || [])],
  opts: optionsOf(extra.opts),
  run,
}));

export default [
  ...tools,
  {
    id: 'extract-archive', name: msg('Extract 7z, RAR and Other Archives'), cat: 'files', in: 'file', browser: true, live: false,
    accept: '.7z,.rar,.iso,.cab,.zip,.tar,.tgz,.gz,.bz2,.xz,.cpio,.lha,.lzh',
    desc: msg('Unpack 7z, RAR, ISO, CAB, TAR, ZIP and more into separate files you can download, without uploading the archive.'),
    tags: ['7-zip', 'winrar', 'unzip', 'unrar', 'un7z', 'extract', 'decompress', 'open archive', 'iso', 'cab'],
    opts: [
      { id: 'flatten', type: 'bool', label: msg('Ignore folders (put every file side by side)'), default: false },
    ],
    run: async (file, o, ctx) => (await import('./lib/convert/archives.js')).extractArchive(file, o, ctx),
  },
  {
    id: 'file-converter', name: msg('File Converter'), cat: 'files', in: 'none', browser: true,
    desc: msg('Drop a file and see everything it can be converted to: documents, pictures, audio, video, fonts, 3D models, maps, data and subtitles.'),
    tags: ['convert', 'converter', 'any file', 'transform', 'change format', 'file format', 'heic', 'docx', 'pdf', 'mp4', 'mp3'],
    ui: async (root, ctx) => (await import('./lib/convert/hub.js')).hub(root, ctx),
  },
  {
    id: 'text-encoding-converter', name: msg('Text Encoding Converter'), cat: 'text', in: 'file', accept: '.txt,.csv,.tsv,.srt,.html,.xml,.json,.md,.log,text/*', browser: true, live: false,
    desc: msg('Fix garbled text by changing a file between UTF-8, UTF-16, Windows, Shift_JIS, GBK, Big5 and other encodings, and its line endings.'),
    tags: ['charset', 'mojibake', 'utf8', 'latin1', 'line endings', 'crlf', 'bom', 'shift jis', 'gbk'],
    opts: [
      { id: 'from', type: 'select', label: msg('Read the file as'), default: 'auto', choices: ENCODINGS.map(([v, l]) => [v, v === 'auto' ? msg('Auto-detect') : l]) },
      { id: 'to', type: 'select', label: msg('Write the file as'), default: 'utf-8', choices: ENCODINGS.slice(1) },
      { id: 'endings', type: 'select', label: msg('Line endings'), default: 'keep', choices: [['keep', msg('Keep them')], ['lf', 'LF (Mac, Linux)'], ['crlf', 'CRLF (Windows)'], ['cr', 'CR (old Mac)']] },
      { id: 'bom', type: 'bool', label: msg('Add a byte order mark (UTF-8 and UTF-16)'), default: false },
    ],
    run: (file, o) => convertEncoding(file, o),
  },
];
