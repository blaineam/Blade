import { readFile } from 'node:fs/promises';
import { expect } from '@playwright/test';

/** Collects page errors and security-policy violations; call before navigating. */
export function watchErrors(page) {
  const problems = [];
  page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.addInitScript(() => {
    document.addEventListener('securitypolicyviolation', (e) => console.error(`CSP: ${e.violatedDirective} blocked ${e.blockedURI}`));
  });
  return problems;
}

const download = async (page, button) => {
  const [d] = await Promise.all([page.waitForEvent('download'), button.click()]);
  return { name: d.suggestedFilename(), bytes: new Uint8Array(await readFile(await d.path())) };
};

/** Opens a file tool, gives it a file, sets options by their labels, runs it, and returns every output file. */
export async function convert(page, id, file, options = {}) {
  await page.goto(`${id}/`);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Open file…' }).click()]);
  await chooser.setFiles(file);
  for (const [label, value] of Object.entries(options)) {
    const field = page.locator('div.field', { has: page.locator('label', { hasText: label }) }).first();
    if (await field.locator('select').count()) await field.locator('select').selectOption({ label: value });
    else await field.locator('input').fill(String(value));
  }
  await page.getByRole('button', { name: 'Run', exact: true }).click();
  const error = page.locator('.status.error').first();
  const done = page.locator('.file-list').nth(1).locator('figure.file-card').first();
  await expect(done.or(error)).toBeVisible();
  if (await error.count()) throw new Error(`Tool error: ${await error.innerText()}`);
  const cards = page.locator('.file-list').nth(1).locator('figure.file-card');
  const out = [];
  for (let i = 0; i < await cards.count(); i++) {
    const card = cards.nth(i);
    const name = await card.locator('strong').first().innerText();
    // A picture's bytes are read from its preview. Playwright's headless Firefox on Linux hangs when it is
    // asked to download an image/webp file, which says nothing about the app, so downloads of pictures are
    // covered separately (see "downloads work" in shell.spec.mjs) and everything else is downloaded here.
    if (await card.locator('img').count()) {
      const bytes = await card.locator('img').evaluate(async (img) => Array.from(new Uint8Array(await (await fetch(img.src)).arrayBuffer())));
      out.push({ name, bytes: Uint8Array.from(bytes) });
    } else {
      out.push(await download(page, card.getByRole('button', { name: 'Download', exact: true })));
    }
  }
  return out;
}

/** The text of a text tool's output after typing `input`. */
export async function runText(page, id, input) {
  await page.goto(`${id}/`);
  await page.locator('textarea.io').first().fill(input);
  const output = page.locator('textarea.io').nth(1);
  await expect(output).not.toHaveValue('');
  return output.inputValue();
}

export const startsWith = (bytes, ...codes) => codes.every((c, i) => bytes[i] === c);
export const ascii = (bytes, from, to) => String.fromCharCode(...bytes.subarray(from, to));
export const fixture = (name) => readFile(new URL(`../test/fixtures/${name}`, import.meta.url));

/** A 16-bit mono WAV of a tone, for the media tests. */
export function wav(seconds = 1, rate = 8000) {
  const n = seconds * rate;
  const bytes = new Uint8Array(44 + n * 2);
  const v = new DataView(bytes.buffer);
  const text = (at, s) => [...s].forEach((c, i) => { bytes[at + i] = c.charCodeAt(0); });
  text(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  text(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) v.setInt16(44 + i * 2, Math.round(Math.sin((2 * Math.PI * 440 * i) / rate) * 12000), true);
  return Buffer.from(bytes);
}
