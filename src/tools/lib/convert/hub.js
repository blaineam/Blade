// The File Converter: drop a file and Blade lists everything it can become, then does it. Every conversion
// is another Blade tool, so this page only chooses and runs them (specs.js has the list).
import { t } from '../../../core/i18n.js';
import { getTool } from '../../../core/registry.js';
import { ToolError, makeFile, mimeFor } from '../../../core/values.js';
import { sniff } from '../files/sniff.js';
import { allConversions } from './specs.js';

const extOf = (name) => String(name).toLowerCase().match(/\.([a-z0-9]+)$/)?.[1] || '';
const base = (name) => String(name).replace(/\.[^./\\]+$/, '') || 'file';

export function hub(root, ctx) {
  const { h, button, download, fileCard, pickFiles, dropTarget, optionField } = ctx;
  const all = allConversions().filter((c) => getTool(c.tool));
  const urls = [];
  let run = 0;

  const status = h('div.status', { role: 'status' });
  const say = (message, kind = '') => { status.className = `status ${kind}`.trim(); status.textContent = message; };
  const choices = h('div.widget');
  const results = h('div.widget');

  /** What a file can become: its name says, and for files with a misleading name, its first bytes. */
  const candidates = (file) => {
    const exts = new Set([extOf(file.name)]);
    const kind = sniff(file.bytes);
    if (kind?.ext) exts.add(kind.ext === 'jpg' ? 'jpeg' : kind.ext);
    if (exts.has('jpeg')) exts.add('jpg');
    return all.filter((c) => c.from.some((f) => exts.has(f)) && !exts.has(c.to));
  };

  const asFiles = (output, file, entry) => {
    if (typeof output === 'string') return [makeFile(`${base(file.name)}.${entry.toExt}`, output, mimeFor(`x.${entry.toExt}`))];
    return Array.isArray(output) ? output : [output];
  };

  const convert = async (files, entry, userOptions) => {
    const id = ++run;
    results.replaceChildren();
    const tool = getTool(entry.tool);
    const defaults = Object.fromEntries((tool.opts || []).map((o) => [o.id, o.default]));
    const made = [];
    try {
      for (const [index, file] of files.entries()) {
        say(t('Converting {name}…', { name: file.name }), 'busy');
        const input = tool.in === 'text' ? new TextDecoder().decode(file.bytes) : tool.in === 'files' ? [file] : file;
        const output = await tool.run(input, { ...defaults, ...userOptions, ...(entry.opts || {}) }, { progress: () => {}, asset: ctx.asset });
        if (id !== run) return;
        made.push(...asFiles(output, file, entry));
      }
      say(t('Done'), 'ok');
    } catch (error) {
      if (id !== run) return;
      say(error.message, 'error');
      if (error.name !== 'ToolError') console.error(error);
      return;
    }
    results.replaceChildren(
      h('div.row', made.length > 1 && button(t('Download all'), () => made.forEach((f) => download(f)), 'primary')),
      ...made.map((f) => fileCard(f, urls, { actions: [button(t('Download'), () => download(f), 'primary')] })));
  };

  const offer = (files) => {
    run++;
    results.replaceChildren();
    status.textContent = '';
    status.className = 'status';
    const first = files[0];
    const found = candidates(first);
    if (!found.length) { choices.replaceChildren(h('p', t('Blade has no conversion for this kind of file yet. Search the list below.'))); return; }
    const options = h('div.options');
    let selected = null;
    const chips = h('div.row', found.map((entry) => {
      const chip = button(entry.toName, () => {
        selected = entry;
        chips.querySelectorAll('button').forEach((b) => b.classList.toggle('primary', b === chip));
        const tool = getTool(entry.tool);
        const values = Object.fromEntries((tool.opts || []).map((o) => [o.id, o.default]));
        options.replaceChildren(...(tool.opts || []).filter((o) => !(o.id in (entry.opts || {}))).map((o) => optionField(o, values, (key, value) => { values[key] = value; })));
        go.disabled = false;
        go.onclick = () => convert(files, selected, values);
      });
      return chip;
    }));
    const go = button(files.length > 1 ? t('Convert {count} files', { count: files.length }) : t('Convert'), () => {}, 'primary');
    go.disabled = true;
    choices.replaceChildren(
      h('p', h('strong', files.length > 1 ? t('{count} files', { count: files.length }) : first.name)),
      h('p', t('This file can become:')),
      chips, options, h('div.row', go));
  };

  const drop = h('div.box.drop',
    h('p', t('Drop a file here, or choose one. Blade lists what it can be converted to. Nothing is uploaded.')),
    h('div.row', button(t('Choose files…'), async () => { const files = await pickFiles({ multiple: true }); if (files.length) offer(files); }, 'primary')));
  dropTarget(drop, (files) => files.length && offer(files));

  const search = h('input', { type: 'search', placeholder: t('for example heic to jpg'), 'aria-label': t('Search conversions') });
  const list = h('div.box');
  const draw = () => {
    const words = search.value.toLowerCase().split(/\s+/).filter((w) => w && w !== 'to');
    const shown = all.filter((c) => words.every((w) => `${c.fromName} ${c.toName} ${c.from.join(' ')} ${c.to}`.toLowerCase().includes(w)));
    const groups = new Map();
    for (const c of shown) (groups.get(c.fromName) || groups.set(c.fromName, []).get(c.fromName)).push(c);
    list.replaceChildren(
      h('h2', t('All conversions ({count})', { count: shown.length })),
      shown.length ? h('div.stats-grid', [...groups].sort((a, b) => a[0].localeCompare(b[0])).map(([name, items]) => h('div',
        h('strong', name),
        h('ul', items.map((c) => h('li', h('a', { href: `../${c.tool}/` }, `→ ${c.toName}`))))))) : h('p', t('Nothing matches. Try a format name such as PDF or MP3.')));
  };
  search.addEventListener('input', ctx.debounce(draw, 120));
  draw();

  root.append(drop, status, choices, results, h('div.box', h('label', t('Search conversions')), search), list);
  return () => { run++; urls.forEach((u) => URL.revokeObjectURL(u)); };
}
