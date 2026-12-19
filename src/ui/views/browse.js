import { allTools, getTool, getCategory, CATEGORIES } from '../../core/registry.js';
import presets from '../../core/presets.js';
import { parseSteps } from '../../core/link.js';
import { t } from '../../core/i18n.js';
import { h, button, pickFiles, dropTarget, debounce } from '../dom.js';
import { searchTools, suggestFor } from '../search.js';
import { favorites, recents, myBlades, deleteBlade } from '../state.js';
import { url, navigate, saveForOffline, render } from '../app.js';
import { handoff } from '../handoff.js';
import { proActive, isPro } from '../../core/pro.js';

export function toolCard(tool) {
  const cat = getCategory(tool.cat);
  return h('a.card', { href: url(`${tool.id}/`), style: { '--hue': String(cat.hue) } },
    h('span.card-icon', { 'aria-hidden': 'true' }, cat.icon),
    h('strong', t(tool.name), proActive() && isPro(tool) && h('span.pro-badge', { title: t('Blade Pro') }, t('Pro'))),
    h('span.card-desc', t(tool.desc)));
}

const grid = (tools) => h('div.grid', tools.map(toolCard));

const section = (title, tools, more) => tools.length && h('section.group',
  h('header', h('h2', title), more), grid(tools));

export function homeView() {
  const results = h('div.results');
  const browse = h('div');
  const search = h('input.hero-search', { type: 'search', placeholder: t('Search {count} tools, or paste something to see what can be done with it…', { count: allTools().length }),
    'aria-label': t('Search tools'), autocomplete: 'off', spellcheck: 'false' });
  let pasted = null;

  const showSuggestions = (value, label) => {
    const tools = suggestFor(value).map(getTool).filter(Boolean);
    browse.hidden = tools.length > 0;
    results.replaceChildren(h('section.group', h('header', h('h2', label),
      button(t('Clear'), () => { search.value = ''; pasted = null; update(); }, 'small')), grid(tools)));
    // Opening a suggestion carries what was pasted or dropped into the tool.
    pasted = value;
  };

  const update = () => {
    pasted = null;
    const q = search.value.trim();
    if (!q) { results.replaceChildren(); browse.hidden = false; return; }
    const found = searchTools(q, 60);
    if (found.length) {
      browse.hidden = true;
      results.replaceChildren(section(t('{count} result(s)', { count: found.length }), found));
    } else showSuggestions(q, t('Tools for what you typed'));
  };
  search.addEventListener('input', debounce(update, 60));
  search.addEventListener('paste', (e) => {
    const text = e.clipboardData.getData('text');
    if (text.length < 40 && !text.includes('\n')) return;
    e.preventDefault();
    search.value = t('(pasted content)');
    showSuggestions(text, t('Tools for what you pasted'));
  });
  search.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') results.querySelector('a.card')?.click();
  });
  results.addEventListener('click', (e) => { if (pasted != null && e.target.closest('a.card')) handoff.set(pasted); });

  const hero = h('div.hero',
    h('h1', t('Every web tool, sharp and private')),
    h('p', t('Free tools for developers, designers and marketers that run entirely in your browser. Chain them into Blades, share them with a link, and use them offline.')),
    search,
    h('div.row.center',
      button(t('Drop or open a file'), async () => {
        const files = await pickFiles();
        if (files.length) showSuggestions(files, t('Tools for your file'));
      }),
      h('a.btn.primary', { href: url('forge/') }, t('Forge a Blade')),
      button(t('Save for offline'), saveForOffline)));
  dropTarget(hero, (files) => showSuggestions(files, t('Tools for your file')));

  const fav = favorites().map(getTool).filter(Boolean);
  const rec = recents().map(getTool).filter(Boolean).slice(0, 8);
  browse.append(...[
    h('nav.chips', { 'aria-label': t('Categories') }, CATEGORIES.map((c) =>
      h('a.chip', { href: url(`c/${c.id}/`), style: { '--hue': String(c.hue) } }, h('span', { 'aria-hidden': 'true' }, c.icon), t(c.name)))),
    section(t('Favorites'), fav),
    section(t('Recently used'), rec),
    ...CATEGORIES.map((c) => {
      const tools = allTools().filter((x) => x.cat === c.id);
      return section(t(c.name), tools.slice(0, 8),
        tools.length > 8 && h('a', { href: url(`c/${c.id}/`) }, t('See all {count}', { count: tools.length })));
    }),
  ].filter(Boolean));

  return { title: '', el: h('div.wide-page', hero, results, browse), mounted: () => { if (matchMedia('(pointer: fine)').matches) search.focus(); } };
}

export function categoryView(id) {
  const cat = getCategory(id);
  const tools = allTools().filter((x) => x.cat === id).sort((a, b) => t(a.name).localeCompare(t(b.name)));
  return {
    title: t(cat.name),
    el: h('div.wide-page', h('div.page-head', h('h1', t(cat.name)), h('p', t(cat.desc))), grid(tools)),
  };
}

export function presetsView(id) {
  const preset = presets.find((p) => p.id === id);
  if (preset) {
    // A preset's own page is the Forge, loaded with its steps.
    queueMicrotask(() => navigate(`${url('forge/')}#b=${preset.steps}&name=${encodeURIComponent(preset.name)}&sample=${preset.id}`, { replace: true }));
    return { title: t(preset.name), el: h('div.narrow', h('p', t('Working…'))) };
  }
  const card = (name, desc, href, extra) => h('div.blade-card',
    h('a', { href }, h('strong', name), h('span', desc)), extra);
  const mine = myBlades();
  return {
    title: t('Blades'),
    el: h('div.wide-page',
      h('div.page-head', h('h1', t('Blades')), h('p', t('A Blade is an ordered set of tools, like a shell pipeline. Anyone can run it from a link.'))),
      mine.length ? h('section.group', h('header', h('h2', t('My Blades'))), h('div.grid', mine.map((b) =>
        card(b.name, t('Saved in this browser'), `${url('forge/')}${b.link}`,
          button(t('Delete'), () => { deleteBlade(b.name); render(); }, 'small'))))) : null,
      h('section.group', h('header', h('h2', t('Ready-made Blades'))), h('div.grid', presets.map((p) =>
        card(t(p.name), `${t(p.desc)} (${parseSteps(p.steps).length})`, url(`blades/${p.id}/`))))),
      h('p', h('a.btn.primary', { href: url('forge/') }, t('Forge a Blade')))),
  };
}
