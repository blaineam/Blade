// The Emoji Lookup screen. Names and keywords come in the page's language, plus English.
import { t, getLanguage } from '../../../core/i18n.js';

const PAGE = 300;
const TONES = ['', '🏻', '🏼', '🏽', '🏾', '🏿'];
/** The emoji with every person in it in one skin tone (1 light … 5 dark), if there is one. */
export function withTone(skins, tone) {
  const wanted = 0x1f3fa + tone;
  return skins.find((s) => {
    const tones = [...s.unicode].map((c) => c.codePointAt(0)).filter((n) => n >= 0x1f3fb && n <= 0x1f3ff);
    return tones.length && tones.every((n) => n === wanted);
  })?.unicode;
}
const fold = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/** Joins the data in the page's language with English words and shortcodes. */
export function buildIndex(local, english, shortcodes) {
  const byCode = new Map(english.map((e) => [e.hexcode, e]));
  return local.filter((e) => e.group !== undefined && e.group !== 2).sort((a, b) => a.order - b.order).map((e) => {
    const en = byCode.get(e.hexcode) || e;
    const codes = [].concat(shortcodes[e.hexcode] || []);
    return {
      emoji: e.unicode, name: e.label, english: en.label, group: e.group, codes, skins: e.skins || [],
      words: fold([e.label, en.label, ...(e.tags || []), ...(en.tags || []), ...codes].join(' ')),
      nameWords: fold(`${e.label} ${en.label}`),
    };
  });
}

/** Every word of the query must appear. Matches in the name come first. */
export function searchEmoji(index, query) {
  const raw = query.trim();
  if (!raw) return index;
  // A pasted emoji finds itself.
  const bare = (s) => s.replace(/\ufe0f/g, '');
  const pasted = index.filter((e) => bare(e.emoji) === bare(raw) || e.skins.some((s) => bare(s.unicode) === bare(raw)));
  if (pasted.length) return pasted;
  const terms = fold(raw.replace(/^:|:$/g, '')).split(/\s+/);
  const score = (e) => {
    let n = 0;
    for (const term of terms) {
      if (!e.words.includes(term)) return 0;
      n += ` ${e.nameWords} `.includes(` ${term} `) ? 4 : e.nameWords.includes(term) ? 3 : e.codes.includes(term) ? 3 : 1;
    }
    return n;
  };
  return index.map((e) => [score(e), e]).filter(([n]) => n).sort((a, b) => b[0] - a[0]).map(([, e]) => e);
}

const hexes = (s) => [...s].map((c) => c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'));

export function codesFor(emoji) {
  const points = hexes(emoji);
  return {
    unicode: points.map((p) => `U+${p}`).join(' '),
    html: points.map((p) => `&#x${p};`).join(''),
    css: points.map((p) => `\\${p}`).join(''),
    js: points.map((p) => `\\u{${p}}`).join(''),
    python: points.map((p) => `\\U${p.padStart(8, '0')}`).join(''),
    shell: `printf '${[...new TextEncoder().encode(emoji)].map((b) => `\\${b.toString(8).padStart(3, '0')}`).join('')}\\n'`,
  };
}

export async function emojiLookup(root, ctx) {
  const { h, button, copy } = ctx;
  const status = h('div.status', { role: 'status' }, t('Loading emoji…'));
  root.append(status);
  const load = async (path) => {
    const response = await fetch(ctx.asset(path));
    if (!response.ok) throw new Error(response.statusText);
    return response.json();
  };
  const language = getLanguage();
  let index;
  let groups;
  try {
    const [local, english, shortcodes, messages] = await Promise.all([
      load(`wasm/emoji/${language}.json`), load('wasm/emoji/en.json'), load('wasm/emoji/shortcodes.json'), load(`wasm/emoji/${language}.groups.json`)]);
    index = buildIndex(local, english, shortcodes);
    groups = messages.groups;
  } catch {
    status.className = 'status error';
    status.textContent = t('The emoji list could not be loaded. If you are offline, save Blade for offline use first.');
    return () => {};
  }
  status.remove();

  let tone = 0;
  let shown = PAGE;
  let selected = null;
  const search = h('input', { type: 'search', placeholder: t('Search {count} emoji…', { count: index.length }), 'aria-label': t('Search emoji') });
  search.value = String(ctx.params?.q || ctx.input || '').slice(0, 100);
  const group = h('select', { 'aria-label': t('Category') }, h('option', { value: '' }, t('All categories')),
    groups.filter((g) => g.key !== 'component').map((g) => h('option', { value: String(g.order) }, g.message)));
  const tonePicker = h('select', { 'aria-label': t('Skin tone') }, TONES.map((swatch, i) => h('option', { value: String(i) }, i ? `✋${swatch}` : '✋')));
  const clickCopies = h('input', { type: 'checkbox' });
  clickCopies.checked = true;
  const detail = h('div.box', { hidden: true, 'aria-live': 'polite' });
  const count = h('small.stats', { role: 'status' });
  const grid = h('div.emoji-grid');
  const more = button(t('Show more'), () => { shown += PAGE; draw(); }, 'small');

  const toned = (e) => (tone && withTone(e.skins, tone)) || e.emoji;

  const describe = (e) => {
    selected = e;
    const value = toned(e);
    const codes = codesFor(value);
    const row = (label, text) => [h('dt', label), h('dd', h('code', text), button(t('Copy'), () => copy(text), 'small'))];
    detail.hidden = false;
    detail.replaceChildren(h('div.emoji-detail',
      h('div', h('div.big', value), button(t('Copy emoji'), () => copy(value), 'primary')),
      h('dl',
        h('dt', t('Name')), h('dd', h('strong', e.name), e.name === e.english ? '' : h('small', e.english)),
        e.codes.length ? row(t('Shortcode'), e.codes.map((c) => `:${c}:`).join(' ')) : [],
        row(t('Code points'), codes.unicode), row('HTML', codes.html), row('CSS', codes.css), row('JavaScript', codes.js), row('Python', codes.python), row(t('Shell'), codes.shell))));
  };

  function draw() {
    let found = searchEmoji(index, search.value);
    if (group.value !== '') found = found.filter((e) => String(e.group) === String(groups.find((g) => String(g.order) === group.value)?.order));
    count.textContent = found.length ? t('{count} emoji', { count: found.length }) : t('No emoji match.');
    grid.replaceChildren(...found.slice(0, shown).map((e) => {
      const b = h('button', { type: 'button', title: e.name, 'aria-label': e.name, onclick: () => {
        describe(e);
        if (clickCopies.checked) copy(toned(e), t('Copied {emoji}', { emoji: toned(e) }));
      } }, toned(e));
      return b;
    }));
    more.hidden = found.length <= shown;
  }

  search.addEventListener('input', () => { shown = PAGE; draw(); });
  group.addEventListener('change', () => { shown = PAGE; draw(); });
  tonePicker.addEventListener('change', () => { tone = Number(tonePicker.value); draw(); if (selected) describe(selected); });
  root.append(h('div.row', search, group, tonePicker, h('label.inline', clickCopies, t('Copy on click'))), detail, count, grid, h('div.row.center', more));
  draw();
  search.focus({ preventScroll: true });
  return () => {};
}
