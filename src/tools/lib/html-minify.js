// The HTML minifier. DOM-free: parse5, the parser the other HTML tools use, reads the page the way browsers do, this
// file removes what makes no difference, and the result is read back and compared before it is returned. If the two
// don't describe the same page, less is removed; if nothing is safe to remove, the input comes back as it was.

const WS = '[ \\t\\n\\f\\r]';
const RUN = new RegExp(`${WS}+`, 'g');
const strip = (s) => s.replace(RUN, '');
const collapse = (s) => s.replace(RUN, ' ').trim();
const set = (s) => new Set(s.split(' '));

const HTML = 'http://www.w3.org/1999/xhtml';
const VOID = set('area base br col embed hr img input link meta param source track wbr');
const RAW = set('script style xmp iframe noembed noframes noscript plaintext');
// Whitespace next to these never shows. `br` counts too: it ends the line on both sides.
const BLOCK = set('address article aside base blockquote body br caption center col colgroup dd details dialog dir div dl dt fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hgroup hr html legend li link main menu meta nav ol optgroup option p pre search section select summary table tbody td template tfoot th thead title tr ul');
// Not rendered, so the text on either side is still side by side.
const HIDDEN = set('script style noscript');
// Atomic boxes sit in a line like a word does: spaces around them count, spaces at their inner edges don't.
const BOX = set('button');
const KEEP_SPACE = set('pre textarea listing');
const BOOLEAN = set('allowfullscreen async autofocus autoplay checked compact controls declare default defer disabled formnovalidate hidden inert ismap itemscope loop multiple muted nohref nomodule noresize noshade novalidate nowrap open playsinline readonly required reversed scoped seamless selected');
const URLS = set('action cite data formaction href longdesc manifest ping poster src');
const JS_TYPES = set('text/javascript text/ecmascript text/jscript application/javascript application/x-javascript application/ecmascript module');

/** Calls `put` for every <% ... %> and <? ... ?>, reading the source once however many are left open. */
function swapTemplates(source, put) {
  let out = '';
  let from = 0;
  const closed = { '%': true, '?': true };
  for (let i = source.indexOf('<'); i >= 0; i = source.indexOf('<', i)) {
    const kind = source[i + 1];
    const end = closed[kind] ? source.indexOf(`${kind}>`, i + 2) : -1;
    if (end < 0) { if (closed[kind]) closed[kind] = false; i++; continue; }
    out += source.slice(from, i) + put(source.slice(i, end + 2));
    from = i = end + 2;
  }
  return out + source.slice(from);
}

const isHtml = (n) => n.namespaceURI === HTML;
const attr = (n, name) => n.attrs.find((a) => a.name === name && !a.prefix)?.value;
const kids = (n) => (isHtml(n) && n.tagName === 'template' && n.content ? n.content : n).childNodes || [];
const attrName = (a) => (a.prefix ? `${a.prefix}:${a.name}` : a.name);

// ---- what can go --------------------------------------------------------------------------------

function redundant(tag, name, value, node) {
  const v = value.trim().toLowerCase();
  return (tag === 'form' && name === 'method' && v === 'get')
    || (tag === 'input' && name === 'type' && v === 'text')
    || (tag === 'area' && name === 'shape' && v === 'rect')
    || (tag === 'script' && name === 'language' && v === 'javascript')
    || (tag === 'script' && name === 'charset' && attr(node, 'src') === undefined)
    || (tag === 'script' && name === 'type' && v !== 'module' && JS_TYPES.has(v.split(';')[0].trim()))
    || ((tag === 'style' || tag === 'link') && name === 'type' && v === 'text/css');
}

async function cleanAttributes(node, work) {
  if (!isHtml(node)) return;
  const kept = [];
  for (const a of node.attrs) {
    if (redundant(node.tagName, a.name, a.value, node)) continue;
    let { value } = a;
    if (work.hasTemplate(value)) { kept.push(a); continue; }
    if (BOOLEAN.has(a.name)) value = '';
    else if (a.name === 'class') value = collapse(value);
    else if (a.name === 'style') value = await work.css(value.trim(), true);
    else if (URLS.has(a.name)) value = value.trim();
    else if (/^on[a-z]+$/.test(a.name)) value = await work.js(value.trim().replace(/^javascript:\s*/i, ''), true);
    kept.push({ ...a, value });
  }
  node.attrs = kept;
}

const keepsComment = (data) => /^!|^\s*#|^\[if\b|<!\[endif\]$|^<!$/.test(data);

/** Changes the tree in place: comments out, attributes tidied, inline CSS and JavaScript minified. */
async function clean(node, o, work) {
  const children = kids(node);
  for (let i = children.length - 1; i >= 0; i--) {
    const c = children[i];
    if (c.nodeName === '#comment' && o.comments && !keepsComment(c.data) && !work.hasTemplate(c.data)) children.splice(i, 1);
  }
  for (const c of children) {
    if (!c.tagName) continue;
    await cleanAttributes(c, work);
    if (isHtml(c) && (c.tagName === 'script' || c.tagName === 'style') && c.childNodes[0]) {
      const text = c.childNodes[0];
      const type = (attr(c, 'type') || '').trim().toLowerCase().split(';')[0];
      if (!work.hasTemplate(text.value)) {
        if (c.tagName === 'style') text.value = await work.css(text.value.trim(), false);
        else if (!type || JS_TYPES.has(type)) text.value = await work.js(text.value.trim(), false, type === 'module');
      }
    }
    await clean(c, o, work);
  }
}

// ---- writing it out -----------------------------------------------------------------------------

const escapeText = (s) => s.replace(/&/g, '&amp;').replace(/\u00a0/g, '&nbsp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// An ampersand that can't start a character reference in an attribute can stay as it is.
const escapeAttr = (s) => s.replace(/&(?=#|[a-z0-9]+;|[a-z0-9]+(?![a-z0-9=]))/gi, '&amp;').replace(/\u00a0/g, '&nbsp;');

function writeAttribute(a, bare) {
  const name = attrName(a);
  if (a.value === '') return BOOLEAN.has(a.name) ? name : `${name}=""`;
  const value = escapeAttr(a.value);
  if (bare && /^[^\s"'`=<>]+$/.test(value)) return `${name}=${value}`;
  return value.includes('"') && !value.includes("'") ? `${name}='${value}'` : `${name}="${value.replace(/"/g, '&quot;')}"`;
}

// End tags HTML lets you leave out, by what may follow; `null` is the end of the parent.
const P_END = set('address article aside blockquote details dialog div dl fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup hr main menu nav ol p pre search section table ul');
const END = {
  li: (n) => !n || n === 'li', dt: (n) => n === 'dt' || n === 'dd', dd: (n) => !n || n === 'dt' || n === 'dd',
  option: (n) => !n || n === 'option' || n === 'optgroup' || n === 'hr', optgroup: (n) => !n || n === 'optgroup' || n === 'hr',
  thead: (n) => n === 'tbody' || n === 'tfoot', tbody: (n) => !n || n === 'tbody' || n === 'tfoot', tfoot: (n) => !n,
  tr: (n) => !n || n === 'tr', td: (n) => !n || n === 'td' || n === 'th', th: (n) => !n || n === 'td' || n === 'th',
  p: (n, parent) => (n ? P_END.has(n) : !/^(a|audio|del|ins|map|noscript|video)$|-/.test(parent)),
  html: () => true, head: () => true, body: () => true,
};

function write(tree, source, o, mode) {
  const out = [];
  let space = true;      // a space here would be at the start of a line or after another space
  let afterSpace = -1;   // out.length right after a text that ended in a space
  let lastText = -1;     // index of the text whose trailing space goes if the line ends now
  const lineEnds = () => {
    if (lastText >= 0) out[lastText] = out[lastText].replace(/ $/, '');
    lastText = -1; space = true;
  };
  const text = (node) => {
    const at = node.sourceCodeLocation;
    const raw = at && source.slice(at.startOffset, at.endOffset);
    // The source's own spelling keeps its character references as written.
    let s = mode.rewrite || !raw || raw.includes('<') ? escapeText(node.value) : raw;
    s = s.replace(RUN, ' ');
    if ((o.conservative ? afterSpace === out.length : space) && s.startsWith(' ')) s = s.slice(1);
    if (!s) return;
    out.push(s);
    space = s.endsWith(' ');
    if (space) afterSpace = out.length;
    lastText = space && !o.conservative ? out.length - 1 : -1;
  };
  const element = (node, parentTag, next, keep) => {
    const tag = node.tagName;
    const html = isHtml(node);
    const block = html && BLOCK.has(tag);
    const at = node.sourceCodeLocation;
    if (block) lineEnds();
    const attrs = node.attrs.map((a) => writeAttribute(a, o.quotes && !mode.explicit)).join(' ');
    // Tags the parser had to supply (html, head, tbody ...) weren't written, so they aren't added.
    const implied = html && !mode.explicit && !at?.startTag && !(at && VOID.has(tag));
    const canOmit = o.optional && !mode.explicit && html;
    const children = kids(node);
    const omitStart = implied || (canOmit && !attrs && (tag === 'html' || tag === 'head' || (tag === 'body' && !/^(meta|link|script|style|template|noscript)$/.test(children[0]?.tagName || ''))) && children[0]?.nodeName !== '#comment');
    const selfClose = !html && !children.length;
    if (!omitStart) out.push(`<${tag}${attrs ? ` ${attrs}` : ''}${selfClose ? (o.quotes && attrs && !/["']$/.test(attrs) ? ' /' : '/') : ''}>`);
    if ((html && VOID.has(tag)) || selfClose) {
      if (block) lineEnds(); else if (html && tag !== 'wbr') { space = false; lastText = -1; }
      return;
    }
    if (html && RAW.has(tag)) {
      if (!HIDDEN.has(tag)) { space = false; lastText = -1; }
      const before = out.length;
      for (const c of children) out.push(c.value ?? '');
      if (tag === 'plaintext') return;
      if (lastText >= before) lastText = -1;
    } else if (html && KEEP_SPACE.has(tag)) {
      // The parser drops one newline right after the tag; written twice, the text keeps its own.
      if (children[0]?.value?.startsWith('\n')) out.push('\n');
      nodes(children, tag, true);
      space = false; lastText = -1;
    } else {
      const box = html && BOX.has(tag);
      if (box) { lastText = -1; space = true; }
      nodes(children, tag, keep);
      if (box) { lineEnds(); space = false; }
    }
    if (block) lineEnds();
    if (implied || (canOmit && END[tag]?.(next, parentTag))) return;
    out.push(`</${tag}>`);
  };
  const blank = (n) => n?.nodeName === '#text' && !strip(n.value);
  const nodes = (list, parentTag, keep = false) => list.forEach((c, i) => {
    if (c.nodeName === '#text') {
      if (keep) out.push(escapeText(c.value)); else text(c);
    } else if (c.nodeName === '#comment') out.push(`<!--${c.data}-->`);
    else if (c.nodeName === '#documentType') out.push(mode.doctype ? source.slice(c.sourceCodeLocation.startOffset, c.sourceCodeLocation.endOffset) : '<!doctype html>');
    else {
      const n = list[i + 1 + (!keep && !o.conservative && blank(list[i + 1]) ? 1 : 0)];
      element(c, parentTag, n ? n.tagName || '#other' : null, keep);
    }
  });
  nodes(tree.childNodes, '');
  if (!o.conservative) lineEnds();
  return out.join('');
}

// ---- checking it --------------------------------------------------------------------------------

/** What a page says, without the whitespace that may have changed. */
function meaning(root) {
  const out = [];
  const walk = (list, exact) => {
    let run = '';
    const flush = () => { if (run) out.push(['text', run]); run = ''; };
    for (const n of list) {
      if (n.nodeName === '#text') { run += exact ? n.value : strip(n.value); continue; }
      if (n.nodeName === '#documentType') continue;
      flush();
      if (n.nodeName === '#comment') { out.push(['comment', n.data]); continue; }
      out.push(['open', n.namespaceURI, n.tagName, ...n.attrs.map((a) => `${attrName(a)}=${a.value}`).sort()]);
      walk(kids(n), exact || (isHtml(n) && (RAW.has(n.tagName) || KEEP_SPACE.has(n.tagName))));
      out.push(['close']);
    }
    flush();
  };
  walk(root.childNodes, false);
  return JSON.stringify(out);
}

/**
 * @param {string} source
 * @param {{comments: boolean, conservative: boolean, quotes: boolean, optional: boolean,
 *   css?: (text: string, inline: boolean) => string, js?: (text: string, inline: boolean, module: boolean) => Promise<string>}} o
 */
export async function minifyHtml(source, o) {
  const { parse, parseFragment } = await import('parse5');
  const page = /<!doctype|<html[\s>]|<head[\s>]|<body[\s>]/i.test(source);
  const read = (html) => (page ? parse : parseFragment)(html, { sourceCodeLocationInfo: true });

  // Server templates (<% %>, <?php ?>) aren't HTML. Each is swapped for a word while the page is read, then put back.
  let mark = 'bladetpl';
  while (source.toLowerCase().includes(mark)) mark += 'x';
  const found = [];
  const marked = swapTemplates(source, (m) => `${mark}${found.push(m) - 1}z`);
  const hasTemplate = (s) => found.length > 0 && s.includes(mark);
  const restore = (s) => (found.length ? s.replace(new RegExp(`${mark}(\\d+)z`, 'g'), (_, i) => found[i]) : s);

  // CSS or JavaScript that can't be read, or that would end its own element, stays as written.
  const ends = /<\/(script|style)|<!--/i;
  const attempt = (fn) => async (text, inline, module) => {
    if (!fn || !text.trim()) return text;
    try { const r = await fn(text, inline, module); return !inline && ends.test(r) ? text : r; } catch { return text; }
  };
  const tree = read(marked);
  await clean(tree, o, { hasTemplate, css: attempt(o.css), js: attempt(o.js) });
  const wanted = meaning(tree);
  for (const mode of [{}, { doctype: true }, { doctype: true, rewrite: true, explicit: true }]) {
    const out = write(tree, marked, o, mode);
    if (meaning(read(out)) !== wanted) continue;
    // With templates back in place, a browser must still read the same page it would have read before.
    const whole = restore(out);
    if (!found.length || (await sameWithTemplates(read, source, whole, o))) return whole;
  }
  return source;
}

async function sameWithTemplates(read, before, after, o) {
  const settle = async (html) => { const t = read(html); await clean(t, { ...o, comments: false }, { hasTemplate: () => false, css: async (x) => strip(x), js: async (x) => strip(x) }); return t; };
  const shape = (t) => { const out = []; const walk = (l) => { for (const n of l) if (n.tagName) { out.push(n.tagName, n.attrs.map(attrName).sort().join()); walk(kids(n)); out.push('/'); } }; walk(t.childNodes); return out.join(' '); };
  return shape(await settle(before)) === shape(await settle(after));
}
