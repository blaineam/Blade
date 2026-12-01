// Carries a value (text or files) from one in-app page to the next, in memory only.
let held = null;
export const handoff = {
  set(v) { held = v; },
  take() { const v = held; held = null; return v; },
};
