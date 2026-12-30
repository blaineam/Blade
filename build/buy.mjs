// The Blade Pro buy and key page for the sideloaded Android app: /buy/ on the website build only (never in a native bundle).
// A static page with its own strict CSP: it may talk only to the licensing service, and it keeps no data of its own.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const API = (process.env.BUY_API || 'https://licensed.wemiller.com').replace(/\/$/, '');
export const BUY_LANGS = ['en', 'de', 'es', 'fr', 'it', 'ja', 'ko', 'pt-BR', 'zh-Hans'];

const CLIENT = `(() => {
  'use strict';
  const API = ${JSON.stringify(API)}, PRODUCT = 'blade', APP = 'blade-direct';
  const STRINGS = __STRINGS__;
  const LANGS = Object.keys(STRINGS);
  const pick = () => {
    const asked = new URLSearchParams(location.search).get('lang');
    const wanted = [asked, ...(navigator.languages || [navigator.language])].filter(Boolean);
    for (const w of wanted) {
      if (LANGS.includes(w)) return w;
      const base = w.split('-')[0].toLowerCase();
      if (base === 'zh') return 'zh-Hans';
      if (base === 'pt') return 'pt-BR';
      const hit = LANGS.find((l) => l.toLowerCase() === base);
      if (hit) return hit;
    }
    return 'en';
  };
  const lang = pick();
  const S = { ...STRINGS.en, ...STRINGS[lang] };
  document.documentElement.lang = lang;
  document.title = S.title;
  const $ = (id) => document.getElementById(id);
  const say = (el, text) => { el.textContent = text; };
  const post = (path, body) => fetch(API + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const money = (cents, cur) => new Intl.NumberFormat(lang, { style: 'currency', currency: String(cur || 'usd').toUpperCase() }).format(cents / 100);
  say($('title'), S.title); say($('lead'), S.lead); say($('optional'), S.optional); say($('stripe'), S.stripe);

  const params = new URLSearchParams(location.search);
  const session = params.get('session_id');
  const status = $('status');

  if (session) { claim(session); } else { plans(); }

  async function plans() {
    say(status, params.has('canceled') ? S.cancelled : S.loadingPlans);
    let list;
    try {
      const r = await fetch(API + '/v1/plans/' + PRODUCT);
      list = (await r.json()).plans.filter((p) => p.plan.startsWith('pro-') && p.price_cents);
      if (!r.ok || !list.length) throw new Error('plans');
    } catch { say(status, S.plansFailed); return; }
    if (!params.has('canceled')) say(status, '');
    const box = $('plans'); box.textContent = '';
    let chosen = null;
    const go = $('go'); go.hidden = false; go.disabled = true; say(go, S.continue);
    for (const p of list) {
      const kind = p.plan.slice(4);
      const label = document.createElement('label'); label.className = 'plan';
      const input = document.createElement('input'); input.type = 'radio'; input.name = 'plan'; input.value = p.plan;
      input.addEventListener('change', () => { chosen = p.plan; go.disabled = false; });
      // The app opens this page with the plan the person picked there (?plan=); it is only picked here too, never bought.
      if (p.plan === params.get('plan')) { input.checked = true; chosen = p.plan; go.disabled = false; }
      const name = document.createElement('strong'); say(name, S[kind]);
      const price = document.createElement('span'); say(price, S[kind + 'Price'].replace('{price}', money(p.price_cents, p.currency)));
      label.append(input, name, price); box.append(label);
    }
    go.addEventListener('click', async () => {
      if (!chosen) return;
      go.disabled = true; say(status, '');
      try {
        const base = location.origin + location.pathname;
        const r = await post('/v1/checkout', { product: PRODUCT, plan: chosen, success_url: base + '?lang=' + lang, cancel_url: base + '?canceled=1&lang=' + lang });
        const d = await r.json();
        if (!r.ok || typeof d.url !== 'string' || !d.url.startsWith('https://')) throw new Error('checkout');
        location.href = d.url;
      } catch { say(status, S.checkoutFailed); go.disabled = false; }
    });
  }

  async function claim(id) {
    $('plans').hidden = true; $('go').hidden = true; say(status, S.claiming);
    for (let i = 0; i < 40; i++) {
      let r, d;
      try { r = await post('/v1/claim', { session_id: id, app: APP }); d = await r.json(); } catch { say(status, S.failed); return; }
      if (r.status === 200 && typeof d.licence === 'string') return show(d.licence);
      if (r.status === 202) { say(status, S.pending); await new Promise((ok) => setTimeout(ok, 3000)); continue; }
      say(status, r.status === 404 ? S.unknown : S.failed); return;
    }
    say(status, S.pending);
  }

  function show(key) {
    say($('status'), ''); $('keybox').hidden = false;
    say($('keytitle'), S.yourKey); say($('keyhelp'), S.keyHelp);
    $('key').value = key;
    const open = $('open'); say(open, S.open); open.href = 'blade://license?key=' + encodeURIComponent(key);
    const copy = $('copy'); say(copy, S.copy);
    copy.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(key); } catch { $('key').select(); document.execCommand('copy'); }
      say(copy, S.copied); setTimeout(() => say(copy, S.copy), 2000);
    });
    history.replaceState(null, '', location.pathname + '?lang=' + lang);
  }
})();
`;

const CSS = `:root{color-scheme:light dark;font-family:system-ui,sans-serif}
body{margin:0;padding:24px;display:grid;justify-items:center}
main{max-width:34rem;width:100%;line-height:1.5}
h1{margin:.2em 0}
.plan{display:grid;grid-template-columns:auto 1fr;gap:2px 12px;align-items:center;padding:12px;margin:8px 0;border:1px solid #8886;border-radius:10px;cursor:pointer}
.plan input{grid-row:span 2}
.plan span{opacity:.8}
button,.btn{font:inherit;padding:10px 16px;border-radius:10px;border:0;background:#4f46e5;color:#fff;cursor:pointer;text-decoration:none;display:inline-block}
button:disabled{opacity:.5;cursor:default}
textarea{width:100%;box-sizing:border-box;font:13px ui-monospace,monospace;min-height:7em;margin:8px 0}
.fine{font-size:.85em;opacity:.8}
[hidden]{display:none!important}`;

const HTML = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'self'; style-src 'self'; connect-src ${API}; base-uri 'none'; form-action 'none'; frame-ancestors 'none'">
<meta name="referrer" content="no-referrer"><meta name="robots" content="noindex">
<title>Blade Pro</title><link rel="stylesheet" href="buy.css"></head>
<body><main>
<h1 id="title">Blade Pro</h1>
<p id="lead"></p><p class="fine" id="optional"></p>
<div id="plans"></div><button id="go" hidden></button>
<p id="status" role="status"></p>
<section id="keybox" hidden><h2 id="keytitle"></h2><p id="keyhelp"></p>
<textarea id="key" readonly></textarea><p><a id="open" class="btn" href="#"></a> <button id="copy"></button></p></section>
<p class="fine" id="stripe"></p>
</main><script src="buy.js"></script></body></html>
`;

/** Writes dist/buy/{index.html,buy.js,buy.css} through the build's own write(). */
export function writeBuyPage(write, root) {
  const strings = JSON.parse(readFileSync(join(root, 'src/buy/strings.json'), 'utf8'));
  write('buy/index.html', HTML);
  write('buy/buy.css', CSS);
  write('buy/buy.js', CLIENT.replace('__STRINGS__', JSON.stringify(strings)));
}
