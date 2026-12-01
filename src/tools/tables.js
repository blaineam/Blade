// Tables: working with CSV, TSV and .xlsx files. The work is done in lib/tables.
import { t, msg } from '../core/i18n.js';
import { ToolError, makeFile, fileToText, renameExt } from '../core/values.js';
import { safePath, uniqueName } from './lib/files/zip.js';
import {
  readCsv, parseCsv, writeCsv, asTable, delimiterIn, delimiterOut, outputDelimiter, headerOpt,
  columnsOpt,
} from './lib/tables/csv.js';
import {
  SUMMARIES, MAX_PARTS, groupTable, pivotTable, stackTables, splitTable, renameColumns, addColumn,
  replaceInColumns, cleanTable, checkCsv,
} from './lib/tables/ops.js';
import { readXlsx, writeXlsx } from './lib/tables/xlsx.js';
import { createReport, emit, reportView } from './lib/audit/report.js';

const bool = (id, label, def = false) => ({ id, type: 'bool', label, default: def });
const text = (id, label, def = '', extra = {}) => ({ id, type: 'text', label, default: def, ...extra });
const select = (id, label, choices, def) => ({ id, type: 'select', label, choices, default: def ?? choices[0][0] });

const view = async (el, output, o, { h }) => {
  if (typeof output !== 'string' || !output || output.length > 2_000_000) return;
  const { rows } = await parseCsv(output, o.output === 'same' || !o.output ? 'auto' : o.output);
  el.append(h('div.table-wrap', h('table',
    h('thead', h('tr', rows[0].slice(0, 100).map((c) => h('th', c)))),
    h('tbody', rows.slice(1, 201).map((r) => h('tr', r.slice(0, 100).map((c) => h('td', c.slice(0, 500)))))))));
};

const base = (id, name, desc, tags, rest) => ({ id, name, cat: 'data', desc, tags: ['csv', 'tsv', 'spreadsheet', ...tags], eachLine: false, ...rest });

/** A tool that reads one table, changes it and writes it back in the same delimiter. */
const change = (id, name, desc, tags, opts, transform, example) => base(id, name, desc, tags, {
  opts: [...opts, delimiterIn(), delimiterOut('same')],
  run: async (input, o) => {
    const table = await readCsv(input, { delimiter: o.delimiter });
    return writeCsv(transform(table, o), { delimiter: outputDelimiter(o.output, table) });
  },
  view,
  example,
});

const SUMMARY_LABELS = {
  count: msg('Count'), sum: msg('Sum'), mean: msg('Average'), median: msg('Median'), min: msg('Minimum'),
  max: msg('Maximum'), distinct: msg('Different values'), list: msg('List of values'),
};

const extensionFor = (delimiter) => (delimiter === 'tab' ? 'tsv' : 'csv');

export default [
  {
    id: 'csv-editor',
    name: msg('CSV Editor'),
    cat: 'data',
    desc: msg('Open CSV, TSV or Excel files in a grid: edit cells, add and remove rows and columns, sort, search and save.'),
    tags: ['csv viewer', 'tsv editor', 'spreadsheet editor', 'table editor', 'xlsx viewer', 'excel', 'grid'],
    in: 'none',
    ui: async (root, ctx) => (await import('./lib/tables/editor.js')).csvEditor(root, ctx),
  },
  base('csv-stack', msg('CSV Merger'), msg('Stack several CSV or TSV files into one table, matching columns by name or by position.'), ['merge csv', 'combine', 'concatenate', 'append', 'union'], {
    in: 'files',
    accept: '.csv,.tsv,.txt,text/csv,text/tab-separated-values',
    opts: [
      select('match', msg('Match columns by'), [['name', msg('Name')], ['position', msg('Position')]]),
      bool('source', msg('Add a column naming the source file')),
      delimiterIn(),
      delimiterOut('same'),
    ],
    run: async (files, o) => {
      if (files.reduce((n, f) => n + f.bytes.length, 0) > 100_000_000) throw new ToolError(t('The result would be too large.'));
      const tables = [];
      for (const file of files) tables.push(await readCsv(fileToText(file), { delimiter: o.delimiter }));
      const merged = stackTables(tables, { match: o.match, sources: o.source ? files.map((f) => f.name) : null });
      return writeCsv(merged, { delimiter: outputDelimiter(o.output, tables[0]) });
    },
    view,
    example: { in: 'name,qty\nfig,2', opts: { source: true }, out: 'source,name,qty\ninput.txt,fig,2' },
  }),
  base('csv-split', msg('CSV Splitter'), msg('Split a large CSV into several files by row count, or one file for each value in a column.'), ['split csv', 'chunk', 'divide', 'partition'], {
    opts: [
      select('by', msg('Split by'), [['rows', msg('Number of rows')], ['column', msg('Values in a column')]]),
      { id: 'size', type: 'int', label: msg('Rows per file'), default: 1000, min: 1, max: 10_000_000 },
      columnsOpt('column', msg('Column')),
      delimiterIn(),
      delimiterOut('same'),
    ],
    live: false,
    run: async (input, o) => {
      const table = await readCsv(input, { delimiter: o.delimiter });
      const delimiter = outputDelimiter(o.output, table);
      const parts = splitTable(table, o);
      const used = new Set();
      const files = [];
      for (const [i, part] of parts.entries()) {
        const stem = part.name ? safePath(part.name).replace(/\//g, '-').slice(0, 80) : `part-${String(i + 1).padStart(String(MAX_PARTS).length - 1, '0')}`;
        files.push(makeFile(uniqueName(`${stem}.${extensionFor(delimiter)}`, used), await writeCsv({ header: table.header, rows: part.rows }, { delimiter })));
      }
      return files;
    },
    example: { in: 'city,n\nRome,1\nOslo,2\nRome,3', opts: { by: 'column', column: 'city' }, out: 'city,n\nRome,1\nRome,3\ncity,n\nOslo,2' },
  }),
  change('csv-group', msg('CSV Group and Total'), msg('Group CSV rows by one or more columns and get counts, sums, averages and more.'), ['group by', 'aggregate', 'subtotal', 'summarize', 'sum column'],
    [columnsOpt('by', msg('Group by columns')), columnsOpt('values', msg('Columns to summarize')),
      bool('sum', msg('Sum'), true), ...SUMMARIES.filter((k) => k !== 'sum').map((k) => bool(k, SUMMARY_LABELS[k]))],
    (table, o) => groupTable(table, { by: o.by, values: o.values, kinds: SUMMARIES.filter((k) => o[k]) }),
    { in: 'team,pts\na,2\nb,5\na,3', opts: { by: 'team', values: 'pts' }, out: 'team,rows,sum_pts\na,2,5\nb,1,5' }),
  change('csv-pivot', msg('CSV Pivot Table'), msg('Build a pivot table: one column down the side, another across the top, and totals in the cells.'), ['pivot', 'crosstab', 'cross tabulation', 'summarize'],
    [columnsOpt('rows', msg('Row column')), columnsOpt('columns', msg('Column column')), columnsOpt('values', msg('Value column')),
      select('kind', msg('Summary'), SUMMARIES.map((k) => [k, SUMMARY_LABELS[k]]), 'sum'), bool('totals', msg('Add totals'), true)],
    (table, o) => pivotTable(table, o),
    { in: 'who,month,n\nann,jan,1\nbob,jan,2\nann,feb,3', opts: { rows: 'who', columns: 'month', values: 'n' }, out: 'who,feb,jan,Total\nann,3,1,4\nbob,,2,2\nTotal,3,3,6' }),
  change('csv-rename-columns', msg('CSV Column Renamer'), msg('Rename CSV headers one by one, or restyle them all as snake_case, camelCase and more.'), ['rename header', 'headers', 'snake case columns'],
    [{ id: 'renames', type: 'textarea', label: msg('Renames, one “old = new” per line'), default: '' },
      select('style', msg('Header style'), [['keep', msg('Leave as is')], ['trim', msg('Tidy spaces')], ['lower', msg('lowercase')], ['upper', msg('UPPERCASE')], ['snake', 'snake_case'], ['kebab', 'kebab-case'], ['camel', 'camelCase']])],
    (table, o) => renameColumns(table, o),
    { in: 'First Name,E-mail\nAda,a@example.com', opts: { renames: 'E-mail = Email Address', style: 'snake' }, out: 'first_name,email_address\nAda,a@example.com' }),
  change('csv-add-column', msg('CSV Calculated Column'), msg('Add a CSV column made from other columns, by joining text or doing math such as {price} * {qty}.'), ['add column', 'formula', 'computed column', 'calculate', 'concatenate columns'],
    [text('title', msg('New column name'), 'total'),
      text('formula', msg('Formula'), '', { placeholder: '{price} * {qty}', help: msg('Put column names or numbers in braces.') }),
      select('kind', msg('Result'), [['text', msg('Join as text')], ['math', msg('Calculate')]]),
      select('position', msg('Position'), [['end', msg('At the end')], ['start', msg('At the start')]])],
    (table, o) => addColumn(table, o),
    { in: 'item,price,qty\nfig,0.1,3\nyam,2,', opts: { formula: '{price} * {qty}', kind: 'math' }, out: 'item,price,qty,total\nfig,0.1,3,0.3\nyam,2,,' }),
  change('csv-find-replace', msg('CSV Find and Replace'), msg('Find and replace text in chosen CSV columns, with optional regular expressions.'), ['search replace', 'substitute', 'regex'],
    [columnsOpt('columns', msg('Columns to search')), text('find', msg('Text to find')), text('replace', msg('Replacement text')),
      bool('regex', msg('Regular expression')), bool('sensitive', msg('Match case')), bool('whole', msg('Match the whole cell'))],
    (table, o) => replaceInColumns(table, o),
    { in: 'a,b\ncat,cat\ncategory,x', opts: { columns: 'a', find: 'cat', replace: 'dog', whole: true }, out: 'a,b\ndog,cat\ncategory,x' }),
  change('csv-clean', msg('CSV Cleaner'), msg('Trim cells, remove empty rows and columns, and fill blank cells with a value or the one above.'), ['trim cells', 'fill blanks', 'fill down', 'remove empty rows', 'tidy'],
    [bool('trim', msg('Trim spaces around cells'), true), bool('collapse', msg('Collapse repeated spaces')),
      bool('dropRows', msg('Remove empty rows'), true), bool('dropColumns', msg('Remove empty columns')),
      select('fill', msg('Fill blank cells'), [['none', msg('Leave blank')], ['value', msg('With a value')], ['above', msg('With the value above')]]),
      text('fillValue', msg('Fill value')), columnsOpt('columns', msg('Columns to fill (blank for all)'))],
    (table, o) => cleanTable(table, o),
    { in: 'a,b,c\n x ,1,\n,,\ny,,', opts: { fill: 'above', columns: 'b', dropColumns: true }, out: 'a,b\nx,1\ny,1' }),
  base('csv-validate', msg('CSV Validator'), msg('Find broken CSV: unclosed quotes, rows with missing or extra columns, repeated headers and risky cells.'), ['check csv', 'lint', 'broken rows', 'verify'], {
    opts: [delimiterIn(), headerOpt(), select('format', msg('Output'), [['report', msg('Readable report')], ['json', 'JSON']])],
    run: (input, o) => {
      const delimiter = o.delimiter === 'auto' ? '' : o.delimiter === 'tab' ? '\t' : o.delimiter;
      return emit(checkCsv(createReport(t('CSV check')), input, { delimiter, header: o.header }), o.format);
    },
    view: reportView,
    example: { in: 'a,a,c\n1,2\n1,"x,3', match: /never closed[\s\S]*Column names used more than once/ },
  }),

  // ---- Excel -----------------------------------------------------------------
  base('xlsx-to-csv', msg('Excel to CSV'), msg('Convert an .xlsx workbook to CSV or TSV, one sheet or all of them. Your file stays on your device.'), ['xlsx', 'excel', 'xlsx to tsv', 'workbook', 'convert'], {
    in: 'file',
    accept: '.xlsx,.xlsm',
    opts: [text('sheet', msg('Sheet name or number (blank for all)')), delimiterOut(','), bool('dates', msg('Show dates as dates'), true), bool('safe', msg('Neutralise spreadsheet formulas'))],
    run: async (file, o) => {
      const sheets = await readXlsx(file.bytes, { dates: o.dates });
      const wanted = o.sheet.trim();
      let picked = sheets;
      if (wanted) {
        const hit = sheets.find((s) => s.name.toLowerCase() === wanted.toLowerCase()) || (/^\d+$/.test(wanted) ? sheets[Number(wanted) - 1] : undefined);
        if (!hit) throw new ToolError(t('There is no sheet “{name}”. The sheets are: {list}', { name: wanted, list: sheets.map((s) => s.name).join(', ') }));
        picked = [hit];
      }
      const write = (s) => writeCsv({ rows: s.rows }, { delimiter: o.output, header: false, safe: o.safe });
      if (picked.length === 1) return write(picked[0]);
      const used = new Set();
      const files = [];
      for (const s of picked) files.push(makeFile(uniqueName(`${safePath(s.name).replace(/\//g, '-')}.${extensionFor(o.output)}`, used), await write(s)));
      return files;
    },
    // The test suite builds a workbook and reads it back.
    example: { node: false },
  }),
  base('csv-to-xlsx', msg('CSV to Excel'), msg('Turn CSV or TSV files into an .xlsx workbook, one sheet per file. Cells never become formulas.'), ['xlsx', 'excel', 'tsv to xlsx', 'workbook', 'convert'], {
    in: 'files',
    accept: '.csv,.tsv,.txt,text/csv,text/tab-separated-values',
    opts: [delimiterIn(), bool('numbers', msg('Store plain numbers as numbers'), true), bool('bold', msg('Bold the first row'), true)],
    live: false,
    run: async (files, o) => {
      if (files.reduce((n, f) => n + f.bytes.length, 0) > 50_000_000) throw new ToolError(t('The result would be too large.'));
      const sheets = [];
      for (const file of files) {
        const table = asTable((await parseCsv(fileToText(file), o.delimiter)).rows, false);
        sheets.push({ name: files.length > 1 ? file.name.replace(/\.[^.]*$/, '') : 'Sheet1', rows: table.rows });
      }
      return writeXlsx(sheets, { numbers: o.numbers, bold: o.bold, name: files.length === 1 && files[0].name !== 'input.txt' ? renameExt(files[0].name, 'xlsx') : 'table.xlsx' });
    },
    example: { in: 'a,b\n1,2', node: false },
  }),
];

