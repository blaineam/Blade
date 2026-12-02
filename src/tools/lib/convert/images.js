// Pictures Blade could not open before: HEIC/HEIF (iPhone photos), TIFF and Photoshop files, which are
// decoded to pixels here and then saved by the same image encoders as every other image tool. BMP is also
// written. All DOM-free except where the browser does the decoding.
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile } from '../../../core/values.js';
import { checkSize, stillAnim } from '../image/anim.js';
import { saveImage, baseName } from '../image/io.js';
import { check } from './util.js';

const OUT = { quality: 90, background: '#ffffff', animated: 'first', lossless: false };

async function heic(bytes) {
  const heif = await import('libheif-js/wasm-bundle');
  const lib = heif.default || heif;
  const decoder = new lib.HeifDecoder();
  let images;
  try { images = decoder.decode(bytes); } catch { throw new ToolError(t('This does not look like a valid {what} file.', { what: 'HEIC' })); }
  if (!images?.length) throw new ToolError(t('This does not look like a valid {what} file.', { what: 'HEIC' }));
  const image = images[0];
  const width = image.get_width();
  const height = image.get_height();
  checkSize(width, height);
  const target = { data: new Uint8ClampedArray(width * height * 4), width, height };
  await new Promise((resolve, reject) => { image.display(target, (result) => (result ? resolve() : reject(new ToolError(t('This picture could not be decoded.'))))); });
  return stillAnim(width, height, new Uint8Array(target.data.buffer), 'heic');
}

async function tiff(bytes) {
  const UTIF = (await import('utif2')).default || (await import('utif2'));
  let ifds;
  try { ifds = UTIF.decode(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)); } catch { ifds = []; }
  if (!ifds.length) throw new ToolError(t('This does not look like a valid {what} file.', { what: 'TIFF' }));
  const page = ifds[0];
  UTIF.decodeImage(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength), page);
  checkSize(page.width, page.height);
  return stillAnim(page.width, page.height, new Uint8Array(UTIF.toRGBA8(page)), 'tiff');
}

async function psd(bytes) {
  const m = await import('ag-psd');
  const lib = m.readPsd ? m : m.default;
  const { readPsd } = lib;
  // Outside a page (the tests) there is no canvas; flat pixel data is all that is needed here.
  if (typeof document === 'undefined') lib.initializeCanvas(() => ({ getContext: () => ({}) }), (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }));
  let doc;
  try { doc = readPsd(bytes, { skipLayerImageData: true, skipThumbnail: true, useImageData: true }); } catch (error) {
    if (typeof console !== 'undefined') console.error(error); throw new ToolError(t('This does not look like a valid {what} file.', { what: 'PSD' })); }
  const image = doc.imageData;
  if (!image) throw new ToolError(t('This Photoshop file has no flattened picture saved with it.'));
  checkSize(image.width, image.height);
  return stillAnim(image.width, image.height, new Uint8Array(image.data.buffer.slice(image.data.byteOffset, image.data.byteOffset + image.data.byteLength)), 'psd');
}

const DECODERS = { heic, tiff, psd };

export const imageTo = (kind, format) => async (file, o = {}, ctx) => {
  check(file);
  const anim = await DECODERS[kind](file.bytes);
  return saveImage({ name: `${baseName(file.name)}.x` }, anim, { ...OUT, ...o, format }, ctx);
};

/** An RGBA image as an uncompressed 32-bit BMP. */
export function encodeBmp(width, height, rgba, background = [255, 255, 255]) {
  const stride = width * 4;
  const bytes = new Uint8Array(54 + stride * height);
  const view = new DataView(bytes.buffer);
  bytes.set([0x42, 0x4D]);
  view.setUint32(2, bytes.length, true);
  view.setUint32(10, 54, true);
  view.setUint32(14, 40, true);
  view.setInt32(18, width, true);
  view.setInt32(22, height, true);
  view.setUint16(26, 1, true);
  view.setUint16(28, 32, true);
  view.setUint32(34, stride * height, true);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const from = (y * width + x) * 4;
      const to = 54 + (height - 1 - y) * stride + x * 4;
      const a = rgba[from + 3] / 255;
      bytes[to] = Math.round(rgba[from + 2] * a + background[2] * (1 - a));
      bytes[to + 1] = Math.round(rgba[from + 1] * a + background[1] * (1 - a));
      bytes[to + 2] = Math.round(rgba[from] * a + background[0] * (1 - a));
      bytes[to + 3] = 255;
    }
  }
  return bytes;
}

export async function anyImageToBmp(file, o, ctx) {
  const { loadImage } = await import('../image/io.js');
  check(file);
  const anim = await loadImage(file, ctx, { firstOnly: true });
  const hex = String(o?.background || '#ffffff').replace('#', '');
  const bg = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) || 0);
  return makeFile(`${baseName(file.name)}.bmp`, encodeBmp(anim.width, anim.height, anim.frames[0].data, bg), 'image/bmp');
}

/** Any picture Blade can read, saved as `format` by the same encoders as the image tools. */
export const imageVia = (format) => async (file, o = {}, ctx) => {
  const { loadImage } = await import('../image/io.js');
  check(file);
  const anim = await loadImage(file, ctx, { firstOnly: true });
  return saveImage(file, anim, { ...OUT, ...o, format }, ctx);
};
