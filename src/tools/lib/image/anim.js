// The animation model shared by every image tool, DOM-free:
//   { width, height, loop, format, frames: [{ data: Uint8Array (RGBA, full canvas), delay: ms }] }
// `loop` is the number of times the animation plays; 0 means forever.
import { t } from '../../../core/i18n.js';
import { ToolError } from '../../../core/values.js';

// Options and file headers can come from strangers, so every allocation is bounded.
export const MAX_SIDE = 16384;
export const MAX_PIXELS = 50_000_000; // one frame (200 MB of RGBA)
export const MAX_FRAMES = 2000;
export const MAX_TOTAL_PIXELS = 256_000_000; // all frames together (about 1 GB of RGBA)

export function checkSize(width, height, frames = 1) {
  if (!(width >= 1 && height >= 1)) throw new ToolError(t('The image has no size.'));
  if (width > MAX_SIDE || height > MAX_SIDE || width * height > MAX_PIXELS) {
    throw new ToolError(t('{width}×{height} px is too large to process.', { width, height }));
  }
  if (frames > MAX_FRAMES) throw new ToolError(t('Too many frames (the limit is {limit}).', { limit: MAX_FRAMES }));
  if (width * height * frames > MAX_TOTAL_PIXELS) {
    throw new ToolError(t('This animation needs too much memory. Make it smaller or shorter first.'));
  }
}

export const makeAnim = (width, height, frames, loop = 0, format = '') => ({ width, height, frames, loop, format });
export const stillAnim = (width, height, data, format = '') => makeAnim(width, height, [{ data, delay: 0 }], 0, format);
export const isAnimated = (anim) => anim.frames.length > 1;
export const duration = (anim) => anim.frames.reduce((n, f) => n + f.delay, 0);

/** Report progress, honour cancellation, and give the page a chance to repaint. */
let lastYield = 0;
export async function tick(ctx, fraction) {
  if (ctx?.signal?.aborted) throw new ToolError(t('Cancelled.'));
  const now = Date.now();
  if (now - lastYield < 60) return;
  lastYield = now;
  if (fraction !== undefined) ctx?.progress?.(Math.min(0.99, fraction));
  await new Promise((resolve) => setTimeout(resolve, 0));
}

/** fn(rgba, width, height, index) → {data, width, height}. Every frame keeps its delay. */
export async function mapFrames(anim, fn, ctx) {
  const frames = [];
  let width = anim.width;
  let height = anim.height;
  for (let i = 0; i < anim.frames.length; i++) {
    await tick(ctx, (i / anim.frames.length) * 0.5);
    const out = await fn(anim.frames[i].data, anim.width, anim.height, i);
    if (i === 0) {
      ({ width, height } = out);
      checkSize(width, height, anim.frames.length);
    }
    frames.push({ data: out.data, delay: anim.frames[i].delay });
  }
  return { ...anim, width, height, frames };
}

export function sameBytes(a, b) {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  const aligned = !(a.byteOffset % 4) && !(b.byteOffset % 4) && !(a.length % 4);
  const x = aligned ? new Uint32Array(a.buffer, a.byteOffset, a.length / 4) : a;
  const y = aligned ? new Uint32Array(b.buffer, b.byteOffset, b.length / 4) : b;
  for (let i = 0; i < x.length; i++) if (x[i] !== y[i]) return false;
  return true;
}

/** Joins identical neighbouring frames by adding their delays: it looks exactly the same. */
export function mergeIdentical(frames, maxDelay = 600_000) {
  const out = [];
  for (const frame of frames) {
    const last = out.at(-1);
    if (last && last.delay + frame.delay <= maxDelay && sameBytes(last.data, frame.data)) last.delay += frame.delay;
    else out.push({ data: frame.data, delay: frame.delay });
  }
  return out;
}

/**
 * Plays `factor` times faster. Frames that would be shorter than `minDelay` are dropped and their
 * time given to a neighbour, so the total duration stays right.
 */
export function changeSpeed(anim, factor, minDelay = 20) {
  const frames = [];
  let carry = 0;
  for (const frame of anim.frames) {
    carry += frame.delay / factor;
    if (carry + 0.5 >= minDelay) {
      frames.push({ data: frame.data, delay: Math.round(carry) });
      carry = 0;
    }
  }
  if (carry > 0) {
    if (frames.length) frames.at(-1).delay += Math.round(carry);
    else frames.push({ data: anim.frames[0].data, delay: minDelay });
  }
  return { ...anim, frames };
}

export const setDelay = (anim, delay) => ({ ...anim, frames: anim.frames.map((f) => ({ data: f.data, delay })) });
export const reverse = (anim) => ({ ...anim, frames: [...anim.frames].reverse() });

/** Forwards then backwards, without repeating the two turning frames. */
export function boomerang(anim) {
  const back = anim.frames.slice(1, -1).reverse();
  const frames = [...anim.frames, ...back];
  checkSize(anim.width, anim.height, frames.length);
  return { ...anim, frames: frames.map((f) => ({ data: f.data, delay: f.delay })) };
}

/** Keeps frames first…last (1-based, inclusive; last = 0 means the end), every `step`th one. */
export function trimFrames(anim, first = 1, last = 0, step = 1) {
  const end = last > 0 ? Math.min(last, anim.frames.length) : anim.frames.length;
  if (first > end) throw new ToolError(t('No frames are in that range. The animation has {count}.', { count: anim.frames.length }));
  const frames = [];
  for (let i = Math.max(1, first) - 1; i < end; i += step) {
    let delay = 0;
    for (let j = i; j < Math.min(end, i + step); j++) delay += anim.frames[j].delay;
    frames.push({ data: anim.frames[i].data, delay });
  }
  return { ...anim, frames };
}

/** How different two RGBA frames are: 0 (identical) to 100, as the average change per channel. */
export function difference(a, b) {
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
  return (sum / (a.length * 255)) * 100;
}

/**
 * Fewer frames, same running time: a removed frame's time goes to the frame kept before it.
 *   every   keep every Nth        drop    remove every Nth        count   about `value` frames
 *   fps     at most `value` per second                            similar merge frames that differ by `value` % or less
 */
export async function reduceFrames(anim, mode, value, ctx) {
  const n = anim.frames.length;
  const keep = new Array(n).fill(false);
  keep[0] = true;
  if (mode === 'every') {
    const step = Math.max(1, Math.round(value));
    for (let i = 0; i < n; i += step) keep[i] = true;
  } else if (mode === 'drop') {
    const step = Math.max(2, Math.round(value));
    for (let i = 0; i < n; i++) keep[i] = (i + 1) % step !== 0;
  } else if (mode === 'count') {
    const wanted = Math.min(n, Math.max(1, Math.round(value)));
    for (let k = 0; k < wanted; k++) keep[Math.floor((k * n) / wanted)] = true;
  } else if (mode === 'fps') {
    // A frame is kept each time the clock passes the next slot, so the average rate holds.
    const slot = 1000 / Math.max(0.1, value);
    let time = 0;
    let next = 0;
    for (let i = 0; i < n; i++) {
      if (time + 0.5 >= next) {
        keep[i] = true;
        while (next <= time + 0.5) next += slot;
      }
      time += anim.frames[i].delay;
    }
  } else {
    // Compared with the last frame kept, so slow changes still add up to a new frame.
    let last = 0;
    for (let i = 1; i < n; i++) {
      await tick(ctx, (i / n) * 0.5);
      if (difference(anim.frames[last].data, anim.frames[i].data) > value) { keep[i] = true; last = i; }
    }
  }
  const frames = [];
  for (let i = 0; i < n; i++) {
    if (keep[i]) frames.push({ data: anim.frames[i].data, delay: anim.frames[i].delay });
    else frames.at(-1).delay += anim.frames[i].delay;
  }
  if (frames.length === 1) frames[0].delay = 0;
  return { ...anim, frames };
}
