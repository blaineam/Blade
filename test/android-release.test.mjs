// What an Android release must have, checked without building it: the two settings, every string in every language, the support note,
// a build workflow that cannot publish, and a release gate that covers the Android suites.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const NOTE = 'Paid features are completely optional. Blade is one of more than 24 apps that one person makes as a hobby project, not as a full-time job. Your support funds new features and the fixes each new device and software update requires. If you find Blade useful, it is appreciated, and the app keeps working either way.';
const DIRS = { de: 'values-de', es: 'values-es', fr: 'values-fr', it: 'values-it', ja: 'values-ja', ko: 'values-ko', 'pt-BR': 'values-pt-rBR', 'zh-Hans': 'values-b+zh+Hans' };
const strings = (dir) => Object.fromEntries([...read(`android/app/src/main/res/${dir}/strings.xml`).matchAll(/<string name="(\w+)"(?![^>]*translatable="false")[^>]*>([\s\S]*?)<\/string>/g)].map((m) => [m[1], m[2].replaceAll('&amp;', '&')]));
const holes = (s) => [...s.matchAll(/%\d\$[sd]/g)].map((m) => m[0]).sort().join(' ');

test('release.properties has the buy page, a public key of the right size and a version', () => {
  const p = Object.fromEntries(read('android/release.properties').split('\n').filter((l) => l && !l.startsWith('#')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  assert.equal(new URL(p.bladeBuyUrl).protocol, 'https:');
  assert.ok(new URL(p.bladeBuyUrl).pathname.endsWith('/buy/'));
  for (const k of p.bladeLicenceKeys.split(',')) { assert.match(k, /^[A-Za-z0-9_-]{43}$/); assert.equal(Buffer.from(k, 'base64url').length, 32); }
  assert.match(p.bladeVersionName, /^\d+\.\d+\.\d+$/);
  assert.ok(Number(p.bladeVersionCode) > 1101);
  assert.deepEqual(Object.keys(p).sort(), ['bladeBuyUrl', 'bladeLicenceKeys', 'bladeVersionCode', 'bladeVersionName'], 'nothing else, and never a private key, belongs in this file');
});

test('the Android app says everything in all nine languages', () => {
  const en = strings('values');
  for (const [lang, dir] of Object.entries(DIRS)) {
    const s = strings(dir);
    assert.deepEqual(Object.keys(s).sort(), Object.keys(en).sort(), lang);
    for (const k of Object.keys(en)) { assert.ok(s[k].trim(), `${lang}.${k}`); assert.equal(holes(s[k]), holes(en[k]), `${lang}.${k} placeholders`); }
  }
});

test('the support note is the same on the plans screen, the buy page and the page paywall, in every language', () => {
  const buy = JSON.parse(read('src/buy/strings.json'));
  assert.equal(strings('values').pro_note, NOTE);
  assert.equal(buy.en.optional, NOTE);
  assert.ok(read('src/ui/views/paywall.js').includes(NOTE));
  // The buy page is formal in German and Spanish, the app is not; everything else is word for word the same.
  const informal = { de: (s) => s.replace('Ihre Unterstützung', 'Deine Unterstützung').replace('Wenn Sie Blade nützlich finden', 'Wenn du Blade nützlich findest'), es: (s) => s.replace('Su apoyo', 'Tu apoyo').replace('le resulta', 'te resulta') };
  for (const [lang, dir] of Object.entries(DIRS)) {
    const app = strings(dir).pro_note;
    assert.equal((informal[lang] || ((s) => s))(buy[lang].optional), app, lang);
    assert.equal(JSON.parse(read(`i18n/${lang}/pro.json`))[NOTE], app, lang);
    assert.match(app, /24/);
  }
});

test('the Android workflow builds and tests but cannot sign or publish', () => {
  const y = read('.github/workflows/android.yml').replace(/^\s*#.*$/gm, '');
  assert.match(y, /permissions:\n {2}contents: read\n/);
  assert.equal((y.match(/permissions:/g) || []).length, 1);
  assert.doesNotMatch(y, /secrets\.|write|id-token|apksigner sign|jarsigner|keystore|gh release|tags:|continue-on-error/);
  for (const must of ['checkReleaseSettings', 'refused -PbladeBuyUrl=\n', 'refused -PbladeLicenceKeys=\n', ':core:test', ':app:lintDirectDebug', ':app:assembleDirectRelease', 'check-release-apks.sh', 'ci-emulator.sh']) assert.ok(y.includes(must), must);
  for (const s of ['android/scripts/check-release-apks.sh', 'android/scripts/ci-emulator.sh']) assert.ok(existsSync(new URL(`../${s}`, import.meta.url)), s);
  for (const use of y.match(/uses: \S+/g)) assert.match(use, /@[0-9a-f]{40}$/, `${use} must be pinned`);
});

test('the release gate covers the Android suites, but not the one that is known to hang', async () => {
  const { default: qa } = await import('../soren.config.mjs');
  for (const s of ['android-web', 'android-unit', 'android-build', 'android-ui']) { assert.ok(qa.suites[s], s); assert.ok(qa.release.requireGreen.includes(s), s); }
  assert.ok(qa.suites['android-ui-lowram'], 'the suite stays available to run by hand');
  assert.ok(!qa.release.requireGreen.includes('android-ui-lowram'));
  for (const s of qa.release.requireGreen) assert.ok(qa.suites[s], `${s} is not a suite`);
});
