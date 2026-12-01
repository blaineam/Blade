// Per-browser conveniences only. Storage can be missing (private mode), so every access is guarded.
const read = (key, fallback) => {
  try {
    const v = JSON.parse(localStorage.getItem(`blade.${key}`));
    return v ?? fallback;
  } catch { return fallback; }
};
const write = (key, value) => {
  try { localStorage.setItem(`blade.${key}`, JSON.stringify(value)); } catch { /* not persisted */ }
};

export const store = { read, write };

export const favorites = () => read('favorites', []);
export function toggleFavorite(id) {
  const list = favorites();
  const next = list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
  write('favorites', next);
  return next.includes(id);
}

export const recents = () => read('recents', []);
export const addRecent = (id) => write('recents', [id, ...recents().filter((x) => x !== id)].slice(0, 12));

export const myBlades = () => read('blades', []);
export function saveBlade(name, link) {
  write('blades', [{ name, link, saved: Date.now() }, ...myBlades().filter((b) => b.name !== name)]);
}
export const deleteBlade = (name) => write('blades', myBlades().filter((b) => b.name !== name));

export const isTrustedShortcut = (name) => read('shortcuts', []).includes(name);
export const trustShortcut = (name) => write('shortcuts', [...new Set([...read('shortcuts', []), name])]);
export const trustedShortcuts = () => read('shortcuts', []);
export const forgetShortcuts = () => write('shortcuts', []);
