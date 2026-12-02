import { test } from 'node:test';
import assert from 'node:assert/strict';
import { removeAll } from '../src/core/values.js';
import { stripHtml } from '../src/tools/text-unicode.js';
import { writeSrt, writeVtt } from '../src/tools/lib/formats/subtitles.js';

test('removeAll cannot rebuild a removed pattern from the leftovers', () => {
  assert.equal(removeAll('<<b>b>x', /<[^<>]*>/g), 'x');
  assert.equal(removeAll('<scr<b>ipt>', /<[^<>]*>/g), '');
  assert.equal(removeAll('a-*-->/b', /\*\/|-->/g), 'a-b');
});

test('stripHtml leaves no tag behind when tags are nested inside tags', () => {
  assert.equal(stripHtml('<<b>script>alert(1)<</b>/script>'), 'alert(1)');
});

test('subtitle writers neutralise arrows and nested tags', () => {
  const cue = [{ start: 0, end: 1000, lines: ['a --> b', '<<x>i>hi'] }];
  assert.ok(!writeVtt(cue).split('\n').slice(3).join('\n').includes('-->'));
  assert.ok(!writeSrt(cue).includes('<<'));
});
