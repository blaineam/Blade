// The Forge: build, run and share Blades.
import { getTool, getCategory, chainable, canRunEach } from '../../core/registry.js';
import { runPipeline, normalizeOptions, makeContext } from '../../core/engine.js';
import { parseFragment, parseCommand, toCommand, serializeSteps, buildFragment } from '../../core/link.js';
import presets from '../../core/presets.js';
import { t } from '../../core/i18n.js';
import { isFileList, isFile, formatBytes } from '../../core/values.js';
import { h, button, copyText, debounce, toast } from '../dom.js';
import { optionForm } from '../fields.js';
import { inputPanel, outputPanel } from '../io.js';
import { saveBlade } from '../state.js';
import { searchTools } from '../search.js';
import { url, absoluteUrl } from '../app.js';
import { handoff } from '../handoff.js';

const AUTO_LIMIT = 100_000;

const describe = (value) => {
  if (typeof value === 'string') return value.length > 400 ? `${value.slice(0, 400)}…` : value;
  const list = isFile(value) ? [value] : isFileList(value) ? value : [];
  return list.map((f) => `${f.name} · ${formatBytes(f.bytes.length)}`).join('\n');
};

export function forgeView() {
  let link;
  try { link = parseFragment(location.hash); } catch (error) { link = parseFragment(''); toast(error.message); }
  const unknown = (link.steps || []).filter((s) => !getTool(s.id) || !chainable(getTool(s.id)));
  if (unknown.length) toast(t('Skipped unknown tool(s): {ids}', { ids: unknown.map((s) => s.id).join(', ') }));
  const steps = (link.steps || []).filter((s) => !unknown.includes(s))
    .map((s) => ({ id: getTool(s.id).id, opts: normalizeOptions(getTool(s.id), s.opts), each: s.each }));

  const sampleId = /[#&]sample=([\w-]+)/.exec(location.hash)?.[1];
  const sample = presets.find((p) => p.id === sampleId)?.sample;

  let runId = 0;
  const list = h('ol.steps');
  const command = h('textarea.command', { rows: 2, spellcheck: 'false', autocapitalize: 'off', 'aria-label': t('Command'),
    placeholder: 'trim-lines | dedupe-lines | base64-encode --each' });
  const commandError = h('div.status.error', { hidden: true });
  const nameInput = h('input.blade-name', { type: 'text', maxlength: '80', placeholder: t('Name your Blade'), 'aria-label': t('Name your Blade'), oninput: () => syncUrl() });
  // A preset's name travels in English and shows in the reader's language.
  nameInput.value = link.name ? t(link.name) : '';

  const output = outputPanel({ onUseAsInput: (v) => { input.set(v); schedule(); } });
  const input = inputPanel({ kind: 'text', onChange: () => schedule() });
  const carried = handoff.take();
  if (carried != null) input.set(carried);
  else if (link.input != null) input.set(link.input);
  else if (sample) input.set(sample);

  const fragment = () => buildFragment({ steps, name: nameInput.value.trim() });
  const syncUrl = () => history.replaceState(null, '', `${location.pathname}${fragment()}`);

  const execute = async () => {
    const id = ++runId;
    list.querySelectorAll('.step').forEach((el) => el.classList.remove('failed'));
    list.querySelectorAll('.peek pre').forEach((el) => { el.textContent = ''; });
    const needsInput = steps.length && getTool(steps[0].id).in !== 'none';
    if (!steps.length || (needsInput && input.isEmpty)) { output.set(''); return; }
    const slow = setTimeout(() => { if (id === runId) output.busy(); }, 150);
    const fill = (trace) => trace.forEach((value, i) => {
      const pre = list.children[i]?.querySelector('.peek pre');
      if (pre) pre.textContent = describe(value);
    });
    try {
      const result = await runPipeline(steps, input.value, makeContext());
      if (id !== runId) return;
      fill(result.trace);
      output.set(result.output);
    } catch (error) {
      if (id !== runId) return;
      fill(error.trace || []);
      list.children[error.stepIndex]?.querySelector('.step')?.classList.add('failed');
      output.error(error.message);
    } finally {
      clearTimeout(slow);
    }
  };
  const soon = debounce(execute, 250);
  const schedule = () => {
    const heavy = typeof input.value !== 'string' || input.size > AUTO_LIMIT;
    if (heavy) output.busy(t('Press Run to process this input.'));
    else soon();
  };

  const changed = ({ redraw = true, fromCommand = false } = {}) => {
    if (redraw) drawSteps();
    if (!fromCommand) { command.value = toCommand(steps); commandError.hidden = true; }
    syncUrl();
    schedule();
  };

  const move = (from, to) => {
    if (to < 0 || to >= steps.length || from === to) return;
    steps.splice(to, 0, ...steps.splice(from, 1));
    changed();
  };

  let dragFrom = null;
  function drawSteps() {
    list.replaceChildren(...steps.map((step, i) => {
      const tool = getTool(step.id);
      const card = h('div.step', { style: { '--hue': String(getCategory(tool.cat).hue) } },
        h('header',
          h('span.handle', { draggable: 'true', title: t('Drag to reorder'), 'aria-hidden': 'true',
            ondragstart: (e) => { dragFrom = i; e.dataTransfer.setData('text/plain', String(i)); } }, '⠿'),
          h('a', { href: url(`${tool.id}/`) }, t(tool.name)),
          h('div.row',
            button('↑', () => move(i, i - 1), 'icon'),
            button('↓', () => move(i, i + 1), 'icon'),
            button('✕', () => { steps.splice(i, 1); changed(); }, 'icon'))),
        tool.opts.length ? optionForm(tool, step.opts, () => changed({ redraw: false })) : null,
        canRunEach(tool) ? (() => {
          const box = h('input', { type: 'checkbox', onchange: (e) => { step.each = e.target.checked; changed({ redraw: false }); } });
          box.checked = !!step.each;
          return h('label.inline', box, t('Each line separately'));
        })() : null,
        h('details.peek', h('summary', t('Output of this step')), h('pre')));
      const [up, down, remove] = card.querySelectorAll('header .btn');
      up.setAttribute('aria-label', t('Move up'));
      down.setAttribute('aria-label', t('Move down'));
      remove.setAttribute('aria-label', t('Remove step'));
      return h('li', {
        ondragover: (e) => { if (dragFrom != null) e.preventDefault(); },
        ondrop: (e) => { if (dragFrom == null) return; e.preventDefault(); move(dragFrom, i); dragFrom = null; },
      }, card);
    }));
    if (!steps.length) list.replaceChildren(h('li.empty', t('No steps yet. Search below to add the first tool, or type a command above.')));
  }

  command.addEventListener('input', debounce(() => {
    try {
      const parsed = parseCommand(command.value);
      const bad = parsed.find((s) => !chainable(getTool(s.id)));
      if (bad) throw new Error(t('{tool} is interactive and cannot run as a step.', { tool: bad.id }));
      steps.splice(0, steps.length, ...parsed.map((s, i) => {
        // Secrets never appear in the command, so carry them over from the matching step.
        const kept = steps[i]?.id === s.id
          ? Object.fromEntries(getTool(s.id).opts.filter((o) => o.secret && !Object.hasOwn(s.opts, o.id)).map((o) => [o.id, steps[i].opts[o.id]]))
          : {};
        return { id: s.id, opts: normalizeOptions(getTool(s.id), { ...s.opts, ...kept }), each: s.each };
      }));
      commandError.hidden = true;
      changed({ fromCommand: true });
    } catch (error) {
      commandError.hidden = false;
      commandError.textContent = error.message;
    }
  }, 350));

  const results = h('ul.adder-results');
  const adder = h('input', { type: 'search', placeholder: t('Add a step: search tools…'), 'aria-label': t('Add a step: search tools…'), autocomplete: 'off' });
  const add = (tool) => {
    if (steps.length >= 50) return toast(t('A Blade can have at most {max} steps.', { max: 50 }));
    steps.push({ id: tool.id, opts: normalizeOptions(tool, {}), each: false });
    adder.value = '';
    results.replaceChildren();
    changed();
  };
  const showResults = () => {
    const query = adder.value.trim();
    const found = (query ? searchTools(query, 80)
      : ['trim-lines', 'sort-lines', 'dedupe-lines', 'find-replace', 'base64-encode', 'url-encode', 'json-format', 'case-convert'].map(getTool).filter(Boolean))
      .filter(chainable).slice(0, 12);
    results.replaceChildren(...found.map((tool) => h('li', h('button', { type: 'button', onclick: () => add(tool) },
      h('strong', t(tool.name)), h('span', t(tool.desc))))));
  };
  adder.addEventListener('input', showResults);
  adder.addEventListener('focus', showResults);
  adder.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') results.querySelector('button')?.click();
    if (e.key === 'Escape') results.replaceChildren();
  });

  const needSteps = (fn) => () => (steps.length ? fn() : toast(t('Add a step first.')));
  const shareUrl = () => `${absoluteUrl('forge/')}${fragment()}`;

  const el = h('div.forge',
    h('div.page-head', h('h1', t('Forge')), h('p', t('Chain tools like a shell pipeline. Each step’s output is the next step’s input. The address bar always holds a shareable link.'))),
    h('div.row.wrap', nameInput,
      button(t('Copy Blade link'), needSteps(() => copyText(shareUrl(), t('Link copied'))), 'primary'),
      button(t('Copy Shortcut link'), needSteps(() => copyText(`${absoluteUrl('run/')}#b=${serializeSteps(steps)}&run=1&in=`, t('Link copied. Add your URL-encoded text at the end.')))),
      button(t('Copy command'), needSteps(() => copyText(toCommand(steps)))),
      button(t('Save'), needSteps(() => {
        const name = nameInput.value.trim() || steps.map((s) => s.id).join(' + ').slice(0, 80);
        nameInput.value = name;
        syncUrl();
        saveBlade(name, fragment());
        toast(t('Saved in this browser'));
      })),
      button(t('Clear'), () => { steps.length = 0; nameInput.value = ''; changed(); })),
    h('div.command-row', h('span', { 'aria-hidden': 'true' }, '$'), command),
    commandError,
    h('div.forge-layout',
      h('div.forge-steps', list, h('div.adder', adder, results)),
      h('div.forge-io', input.el, h('div.row', button(t('Run'), execute, 'primary')), output.el)));
  el.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') execute(); });

  drawSteps();
  command.value = toCommand(steps);
  // A key that arrived in a link doesn't stay in the address bar or the history.
  if (steps.some((s) => getTool(s.id).opts.some((o) => o.secret && s.opts[o.id]))) syncUrl();
  queueMicrotask(execute);
  return { title: link.name ? t(link.name) : t('Forge'), el };
}
