// Text art. What matters most: a script made from anyone's text must only print.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ansiLines, shellArt, shellAnimation, htmlArt, parseAnsi, plainLines } from '../src/tools/lib/art/cells.js';
import { imageToCells } from '../src/tools/lib/art/image.js';
import { readFileSync } from 'node:fs';
import { buildIndex, searchEmoji, withTone, codesFor } from '../src/tools/lib/art/emoji.js';

const HOSTILE = [
  `$(touch pwned) \`touch pwned\` ; touch pwned`,
  `' ; touch pwned ; echo '`,
  `'\\'' $HOME \${PATH} !! !$ #! %s %b %n 100%`,
  `back\\slash \\n \\t \\c \\0033 \\\\ end\\`,
  `"double" & | < > * ? [a] {b} ~ -n -e --`,
  `⣿▀▄█░ 日本語 😀`,
].join('\n');

const shells = ['sh', 'bash', 'zsh', 'dash'].filter((s) => spawnSync(s, ['-c', 'true']).status === 0);

function run(shell, script) {
  const dir = mkdtempSync(join(tmpdir(), 'blade-art-'));
  try {
    const out = execFileSync(shell, ['-c', script], { cwd: dir, encoding: 'utf8', timeout: 20_000 });
    assert.deepEqual(readdirSync(dir), [], `${shell} created a file: text was executed`);
    return out;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('shell output prints hostile text exactly, in every shell, and runs none of it', () => {
  assert.ok(shells.includes('sh'));
  // Typed escape codes are left as text here, so every backslash must survive.
  const rows = parseAnsi(HOSTILE, { spelled: false });
  rows[0][0].f = [1, 2, 3];
  for (const depth of ['none', 'truecolor', '256', '16']) {
    const lines = ansiLines(rows, depth);
    for (const shell of shells) {
      for (const header of [true, false]) assert.equal(run(shell, shellArt(lines, { header })), `${lines.join('\n')}\n`, `${shell} ${depth}`);
    }
  }
});

test('an animation script plays every frame and restores the cursor', () => {
  const frames = ['one $(touch pwned)', "two '"].map((text) => ({ lines: ansiLines(parseAnsi(text), 'none'), delay: 20 }));
  for (const shell of shells) {
    const out = run(shell, shellAnimation(frames, { loops: 2 }));
    assert.equal(out.split('one $(touch pwned)').length - 1, 2, shell);
    assert.equal(out.split("two '").length - 1, 2, shell);
    assert.ok(out.endsWith('\u001b[?25h\u001b[0m'), `${shell} restores the cursor`);
  }
});

test('only color codes survive: other terminal control sequences are removed', () => {
  const visible = (input) => {
    const out = ansiLines(parseAnsi(input), '16').join('\n').replace(/\u001b\[[0-9;]*m/g, '');
    assert.doesNotMatch(out, /[\u0000-\u001f\u007f-\u009f‮]/);
    return out;
  };
  assert.equal(visible('a\u001b]52;c;ZXZpbA==\u0007b\u001b]0;title\u001b\\c\u001b[2J\u001b[10;10Hd\u001bP+q\u001b\\e\u0007\u009bf‮g\u0000h\u001bci \u001b[31mj'), 'abcdefghi j');
  // The same attacks typed out as text.
  assert.equal(visible('j\\x1b]52;c;eA==\\x07k\\e]0;t\\al\\033[2Jm\\e[31mn'), 'jklmn');
});

test('ANSI colors round trip through cells', () => {
  const source = '\u001b[0;31mred\u001b[0;1;38;2;10;20;30;48;5;200m both \u001b[0m';
  assert.equal(ansiLines(parseAnsi(source), 'truecolor')[0], source);
  assert.match(ansiLines(parseAnsi(source), '16')[0], /^\u001b\[0;31mred\u001b\[0;1;30;(45|105)m/);
  assert.equal(plainLines(parseAnsi(source))[0], 'red both');
  assert.match(htmlArt(parseAnsi('<script>\u001b[32m&')), /&lt;script&gt;<span style="color:rgb\(13,188,121\)">&amp;<\/span>/);
});

const picture = (width, height, fn) => {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(fn(x, y), (y * width + x) * 4);
  return { data, width, height };
};

test('pictures become characters by brightness', () => {
  const halves = picture(20, 10, (x) => (x < 10 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  assert.deepEqual(plainLines(imageToCells(halves, { columns: 4 })), ['  @@']);
  assert.deepEqual(plainLines(imageToCells(halves, { columns: 4, invert: true })), ['@@']);
  assert.deepEqual(plainLines(imageToCells(halves, { columns: 4, style: 'braille' })), ['  ⣿⣿']);
  assert.deepEqual(plainLines(imageToCells(halves, { columns: 4, style: 'halfblock' })), ['  ██']);
});

test('color and transparency', () => {
  const stripes = picture(4, 4, (x, y) => (y < 2 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
  const [row] = imageToCells(stripes, { columns: 2, style: 'halfblock', color: true });
  assert.deepEqual(row[0], { c: '▀', f: [255, 0, 0], b: [0, 0, 255] });
  const clear = picture(4, 4, () => [255, 255, 255, 0]);
  for (const style of ['standard', 'braille', 'halfblock', 'blocks']) {
    assert.ok(imageToCells(clear, { columns: 2, style, color: true }).flat().every((c) => c.c === ' ' && !c.f && !c.b), style);
  }
});

test('extreme sizes stay within limits', () => {
  const tall = picture(1, 5000, () => [255, 255, 255, 255]);
  assert.equal(imageToCells(tall, { columns: 99999 }).length, 500);
  assert.equal(imageToCells(picture(3000, 1, () => [0, 0, 0, 255]), { columns: -4 })[0].length, 2);
});

const data = (path) => JSON.parse(readFileSync(new URL(`../node_modules/emojibase-data/${path}`, import.meta.url), 'utf8'));

test('emoji search, skin tones and codes, from the data the site ships', () => {
  const index = buildIndex(data('en/compact.json'), data('en/compact.json'), data('en/shortcodes/github.json'));
  assert.ok(index.length > 1800);
  for (const [query, emoji] of [['waving hand', '👋'], [':tada:', '🎉'], ['rocket', '🚀'], ['🥑', '🥑'], ['👋🏽', '👋']]) assert.equal(searchEmoji(index, query)[0].emoji, emoji, query);
  assert.deepEqual(searchEmoji(index, 'qqqqzz'), []);
  const wave = searchEmoji(index, 'waving hand')[0];
  assert.deepEqual([1, 3, 5].map((tone) => withTone(wave.skins, tone)), ['👋🏻', '👋🏽', '👋🏿']);
  const japanese = buildIndex(data('ja/compact.json'), data('en/compact.json'), data('en/shortcodes/github.json'));
  for (const query of ['ロケット', 'rocket']) assert.equal(searchEmoji(japanese, query)[0].emoji, '🚀', query);
  assert.equal(codesFor('👋').html, '&#x1F44B;');
  assert.equal(execFileSync('sh', ['-c', codesFor('👋🏽').shell], { encoding: 'utf8' }), '👋🏽\n');
});
