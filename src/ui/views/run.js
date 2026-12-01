// The runner: a bare page that executes a Blade from a link. Built for Apple Shortcuts.
//
// Links are untrusted. A Blade can only run pure tools, and handing a result to a Shortcut needs
// either a tap or a name the person has previously chosen to trust on this device.
import { getTool, chainable } from '../../core/registry.js';
import { runPipeline, makeContext } from '../../core/engine.js';
import { parseFragment, toCommand, serializeSteps } from '../../core/link.js';
import { t } from '../../core/i18n.js';
import { h, button, copyText, toast, pickFiles } from '../dom.js';
import { outputPanel } from '../io.js';
import { isTrustedShortcut, trustShortcut } from '../state.js';
import { url } from '../app.js';

const MAX_URL_OUTPUT = 80_000;

export const shortcutUrl = (name, output) =>
  `shortcuts://run-shortcut?name=${encodeURIComponent(name)}&input=text&text=${encodeURIComponent(output)}`;

export function runView() {
  const el = h('div.narrow');
  let link;
  try { link = parseFragment(location.hash); } catch (error) {
    el.append(h('div.status.error', error.message));
    return { title: t('Run'), el };
  }
  const steps = link.steps || [];
  if (!steps.length) {
    el.append(h('h1', t('Nothing to run')), h('p', h('a', { href: url('shortcuts/') }, t('How to call Blade from Apple Shortcuts'))));
    return { title: t('Run'), el };
  }
  const bad = steps.find((s) => !getTool(s.id) || !chainable(getTool(s.id)));
  if (bad) {
    el.append(h('div.status.error', t('Unknown tool "{id}".', { id: bad.id })));
    return { title: t('Run'), el };
  }

  el.append(h('h1', link.name ? t(link.name) : t('Run a Blade')),
    h('p', h('code', toCommand(steps))),
    h('p', h('a', { href: `${url('forge/')}#b=${serializeSteps(steps)}` }, t('Open in the Forge'))));

  const output = outputPanel();
  const actions = h('div.row.wrap.big');
  const sources = h('div.row.wrap.big');

  const finish = (result) => {
    output.set(result);
    actions.replaceChildren();
    if (typeof result !== 'string') return;
    actions.append(button(t('Copy result'), () => copyText(result), 'primary'));
    if (!link.returnTo) return;
    const name = link.returnTo;
    const tooLong = result.length > MAX_URL_OUTPUT;
    const send = async () => {
      if (tooLong) {
        if (!(await copyText(result, t('Copied')))) return;
        location.href = `shortcuts://run-shortcut?name=${encodeURIComponent(name)}&input=clipboard`;
      } else location.href = shortcutUrl(name, result);
    };
    const trust = h('input', { type: 'checkbox' });
    actions.append(button(t('Send to the Shortcut “{name}”', { name }), () => { if (trust.checked) trustShortcut(name); send(); }, 'primary'));
    if (!isTrustedShortcut(name)) actions.append(h('label.inline', trust, t('From now on, send to this Shortcut without asking')));
    else if (!tooLong && link.run) send();
  };

  const execute = async (input) => {
    output.busy();
    try {
      const result = await runPipeline(steps, input, makeContext({ progress: (p) => { if (p < 1) output.busy(`${t('Working…')} ${Math.round(p * 100)}%`); } }));
      finish(result.output);
    } catch (error) {
      output.error(error.message);
    }
  };

  const needsInput = getTool(steps[0].id).in !== 'none';
  if (!needsInput) queueMicrotask(() => execute(undefined));
  else if (link.input != null) queueMicrotask(() => execute(link.input));
  else {
    sources.append(
      button(t('Paste from clipboard and run'), async () => {
        try { await execute(await navigator.clipboard.readText()); }
        catch { toast(t('The browser did not allow reading the clipboard. Paste with the keyboard.')); }
      }, 'primary'),
      button(t('Choose files and run'), async () => {
        const files = await pickFiles();
        if (files.length) execute(files.length === 1 ? files[0] : files);
      }));
    const area = h('textarea.io', { rows: 5, placeholder: t('Or type or paste text here'), spellcheck: 'false' });
    sources.append(area, button(t('Run'), () => execute(area.value)));
  }
  el.append(sources, actions, output.el);
  return { title: link.name ? t(link.name) : t('Run'), el };
}
