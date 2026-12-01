// Ready-made Blades. Each gets its own page and share poster. A test runs every `steps` string
// through the parser and checks every tool and option exists.
import { msg } from './i18n.js';

export default [
  { id: 'clean-list', name: msg('Clean a List'), desc: msg('Trim every line, drop blanks and duplicates, then sort.'),
    steps: 'trim-lines/remove-empty-lines/dedupe-lines/sort-lines', sample: '  banana\napple\n\nbanana\n  cherry ' },
  { id: 'base64-lines', name: msg('Base64 Every Line'), desc: msg('Encode each line to Base64 on its own.'),
    steps: 'base64-encode;each', sample: 'first line\nsecond line' },
  { id: 'url-safe-lines', name: msg('URL-Encode Every Line'), desc: msg('Percent-encode each line on its own.'),
    steps: 'url-encode;each', sample: 'a b&c\nhello world?' },
  { id: 'json-tidy', name: msg('Tidy JSON'), desc: msg('Sort the keys and pretty-print JSON.'),
    steps: 'json-sort-keys/json-format', sample: '{"b":2,"a":{"d":4,"c":3}}' },
  { id: 'slug-lines', name: msg('Titles to Slugs'), desc: msg('Turn a list of titles into clean URL slugs.'),
    steps: 'trim-lines/remove-empty-lines/slugify;each', sample: 'Ten Ways to Ship Faster\nWhat’s New in 2027?' },
  { id: 'email-harvest', name: msg('Tidy an Email List'), desc: msg('Pull the email addresses out of any text, de-duplicate and sort them.'),
    steps: 'extract-emails/dedupe-lines/sort-lines', sample: 'Ping Ada <ada@example.com> and bob@example.org, then ada@example.com again.' },
];
