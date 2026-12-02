// The wasm codecs, loaded on first use. Single-threaded builds only: the host cannot send the
// headers that shared memory needs. Listed in src/tools/image.assets.json.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';

const provided = {};
const ready = {};

/** Tests hand in compiled modules instead of fetching them. */
export function provideWasm(name, module) { provided[name] = module; }

async function wasmModule(ctx, name) {
  if (provided[name]) return provided[name];
  let response;
  try { response = await fetch(ctx.asset(`wasm/${name}`)); } catch { response = null; }
  if (!response?.ok) throw new ToolError(t('Could not load the image codec. Check your connection once, then it works offline.'));
  return WebAssembly.compile(await response.arrayBuffer());
}

function once(key, build) {
  ready[key] ||= build().catch((error) => { delete ready[key]; throw error; });
  return ready[key];
}

// The smallest module that uses a SIMD instruction: valid only where SIMD works.
const simdSupported = () => WebAssembly.validate(Uint8Array.from([0, 97, 115, 109, 1, 0, 0, 0, 1, 5, 1, 96, 0, 1, 123, 3, 2, 1, 0, 10, 10, 1, 8, 0, 65, 0, 253, 15, 253, 98, 11]));

async function emscripten(ctx, factory, name) {
  const { initEmscriptenModule } = await import('@jsquash/webp/utils.js');
  return { codec: await initEmscriptenModule(factory, await wasmModule(ctx, name)) };
}

const webpEncoder = (ctx) => once('webp-enc', async () => {
  const simd = simdSupported();
  const glue = simd
    ? await import('@jsquash/webp/codec/enc/webp_enc_simd.js')
    : await import('@jsquash/webp/codec/enc/webp_enc.js');
  return emscripten(ctx, glue.default, simd ? 'webp_enc_simd.wasm' : 'webp_enc.wasm');
});

const webpDecoder = (ctx) => once('webp-dec', async () =>
  emscripten(ctx, (await import('@jsquash/webp/codec/dec/webp_dec.js')).default, 'webp_dec.wasm'));

const jpegEncoder = (ctx) => once('jpeg-enc', async () =>
  emscripten(ctx, (await import('@jsquash/jpeg/codec/enc/mozjpeg_enc.js')).default, 'mozjpeg_enc.wasm'));

const avifEncoder = (ctx) => once('avif-enc', async () =>
  emscripten(ctx, (await import('@jsquash/avif/codec/enc/avif_enc.js')).default, 'avif_enc.wasm'));

const jxlEncoder = (ctx) => once('jxl-enc', async () =>
  emscripten(ctx, (await import('@jsquash/jxl/codec/enc/jxl_enc.js')).default, 'jxl_enc.wasm'));

const jxlDecoder = (ctx) => once('jxl-dec', async () =>
  emscripten(ctx, (await import('@jsquash/jxl/codec/dec/jxl_dec.js')).default, 'jxl_dec.wasm'));

const oxipng = (ctx) => once('oxipng', async () => {
  const glue = await import('@jsquash/oxipng/codec/pkg/squoosh_oxipng.js');
  await glue.default(await wasmModule(ctx, 'oxipng.wasm'));
  return glue;
});

const failed = () => new ToolError(t('The image could not be encoded. It may be too large for this device.'));

function run(fn) {
  try {
    const result = fn();
    if (!result) throw failed();
    return new Uint8Array(result);
  } catch (error) {
    throw error instanceof ToolError ? error : failed();
  }
}

export async function encodeWebpStill({ data, width, height }, { quality = 80, lossless = false, method = 4 } = {}, ctx) {
  const { codec } = await webpEncoder(ctx);
  const { defaultOptions } = await import('@jsquash/webp/meta.js');
  // For lossless output, "quality" is the effort spent; exact keeps no hidden pixels.
  const options = { ...defaultOptions, method, lossless: lossless ? 1 : 0, quality: lossless ? 75 : quality, exact: 0 };
  return run(() => codec.encode(data, width, height, options));
}

export async function decodeWebpStill(bytes, ctx) {
  const { codec } = await webpDecoder(ctx);
  let image;
  try { image = codec.decode(bytes); } catch { image = null; }
  if (!image) throw new ToolError(t('This WebP file is damaged or not a WebP.'));
  return { data: new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength).slice(), width: image.width, height: image.height };
}

export async function encodeJpeg({ data, width, height }, { quality = 85 } = {}, ctx) {
  const { codec } = await jpegEncoder(ctx);
  const { defaultOptions } = await import('@jsquash/jpeg/meta.js');
  return run(() => codec.encode(data, width, height, { ...defaultOptions, quality }));
}

export async function encodeAvif({ data, width, height }, { quality = 60, lossless = false, speed = 7 } = {}, ctx) {
  const { codec } = await avifEncoder(ctx);
  const { defaultOptions } = await import('@jsquash/avif/meta.js');
  const options = { ...defaultOptions, quality, speed };
  if (lossless) Object.assign(options, { quality: 100, qualityAlpha: -1, subsample: 3 });
  return run(() => codec.encode(data, width, height, options));
}

export async function encodeJxl({ data, width, height }, { quality = 75, lossless = false, effort = 5 } = {}, ctx) {
  const { codec } = await jxlEncoder(ctx);
  const { defaultOptions } = await import('@jsquash/jxl/meta.js');
  const options = { ...defaultOptions, effort, quality: lossless ? 100 : quality, lossless, lossyModular: false, lossyPalette: false };
  return run(() => codec.encode(data, width, height, options)?.buffer);
}

export async function decodeJxl(bytes, ctx) {
  const { codec } = await jxlDecoder(ctx);
  let image;
  try { image = codec.decode(bytes); } catch { image = null; }
  if (!image) throw new ToolError(t('This JPEG XL file is damaged or not a JPEG XL.'));
  return { data: new Uint8Array(image.data.buffer, image.data.byteOffset, image.data.byteLength).slice(), width: image.width, height: image.height };
}

/** Lossless recompression of a still PNG. Never use it on APNG: it may drop the animation. */
export async function optimisePng(bytes, { level = 2 } = {}, ctx) {
  const glue = await oxipng(ctx);
  try { return glue.optimise(bytes, level, false, true); } catch { throw failed(); }
}
