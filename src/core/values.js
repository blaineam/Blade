// The values that move through a Blade: a string, a file ({name, type, bytes}), or a list of files.
import { t } from './i18n.js';

export class ToolError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ToolError';
  }
}

const encoder = new TextEncoder();

export const utf8 = (s) => encoder.encode(s);

/** Applies a removal until nothing changes, so a pattern cannot be rebuilt from the pieces left behind (<<b>b> and similar). */
export function removeAll(s, pattern, replacement = '') {
  let out = String(s);
  for (let i = 0; i < 100; i++) {
    const next = out.replace(pattern, replacement);
    if (next === out) return next;
    out = next;
  }
  return out;
}

export function makeFile(name, bytes, type) {
  if (typeof bytes === 'string') bytes = utf8(bytes);
  else if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  return { name, bytes, type: type || mimeFor(name) };
}

export const isFile = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && v.bytes instanceof Uint8Array;
export const isFileList = (v) => Array.isArray(v) && v.every(isFile);

const MIME = {
  txt: 'text/plain', md: 'text/markdown', html: 'text/html', css: 'text/css', js: 'text/javascript',
  json: 'application/json', xml: 'application/xml', csv: 'text/csv', yaml: 'application/yaml', yml: 'application/yaml',
  svg: 'image/svg+xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
  webp: 'image/webp', avif: 'image/avif', apng: 'image/apng', bmp: 'image/bmp', ico: 'image/x-icon',
  pdf: 'application/pdf', zip: 'application/zip', gz: 'application/gzip', mp4: 'video/mp4', webm: 'video/webm',
  wav: 'audio/wav', mp3: 'audio/mpeg', woff2: 'font/woff2', wasm: 'application/wasm',
};

export const extensionOf = (name) => (/\.([^./\\]+)$/.exec(name || '')?.[1] || '').toLowerCase();
export const mimeFor = (name) => MIME[extensionOf(name)] || 'application/octet-stream';
export const renameExt = (name, ext) => `${String(name || 'file').replace(/\.[^./\\]+$/, '')}.${ext}`;

export function isTextType(type) {
  return /^text\/|json|xml|yaml|javascript|toml|csv|svg/.test(type || '');
}

/** Decode strictly: binary data fed to a text tool is an error, not mojibake. */
export function fileToText(file) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(file.bytes);
  } catch {
    throw new ToolError(t('"{name}" is a binary file, and this step needs text.', { name: file.name }));
  }
}

export function toText(value) {
  if (typeof value === 'string') return value;
  if (isFile(value)) return fileToText(value);
  if (isFileList(value)) return value.map(fileToText).join('\n');
  return value == null ? '' : String(value);
}

export function toFile(value, name = 'input.txt') {
  if (isFile(value)) return value;
  return makeFile(name, utf8(toText(value)), 'text/plain');
}

export const toFiles = (value) => (isFileList(value) ? value : [toFile(value)]);

export function formatBytes(n) {
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let i = -1;
  do { n /= 1024; i++; } while (n >= 1024 && i < units.length - 1);
  return `${n.toFixed(n < 10 ? 2 : 1)} ${units[i]}`;
}
