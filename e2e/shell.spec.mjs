import { test, expect } from '@playwright/test';
import { watchErrors, runText } from './helpers.mjs';

test.describe('the app', () => {
  test('loads without errors or blocked requests, and search finds a tool', async ({ page }) => {
    const problems = watchErrors(page);
    await page.goto('./');
    await expect(page).toHaveTitle(/Blade/);
    const search = page.getByRole('searchbox', { name: 'Search tools' });
    await expect(search).toBeVisible();
    await search.fill('base64');
    await expect(page.getByRole('link', { name: /Base64 Encode/ }).first()).toBeVisible();
    expect(problems).toEqual([]);
  });

  test('a text tool works as you type', async ({ page }) => {
    const problems = watchErrors(page);
    expect(await runText(page, 'base64-encode/', 'hello')).toBe('aGVsbG8=');
    expect(problems).toEqual([]);
  });

  test('a link carries its input and the page is translated', async ({ page }) => {
    await page.goto('base64-encode/');
    await page.locator('textarea.io').first().fill('share me');
    await expect(page.locator('textarea.io').nth(1)).not.toHaveValue('');
    await page.goto('de/base64-encode/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'de');
    await expect(page.locator('h1').first()).toContainText('Base64');
    await page.goto('ja/file-converter/');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ja');
  });

  test('the service worker takes control, and the app opens offline', async ({ page, context, browserName }) => {
    test.skip(browserName === 'webkit', 'Playwright cannot simulate being offline for a service worker in WebKit');
    await page.goto('./');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await page.reload();
    await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
    await context.setOffline(true);
    await page.goto('base64-encode/');
    await expect(page.locator('h1').first()).toContainText('Base64');
    await context.setOffline(false);
  });
});

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  for (const path of ['./', 'base64-encode/', 'file-converter/', 'image-convert/', 'seo-report/']) {
    test(`${path} does not overflow sideways`, async ({ page }) => {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }
});
