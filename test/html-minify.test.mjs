// The HTML minifier: what it removes, and that the result is always the same page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parse, parseFragment } from 'parse5';
import tools from '../src/tools/code.js';

const tool = tools.find((t) => t.id === 'html-minify');
const defaults = Object.fromEntries(tool.opts.map((o) => [o.id, o.default]));
const run = (html, o = {}) => tool.run(html, { ...defaults, ...o });

test('whitespace goes where it never shows and stays between words', async () => {
  assert.equal(await run('<div>\n  a <span> b </span>  c\n  <img src=x> d\n</div>\n<p> e </p>'), '<div>a <span>b </span>c <img src="x"> d</div><p>e</p>');
  assert.equal(await run('<p>a <!-- x --> b</p>', { conservative: true }), '<p>a b</p>');
  assert.equal(await run('<pre>a\n  b </pre><textarea> c\n</textarea>'), '<pre>a\n  b </pre><textarea> c\n</textarea>');
  assert.equal(await run('<pre>\n\na</pre>'), '<pre>\n\na</pre>');
});

test('a whole page', async () => {
  const page = '<!DOCTYPE html PUBLIC "-//W3C//DTD XHTML 1.0 Strict//EN" "x">\n<html lang="en">\n<head>\n<title> My  page </title>\n<style type="text/css"> a { color: #ff0000 } </style>\n<script type="text/javascript" src="x.js"></script>\n</head>\n<body class=" a  b ">\n<ul>\n<li>One\n<li>Two\n</ul>\n<form method="get"><input type="text" disabled="disabled"></form>\n</body>\n</html>\n';
  assert.equal(await run(page), '<!doctype html><html lang="en"><head><title>My page</title><style>a{color:red}</style><script src="x.js"></script></head><body class="a b"><ul><li>One</li><li>Two</li></ul><form><input disabled></form></body></html>');
  assert.equal(await run(page, { quotes: true, optional: true }), '<!doctype html><html lang=en><title>My page</title><style>a{color:red}</style><script src=x.js></script><body class="a b"><ul><li>One<li>Two</ul><form><input disabled></form>');
});

test('attributes and references keep their meaning', async () => {
  assert.equal(await run('<a href=" ?a=1&b=2&amp;copy=3 " title=\'say "hi"\' onclick="javascript: go( 1 );">&copy; &nbsp;x</a>'), '<a href="?a=1&b=2&copy=3" title=\'say "hi"\' onclick="go(1)">&copy; &nbsp;x</a>');
  assert.equal(await run('<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>', { quotes: true }), '<svg viewBox="0 0 1 1"><path d="M0 0"/></svg>');
  assert.equal(await run('<!--[if IE]><p>old</p><![endif]--><!--! kept --><!-- gone --><td>1</td>'), '<!--[if IE]><p>old</p><![endif]--><!--! kept --><td>1</td>');
});

test('CSS or JavaScript that cannot be read stays as written', async () => {
  assert.equal(await run('<script>if (</script><script type="application/ld+json">{ "a": 1 }</script>'), '<script>if (</script><script type="application/ld+json">{ "a": 1 }</script>');
});

test('server templates are left alone', async () => {
  assert.equal(await run('<ul>\n<% items.each do |i| %>\n<li class="<%= i.kind %>">  <%= i.name %>  </li>\n<% end %>\n</ul>'), '<ul><% items.each do |i| %><li class="<%= i.kind %>"><%= i.name %></li><% end %></ul>');
  assert.equal(await run('<?php if ($a > 1): ?>\n<p>Hi  <?= $name ?></p>\n<?php endif; ?>'), '<?php if ($a > 1): ?><p>Hi <?= $name ?></p><?php endif; ?>');
});

// Elements, attributes and text (without whitespace) as a browser would build them.
function page(html, whole) {
  const out = [];
  const walk = (node) => {
    let text = '';
    const flush = () => { if (text) out.push(text); text = ''; };
    for (const c of (node.content || node).childNodes || []) {
      if (c.nodeName === '#text') text += c.value.replace(/[ \t\n\f\r]+/g, '');
      if (!c.tagName) continue;
      flush();
      out.push(`<${c.tagName} ${c.attrs.map((a) => `${a.name}=${a.value}`).sort().join()}>`);
      walk(c);
      out.push('</>');
    }
    flush();
  };
  walk((whole ? parse : parseFragment)(html));
  return out.join('');
}

test('malformed markup never turns into a different page', async () => {
  const bits = ['<b>', '</b>', '<p>', '</p>', '<div>', '</div>', ' ', '\n', 'x', '&amp;', '&lt', '<table>', '<tr>', '<td>', '</table>', '<a href="q?a=1&b=2">', '</a>', '<!-- c -->', '<li>', '<ul>', '</ul>', '<select><option>', '</select>', '<svg><path d=1 />', '</svg>', '<title>', '</title>', '<noscript>', '</noscript>', '<br>', '<img alt=\'"\'>', '<pre>\n\n', '</pre>', '<textarea>\n', '</textarea>', '<template>', '</template>', '<body lang=x>', '<head>', '<html>', '<!doctype html>', '<i title="a>b">', '<button> ', '</button>', '<math><mi>', '</math>', '<iframe>', '</iframe>'];
  let seed = 20261230;
  const next = (n) => { seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff; return (seed >>> 8) % n; };
  for (let i = 0; i < 1500; i++) {
    const html = Array.from({ length: 2 + next(16) }, () => bits[next(bits.length)]).join('');
    if (!html.trim()) continue;
    const o = { comments: next(4) > 0, conservative: next(3) === 0, quotes: next(2) === 0, optional: next(2) === 0 };
    const out = await run(html, o);
    const whole = /<!doctype|<html|<head|<body/i.test(html);
    assert.equal(page(out, whole), page(html, whole), `${JSON.stringify(html)} with ${JSON.stringify(o)} became ${JSON.stringify(out)}`);
  }
});

test('large and unfinished input takes a moment, not minutes', async () => {
  const start = Date.now();
  await run('<table>' + '<tr><td> a </td></tr>\n'.repeat(40000) + '</table>');
  await run('<% '.repeat(100000));
  await run('<!--'.repeat(100000));
  assert.ok(Date.now() - start < 20000, `${Date.now() - start} ms`);
});
