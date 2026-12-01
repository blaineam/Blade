// Gettext-style localisation: the English string is the key. Every user-visible string goes through
// t('…') with a literal first argument, so the extractor (build/strings.mjs) can find it and the
// coverage test can insist that every language has it.

export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'zh-Hans', name: '简体中文' },
  { code: 'ja', name: '日本語' },
  { code: 'de', name: 'Deutsch' },
  { code: 'fr', name: 'Français' },
  { code: 'es', name: 'Español' },
  { code: 'ko', name: '한국어' },
  { code: 'pt-BR', name: 'Português (Brasil)' },
  { code: 'it', name: 'Italiano' },
];

let dictionary = {};
let language = 'en';

export function setLanguage(code, dict = {}) {
  language = code;
  dictionary = dict;
}

export const getLanguage = () => language;

/** Fill {name} placeholders. */
const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (m, k) => (k in vars ? String(vars[k]) : m)) : s);

export function t(text, vars) {
  return fill(Object.hasOwn(dictionary, text) ? dictionary[text] : text, vars);
}

/** Marks a string for extraction without translating it yet (module-level tables). */
export const msg = (text) => text;

export function matchLanguage(tag) {
  if (!tag) return null;
  const lower = tag.toLowerCase();
  if (lower.startsWith('zh')) return 'zh-Hans';
  if (lower.startsWith('pt')) return 'pt-BR';
  const hit = LANGUAGES.find((l) => l.code.toLowerCase() === lower || l.code.toLowerCase() === lower.split('-')[0]);
  return hit ? hit.code : null;
}
