import { t } from '../core/i18n.js';
import { makeFile, formatBytes } from '../core/values.js';

/** h('div.a.b', {onclick}, child, 'text') */
export function h(spec, attrs, ...children) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (attrs && (typeof attrs !== 'object' || attrs instanceof Node || Array.isArray(attrs))) {
    children.unshift(attrs);
    attrs = null;
  }
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className += ` ${v}`;
    else if (k === 'style' && typeof v === 'object') for (const [p, val] of Object.entries(v)) el.style.setProperty(p, val);
    else if (k in el && k !== 'list' && typeof v !== 'string') el[k] = v;
    else if (k === 'value') el.value = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const child of children.flat(Infinity)) if (child != null && child !== false) el.append(child);
  return el;
}

export function toast(message) {
  let box = document.getElementById('toasts');
  if (!box) document.body.append((box = h('div', { id: 'toasts', role: 'status', 'aria-live': 'polite' })));
  const el = h('div.toast', message);
  box.append(el);
  setTimeout(() => el.remove(), 2600);
}

export async function copyText(text, done = t('Copied')) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const area = h('textarea', { style: { position: 'fixed', opacity: '0' } });
    area.value = text;
    document.body.append(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    if (!ok) { toast(t('Copying was blocked. Select the text and copy it.')); return false; }
  }
  if (done) toast(done);
  return true;
}

export const button = (label, onclick, cls = '') => h(`button.btn${cls ? `.${cls}` : ''}`, { type: 'button', onclick }, label);

export const copyButton = (get, label = t('Copy')) => button(label, () => copyText(typeof get === 'function' ? get() : get));

export const blobOf = (file) => new Blob([file.bytes], { type: file.type });

export function download(file) {
  if (typeof file === 'string') file = makeFile('blade.txt', file);
  const url = URL.createObjectURL(blobOf(file));
  const a = h('a', { href: url, download: file.name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export async function filesFromList(list) {
  return Promise.all([...list].map(async (f) =>
    makeFile(f.name || 'pasted', new Uint8Array(await f.arrayBuffer()), f.type || undefined)));
}

export function pickFiles({ multiple = true, accept = '' } = {}) {
  return new Promise((resolve) => {
    const input = h('input', { type: 'file', accept: accept || null });
    input.multiple = multiple;
    input.addEventListener('change', async () => resolve(await filesFromList(input.files)));
    input.click();
  });
}

export function dropTarget(el, onFiles) {
  el.addEventListener('dragover', (e) => {
    if (![...e.dataTransfer.types].includes('Files')) return;
    e.preventDefault();
    el.classList.add('dragging');
  });
  el.addEventListener('dragleave', () => el.classList.remove('dragging'));
  el.addEventListener('drop', async (e) => {
    if (!e.dataTransfer.files.length) return;
    e.preventDefault();
    e.stopPropagation();
    el.classList.remove('dragging');
    onFiles(await filesFromList(e.dataTransfer.files));
  });
}

/** A preview card for one output or input file. Object URLs are tracked in `urls` for revocation. */
export function fileCard(file, urls, { actions = [], compareTo } = {}) {
  const meta = [formatBytes(file.bytes.length)];
  if (compareTo && compareTo > 0) {
    const delta = Math.round((file.bytes.length / compareTo - 1) * 100);
    meta.push(delta <= 0 ? t('{percent}% smaller', { percent: -delta }) : t('{percent}% larger', { percent: delta }));
  }
  const card = h('figure.file-card');
  const kind = file.type.split('/')[0];
  if (['image', 'video', 'audio'].includes(kind)) {
    const url = URL.createObjectURL(blobOf(file));
    urls.push(url);
    if (kind === 'image') {
      const img = h('img', { src: url, alt: file.name });
      const dims = h('span.dims');
      img.addEventListener('load', () => { dims.textContent = ` · ${img.naturalWidth}×${img.naturalHeight}`; });
      card.append(h('div.preview.checker', img));
      card.append(h('figcaption', h('strong', file.name), h('small', meta.join(' · '), dims)));
    } else {
      card.append(h('div.preview', h(kind, { src: url, controls: true })));
      card.append(h('figcaption', h('strong', file.name), h('small', meta.join(' · '))));
    }
  } else {
    card.append(h('figcaption', h('strong', file.name), h('small', meta.join(' · '))));
  }
  if (actions.length) card.append(h('div.row', actions));
  return card;
}

export const debounce = (fn, ms) => {
  let id;
  return (...args) => { clearTimeout(id); id = setTimeout(() => fn(...args), ms); };
};
