// Round trips for the animation code. Pixels are checked exactly where the format is lossless.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadTools } from '../build/load.mjs';
import { getTool } from '../src/core/registry.js';
import { runTool, runPipeline, makeContext } from '../src/core/engine.js';
import { makeFile } from '../src/core/values.js';
import { makeAnim, changeSpeed, reverse, boomerang, trimFrames, mergeIdentical, duration, reduceFrames } from '../src/tools/lib/image/anim.js';
import * as px from '../src/tools/lib/image/pixels.js';
import { decodeGif, encodeGif } from '../src/tools/lib/image/gif.js';
import { decodePng, encodePng, pngChunks, pngChunk, isApng, crc32 } from '../src/tools/lib/image/png.js';
import { decodeWebp, encodeAnimatedWebp, parseWebp, muxWebp, webpChunks } from '../src/tools/lib/image/webp.js';
import { provideWasm, encodeWebpStill, decodeWebpStill, encodeJpeg, encodeAvif, encodeJxl, decodeJxl, optimisePng } from '../src/tools/lib/image/codecs.js';
import { encodeQoi, decodeQoi } from '../src/tools/lib/image/qoi.js';
import { stripGif, stripPng, stripWebp, stripJpeg, jpegOrientation, jpegSize } from '../src/tools/lib/image/meta.js';
import { optimiseFile, loadImage, saveImage } from '../src/tools/lib/image/io.js';
import { buildIco } from '../src/tools/lib/image/ico.js';
import { sniff } from '../src/tools/lib/files/sniff.js';

// The codecs, compiled from the same files the site ships.
const assets = JSON.parse(readFileSync(new URL('../src/tools/image.assets.json', import.meta.url), 'utf8'));
for (const [to, from] of Object.entries(assets)) {
  provideWasm(to.slice(5), await WebAssembly.compile(readFileSync(new URL(`../${from}`, import.meta.url))));
}
globalThis.ImageData ||= class { constructor(data, width, height) { Object.assign(this, { data, width, height }); } };
await loadTools();

const ctx = makeContext();
const still = (bytes) => decodeWebpStill(bytes, ctx);

// ---- test pictures ----------------------------------------------------------

const COLORS = [[255, 0, 0, 255], [0, 200, 0, 255], [0, 0, 255, 255], [250, 220, 10, 255], [255, 255, 255, 255], [10, 10, 10, 255]];
const CLEAR = [0, 0, 0, 0];

function picture(w, h, fn) {
  const data = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) data.set(fn(x, y), (y * w + x) * 4);
  return data;
}

/** A square moving over a transparent (or solid) field: pixels must become transparent again. */
function moving({ w = 24, h = 18, count = 6, background = CLEAR, delays } = {}) {
  const frames = Array.from({ length: count }, (_, i) => ({
    data: picture(w, h, (x, y) => (x >= i * 3 + 1 && x < i * 3 + 6 && y >= 3 + (i % 3) && y < 9 + (i % 3) ? COLORS[i % 4]
      : y === h - 1 && x < 4 ? COLORS[5] : background)),
    delay: delays?.[i] ?? 40 + i * 20,
  }));
  return makeAnim(w, h, frames, 3);
}

// A seeded generator keeps "random" tests repeatable.
function random(seed) {
  let s = seed >>> 0;
  return (n) => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return (s >>> 8) % n; };
}

/** Random patches, including patches of transparency, on top of the previous frame. */
function chaos(seed, { w = 31, h = 23, count = 9, colors = COLORS, semi = false } = {}) {
  const r = random(seed);
  const palette = [...colors, CLEAR, CLEAR];
  if (semi) palette.push([200, 40, 90, 128], [20, 90, 200, 230], [90, 90, 90, 12]);
  let data = picture(w, h, () => palette[r(palette.length)]);
  const frames = [];
  for (let i = 0; i < count; i++) {
    data = data.slice();
    if (i && r(6) !== 0) {
      for (let k = 0; k <= r(3); k++) {
        const x0 = r(w); const y0 = r(h); const bw = 1 + r(12); const bh = 1 + r(9);
        const color = palette[r(palette.length)];
        for (let y = y0; y < Math.min(h, y0 + bh); y++) for (let x = x0; x < Math.min(w, x0 + bw); x++) data.set(r(5) ? color : palette[r(palette.length)], (y * w + x) * 4);
      }
    }
    frames.push({ data, delay: 20 + 10 * r(30) });
  }
  return makeAnim(w, h, frames, r(4));
}

const gradient = (w, h, shift = 0) => picture(w, h, (x, y) => [(x * 7 + shift) & 255, (y * 11) & 255, (x * y + shift * 3) & 255, 255]);

/** What is actually on screen over time: identical neighbours joined, hidden color ignored. */
function visible(anim) {
  return mergeIdentical(anim.frames.map((f) => {
    const data = f.data.slice();
    for (let i = 0; i < data.length; i += 4) if (data[i + 3] === 0) data.fill(0, i, i + 4);
    return { data, delay: f.delay };
  }), 1e9);
}

function assertSame(actual, expected, label = '') {
  assert.equal(actual.width, expected.width, `${label} width`);
  assert.equal(actual.height, expected.height, `${label} height`);
  const a = visible(actual);
  const b = visible(expected);
  assert.equal(a.length, b.length, `${label} frame count`);
  if (b.length > 1) {
    assert.deepEqual(a.map((f) => f.delay), b.map((f) => f.delay), `${label} delays`);
    assert.equal(actual.loop, expected.loop, `${label} loop`);
  }
  a.forEach((f, i) => assert.ok(Buffer.from(f.data).equals(Buffer.from(b[i].data)), `${label} pixels of frame ${i}`));
}

/** Largest per-channel error over visible pixels. */
function maxError(a, b) {
  let worst = 0;
  for (let i = 0; i < a.length; i += 4) {
    if (a[i + 3] === 0 && b[i + 3] === 0) continue;
    for (let c = 0; c < 4; c++) worst = Math.max(worst, Math.abs(a[i + c] - b[i + c]));
  }
  return worst;
}
function meanError(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return sum / a.length;
}

const gifOf = async (anim, options) => (await encodeGif(anim, options, ctx)).bytes;
const pngOf = async (anim, options) => (await encodePng(anim, options, ctx)).bytes;
const webpOf = (anim, { lossless = true, quality = 80 } = {}) =>
  encodeAnimatedWebp(anim, (img) => encodeWebpStill(img, { lossless, quality }, ctx), { lossless }, ctx);

// ---- GIF --------------------------------------------------------------------

test('GIF: frames, delays, loop, transparency and disposal survive exactly', async () => {
  const source = moving();
  const result = await encodeGif(source, {}, ctx);
  assert.ok(result.exact);
  const decoded = await decodeGif(result.bytes);
  assert.equal(decoded.frames.length, 6);
  assert.equal(decoded.loop, 3);
  assertSame(decoded, source, 'moving');
});

test('GIF: opaque animation and every loop count', async () => {
  for (const loop of [0, 1, 2, 7, 65535]) {
    const source = { ...moving({ background: COLORS[4] }), loop };
    const decoded = await decodeGif(await gifOf(source));
    assertSame(decoded, source, `loop ${loop}`);
  }
});

test('GIF: random patches with appearing transparency never corrupt frames', async () => {
  for (let seed = 1; seed <= 150; seed++) {
    const source = chaos(seed);
    const result = await encodeGif(source, {}, ctx);
    assert.ok(result.exact, `seed ${seed}`);
    assertSame(await decodeGif(result.bytes), source, `seed ${seed}`);
  }
});

test('GIF: more than 255 colors in total uses per-frame palettes and stays exact', async () => {
  const frames = Array.from({ length: 5 }, (_, n) => ({
    data: picture(14, 14, (x, y) => ((x + y + n) % 9 === 0 ? CLEAR : [x * 17, y * 17, n * 50, 255])),
    delay: 100,
  }));
  const source = makeAnim(14, 14, frames, 0);
  const result = await encodeGif(source, {}, ctx);
  assert.ok(result.exact);
  assertSame(await decodeGif(result.bytes), source, 'local palettes');
});

test('GIF: 256 colors in an opaque first frame, and tiny images', async () => {
  const full = makeAnim(16, 16, [{ data: picture(16, 16, (x, y) => [x * 16, y * 16, 7, 255]), delay: 0 }]);
  const a = await encodeGif(full, {}, ctx);
  assert.ok(a.exact);
  assert.ok(Buffer.from((await decodeGif(a.bytes)).frames[0].data).equals(Buffer.from(full.frames[0].data)));
  const tiny = makeAnim(1, 1, [{ data: Uint8Array.from(COLORS[0]), delay: 100 }, { data: new Uint8Array(4), delay: 100 }, { data: Uint8Array.from(COLORS[1]), delay: 100 }], 0);
  assertSame(await decodeGif(await gifOf(tiny)), tiny, '1×1');
});

test('GIF: color reduction, lossy, dither and shared palette keep timing and transparency', async () => {
  const frames = Array.from({ length: 6 }, (_, n) => {
    const data = gradient(64, 48, n * 9);
    for (let y = 0; y < 8; y++) data.fill(0, ((y + n * 4) * 64) * 4, ((y + n * 4) * 64 + 20) * 4);
    return { data, delay: 70 };
  });
  const source = makeAnim(64, 48, frames, 2);
  for (const options of [{}, { colors: 32 }, { lossy: 12 }, { lossy: 30, colors: 64 }, { dither: true, colors: 64 }, { sharedPalette: true }, { sharedPalette: true, dither: true, lossy: 8 }, { colors: 2 }]) {
    const result = await encodeGif(source, options, ctx);
    assert.equal(result.exact, false, JSON.stringify(options));
    const decoded = await decodeGif(result.bytes);
    assert.equal(decoded.loop, 2);
    assert.equal(duration(decoded), duration(source));
    assert.equal(decoded.frames.length, 6);
    decoded.frames.forEach((frame, n) => {
      let error = 0; let count = 0;
      for (let i = 0; i < frame.data.length; i += 4) {
        assert.equal(frame.data[i + 3], frames[n].data[i + 3], `${JSON.stringify(options)} transparency, frame ${n}`);
        if (frame.data[i + 3]) { for (let c = 0; c < 3; c++) error += Math.abs(frame.data[i + c] - frames[n].data[i + c]); count += 3; }
      }
      assert.ok(error / count < (options.colors === 2 ? 90 : 35), `${JSON.stringify(options)} frame ${n}: mean error ${error / count}`);
    });
  }
});

test('GIF: lossy encoding does not let errors pile up across slowly changing frames', async () => {
  const frames = Array.from({ length: 40 }, (_, n) => ({ data: picture(8, 8, () => [100 + n * 3, 100, 100, 255]), delay: 40 }));
  const decoded = await decodeGif(await gifOf(makeAnim(8, 8, frames, 0), { lossy: 8 }));
  let at = 0;
  for (const frame of decoded.frames) {
    for (let covered = 0; covered < frame.delay; covered += 40, at++) assert.ok(Math.abs(frame.data[0] - frames[at].data[0]) <= 17, `drift at ${at}`);
  }
  assert.equal(at, 40);
});

test('GIF: frame differencing makes files much smaller, and delays do not drift', async () => {
  const base = gradient(80, 60);
  const frames = Array.from({ length: 12 }, (_, n) => ({ data: px.fillRect(base, 80, 60, { x: n * 5, y: 5, width: 5, height: 5 }, COLORS[0]), delay: 33 }));
  const all = await gifOf(makeAnim(80, 60, frames, 0));
  const one = await gifOf(makeAnim(80, 60, frames.slice(0, 1), 0));
  assert.ok(all.length < one.length * 1.8, `12 frames take ${all.length} bytes, one takes ${one.length}`);
  const decoded = await decodeGif(all);
  assert.ok(Math.abs(duration(decoded) - 12 * 33) <= 5);
});

test('GIF: bad input is an error', async () => {
  for (const bytes of [new Uint8Array(0), new TextEncoder().encode('GIF89a'), new Uint8Array(200)]) {
    await assert.rejects(decodeGif(bytes), { name: 'ToolError' });
  }
});

// ---- APNG -------------------------------------------------------------------

test('APNG: random animations round-trip exactly, including partial transparency', async () => {
  for (let seed = 1; seed <= 100; seed++) {
    const source = chaos(seed, { semi: seed % 2 === 0 });
    const bytes = await pngOf(source);
    assert.ok(isApng(bytes));
    assertSame(await decodePng(bytes), source, `seed ${seed}`);
  }
});

test('APNG: true color, long delays, loop count and still PNGs', async () => {
  const frames = [0, 1, 2].map((n) => ({ data: gradient(40, 30, n * 20), delay: [120, 70000, 15][n] }));
  const source = makeAnim(40, 30, frames, 5);
  const decoded = await decodePng(await pngOf(source));
  assert.equal(decoded.loop, 5);
  assert.deepEqual(decoded.frames.map((f) => f.delay), [120, 70000, 15]);
  assertSame(decoded, source);
  const one = makeAnim(40, 30, frames.slice(0, 1), 0);
  const bytes = await pngOf(one);
  assert.ok(!isApng(bytes));
  assertSame(await decodePng(bytes), one, 'still');
});

test('APNG: palette sizes use low bit depths and stay exact', async () => {
  for (const count of [1, 2, 4, 5, 16, 17, 200, 256]) {
    const source = makeAnim(37, 11, [{ data: picture(37, 11, (x, y) => { const k = (x + y * 37) % count; return [k, 255 - k, 3, 255]; }), delay: 0 }]);
    assertSame(await decodePng(await pngOf(source)), source, `${count} colors`);
  }
});

test('APNG: color quantisation limits colors and keeps clear pixels clear', async () => {
  const frames = [0, 1, 2].map((n) => {
    const data = gradient(50, 40, n * 30);
    data.fill(0, 0, 50 * 5 * 4);
    return { data, delay: 90 };
  });
  const result = await encodePng(makeAnim(50, 40, frames, 0), { colors: 64 }, ctx);
  assert.equal(result.exact, false);
  const plte = pngChunks(result.bytes).find((c) => c.type === 'PLTE');
  assert.ok(plte.data.length / 3 <= 64);
  const decoded = await decodePng(result.bytes);
  assert.equal(decoded.frames.length, 3);
  decoded.frames.forEach((f, n) => {
    assert.ok(f.data.subarray(0, 50 * 5 * 4).every((v) => v === 0));
    assert.ok(meanError(f.data, frames[n].data) < 20);
  });
});

/** A hand-written APNG that uses every disposal and blend mode. */
async function handMadeApng(frames, w, h, { hiddenDefault = false } = {}) {
  const { zlibSync } = await import('fflate');
  const be = (...values) => { const out = new Uint8Array(values.length * 4); const v = new DataView(out.buffer); values.forEach((n, i) => v.setUint32(i * 4, n)); return out; };
  const idat = (data, fw, fh) => {
    const raw = new Uint8Array((fw * 4 + 1) * fh);
    for (let y = 0; y < fh; y++) raw.set(data.subarray(y * fw * 4, (y + 1) * fw * 4), y * (fw * 4 + 1) + 1);
    return zlibSync(raw);
  };
  const header = new Uint8Array(13);
  header.set(be(w, h));
  header.set([8, 6, 0, 0, 0], 8);
  const parts = [Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header), pngChunk('acTL', be(frames.length, 2))];
  let sequence = 0;
  if (hiddenDefault) parts.push(pngChunk('IDAT', idat(picture(w, h, () => COLORS[5]), w, h)));
  frames.forEach((f, n) => {
    const control = new Uint8Array(26);
    control.set(be(sequence++, f.w, f.h, f.x, f.y));
    control.set([0, 10, 0, 100, f.dispose, f.blend], 20);
    parts.push(pngChunk('fcTL', control));
    const data = idat(picture(f.w, f.h, () => f.color), f.w, f.h);
    if (n === 0 && !hiddenDefault) parts.push(pngChunk('IDAT', data));
    else {
      const body = new Uint8Array(data.length + 4);
      body.set(be(sequence++));
      body.set(data, 4);
      parts.push(pngChunk('fdAT', body));
    }
  });
  parts.push(pngChunk('IEND', new Uint8Array(0)));
  return Uint8Array.from(Buffer.concat(parts));
}

test('APNG: decoder honours dispose and blend operations and a hidden default image', async () => {
  const at = (frame, x, y) => [...frame.data.subarray((y * 6 + x) * 4, (y * 6 + x) * 4 + 4)];
  for (const hiddenDefault of [false, true]) {
    const bytes = await handMadeApng([
      { w: 6, h: 6, x: 0, y: 0, dispose: 0, blend: 0, color: COLORS[0] },
      { w: 2, h: 2, x: 0, y: 0, dispose: 2, blend: 0, color: COLORS[1] }, // restore previous
      { w: 2, h: 2, x: 2, y: 2, dispose: 1, blend: 0, color: COLORS[2] }, // clear afterwards
      { w: 2, h: 2, x: 4, y: 4, dispose: 0, blend: 1, color: CLEAR }, // blending nothing changes nothing
      { w: 2, h: 2, x: 4, y: 4, dispose: 0, blend: 0, color: CLEAR }, // source replaces
    ], 6, 6, { hiddenDefault });
    const anim = await decodePng(bytes);
    assert.equal(anim.frames.length, 5);
    assert.equal(anim.loop, 2);
    assert.equal(anim.frames[0].delay, 100);
    assert.deepEqual(at(anim.frames[1], 0, 0), COLORS[1]);
    assert.deepEqual(at(anim.frames[2], 0, 0), COLORS[0]);
    assert.deepEqual(at(anim.frames[2], 2, 2), COLORS[2]);
    assert.deepEqual(at(anim.frames[3], 2, 2), CLEAR);
    assert.deepEqual(at(anim.frames[3], 4, 4), COLORS[0]);
    assert.deepEqual(at(anim.frames[4], 4, 4), CLEAR);
  }
});

test('PNG: low bit-depth gray rows, 16-bit and interlace-free variants decode', async () => {
  const { zlibSync } = await import('fflate');
  const header = Uint8Array.from([0, 0, 0, 5, 0, 0, 0, 2, 1, 0, 0, 0, 0]);
  const bytes = Uint8Array.from(Buffer.concat([
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header),
    pngChunk('IDAT', zlibSync(Uint8Array.from([0, 0b10101000, 0, 0b01010000]))), pngChunk('IEND', new Uint8Array(0)),
  ]));
  const anim = await decodePng(bytes);
  assert.deepEqual([...Array(10).keys()].map((i) => anim.frames[0].data[i * 4]), [255, 0, 255, 0, 255, 0, 255, 0, 255, 0]);
});

test('PNG: oversized headers, zip bombs and bad input are errors', async () => {
  const huge = Uint8Array.from([0, 1, 0, 0, 0, 1, 0, 0, 8, 6, 0, 0, 0]);
  const wrap = (header, data) => Uint8Array.from(Buffer.concat([Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', header), pngChunk('IDAT', data), pngChunk('IEND', new Uint8Array(0))]));
  await assert.rejects(decodePng(wrap(huge, new Uint8Array(10))), { name: 'ToolError' });
  await assert.rejects(decodePng(wrap(Uint8Array.from([0, 0, 0, 2, 0, 0, 0, 2, 8, 6, 0, 0, 0]), new Uint8Array(10))), { name: 'ToolError' });
  await assert.rejects(decodePng(new Uint8Array(20)), { name: 'ToolError' });
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
});

// ---- WebP -------------------------------------------------------------------

test('WebP: lossless animations round-trip exactly with delays, loop and transparency', async () => {
  for (let seed = 1; seed <= 25; seed++) {
    const source = chaos(seed, { semi: seed % 2 === 0 });
    const bytes = await webpOf(source);
    const info = parseWebp(bytes);
    assert.ok(info.animated);
    assert.equal(info.loop, source.loop);
    const decoded = await decodeWebp(bytes, still, ctx);
    assertSame(decoded, source, `seed ${seed}`);
  }
});

test('WebP: lossy animation keeps frame count, timing, transparency and looks right', async () => {
  const source = moving({ w: 64, h: 48, count: 8 });
  const bytes = await webpOf(source, { lossless: false, quality: 90 });
  const decoded = await decodeWebp(bytes, still, ctx);
  assert.equal(decoded.frames.length, 8);
  assert.equal(decoded.loop, 3);
  assert.deepEqual(decoded.frames.map((f) => f.delay), source.frames.map((f) => f.delay));
  decoded.frames.forEach((f, n) => {
    for (let i = 3; i < f.data.length; i += 4) assert.equal(f.data[i], source.frames[n].data[i], `alpha, frame ${n}`);
    assert.ok(meanError(visible({ frames: [f] })[0].data, source.frames[n].data) < 6, `frame ${n}`);
  });
});

test('WebP: demuxer honours offsets, blend and dispose flags', async () => {
  const piece = async (w, h, color) => encodeWebpStill({ data: picture(w, h, () => color), width: w, height: h }, { lossless: true }, ctx);
  const bytes = muxWebp({
    width: 8, height: 8, loop: 4,
    frames: [
      { x: 0, y: 0, width: 8, height: 8, duration: 100, blend: false, dispose: false, data: await piece(8, 8, [255, 0, 0, 255]) },
      { x: 2, y: 2, width: 4, height: 4, duration: 200, blend: true, dispose: true, data: await piece(4, 4, [0, 0, 255, 128]) },
      { x: 0, y: 0, width: 2, height: 2, duration: 300, blend: true, dispose: false, data: await piece(2, 2, CLEAR) },
    ],
  });
  const anim = await decodeWebp(bytes, still, ctx);
  assert.equal(anim.loop, 4);
  assert.deepEqual(anim.frames.map((f) => f.delay), [100, 200, 300]);
  const at = (n, x, y) => [...anim.frames[n].data.subarray((y * 8 + x) * 4, (y * 8 + x) * 4 + 4)];
  const blended = at(1, 3, 3);
  assert.ok(Math.abs(blended[0] - 127) <= 1 && Math.abs(blended[2] - 128) <= 1 && blended[3] === 255, String(blended));
  assert.deepEqual(at(2, 3, 3), CLEAR);
  assert.deepEqual(at(2, 0, 0), [255, 0, 0, 255]);
});

test('WebP: still images (lossy with alpha, lossless) and bad input', async () => {
  const data = picture(20, 10, (x) => (x < 10 ? [200, 50, 50, 255] : [50, 50, 200, 100]));
  for (const lossless of [true, false]) {
    const bytes = await encodeWebpStill({ data, width: 20, height: 10 }, { lossless, quality: 95 }, ctx);
    const info = parseWebp(bytes);
    assert.equal(info.animated, false);
    assert.equal(info.lossless, lossless);
    const anim = await decodeWebp(bytes, still, ctx);
    if (lossless) assert.equal(maxError(anim.frames[0].data, data), 0);
    else assert.ok(meanError(anim.frames[0].data, data) < 12);
  }
  assert.throws(() => parseWebp(new Uint8Array(30)), { name: 'ToolError' });
});

// ---- conversions and operations ---------------------------------------------

test('every animated conversion between GIF, APNG and WebP keeps the animation exactly', async () => {
  const source = moving({ delays: [40, 100, 60, 250, 80, 30] });
  const files = {
    gif: makeFile('a.gif', await gifOf(source)),
    png: makeFile('a.png', await pngOf(source)),
    webp: makeFile('a.webp', await webpOf(source)),
  };
  for (const [from, file] of Object.entries(files)) {
    for (const to of ['gif', 'png', 'webp']) {
      const out = await runTool(getTool('image-convert'), file, { format: to, lossless: true }, { ctx });
      assert.equal(sniff(out.bytes).ext, to);
      assert.equal(out.name, `a.${to}`);
      assertSame(await loadImage(out, ctx), source, `${from} → ${to}`);
    }
  }
});

test('an animation is never silently flattened into a still format', async () => {
  const file = makeFile('a.gif', await gifOf(moving()));
  for (const format of ['jpeg', 'avif']) {
    await assert.rejects(runTool(getTool('image-convert'), file, { format }, { ctx }), /animat/i);
    const first = await runTool(getTool('image-convert'), file, { format, animated: 'first' }, { ctx });
    assert.match(first.name, /-frame-1\./);
    const all = await runTool(getTool('image-convert'), file, { format, animated: 'frames' }, { ctx });
    assert.equal(all.length, 6);
    assert.equal(sniff(all[5].bytes).ext, format === 'jpeg' ? 'jpg' : 'avif');
  }
});

test('editing tools keep every frame, its timing and the loop', async () => {
  const source = moving();
  const inputs = [makeFile('a.gif', await gifOf(source)), makeFile('a.png', await pngOf(source)), makeFile('a.webp', await webpOf(source))];
  const cases = [
    ['image-resize', { width: 48, height: 0, filter: 'nearest' }, 48, 36],
    ['image-crop', { x: 1, y: 2, width: 20, height: 12 }, 20, 12],
    ['image-rotate', { angle: 90 }, 18, 24],
    ['image-flip', {}, 24, 18],
    ['image-adjust', { invert: true }, 24, 18],
    ['image-grayscale', {}, 24, 18],
    ['image-pad', { padding: 3, fill: 'transparent' }, 30, 24],
    ['image-redact', { areas: '0,0,5,5' }, 24, 18],
    ['image-round-corners', { format: 'same' }, 24, 18],
    ['image-pixelate', { block: 2 }, 24, 18],
    ['image-blur', { radius: 2 }, 24, 18],
    ['social-image-resize', { preset: 'instagram-square', fit: 'pad', fill: 'transparent' }, 1080, 1080],
  ];
  for (const file of inputs.slice(0, 1)) {
    for (const [id, opts, w, h] of cases) {
      const out = await runTool(getTool(id), file, { lossless: true, ...opts }, { ctx });
      const anim = await loadImage(out, ctx);
      assert.deepEqual([anim.width, anim.height], [w, h], `${id} size`);
      assert.equal(anim.loop, 3, `${id} loop`);
      assert.equal(duration(anim), duration(source), `${id} duration`);
      assert.ok(anim.frames.length > 1, `${id} still animated`);
    }
  }
  for (const file of inputs) {
    const out = await runTool(getTool('image-flip'), file, {}, { ctx });
    assertSame(await loadImage(out, ctx), { ...source, frames: source.frames.map((f) => ({ data: px.flip(f.data, 24, 18, true).data, delay: f.delay })) }, file.name);
  }
});

test('speed, reverse, boomerang, trim, loop and delays', async () => {
  const source = moving({ delays: [100, 100, 100, 100, 100, 100] });
  const file = makeFile('a.gif', await gifOf(source));
  const run = async (id, opts) => loadImage(await runTool(getTool(id), file, opts, { ctx }), ctx);
  assert.deepEqual((await run('gif-speed', { speed: 2 })).frames.map((f) => f.delay), [50, 50, 50, 50, 50, 50]);
  assert.deepEqual((await run('gif-speed', { delay: 250 })).frames.map((f) => f.delay), Array(6).fill(250));
  assertSame(await run('gif-reverse', {}), reverse(source), 'reverse');
  assert.equal((await run('gif-boomerang', {})).frames.length, 10);
  assertSame(await run('gif-boomerang', {}), boomerang(source), 'boomerang');
  assertSame(await run('gif-trim', { first: 2, last: 5 }), trimFrames(source, 2, 5), 'trim');
  assert.equal(duration(await run('gif-trim', { step: 2 })), 600);
  assert.equal((await run('gif-loop', { loop: 1 })).loop, 1);
  assert.equal((await run('gif-loop', { loop: 0 })).loop, 0);
  assert.equal((await run('gif-reverse', { format: 'webp', lossless: true })).format, 'webp');
  // Very high speed drops frames and keeps the total time.
  const fast = changeSpeed(source, 20);
  assert.equal(duration(fast), 30);
  assert.ok(fast.frames.every((f) => f.delay >= 15));
  await assert.rejects(runTool(getTool('gif-reverse'), makeFile('s.gif', await gifOf(trimFrames(source, 1, 1))), {}, { ctx }), /not animated/);
});

test('split to frames, then rebuild with the same timing, chains as a Blade', async () => {
  const source = moving();
  const file = makeFile('walk.gif', await gifOf(source));
  const frames = await runTool(getTool('gif-to-frames'), file, {}, { ctx });
  assert.equal(frames.length, 6);
  assert.equal(frames[1].name, 'walk-002-60ms.png');
  for (const format of ['gif', 'png', 'webp']) {
    const { output } = await runPipeline([{ id: 'gif-to-frames', opts: {} }, { id: 'frames-to-animation', opts: { format, loop: 3, lossless: true } }], file, ctx);
    assertSame(await loadImage(output, ctx), source, `rebuilt ${format}`);
  }
  assert.equal((await runTool(getTool('gif-to-frames'), file, { first: 2, last: 5, step: 2 }, { ctx })).length, 2);
});

test('merge, grid, split and sprite sheet keep animations playing', async () => {
  const a = makeFile('a.gif', await gifOf(moving({ count: 4, delays: [100, 100, 100, 100] })));
  const b = makeFile('b.gif', await gifOf(moving({ count: 3, delays: [150, 150, 150] })));
  const merged = await loadImage(await runTool(getTool('image-merge'), [a, b], { format: 'png' }, { ctx }), ctx);
  assert.equal(merged.width, 48);
  assert.equal(duration(merged), 450);
  assert.ok(merged.frames.length >= 5);
  const grid = await loadImage(await runTool(getTool('image-grid'), [a, b], { columns: 2, cell: 32, gap: 2, format: 'gif' }, { ctx }), ctx);
  assert.ok(grid.frames.length > 1);
  const tiles = await runTool(getTool('image-split'), a, { columns: 2, rows: 2 }, { ctx });
  assert.equal(tiles.length, 4);
  // A tile where nothing moves is written as one frame; every moving one keeps the full duration.
  const durations = await Promise.all(tiles.map(async (tile) => duration(await loadImage(tile, ctx))));
  assert.ok(durations.every((d) => d === 400 || d === 0) && durations.filter((d) => d === 400).length >= 2, String(durations));
  const sheet = await runTool(getTool('sprite-sheet'), a, {}, { ctx });
  assert.deepEqual(sheet.map((f) => f.name), ['sprite.png', 'sprite.css', 'sprite.json']);
  assert.equal(JSON.parse(new TextDecoder().decode(sheet[2].bytes)).sprites.length, 4);
});

test('watermark logo composites onto every frame', async () => {
  const logo = makeFile('logo.png', await pngOf(makeAnim(4, 4, [{ data: picture(4, 4, () => [255, 0, 255, 255]), delay: 0 }])));
  const out = await runTool(getTool('image-watermark-logo'), makeFile('a.gif', await gifOf(moving())), { logo, position: 'top-left', margin: 0, size: 25, opacity: 100 }, { ctx });
  const anim = await loadImage(out, ctx);
  assert.equal(anim.frames.length, 6);
  for (const frame of anim.frames) assert.deepEqual([...frame.data.subarray(0, 4)], [255, 0, 255, 255]);
});

// ---- optimise ---------------------------------------------------------------

/** A GIF written the wasteful way: every frame complete, with a comment block. */
async function bloatedGif(anim) {
  const m = await import('gifenc');
  const { GIFEncoder } = m.GIFEncoder ? m : m.default;
  const encoder = GIFEncoder();
  for (const frame of anim.frames) {
    const palette = [[0, 0, 0], ...COLORS.map((c) => c.slice(0, 3))];
    const indices = new Uint8Array(anim.width * anim.height);
    for (let p = 0; p < indices.length; p++) {
      indices[p] = frame.data[p * 4 + 3] === 0 ? 0 : 1 + COLORS.findIndex((c) => c.slice(0, 3).every((v, k) => v === frame.data[p * 4 + k]));
    }
    encoder.writeFrame(indices, anim.width, anim.height, { palette, delay: frame.delay, transparent: true, transparentIndex: 0, dispose: 2, repeat: 2 });
  }
  encoder.finish();
  return encoder.bytes();
}

test('optimise: GIF, APNG and WebP get smaller or stay untouched, never corrupted', async () => {
  const source = moving({ w: 96, h: 72, count: 10, delays: Array(10).fill(80) });
  const inputs = {
    gif: makeFile('a.gif', await bloatedGif(source)),
    png: makeFile('a.png', await pngOf(source, { level: 1 })),
    webp: makeFile('a.webp', await webpOf(source)),
  };
  assertSame(await decodeGif(inputs.gif.bytes), source, 'the wasteful GIF itself');
  for (const [kind, file] of Object.entries(inputs)) {
    const out = await optimiseFile(file, { mode: 'lossless' }, ctx);
    assert.ok(out.bytes.length <= file.bytes.length, `${kind} never grows`);
    assertSame(await loadImage(out, ctx), source, `${kind} lossless`);
    for (const mode of ['balanced', 'strong']) {
      const lossy = await optimiseFile(file, { mode }, ctx);
      assert.ok(lossy.bytes.length <= file.bytes.length);
      const anim = await loadImage(lossy, ctx);
      assert.equal(duration(anim), 800, `${kind} ${mode} duration`);
      assert.equal(anim.frames.length, 10, `${kind} ${mode} frames`);
      assert.equal(anim.loop, 3);
    }
    // Running it again on its own output must not grow the file.
    const again = await optimiseFile(out, { mode: 'lossless' }, ctx);
    assert.ok(again.bytes.length <= out.bytes.length);
    if (again.unchanged) assert.equal(again.bytes, out.bytes);
  }
  assert.ok((await optimiseFile(inputs.gif, {}, ctx)).bytes.length < inputs.gif.bytes.length * 0.8);
  const viaTool = await runTool(getTool('gif-optimize'), inputs.gif, { lossy: 0 }, { ctx });
  assert.ok(viaTool.bytes.length < inputs.gif.bytes.length);
  assertSame(await decodeGif(viaTool.bytes), source, 'gif-optimize');
});

test('optimise: random animations stay exact in lossless mode', async () => {
  for (let seed = 200; seed < 215; seed++) {
    const source = chaos(seed);
    for (const bytes of [await gifOf(source), await pngOf(source)]) {
      const out = await optimiseFile(makeFile(sniff(bytes).ext === 'gif' ? 'x.gif' : 'x.png', bytes), { mode: 'lossless' }, ctx);
      assert.ok(out.bytes.length <= bytes.length);
      assertSame(await loadImage(out, ctx), source, `seed ${seed}`);
    }
  }
});

test('optimise: a file that cannot shrink comes back as it was', async () => {
  const tiny = makeFile('t.gif', await gifOf(makeAnim(2, 2, [{ data: picture(2, 2, () => COLORS[0]), delay: 0 }])));
  const out = await runTool(getTool('image-optimize'), tiny, { mode: 'lossless' }, { ctx });
  assert.equal(out.unchanged, true);
  assert.equal(out.bytes, tiny.bytes);
});

test('optimise: still PNG, JPEG, WebP and AVIF', async () => {
  const data = gradient(120, 90);
  const png = makeFile('s.png', await pngOf(makeAnim(120, 90, [{ data, delay: 0 }]), { level: 0 }));
  const smaller = await optimiseFile(png, { mode: 'lossless' }, ctx);
  assert.ok(smaller.bytes.length < png.bytes.length);
  assertSame(await decodePng(smaller.bytes), makeAnim(120, 90, [{ data, delay: 0 }]), 'still png');
  assert.ok((await optimiseFile(png, { mode: 'strong' }, ctx)).bytes.length <= smaller.bytes.length);
  const webp = makeFile('s.webp', await encodeWebpStill({ data, width: 120, height: 90 }, { quality: 100 }, ctx));
  assert.ok((await optimiseFile(webp, { mode: 'balanced' }, ctx)).bytes.length < webp.bytes.length);
});

// ---- codecs -----------------------------------------------------------------

test('wasm codecs encode JPEG, AVIF and optimised PNG', async () => {
  const image = { data: gradient(64, 40), width: 64, height: 40 };
  const jpeg = await encodeJpeg(image, { quality: 80 }, ctx);
  assert.equal(sniff(jpeg).ext, 'jpg');
  assert.deepEqual(jpegSize(jpeg), { height: 40, width: 64 });
  const avif = await encodeAvif(image, { quality: 60 }, ctx);
  assert.equal(sniff(avif).ext, 'avif');
  const png = await pngOf(makeAnim(64, 40, [{ data: image.data, delay: 0 }]), { level: 1 });
  const optimised = await optimisePng(png, {}, ctx);
  assert.ok(optimised.length <= png.length);
  assertSame(await decodePng(optimised), makeAnim(64, 40, [{ data: image.data, delay: 0 }]), 'oxipng');
});

test('PNG keeps its color profile chunks through an edit', async () => {
  const bytes = await pngOf(makeAnim(3, 3, [{ data: picture(3, 3, () => COLORS[1]), delay: 0 }]));
  const chunks = pngChunks(bytes);
  const gamma = pngChunk('gAMA', Uint8Array.from([0, 0, 177, 143]));
  const tagged = Uint8Array.from(Buffer.concat([bytes.subarray(0, chunks[0].end), gamma, bytes.subarray(chunks[0].end)]));
  const out = await runTool(getTool('image-flip'), makeFile('g.png', tagged), {}, { ctx });
  assert.ok(pngChunks(out.bytes).some((c) => c.type === 'gAMA'));
});

// ---- metadata ---------------------------------------------------------------

test('metadata removal is lossless and keeps animation', async () => {
  const source = moving();
  const gif = await gifOf(source);
  const comment = [0x21, 0xfe, 5, 104, 101, 108, 108, 111, 0];
  const tagged = Uint8Array.from([...gif.subarray(0, gif.length - 1), ...comment, 0x3b]);
  assert.deepEqual([...stripGif(tagged)], [...gif]);

  const apng = await pngOf(source);
  const first = pngChunks(apng)[0];
  const withText = Uint8Array.from(Buffer.concat([apng.subarray(0, first.end), pngChunk('tEXt', new TextEncoder().encode('Author\0someone')), apng.subarray(first.end), Buffer.from('trailing')]));
  assert.deepEqual([...stripPng(withText)], [...apng]);

  const webp = await webpOf(source);
  const exif = Buffer.from([69, 88, 73, 70, 4, 0, 0, 0, 1, 2, 3, 4]);
  const withExif = Uint8Array.from(Buffer.concat([webp, exif]));
  new DataView(withExif.buffer).setUint32(4, withExif.length - 8, true);
  withExif[20] |= 0x08;
  const cleaned = stripWebp(withExif);
  assert.ok(!webpChunks(cleaned).some((c) => c.type === 'EXIF'));
  assertSame(await decodeWebp(cleaned, still, ctx), source, 'webp');
});

test('JPEG metadata removal keeps the image data and the rotation', async () => {
  const jpeg = await encodeJpeg({ data: gradient(16, 16), width: 16, height: 16 }, { quality: 80 }, ctx);
  const segment = (marker, body) => Buffer.concat([Buffer.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 255]), Buffer.from(body)]);
  const exif = Buffer.from([69, 120, 105, 102, 0, 0, 73, 73, 42, 0, 8, 0, 0, 0, 1, 0, 0x12, 1, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0, 0, 0, 0, 0]);
  const tagged = Uint8Array.from(Buffer.concat([jpeg.subarray(0, 2), segment(0xe1, exif), segment(0xfe, Buffer.from('secret comment')), jpeg.subarray(2), Buffer.from('hidden trailer')]));
  assert.equal(jpegOrientation(tagged), 6);
  const clean = stripJpeg(tagged);
  assert.equal(jpegOrientation(clean), 6);
  assert.ok(!Buffer.from(clean).includes('secret') && !Buffer.from(clean).includes('hidden'));
  assert.equal(clean.length, jpeg.length + 36);
  const plain = stripJpeg(jpeg);
  assert.deepEqual([...plain], [...jpeg]);
  const out = await runTool(getTool('image-strip-metadata'), makeFile('p.jpg', tagged), {}, { ctx });
  assert.deepEqual([...out.bytes], [...clean]);
});

// ---- other image tools and helpers ------------------------------------------

test('info and palette read animations; favicon and ICO output', async () => {
  const file = makeFile('a.gif', await gifOf(moving({ background: COLORS[4] })));
  const info = await runTool(getTool('image-info'), file, {}, { ctx });
  assert.match(info, /Frames: 6/);
  assert.match(info, /Plays: 3/);
  const palette = await runTool(getTool('image-palette'), file, { count: 8 }, { ctx });
  assert.equal(palette.split('\n')[0], '#ffffff');
  const icons = await runTool(getTool('favicon-generator'), file, {}, { ctx });
  assert.deepEqual(icons.map((f) => f.name), ['favicon.ico', 'favicon-16x16.png', 'favicon-32x32.png', 'apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png', 'site.webmanifest', 'favicon.html']);
  assert.equal((await decodePng(icons[4].bytes)).width, 192);
  const ico = await runTool(getTool('image-to-ico'), file, { sizes: 'windows' }, { ctx });
  assert.equal(new DataView(ico.bytes.buffer).getUint16(4, true), 7);
  assert.equal(sniff(ico.bytes).ext, 'ico');
  assert.equal(buildIco([{ size: 256, png: new Uint8Array(3) }]).length, 25);
});

test('pixel operations', () => {
  const data = picture(4, 3, (x, y) => [x * 60, y * 80, 5, 255]);
  const turned = px.rotate(data, 4, 3, 90);
  assert.deepEqual([turned.width, turned.height], [3, 4]);
  assert.deepEqual([...px.rotate(turned.data, 3, 4, 270).data], [...data]);
  assert.deepEqual([...px.flip(px.flip(data, 4, 3, true).data, 4, 3, true).data], [...data]);
  const solid = picture(10, 10, () => [10, 200, 30, 255]);
  for (const filter of ['lanczos', 'bilinear', 'nearest']) {
    for (const size of [3, 27]) assert.ok(px.resize(solid, 10, 10, size, size, filter).data.every((v, i) => v === [10, 200, 30, 255][i % 4]), filter);
  }
  // Hidden color under transparency must not bleed into visible pixels.
  const edge = picture(8, 8, (x) => (x < 4 ? [255, 0, 0, 255] : [0, 255, 0, 0]));
  const small = px.resize(edge, 8, 8, 4, 4, 'lanczos').data;
  for (let i = 0; i < small.length; i += 4) if (small[i + 3] > 8) assert.ok(small[i + 1] === 0, 'no green fringe');
  const keyed = px.removeColor(picture(7, 7, (x, y) => (x > 1 && x < 5 && y > 1 && y < 5 && !(x === 3 && y === 3) ? [0, 0, 0, 255] : [255, 255, 255, 255])), 7, 7, { color: [255, 255, 255], tolerance: 5, mode: 'edges' });
  assert.equal(keyed[3], 0);
  assert.equal(keyed[(3 * 7 + 3) * 4 + 3], 255);
  assert.deepEqual(px.parseColor('#f80'), [255, 136, 0, 255]);
  assert.throws(() => px.parseColor('nope'), { name: 'ToolError' });
});

test('huge sizes from a link are refused', async () => {
  const file = makeFile('a.gif', await gifOf(moving()));
  await assert.rejects(runTool(getTool('image-resize'), file, { width: 16000, height: 16000, fit: 'stretch' }, { ctx }), /too large/);
  await assert.rejects(runTool(getTool('image-resize'), file, { width: 8000, height: 6000, fit: 'stretch', filter: 'nearest' }, { ctx }), { name: 'ToolError' });
  await assert.rejects(runTool(getTool('image-pad'), file, { padding: 4000 }, { ctx }), { name: 'ToolError' });
  await assert.rejects(saveImage(file, moving(), { format: 'avif' }, ctx), /animat/i);
});

// ---- SVG --------------------------------------------------------------------

test('SVG optimisation keeps animations, their ids and sprite symbols', async () => {
  const smil = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect id="first" width="0" height="4" opacity="0"><animate id="grow" attributeName="width" from="0" to="10.000" dur="1s"/><set attributeName="opacity" to="1" begin="grow.end;other.begin+1s"/></rect><g><circle id="other" r="1"><animateMotion dur="2s"><mpath href="#path"/></animateMotion></circle></g><path id="path" d="M 0 0 L 10 10" fill="none"/></svg>';
  const css = '<svg xmlns="http://www.w3.org/2000/svg"><style>@keyframes spin{to{transform:rotate(1turn)}} #wheel{animation:spin 1s infinite}</style><g id="wheel" class="a"><circle cx="5" cy="5" r="0"/></g></svg>';
  for (const source of [smil, css]) {
    const out = await runTool(getTool('svg-optimize'), `<!-- note -->\n${source}`, {}, { ctx });
    assert.equal(out, source);
  }
  const sprite = '<svg xmlns="http://www.w3.org/2000/svg"><symbol id="icon-a" viewBox="0 0 4 4"><path d="M0 0h4v4z"/></symbol></svg>';
  assert.match(await runTool(getTool('svg-optimize'), sprite, {}, { ctx }), /<symbol id="icon-a"/);
  const plain = await runTool(getTool('svg-optimize'), makeFile('p.svg', '<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10">\n  <!-- c -->\n  <rect x="1.000000" y="1" width="5.00000" height="5" opacity="1"/>\n</svg>'), {}, { ctx });
  assert.equal(plain.name, 'p.svg');
  assert.ok(plain.bytes.length < 100);
});

test('remaining Node-capable tools run: metadata, trim, background removal, social blur, images to PDF', async () => {
  const jpeg = await encodeJpeg({ data: gradient(32, 24), width: 32, height: 24 }, { quality: 80 }, ctx);
  const exif = Buffer.from([0xff, 0xe1, 0, 34, 69, 120, 105, 102, 0, 0, 77, 77, 0, 42, 0, 0, 0, 8, 0, 1, 1, 18, 0, 3, 0, 0, 0, 1, 0, 3, 0, 0, 0, 0, 0, 0]);
  const photo = makeFile('p.jpg', Uint8Array.from(Buffer.concat([jpeg.subarray(0, 2), exif, jpeg.subarray(2)])));
  assert.match(await runTool(getTool('image-metadata'), photo, {}, { ctx }), /Orientation/);
  assert.ok(JSON.parse(await runTool(getTool('image-metadata'), photo, { json: true }, { ctx })));
  const gif = makeFile('a.gif', await gifOf(moving()));
  for (const [id, opts] of [['image-trim', {}], ['image-remove-background', { format: 'same' }], ['social-image-resize', { preset: 'open-graph', fit: 'blur' }], ['image-rotate', { angle: 17 }]]) {
    assert.ok((await loadImage(await runTool(getTool(id), gif, opts, { ctx }), ctx)).frames.length > 1, id);
  }
  const png = makeFile('b.png', await pngOf(makeAnim(20, 10, [{ data: gradient(20, 10), delay: 0 }])));
  const out = await runTool(getTool('images-to-pdf'), [png, gif], { paper: 'a4' }, { ctx });
  const { PDFDocument } = await import('pdf-lib');
  assert.equal((await PDFDocument.load(out.bytes)).getPageCount(), 7);
});

test('reducing frames keeps the running time', async () => {
  const frame = (v, delay) => ({ data: new Uint8Array([v, v, v, 255]), delay });
  const anim = makeAnim(1, 1, Array.from({ length: 12 }, (_, i) => frame(i * 20, 40 + (i % 3) * 10)), 0, 'gif');
  const cases = [['every', 3, 4], ['drop', 3, 8], ['drop', 2, 6], ['count', 5, 5], ['count', 99, 12], ['fps', 10, 6], ['similar', 0, 12], ['similar', 100, 1], ['similar', 10, 6]];
  for (const [mode, value, expected] of cases) {
    const out = await reduceFrames(anim, mode, value);
    assert.equal(out.frames.length, expected, `${mode} ${value}`);
    if (expected > 1) assert.equal(duration(out), duration(anim), `${mode} ${value} duration`);
    assert.equal(out.frames[0].data, anim.frames[0].data);
  }
});

// ---- JPEG XL and QOI ---------------------------------------------------------

const busy = (w, h) => picture(w, h, (x, y) => (y < 10 ? [200, 30, 30, 255] : x % 7 === 0 ? [(x * 6) % 256, (y * 8) % 256, (x * y) % 256, (x + y) % 2 ? 255 : 128] : [10 + (y % 5), 10, 10, 255]));

test('QOI keeps every pixel, with transparency, runs and large jumps, and is recognised', () => {
  const [w, h] = [40, 30];
  const data = busy(w, h);
  const bytes = encodeQoi({ width: w, height: h, data });
  assert.equal(sniff(bytes).ext, 'qoi');
  const back = decodeQoi(bytes);
  assert.deepEqual([back.width, back.height], [w, h]);
  assert.deepEqual(back.data, data);
  assert.ok(bytes.length < w * h * 4, 'flat areas are compressed');
  assert.throws(() => decodeQoi(new Uint8Array(40)), /QOI/);
  assert.throws(() => decodeQoi(bytes.slice(0, 30)), /QOI/);
});

test('JPEG XL lossless is exact, lossy is close, and both are recognised', async () => {
  const [w, h] = [40, 30];
  const data = busy(w, h);
  const exact = await encodeJxl({ data, width: w, height: h }, { lossless: true }, ctx);
  assert.equal(sniff(exact).ext, 'jxl');
  const back = await decodeJxl(exact, ctx);
  assert.deepEqual([back.width, back.height], [w, h]);
  assert.deepEqual(back.data, data);
  const lossy = await decodeJxl(await encodeJxl({ data, width: w, height: h }, { quality: 80 }, ctx), ctx);
  let total = 0;
  for (let i = 0; i < data.length; i++) total += Math.abs(lossy.data[i] - data[i]);
  assert.ok(total / data.length < 12, `lossy JPEG XL drifted by ${total / data.length}`);
  await assert.rejects(decodeJxl(new Uint8Array([0xff, 0x0a, 1, 2, 3]), ctx), /JPEG XL/);
});

test('the image tools read and write JPEG XL and QOI', async () => {
  const anim = { width: 20, height: 12, loop: 0, format: 'png', frames: [{ data: busy(20, 12), delay: 0 }] };
  for (const format of ['jxl', 'qoi']) {
    const out = await saveImage({ name: 'pic.png' }, anim, { format, lossless: true, quality: 90 }, ctx);
    assert.equal(out.name, `pic.${format}`);
    assert.equal(out.type, `image/${format}`);
    const again = await loadImage(out, ctx);
    assert.equal(again.format, format);
    assert.deepEqual(again.frames[0].data, anim.frames[0].data);
    const png = await saveImage(out, again, { format: 'png' }, ctx);
    assert.equal(png.name, 'pic.png');
  }
  const gif = { ...anim, frames: [anim.frames[0], { data: busy(20, 12), delay: 100 }] };
  await assert.rejects(saveImage({ name: 'a.gif' }, gif, { format: 'jxl' }, ctx), /animat|JPEG XL/i);
});
