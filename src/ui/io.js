// The input and output panels shared by tool pages, the Forge and the runner.
import { h, button, copyText, download, pickFiles, dropTarget, fileCard, toast, filesFromList } from './dom.js';
import { t } from '../core/i18n.js';
import { isFile, isFileList, makeFile, formatBytes, fileToText, isTextType } from '../core/values.js';

const LARGE = 1_500_000;

export function inputPanel({ kind = 'text', accept = '', onChange, initial = '', placeholder }) {
  let files = [];
  let urls = [];
  const area = h('textarea.io', { rows: 12, spellcheck: 'false', 'aria-label': t('Input'),
    placeholder: placeholder || (kind === 'text' ? t('Type or paste here, or drop a file…') : t('Drop files here, or type text to use as a file…')),
    oninput: () => { stats(); onChange(); } });
  area.value = initial;
  const fileList = h('div.file-list');
  const count = h('small.stats');
  const stats = () => {
    count.textContent = files.length
      ? t('{count} file(s)', { count: files.length })
      : area.value ? t('{chars} characters · {lines} lines', { chars: area.value.length.toLocaleString(), lines: area.value.split('\n').length.toLocaleString() }) : '';
  };
  function renderFiles() {
    urls.forEach(URL.revokeObjectURL);
    urls = [];
    fileList.replaceChildren(...files.map((f, i) => fileCard(f, urls, {
      actions: [button(t('Remove'), () => { files.splice(i, 1); renderFiles(); onChange(); }, 'small')],
    })));
    area.hidden = files.length > 0;
    stats();
  }
  function addFiles(added) {
    // A single small text file opens in the editor so it can be tweaked.
    if (kind === 'text' && added.length === 1 && !files.length && added[0].bytes.length < LARGE &&
        (isTextType(added[0].type) || !/^(image|audio|video)\//.test(added[0].type))) {
      try {
        area.value = fileToText(added[0]);
        renderFiles();
        onChange();
        return;
      } catch { /* binary: keep it as a file */ }
    }
    files = files.concat(added);
    renderFiles();
    onChange();
  }
  const el = h('section.panel',
    h('header.panel-head', h('h2', t('Input')), count,
      h('div.row',
        button(t('Open file…'), async () => addFiles(await pickFiles({ accept })), 'small'),
        button(t('Paste'), async () => {
          try {
            area.value = await navigator.clipboard.readText();
            files = [];
            renderFiles();
            onChange();
          } catch { toast(t('The browser did not allow reading the clipboard. Paste with the keyboard.')); area.focus(); }
        }, 'small'),
        button(t('Clear'), () => { files = []; area.value = ''; renderFiles(); onChange(); }, 'small'))),
    area, fileList);
  dropTarget(el, addFiles);
  el.addEventListener('paste', async (e) => {
    const pasted = [...(e.clipboardData?.files || [])];
    if (!pasted.length) return;
    e.preventDefault();
    addFiles(await filesFromList(pasted));
  });
  stats();
  return {
    el,
    addFiles,
    get value() { return files.length ? (files.length === 1 ? files[0] : files.slice()) : area.value; },
    get isEmpty() { return !files.length && !area.value; },
    get size() { return files.length ? files.reduce((n, f) => n + f.bytes.length, 0) : area.value.length; },
    get text() { return area.value; },
    set(v) {
      files = isFile(v) ? [v] : isFileList(v) ? v.slice() : [];
      area.value = typeof v === 'string' ? v : '';
      renderFiles();
    },
  };
}

export function outputPanel({ onUseAsInput, extra = [] } = {}) {
  let current = '';
  let urls = [];
  const area = h('textarea.io', { rows: 12, readonly: true, spellcheck: 'false', 'aria-label': t('Output') });
  const files = h('div.file-list');
  const view = h('div.view');
  const status = h('div.status', { role: 'status' });
  const info = h('small.stats');
  const actions = h('div.row',
    button(t('Copy'), () => {
      if (typeof current === 'string') copyText(current);
      else toast(t('Use Download for files.'));
    }, 'small'),
    button(t('Download'), async () => {
      if (isFileList(current)) {
        if (current.length === 1) return download(current[0]);
        const { zipSync } = await import('fflate');
        const entries = {};
        for (const f of current) {
          let name = f.name;
          for (let n = 2; entries[name]; n++) name = f.name.replace(/(\.[^.]*)?$/, `-${n}$1`);
          entries[name] = f.bytes;
        }
        return download(makeFile('blade-output.zip', zipSync(entries, { level: 1 })));
      }
      download(current);
    }, 'small'),
    onUseAsInput && button(t('Use as input'), () => onUseAsInput(current), 'small'),
    extra);
  const el = h('section.panel', h('header.panel-head', h('h2', t('Output')), info, actions), status, view, area, files);
  return {
    el,
    view,
    get value() { return current; },
    set(value, { inputSize } = {}) {
      current = value;
      urls.forEach(URL.revokeObjectURL);
      urls = [];
      status.textContent = '';
      status.className = 'status';
      const isText = typeof value === 'string';
      area.hidden = !isText;
      area.value = isText ? (value.length > LARGE ? `${value.slice(0, LARGE)}\n…` : value) : '';
      const list = isText ? [] : isFile(value) ? [value] : value || [];
      files.replaceChildren(...list.map((f) => fileCard(f, urls, {
        compareTo: list.length === 1 ? inputSize : undefined,
        actions: [button(t('Download'), () => download(f), 'small')],
      })));
      info.textContent = isText
        ? (value ? t('{chars} characters', { chars: value.length.toLocaleString() }) : '')
        : list.length > 1 ? `${t('{count} file(s)', { count: list.length })} · ${formatBytes(list.reduce((n, f) => n + f.bytes.length, 0))}` : '';
    },
    busy(message = t('Working…')) { status.className = 'status busy'; status.textContent = message; },
    error(message) { status.className = 'status error'; status.textContent = message; area.value = ''; current = ''; files.replaceChildren(); view.replaceChildren(); info.textContent = ''; },
  };
}
