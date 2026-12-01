// A second way to start a scan for browsers that block bookmarklets (Safari does): the same code, pasted
// into the console of the site's own tab.
import { t } from '../../../core/i18n.js';

export function consoleBox(ctx, getCode) {
  const { h, button, copy } = ctx;
  return h('details.box',
    h('summary', t('Safari or no bookmarks bar? Paste the code into the console instead')),
    h('ol',
      h('li', t('Copy the code:'), h('div.row', button(t('Copy console code'), () => copy(getCode())))),
      h('li', t('Open the site you want to check. In Safari, turn on the Develop menu in its settings first. Then open the JavaScript console (Option-Command-C in Safari, F12 in most other browsers).')),
      h('li', t('Paste the code, press Return, and follow what the browser says if it asks you to allow pasting.')),
      h('li', t('A new Blade tab shows the result. If the browser blocks the new tab, a scan file is saved for you to open instead.'))),
    h('p', h('small', t('Only paste code you trust. This is the same code as the bookmark, and it runs only on the page where you paste it.'))));
}
