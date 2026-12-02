// 7z, RAR, ISO, CAB and other archives, opened with libarchive (compiled to WebAssembly, running in a worker)
// and written out as ZIP, or unpacked. Archives are untrusted: sizes are checked before anything is
// unpacked, names can never climb out of their folder, and nothing is executed.
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile } from '../../../core/values.js';
import { safePath, uniqueName, LIMITS } from '../files/zip.js';
import { check, baseName } from './util.js';

const locked = () => new ToolError(t('This archive is password-protected, which is not supported.'));
const bad = (what) => new ToolError(t('This does not look like a valid {what} file.', { what }));

let initialised = false;
async function archiveClass(ctx) {
  if (typeof window === 'undefined') {
    // Node (the tests): the package's own worker setup. The specifier is a variable so the page build skips it.
    const node = 'libarchive.js/dist/libarchive-node.mjs';
    return (await import(node)).Archive;
  }
  const { Archive } = await import('libarchive.js');
  if (!initialised) {
    Archive.init({ workerUrl: ctx.asset('wasm/libarchive-worker.js') });
    initialised = true;
  }
  return Archive;
}

/** Opens an archive and returns its files: [{name, size, extract()}], plus a close() to stop the worker. */
async function openArchive(file, ctx, what) {
  check(file);
  const Archive = await archiveClass(ctx);
  let archive;
  try { archive = await Archive.open(new File([file.bytes], file.name)); } catch { throw bad(what); }
  const close = () => archive.close().catch(() => {});
  try {
    // The WebAssembly build of libarchive has no decryption, so protected archives are refused plainly.
    if (await archive.hasEncryptedData()) throw locked();
    const list = await archive.getFilesArray();
    const entries = list.map((e) => ({ name: safePath(`${e.path || ''}${e.file.name}`), size: e.file.size, extract: () => e.file.extract() }));
    if (!entries.length) throw new ToolError(t('There is nothing in this file to convert.'));
    if (entries.length > LIMITS.entries) throw new ToolError(t('This archive has too many files (the limit is {limit}).', { limit: LIMITS.entries }));
    const total = entries.reduce((n, e) => n + e.size, 0);
    if (total > LIMITS.total || (total > LIMITS.ratioFloor && total / Math.max(1, file.bytes.length) > LIMITS.ratio)) {
      throw new ToolError(t('This archive unpacks to far more data than is safe to open (a possible zip bomb).'));
    }
    return { entries, close };
  } catch (error) {
    close();
    throw error instanceof ToolError ? error : bad(what);
  }
}

async function unpack(file, o, ctx, what) {
  const { entries, close } = await openArchive(file, ctx, what);
  const used = new Set();
  const out = [];
  try {
    for (const [i, entry] of entries.entries()) {
      let data;
      try { data = new Uint8Array(await (await entry.extract()).arrayBuffer()); } catch (error) {
        throw /encrypt/i.test(String(error?.message || error)) ? locked() : new ToolError(t('A file could not be unpacked. The archive may be damaged.'));
      }
      const name = o.flatten ? entry.name.split('/').pop() : entry.name;
      out.push({ name: uniqueName(name, used), bytes: data });
      ctx?.progress?.((i + 1) / entries.length);
    }
  } finally { close(); }
  return out;
}

export const archiveToZip = (what) => async (file, o = {}, ctx) => {
  const files = await unpack(file, { ...o, flatten: false }, ctx, what);
  const { zipSync } = await import('fflate');
  const level = Math.min(9, Math.max(0, Number(o.level) || 6));
  const zipped = zipSync(Object.fromEntries(files.map((f) => [f.name, [f.bytes, { level }]])));
  return makeFile(`${baseName(file.name)}.zip`, zipped, 'application/zip');
};

export const extractArchive = async (file, o = {}, ctx) => {
  const files = await unpack(file, o, ctx, 'archive');
  return files.map((f) => makeFile(f.name, f.bytes));
};
