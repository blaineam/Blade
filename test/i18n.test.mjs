// Every language must have every string, with the same placeholders. After changing English text:
//   node build/translate.mjs chunks /tmp/chunks   (lists what is missing; see docs/TRANSLATING.md)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { collect, dictionary, placeholders } from '../build/strings.mjs';
import { LANGUAGES } from '../src/core/i18n.js';

const strings = Object.values(collect()).flat();

for (const { code } of LANGUAGES.slice(1)) {
  test(`${code} is complete`, () => {
    const dict = dictionary(code);
    const missing = strings.filter((s) => !dict[s]?.trim());
    assert.deepEqual(missing.slice(0, 10), [], `${missing.length} strings missing in ${code}`);
    const broken = strings.filter((s) => placeholders(s) !== placeholders(dict[s]));
    assert.deepEqual(broken.slice(0, 10), [], `${broken.length} strings in ${code} have different placeholders`);
  });
}
