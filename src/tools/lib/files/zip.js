// ZIP and TAR reading with limits. Archives are untrusted: sizes are checked before anything is
// unpacked, every file is unpacked into a buffer of its declared size, and names can never climb
// out of the folder they are unpacked into. DOM-free.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { crc32 } from '../image/png.js';

export const LIMITS = { entries: 5000, total: 512 * 1024 * 1024, ratio: 200, ratioFloor: 64 * 1024 * 1024 };

const damaged = () => new ToolError(t('This archive is damaged or not supported.'));

/** A relative path with no drive letters, leading slashes, "." or ".." parts, or control characters. */
export function safePath(name) {
  const parts = String(name).replace(/\\/g, '/').split('/')
    .map((p) => p.replace(/[\u0000-\u001f\u007f‪-‮⁦-⁩]/g, '').replace(/^[a-z]:/i, '').trim())
    .filter((p) => p && !/^\.+$/.test(p));
  return parts.map((p) => p.slice(0, 200)).join('/').slice(0, 600) || 'file';
}

/** Adds -2, -3… until the name is unused. */
export function uniqueName(name, used) {
  let candidate = name;
  for (let n = 2; used.has(candidate.toLowerCase()); n++) candidate = name.replace(/(\.[^./]*)?$/, `-${n}$1`);
  used.add(candidate.toLowerCase());
  return candidate;
}

function decodeName(bytes) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('latin1').decode(bytes); }
}

const dosDate = (time, date) => {
  if (!date) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${1980 + (date >> 9)}-${p((date >> 5) & 15)}-${p(date & 31)} ${p(time >> 11)}:${p((time >> 5) & 63)}`;
};

/** The central directory: [{name, size, compressed, method, crc, offset, date, encrypted, directory}]. */
export function readZip(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let p = bytes.length - 22; p >= 0 && p >= bytes.length - 22 - 65535; p--) {
    if (view.getUint32(p, true) === 0x06054b50) { end = p; break; }
  }
  if (end < 0) throw damaged();
  try {
    const u64 = (p) => Number(view.getBigUint64(p, true));
    let count = view.getUint16(end + 10, true);
    let at = view.getUint32(end + 16, true);
    let directorySize = view.getUint32(end + 12, true);
    let directoryEnd = end;
    if (end >= 20 && view.getUint32(end - 20, true) === 0x07064b50) {
      const record = u64(end - 12);
      if (view.getUint32(record, true) === 0x06064b50) {
        count = u64(record + 32);
        directorySize = u64(record + 40);
        at = u64(record + 48);
        directoryEnd = record;
      }
    }
    // Data placed before the archive (self-extracting files) shifts every offset.
    const shift = Math.max(0, directoryEnd - directorySize - at);
    at += shift;
    if (count > 100_000) throw new ToolError(t('This archive has too many files (the limit is {limit}).', { limit: LIMITS.entries }));
    const entries = [];
    for (let i = 0; i < count; i++) {
      if (view.getUint32(at, true) !== 0x02014b50) throw damaged();
      const flags = view.getUint16(at + 8, true);
      const entry = {
        method: view.getUint16(at + 10, true),
        date: dosDate(view.getUint16(at + 12, true), view.getUint16(at + 14, true)),
        crc: view.getUint32(at + 16, true),
        compressed: view.getUint32(at + 20, true),
        size: view.getUint32(at + 24, true),
        offset: view.getUint32(at + 42, true),
        encrypted: !!(flags & 1),
      };
      const nameLength = view.getUint16(at + 28, true);
      const extraLength = view.getUint16(at + 30, true);
      const commentLength = view.getUint16(at + 32, true);
      entry.name = decodeName(bytes.subarray(at + 46, at + 46 + nameLength));
      let x = at + 46 + nameLength;
      const stop = x + extraLength;
      while (x + 4 <= stop) {
        const id = view.getUint16(x, true);
        const length = view.getUint16(x + 2, true);
        if (id === 1) {
          let y = x + 4;
          for (const key of ['size', 'compressed', 'offset']) {
            if (entry[key] === 0xffffffff) { entry[key] = u64(y); y += 8; }
          }
        }
        x += 4 + length;
      }
      entry.offset += shift;
      entry.directory = /[/\\]$/.test(entry.name);
      entries.push(entry);
      at += 46 + nameLength + extraLength + commentLength;
    }
    return entries;
  } catch (error) {
    throw error instanceof ToolError ? error : damaged();
  }
}

export function checkArchive(entries, archiveBytes) {
  if (entries.length > LIMITS.entries) throw new ToolError(t('This archive has too many files (the limit is {limit}).', { limit: LIMITS.entries }));
  const total = entries.reduce((n, e) => n + e.size, 0);
  if (total > LIMITS.total || (total > LIMITS.ratioFloor && total / Math.max(1, archiveBytes) > LIMITS.ratio)) {
    throw new ToolError(t('This archive unpacks to far more data than is safe to open (a possible zip bomb).'));
  }
}

export async function unzipEntry(bytes, entry) {
  if (entry.encrypted) throw new ToolError(t('"{name}" is password-protected, which is not supported.', { name: entry.name }));
  const { inflateSync } = await import('fflate');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const p = entry.offset;
  if (p + 30 > bytes.length || view.getUint32(p, true) !== 0x04034b50) throw damaged();
  const start = p + 30 + view.getUint16(p + 26, true) + view.getUint16(p + 28, true);
  if (start + entry.compressed > bytes.length) throw damaged();
  const packed = bytes.subarray(start, start + entry.compressed);
  let data;
  if (entry.method === 0) data = packed.slice();
  else if (entry.method === 8) {
    try { data = inflateSync(packed, { out: new Uint8Array(entry.size) }); } catch { throw damaged(); }
  } else throw new ToolError(t('"{name}" uses a compression method that is not supported.', { name: entry.name }));
  if (data.length !== entry.size || crc32(data) !== entry.crc) throw damaged();
  return data;
}

/** [{name, bytes}] for the regular files in a TAR archive. */
export function readTar(bytes) {
  const text = (from, length) => {
    const part = bytes.subarray(from, from + length);
    const zero = part.indexOf(0);
    return decodeName(zero < 0 ? part : part.subarray(0, zero));
  };
  const files = [];
  let longName = '';
  let p = 0;
  while (p + 512 <= bytes.length) {
    if (bytes[p] === 0) break;
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : bytes[p + i];
    if (parseInt(text(p + 148, 8).trim(), 8) !== sum) throw damaged();
    const size = parseInt(text(p + 124, 12).trim() || '0', 8);
    const type = String.fromCharCode(bytes[p + 156] || 48);
    if (!Number.isFinite(size) || size < 0 || p + 512 + size > bytes.length) throw damaged();
    const body = bytes.subarray(p + 512, p + 512 + size);
    if (type === 'L') longName = text(p + 512, size);
    else if (type === 'x') {
      const path = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(new TextDecoder().decode(body));
      if (path) longName = path[1];
    } else if (type !== 'g') {
      const prefix = text(p + 257, 5) === 'ustar' ? text(p + 345, 155) : '';
      // Links and device nodes are skipped: only ordinary files come out.
      if (type === '0' || type === '7') {
        files.push({ name: longName || (prefix ? `${prefix}/${text(p, 100)}` : text(p, 100)), bytes: body.slice() });
        if (files.length > LIMITS.entries) throw new ToolError(t('This archive has too many files (the limit is {limit}).', { limit: LIMITS.entries }));
      }
      longName = '';
    }
    p += 512 + Math.ceil(size / 512) * 512;
  }
  return files;
}

/** Unpacks gzip, zlib or raw deflate, stopping as soon as the output grows past the limit. */
export async function inflateStream(bytes, format, limit = LIMITS.total) {
  const fflate = await import('fflate');
  const Stream = { gzip: fflate.Gunzip, zlib: fflate.Unzlib, raw: fflate.Inflate }[format];
  const chunks = [];
  let total = 0;
  let finished = false;
  try {
    const stream = new Stream((chunk, final) => {
      total += chunk.length;
      if (total > limit) throw new ToolError(t('The data unpacks to more than {limit} MB, which is too much to open here.', { limit: Math.round(limit / 1048576) }));
      chunks.push(chunk.slice());
      if (final) finished = true;
    });
    // Small slices keep each burst of output small even for hostile input.
    for (let p = 0; p < bytes.length || p === 0; p += 16384) stream.push(bytes.subarray(p, p + 16384), p + 16384 >= bytes.length);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(t('The compressed data is damaged or in another format.'));
  }
  if (!finished) throw new ToolError(t('The compressed data is damaged or in another format.'));
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
