// Shown in place of a Pro tool inside a native app that has not unlocked Blade Pro yet.
import { t } from '../../core/i18n.js';
import { getCategory } from '../../core/registry.js';
import { priceFor, purchase, restore, isLocked, PRODUCT_LAUNCH } from '../../core/pro.js';
import { h, button, toast } from '../dom.js';
import { url, navigate, render } from '../app.js';

export function paywallView(tool) {
  const cat = getCategory(tool.cat);
  const status = h('p.status', { role: 'status' });
  const buy = button(t('Unlock Blade Pro'), async () => {
    buy.disabled = true;
    try {
      if (await purchase(PRODUCT_LAUNCH)) { toast(t('Blade Pro is unlocked.')); render(); return; }
      status.textContent = t('The purchase did not complete.');
    } catch { status.textContent = t('The purchase did not complete.'); }
    buy.disabled = false;
  }, 'primary');
  priceFor(PRODUCT_LAUNCH).then((price) => { if (price) buy.textContent = t('Unlock Blade Pro for {price}', { price }); });

  const restoreButton = button(t('Restore purchase'), async () => {
    try {
      if (await restore()) { toast(t('Blade Pro is unlocked.')); render(); return; }
      status.textContent = t('There is no earlier purchase to restore.');
    } catch { status.textContent = t('There is no earlier purchase to restore.'); }
  }, 'small');

  return {
    title: t(tool.name),
    el: h('div.narrow.paywall', { style: { '--hue': String(cat.hue) } },
      h('p.crumb', h('a', { href: url() }, t('All tools')), ' / ', h('a', { href: url(`c/${cat.id}/`) }, t(cat.name))),
      h('h1', t(tool.name)),
      h('p', t(tool.desc)),
      h('h2', t('This tool is part of Blade Pro')),
      h('p', t('Blade Pro unlocks the native performance tools: site and SEO audits, document, image, PDF, archive and media conversion, the network tools only a native app can run, and tools that work on your folders, like finding duplicates, renaming files, reading text from pictures, enlarging images, removing backgrounds and batch video conversion. The tools that also exist on the website stay free there. One purchase unlocks everything in Blade Pro today. Features added later may be sold separately.')),
      h('p.fine', globalThis.BladeNative?.platform === 'android'
        ? t('Your licence key unlocks Blade Pro on every device where you enter it.')
        : t('Purchases belong to this store account and do not carry over to other stores.')),
      h('p.fine.support', t('Blade Pro is completely optional. Blade is one of more than 24 apps maintained by one person in their spare time, who does not earn enough to live on. Your support funds new features and the fixes each new device and software update requires. If you find Blade useful, it is appreciated, and the free tools stay free either way.')),
      h('div.actions', isLocked(tool) ? [buy, restoreButton] : [], button(t('Browse free tools'), () => navigate(url()), 'small')),
      status),
  };
}
