// The only image code that needs a browser: built-in decoders, SVG rendering, text and video.
// Nothing here touches the DOM until a function is called.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';
import { checkSize, makeAnim, tick } from './anim.js';
import { svgSize } from './svg.js';

const unavailable = () => new ToolError(t('This step needs a web browser.'));

export function canvas2d(width, height) {
  checkSize(width, height);
  let canvas;
  if (typeof OffscreenCanvas !== 'undefined') canvas = new OffscreenCanvas(width, height);
  else if (typeof document !== 'undefined') {
    canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
  } else throw unavailable();
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new ToolError(t('{width}×{height} px is too large to process.', { width, height }));
  return context;
}

export function readPixels(context, width, height) {
  const { data } = context.getImageData(0, 0, width, height);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

/** Decodes with the browser's own decoder, which also applies a photo's rotation tag. */
export async function decodeBitmap(bytes, mime) {
  if (typeof createImageBitmap !== 'function') throw unavailable();
  let bitmap;
  try { bitmap = await createImageBitmap(new Blob([bytes], { type: mime })); } catch {
    throw new ToolError(t('This browser cannot open this image format.'));
  }
  try {
    const { width, height } = bitmap;
    const context = canvas2d(width, height);
    context.drawImage(bitmap, 0, 0);
    return { data: readPixels(context, width, height), width, height };
  } finally {
    bitmap.close();
  }
}

/** Every frame of an animation, using the browser's own decoder (not in every browser). */
export async function decodeAnimation(bytes, mime, format, ctx) {
  const decoder = new ImageDecoder({ data: bytes.slice(), type: mime, preferAnimation: true });
  try {
    await decoder.tracks.ready;
    await decoder.completed;
    const track = decoder.tracks.selectedTrack;
    const count = track.frameCount;
    let context;
    let width = 0;
    let height = 0;
    const frames = [];
    for (let i = 0; i < count; i++) {
      await tick(ctx, (i / count) * 0.5);
      const { image } = await decoder.decode({ frameIndex: i });
      try {
        if (!context) {
          width = image.displayWidth;
          height = image.displayHeight;
          checkSize(width, height, count);
          context = canvas2d(width, height);
        }
        context.clearRect(0, 0, width, height);
        context.drawImage(image, 0, 0);
        // The decoder counts in microseconds.
        frames.push({ data: readPixels(context, width, height).slice(), delay: Math.max(10, Math.round((image.duration || 100_000) / 1000)) });
      } finally {
        image.close();
      }
    }
    const loop = Number.isFinite(track.repetitionCount) ? track.repetitionCount + 1 : 0;
    return makeAnim(width, height, frames, loop, format);
  } catch (error) {
    if (error instanceof ToolError) throw error;
    throw new ToolError(t('This browser cannot open this image format.'));
  } finally {
    decoder.close();
  }
}

/** Renders SVG as an image (scripts never run and nothing outside the file is loaded). */
export async function rasterizeSvg(text, { width = 0, height = 0, scale = 1 } = {}) {
  if (typeof DOMParser === 'undefined' || typeof Image === 'undefined') throw unavailable();
  const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
  const root = doc.documentElement;
  if (root.localName !== 'svg' || doc.getElementsByTagName('parsererror').length) throw new ToolError(t('That is not an SVG image.'));
  const natural = svgSize({ width: root.getAttribute('width'), height: root.getAttribute('height'), viewBox: root.getAttribute('viewBox') });
  let w = width;
  let h = height;
  if (!w && !h) { w = natural.width * scale; h = natural.height * scale; }
  else if (!w) w = (h * natural.width) / natural.height;
  else if (!h) h = (w * natural.height) / natural.width;
  w = Math.max(1, Math.round(w));
  h = Math.max(1, Math.round(h));
  checkSize(w, h);
  root.setAttribute('viewBox', natural.viewBox);
  root.setAttribute('width', String(w));
  root.setAttribute('height', String(h));
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  const url = URL.createObjectURL(new Blob([new XMLSerializer().serializeToString(doc)], { type: 'image/svg+xml' }));
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new ToolError(t('The browser could not draw this SVG.')));
      image.src = url;
    });
    const context = canvas2d(w, h);
    context.drawImage(image, 0, 0, w, h);
    return { data: readPixels(context, w, h), width: w, height: h };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** A transparent layer of the given size with whatever `draw` paints on it. */
export function paintLayer(width, height, draw) {
  const context = canvas2d(width, height);
  draw(context);
  return { data: readPixels(context, width, height), width, height };
}

const waitFor = (target, event, ms, signal) => new Promise((resolve, reject) => {
  const done = (error) => {
    clearTimeout(timer);
    target.removeEventListener(event, ok);
    target.removeEventListener('error', fail);
    signal?.removeEventListener('abort', cancel);
    if (error) reject(error); else resolve();
  };
  const ok = () => done();
  const fail = () => done(new ToolError(t('This browser cannot play this video.')));
  const cancel = () => done(new ToolError(t('Cancelled.')));
  const timer = setTimeout(() => done(new ToolError(t('The video stopped responding.'))), ms);
  target.addEventListener(event, ok);
  target.addEventListener('error', fail);
  signal?.addEventListener('abort', cancel);
});

export async function openVideo(file, signal) {
  if (typeof document === 'undefined') throw unavailable();
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  const url = URL.createObjectURL(new Blob([file.bytes], { type: file.type?.startsWith('video/') ? file.type : 'video/mp4' }));
  const close = () => { video.removeAttribute('src'); video.load(); URL.revokeObjectURL(url); };
  try {
    const loaded = waitFor(video, 'loadeddata', 30_000, signal);
    video.src = url;
    video.load();
    await loaded;
    if (!Number.isFinite(video.duration)) {
      // Recordings often leave the length out; seeking far past the end makes the browser find it.
      const found = waitFor(video, 'seeked', 15_000, signal);
      video.currentTime = 1e7;
      await found;
    }
    if (!video.videoWidth) throw new ToolError(t('This browser cannot play this video.'));
  } catch (error) {
    close();
    throw error;
  }
  const seek = async (time) => {
    const target = Math.max(0, Math.min(time, Math.max(0, video.duration - 0.001)));
    if (Math.abs(video.currentTime - target) < 0.0005 && video.readyState >= 2) return;
    const seeked = waitFor(video, 'seeked', 15_000, signal);
    video.currentTime = target;
    await seeked;
  };
  return { video, seek, close, duration: video.duration, width: video.videoWidth, height: video.videoHeight };
}
