// A browser extension version of the site scanner: one toolbar click instead of a bookmarklet, which
// Safari now blocks. The files are written here so they always match the crawler the page ships.
import { collectSite } from './site-collect.js';

const enc = new TextEncoder();

// Stored (uncompressed) ZIP, enough for a handful of small text files.
const TABLE = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (bytes) => { let c = 0xFFFFFFFF; for (const b of bytes) c = TABLE[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };

export function makeZip(files) {
  const parts = [];
  const central = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const data = enc.encode(text);
    const crc = crc32(data);
    const local = new DataView(new ArrayBuffer(30));
    [[0, 0x04034b50, 4], [4, 20, 2], [6, 0x0800, 2], [8, 0, 2], [10, 0, 2], [12, 0x21, 2], [14, crc, 4], [18, data.length, 4], [22, data.length, 4], [26, nameBytes.length, 2], [28, 0, 2]]
      .forEach(([at, value, size]) => (size === 4 ? local.setUint32(at, value, true) : local.setUint16(at, value, true)));
    parts.push(new Uint8Array(local.buffer), nameBytes, data);
    const entry = new DataView(new ArrayBuffer(46));
    [[0, 0x02014b50, 4], [4, 20, 2], [6, 20, 2], [8, 0x0800, 2], [10, 0, 2], [12, 0, 2], [14, 0x21, 2], [16, crc, 4], [20, data.length, 4], [24, data.length, 4], [28, nameBytes.length, 2], [30, 0, 2], [32, 0, 2], [34, 0, 2], [36, 0, 2], [38, 0, 4], [42, offset, 4]]
      .forEach(([at, value, size]) => (size === 4 ? entry.setUint32(at, value, true) : entry.setUint16(at, value, true)));
    central.push(new Uint8Array(entry.buffer), nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const size = central.reduce((n, p) => n + p.length, 0);
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, Object.keys(files).length, true);
  end.setUint16(10, Object.keys(files).length, true);
  end.setUint32(12, size, true);
  end.setUint32(16, offset, true);
  const all = [...parts, ...central, new Uint8Array(end.buffer)];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

/** The extension's files. `pageUrl` is the Report Card's own address; `maxPages` the page limit. */
export function extensionFiles(pageUrl, maxPages = 100) {
  const url = new URL(pageUrl);
  url.hash = 'receive';
  return {
    'manifest.json': `${JSON.stringify({
      manifest_version: 3,
      name: 'Blade Site Scanner',
      version: '1.0',
      description: 'Reads the site in the current tab, without cookies, and sends it to Blade’s SEO Report Card. Nothing is uploaded.',
      permissions: ['activeTab', 'scripting'],
      background: { service_worker: 'background.js', scripts: ['background.js'] },
      action: { default_title: 'Grade this site with Blade' },
    }, null, 2)}\n`,
    'background.js': `// One click on the toolbar button runs the scanner on the tab you are looking at.
const api = globalThis.browser ?? globalThis.chrome;
api.action.onClicked.addListener((tab) => {
  api.scripting.executeScript({ target: { tabId: tab.id }, files: ['crawler.js'] });
});
`,
    'crawler.js': `// The same crawler as Blade's SEO Report Card bookmarklet.\n(${collectSite.toString()})(${JSON.stringify(url.href)}, ${JSON.stringify(url.origin)}, ${Math.trunc(maxPages)});\n`,
    'README.txt': 'Blade Site Scanner\n\nChrome, Edge, Brave: open the extensions page, turn on Developer mode, choose Load unpacked and pick this folder.\nFirefox: about:debugging, This Firefox, Load Temporary Add-on, pick manifest.json.\nSafari: run the folder through "xcrun safari-web-extension-converter" and build the app it creates in Xcode, then turn the extension on in Safari settings.\n\nOpen the site you want to grade and click the Blade button in the toolbar. A new Blade tab shows the report. If the browser blocks that tab, a scan file is saved: open it in the SEO Report Card.\n',
  };
}

/** A description to give to an assistant that writes browser extensions from a prompt. */
export const extensionPrompt = (pageUrl, maxPages = 100) => {
  const files = extensionFiles(pageUrl, maxPages);
  return `Make a Safari web extension called "Blade Site Scanner".

What it does: one click on its toolbar button runs a scanner script on the tab the person is looking at, using only the activeTab and scripting permissions. It asks for no other permissions, has no popup, no options page, no network access of its own, no analytics and no remote code.

Files (use the code below exactly as written; do not rewrite or "improve" the scanner):

--- manifest.json ---
${files['manifest.json']}
--- background.js ---
${files['background.js']}
--- crawler.js ---
${files['crawler.js']}
Notes: crawler.js reads pages of the current site without cookies and hands the result to a new tab at ${new URL(pageUrl).origin}. Keep it as a single file injected with scripting.executeScript. If Safari needs the manifest changed (for example "scripts" instead of "service_worker"), change only the manifest.`;
};
