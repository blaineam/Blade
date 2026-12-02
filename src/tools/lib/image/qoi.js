// QOI, "the Quite OK Image format": a lossless picture format simple enough to read and write in a page
// of code (https://qoiformat.org/qoi-specification.pdf). Pure JavaScript, no WebAssembly.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { checkSize } from './anim.js';

const HEADER = 14;
const END = [0, 0, 0, 0, 0, 0, 0, 1];

/** @returns {{width: number, height: number, data: Uint8Array}} RGBA pixels. */
export function decodeQoi(bytes) {
  const bad = () => new ToolError(t('This QOI file is damaged or not a QOI.'));
  if (bytes.length < HEADER + END.length || String.fromCharCode(bytes[0], bytes[1], bytes[2], bytes[3]) !== 'qoif') throw bad();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const width = view.getUint32(4);
  const height = view.getUint32(8);
  checkSize(width, height);
  const out = new Uint8Array(width * height * 4);
  const index = new Uint8Array(64 * 4);
  let r = 0; let g = 0; let b = 0; let a = 255;
  let p = HEADER;
  const limit = bytes.length - END.length;
  for (let px = 0, run = 0; px < width * height; px++) {
    if (run > 0) run--;
    else if (p < limit) {
      const b1 = bytes[p++];
      if (b1 === 0xfe) { r = bytes[p++]; g = bytes[p++]; b = bytes[p++]; } else if (b1 === 0xff) { r = bytes[p++]; g = bytes[p++]; b = bytes[p++]; a = bytes[p++]; } else if ((b1 & 0xc0) === 0x00) { [r, g, b, a] = [index[b1 * 4], index[b1 * 4 + 1], index[b1 * 4 + 2], index[b1 * 4 + 3]]; } else if ((b1 & 0xc0) === 0x40) {
        r = (r + ((b1 >> 4) & 3) - 2) & 255; g = (g + ((b1 >> 2) & 3) - 2) & 255; b = (b + (b1 & 3) - 2) & 255;
      } else if ((b1 & 0xc0) === 0x80) {
        const b2 = bytes[p++];
        const dg = (b1 & 0x3f) - 32;
        r = (r + dg - 8 + ((b2 >> 4) & 15)) & 255; g = (g + dg) & 255; b = (b + dg - 8 + (b2 & 15)) & 255;
      } else run = b1 & 0x3f;
      const h = ((r * 3 + g * 5 + b * 7 + a * 11) % 64) * 4;
      index[h] = r; index[h + 1] = g; index[h + 2] = b; index[h + 3] = a;
    } else throw bad();
    out[px * 4] = r; out[px * 4 + 1] = g; out[px * 4 + 2] = b; out[px * 4 + 3] = a;
  }
  return { width, height, data: out };
}

/** RGBA pixels as a QOI file (always with an alpha channel). */
export function encodeQoi({ width, height, data }) {
  const out = new Uint8Array(HEADER + width * height * 5 + END.length);
  out.set([0x71, 0x6f, 0x69, 0x66]);
  const view = new DataView(out.buffer);
  view.setUint32(4, width); view.setUint32(8, height);
  out[12] = 4; out[13] = 0;
  const index = new Uint8Array(64 * 4);
  let p = HEADER;
  let pr = 0; let pg = 0; let pb = 0; let pa = 255;
  let run = 0;
  const total = width * height;
  for (let px = 0; px < total; px++) {
    const r = data[px * 4]; const g = data[px * 4 + 1]; const b = data[px * 4 + 2]; const a = data[px * 4 + 3];
    if (r === pr && g === pg && b === pb && a === pa) {
      if (++run === 62 || px === total - 1) { out[p++] = 0xc0 | (run - 1); run = 0; }
      continue;
    }
    if (run > 0) { out[p++] = 0xc0 | (run - 1); run = 0; }
    const h = ((r * 3 + g * 5 + b * 7 + a * 11) % 64) * 4;
    if (index[h] === r && index[h + 1] === g && index[h + 2] === b && index[h + 3] === a) out[p++] = h / 4;
    else {
      index[h] = r; index[h + 1] = g; index[h + 2] = b; index[h + 3] = a;
      if (a === pa) {
        const dr = ((r - pr + 128) & 255) - 128; const dg = ((g - pg + 128) & 255) - 128; const db = ((b - pb + 128) & 255) - 128;
        const dgr = dr - dg; const dgb = db - dg;
        if (dr >= -2 && dr <= 1 && dg >= -2 && dg <= 1 && db >= -2 && db <= 1) out[p++] = 0x40 | ((dr + 2) << 4) | ((dg + 2) << 2) | (db + 2);
        else if (dg >= -32 && dg <= 31 && dgr >= -8 && dgr <= 7 && dgb >= -8 && dgb <= 7) { out[p++] = 0x80 | (dg + 32); out[p++] = ((dgr + 8) << 4) | (dgb + 8); } else { out[p++] = 0xfe; out[p++] = r; out[p++] = g; out[p++] = b; }
      } else { out[p++] = 0xff; out[p++] = r; out[p++] = g; out[p++] = b; out[p++] = a; }
    }
    pr = r; pg = g; pb = b; pa = a;
  }
  out.set(END, p);
  return out.slice(0, p + END.length);
}
