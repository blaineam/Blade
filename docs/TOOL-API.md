# Writing a Blade tool

A **pack** is one file, `src/tools/<pack>.js`, whose default export is an array of tool objects.
Packs are discovered automatically. `src/tools/encode-base.js` is the reference.

```js
import { t, msg } from '../core/i18n.js';
import { ToolError, makeFile, renameExt } from '../core/values.js';

export default [{
  id: 'reverse-text',              // kebab-case, unique across all packs; it is the page's address
  name: msg('Reverse Text'),
  cat: 'text',                     // an id from CATEGORIES in src/core/registry.js
  desc: msg('Reverse the characters of your text.'),   // one sentence, under 170 characters
  tags: ['backwards', 'mirror'],   // extra English search words (not translated)
  in: 'text',                      // 'text' (default) | 'file' (one at a time; many = batch) | 'files' (all at once) | 'none'
  opts: [
    { id: 'words', type: 'bool', label: msg('Reverse word order instead'), default: false },
  ],
  run: (input, o) => (o.words ? input.split(' ').reverse().join(' ') : [...input].reverse().join('')),
  example: { in: 'abc', out: 'cba' },
}];
```

## Rules

**Imports.** A pack must import cleanly in Node: no `window`, `document`, `navigator` or `Image` at
module level. Load libraries inside `run`, `ui` or `view` with a literal specifier:
`const { minify } = await import('terser');`. For CommonJS packages use
`const m = await import('x'); const X = m.default || m;`. Use only dependencies already in
package.json. No network requests, no CDNs, no `eval`, no `new Function` (the Content Security
Policy blocks them), and never execute anything the user typed.

**Translation.** Every string a person can see goes through `msg('…')` (in tool metadata: `name`,
`desc`, option `label`, `help`, `placeholder`, and select labels) or `t('…')` (in code: errors,
widget text, report labels). The argument must be one literal string. Use `{name}` placeholders:
`t('Found {count} matches', { count })`. Never concatenate translated fragments into sentences.
Brand and format names that never translate (JSON, PNG, SHA-256, px) can be plain strings.
Do not translate machine output (converted data, generated code).

**Options.** Types: `bool`, `select`, `int`, `number`, `range` (`min`, `max`, `step`), `text`,
`textarea`, `color`, `file`. Every option except `file` needs a `default`. Select `choices` are
`'value'` or `['value', msg('Label')]`. Option ids `in`, `each`, `name` and `run` are reserved.
Options arrive already coerced and clamped. Give numeric options a sensible `max`, because options
can come from a stranger's link and must not be able to exhaust memory.

**Values.** `run(input, opts, ctx)` may be async. `input` is a string for `in: 'text'`, a file
`{name, type, bytes: Uint8Array}` for `'file'`, an array of files for `'files'`, and undefined for
`'none'`. Return a string, a file (`makeFile(name, bytes, mime)`), or a non-empty array of files.
Throw `ToolError` with a translated message for bad input. `ctx.progress(0..1)` reports progress;
`ctx.signal` aborts; `ctx.asset('wasm/x.wasm')` is the URL of a codec listed in
`src/tools/<pack>.assets.json` (`{"wasm/x.wasm": "node_modules/pkg/x.wasm"}`).

**Secrets.** Mark passphrases, passwords, keys and tokens with `secret: true`. They are masked and
are never written into share links, Shortcut links, commands or saved Blades.

**Helpers** shared between packs go in `src/tools/lib/`. Every `.js` file directly in `src/tools/`
is loaded as a pack and must have a default export.

**Each line separately** is automatic for every `in: 'text'` tool: do not add your own option for
it. Set `eachLine: false` where running per line makes no sense (sorting lines, whole documents).

**Flags.** `live: false` waits for the Run button (slow work, or random output the user should
trigger deliberately). `browser: true` marks a tool that needs DOM or canvas, so Node tests and the
CLI skip it. `accept: 'image/*'` filters the file picker. `aliases: ['old-id']`.

**Examples.** Every runnable non-browser tool needs `example: { in, opts, out | match }`; the test
suite runs them all. Prefer exact `out`; use `match: /…/` for random or time-based results. `in`
also powers the page's "Try an example" button, so give browser tools a text example when useful
(with `node: false`).

**Rich previews.** `view(el, output, opts, helpers)` draws extra DOM above the text output
(swatches, a rendered preview, a table). The text output must still be useful on its own.

**Interactive tools** replace `run` with `ui(root, ctx)` (they cannot be Blade steps, so prefer
`run` + `view` wherever the tool is a transformation or a generator). `ctx` has: `t`, `h`
(`h('div.box', {onclick}, children…)`), `button(label, onclick, 'primary'|'small')`,
`copy(text)`, `copyButton(getText, label)`, `download(file)`, `toast(msg)`, `pickFiles({accept, multiple})`,
`dropTarget(el, files => …)`, `fileCard(file, urlsArray)`, `makeFile`, `optionField(option, valuesObj, onChange)`,
`debounce(fn, ms)`, `asset(path)`, `params` (`o.*` values from the link: validate them), `input`
(link text), `handoff` (text or files carried from the home page). `ui` may return a cleanup
function (stop timers, cameras, audio, object URLs).

**Safety.** Never put user data into `innerHTML`, `outerHTML`, `insertAdjacentHTML` or a `style`
attribute string. Build DOM with `h()` and set `textContent`. To preview user HTML or Markdown, use
`h('iframe.sandbox', { sandbox: '', srcdoc: html })` (an empty sandbox: no scripts, no same
origin). To preview SVG, show it as an `<img>` from a blob URL, never inline.

**Styling.** Reuse these classes: `.box`, `.split`, `.stage`, `.checker`, `.row`, `.options`,
`.field`, `.swatches`, `.swatch` (with a child `span`), `.code-block`, `.table-wrap`,
`.stats-grid` > `.stat` (`strong` + `span`), `.status.ok|.error`, `iframe.sandbox`. Set dynamic
styles with `el.style.setProperty`. Don't edit shared files for one tool.

## Checking your work

```bash
node --test test/tools.test.mjs      # runs every example
NO_OG=1 npm run build                # bundles for the browser; must be warning-free
```
