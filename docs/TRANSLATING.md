# Translations

Blade ships in English, 简体中文, 日本語, Deutsch, Français, Español, 한국어, Português (Brasil) and
Italiano. The English string is the key: `i18n/<lang>/*.json` maps `"English": "translation"`.

`npm test` fails when any language misses a string or changes its `{placeholders}`.

After adding or changing English text:

1. `node build/translate.mjs chunks work/chunks` writes the strings that still need translating as
   numbered JSON chunks. (It uses German to decide what is missing.)
2. For each language, write `work/<lang>/NN.json` with the same numeric keys.
3. `node build/translate.mjs merge <lang> work/chunks work/<lang> <new-file-name>` checks them and
   saves `i18n/<lang>/<new-file-name>.json`. Pick a name that doesn't overwrite an earlier file.

Keep product names (Blade), formats, tool ids, option flags and sample code untranslated.
