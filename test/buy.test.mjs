import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { BUY_LANGS, writeBuyPage } from '../build/buy.mjs';

const root = new URL('..', import.meta.url).pathname;
const strings = JSON.parse(readFileSync(new URL('../src/buy/strings.json', import.meta.url), 'utf8'));
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join(',');

test('the buy page says everything in all nine languages with the same placeholders', () => {
  assert.deepEqual(Object.keys(strings).sort(), [...BUY_LANGS].sort());
  for (const lang of BUY_LANGS) {
    assert.deepEqual(Object.keys(strings[lang]), Object.keys(strings.en), lang);
    for (const [k, v] of Object.entries(strings[lang])) {
      assert.ok(v.trim().length > 0, `${lang}.${k} is empty`);
      assert.equal(placeholders(v), placeholders(strings.en[k]), `${lang}.${k} placeholders`);
    }
  }
});

test('no prices or store wording are written into the page text', () => {
  for (const lang of BUY_LANGS) for (const [k, v] of Object.entries(strings[lang])) {
    assert.doesNotMatch(v, /\$\s?\d|\d\s?(USD|EUR)|Google Play|Play Store|App Store/i, `${lang}.${k}`);
  }
});

function build() {
  const out = {};
  writeBuyPage((p, d) => { out[p] = d; }, root);
  return out;
}

test('the page is locked down: no inline script or style, connects only to the licensing service, never framed', () => {
  const f = build();
  const html = f['buy/index.html'];
  const csp = /Content-Security-Policy" content="([^"]+)"/.exec(html)[1];
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /script-src 'self'(;|$)/);
  assert.match(csp, /style-src 'self'(;|$)/);
  assert.match(csp, /connect-src https:\/\/licensed\.wemiller\.com(;|$)/);
  assert.match(csp, /frame-ancestors 'none'/);
  assert.doesNotMatch(csp, /unsafe-/);
  assert.doesNotMatch(html, /<script(?![^>]*\bsrc=)/);
  assert.doesNotMatch(html, /\sstyle=|\son\w+=/);
  assert.match(f['buy/buy.js'], /API = "https:\/\/licensed\.wemiller\.com"/);
});

test('the page script parses, uses no innerHTML, and only ever redirects to an https checkout URL', () => {
  const js = build()['buy/buy.js'];
  new vm.Script(js);
  assert.doesNotMatch(js, /innerHTML|insertAdjacentHTML|eval\(|new Function/);
  assert.match(js, /startsWith\('https:\/\/'\)/);
});

test('a native bundle never carries the purchase page', () => {
  const build_ = readFileSync(new URL('../build/build.mjs', import.meta.url), 'utf8');
  assert.match(build_, /if \(!process\.env\.BLADE_NATIVE\) writeBuyPage/);
});

// A just-enough DOM to run the page script: elements are plain objects, events are called by the test.
function run({ search = '', responses, languages = ['de-DE'] }) {
  const els = {};
  const el = (id) => els[id] ??= { id, textContent: '', hidden: false, disabled: false, value: '', href: '', handlers: {}, kids: [],
    append(...k) { this.kids.push(...k); }, addEventListener(t, f) { this.handlers[t] = f; }, select() {} };
  const calls = []; let location = { search, origin: 'https://wemiller.com', pathname: '/tools/blade/buy/', href: '' };
  const document = { documentElement: {}, title: '', getElementById: el, createElement: () => ({ ...el('x' + Math.random()), handlers: {}, kids: [], append(...k) { this.kids.push(...k); }, addEventListener(t, f) { this.handlers[t] = f; } }) };
  const fetch = async (url, init) => {
    calls.push([url, init && JSON.parse(init.body)]);
    const r = responses.shift();
    return { status: r.status ?? 200, ok: (r.status ?? 200) < 300, json: async () => r.body };
  };
  const ctx = { document, location, navigator: { languages, language: languages[0] }, fetch, URLSearchParams, Intl, JSON, setTimeout: (f) => f(), history: { replaceState() {} },
    get location_() { return location; } };
  ctx.location = location;
  vm.runInNewContext(readFileSync(new URL('../build/buy.mjs', import.meta.url), 'utf8').length ? (() => { const o = {}; writeBuyPage((p, d) => { o[p] = d; }, root); return o['buy/buy.js']; })() : '', ctx);
  return { els, calls, ctx, document };
}
const tick = () => new Promise((r) => setImmediate(r));

test('the page lists the plans from the service in the person\'s language and sends the chosen one to checkout', async () => {
  const plans = { plans: [
    { plan: 'pro-monthly', price_cents: 123, currency: 'usd' }, { plan: 'pro-yearly', price_cents: 4567, currency: 'usd' },
    { plan: 'pro-lifetime', price_cents: 8901, currency: 'usd' }, { plan: 'gift', price_cents: null, currency: null }] };
  const t = run({ responses: [{ body: plans }, { body: { url: 'https://checkout.stripe.com/c/pay/cs_x' } }] });
  await tick(); await tick();
  assert.equal(t.document.title, 'Blade Pro');
  assert.equal(t.els.plans.kids.length, 3, 'the comp-only gift plan is not offered');
  assert.match(t.els.plans.kids[0].kids[2].textContent, /1,23/, 'the price is formatted for the language and comes from the service');
  assert.match(t.els.plans.kids[1].kids[2].textContent, /7 Tagen/);
  t.els.plans.kids[1].kids[0].handlers.change();
  assert.equal(t.els.go.disabled, false);
  await t.els.go.handlers.click(); await tick();
  const [, body] = t.calls[1];
  assert.deepEqual(body.product, 'blade'); assert.equal(body.plan, 'pro-yearly');
  assert.match(body.success_url, /^https:\/\/wemiller\.com\/tools\/blade\/buy\/\?lang=de$/); assert.match(body.cancel_url, /canceled=1/);
});

test('a plan picked in the app is already picked here, nothing is bought by opening the page, and an unknown plan picks nothing', async () => {
  const body = () => ({ plans: [{ plan: 'pro-monthly', price_cents: 123, currency: 'usd' }, { plan: 'pro-yearly', price_cents: 4567, currency: 'usd' }] });
  const t = run({ search: '?lang=en&plan=pro-yearly', responses: [{ body: body() }] });
  await tick(); await tick();
  assert.equal(t.els.plans.kids[1].kids[0].checked, true);
  assert.notEqual(t.els.plans.kids[0].kids[0].checked, true);
  assert.equal(t.els.go.disabled, false);
  assert.equal(t.calls.length, 1, 'only the plan list was asked for');
  const u = run({ search: '?lang=en&plan=gift', responses: [{ body: body() }] });
  await tick(); await tick();
  assert.equal(u.els.go.disabled, true);
});

test('coming back from checkout claims the key, waits while the payment confirms, and shows an Open in Blade link', async () => {
  const t = run({ search: '?session_id=cs_live_x&lang=en', responses: [{ status: 202, body: { status: 'pending' } }, { body: { licence: 'BLD1.abc.def' } }] });
  for (let i = 0; i < 6; i++) await tick();
  assert.equal(t.calls[0][0], 'https://licensed.wemiller.com/v1/claim');
  assert.deepEqual(t.calls[0][1], { session_id: 'cs_live_x', app: 'blade-direct' });
  assert.equal(t.els.key.value, 'BLD1.abc.def');
  assert.equal(t.els.open.href, 'blade://license?key=BLD1.abc.def');
  assert.equal(t.els.keybox.hidden, false);
});

test('an unknown purchase and a failed claim are said plainly, and no key is shown', async () => {
  const t = run({ search: '?session_id=cs_nope&lang=en', responses: [{ status: 404, body: { error: 'unknown_session' } }] });
  for (let i = 0; i < 4; i++) await tick();
  assert.match(t.els.status.textContent, /could not be found/);
  assert.equal(t.els.key?.value ?? '', '');
});
