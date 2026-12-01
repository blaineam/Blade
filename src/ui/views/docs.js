import { allTools } from '../../core/registry.js';
import { t } from '../../core/i18n.js';
import { h, button, copyButton, toast } from '../dom.js';
import { trustedShortcuts, forgetShortcuts } from '../state.js';
import { url, absoluteUrl, saveForOffline, BASE } from '../app.js';

const code = (text) => h('div.code-block', h('pre', text), copyButton(text));
const ordered = (...items) => h('ol', items.map((i) => h('li', i)));

export function shortcutsView() {
  const run = absoluteUrl('run/');
  const trusted = trustedShortcuts();
  const el = h('article.narrow.prose',
    h('h1', t('Blade and Apple Shortcuts')),
    h('p', t('Blade has no server, so a Shortcut runs a Blade by opening a link. Your text travels in the part of the address after #, which is never sent over the network.')),

    h('h2', t('1. Open a Blade with your text')),
    ordered(
      t('Add a “Text” action, or use the Shortcut’s input.'),
      t('Add “URL Encode” and set it to Encode.'),
      t('Add a “URL” action with the address below, and put the encoded text right after in=.'),
      t('Add “Open URLs”. Blade runs the steps and shows the result with a Copy button.')),
    code(`${run}#b=trim-lines/dedupe-lines/sort-lines&run=1&in=`),

    h('h2', t('2. Get the result back into your Shortcut')),
    h('p', t('Add return= with the name of a Shortcut. Blade can then hand the result to it as its input. One Shortcut can do both halves:')),
    ordered(
      t('Create a Shortcut named “Blade” that accepts Text input.'),
      t('Add “If” → Shortcut Input “has any value”, and put your follow-up actions inside it: Copy to Clipboard, Show Result, Save File and so on.'),
      t('In “Otherwise”: take the clipboard or ask for text, URL Encode it, and open the address below with the encoded text at the end.')),
    code(`${run}#b=base64-encode;each&run=1&return=Blade&in=`),
    h('p', t('The first time, Blade asks you to tap Send. You can tick the box so that this Shortcut name is trusted on this device and results go back without a tap. iOS may still ask you to allow opening Shortcuts.')),

    h('h2', t('Clipboard and files')),
    h('p', t('With from=clipboard instead of in=, Blade shows a single button that reads the clipboard and runs. Browsers require that tap. For images and files, open a run link without input and choose the files.')),
    code(`${run}#b=url-decode&from=clipboard`),

    h('h2', t('On a Mac: no browser at all')),
    h('p', t('The same tools run in Node.js. Use “Run Shell Script” in Shortcuts with input passed to stdin. Clone the repository once, run npm install, then:')),
    code(`node ~/Blade/bin/blade.mjs 'trim-lines | dedupe-lines | sort-lines'`),
    h('p', t('Tools that need a browser, such as most image tools, are not available this way.')),

    h('h2', t('Link reference')),
    h('table', h('tbody', [
      ['b=', t('Steps separated by /, options by ; — for example sort-lines;reverse/base64-encode;each')],
      ['cmd=', t('The same Blade as a URL-encoded command: sort-lines --reverse | base64-encode --each')],
      ['in=', t('URL-encoded input text')],
      ['in64=', t('Input text as URL-safe Base64')],
      ['from=clipboard', t('Offer a button that reads the clipboard')],
      ['run=1', t('Run as soon as the page opens')],
      ['return=', t('Name of the Shortcut that receives the result')],
      ['name=', t('A title for the Blade')],
    ].map(([k, v]) => h('tr', h('th', h('code', k)), h('td', v))))),
    h('p', t('Build any Blade in the Forge, then use “Copy Shortcut link”.'), ' ', h('a', { href: url('forge/') }, t('Open the Forge'))),
    trusted.length ? h('p', t('Trusted Shortcuts on this device: {names}', { names: trusted.join(', ') }), ' ',
      button(t('Forget them'), () => { forgetShortcuts(); toast(t('Done')); }, 'small')) : null);
  return { title: t('Apple Shortcuts'), el };
}

export function aboutView() {
  const el = h('article.narrow.prose',
    h('h1', t('About Blade')),
    h('p', t('Blade is a free, open-source collection of {count} web tools with no ads, no accounts and no tracking.', { count: allTools().length })),
    h('h2', t('Privacy')),
    h('p', t('Your text and files are processed by your own browser. Blade has no server that could receive them, and its security policy blocks the page from sending data to other sites. The web host still sees ordinary requests for Blade’s own pages.')),
    h('p', t('Favorites, recent tools, saved Blades and settings stay in this browser. Input is only put in a link when you ask for a link that includes it.')),
    h('p', t('Treat links from others with care: a Blade link can fill in text and choose tools. It cannot run its own code.')),
    h('h2', t('Offline')),
    h('p', t('Blade keeps working without a connection. Press the button to download every tool and codec now, or add Blade to your Home Screen.')),
    h('p', button(t('Save for offline'), saveForOffline, 'primary')),
    h('h2', t('Open source')),
    h('p', h('a', { href: 'https://github.com/blaineam/Blade', 'data-external': true }, t('Source code on GitHub')), ' · ',
      h('a', { href: `${BASE}licenses.txt`, 'data-external': true }, t('Third-party licenses'))));
  return { title: t('About & privacy'), el };
}
