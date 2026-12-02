// Code: formatters (Prettier, sql-formatter and WebAssembly builds of language formatters),
// minifiers and source converters.
import { t, msg } from '../core/i18n.js';
import { ToolError, formatBytes, utf8 } from '../core/values.js';
import { htmlTokens, decodeEntities, escapeHtml } from './data.js';

const unwrap = (m) => m.default || m;
const isNode = () => typeof process !== 'undefined' && !!process.versions?.node;

let shimUsers = 0;
/**
 * The HTML minifier's CSS dependency reads `process` as soon as it loads, even though CSSO does
 * the CSS work here. A minimal stand-in exists only while the minifier runs; `versions` stays empty so that nothing
 * mistakes the page for Node.
 */
async function withProcess(fn) {
  if (shimUsers === 0 && typeof globalThis.process !== 'undefined') return fn();
  if (shimUsers++ === 0) {
    globalThis.process = { env: {}, versions: {}, platform: 'browser', cwd: () => '/', nextTick: (f, ...args) => queueMicrotask(() => f(...args)) };
  }
  try {
    return await fn();
  } finally {
    if (--shimUsers === 0) delete globalThis.process;
  }
}

const need = (source) => {
  const text = String(source);
  if (!text.trim()) throw new ToolError(t('There is no input.'));
  return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
};

const MAX_SOURCE = 3_000_000;
const sized = (source) => {
  const text = need(source);
  if (text.length > MAX_SOURCE) throw new ToolError(t('That input is too large for this tool.'));
  return text;
};

/** Library errors keep their first line (which holds the position) and lose the long code frame. */
function syntaxError(language, error) {
  if (error instanceof ToolError) return error;
  let detail = String(error?.message || error).split('\n')[0].slice(0, 300);
  if (error?.line != null && !/\d/.test(detail)) detail += ` (${error.line}:${error.col ?? error.column ?? 1})`;
  return new ToolError(t('Could not read the {language} code: {error}', { language, error: detail }));
}

// ---- Prettier -------------------------------------------------------------------------------

const PLUGINS = {
  babel: () => import('prettier/plugins/babel'),
  estree: () => import('prettier/plugins/estree'),
  typescript: () => import('prettier/plugins/typescript'),
  postcss: () => import('prettier/plugins/postcss'),
  html: () => import('prettier/plugins/html'),
  markdown: () => import('prettier/plugins/markdown'),
  yaml: () => import('prettier/plugins/yaml'),
  graphql: () => import('prettier/plugins/graphql'),
  angular: () => import('prettier/plugins/angular'),
  xml: () => import('@prettier/plugin-xml'),
  php: () => import('@prettier/plugin-php/standalone'),
};
const loadPlugins = (names) => Promise.all(names.map(async (n) => unwrap(await PLUGINS[n]())));

const WEB = ['babel', 'estree', 'typescript', 'postcss', 'html'];

async function pretty(source, parser, plugins, options, language) {
  const [prettier, loaded] = await Promise.all([import('prettier/standalone'), loadPlugins(plugins)]);
  try {
    return await prettier.format(source, { ...options, parser, plugins: loaded });
  } catch (error) { throw syntaxError(language, error); }
}

async function parseCode(source, parser) {
  const [prettier, plugins] = await Promise.all([import('prettier/standalone'), loadPlugins(['babel', 'estree', 'typescript'])]);
  return prettier.__debug.parse(source, { parser, plugins });
}

const common = (o) => ({
  printWidth: o.width, useTabs: o.indent === 'tab', tabWidth: o.indent === 'tab' ? 4 : Number(o.indent),
});

const indentOpt = (def = '2') => ({ id: 'indent', type: 'select', label: msg('Indent'), default: def,
  choices: [['2', msg('2 spaces')], ['4', msg('4 spaces')], ['tab', msg('Tab')]] });
const widthOpt = (def = 80) => ({ id: 'width', type: 'int', label: msg('Line width'), default: def, min: 20, max: 1000 });
const semiOpt = () => ({ id: 'semi', type: 'bool', label: msg('Semicolons'), default: true });
const singleOpt = (def = false) => ({ id: 'single', type: 'bool', label: msg('Single quotes'), default: def });
const trailingOpt = () => ({ id: 'trailing', type: 'select', label: msg('Trailing commas'), default: 'all',
  choices: [['all', msg('Everywhere possible')], ['es5', 'ES5'], ['none', msg('None')]] });
const scriptOpts = () => [indentOpt(), widthOpt(), semiOpt(), singleOpt(), trailingOpt()];
const scriptSettings = (o) => ({ ...common(o), semi: o.semi, singleQuote: o.single, trailingComma: o.trailing });
const markupOpts = () => [indentOpt(), widthOpt(),
  { id: 'whitespace', type: 'select', label: msg('Whitespace sensitivity'), default: 'css', choices: [['css', msg('Follow CSS display')], ['strict', msg('Strict')], ['ignore', msg('Ignore')]] }];
const markupSettings = (o) => ({ ...common(o), htmlWhitespaceSensitivity: o.whitespace });

const tool = (id, name, desc, tags, rest) => ({ id, name, cat: 'code', desc, tags, eachLine: false, ...rest });

const formatter = (id, name, desc, tags, { language, parser, plugins, opts, settings, example }) => tool(id, name, desc,
  ['format', 'formatter', 'prettify', 'beautify', 'pretty print', ...tags], {
    opts,
    run: (input, o) => pretty(sized(input), typeof parser === 'function' ? parser(o) : parser, plugins, settings(o), language),
    example,
  });

// ---- WebAssembly formatters -------------------------------------------------------------------

const modules = new Map();

/**
 * Each package's web build is initialised with explicit bytes: a URL from the site in a browser,
 * the file from node_modules under Node.
 */
function wasmModule(key, load, file, nodeSpec, ctx) {
  if (!modules.has(key)) {
    modules.set(key, (async () => {
      const m = await load();
      let source;
      if (isNode()) {
        const { readFile } = await import('node:fs/promises');
        source = await readFile(new URL(import.meta.resolve(nodeSpec)));
      } else source = ctx.asset(file);
      await m.default(source);
      return m;
    })().catch((error) => {
      modules.delete(key);
      throw new ToolError(t('The formatter could not be loaded: {error}', { error: error.message }));
    }));
  }
  return modules.get(key);
}

const gofmt = (ctx) => wasmModule('go', () => import('@wasm-fmt/gofmt/web'), 'wasm/gofmt.wasm', '@wasm-fmt/gofmt/wasm', ctx);
const ruff = (ctx) => wasmModule('python', () => import('@wasm-fmt/ruff_fmt/web'), 'wasm/ruff_fmt.wasm', '@wasm-fmt/ruff_fmt/wasm', ctx);
const shfmt = (ctx) => wasmModule('shell', () => import('@wasm-fmt/shfmt/web'), 'wasm/shfmt.wasm', '@wasm-fmt/shfmt/wasm', ctx);
const clang = (ctx) => wasmModule('clang', () => import('@wasm-fmt/clang-format/web'), 'wasm/clang-format.wasm', '@wasm-fmt/clang-format/wasm', ctx);

function runWasm(language, fn) {
  try { return fn(); } catch (error) { throw syntaxError(language, error); }
}

const wasmFormatter = (id, name, desc, tags, rest) => tool(id, name, desc, ['format', 'formatter', 'prettify', 'beautify', ...tags], rest);

const clangFormatter = (id, name, desc, tags, language, file, defaultStyle, example) => wasmFormatter(id, name, desc, ['clang-format', ...tags], {
  opts: [
    { id: 'style', type: 'select', label: msg('Style'), default: defaultStyle, choices: ['LLVM', 'Google', 'Chromium', 'Mozilla', 'WebKit', 'Microsoft', 'GNU'] },
    { id: 'indent', type: 'select', label: msg('Indent'), default: 'style', choices: [['style', msg('From the style')], ['2', msg('2 spaces')], ['4', msg('4 spaces')], ['tab', msg('Tab')]] },
    { id: 'width', type: 'int', label: msg('Line width (0 = from the style)'), default: 0, min: 0, max: 1000 },
  ],
  run: async (input, o, ctx) => {
    const source = sized(input);
    const m = await clang(ctx);
    const style = [`BasedOnStyle: ${o.style}`];
    if (o.indent === 'tab') style.push('UseTab: ForIndentation', 'IndentWidth: 4', 'TabWidth: 4');
    else if (o.indent !== 'style') style.push(`IndentWidth: ${Number(o.indent)}`, 'UseTab: Never');
    if (o.width) style.push(`ColumnLimit: ${o.width}`);
    return runWasm(language, () => m.format(source, file, `{${style.join(', ')}}`));
  },
  example,
});

// ---- Java (Prettier plugin backed by a tree-sitter grammar) ---------------------------------

let javaPlugin;
function loadJava(ctx) {
  javaPlugin ||= (async () => {
    if (!isNode()) {
      // The plugin finds its two .wasm files next to its own module, which a bundle does not have,
      // so both lookups are pointed at the copies in the site's wasm/ folder.
      const { Parser, Language } = await import('web-tree-sitter');
      const init = Parser.init;
      Parser.init = (options) => init.call(Parser, { ...options, locateFile: () => ctx.asset('wasm/web-tree-sitter.wasm') });
      const load = Language.load;
      Language.load = (source) => load.call(Language, /tree-sitter-java/.test(String(source)) ? ctx.asset('wasm/tree-sitter-java.wasm') : source);
    }
    return unwrap(await import('prettier-plugin-java'));
  })().catch((error) => {
    javaPlugin = undefined;
    throw new ToolError(t('The formatter could not be loaded: {error}', { error: error.message }));
  });
  return javaPlugin;
}

// ---- SQL ------------------------------------------------------------------------------------

const SQL_DIALECTS = [
  ['sql', msg('Standard')], ['postgresql', 'PostgreSQL'], ['mysql', 'MySQL'], ['mariadb', 'MariaDB'], ['sqlite', 'SQLite'],
  ['transactsql', 'SQL Server (T-SQL)'], ['plsql', 'Oracle PL/SQL'], ['bigquery', 'BigQuery'], ['snowflake', 'Snowflake'],
  ['redshift', 'Redshift'], ['clickhouse', 'ClickHouse'], ['duckdb', 'DuckDB'], ['db2', 'Db2'], ['db2i', 'Db2 for i'],
  ['hive', 'Hive'], ['spark', 'Spark'], ['trino', 'Trino'], ['tidb', 'TiDB'], ['singlestoredb', 'SingleStore'], ['n1ql', 'N1QL'],
];

/** Splits SQL into strings, quoted names, comments, whitespace, words and single characters. */
function sqlTokens(source, mysql) {
  const single = mysql ? "'(?:[^'\\\\]|\\\\[\\s\\S]|'')*(?:'|$)" : "'(?:[^']|'')*(?:'|$)";
  const double = mysql ? '"(?:[^"\\\\]|\\\\[\\s\\S]|"")*(?:"|$)' : '"(?:[^"]|"")*(?:"|$)';
  const pattern = new RegExp([
    '(?<space>\\s+)',
    `(?<comment>--[^\\n]*|\\/\\*[\\s\\S]*?(?:\\*\\/|$)${mysql ? '|#[^\\n]*' : ''})`,
    `(?<text>[Ee]'(?:[^'\\\\]|\\\\[\\s\\S]|'')*(?:'|$)|${single}|${double}|\`(?:[^\`]|\`\`)*(?:\`|$)|\\[[^\\]\\n]{0,1000}\\]|\\$(?<tag>(?:[A-Za-z_]\\w{0,62})?)\\$[\\s\\S]*?(?:\\$\\k<tag>\\$|$))`,
    '(?<word>[\\p{L}\\p{N}_$@#]+|[\\s\\S])',
  ].join('|'), 'gu');
  const out = [];
  for (const m of source.matchAll(pattern)) {
    const g = m.groups;
    out.push({ type: g.space !== undefined ? 'space' : g.comment !== undefined ? 'comment' : g.text !== undefined ? 'text' : 'word', raw: m[0] });
  }
  return out;
}

function minifySql(source, mysql) {
  let out = '';
  let gap = false;
  let previous = '';
  for (const { type, raw } of sqlTokens(source, mysql)) {
    // Optimizer hints and MySQL's executable comments change meaning, so they stay.
    if (type === 'space' || (type === 'comment' && !/^\/\*[!+]/.test(raw))) { gap = true; continue; }
    if (gap && out && !/^[,;()=]$/.test(previous) && !/^[,;()=]$/.test(raw)) out += ' ';
    out += raw;
    previous = raw;
    gap = false;
  }
  return out;
}

// ---- minifiers ------------------------------------------------------------------------------

function minifyXml(source, keepComments) {
  const pattern = /(<!\[CDATA\[[\s\S]*?(?:\]\]>|$))|(<!--[\s\S]*?(?:-->|$))|(<\?[\s\S]*?(?:\?>|$))|(<!DOCTYPE(?:[^[>]|\[[^\]]*\])*>?)|(<(?:[^<>"']|"[^"]*"|'[^']*')*>?)|([^<]+)/gi;
  const tokens = [];
  for (const m of source.matchAll(pattern)) {
    const type = m[1] ? 'cdata' : m[2] ? 'comment' : m[3] || m[4] ? 'decl' : m[5] ? 'tag' : 'text';
    if (type === 'comment' && !keepComments) continue;
    const last = tokens.at(-1);
    if (type === 'text' && last?.type === 'text') last.raw += m[0];
    else tokens.push({ type, raw: m[0] });
  }
  const isOpen = (x) => x?.type === 'tag' && !x.raw.startsWith('</') && !x.raw.endsWith('/>');
  const isClose = (x) => x?.type === 'tag' && x.raw.startsWith('</');
  const preserve = [];
  let out = '';
  tokens.forEach((token, i) => {
    let { raw } = token;
    if (token.type === 'text' && !raw.trim()) {
      // Whitespace that is the whole content of an element is data; between elements it is layout.
      if (preserve.at(-1) || (isOpen(tokens[i - 1]) && isClose(tokens[i + 1]))) out += raw;
      return;
    }
    if (token.type === 'tag') {
      if (isClose(token)) preserve.pop();
      else if (isOpen(token)) {
        const space = /\sxml:space\s*=\s*["'](preserve|default)["']/.exec(raw);
        preserve.push(space ? space[1] === 'preserve' : !!preserve.at(-1));
      }
      raw = raw.replace(/("[^"]*"|'[^']*')|\s+/g, (m, quoted) => quoted || ' ').replace(/ (\/?>)$/, '$1');
    }
    out += raw;
  });
  return out.trim();
}

function minifyGraphql(source) {
  const pattern = /("""(?:\\"""|(?!""")[\s\S])*(?:"""|$)|"(?:\\.|[^"\\\n])*"?)|(#[^\n\r]*)|([\s,\ufeff]+)|(\.\.\.|-?\d[\w.+-]*|[A-Za-z_]\w*|[\s\S])/g;
  let out = '';
  let previous = false;
  for (const m of source.matchAll(pattern)) {
    if (m[2] !== undefined || m[3] !== undefined) continue;
    const raw = m[1] ?? m[4];
    const wordLike = /^[\w-]/.test(raw);
    // A space is only needed where two names or numbers would otherwise merge.
    if (previous && (wordLike || raw === '...') && /[\w]$/.test(out) && (wordLike || /\d$/.test(out))) out += ' ';
    out += raw;
    previous = /\w$/.test(raw);
  }
  return out;
}

const savingsView = (el, output, o, { h, input }) => {
  if (typeof output !== 'string' || typeof input !== 'string' || !input) return;
  const before = utf8(input).length;
  const after = utf8(output).length;
  const stat = (value, label) => h('div.stat', h('strong', value), h('span', label));
  el.append(h('div.stats-grid',
    stat(formatBytes(before), t('Original')),
    stat(formatBytes(after), t('Result')),
    stat(`${(((before - after) / before) * 100).toFixed(1)}%`, t('Saved'))));
};

const minifier = (id, name, desc, tags, rest) => tool(id, name, desc, ['minify', 'minifier', 'compress', 'minimize', ...tags], { view: savingsView, ...rest });

// ---- TypeScript type stripping --------------------------------------------------------------

const SKIP_KEYS = new Set(['loc', 'range', 'comments', 'tokens', 'parent', 'extra', 'leadingComments', 'trailingComments', 'innerComments']);
const isNodeObject = (v) => v && typeof v === 'object' && typeof v.type === 'string';
function childNodes(node) {
  const out = [];
  for (const key of Object.keys(node)) {
    if (SKIP_KEYS.has(key)) continue;
    const v = node[key];
    if (Array.isArray(v)) { for (const x of v) if (isNodeObject(x)) out.push(x); } else if (isNodeObject(v)) out.push(v);
  }
  return out;
}
const startOf = (n) => n.range?.[0] ?? n.start;
const endOf = (n) => n.range?.[1] ?? n.end;

/** Blank out comments so keyword searches cannot match inside them. */
function maskComments(code, comments = []) {
  let out = code;
  for (const c of comments) out = out.slice(0, startOf(c)) + ' '.repeat(endOf(c) - startOf(c)) + out.slice(endOf(c));
  return out;
}

const TYPE_ONLY = new Set(['TSInterfaceDeclaration', 'TSTypeAliasDeclaration', 'TSDeclareFunction', 'TSNamespaceExportDeclaration']);
const typeOnly = (n) => !!n && (TYPE_ONLY.has(n.type) || n.declare === true || n.importKind === 'type' && n.type !== 'ImportSpecifier'
  || (n.type === 'TSModuleDeclaration' && (!n.body || (n.body.body || []).every((s) => typeOnly(s.type === 'ExportNamedDeclaration' ? s.declaration : s)))));

async function stripTypes(source) {
  let parsed;
  try { parsed = await parseCode(source, 'typescript'); } catch (error) { throw syntaxError('TypeScript', error); }
  const code = parsed.text ?? source;
  const masked = maskComments(code, parsed.ast.comments);
  const edits = [];
  const cut = (from, to, text = '') => edits.push({ from, to, text });
  const unsupported = (what, node) => {
    const line = code.slice(0, startOf(node)).split('\n').length;
    throw new ToolError(t('Line {line}: {feature} cannot be converted by removing types.', { line, feature: what }));
  };
  const cutChar = (char, from, limit) => {
    const at = masked.indexOf(char, from);
    if (at >= 0 && at < limit) cut(at, at + 1);
  };

  const enumCode = (node) => {
    const name = node.id.name;
    const members = node.body?.members || node.members || [];
    const seen = new Set();
    let next = 0;
    const lines = members.map((m) => {
      const key = m.id.name ?? m.id.value;
      let value;
      if (m.initializer) {
        const init = m.initializer;
        // References to earlier members are qualified, since they are no longer in scope.
        const refs = [];
        const find = (n, parent) => {
          if (n.type === 'Identifier' && seen.has(n.name) && !(parent?.type === 'MemberExpression' && parent.property === n && !parent.computed)) refs.push(n);
          childNodes(n).forEach((c) => find(c, n));
        };
        find(init, null);
        value = code.slice(startOf(init), endOf(init));
        for (const ref of refs.sort((a, b) => startOf(b) - startOf(a))) {
          value = value.slice(0, startOf(ref) - startOf(init)) + `${name}.${ref.name}` + value.slice(endOf(ref) - startOf(init));
        }
        const literal = /^-?\s*(\d[\d_]*(\.\d+)?|0[xX][\da-fA-F]+)$/.test(value);
        next = literal ? Number(value.replace(/[_\s]/g, '')) + 1 : null;
        if (typeof init.value === 'string' || init.type === 'TemplateLiteral') {
          seen.add(key);
          return `  ${name}[${JSON.stringify(key)}] = ${value};`;
        }
      } else {
        if (next === null) unsupported('enum', m);
        value = String(next++);
      }
      seen.add(key);
      return `  ${name}[(${name}[${JSON.stringify(key)}] = ${value})] = ${JSON.stringify(key)};`;
    });
    return `var ${name};\n(function (${name}) {\n${lines.join('\n')}\n})(${name} || (${name} = {}));`;
  };

  const modifiers = (node, key) => {
    const from = node.decorators?.length ? endOf(node.decorators.at(-1)) : startOf(node);
    const to = startOf(key);
    for (const m of masked.slice(from, to).matchAll(/\b(public|private|protected|readonly|override|abstract)\b\s*/g)) cut(from + m.index, from + m.index + m[0].length);
  };

  const constructorFields = (fn) => {
    const names = [];
    for (const p of fn.params) {
      if (p.type !== 'TSParameterProperty') continue;
      const inner = p.parameter.type === 'AssignmentPattern' ? p.parameter.left : p.parameter;
      modifiers(p, p.parameter);
      names.push(inner.name);
    }
    if (!names.length || !fn.body) return;
    const assignments = names.map((n) => `this.${n} = ${n};`).join(' ');
    const superCall = fn.body.body.find((s) => s.type === 'ExpressionStatement' && s.expression.type === 'CallExpression' && s.expression.callee.type === 'Super');
    const at = superCall ? endOf(superCall) : startOf(fn.body) + 1;
    cut(at, at, `${superCall ? ';' : ''} ${assignments}`);
  };

  const specifiers = (node, kindKey) => {
    const list = node.specifiers || [];
    const dropped = list.filter((s) => s[kindKey] === 'type');
    if (!dropped.length) return false;
    if (dropped.length === list.length) { cut(startOf(node), endOf(node)); return true; }
    const first = list[0];
    if (first.type === 'ImportDefaultSpecifier' && dropped.length === list.length - 1) {
      cut(endOf(first), masked.indexOf('}', endOf(list.at(-1))) + 1);
      return false;
    }
    for (const s of dropped) {
      const after = /^\s*,/.exec(masked.slice(endOf(s)));
      cut(startOf(s), endOf(s) + (after ? after[0].length : 0));
    }
    return false;
  };

  const stack = [parsed.ast];
  while (stack.length) {
    const node = stack.pop();
    const from = startOf(node);
    const to = endOf(node);
    if ((node.type === 'ExportNamedDeclaration' || node.type === 'ExportDefaultDeclaration') && (node.exportKind === 'type' || typeOnly(node.declaration))) {
      cut(from, to);
      continue;
    }
    if (typeOnly(node) || node.type === 'TSTypeAnnotation' || node.type === 'TSTypeParameterDeclaration' || node.type === 'TSTypeParameterInstantiation'
      || node.type === 'TSAbstractMethodDefinition' || node.type === 'TSAbstractPropertyDefinition' || node.type === 'TSAbstractAccessorProperty' || node.type === 'TSIndexSignature'
      || (node.type === 'MethodDefinition' && node.value?.type === 'TSEmptyBodyFunctionExpression')) {
      cut(from, to);
      continue;
    }
    if (node.type === 'ExportAllDeclaration' && node.exportKind === 'type') { cut(from, to); continue; }
    if (node.type === 'ImportDeclaration' && specifiers(node, 'importKind')) continue;
    if (node.type === 'ExportNamedDeclaration' && !node.declaration && specifiers(node, 'exportKind')) continue;
    if (node.type === 'TSModuleDeclaration') unsupported('namespace', node);
    if (node.type === 'TSEnumDeclaration') { cut(from, to, enumCode(node)); continue; }
    if (node.type === 'TSImportEqualsDeclaration') {
      const ref = node.moduleReference;
      const value = ref.type === 'TSExternalModuleReference' ? `require(${code.slice(startOf(ref.expression), endOf(ref.expression))})` : code.slice(startOf(ref), endOf(ref));
      cut(from, to, `const ${node.id.name} = ${value};`);
      continue;
    }
    if (node.type === 'TSExportAssignment') cut(from, startOf(node.expression), 'module.exports = ');
    if (node.type === 'TSAsExpression' || node.type === 'TSSatisfiesExpression') {
      const keyword = /\b(as|satisfies)\b/.exec(masked.slice(endOf(node.expression), to));
      if (keyword) cut(endOf(node.expression) + keyword.index, to);
    }
    if (node.type === 'TSNonNullExpression') cut(to - 1, to);
    if (node.type === 'TSTypeAssertion') cut(from, masked.lastIndexOf('>', startOf(node.expression)) + 1);

    if (node.type === 'ClassDeclaration' || node.type === 'ClassExpression') {
      if (node.abstract) {
        const m = /\babstract\s+/.exec(masked.slice(from, startOf(node.body)));
        if (m) cut(from + m.index, from + m.index + m[0].length);
      }
      if (node.implements?.length) {
        const head = node.superClass ? endOf(node.superClass) : node.id ? endOf(node.id) : from;
        const m = /\bimplements\b/.exec(masked.slice(head, startOf(node.body)));
        if (m) cut(head + m.index, startOf(node.body));
      }
    }
    if (node.type === 'MethodDefinition' || node.type === 'PropertyDefinition' || node.type === 'AccessorProperty') {
      modifiers(node, node.key);
      const limit = node.value ? startOf(node.value) : to;
      if (node.optional) cutChar('?', endOf(node.key), limit);
      if (node.definite) cutChar('!', endOf(node.key), limit);
    }
    if (node.type === 'Identifier' && node.optional) cutChar('?', from + node.name.length, to);
    if ((node.type === 'ObjectPattern' || node.type === 'ArrayPattern') && node.optional && node.typeAnnotation) {
      cut(masked.lastIndexOf('?', startOf(node.typeAnnotation)), startOf(node.typeAnnotation));
    }
    if (node.type === 'VariableDeclarator' && node.definite) cutChar('!', startOf(node.id), to);
    if (node.params?.[0]?.type === 'Identifier' && node.params[0].name === 'this') {
      const p = node.params[0];
      const after = /^\s*,\s*/.exec(masked.slice(endOf(p)));
      cut(startOf(p), endOf(p) + (after ? after[0].length : 0));
    }
    if (node.type === 'MethodDefinition' && node.kind === 'constructor') constructorFields(node.value);
    stack.push(...childNodes(node));
  }

  edits.sort((a, b) => a.from - b.from || b.to - a.to);
  let out = '';
  let at = 0;
  for (const e of edits) {
    if (e.from < at) continue;
    out += code.slice(at, e.from) + e.text;
    at = e.to;
  }
  return out + code.slice(at);
}

// ---- comment stripping ----------------------------------------------------------------------

const LICENSE = /^\/\*!|^<!--!|^<!--\[if|<!\[endif\]|@license|@preserve|@cc_on/;

const SCANNERS = {
  css: () => /("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|url\(\s*[^"'\s)][^)\n]{0,4000}\))|(\/\*[\s\S]*?(?:\*\/|$))/gi,
  scss: () => /("(?:\\.|[^"\\\n])*"?|'(?:\\.|[^'\\\n])*'?|url\(\s*[^"'\s)][^)\n]{0,4000}\))|(\/\*[\s\S]*?(?:\*\/|$)|\/\/[^\n]*)/gi,
  clike: () => /(@"(?:[^"]|"")*"?|"""[\s\S]*?(?:"""|$)|R"(?<d>[^()\s\\"]{0,16})\([\s\S]*?(?:\)\k<d>"|$)|`[^`]*`?|"(?:\\.|[^"\\\n])*"?|'(?:\\(?:u\{[0-9a-fA-F]{1,6}\}|[^\n][0-9a-fA-F]{0,8})|[^'\\\n])')|(\/\/[^\n]*|\/\*[\s\S]*?(?:\*\/|$))/g,
  php: () => /("(?:\\[\s\S]|[^"\\])*"?|'(?:\\[\s\S]|[^'\\])*'?)|(\/\/[^\n]*?(?=\?>|\n|$)|#(?!\[)[^\n]*?(?=\?>|\n|$)|\/\*[\s\S]*?(?:\*\/|$))/g,
  python: () => /("""(?:\\[\s\S]|(?!""")[^\\])*(?:"""|$)|'''(?:\\[\s\S]|(?!''')[^\\])*(?:'''|$)|"(?:\\[\s\S]|[^"\\\n])*"?|'(?:\\[\s\S]|[^'\\\n])*'?)|(#[^\n]*)/g,
  yaml: () => /("(?:\\[\s\S]|[^"\\\n])*"|(?<![\w])'(?:[^'\n]|'')*'|(?<=\S)#)|(#[^\n]*)/g,
};

/** Comment spans [start, end] in shell source, aware of quotes and here-documents. */
function shellComments(s) {
  const spans = [];
  const heredocs = [];
  let quote = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === '\\' && quote !== "'") i++;
      else if (c === quote.at(-1)) quote = '';
      continue;
    }
    if (c === '\\') i++;
    else if (c === "'") quote = s[i - 1] === '$' ? "$'" : "'";
    else if (c === '"' || c === '`') quote = c;
    else if (c === '#' && (i === 0 || /[\s;|&()]/.test(s[i - 1]))) {
      let end = s.indexOf('\n', i);
      if (end < 0) end = s.length;
      spans.push([i, end]);
      i = end - 1;
    } else if (c === '<' && s[i + 1] === '<' && s[i + 2] !== '<' && s[i - 1] !== '<') {
      const m = /<<(-?)[ \t]*\\?(["']?)([A-Za-z_]\w*)\2/y;
      m.lastIndex = i;
      const hit = m.exec(s);
      if (hit) {
        heredocs.push({ tabs: !!hit[1], word: hit[3] });
        i = m.lastIndex - 1;
      }
    } else if (c === '\n' && heredocs.length) {
      let at = i + 1;
      while (heredocs.length && at <= s.length) {
        let end = s.indexOf('\n', at);
        if (end < 0) end = s.length;
        let line = s.slice(at, end);
        if (heredocs[0].tabs) line = line.replace(/^\t+/, '');
        if (line === heredocs[0].word) heredocs.shift();
        at = end + 1;
      }
      i = at - 2;
    }
  }
  return spans;
}

/** Remove the spans, dropping lines that become empty because of it. */
function removeSpans(source, spans, tidy) {
  const parts = [];
  const blank = /^[ \t\r]*$/;
  // Whether the output line being built already holds something besides indentation.
  let content = false;
  let last = '';
  let at = 0;
  const append = (text) => {
    if (!text) return;
    parts.push(text);
    const newline = text.lastIndexOf('\n');
    const tail = text.slice(newline + 1);
    content = newline >= 0 ? !blank.test(tail) : content || !blank.test(tail);
    last = text.at(-1);
  };
  const trimEnd = (text) => {
    let end = text.length;
    while (end && (text[end - 1] === ' ' || text[end - 1] === '\t')) end--;
    return text.slice(0, end);
  };
  for (const [from, to] of spans) {
    let chunk = source.slice(at, from);
    let next = to;
    while (source[next] === ' ' || source[next] === '\t' || source[next] === '\r') next++;
    const endsLine = next >= source.length || source[next] === '\n';
    if (tidy && endsLine) {
      chunk = trimEnd(chunk);
      append(chunk);
      // Nothing else on the line: drop what is left of it, including the line break.
      if (!content) {
        while (parts.length) {
          const piece = trimEnd(parts.pop());
          if (piece) { parts.push(piece); break; }
        }
        last = parts.length ? parts.at(-1).at(-1) : '';
        if (last && last !== '\n') parts.push((last = '\n'));
        at = Math.min(source.length, next + 1);
      } else at = to;
    } else {
      append(chunk);
      if (last && !/\s/.test(last) && source[to] && !/\s/.test(source[to])) append(' ');
      at = to;
    }
  }
  parts.push(source.slice(at));
  return parts.join('');
}

async function findComments(source, language) {
  if (language === 'javascript') {
    let parsed;
    try { parsed = await parseCode(source, 'babel'); } catch {
      try { parsed = await parseCode(source, 'typescript'); } catch (error) { throw syntaxError('JavaScript', error); }
    }
    return (parsed.ast.comments || []).map((c) => [startOf(c), endOf(c)]).sort((a, b) => a[0] - b[0]);
  }
  if (language === 'shell') return shellComments(source);
  if (language === 'sql') {
    let at = 0;
    const spans = [];
    for (const token of sqlTokens(source, false)) {
      if (token.type === 'comment') spans.push([at, at + token.raw.length]);
      at += token.raw.length;
    }
    return spans;
  }
  if (language === 'html') {
    let at = 0;
    const spans = [];
    for (const token of htmlTokens(source)) {
      if (token.type === 'comment') spans.push([at, at + token.raw.length]);
      at += token.raw.length;
    }
    return spans;
  }
  if (language === 'xml') {
    return [...source.matchAll(/(<!\[CDATA\[[\s\S]*?(?:\]\]>|$))|(<!--[\s\S]*?(?:-->|$))/g)].filter((m) => m[2]).map((m) => [m.index, m.index + m[0].length]);
  }
  // In every scanner the last capture group is the comment; the others protect strings.
  const pattern = SCANNERS[language]();
  const spans = [];
  const group = language === 'clike' ? 3 : 2;
  for (const m of source.matchAll(pattern)) if (m[group] !== undefined) spans.push([m.index, m.index + m[0].length]);
  return spans;
}

async function stripComments(input, o) {
  // The parser reports positions in text with plain line feeds, so everything works on that.
  const source = input.replace(/\r\n?/g, '\n');
  const spans = (await findComments(source, o.language)).filter(([from, to]) => {
    const text = source.slice(from, to);
    if (o.keep && LICENSE.test(text)) return false;
    // Interpreter and encoding lines are directives rather than comments.
    if (from === 0 && text.startsWith('#!')) return false;
    return !(o.language === 'python' && /^#.*coding[:=]/.test(text) && source.slice(0, from).split('\n').length <= 2);
  });
  return removeSpans(source, spans, o.tidy);
}

// ---- indentation ----------------------------------------------------------------------------

function convertIndent(source, o) {
  const size = o.size;
  const expand = (text) => {
    let column = 0;
    let out = '';
    for (const ch of text) {
      const piece = ch === '\t' ? ' '.repeat(size - (column % size)) : ch;
      out += piece;
      column += piece.length;
    }
    return out;
  };
  const tabbed = (spaces) => '\t'.repeat(Math.floor(spaces / size)) + ' '.repeat(spaces % size);
  let total = 0;
  const lines = source.split('\n').map((line) => {
    const lead = /^[ \t]*/.exec(line)[0];
    const rest = line.slice(lead.length);
    const width = expand(lead).length;
    let out;
    if (o.mode === 'spaces') out = o.all ? expand(line) : ' '.repeat(width) + rest;
    else if (o.mode === 'tabs') out = tabbed(width) + (o.all ? rest.replace(/ {2,}/g, (m) => (m.length >= size ? '\t'.repeat(Math.floor(m.length / size)) + ' '.repeat(m.length % size) : m)) : rest);
    else out = ' '.repeat(Math.floor(width / size) * o.to + (width % size)) + rest;
    if ((total += out.length) > 20_000_000) throw new ToolError(t('That input is too large for this tool.'));
    return out;
  });
  return lines.join('\n');
}

// ---- Markdown and HTML conversions ----------------------------------------------------------

const PREVIEW_STYLE = '<style>body{font:15px/1.6 system-ui,sans-serif;margin:16px;color:#16181d;background:#fff}pre{background:#f3f4f6;padding:12px;overflow:auto;border-radius:6px}code{font-family:ui-monospace,monospace}table{border-collapse:collapse}td,th{border:1px solid #cbd0d8;padding:4px 10px}img{max-width:100%}blockquote{border-left:3px solid #cbd0d8;margin-left:0;padding-left:12px;color:#4b5160}</style>';

const previewView = (el, output, o, { h }) => {
  if (typeof output !== 'string' || !output.trim() || output.length > 1_000_000) return;
  const doc = /^\s*<!doctype/i.test(output) ? output : `<!doctype html><meta charset="utf-8">${PREVIEW_STYLE}${output}`;
  el.append(h('iframe.sandbox', { sandbox: '', srcdoc: doc, title: t('Preview') }));
};

function markdownRules(service) {
  service.addRule('strikethrough', { filter: ['del', 's', 'strike'], replacement: (content) => `~~${content}~~` });
  const cellTag = (n) => n.nodeName === 'TD' || n.nodeName === 'TH';
  service.addRule('tableCell', {
    filter: (node) => cellTag(node),
    replacement: (content) => ` ${content.trim().replace(/\s*\n+\s*/g, '<br>').replace(/[\\|]/g, '\\$&')} |`,
  });
  service.addRule('tableRow', {
    filter: 'tr',
    replacement: (content, node) => {
      const table = findParent(node, 'TABLE');
      const first = table && firstRow(table) === node;
      const cells = [...node.childNodes].filter(cellTag).length;
      return `\n|${content}${first ? `\n|${' --- |'.repeat(cells)}` : ''}`;
    },
  });
  service.addRule('tableSection', { filter: ['thead', 'tbody', 'tfoot'], replacement: (content) => content });
  service.addRule('table', { filter: 'table', replacement: (content) => `\n\n${content.replace(/\n{2,}/g, '\n').trim()}\n\n` });
  service.addRule('taskBox', {
    filter: (node) => node.nodeName === 'INPUT' && node.getAttribute('type') === 'checkbox' && node.parentNode?.nodeName === 'LI',
    replacement: (content, node) => (node.hasAttribute('checked') ? '[x]' : '[ ]'),
  });
}
const findParent = (node, name) => {
  let at = node.parentNode;
  while (at && at.nodeName !== name) at = at.parentNode;
  return at;
};
function firstRow(node) {
  for (const child of node.childNodes) {
    if (child.nodeName === 'TR') return child;
    if (/^(THEAD|TBODY|TFOOT)$/.test(child.nodeName)) {
      const row = firstRow(child);
      if (row) return row;
    }
  }
  return null;
}

const BLOCK_TAGS = new Set('address article aside blockquote body caption dd details dialog dir div dl dt fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hr html li main menu nav ol p pre section summary table tbody tfoot thead tr ul'.split(' '));
const SPACED_TAGS = new Set('blockquote dl h1 h2 h3 h4 h5 h6 ol p pre table ul'.split(' '));

function htmlToText(source, o) {
  let out = '';
  let breaks = 0;
  let space = false;
  let pre = 0;
  let hidden = null;
  const links = [];
  const block = (n) => { breaks = Math.max(breaks, n); space = false; };
  const write = (text) => {
    if (!text) return;
    if (out && breaks) out += '\n'.repeat(breaks);
    else if (out && space && !/\s$/.test(out)) out += ' ';
    breaks = 0;
    space = false;
    out += text;
  };
  for (const token of htmlTokens(source)) {
    const name = token.name?.toLowerCase();
    if (hidden) {
      if (token.type === 'end' && name === hidden) hidden = null;
      continue;
    }
    if (token.type === 'start') {
      if (/^(script|style|head|template|noscript|svg|title)$/.test(name) && !token.selfClosing) { hidden = name; continue; }
      if (name === 'br') { if (breaks) breaks++; else { out += '\n'; space = false; } continue; }
      if (BLOCK_TAGS.has(name)) block(SPACED_TAGS.has(name) ? 2 : 1);
      if (name === 'li') write('- ');
      if (name === 'td' || name === 'th') { if (out && !breaks && !out.endsWith('\n')) out += '\t'; space = false; }
      if (name === 'pre') pre++;
      if (name === 'img') {
        const alt = token.attrs.find(([k]) => k.toLowerCase() === 'alt')?.[1];
        if (alt) write(decodeEntities(alt));
      }
      if (name === 'a') links.push(o.links ? decodeEntities(token.attrs.find(([k]) => k.toLowerCase() === 'href')?.[1] || '') : '');
    } else if (token.type === 'end') {
      if (name === 'pre') pre = Math.max(0, pre - 1);
      if (name === 'a') {
        const href = links.pop();
        if (href && !/^(#|javascript:)/i.test(href)) { out += ` (${href})`; }
      }
      if (BLOCK_TAGS.has(name)) block(SPACED_TAGS.has(name) ? 2 : 1);
    } else if (token.type === 'text') {
      const decoded = decodeEntities(token.raw);
      if (pre) { write(decoded); continue; }
      const collapsed = decoded.replace(/[ \t\r\n\f]+/g, ' ');
      if (collapsed.startsWith(' ')) space = true;
      const body = collapsed.trim();
      if (body) {
        if (breaks || out.endsWith('- ') || out.endsWith('\t') || out.endsWith('\n')) space = false;
        write(body);
        space = collapsed.endsWith(' ');
      }
    }
  }
  return out.replace(/[ \t]+\n/g, '\n').trim().replace(/\u00a0/g, ' ');
}

// ---- HTML to JSX ----------------------------------------------------------------------------

const JSX_NAMES = Object.fromEntries(('acceptCharset accessKey allowFullScreen autoCapitalize autoComplete autoCorrect autoFocus autoPlay cellPadding cellSpacing charSet colSpan contentEditable controlsList crossOrigin dateTime encType enterKeyHint fetchPriority formAction formEncType formMethod formNoValidate formTarget frameBorder hrefLang httpEquiv inputMode itemID itemProp itemRef itemScope itemType marginHeight marginWidth maxLength mediaGroup minLength noModule noValidate playsInline readOnly referrerPolicy rowSpan spellCheck srcDoc srcLang srcSet tabIndex useMap ' +
  'viewBox preserveAspectRatio gradientTransform gradientUnits patternUnits patternTransform patternContentUnits clipPathUnits maskUnits maskContentUnits markerWidth markerHeight markerUnits refX refY stdDeviation baseFrequency numOctaves stitchTiles startOffset textLength lengthAdjust spreadMethod pathLength attributeName repeatCount repeatDur keyPoints keySplines keyTimes calcMode primitiveUnits filterUnits kernelMatrix surfaceScale specularExponent diffuseConstant xChannelSelector yChannelSelector')
  .split(' ').map((n) => [n.toLowerCase(), n]));
Object.assign(JSX_NAMES, { class: 'className', for: 'htmlFor', 'accept-charset': 'acceptCharset', 'http-equiv': 'httpEquiv' });
const JSX_EVENTS = Object.fromEntries('onClick onDoubleClick onChange onInput onSubmit onReset onFocus onBlur onKeyDown onKeyUp onKeyPress onMouseDown onMouseUp onMouseEnter onMouseLeave onMouseMove onMouseOver onMouseOut onContextMenu onPointerDown onPointerUp onPointerMove onTouchStart onTouchEnd onTouchMove onScroll onWheel onLoad onError onDragStart onDragOver onDragEnd onDrop onSelect onInvalid onPlay onPause onEnded onToggle onCopy onPaste onCut onAnimationEnd onTransitionEnd'.split(' ').map((n) => [n.toLowerCase(), n]));
JSX_EVENTS.ondblclick = 'onDoubleClick';
const VOID = new Set('area base br col embed hr img input link meta param source track wbr'.split(' '));

/** Split CSS declarations at top-level semicolons. */
function declarations(css) {
  const out = [];
  for (const m of css.replace(/\/\*[\s\S]*?(\*\/|$)/g, '').matchAll(/(?:"(?:\\.|[^"\\])*"?|'(?:\\.|[^'\\])*'?|\((?:"[^"]*"|'[^']*'|[^()"']|\([^()]*\))*\)|[^;"'(]|\()+/g)) {
    const at = m[0].indexOf(':');
    if (at < 1) continue;
    const property = m[0].slice(0, at).trim();
    const value = m[0].slice(at + 1).trim();
    if (property && value) out.push([property, value]);
  }
  return out;
}

const styleKey = (p) => (p.startsWith('--') ? p : p.toLowerCase().replace(/^-ms-/, 'ms-').replace(/-([a-z])/g, (m, c) => c.toUpperCase()));
const jsKey = (k) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));
const styleObject = (css) => `{ ${declarations(css).map(([p, v]) => `${jsKey(styleKey(p))}: ${JSON.stringify(v)}`).join(', ')} }`;

function jsxAttribute(tag, rawName, rawValue) {
  const lower = rawName.toLowerCase();
  if (/^on[a-z]+$/.test(lower)) {
    const name = JSX_EVENTS[lower] || `on${lower.charAt(2).toUpperCase()}${lower.slice(3)}`;
    const body = decodeEntities(rawValue || '').trim().replace(/;$/, '');
    return `${name}={() => {\n${body}\n}}`;
  }
  let name = JSX_NAMES[lower];
  if (!name) {
    if (/^(data|aria)-/.test(lower)) name = lower;
    else if (/[-:]/.test(rawName)) name = rawName.replace(/[-:]([a-z])/gi, (m, c) => c.toUpperCase());
    else name = rawName === rawName.toUpperCase() ? lower : rawName;
  }
  if (!/^[A-Za-z_$][\w$.-]*$/.test(name)) return null;
  if (lower === 'value' && /^(input|select|textarea)$/.test(tag)) name = 'defaultValue';
  if (lower === 'checked' && tag === 'input') name = 'defaultChecked';
  if (rawValue === null) return name;
  if (lower === 'style') return `style={${styleObject(decodeEntities(rawValue))}}`;
  if (/^(rowSpan|colSpan|tabIndex|maxLength|minLength)$/.test(name) && /^-?\d+$/.test(rawValue)) return `${name}={${rawValue}}`;
  return rawValue.includes('"') || rawValue.includes('\n') ? `${name}={${JSON.stringify(decodeEntities(rawValue))}}` : `${name}="${rawValue}"`;
}

function htmlToJsx(source) {
  const root = { children: [] };
  const stack = [root];
  const add = (node) => stack.at(-1).children.push(node);
  const SIBLINGS = { li: 'li', p: 'p', tr: 'tr', td: 'td th', th: 'td th', option: 'option', dt: 'dt dd', dd: 'dt dd' };
  for (const token of htmlTokens(source)) {
    if (token.type === 'comment') add({ text: `{/* ${token.raw.slice(4, -3).replace(/\*\//g, '* /').trim()} */}` });
    else if (token.type === 'text') add({ raw: token.raw });
    else if (token.type === 'start') {
      let name = token.name;
      const lower = name.toLowerCase();
      if (/^[A-Z]+\d?$/.test(name)) name = lower;
      if (!/^[A-Za-z][\w.:-]*$/.test(name)) continue;
      if (SIBLINGS[lower] && SIBLINGS[lower].split(' ').includes(stack.at(-1).lower)) stack.pop();
      const attrs = [];
      const seen = new Set();
      for (const [k, v] of token.attrs) {
        const text = jsxAttribute(lower, k, v);
        if (text && !seen.has(k.toLowerCase())) attrs.push(text);
        seen.add(k.toLowerCase());
      }
      const element = { name, lower, attrs, children: [] };
      add(element);
      if (!token.selfClosing && !VOID.has(lower)) {
        if (stack.length > 200) throw new ToolError(t('The data is nested too deeply.'));
        stack.push(element);
      }
    } else if (token.type === 'end') {
      const lower = token.name.toLowerCase();
      for (let i = stack.length - 1; i > 0; i--) if (stack[i].lower === lower) { stack.length = i; break; }
    }
  }
  const template = (s) => `{\`${s.replace(/\\/g, '\\\\').replace(/`/g, '\\`').replace(/\$\{/g, '\\${')}\`}`;
  const print = (node, pre) => {
    if (node.text !== undefined) return node.text;
    if (node.raw !== undefined) {
      if (pre) return `{${JSON.stringify(decodeEntities(node.raw))}}`;
      return node.raw.replace(/[{}>]|<(?![a-z/!])/gi, (c) => `{'${c}'}`);
    }
    const attrs = [...node.attrs];
    let children = node.children;
    if (node.lower === 'textarea' && children.length) {
      attrs.push(`defaultValue={${JSON.stringify(decodeEntities(children.map((c) => c.raw || '').join('')))}}`);
      children = [];
    }
    const head = [node.name, ...attrs].join(' ');
    if (!children.length) return `<${head} />`;
    const rawText = node.lower === 'style' || node.lower === 'script';
    const body = rawText ? template(children.map((c) => c.raw || '').join('')) : children.map((c) => print(c, pre || node.lower === 'pre')).join('');
    return `<${head}>${body}</${node.name}>`;
  };
  const meaningful = root.children.filter((c) => c.raw === undefined || c.raw.trim());
  if (!meaningful.length) throw new ToolError(t('No HTML was found.'));
  const body = root.children.map((c) => print(c, false)).join('').trim();
  return meaningful.length === 1 && meaningful[0].name ? body : `<>\n${body}\n</>`;
}

function cssToJs(source) {
  const css = source.replace(/\/\*[\s\S]*?(\*\/|$)/g, '');
  const object = (pairs, pad) => `{\n${pairs.map(([p, v]) => `${pad}  ${jsKey(styleKey(p))}: ${JSON.stringify(v)},`).join('\n')}\n${pad}}`;
  if (!css.includes('{')) {
    const pairs = declarations(css);
    if (!pairs.length) throw new ToolError(t('No CSS declarations were found.'));
    return object(pairs, '');
  }
  const rules = [];
  for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    const selector = m[1].replace(/^[\s\S]*;/, '').trim().replace(/\s+/g, ' ');
    if (selector) rules.push(`  ${jsKey(selector)}: ${object(declarations(m[2]), '  ')},`);
  }
  if (!rules.length) throw new ToolError(t('No CSS declarations were found.'));
  return `{\n${rules.join('\n')}\n}`;
}

// ---------------------------------------------------------------------------------------------

export default [
  // ---- Prettier formatters ------------------------------------------------------------------
  formatter('js-format', msg('JavaScript Formatter'), msg('Prettify JavaScript, including minified code, in a consistent style.'), ['js', 'ecmascript', 'unminify'], {
    language: 'JavaScript', parser: 'babel', plugins: ['babel', 'estree'], opts: scriptOpts(), settings: scriptSettings,
    example: { in: 'const a={b:1,c:[1,2]};function f(x){return x?a:null}', out: 'const a = { b: 1, c: [1, 2] };\nfunction f(x) {\n  return x ? a : null;\n}\n' },
  }),
  formatter('ts-format', msg('TypeScript Formatter'), msg('Prettify TypeScript and TSX code.'), ['ts', 'tsx'], {
    language: 'TypeScript', parser: 'typescript', plugins: ['typescript', 'estree'], opts: scriptOpts(), settings: scriptSettings,
    example: { in: 'interface A{b?:string};const f=(x:number):A=>({})', out: 'interface A {\n  b?: string;\n}\nconst f = (x: number): A => ({});\n' },
  }),
  formatter('jsx-format', msg('JSX Formatter'), msg('Prettify React JSX components.'), ['react'], {
    language: 'JSX', parser: 'babel', plugins: ['babel', 'estree'], opts: scriptOpts(), settings: scriptSettings,
    example: { in: 'const A=()=><div className="x">{y}</div>', out: 'const A = () => <div className="x">{y}</div>;\n' },
  }),
  formatter('css-format', msg('CSS Formatter'), msg('Prettify CSS, including minified stylesheets.'), ['stylesheet', 'unminify'], {
    language: 'CSS', parser: 'css', plugins: ['postcss'], opts: [indentOpt(), widthOpt(), singleOpt()], settings: (o) => ({ ...common(o), singleQuote: o.single }),
    example: { in: 'a{color:red;margin:0 0}@media (min-width:10px){b>c{d:e}}', out: 'a {\n  color: red;\n  margin: 0 0;\n}\n@media (min-width: 10px) {\n  b > c {\n    d: e;\n  }\n}\n' },
  }),
  formatter('scss-format', msg('SCSS Formatter'), msg('Prettify SCSS stylesheets.'), ['sass'], {
    language: 'SCSS', parser: 'scss', plugins: ['postcss'], opts: [indentOpt(), widthOpt(), singleOpt()], settings: (o) => ({ ...common(o), singleQuote: o.single }),
    example: { in: '$c:red;a{&:hover{color:$c}}', out: '$c: red;\na {\n  &:hover {\n    color: $c;\n  }\n}\n' },
  }),
  formatter('less-format', msg('Less Formatter'), msg('Prettify Less stylesheets.'), ['lesscss'], {
    language: 'Less', parser: 'less', plugins: ['postcss'], opts: [indentOpt(), widthOpt(), singleOpt()], settings: (o) => ({ ...common(o), singleQuote: o.single }),
    example: { in: '@c:red;a{.b{color:@c}}', out: '@c: red;\na {\n  .b {\n    color: @c;\n  }\n}\n' },
  }),
  formatter('html-format', msg('HTML Formatter'), msg('Prettify HTML, including embedded CSS and JavaScript.'), ['markup', 'indent'], {
    language: 'HTML', parser: 'html', plugins: WEB, opts: markupOpts(), settings: markupSettings,
    example: { in: '<div><ul><li>a</li><li>b</li></ul><style>a{b:c}</style></div>', out: '<div>\n  <ul>\n    <li>a</li>\n    <li>b</li>\n  </ul>\n  <style>\n    a {\n      b: c;\n    }\n  </style>\n</div>\n' },
  }),
  formatter('vue-format', msg('Vue Formatter'), msg('Prettify Vue single-file components.'), ['vuejs', 'sfc'], {
    language: 'Vue', parser: 'vue', plugins: WEB, opts: markupOpts(), settings: markupSettings,
    example: { in: '<template><p :class="{a:b}">{{c}}</p></template>', match: /<p :class="\{ a: b \}">\{\{ c \}\}<\/p>/ },
  }),
  formatter('angular-format', msg('Angular Template Formatter'), msg('Prettify Angular HTML templates and their bindings.'), ['ng'], {
    language: 'Angular', parser: 'angular', plugins: [...WEB, 'angular'], opts: markupOpts(), settings: markupSettings,
    example: { in: '<p *ngIf="a&&b" (click)="go( 1 )">{{x|async}}</p>', match: /\*ngIf="a && b" \(click\)="go\(1\)">\s*\{\{ x \| async \}\}/ },
  }),
  formatter('markdown-format', msg('Markdown Formatter'), msg('Tidy Markdown: lists, headings, tables and spacing.'), ['md'], {
    language: 'Markdown', parser: 'markdown', plugins: ['markdown'],
    opts: [widthOpt(), { id: 'wrap', type: 'select', label: msg('Prose wrapping'), default: 'preserve', choices: [['preserve', msg('Keep as written')], ['always', msg('Wrap at the line width')], ['never', msg('One line per paragraph')]] }],
    settings: (o) => ({ printWidth: o.width, proseWrap: o.wrap }),
    example: { in: '#  Title\n*  one\n*  two\n\n|a|b|\n|-|-|\n|1|2|', out: '# Title\n\n- one\n- two\n\n| a   | b   |\n| --- | --- |\n| 1   | 2   |\n' },
  }),
  formatter('graphql-format', msg('GraphQL Formatter'), msg('Prettify GraphQL queries and schemas.'), ['gql'], {
    language: 'GraphQL', parser: 'graphql', plugins: ['graphql'], opts: [indentOpt(), widthOpt()], settings: common,
    example: { in: 'query{user(id:1){name,posts{title}}}', out: 'query {\n  user(id: 1) {\n    name\n    posts {\n      title\n    }\n  }\n}\n' },
  }),
  tool('xml-format', msg('XML Formatter'), msg('Prettify and indent XML documents.'), ['format', 'formatter', 'prettify', 'beautify', 'pretty print'], {
    opts: [indentOpt(), widthOpt(),
      { id: 'whitespace', type: 'select', label: msg('Whitespace sensitivity'), default: 'ignore', choices: [['ignore', msg('Ignore')], ['preserve', msg('Keep as written')], ['strict', msg('Strict')]] }],
    run: async (input, o) => {
      const source = sized(input).trim();
      const { XMLValidator } = await import('fast-xml-parser');
      const valid = XMLValidator.validate(source);
      if (valid !== true) {
        throw new ToolError(t('Invalid XML at line {line}, column {column}: {error}', { line: valid.err.line, column: valid.err.col ?? 1, error: valid.err.msg }));
      }
      return pretty(source, 'xml', ['xml'], { ...common(o), xmlWhitespaceSensitivity: o.whitespace }, 'XML');
    },
    example: { in: '<?xml version="1.0"?><a><b id="1">x</b><c/></a>', match: /<a>\n {2}<b id="1">x<\/b>\n {2}<c \/>\n<\/a>/ },
  }),
  tool('php-format', msg('PHP Formatter'), msg('Prettify PHP code. Start the code with an opening PHP tag.'), ['format', 'formatter', 'prettify', 'beautify'], {
    opts: [indentOpt('4'), widthOpt(), singleOpt(true)],
    run: (input, o) => {
      const source = sized(input);
      // A fixed PHP version stops the plugin looking for composer.json, which needs a file system.
      return pretty(source, 'php', ['php'], { ...common(o), singleQuote: o.single, phpVersion: '8.4' }, 'PHP');
    },
    example: { in: '<?php function f($a){return ["x"=>$a];}', match: /function f\(\$a\)\n\{\n {4}return \['x' => \$a\];\n\}/ },
  }),
  tool('java-format', msg('Java Formatter'), msg('Prettify Java source code.'), ['format', 'formatter', 'prettify', 'beautify'], {
    opts: [indentOpt('4'), widthOpt(100)],
    run: async (input, o, ctx) => {
      const source = sized(input);
      const [prettier, java] = await Promise.all([import('prettier/standalone'), loadJava(ctx)]);
      try {
        return await prettier.format(source, { ...common(o), parser: 'java', plugins: [java] });
      } catch (error) {
        // The parser's own message is the whole syntax tree, which helps nobody.
        if (/^Failed to parse/.test(error.message)) throw new ToolError(t('Could not read the {language} code: {error}', { language: 'Java', error: t('syntax error') }));
        throw syntaxError('Java', error);
      }
    },
    example: { in: 'class A{void f(int x){if(x>0){g();}}}', out: 'class A {\n\n    void f(int x) {\n        if (x > 0) {\n            g();\n        }\n    }\n}\n' },
  }),

  // ---- SQL ----------------------------------------------------------------------------------
  tool('sql-format', msg('SQL Formatter'), msg('Prettify SQL queries for PostgreSQL, MySQL, SQLite, SQL Server, BigQuery and more.'), ['format', 'prettify', 'beautify', 'query', 'database'], {
    opts: [
      { id: 'dialect', type: 'select', label: msg('SQL dialect'), default: 'sql', choices: SQL_DIALECTS },
      indentOpt(),
      { id: 'keywords', type: 'select', label: msg('Keyword case'), default: 'upper', choices: [['upper', msg('UPPERCASE')], ['lower', msg('lowercase')], ['preserve', msg('Keep as written')]] },
      { id: 'blank', type: 'int', label: msg('Blank lines between queries'), default: 1, min: 0, max: 10 },
    ],
    run: async (input, o) => {
      const source = sized(input);
      const { format } = await import('sql-formatter');
      try {
        return format(source, { language: o.dialect, tabWidth: o.indent === 'tab' ? 4 : Number(o.indent), useTabs: o.indent === 'tab', keywordCase: o.keywords, linesBetweenQueries: o.blank });
      } catch (error) { throw syntaxError('SQL', error); }
    },
    example: { in: "select a, b from t where c = 'x' order by a", out: "SELECT\n  a,\n  b\nFROM\n  t\nWHERE\n  c = 'x'\nORDER BY\n  a" },
  }),

  // ---- WebAssembly formatters ---------------------------------------------------------------
  wasmFormatter('go-format', msg('Go Formatter'), msg('Format Go source code exactly as gofmt does.'), ['golang', 'gofmt'], {
    run: async (input, o, ctx) => {
      const source = sized(input);
      const m = await gofmt(ctx);
      return runWasm('Go', () => m.format(source));
    },
    example: { in: 'package main\nfunc main( ){x:=1\n_=x}', out: 'package main\n\nfunc main() {\n\tx := 1\n\t_ = x\n}\n' },
  }),
  wasmFormatter('python-format', msg('Python Formatter'), msg('Format Python code with the Ruff formatter, in a Black-compatible style.'), ['black', 'ruff', 'pep8', 'py'], {
    opts: [indentOpt('4'), widthOpt(88),
      { id: 'quote', type: 'select', label: msg('Quotes'), default: 'double', choices: [['double', msg('Double')], ['single', msg('Single')], ['preserve', msg('Keep as written')]] }],
    run: async (input, o, ctx) => {
      const source = sized(input);
      const m = await ruff(ctx);
      return runWasm('Python', () => m.format(source, 'main.py', {
        indent_style: o.indent === 'tab' ? 'tab' : 'space', indent_width: o.indent === 'tab' ? 4 : Number(o.indent),
        line_width: Math.min(320, o.width), quote_style: o.quote,
      }));
    },
    example: { in: "def f ( a,b = 'x' ):\n  return {a:b}", out: 'def f(a, b="x"):\n    return {a: b}\n' },
  }),
  wasmFormatter('shell-format', msg('Shell Script Formatter'), msg('Format Bash, POSIX sh and mksh scripts with shfmt.'), ['bash', 'sh', 'zsh', 'shfmt'], {
    opts: [indentOpt(), { id: 'cases', type: 'bool', label: msg('Indent case branches'), default: true }, { id: 'binary', type: 'bool', label: msg('Start lines with && and |'), default: false }],
    run: async (input, o, ctx) => {
      const source = sized(input);
      const m = await shfmt(ctx);
      return runWasm('shell', () => m.format(source, 'script.sh', { indent: o.indent === 'tab' ? 0 : Number(o.indent), switchCaseIndent: o.cases, binaryNextLine: o.binary }));
    },
    example: { in: 'if [ -n "$a" ];then\necho  hi\nfi', out: 'if [ -n "$a" ]; then\n  echo hi\nfi\n' },
  }),
  clangFormatter('c-format', msg('C Formatter'), msg('Format C source code with clang-format.'), [], 'C', 'main.c', 'LLVM',
    { in: 'int main(){int a=1;return a;}', out: 'int main() {\n  int a = 1;\n  return a;\n}' }),
  clangFormatter('cpp-format', msg('C++ Formatter'), msg('Format C++ source code with clang-format.'), ['cplusplus'], 'C++', 'main.cpp', 'LLVM',
    { in: 'class A{public:int f()const{return 1;}};', match: /class A \{\npublic:\n {2}int f\(\) const \{ return 1; \}\n\};/ }),
  clangFormatter('objc-format', msg('Objective-C Formatter'), msg('Format Objective-C source code with clang-format.'), ['objectivec'], 'Objective-C', 'main.m', 'LLVM',
    { in: '@implementation A\n-(void)f{[self g:1];}\n@end', match: /- \(void\)f \{\n {2}\[self g:1\];/ }),
  clangFormatter('csharp-format', msg('C# Formatter'), msg('Format C# source code with clang-format.'), ['dotnet'], 'C#', 'main.cs', 'Microsoft',
    { in: 'class A{int F(){return 1;}}', match: /class A\n\{\n {4}int F\(\)/ }),
  clangFormatter('proto-format', msg('Protocol Buffers Formatter'), msg('Format .proto files with clang-format.'), ['protobuf', 'grpc'], 'Protocol Buffers', 'main.proto', 'Google',
    { in: 'syntax="proto3";message A{string b=1;}', match: /message A \{\n {2}string b = 1;\n\}/ }),

  // ---- minifiers ----------------------------------------------------------------------------
  minifier('js-minify', msg('JavaScript Minifier'), msg('Minify JavaScript with Terser: shorten names and remove dead code and whitespace.'), ['js', 'terser', 'uglify'], {
    opts: [
      { id: 'compress', type: 'bool', label: msg('Optimise the code'), default: true },
      { id: 'mangle', type: 'bool', label: msg('Shorten local names'), default: true },
      { id: 'module', type: 'bool', label: msg('ES module (also shortens top-level names)'), default: false },
      { id: 'console', type: 'bool', label: msg('Remove console calls'), default: false },
      { id: 'comments', type: 'select', label: msg('Comments'), default: 'license', choices: [['license', msg('Keep license comments')], ['none', msg('Remove all')]] },
    ],
    run: async (input, o) => {
      const source = sized(input);
      const { minify } = await import('terser');
      try {
        const result = await minify(source, {
          compress: o.compress ? { drop_console: o.console } : o.console ? { defaults: false, drop_console: true } : false,
          mangle: o.mangle, module: o.module, format: { comments: o.comments === 'license' ? 'some' : false },
        });
        return result.code || '';
      } catch (error) { throw syntaxError('JavaScript', error); }
    },
    example: { in: 'function add(first, second) {\n  // sum\n  return first + second;\n}', out: 'function add(n,d){return n+d}' },
  }),
  minifier('css-minify', msg('CSS Minifier'), msg('Minify CSS with CSSO, merging rules and shortening values.'), ['stylesheet', 'csso'], {
    opts: [
      { id: 'restructure', type: 'bool', label: msg('Merge and restructure rules'), default: true },
      { id: 'comments', type: 'bool', label: msg('Keep license comments'), default: true },
    ],
    run: async (input, o) => {
      const source = sized(input);
      const csso = await import('csso');
      try {
        return csso.minify(source, { restructure: o.restructure, comments: o.comments ? 'exclamation' : false }).css;
      } catch (error) { throw syntaxError('CSS', error); }
    },
    example: { in: 'a {\n  color: #ff0000;\n  margin: 0px 0px;\n}\n/* c */\nb { color: #ff0000 }', out: 'a{margin:0}a,b{color:red}' },
  }),
  minifier('html-minify', msg('HTML Minifier'), msg('Minify HTML along with its inline CSS and JavaScript.'), ['markup'], {
    opts: [
      { id: 'comments', type: 'bool', label: msg('Remove comments'), default: true },
      { id: 'css', type: 'bool', label: msg('Minify inline CSS'), default: true },
      { id: 'js', type: 'bool', label: msg('Minify inline JavaScript'), default: true },
      { id: 'conservative', type: 'bool', label: msg('Always keep one space where there was whitespace'), default: false },
      { id: 'quotes', type: 'bool', label: msg('Remove attribute quotes where safe'), default: false },
      { id: 'optional', type: 'bool', label: msg('Remove optional tags'), default: false },
    ],
    run: async (input, o) => {
      const source = sized(input);
      const csso = o.css ? await import('csso') : null;
      return withProcess(async () => {
        const html = await import('html-minifier-terser');
        try {
          return await html.minify(source, {
            collapseWhitespace: true, conservativeCollapse: o.conservative, removeComments: o.comments,
            collapseBooleanAttributes: true, removeRedundantAttributes: true, removeScriptTypeAttributes: true,
            removeStyleLinkTypeAttributes: true, useShortDoctype: true,
            removeAttributeQuotes: o.quotes, removeOptionalTags: o.optional,
            minifyJS: o.js,
            // CSSO also handles style attributes; media queries are left as written.
            minifyCSS: o.css ? (text, type) => (type === 'media' ? text : type === 'inline' ? csso.minifyBlock(text).css : csso.minify(text).css) : false,
          });
        } catch (error) { throw syntaxError('HTML', error); }
      });
    },
    example: { in: '<!DOCTYPE html>\n<div  class="a">\n  <!-- c -->\n  <p style="color: #ff0000;">Hi <b>you</b> there</p>\n  <script>\n    var total = 1 + 2;\n  </script>\n</div>', out: '<!doctype html><div class="a"><p style="color:red">Hi <b>you</b> there</p><script>var total=3</script></div>' },
  }),
  minifier('xml-minify', msg('XML Minifier'), msg('Remove indentation, line breaks and comments from XML without touching its text.'), ['compact'], {
    opts: [{ id: 'comments', type: 'bool', label: msg('Keep comments'), default: false }],
    run: (input, o) => minifyXml(need(input), o.comments),
    example: { in: '<a>\n  <!-- c -->\n  <b  x="1  2" >  hi </b>\n  <c> </c>\n  <![CDATA[ <  > ]]>\n</a>', out: '<a><b x="1  2">  hi </b><c> </c><![CDATA[ <  > ]]></a>' },
  }),
  minifier('sql-minify', msg('SQL Minifier'), msg('Put SQL on one line by removing comments and extra whitespace, leaving strings intact.'), ['query', 'one line'], {
    eachLine: true,
    opts: [{ id: 'mysql', type: 'bool', label: msg('MySQL syntax (backslash escapes and # comments)'), default: false }],
    run: (input, o) => minifySql(need(input), o.mysql),
    example: { in: "SELECT a ,  b -- c\nFROM t\n/* d */ WHERE x = 'a  -- b' AND y - -1 > 0;", out: "SELECT a,b FROM t WHERE x='a  -- b' AND y - -1 > 0;" },
  }),
  minifier('graphql-minify', msg('GraphQL Minifier'), msg('Compact GraphQL queries and schemas by removing comments, commas and whitespace.'), ['gql'], {
    run: (input) => minifyGraphql(need(input)),
    example: { in: 'query Q($a: Int, $b: Int) {\n  # c\n  user(id: $a) { name, ...F  on }\n}', out: 'query Q($a:Int$b:Int){user(id:$a){name...F on}}' },
  }),
  minifier('shell-minify', msg('Shell Script Minifier'), msg('Compact a shell script with shfmt, dropping comments and indentation.'), ['bash', 'sh'], {
    run: async (input, o, ctx) => {
      const source = sized(input);
      const m = await shfmt(ctx);
      return runWasm('shell', () => m.format(source, 'script.sh', { minify: true }));
    },
    example: { in: '# c\nif true; then\n  echo hi\nfi', match: /^if true;?\s*then\s+echo hi\s*;?\s*fi\n?$/ },
  }),

  // ---- converters and utilities -------------------------------------------------------------
  tool('typescript-to-javascript', msg('TypeScript to JavaScript'), msg('Remove TypeScript types to get plain JavaScript, converting enums and parameter properties.'), ['strip types', 'transpile', 'ts to js'], {
    opts: [{ id: 'prettify', type: 'bool', label: msg('Format the result'), default: true }],
    run: async (input, o) => {
      const js = await stripTypes(sized(input));
      return o.prettify ? pretty(js, 'babel', ['babel', 'estree'], {}, 'JavaScript') : js;
    },
    example: {
      in: "import type { X } from 'x';\nimport { type Y, z } from 'z';\ninterface A { b: string }\nenum E { One, Two = 'two' }\nclass C<T> implements A {\n  private n?: number;\n  constructor(public readonly b: string) {}\n  f(x?: T): void { z(x as any, this.n!); }\n}\nexport type { A };",
      out: 'import { z } from "z";\n\nvar E;\n(function (E) {\n  E[(E["One"] = 0)] = "One";\n  E["Two"] = "two";\n})(E || (E = {}));\nclass C {\n  n;\n  constructor(b) {\n    this.b = b;\n  }\n  f(x) {\n    z(x, this.n);\n  }\n}\n',
    },
  }),
  tool('js-validate', msg('JavaScript Syntax Checker'), msg('Check JavaScript or TypeScript for syntax errors without running it.'), ['lint', 'validate', 'typescript'], {
    opts: [{ id: 'language', type: 'select', label: msg('Language'), default: 'babel', choices: [['babel', 'JavaScript / JSX'], ['typescript', 'TypeScript / TSX']] }],
    run: async (input, o) => {
      try { await parseCode(sized(input), o.language); } catch (error) { throw syntaxError(o.language === 'babel' ? 'JavaScript' : 'TypeScript', error); }
      return t('No syntax errors.');
    },
    example: { in: 'const a = () => 1;', out: 'No syntax errors.' },
  }),
  tool('markdown-to-html', msg('Markdown to HTML'), msg('Convert Markdown into HTML, with tables and task lists, and preview it.'), ['md', 'render', 'preview', 'convert'], {
    opts: [
      { id: 'breaks', type: 'bool', label: msg('Treat single line breaks as new lines'), default: false },
      { id: 'document', type: 'bool', label: msg('Wrap in a full HTML page'), default: false },
    ],
    run: async (input, o) => {
      const { Marked } = await import('marked');
      const html = new Marked({ gfm: true, breaks: o.breaks }).parse(sized(input), { async: false });
      return o.document ? `<!doctype html>\n<html>\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1">\n<title>Document</title>\n</head>\n<body>\n${html}</body>\n</html>\n` : html;
    },
    view: previewView,
    example: { in: '# Hi\n\n**bold** [x](https://example.com)', out: '<h1>Hi</h1>\n<p><strong>bold</strong> <a href="https://example.com">x</a></p>\n' },
  }),
  tool('html-to-markdown', msg('HTML to Markdown'), msg('Convert HTML into clean Markdown, including tables.'), ['md', 'convert', 'turndown'], {
    opts: [
      { id: 'headings', type: 'select', label: msg('Heading style'), default: 'atx', choices: [['atx', '# H1'], ['setext', 'H1 ===']] },
      { id: 'bullet', type: 'select', label: msg('List bullet'), default: '-', choices: ['-', '*', '+'] },
    ],
    run: async (input, o) => {
      const source = sized(input);
      const Turndown = unwrap(await import('turndown'));
      const service = new Turndown({ headingStyle: o.headings, bulletListMarker: o.bullet, codeBlockStyle: 'fenced', hr: '---', emDelimiter: '*' });
      service.remove(['script', 'style', 'noscript', 'template', 'title']);
      markdownRules(service);
      // List items get a single space after the marker.
      service.addRule('listItem', {
        filter: 'li',
        replacement: (content, node, options) => {
          const parent = node.parentNode;
          let marker = `${options.bulletListMarker} `;
          if (parent.nodeName === 'OL') {
            const index = [...parent.childNodes].filter((n) => n.nodeName === 'LI').indexOf(node);
            marker = `${(Number(parent.getAttribute('start')) || 1) + index}. `;
          }
          const body = content.replace(/^\n+|\n+$/g, '').replace(/\n/g, `\n${' '.repeat(marker.length)}`);
          return `${marker}${body}${node.nextSibling ? '\n' : ''}`;
        },
      });
      try { return service.turndown(source); } catch (error) { throw syntaxError('HTML', error); }
    },
    example: { in: '<h2>T</h2><p><em>a</em> <a href="/x">b</a></p><ul><li>one</li><li>two</li></ul><table><thead><tr><th>h</th></tr></thead><tbody><tr><td>1|2</td></tr></tbody></table>', out: '## T\n\n*a* [b](/x)\n\n- one\n- two\n\n| h |\n| --- |\n| 1\\|2 |' },
  }),
  tool('html-to-jsx', msg('HTML to JSX'), msg('Convert HTML or inline SVG into React JSX, fixing attribute names and style strings.'), ['react', 'convert', 'component', 'className'], {
    opts: [
      { id: 'component', type: 'bool', label: msg('Wrap in a component'), default: false },
      { id: 'component-name', type: 'text', label: msg('Component name'), default: 'Component' },
    ],
    run: async (input, o) => {
      const jsx = htmlToJsx(sized(input));
      const name = (o['component-name'] || '').replace(/[^\w$]/g, '').replace(/^\d+/, '') || 'Component';
      const source = o.component ? `export default function ${name}() {\n  return (\n${jsx}\n  );\n}\n` : `;(\n${jsx}\n);\n`;
      const out = await pretty(source, 'babel', ['babel', 'estree'], {}, 'JSX');
      return o.component ? out : `${out.trim().replace(/^;/, '').replace(/;$/, '')}\n`;
    },
    example: { in: '<div class="a" style="color: red; margin-top:2px" tabindex="0"><label for="x">{n}</label><br><!-- c --></div>', match: /^<div className="a" style=\{\{ color: "red", marginTop: "2px" \}\} tabIndex=\{0\}>\n {2}<label htmlFor="x">\n? *\{"\{"\}\n? *n/ },
  }),
  tool('html-to-text', msg('HTML to Plain Text'), msg('Strip HTML tags and keep readable text with sensible line breaks.'), ['strip tags', 'remove html', 'convert'], {
    opts: [{ id: 'links', type: 'bool', label: msg('Show link addresses'), default: false }],
    run: (input, o) => htmlToText(sized(input), o),
    example: { in: '<h1>Title</h1><p>Hello <b>big</b>\n world &amp; more<br>next</p><ul><li>a</li><li><a href="https://example.com">b</a></li></ul><script>x()</script>', opts: { links: true }, out: 'Title\n\nHello big world & more\nnext\n\n- a\n- b (https://example.com)' },
  }),
  tool('css-to-js', msg('CSS to JavaScript Object'), msg('Convert CSS declarations or rules into a JavaScript style object for React.'), ['react', 'style object', 'css-in-js', 'convert'], {
    run: (input) => cssToJs(sized(input)),
    example: { in: 'background-color: red;\n--gap: 2px;\ncontent: "a;b";', out: '{\n  backgroundColor: "red",\n  "--gap": "2px",\n  content: "\\"a;b\\"",\n}' },
  }),
  tool('strip-comments', msg('Comment Remover'), msg('Remove comments from source code while leaving strings untouched.'), ['strip', 'delete comments', 'jsonc'], {
    opts: [
      { id: 'language', type: 'select', label: msg('Language'), default: 'javascript', choices: [['javascript', 'JavaScript / TypeScript'], ['css', 'CSS'], ['scss', 'SCSS / Less'], ['html', 'HTML'], ['xml', 'XML'], ['clike', 'C, C++, C#, Java, Go, Swift, Kotlin, Rust, JSONC'], ['php', 'PHP'], ['python', 'Python'], ['shell', msg('Shell script')], ['yaml', 'YAML / TOML'], ['sql', 'SQL']] },
      { id: 'keep', type: 'bool', label: msg('Keep license comments'), default: true },
      { id: 'tidy', type: 'bool', label: msg('Remove lines left empty'), default: true },
    ],
    run: (input, o) => stripComments(sized(input), o),
    example: { in: '// top\nconst a = "//no"; // yes\n/* b */\nconst r = /\\/*x*\\//;', out: 'const a = "//no";\nconst r = /\\/*x*\\//;' },
  }),
  tool('indent-convert', msg('Tabs and Spaces Converter'), msg('Convert indentation between tabs and spaces, or change the number of spaces.'), ['indentation', 'whitespace', 'expand tabs', 'reindent'], {
    opts: [
      { id: 'mode', type: 'select', label: msg('Convert'), default: 'spaces', choices: [['spaces', msg('Tabs to spaces')], ['tabs', msg('Spaces to tabs')], ['respace', msg('Change the indent size')]] },
      { id: 'size', type: 'int', label: msg('Spaces per level'), default: 2, min: 1, max: 16 },
      { id: 'to', type: 'int', label: msg('New spaces per level'), default: 4, min: 1, max: 16 },
      { id: 'all', type: 'bool', label: msg('Also convert inside lines'), default: false },
    ],
    run: (input, o) => convertIndent(need(input), o),
    example: { in: 'a\n    b\n        c', opts: { mode: 'tabs', size: 4 }, out: 'a\n\tb\n\t\tc' },
  }),
  tool('code-to-html', msg('Code to HTML Snippet'), msg('Escape source code into a pre and code block that is ready to paste into a web page.'), ['escape', 'embed', 'blog', 'pre'], {
    opts: [
      { id: 'language', type: 'text', label: msg('Language class'), default: '', placeholder: 'javascript' },
      { id: 'numbers', type: 'bool', label: msg('Add line numbers'), default: false },
    ],
    run: (input, o) => {
      let body = need(input);
      const language = o.language.replace(/[^\w+#-]/g, '').slice(0, 40);
      body = o.numbers
        ? (() => {
          const lines = body.replace(/\n$/, '').split('\n');
          const width = String(lines.length).length;
          return lines.map((line, i) => `<span data-line="${i + 1}">${String(i + 1).padStart(width)}  ${escapeHtml(line)}</span>`).join('\n');
        })()
        : escapeHtml(body);
      return `<pre><code${language ? ` class="language-${language}"` : ''}>${body}</code></pre>`;
    },
    view: previewView,
    example: { in: 'if (a < b && c) "d"', opts: { language: 'js' }, out: '<pre><code class="language-js">if (a &lt; b &amp;&amp; c) &quot;d&quot;</code></pre>' },
  }),
];
