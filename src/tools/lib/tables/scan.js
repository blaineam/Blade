// A forgiving CSV reader that remembers where everything was. It reads quoted cells that span
// lines, and notes each thing a strict reader would reject.

/**
 * @returns {{records: {cells: string[], line: number}[], problems: {kind: 'unclosed'|'stray'|'after', line: number}[]}}
 * `unclosed`: a quoted cell never ends. `stray`: a quote inside an unquoted cell.
 * `after`: text follows a closing quote.
 */
export function scan(text, delimiter) {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const records = [];
  const problems = [];
  let cells = [];
  let line = 1;
  let start = 1;
  let i = 0;
  const end = source.length;
  const endRecord = () => {
    records.push({ cells, line: start });
    cells = [];
  };
  while (i < end) {
    let cell = '';
    if (source[i] === '"') {
      const opened = line;
      i++;
      let closed = false;
      while (i < end) {
        const c = source[i];
        if (c === '"') {
          if (source[i + 1] === '"') { cell += '"'; i += 2; continue; }
          i++;
          closed = true;
          break;
        }
        if (c === '\n') line++;
        cell += c;
        i++;
      }
      if (!closed) problems.push({ kind: 'unclosed', line: opened });
      else if (i < end && source[i] !== '\n' && source[i] !== '\r' && !source.startsWith(delimiter, i)) problems.push({ kind: 'after', line });
    }
    // The rest of an unquoted cell, or whatever trails a closing quote.
    let from = i;
    while (i < end && source[i] !== '\n' && source[i] !== '\r' && !source.startsWith(delimiter, i)) i++;
    const rest = source.slice(from, i);
    if (rest.includes('"') && source[from - 1] !== '"') problems.push({ kind: 'stray', line });
    cell += rest;
    cells.push(cell);
    if (i >= end) break;
    if (source.startsWith(delimiter, i)) {
      i += delimiter.length;
      // A delimiter at the very end leaves one more, empty, cell.
      if (i >= end) cells.push('');
      continue;
    }
    if (source[i] === '\r' && source[i + 1] === '\n') i++;
    i++;
    line++;
    endRecord();
    start = line;
  }
  if (cells.length) endRecord();
  return { records, problems };
}

/** The delimiter a file most likely uses. A tab in the first line settles it. */
export function sniffDelimiter(text) {
  const first = /^[^\r\n]*/.exec(text)[0].replace(/"(?:[^"]|"")*"/g, '');
  if (first.includes('\t')) return '\t';
  const count = (d) => first.split(d).length - 1;
  return [',', ';', '|'].reduce((best, d) => (count(d) > count(best) ? d : best), ',');
}
