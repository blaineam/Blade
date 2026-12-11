// Pro gating for the native apps. The website never has a `BladeNative` bridge, so nothing here
// ever locks anything there: every tool stays free on the web. A native shell injects
// `globalThis.BladeNative` (see docs/NATIVE.md); only then do Pro tools ask for an entitlement.
//
// The split below is a PROPOSAL until the owner approves it. It is data, not behaviour: change the
// sets, nothing else moves.

/** The one-time purchase that unlocks everything premium at launch. Later features get their own ids. */
export const PRODUCT_LAUNCH = 'pro_launch';

/** Whole packs that are Pro. */
export const PRO_PACKS = new Set(['image', 'media', 'convert', 'files', 'audit', 'art', 'tables', 'design']);

/** Whole categories that are Pro (owner decision 2026-12-11: Marketing and Data). */
export const PRO_CATEGORIES = new Set(['marketing', 'data']);

/** Single tools outside those packs that are Pro. */
export const PRO_IDS = new Set(['bcrypt-hash', 'bcrypt-verify', 'htpasswd-generate', 'argon2-hash', 'argon2-verify']);

/** Tools inside a Pro pack that stay free. */
export const FREE_IDS = new Set();

/** The product that unlocks a tool, or null when the tool is free. */
export function productFor(tool) {
  if (FREE_IDS.has(tool.id)) return null;
  return PRO_PACKS.has(tool.pack) || PRO_CATEGORIES.has(tool.cat) || PRO_IDS.has(tool.id) ? PRODUCT_LAUNCH : null;
}

let bridge = null;
let owned = new Set();

/** True only inside a native shell that provides entitlements. */
export const proActive = () => bridge !== null;

export const isPro = (tool) => productFor(tool) !== null;

/** Whether this tool is locked right now. Always false on the web. */
export function isLocked(tool) {
  const product = productFor(tool);
  // `all` is the gift/comp entitlement: every product, including ones added later.
  return bridge !== null && product !== null && !owned.has(product) && !owned.has('all');
}

const toSet = (v) => new Set(Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []);

/** Reads the entitlements once at startup. A bridge that throws leaves everything locked, not open. */
export async function initEntitlements(native = globalThis.BladeNative) {
  bridge = null;
  owned = new Set();
  if (!native || typeof native.entitlement !== 'function') return;
  bridge = native;
  try { owned = toSet(await native.entitlement()); } catch { owned = new Set(); }
}

/** The store's localized price string, if the shell can give one. The web code never hardcodes prices. */
export async function priceFor(product = PRODUCT_LAUNCH) {
  try { return (await bridge?.price?.(product)) || ''; } catch { return ''; }
}

export async function purchase(product = PRODUCT_LAUNCH) {
  if (!bridge?.purchase) return false;
  owned = toSet(await bridge.purchase(product));
  return owned.has(product);
}

export async function restore() {
  if (!bridge?.restore) return false;
  owned = toSet(await bridge.restore());
  return owned.size > 0;
}
