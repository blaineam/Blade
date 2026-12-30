// Web tools that read a page, its headers, its robots.txt or its sitemap. On the website a browser cannot fetch other sites (CORS),
// so those tools ask for the text pasted in. In the native apps there is no such limit: type a page address, a host or an IP and
// the shell fetches it (the hidden `native-fetch` call) and the same tool runs on what came back.
import { ToolError } from './values.js';
import { isLocked } from './pro.js';
import { msg, t } from './i18n.js';

const KINDS = {
  html: ['seo-audit', 'accessibility-scan', 'html-validate', 'html-table-to-csv', 'html-table-to-json', 'html-to-markdown', 'html-to-text', 'strip-html'],
  headers: ['security-headers-check'],
  robots: ['robots-txt-tester'],
  sitemap: ['sitemap-url-extractor'],
};
const BY_TOOL = new Map(Object.entries(KINDS).flatMap(([kind, ids]) => ids.map((id) => [id, kind])));

/** Which kind of fetch a tool takes (`html`, `headers`, `robots`, `sitemap`), or null. */
export const webKind = (id) => BY_TOOL.get(String(id)) || null;

const HOSTLIKE = /^(?:\[[0-9a-f:.]+\]|(?:\d{1,3}\.){3}\d{1,3}|(?:[a-z0-9_](?:[a-z0-9_-]*[a-z0-9_])?\.)+[a-z]{2,63})(?::\d{1,5})?(?:[/?#]\S*)?$/i;
/** `https://x.com/a`, `x.com/a` or an IP, on one line without markup; anything else (pasted source, several lines) is not an address. */
export const asAddress = (text) => {
  const s = String(text ?? '').trim();
  if (!s || /\s/.test(s) || s.includes('<')) return null;
  if (/^https?:\/\//i.test(s)) return s;
  return HOSTLIKE.test(s) ? `https://${s}` : null;
};

const shell = () => (typeof globalThis.BladeNative?.runNative === 'function' ? globalThis.BladeNative : null);
// Refusals the shells write in English and only this call can give; the rest are in src/tools/native.js. Text without a translation stays as it is.
msg('This tool only reads pages on the public internet, not addresses on your own network.');
msg('The page redirected too many times.');
const fetchPage = async (url) => {
  try { return JSON.parse(String(await shell().runNative('native-fetch', url, {}))); } catch (e) { throw new ToolError(t(e?.message || String(e))); }
};

/** The input and options a tool should run with: unchanged unless the person gave an address and the shell can fetch it. */
export async function resolveWeb(tool, input, opts) {
  const kind = webKind(tool.id);
  if (!kind || !shell() || isLocked(tool)) return { input, opts };
  const o = opts && typeof opts === 'object' ? { ...opts } : {};
  const typed = asAddress(input);
  const fromOption = String(input ?? '').trim() === '' ? asAddress(o.url) : null;
  const address = typed || fromOption;
  if (!address) return { input, opts };
  if (kind === 'html') {
    const page = await fetchPage(address);
    if (tool.id === 'seo-audit' && !String(o.url ?? '').trim()) o.url = page.url;
    return { input: page.body, opts: o };
  }
  if (kind === 'headers') {
    const page = await fetchPage(address);
    return { input: `HTTP/1.1 ${page.status}\n${page.headers}`, opts: o };
  }
  const u = new URL(address);
  if (kind === 'robots') {
    const page = await fetchPage(`${u.origin}/robots.txt`);
    if ((!String(o.path ?? '').trim() || o.path === '/') && (u.pathname !== '/' || u.search)) o.path = u.pathname + u.search;
    return { input: page.body, opts: o };
  }
  // sitemap: an address that already points at a sitemap is used as it is; a site address means its /sitemap.xml
  const direct = /sitemap|\.xml(\.gz)?$/i.test(u.pathname);
  const page = await fetchPage(direct ? address : `${u.origin}/sitemap.xml`);
  return { input: page.body, opts: o };
}
