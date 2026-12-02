import { test } from '@playwright/test';
import { fixture } from './helpers.mjs';

for (const format of ['WebP', 'PNG / APNG', 'JPEG', 'GIF']) {
  test(`diag download of ${format}`, async ({ page, browserName }) => {
    test.skip(browserName !== 'firefox');
    const events = [];
    page.on('download', (d) => events.push(`download ${d.suggestedFilename()}`));
    page.on('popup', () => events.push('popup'));
    page.on('framenavigated', (f) => events.push(`nav ${f.url()}`));
    page.on('console', (m) => events.push(`console ${m.type()} ${m.text()}`));
    page.on('pageerror', (e) => events.push(`pageerror ${e.message}`));
    await page.goto('image-convert/');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Open file…' }).click()]);
    await chooser.setFiles({ name: 'pic.png', mimeType: 'image/png', buffer: await fixture('s.png') });
    await page.locator('div.field', { has: page.locator('label', { hasText: 'Output format' }) }).locator('select').selectOption({ label: format });
    await page.getByRole('button', { name: 'Run', exact: true }).click();
    const card = page.locator('.file-list').nth(1).locator('figure.file-card').first();
    await card.waitFor();
    await page.evaluate(() => { window.__blobs = []; const orig = URL.createObjectURL; URL.createObjectURL = (b) => { window.__blobs.push(`${b.type}:${b.size}`); return orig.call(URL, b); }; });
    await card.getByRole('button', { name: 'Download', exact: true }).click();
    await page.waitForTimeout(4000);
    console.log(`DIAG ${format}: ${JSON.stringify(events)} blobs=${JSON.stringify(await page.evaluate(() => window.__blobs))}`);
  });
}
