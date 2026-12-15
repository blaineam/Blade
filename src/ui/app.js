import '../tools.gen.js';
import { allTools, getTool, getCategory } from '../core/registry.js';
import { LANGUAGES, setLanguage, getLanguage, matchLanguage, t } from '../core/i18n.js';
import { h, toast } from './dom.js';
import { searchTools, resetIndex } from './search.js';
import { store } from './state.js';
import { initEntitlements } from '../core/pro.js';
import { headlessReady } from '../core/headless.js';
import { homeView, categoryView, presetsView } from './views/browse.js';
import { toolView } from './views/tool.js';
import { forgeView } from './views/forge.js';
import { runView } from './views/run.js';
import { shortcutsView, aboutView } from './views/docs.js';

const meta = (name) => document.querySelector(`meta[name="${name}"]`)?.content || '';
export const BASE = meta('blade-base') || '/';
globalThis.BLADE_BASE = new URL(BASE, location.origin).href;
globalThis.BLADE_ASSET_VERSION = meta('blade-asset-version');
const dictionaries = JSON.parse(meta('blade-dictionaries') || '{}');

let pathLanguage = '';
let cleanup = null;

function readPath() {
  let rest = location.pathname.startsWith(BASE) ? location.pathname.slice(BASE.length) : '';
  const parts = rest.replace(/index\.html$/, '').split('/').filter(Boolean);
  pathLanguage = LANGUAGES.some((l) => l.code !== 'en' && l.code === parts[0]) ? parts.shift() : '';
  return parts;
}

/** An in-app URL that keeps the current language prefix. */
export const url = (path = '') => `${BASE}${pathLanguage ? `${pathLanguage}/` : ''}${path}`;
export const absoluteUrl = (path = '') => new URL(url(path), location.origin).href;

export function navigate(href, { replace = false } = {}) {
  history[replace ? 'replaceState' : 'pushState'](null, '', href);
  render();
}

function preferredLanguage() {
  const query = matchLanguage(new URLSearchParams(location.search).get('lang'));
  if (pathLanguage) return pathLanguage;
  if (query) return query;
  const saved = store.read('language', null);
  if (saved) return saved;
  for (const tag of navigator.languages || []) {
    const hit = matchLanguage(tag);
    if (hit) return hit;
  }
  return 'en';
}

async function loadLanguage(code) {
  let dict = {};
  if (code !== 'en' && dictionaries[code]) {
    try {
      dict = await (await fetch(`${BASE}${dictionaries[code]}`)).json();
    } catch { code = 'en'; }
  }
  setLanguage(code, dict);
  document.documentElement.lang = code;
  resetIndex();
}

function setTheme(theme) {
  if (theme === 'auto') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = theme;
}

// ---- command palette -------------------------------------------------------

let palette;
function openPalette() {
  if (palette) return;
  let results = [];
  let active = 0;
  const list = h('ul.palette-list', { role: 'listbox' });
  const input = h('input', { type: 'search', placeholder: t('Search {count} tools…', { count: allTools().length }),
    'aria-label': t('Search tools'), autocomplete: 'off', spellcheck: 'false' });
  const close = () => { palette?.remove(); palette = null; };
  const go = (tool) => { close(); navigate(url(`${tool.id}/`)); };
  const draw = () => {
    list.replaceChildren(...results.map((tool, i) => h('li', { role: 'option', 'aria-selected': String(i === active) },
      h('button', { type: 'button', onclick: () => go(tool) },
        h('strong', t(tool.name)), h('span', t(tool.desc))))));
    list.children[active]?.scrollIntoView({ block: 'nearest' });
  };
  input.addEventListener('input', () => { results = searchTools(input.value, 30); active = 0; draw(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % (results.length || 1);
      draw();
    } else if (e.key === 'Enter' && results[active]) go(results[active]);
  });
  palette = h('div.overlay', { onclick: (e) => { if (e.target === palette) close(); }, onkeydown: (e) => { if (e.key === 'Escape') close(); } },
    h('div.palette', { role: 'dialog', 'aria-modal': 'true', 'aria-label': t('Search tools') }, input, list));
  document.body.append(palette);
  input.focus();
}

// ---- layout ----------------------------------------------------------------

function header() {
  const theme = store.read('theme', 'auto');
  return h('header.top',
    h('a.brand', { href: url() }, h('img', { src: `${BASE}assets/icon.svg`, alt: '', width: 28, height: 28 }), h('span', 'Blade')),
    h('button.search-trigger', { type: 'button', onclick: openPalette }, h('span', t('Search tools…')), h('kbd', navigator.platform?.startsWith('Mac') ? '⌘K' : 'Ctrl K')),
    h('nav', h('a', { href: url('forge/') }, t('Forge')), h('a', { href: url('blades/') }, t('Blades')), h('a', { href: url('shortcuts/') }, t('Shortcuts'))),
    h('select.compact', { 'aria-label': t('Language'), onchange: async (e) => {
      const code = e.target.value;
      store.write('language', code);
      pathLanguage = code === 'en' ? '' : code;
      const parts = location.pathname.slice(BASE.length).split('/').filter(Boolean);
      if (LANGUAGES.some((l) => l.code === parts[0])) parts.shift();
      history.pushState(null, '', `${url(parts.length ? `${parts.join('/')}/` : '')}${location.hash}`);
      await loadLanguage(code);
      render();
    } }, LANGUAGES.map((l) => h('option', { value: l.code, selected: l.code === getLanguage() }, l.name))),
    h('select.compact', { 'aria-label': t('Theme'), onchange: (e) => { store.write('theme', e.target.value); setTheme(e.target.value); } },
      [['auto', t('Auto')], ['light', t('Light')], ['dark', t('Dark')]].map(([v, label]) => h('option', { value: v, selected: v === theme }, label))));
}

function footer() {
  return h('footer.foot',
    h('p', t('Everything runs in your browser. Nothing you type or open is uploaded. No ads, no tracking.')),
    h('p',
      h('a', { href: url() }, t('All tools')), h('a', { href: url('forge/') }, t('Forge')),
      h('a', { href: url('shortcuts/') }, t('Shortcuts')), h('a', { href: url('about/') }, t('About & privacy')),
      h('a', { href: 'https://github.com/blaineam/Blade', rel: 'noopener', 'data-external': true }, t('Source code')),
      h('a', { href: '/', 'data-external': true }, 'Blaine Miller')));
}

function route(parts) {
  const [first, second] = parts;
  if (!first) return homeView();
  if (first === 'forge') return forgeView();
  if (first === 'run') return runView();
  if (first === 'shortcuts') return shortcutsView();
  if (first === 'about') return aboutView();
  if (first === 'blades') return presetsView(second);
  if (first === 'c' && getCategory(second)) return categoryView(second);
  const tool = getTool(first);
  if (tool) return toolView(tool);
  return { title: t('Not found'), el: h('div.narrow', h('h1', t('Not found')), h('p', h('a', { href: url() }, t('Browse all tools')))) };
}

export function render() {
  cleanup?.();
  cleanup = null;
  palette?.remove();
  palette = null;
  const parts = readPath();
  const view = route(parts);
  const main = h('main', { id: 'main' }, view.el);
  document.body.className = parts[0] === 'run' ? 'runner' : '';
  document.body.replaceChildren(h('a.skip', { href: '#main', 'data-external': true }, t('Skip to content')), header(), main, footer());
  document.title = view.title ? `${view.title} · Blade` : t('Blade — every web tool, in your browser');
  cleanup = view.cleanup || null;
  view.mounted?.();
}

async function start() {
  setTheme(store.read('theme', 'auto'));
  readPath();
  await initEntitlements();
  headlessReady();
  await loadLanguage(preferredLanguage());
  render();
  document.addEventListener('click', (e) => {
    const a = e.target.closest?.('a[href]');
    if (!a || e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    if (a.target || a.download || a.dataset.external != null) return;
    const to = new URL(a.href, location.href);
    if (to.origin !== location.origin || !to.pathname.startsWith(BASE)) return;
    e.preventDefault();
    navigate(to.pathname + to.search + to.hash);
    scrollTo(0, 0);
  });
  addEventListener('popstate', render);
  // A pasted or hand-edited fragment on the same page re-reads the link.
  addEventListener('hashchange', render);
  addEventListener('keydown', (e) => {
    const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName) || document.activeElement?.isContentEditable;
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); openPalette(); }
    else if (e.key === '/' && !typing) { e.preventDefault(); openPalette(); }
  });
  // Dropping a file outside a drop zone must not navigate away and lose work.
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => e.preventDefault());
  if ('serviceWorker' in navigator && !meta('blade-dev')) {
    navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE }).catch(() => {});
    navigator.serviceWorker.addEventListener('message', (e) => {
      if (e.data?.type === 'offline-ready') toast(t('Everything is saved for offline use.'));
      if (e.data?.type === 'offline-failed') toast(t('Some files could not be saved. Try again while online.'));
    });
  }
}

export async function saveForOffline() {
  const registration = await navigator.serviceWorker?.ready;
  if (!registration?.active) return toast(t('Offline mode is not available in this browser.'));
  toast(t('Downloading every tool for offline use…'));
  registration.active.postMessage({ type: 'precache-all' });
}

start();
