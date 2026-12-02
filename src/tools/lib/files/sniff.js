// What is this file? Decided from its first bytes, never from its name alone. DOM-free.
import { msg } from '../../../core/i18n.js';

const ascii = (b, from, text) => [...text].every((c, i) => b[from + i] === c.charCodeAt(0));
const starts = (b, ...bytes) => bytes.every((v, i) => b[i] === v);

const RULES = [
  [(b) => starts(b, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a), 'png', 'image/png', 'PNG'],
  [(b) => starts(b, 0xff, 0xd8, 0xff), 'jpg', 'image/jpeg', 'JPEG'],
  [(b) => ascii(b, 0, 'GIF87a') || ascii(b, 0, 'GIF89a'), 'gif', 'image/gif', 'GIF'],
  [(b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WEBP'), 'webp', 'image/webp', 'WebP'],
  [(b) => starts(b, 0xff, 0x0a) || starts(b, 0, 0, 0, 0x0c, 0x4a, 0x58, 0x4c, 0x20, 0x0d, 0x0a, 0x87, 0x0a), 'jxl', 'image/jxl', 'JPEG XL'],
  [(b) => ascii(b, 0, 'qoif'), 'qoi', 'image/qoi', 'QOI'],
  [(b) => ascii(b, 4, 'ftypavif') || ascii(b, 4, 'ftypavis'), 'avif', 'image/avif', 'AVIF'],
  [(b) => ascii(b, 4, 'ftyphei') || ascii(b, 4, 'ftypmif1'), 'heic', 'image/heic', 'HEIC'],
  [(b) => ascii(b, 4, 'ftypqt  '), 'mov', 'video/quicktime', 'QuickTime'],
  [(b) => ascii(b, 4, 'ftypM4A'), 'm4a', 'audio/mp4', 'M4A'],
  [(b) => ascii(b, 4, 'ftyp'), 'mp4', 'video/mp4', 'MP4'],
  [(b) => ascii(b, 0, 'BM') && b[6] === 0 && b[7] === 0, 'bmp', 'image/bmp', 'BMP'],
  [(b) => starts(b, 0x49, 0x49, 0x2a, 0) || starts(b, 0x4d, 0x4d, 0, 0x2a), 'tiff', 'image/tiff', 'TIFF'],
  [(b) => starts(b, 0, 0, 1, 0) && b[4] > 0, 'ico', 'image/x-icon', 'ICO'],
  [(b) => ascii(b, 0, '8BPS'), 'psd', 'image/vnd.adobe.photoshop', 'PSD'],
  [(b) => ascii(b, 0, '%PDF-'), 'pdf', 'application/pdf', 'PDF'],
  [(b) => starts(b, 0x50, 0x4b, 3, 4) || starts(b, 0x50, 0x4b, 5, 6), 'zip', 'application/zip', 'ZIP'],
  [(b) => starts(b, 0x1f, 0x8b, 8), 'gz', 'application/gzip', 'gzip'],
  [(b) => ascii(b, 0, 'BZh'), 'bz2', 'application/x-bzip2', 'bzip2'],
  [(b) => starts(b, 0xfd, 0x37, 0x7a, 0x58, 0x5a, 0), 'xz', 'application/x-xz', 'XZ'],
  [(b) => starts(b, 0x28, 0xb5, 0x2f, 0xfd), 'zst', 'application/zstd', 'Zstandard'],
  [(b) => starts(b, 0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c), '7z', 'application/x-7z-compressed', '7-Zip'],
  [(b) => ascii(b, 0, 'Rar!'), 'rar', 'application/vnd.rar', 'RAR'],
  [(b) => ascii(b, 257, 'ustar'), 'tar', 'application/x-tar', 'TAR'],
  [(b) => starts(b, 0x1a, 0x45, 0xdf, 0xa3), 'webm', 'video/webm', 'WebM / Matroska'],
  [(b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'WAVE'), 'wav', 'audio/wav', 'WAV'],
  [(b) => ascii(b, 0, 'RIFF') && ascii(b, 8, 'AVI '), 'avi', 'video/x-msvideo', 'AVI'],
  [(b) => ascii(b, 0, 'ID3') || (b[0] === 0xff && (b[1] & 0xe6) === 0xe2), 'mp3', 'audio/mpeg', 'MP3'],
  [(b) => ascii(b, 0, 'OggS'), 'ogg', 'audio/ogg', 'Ogg'],
  [(b) => ascii(b, 0, 'fLaC'), 'flac', 'audio/flac', 'FLAC'],
  [(b) => starts(b, 0, 0x61, 0x73, 0x6d), 'wasm', 'application/wasm', 'WebAssembly'],
  [(b) => ascii(b, 0, 'SQLite format 3'), 'sqlite', 'application/vnd.sqlite3', 'SQLite'],
  [(b) => ascii(b, 0, 'wOFF'), 'woff', 'font/woff', 'WOFF'],
  [(b) => ascii(b, 0, 'wOF2'), 'woff2', 'font/woff2', 'WOFF2'],
  [(b) => ascii(b, 0, 'OTTO'), 'otf', 'font/otf', 'OpenType'],
  [(b) => starts(b, 0, 1, 0, 0, 0), 'ttf', 'font/ttf', 'TrueType'],
  [(b) => starts(b, 0x7f, 0x45, 0x4c, 0x46), 'elf', 'application/x-elf', 'ELF'],
  [(b) => starts(b, 0xcf, 0xfa, 0xed, 0xfe) || starts(b, 0xca, 0xfe, 0xba, 0xbe), 'macho', 'application/x-mach-binary', msg('Mach-O / Java class')],
  [(b) => ascii(b, 0, 'MZ'), 'exe', 'application/vnd.microsoft.portable-executable', msg('Windows executable')],
  [(b) => starts(b, 0xd0, 0xcf, 0x11, 0xe0), 'doc', 'application/x-ole-storage', msg('Microsoft Office (legacy)')],
  [(b) => ascii(b, 0, '{\\rtf'), 'rtf', 'application/rtf', 'RTF'],
];

const ZIP_KINDS = [
  ['word/', 'docx', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'Word (DOCX)'],
  ['xl/', 'xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Excel (XLSX)'],
  ['ppt/', 'pptx', 'application/vnd.openxmlformats-officedocument.presentationml.presentation', 'PowerPoint (PPTX)'],
  ['mimetypeapplication/epub+zip', 'epub', 'application/epub+zip', 'EPUB'],
  ['AndroidManifest.xml', 'apk', 'application/vnd.android.package-archive', 'APK'],
  ['META-INF/MANIFEST.MF', 'jar', 'application/java-archive', 'JAR'],
];

export function looksLikeText(bytes) {
  const sample = bytes.subarray(0, 8192);
  if (sample.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(sample, { stream: sample.length < bytes.length });
    return true;
  } catch { return false; }
}

/** {ext, mime, label} or null when the bytes are not recognised. */
export function sniff(bytes) {
  const hit = RULES.find(([test]) => test(bytes));
  if (hit) {
    const [, ext, mime, label] = hit;
    if (ext === 'zip') {
      const head = String.fromCharCode(...bytes.subarray(0, 4096));
      const kind = ZIP_KINDS.find(([marker]) => head.includes(marker));
      if (kind) return { ext: kind[1], mime: kind[2], label: kind[3] };
    }
    return { ext, mime, label };
  }
  if (!bytes.length || !looksLikeText(bytes)) return null;
  const head = new TextDecoder().decode(bytes.subarray(0, 262144)).replace(/^﻿/, '').trimStart();
  const root = head.replace(/^(\s*(<\?[\s\S]*?\?>|<!--[\s\S]*?-->|<!DOCTYPE[^>[]*(\[[\s\S]*?\])?>))*\s*/i, '');
  if (/^<svg[\s/>]/i.test(root)) return { ext: 'svg', mime: 'image/svg+xml', label: 'SVG' };
  if (/^<(!doctype html|html)/i.test(head)) return { ext: 'html', mime: 'text/html', label: 'HTML' };
  if (/^<\?xml/.test(head)) return { ext: 'xml', mime: 'application/xml', label: 'XML' };
  if (/^[[{]/.test(head)) return { ext: 'json', mime: 'application/json', label: 'JSON' };
  return { ext: 'txt', mime: 'text/plain', label: msg('Text') };
}
