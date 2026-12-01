// The CSV Editor screen: a paged grid over a table held in memory.
import { t } from '../../../core/i18n.js';
import { ToolError, makeFile, fileToText, extensionOf } from '../../../core/values.js';
import { parseCsv, writeCsv, delimiterName, widest } from './csv.js';
import { readXlsx, writeXlsx } from './xlsx.js';
import { toNumber } from './ops.js';

const PAGE = 100;
const MAX_COLUMNS = 200;
const MAX_CELLS = 600_000;
const MAX_UNDO = 200;

// Kept while Blade is open, so moving to another tool does not lose the work. Never stored.
let draft = null;

export function csvEditor(root, ctx) {
  const { h, button, copy, download, toast, pickFiles, dropTarget } = ctx;
  const collator = new Intl.Collator(undefined, { numeric: true });
  let state = draft;
  let page = 0;
  let query = '';

  const status = h('div.status', { role: 'status' });
  const say = (message, kind = '') => { status.className = `status ${kind}`.trim(); status.textContent = message; };
  const grid = h('div');
  const source = h('textarea.io', { rows: 6, spellcheck: 'false', placeholder: t('Paste CSV or tab-separated cells here…'), 'aria-label': t('Input') });
  const search = h('input', { type: 'search', placeholder: t('Search rows…'), 'aria-label': t('Search rows…'), oninput: () => { query = search.value.toLowerCase(); page = 0; draw(); } });

  const load = (rows, delimiter, name) => {
    if (!rows.length) throw new ToolError(t('The input is empty.'));
    const width = Math.max(1, widest(rows));
    if (width > MAX_COLUMNS || width * rows.length > MAX_CELLS) throw new ToolError(t('This table is too large to edit here. The limit is {columns} columns and {cells} cells.', { columns: MAX_COLUMNS, cells: MAX_CELLS.toLocaleString() }));
    const full = rows.map((r) => Array.from({ length: width }, (_, i) => String(r[i] ?? '')));
    state = draft = { header: full[0], rows: full.slice(1), delimiter, name: name.replace(/\.[^.]*$/, '') || 'table', undo: [], dirty: false };
    page = 0;
    query = search.value = '';
    say('');
    draw();
  };

  const openText = async (text, name = 'table.csv') => {
    const parsed = await parseCsv(text);
    load(parsed.rows, delimiterName(parsed.delimiter), name);
  };

  const guard = (work) => async (...args) => {
    try { await work(...args); } catch (error) { say(error.message, 'error'); if (error.name !== 'ToolError') console.error(error); }
  };

  const openFile = guard(async (files) => {
    const file = files[0];
    if (!file) return;
    if (state?.dirty && !confirm(t('Replace the table you are editing? Changes you have not downloaded will be lost.'))) return;
    if (['xlsx', 'xlsm', 'xls'].includes(extensionOf(file.name))) {
      const sheets = await readXlsx(file.bytes);
      load(sheets[0].rows, ',', file.name);
      if (sheets.length > 1) say(t('Only the first sheet, “{name}”, was opened.', { name: sheets[0].name }));
    } else await openText(fileToText(file), file.name);
  });

  /** Every change goes through here so it can be undone. */
  const change = (undo) => {
    state.undo.push(undo);
    if (state.undo.length > MAX_UNDO) state.undo.shift();
    state.dirty = true;
  };
  const snapshot = () => {
    const { header, rows } = state;
    const before = { header: [...header], rows: rows.map((r) => [...r]) };
    change(() => { state.header = before.header; state.rows = before.rows; });
  };

  const exportText = (delimiter) => writeCsv({ header: state.header, rows: state.rows }, { delimiter });
  const save = guard(async (kind) => {
    if (kind === 'xlsx') download(await writeXlsx([{ name: 'Sheet1', rows: [state.header, ...state.rows] }], { name: `${state.name}.xlsx` }));
    else download(makeFile(`${state.name}.${kind}`, await exportText(kind === 'tsv' ? 'tab' : state.delimiter === 'tab' ? ',' : state.delimiter)));
    state.dirty = false;
  });

  function visibleRows() {
    const out = [];
    state.rows.forEach((row, i) => { if (!query || row.some((c) => c.toLowerCase().includes(query))) out.push(i); });
    return out;
  }

  const cellInput = (value, label, onCommit) => {
    const input = h('input', { type: 'text', 'aria-label': label, spellcheck: 'false' });
    input.value = value;
    input.addEventListener('change', () => onCommit(input.value));
    return input;
  };

  function sortBy(column, direction) {
    snapshot();
    const compare = (a, b) => {
      const x = toNumber(a);
      const y = toNumber(b);
      return x !== null && y !== null ? x - y : collator.compare(a, b);
    };
    // Blank cells go last in both directions.
    state.rows.sort((a, b) => (!a[column] || !b[column] ? !a[column] - !b[column] : direction * compare(a[column], b[column])));
    draw();
  }

  function draw() {
    toolbar.hidden = !state;
    if (!state) { grid.replaceChildren(); return; }
    const shown = visibleRows();
    const pages = Math.max(1, Math.ceil(shown.length / PAGE));
    page = Math.min(page, pages - 1);
    const head = h('tr', h('th', '#'), state.header.map((name, c) => h('th',
      cellInput(name, t('Column {number}', { number: c + 1 }), (v) => { const old = state.header[c]; change(() => { state.header[c] = old; }); state.header[c] = v; }),
      h('div.cell-actions',
        button('↑', () => sortBy(c, 1), 'icon'),
        button('↓', () => sortBy(c, -1), 'icon'),
        button('✕', () => {
          if (state.header.length === 1) return toast(t('A table needs at least one column.'));
          snapshot();
          state.header.splice(c, 1);
          for (const row of state.rows) row.splice(c, 1);
          draw();
        }, 'icon')))));
    [...head.querySelectorAll('.cell-actions')].forEach((el) => {
      const [up, down, remove] = el.children;
      for (const [node, label] of [[up, t('Sort ascending')], [down, t('Sort descending')], [remove, t('Delete column')]]) { node.title = label; node.setAttribute('aria-label', label); }
    });
    const body = shown.slice(page * PAGE, (page + 1) * PAGE).map((r) => {
      const remove = button('✕', () => {
        const [gone] = state.rows.splice(r, 1);
        change(() => { state.rows.splice(r, 0, gone); });
        draw();
      }, 'icon');
      remove.title = t('Delete row');
      remove.setAttribute('aria-label', `${t('Delete row')} ${r + 1}`);
      return h('tr', h('th', h('span', String(r + 1)), remove), state.rows[r].map((value, c) => h('td',
        cellInput(value, `${state.header[c] || c + 1}, ${r + 1}`, (v) => {
          const row = state.rows[r];
          const old = row[c];
          change(() => { row[c] = old; });
          row[c] = v;
        }))));
    });
    count.textContent = query
      ? t('{shown} of {total} rows', { shown: shown.length.toLocaleString(), total: state.rows.length.toLocaleString() })
      : t('{rows} rows · {columns} columns', { rows: state.rows.length.toLocaleString(), columns: state.header.length });
    pager.replaceChildren(...(pages > 1 ? [
      button('‹', () => { page = Math.max(0, page - 1); draw(); }, 'small'),
      h('span', t('Page {page} of {pages}', { page: page + 1, pages })),
      button('›', () => { page = Math.min(pages - 1, page + 1); draw(); }, 'small'),
    ] : []));
    grid.replaceChildren(h('div.table-wrap.sheet', h('table', h('thead', head), h('tbody', body))));
  }

  const count = h('small.stats');
  const pager = h('div.row');
  const toolbar = h('div.box',
    h('div.row',
      button(t('Add row'), () => {
        snapshot();
        state.rows.push(state.header.map(() => ''));
        query = search.value = '';
        page = Math.floor((state.rows.length - 1) / PAGE);
        draw();
      }, 'small'),
      button(t('Add column'), () => {
        if (state.header.length >= MAX_COLUMNS) return toast(t('The table has too many columns.'));
        snapshot();
        state.header.push(`column${state.header.length + 1}`);
        for (const row of state.rows) row.push('');
        draw();
      }, 'small'),
      button(t('Undo'), () => {
        const undo = state.undo.pop();
        if (!undo) return toast(t('There is nothing to undo.'));
        undo();
        draw();
      }, 'small'),
      search),
    h('div.row',
      button(t('Download CSV'), () => save('csv'), 'primary'),
      button(t('Download TSV'), () => save('tsv'), 'small'),
      button(t('Download Excel'), () => save('xlsx'), 'small'),
      button(t('Copy for a spreadsheet'), guard(async () => copy(await exportText('tab'))), 'small')),
    h('div.row', count, pager));

  const opener = h('div.box',
    h('div.row',
      button(t('Open file…'), async () => openFile(await pickFiles({ accept: '.csv,.tsv,.txt,.xlsx,.xlsm', multiple: false })), 'primary'),
      button(t('Open the pasted text'), guard(async () => { await openText(source.value); source.value = ''; })),
      button(t('Start an empty table'), () => { if (!state?.dirty || confirm(t('Replace the table you are editing? Changes you have not downloaded will be lost.'))) load([['column1', 'column2', 'column3'], ['', '', '']], ',', 'table'); }),
      button(t('Try an example'), guard(() => openText('item,qty,price\nApple,12,0.40\n"Pear, ripe",3,0.75\nFig,40,0.20')))),
    source,
    h('p', h('small', t('The first row is used as the column names. Your table stays on this device and is gone when you close or reload the page, so download your work.'))));
  dropTarget(opener, openFile);

  root.append(opener, status, toolbar, grid);
  const warn = (e) => { if (draft?.dirty) e.preventDefault(); };
  addEventListener('beforeunload', warn);
  const carried = ctx.handoff;
  if (typeof carried === 'string' && carried.trim()) guard(openText)(carried);
  else if (Array.isArray(carried) ? carried.length : carried) openFile([].concat(carried));
  else draw();
  // The warning stays while unsaved work is still held in memory.
  return () => { if (!draft?.dirty) removeEventListener('beforeunload', warn); };
}
