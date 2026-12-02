// Web and desktop fonts: TTF, OTF, WOFF and EOT, converted with fonteditor-core.
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile } from '../../../core/values.js';
import { check, baseName } from './util.js';

const MIME = { ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', eot: 'application/vnd.ms-fontobject' };

async function fontLib() {
  const lib = await import('fonteditor-core');
  return (lib.default && !lib.Font ? lib.default : lib).Font;
}

const kindOf = (file) => {
  const b = file.bytes;
  const tag = String.fromCharCode(b[0], b[1], b[2], b[3]);
  if (tag === 'wOFF') return 'woff';
    if (tag === 'OTTO') return 'otf';
  if (b[0] === 0 && b[1] === 1 && b[2] === 0 && b[3] === 0) return 'ttf';
  if (tag === 'true') return 'ttf';
  if (/\.eot$/i.test(file.name)) return 'eot';
  return null;
};

const buffer = (bytes) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

// WOFF2 is left out on purpose: the only WebAssembly builds of its Brotli and font code create functions at
// run time, which the page's security rules (no eval) forbid.
export const fontTo = (target) => async (file) => {
  check(file);
  const from = kindOf(file);
  if (!from) throw new ToolError(t('This does not look like a valid {what} file.', { what: t('font') }));
  if (from === target) throw new ToolError(t('This file is already a {format} file.', { format: target.toUpperCase() }));
  const Font = await fontLib();
  let font;
  try { font = Font.create(buffer(file.bytes), { type: from, hinting: true, kerning: true }); } catch { throw new ToolError(t('This font could not be read.')); }
  let out;
  try { out = font.write({ type: target, hinting: true, kerning: true, toBuffer: true }); } catch {
    throw new ToolError(from === 'otf' && target === 'ttf' ? t('Converting OpenType (CFF) outlines to TrueType is not possible here. Try WOFF instead.') : t('This font could not be converted.'));
  }
  return makeFile(`${baseName(file.name)}.${target}`, out instanceof Uint8Array ? out : new Uint8Array(out), MIME[target]);
};
