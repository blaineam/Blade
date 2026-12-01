// The Blade site scanner as a file to run in a terminal: the same crawler as the bookmarklet, with a few
// stand-ins for the browser, saving the scan file that the SEO Report Card opens.
import { collectSite } from './site-collect.js';

// Runs under Node, not in the page: it may use anything Node has, but only what is inside its own body.
async function main(crawl) {
  const { writeFile } = await import('node:fs/promises');
  const { resolveObjectURL } = await import('node:buffer');
  const args = process.argv.slice(2);
  const flag = (name, fallback) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : fallback; };
  const address = args.find((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'));
  if (!address || args.includes('--help')) {
    console.error('Usage: node blade-scan.mjs https://example.com [--pages 25|100|300] [--out scan.json]');
    process.exit(address ? 0 : 1);
  }
  let site;
  try { site = new URL(/^https?:\/\//i.test(address) ? address : `https://${address}`); } catch { console.error('That is not a web address.'); process.exit(1); }
  const pages = Math.min(600, Math.max(1, Number(flag('--pages', 100)) || 100));
  const out = flag('--out', `blade-site-scan-${site.hostname.replace(/[^a-z0-9.-]+/gi, '-')}.json`);

  // The crawler was written for a browser tab. These stand-ins let it run here unchanged.
  let saved = null;
  let title = '';
  globalThis.window = globalThis;
  globalThis.location = site;
  globalThis.open = () => null;
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  globalThis.document = {
    get title() { return title; },
    set title(value) {
      title = value;
      const m = /^\((\d+)\/(\d+)\)/.exec(value);
      if (m) process.stderr.write(`\rReading pages: ${m[1]} of ${m[2]}   `);
    },
    body: { appendChild() {} },
    createElement: () => ({ remove() {}, click() { saved = resolveObjectURL(this.href).text(); } }),
  };

  crawl('https://blade.invalid/', 'https://blade.invalid', pages);
  for (let i = 0; i < 18000 && saved === null; i++) await new Promise((resolve) => { setTimeout(resolve, 200); });
  if (saved === null) { console.error('The scan did not finish.'); process.exit(1); }
  await writeFile(out, await saved);
  process.stderr.write('\n');
  console.log(`Saved ${out}. Open it in Blade: SEO Report Card, then Open files.`);
  process.exit(0);
}

export const scannerScript = () => `#!/usr/bin/env node
// Blade site scanner. Reads a website the way the SEO Report Card bookmarklet does, without cookies,
// and saves a scan file. Open that file in Blade's SEO Report Card to see the grade.
// Needs Node 20 or newer. Nothing is uploaded anywhere.
//
//   node blade-scan.mjs https://example.com [--pages 100] [--out scan.json]
const collectSite = ${collectSite.toString()};
(${main.toString()})(collectSite);
`;
