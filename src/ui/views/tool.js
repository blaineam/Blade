import { allTools, getCategory, canRunEach, chainable } from '../../core/registry.js';
import { runTool, normalizeOptions, makeContext } from '../../core/engine.js';
import { parseFragment, serializeSteps, changedOptions, toCommand, textToBase64Url } from '../../core/link.js';
import { t } from '../../core/i18n.js';
import { makeFile } from '../../core/values.js';
import { h, button, copyText, copyButton, download, debounce, toast, pickFiles, dropTarget, fileCard } from '../dom.js';
import { optionForm, optionField } from '../fields.js';
import { inputPanel, outputPanel } from '../io.js';
import { addRecent, favorites, toggleFavorite } from '../state.js';
import { url, absoluteUrl, navigate } from '../app.js';
import { handoff } from '../handoff.js';
import { toolCard } from './browse.js';
import { isLocked } from '../../core/pro.js';
import { paywallView } from './paywall.js';

const AUTO_LIMIT = 200_000;

export function toolView(tool) {
  if (isLocked(tool)) return paywallView(tool);
  addRecent(tool.id);
  const cat = getCategory(tool.cat);
  const root = h('div.tool-page', { style: { '--hue': String(cat.hue) } });
  let link;
  try { link = parseFragment(location.hash); } catch (error) { link = parseFragment(''); toast(error.message); }

  const raw = { ...link.opts };
  // A one-step Blade link may also point at a tool page.
  const step = link.steps?.find((s) => s.id === tool.id);
  if (step) Object.assign(raw, step.opts);
  const values = normalizeOptions(tool, raw);
  let each = !!(link.each || step?.each);

  const star = button(favorites().includes(tool.id) ? '★' : '☆', () => { star.textContent = toggleFavorite(tool.id) ? '★' : '☆'; }, 'star');
  star.setAttribute('aria-label', t('Favorite'));
  star.title = t('Favorite');

  const currentStep = () => ({ id: tool.id, opts: { ...values }, each });
  const shareLink = () => {
    const params = changedOptions(currentStep()).map(([k, v]) => `o.${k}=${encodeURIComponent(String(v))}`);
    if (each) params.push('each=1');
    return `${absoluteUrl(`${tool.id}/`)}${params.length ? `#${params.join('&')}` : ''}`;
  };

  root.append(h('div.page-head',
    h('p.crumb', h('a', { href: url() }, t('All tools')), ' / ', h('a', { href: url(`c/${cat.id}/`) }, t(cat.name))),
    h('div.title-row', h('h1', t(tool.name)), star,
      button(t('Share link'), async () => {
        const target = shareLink();
        if (navigator.share && matchMedia('(pointer: coarse)').matches) {
          try { await navigator.share({ title: `${t(tool.name)} · Blade`, url: target }); return; } catch { /* dismissed */ }
        }
        copyText(target, t('Link copied'));
      }, 'small'),
      chainable(tool) && button(t('Add to a Blade'), () => {
        if (input && !input.isEmpty) handoff.set(input.value);
        navigate(`${url('forge/')}#b=${serializeSteps([currentStep()])}`);
      }, 'small')),
    h('p', t(tool.desc))));

  let input = null;
  let cleanup = null;
  let destroyed = false;
  let stopRun = () => {};
  const controller = new AbortController();

  if (tool.ui) {
    const mount = h('div.widget');
    root.append(mount);
    const ctx = {
      ...makeContext({ signal: controller.signal }),
      t, h, button, copy: copyText, copyButton, download, toast, pickFiles, dropTarget, fileCard, makeFile,
      optionField, debounce, params: { ...link.opts }, input: link.input, handoff: handoff.take(),
    };
    Promise.resolve()
      .then(() => tool.ui(mount, ctx))
      .then((fn) => { if (typeof fn === 'function') { if (destroyed) fn(); else cleanup = fn; } })
      .catch((error) => { mount.append(h('div.status.error', error.message)); console.error(error); });
  } else {
    let runId = 0;
    let command = null;
    const refresh = () => { if (command) command.textContent = toCommand([currentStep()]); };
    const output = outputPanel({
      onUseAsInput: input !== null || tool.in !== 'none' ? (v) => { input?.set(v); schedule(); } : null,
    });
    let running = null;
    const execute = async () => {
      const id = ++runId;
      // A newer run replaces this one: tell long encodes to stop.
      running?.abort();
      running = new AbortController();
      stopRun = () => running.abort();
      const { signal } = running;
      if (input && input.isEmpty && !link.run) { output.set(''); output.view.replaceChildren(); return; }
      const ctx = makeContext({ signal, progress: (p) => { if (id === runId && p < 1) output.busy(`${t('Working…')} ${Math.round(p * 100)}%`); } });
      const slow = setTimeout(() => { if (id === runId) output.busy(); }, 150);
      try {
        const result = await runTool(tool, input?.value, values, { each, ctx });
        if (id !== runId || destroyed) return;
        output.set(result, { inputSize: input && typeof input.value !== 'string' ? input.size : undefined });
        output.view.replaceChildren();
        if (tool.view) await tool.view(output.view, result, normalizeOptions(tool, values), { t, h, copy: copyText, download, input: input?.value });
      } catch (error) {
        if (id === runId) output.error(error.message);
        if (error.name !== 'ToolError') console.error(error);
      } finally {
        clearTimeout(slow);
      }
    };
    // Text transforms run as you type; file work and large input wait for the button.
    const live = tool.live !== false && tool.in === 'text';
    const soon = debounce(execute, 220);
    const schedule = () => {
      if (tool.native) return;   // Native tools reach the network or a folder: they run only when the person presses Run.
      if (live && input && input.size > AUTO_LIMIT) { output.busy(t('Large input: press Run.')); return; }
      if (live || tool.in === 'none') soon();
      else if (input && !input.isEmpty && tool.live !== false) soon();
    };

    if (tool.in !== 'none') {
      const carried = handoff.take();
      input = inputPanel({ kind: tool.in === 'text' ? 'text' : 'file', accept: tool.accept, onChange: schedule,
        placeholder: tool.placeholder ? t(tool.placeholder) : undefined });
      if (carried != null) input.set(carried);
      else if (link.input != null) input.set(link.input);
    }

    let form = tool.opts.length ? optionForm(tool, values, schedule) : null;
    // An example brings its own settings (a key, a second text) along with its input.
    const loadExample = () => {
      Object.assign(values, normalizeOptions(tool, { ...values, ...tool.example.opts }));
      if (form) { const next = optionForm(tool, values, schedule); form.replaceWith(next); form = next; }
      input.set(tool.example.in);
      refresh();
      execute();
    };
    const controls = h('div.controls',
      form,
      h('div.row',
        button(tool.in === 'none' && !tool.native ? t('Generate') : t('Run'), execute, 'primary'),
        canRunEach(tool) && (() => {
          const box = h('input', { type: 'checkbox', onchange: (e) => { each = e.target.checked; schedule(); } });
          box.checked = each;
          return h('label.inline', box, t('Each line separately'));
        })(),
        tool.example?.in != null && input && button(t('Try an example'), loadExample)));

    root.append(h(`div.io-layout${tool.in === 'none' ? '.single' : ''}`, input?.el, output.el));
    root.insertBefore(controls, root.lastChild);

    if (link.from === 'clipboard' && input) {
      const paste = button(t('Paste from clipboard and run'), async () => {
        try { input.set(await navigator.clipboard.readText()); paste.remove(); execute(); }
        catch { toast(t('The browser did not allow reading the clipboard. Paste with the keyboard.')); }
      }, 'primary');
      controls.prepend(paste);
    } else if (!tool.native && (tool.in === 'none' || (input && !input.isEmpty))) queueMicrotask(execute);

    root.addEventListener('keydown', (e) => { if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') execute(); });

    command = h('code');
    root.addEventListener('input', refresh);
    root.addEventListener('change', refresh);
    refresh();
    root.append(h('details.about-tool',
      h('summary', t('Use it in a Blade or a Shortcut')),
      h('p', t('Command:'), ' ', command),
      h('div.row',
        copyButton(() => command.textContent, t('Copy command')),
        button(t('Copy Shortcut link'), () => copyText(
          `${absoluteUrl('run/')}#b=${serializeSteps([currentStep()])}&run=1&in=`, t('Link copied. Add your URL-encoded text at the end.')), ''),
        button(t('Copy link with this input'), () => {
          if (!input || typeof input.value !== 'string' || !input.value) return toast(t('Type some text first.'));
          if (input.value.length > 20_000) return toast(t('That input is too long for a link.'));
          copyText(`${shareLink()}${shareLink().includes('#') ? '&' : '#'}in64=${textToBase64Url(input.value)}`, t('Link copied. It contains your input.'));
        })),
      h('p', h('a', { href: url('shortcuts/') }, t('How to call Blade from Apple Shortcuts')))));
  }

  const related = allTools().filter((x) => x.cat === tool.cat && x.id !== tool.id);
  const at = allTools().filter((x) => x.cat === tool.cat).findIndex((x) => x.id === tool.id);
  const nearby = [...related.slice(at), ...related.slice(0, at)].slice(0, 6);
  root.append(h('section.group', h('header', h('h2', t('Related tools'))), h('div.grid', nearby.map(toolCard))));

  return { title: t(tool.name), el: root, cleanup: () => { destroyed = true; controller.abort(); stopRun(); cleanup?.(); } };
}
