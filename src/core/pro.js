// Pro gating for the native apps. The website never has a `BladeNative` bridge, so nothing here
// ever locks anything there: every tool stays free on the web. A native shell injects
// `globalThis.BladeNative` (see docs/NATIVE.md); only then do Pro tools ask for an entitlement.
//
// The split below follows the owner's rule of 2026-12-13 (see the note on PRO_PACKS). It is data, not behaviour: change the
// sets, nothing else moves.

/** The one-time purchase that unlocks everything premium at launch. Later features get their own ids. */
export const PRODUCT_LAUNCH = 'pro_launch';

/**
 * Owner rule (2026-12-13): Blade Pro sells native performant utilities. In the native apps these are Pro: SEO and site
 * audits, security-header and page scanners, heavy file conversion and archives, media transcoding, and every native-only tool
 * (network, batch, hardware, on-device ML; see PRO_NATIVE_PREFIX). The same tools stay free on the website, and light
 * text and data tools stay free everywhere.
 */

/** Whole packs that are Pro (the audit pack: SEO and site audits, page and accessibility scans; media: audio/video conversion). */
export const PRO_PACKS = new Set(['audit', 'media']);

/** Whole categories that are Pro. None. */
export const PRO_CATEGORIES = new Set();

/** Native-only tools (they exist only inside a native shell, never on the web) all carry this id prefix and are Pro. */
export const PRO_NATIVE_PREFIX = 'native-';

/** Single tools outside those packs that are Pro. */
export const PRO_IDS = new Set([
  // SEO and site checks that fetch or crawl pages natively
  'robots-txt-tester', 'sitemap-generator', 'sitemap-url-extractor', 'security-headers-check',
  // Office, ebook and document conversion
  'docx-to-html', 'docx-to-md', 'docx-to-txt', 'html-to-docx', 'md-to-docx', 'txt-to-docx',
  'rtf-to-txt', 'rtf-to-html', 'rtf-to-md', 'odt-to-html', 'odt-to-md', 'odt-to-txt',
  'epub-to-html', 'epub-to-md', 'epub-to-txt', 'html-to-epub', 'md-to-epub', 'txt-to-epub',
  'pptx-to-txt', 'doc-to-txt', 'doc-to-html', 'doc-to-md', 'doc-to-docx', 'xls-to-csv', 'xls-to-json', 'xls-to-xlsx',
  'pdf-to-txt', 'pdf-to-png', 'pdf-to-jpg', 'parquet-to-json', 'parquet-to-csv', 'file-converter',
  // Archives
  '7z-to-zip', 'rar-to-zip', 'iso-to-zip', 'cab-to-zip', 'extract-archive', 'zip-create', 'zip-extract', 'tar-extract',
  // Heavy image formats and conversion
  'heic-to-jpg', 'heic-to-png', 'tiff-to-png', 'tiff-to-jpg', 'psd-to-png', 'psd-to-jpg', 'jxl-to-png', 'jxl-to-jpg',
  'png-to-jxl', 'jpg-to-jxl', 'qoi-to-png', 'png-to-qoi', 'image-to-bmp', 'image-convert', 'image-optimize',
  'image-remove-background', 'video-to-gif', 'video-frame',
  // 3D models
  'stl-to-obj', 'stl-to-ply', 'obj-to-stl', 'obj-to-ply', 'ply-to-stl', 'ply-to-obj',
  // PDF toolbox
  'pdf-merge', 'pdf-split', 'pdf-extract-pages', 'pdf-delete-pages', 'pdf-rotate', 'pdf-reorder', 'images-to-pdf',
  'pdf-page-numbers', 'pdf-watermark', 'pdf-metadata', 'pdf-strip-metadata', 'pdf-info',
]);

/** Tools inside a Pro pack that stay free. */
export const FREE_IDS = new Set();

/** The product that unlocks a tool, or null when the tool is free. */
export function productFor(tool) {
  if (FREE_IDS.has(tool.id)) return null;
  return PRO_PACKS.has(tool.pack) || PRO_CATEGORIES.has(tool.cat) || PRO_IDS.has(tool.id) || tool.id.startsWith(PRO_NATIVE_PREFIX) ? PRODUCT_LAUNCH : null;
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
