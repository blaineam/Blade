// Every file conversion Blade offers, in one list. Each entry becomes a tool ("DOCX to HTML") and a line in
// the File Converter, so adding a conversion here is all it takes. The code lives in the sibling files and is
// loaded only when a conversion runs. Names of formats are never translated; the sentence around them is,
// by `node build/pairs.mjs` (i18n/<lang>/pairs.json).
import { msg } from '../../../core/i18n.js';

export const FORMATS = {
  jxl: { name: 'JPEG XL', ext: ['jxl'] }, qoi: { name: 'QOI', ext: ['qoi'] },
  doc: { name: 'DOC', ext: ['doc'] }, xlsx: { name: 'XLSX', ext: ['xlsx'] }, xls: { name: 'XLS', ext: ['xls'] }, '7z': { name: '7z', ext: ['7z'] }, rar: { name: 'RAR', ext: ['rar'] }, iso: { name: 'ISO', ext: ['iso'] }, cab: { name: 'CAB', ext: ['cab'] }, zip: { name: 'ZIP', ext: ['zip'] },
  docx: { name: 'DOCX', ext: ['docx'] }, odt: { name: 'ODT', ext: ['odt'] }, rtf: { name: 'RTF', ext: ['rtf'] }, epub: { name: 'EPUB', ext: ['epub'] },
  pptx: { name: 'PPTX', ext: ['pptx'] }, pdf: { name: 'PDF', ext: ['pdf'] }, html: { name: 'HTML', ext: ['html', 'htm'] }, md: { name: 'Markdown', ext: ['md', 'markdown'] },
  txt: { name: 'TXT', ext: ['txt'] }, heic: { name: 'HEIC', ext: ['heic', 'heif'] }, tiff: { name: 'TIFF', ext: ['tif', 'tiff'] }, psd: { name: 'PSD', ext: ['psd'] },
  png: { name: 'PNG', ext: ['png'] }, jpg: { name: 'JPG', ext: ['jpg', 'jpeg'] }, bmp: { name: 'BMP', ext: ['bmp'] }, image: { name: 'Image', ext: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'svg'] },
  ttf: { name: 'TTF', ext: ['ttf'] }, otf: { name: 'OTF', ext: ['otf'] }, woff: { name: 'WOFF', ext: ['woff'] }, eot: { name: 'EOT', ext: ['eot'] },
  stl: { name: 'STL', ext: ['stl'] }, obj: { name: 'OBJ', ext: ['obj'] }, ply: { name: 'PLY', ext: ['ply'] },
  gpx: { name: 'GPX', ext: ['gpx'] }, kml: { name: 'KML', ext: ['kml'] }, geojson: { name: 'GeoJSON', ext: ['geojson', 'json'] }, csv: { name: 'CSV', ext: ['csv'] }, json: { name: 'JSON', ext: ['json'] },
  msgpack: { name: 'MessagePack', ext: ['msgpack', 'mp'] }, cbor: { name: 'CBOR', ext: ['cbor'] }, bson: { name: 'BSON', ext: ['bson'] }, parquet: { name: 'Parquet', ext: ['parquet'] },
  srt: { name: 'SRT', ext: ['srt'] }, vtt: { name: 'WebVTT', ext: ['vtt'] }, ass: { name: 'ASS', ext: ['ass', 'ssa'] }, sbv: { name: 'SBV', ext: ['sbv'] }, lrc: { name: 'LRC', ext: ['lrc'] }, ttml: { name: 'TTML', ext: ['ttml', 'xml', 'dfxp'] },
};

const lazy = (file, name) => async (input, o, ctx) => (await import(`./${file}.js`))[name](input, o, ctx);
const lazyMade = (file, name, ...args) => async (input, o, ctx) => (await import(`./${file}.js`))[name](...args)(input, o, ctx);

const title = { id: 'title', type: 'text', label: msg('Title'), default: '', placeholder: '' };

/** [from, to, category, run, extra]. `extra.opts` are option definitions; `extra.tags` search words. */
export const CONVERSIONS = [
  // documents
  ['docx', 'html', 'files', lazy('docs', 'docxToHtml'), { opts: [{ id: 'images', type: 'bool', label: msg('Keep pictures'), default: true }] }],
  ['docx', 'md', 'files', lazy('docs', 'docxToMarkdown')],
  ['docx', 'txt', 'files', lazy('docs', 'docxToText')],
  ['html', 'docx', 'files', lazy('docs', 'htmlToDocx'), { tags: ['word'] }],
  ['md', 'docx', 'files', lazy('docs', 'markdownToDocx'), { tags: ['word'] }],
  ['txt', 'docx', 'files', lazy('docs', 'textToDocx'), { tags: ['word'] }],
  ['rtf', 'txt', 'files', lazy('docs', 'rtfToText')],
  ['rtf', 'html', 'files', lazy('docs', 'rtfToHtml')],
  ['rtf', 'md', 'files', lazy('docs', 'rtfToMarkdown')],
  ['odt', 'html', 'files', lazy('docs', 'odtToHtml'), { tags: ['libreoffice', 'openoffice'] }],
  ['odt', 'md', 'files', lazy('docs', 'odtToMarkdown'), { tags: ['libreoffice', 'openoffice'] }],
  ['odt', 'txt', 'files', lazy('docs', 'odtToText'), { tags: ['libreoffice', 'openoffice'] }],
  ['epub', 'html', 'files', lazy('docs', 'epubToHtml'), { tags: ['ebook'] }],
  ['epub', 'md', 'files', lazy('docs', 'epubToMarkdown'), { tags: ['ebook'] }],
  ['epub', 'txt', 'files', lazy('docs', 'epubToText'), { tags: ['ebook'] }],
  ['html', 'epub', 'files', lazy('docs', 'htmlToEpub'), { tags: ['ebook'], opts: [title] }],
  ['md', 'epub', 'files', lazy('docs', 'markdownToEpub'), { tags: ['ebook'], opts: [title] }],
  ['txt', 'epub', 'files', lazy('docs', 'textToEpub'), { tags: ['ebook'], opts: [title] }],
  ['pptx', 'txt', 'files', lazy('docs', 'pptxToText'), { tags: ['powerpoint', 'slides'] }],
  ['pdf', 'txt', 'files', lazy('pdf', 'pdfToText'), { opts: [{ id: 'pages', type: 'text', label: msg('Pages (for example 1-3, 5; empty for all)'), default: '' }, { id: 'markers', type: 'bool', label: msg('Mark where each page starts'), default: false }] }],
  ['pdf', 'png', 'image', lazyMade('pdf', 'pdfToImages', 'png'), { opts: 'pdfImages' }],
  ['pdf', 'jpg', 'image', lazyMade('pdf', 'pdfToImages', 'jpg'), { opts: 'pdfImages' }],
  // old Office files
  ['doc', 'txt', 'files', lazy('legacy', 'docToText'), { tags: ['word 97', 'word 2003', 'legacy'] }],
  ['doc', 'html', 'files', lazy('legacy', 'docToHtml'), { tags: ['word 97', 'word 2003', 'legacy'] }],
  ['doc', 'md', 'files', lazy('legacy', 'docToMarkdown'), { tags: ['word 97', 'word 2003', 'legacy'] }],
  ['doc', 'docx', 'files', lazy('legacy', 'docToDocx'), { tags: ['word 97', 'word 2003', 'legacy', 'upgrade'] }],
  ['xls', 'csv', 'data', lazy('legacy', 'xlsToCsv'), { tags: ['excel 97', 'excel 2003', 'legacy', 'spreadsheet'], opts: 'xlsOpts' }],
  ['xls', 'json', 'data', lazy('legacy', 'xlsToJson'), { tags: ['excel 97', 'excel 2003', 'legacy', 'spreadsheet'], opts: 'xlsJsonOpts' }],
  ['xls', 'xlsx', 'data', lazy('legacy', 'xlsToXlsx'), { tags: ['excel 97', 'excel 2003', 'legacy', 'upgrade', 'spreadsheet'] }],
  // archives
  ['7z', 'zip', 'files', lazyMade('archives', 'archiveToZip', '7z'), { tags: ['7-zip', 'sevenzip', 'extract', 'archive'], opts: 'archiveOpts' }],
  ['rar', 'zip', 'files', lazyMade('archives', 'archiveToZip', 'RAR'), { tags: ['winrar', 'extract', 'archive'], opts: 'archiveOpts' }],
  ['iso', 'zip', 'files', lazyMade('archives', 'archiveToZip', 'ISO'), { tags: ['disc image', 'extract', 'archive'], opts: 'archiveOpts' }],
  ['cab', 'zip', 'files', lazyMade('archives', 'archiveToZip', 'CAB'), { tags: ['cabinet', 'extract', 'archive'], opts: 'archiveOpts' }],
  // pictures
  ['heic', 'jpg', 'image', lazyMade('images', 'imageTo', 'heic', 'jpeg'), { tags: ['iphone', 'heif'], opts: 'jpegOpts' }],
  ['heic', 'png', 'image', lazyMade('images', 'imageTo', 'heic', 'png'), { tags: ['iphone', 'heif'] }],
  ['tiff', 'png', 'image', lazyMade('images', 'imageTo', 'tiff', 'png'), { tags: ['tif'] }],
  ['tiff', 'jpg', 'image', lazyMade('images', 'imageTo', 'tiff', 'jpeg'), { tags: ['tif'], opts: 'jpegOpts' }],
  ['psd', 'png', 'image', lazyMade('images', 'imageTo', 'psd', 'png'), { tags: ['photoshop'] }],
  ['psd', 'jpg', 'image', lazyMade('images', 'imageTo', 'psd', 'jpeg'), { tags: ['photoshop'], opts: 'jpegOpts' }],
  ['jxl', 'png', 'image', lazyMade('images', 'imageVia', 'png'), { tags: ['jpeg xl', 'jpegxl'] }],
  ['jxl', 'jpg', 'image', lazyMade('images', 'imageVia', 'jpeg'), { tags: ['jpeg xl', 'jpegxl'], opts: 'jpegOpts' }],
  ['png', 'jxl', 'image', lazyMade('images', 'imageVia', 'jxl'), { tags: ['jpeg xl', 'jpegxl'], opts: 'jxlOpts' }],
  ['jpg', 'jxl', 'image', lazyMade('images', 'imageVia', 'jxl'), { tags: ['jpeg xl', 'jpegxl'], opts: 'jxlOpts' }],
  ['qoi', 'png', 'image', lazyMade('images', 'imageVia', 'png')],
  ['png', 'qoi', 'image', lazyMade('images', 'imageVia', 'qoi')],
  ['image', 'bmp', 'image', lazy('images', 'anyImageToBmp'), { opts: [{ id: 'background', type: 'color', label: msg('Background color for transparent areas'), default: '#ffffff' }] }],
  // fonts
  ['ttf', 'woff', 'files', lazyMade('fonts', 'fontTo', 'woff'), { tags: ['webfont'] }],
  ['otf', 'woff', 'files', lazyMade('fonts', 'fontTo', 'woff'), { tags: ['webfont'] }],
  ['woff', 'ttf', 'files', lazyMade('fonts', 'fontTo', 'ttf')],
  ['eot', 'ttf', 'files', lazyMade('fonts', 'fontTo', 'ttf')],
  // 3D models
  ['stl', 'obj', 'files', lazyMade('models', 'modelTo', 'stl', 'obj'), { tags: ['3d print', 'mesh'] }],
  ['stl', 'ply', 'files', lazyMade('models', 'modelTo', 'stl', 'ply'), { tags: ['3d print', 'mesh'] }],
  ['obj', 'stl', 'files', lazyMade('models', 'modelTo', 'obj', 'stl'), { tags: ['3d print', 'mesh'], opts: 'stlOpts' }],
  ['obj', 'ply', 'files', lazyMade('models', 'modelTo', 'obj', 'ply'), { tags: ['mesh'] }],
  ['ply', 'stl', 'files', lazyMade('models', 'modelTo', 'ply', 'stl'), { tags: ['3d print', 'mesh'], opts: 'stlOpts' }],
  ['ply', 'obj', 'files', lazyMade('models', 'modelTo', 'ply', 'obj'), { tags: ['mesh'] }],
  // maps
  ['gpx', 'geojson', 'data', lazy('geo', 'gpxToGeoJson'), { tags: ['gps', 'track'] }],
  ['kml', 'geojson', 'data', lazy('geo', 'kmlToGeoJson'), { tags: ['google earth', 'map'] }],
  ['geojson', 'kml', 'data', lazy('geo', 'geoJsonToKml'), { tags: ['google earth', 'map'] }],
  ['geojson', 'gpx', 'data', lazy('geo', 'geoJsonToGpx'), { tags: ['gps'] }],
  ['gpx', 'kml', 'data', lazy('geo', 'gpxToKml'), { tags: ['gps', 'google earth'] }],
  ['kml', 'gpx', 'data', lazy('geo', 'kmlToGpx'), { tags: ['gps', 'google earth'] }],
  ['geojson', 'csv', 'data', lazy('geo', 'geoJsonToCsv'), { tags: ['points', 'latitude', 'longitude'] }],
  ['csv', 'geojson', 'data', lazy('geo', 'csvToGeoJson'), { tags: ['points', 'latitude', 'longitude'] }],
  // data
  ['msgpack', 'json', 'data', lazy('binary', 'msgpackToJson')],
  ['json', 'msgpack', 'data', lazy('binary', 'jsonToMsgpack')],
  ['cbor', 'json', 'data', lazy('binary', 'cborToJson')],
  ['json', 'cbor', 'data', lazy('binary', 'jsonToCbor')],
  ['bson', 'json', 'data', lazy('binary', 'bsonToJson'), { tags: ['mongodb'] }],
  ['json', 'bson', 'data', lazy('binary', 'jsonToBson'), { tags: ['mongodb'] }],
  ['parquet', 'json', 'data', lazy('binary', 'parquetToJson'), { tags: ['arrow', 'spark'] }],
  ['parquet', 'csv', 'data', lazy('binary', 'parquetToCsv'), { tags: ['arrow', 'spark'] }],
  // subtitles and lyrics
  ['srt', 'ass', 'text', lazyMade('subtitles', 'subtitleTo', 'srt', 'ass'), { tags: ['subtitles'] }],
  ['srt', 'sbv', 'text', lazyMade('subtitles', 'subtitleTo', 'srt', 'sbv'), { tags: ['subtitles', 'youtube'] }],
  ['srt', 'lrc', 'text', lazyMade('subtitles', 'subtitleTo', 'srt', 'lrc'), { tags: ['lyrics'] }],
  ['srt', 'ttml', 'text', lazyMade('subtitles', 'subtitleTo', 'srt', 'ttml'), { tags: ['subtitles', 'dfxp'] }],
  ['ass', 'srt', 'text', lazyMade('subtitles', 'subtitleTo', 'ass', 'srt'), { tags: ['subtitles', 'ssa'] }],
  ['ass', 'vtt', 'text', lazyMade('subtitles', 'subtitleTo', 'ass', 'vtt'), { tags: ['subtitles', 'ssa'] }],
  ['sbv', 'srt', 'text', lazyMade('subtitles', 'subtitleTo', 'sbv', 'srt'), { tags: ['subtitles', 'youtube'] }],
  ['sbv', 'vtt', 'text', lazyMade('subtitles', 'subtitleTo', 'sbv', 'vtt'), { tags: ['subtitles', 'youtube'] }],
  ['lrc', 'srt', 'text', lazyMade('subtitles', 'subtitleTo', 'lrc', 'srt'), { tags: ['lyrics'] }],
  ['lrc', 'vtt', 'text', lazyMade('subtitles', 'subtitleTo', 'lrc', 'vtt'), { tags: ['lyrics'] }],
  ['ttml', 'srt', 'text', lazyMade('subtitles', 'subtitleTo', 'ttml', 'srt'), { tags: ['subtitles', 'dfxp'] }],
  ['ttml', 'vtt', 'text', lazyMade('subtitles', 'subtitleTo', 'ttml', 'vtt'), { tags: ['subtitles', 'dfxp'] }],
  ['vtt', 'ass', 'text', lazyMade('subtitles', 'subtitleTo', 'vtt', 'ass'), { tags: ['subtitles'] }],
  ['vtt', 'sbv', 'text', lazyMade('subtitles', 'subtitleTo', 'vtt', 'sbv'), { tags: ['subtitles', 'youtube'] }],
  ['vtt', 'lrc', 'text', lazyMade('subtitles', 'subtitleTo', 'vtt', 'lrc'), { tags: ['lyrics'] }],
];

export const pairId = (from, to) => `${from}-to-${to}`;
export const pairName = (from, to) => `${FORMATS[from].name} to ${FORMATS[to].name}`;
export const pairDesc = (from, to) => `Convert ${FORMATS[from].name} to ${FORMATS[to].name} on your device. Nothing is uploaded.`;
export const acceptOf = (from) => FORMATS[from].ext.map((e) => `.${e}`).join(',');

// ---- conversions that other Blade tools already do, so the File Converter can offer them too ------------

const PICTURES = ['png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp', 'jxl', 'qoi'];
// Pairs that already have a page of their own are not listed a second time.
const covered = new Set(CONVERSIONS.map(([from, to]) => `${from}>${to}`));
const AUDIO = ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'oga', 'opus', 'flac', 'weba'];
const VIDEO = ['mp4', 'm4v', 'mov', 'webm', 'mkv'];
const LABELS = { jxl: 'JPEG XL', qoi: 'QOI', jpeg: 'JPG', jpg: 'JPG', webp: 'WebP', gif: 'GIF', avif: 'AVIF', svg: 'SVG', mp3: 'MP3', m4a: 'M4A', wav: 'WAV', ogg: 'Ogg', flac: 'FLAC', mp4: 'MP4', webm: 'WebM', mov: 'MOV', mkv: 'MKV',
  yaml: 'YAML', toml: 'TOML', xml: 'XML', tsv: 'TSV', ndjson: 'NDJSON', plist: 'plist', vcf: 'vCard', ics: 'iCalendar', xlsx: 'XLSX', csv: 'CSV', json: 'JSON', html: 'HTML', md: 'Markdown' };
export const labelOf = (ext) => LABELS[ext] || FORMATS[ext]?.name || ext.toUpperCase();
const text = (from, to, tool) => ({ from: [from], to, tool, toExt: to });

/** {from: [extensions], to: extension, tool: id of an existing tool, opts: forced options, toExt}. */
export const EXTRAS = [
  ...['png', 'jpg', 'webp', 'gif', 'avif', 'jxl', 'qoi'].map((to) => ({ from: PICTURES.filter((f) => f !== to && !(to === 'jpg' && f === 'jpeg') && !covered.has(`${f === 'jpeg' ? 'jpg' : f}>${to}`)), to, tool: 'image-convert', opts: { format: to === 'jpg' ? 'jpeg' : to }, toExt: to })),
  ...['png', 'jpg', 'webp'].map((to) => ({ from: ['svg'], to, tool: 'svg-to-png', opts: { format: to === 'jpg' ? 'jpeg' : to }, toExt: to })),
  ...['mp3', 'm4a', 'wav', 'ogg', 'flac'].map((to) => ({ from: [...AUDIO, ...VIDEO].filter((f) => f !== to), to, tool: 'audio-converter', opts: { format: to }, toExt: to })),
  ...['mp4', 'webm', 'mov', 'mkv'].map((to) => ({ from: VIDEO.filter((f) => f !== to), to, tool: 'video-converter', opts: { format: to }, toExt: to })),
  { from: VIDEO, to: 'gif', tool: 'video-to-gif', opts: { format: 'gif' }, toExt: 'gif' },
  text('csv', 'json', 'csv-to-json'), text('json', 'csv', 'json-to-csv'), text('json', 'yaml', 'json-to-yaml'), text('yaml', 'json', 'yaml-to-json'),
  text('json', 'xml', 'json-to-xml'), text('xml', 'json', 'xml-to-json'), text('json', 'toml', 'json-to-toml'), text('toml', 'json', 'toml-to-json'),
  text('yaml', 'toml', 'yaml-to-toml'), text('csv', 'tsv', 'csv-to-tsv'), text('tsv', 'csv', 'tsv-to-csv'), text('ndjson', 'json', 'ndjson-to-json'), text('json', 'ndjson', 'json-to-ndjson'),
  text('plist', 'json', 'plist-to-json'), text('vcf', 'csv', 'vcard-to-csv'), text('csv', 'vcf', 'csv-to-vcard'), text('ics', 'csv', 'ics-to-csv'), text('csv', 'ics', 'csv-to-ics'),
  text('md', 'html', 'markdown-to-html'), text('html', 'md', 'html-to-markdown'), text('srt', 'vtt', 'srt-to-vtt'), text('vtt', 'srt', 'vtt-to-srt'),
  text('csv', 'md', 'csv-to-markdown-table'), text('json', 'md', 'json-to-markdown-table'), text('csv', 'html', 'csv-to-html-table'), text('html', 'csv', 'html-table-to-csv'),
  { from: ['xlsx'], to: 'csv', tool: 'xlsx-to-csv', toExt: 'csv' },
];

/** Every offered conversion as {from: [ext], to, tool, opts, toExt, label}. */
export const allConversions = () => [
  ...CONVERSIONS.map(([from, to, , , extra]) => ({ from: FORMATS[from].ext, to, tool: pairId(from, to), toExt: to === 'md' ? 'md' : to, fromName: FORMATS[from].name, toName: FORMATS[to].name, extra })),
  ...EXTRAS.map((e) => ({ ...e, fromName: [...new Set(e.from.map(labelOf))].join(' / '), toName: labelOf(e.to) })),
];
