import { test, expect } from '@playwright/test';
import { watchErrors } from './helpers.mjs';

test('the SEO Report Card grades the built-in example site', async ({ page }) => {
  const problems = watchErrors(page);
  await page.goto('seo-report/');
  await page.getByRole('button', { name: 'Try an example' }).click();
  await expect(page.locator('.score-number')).toHaveText(/\d+\/100/);
  await expect(page.locator('.grade-ring')).toBeVisible();
  await page.getByRole('button', { name: 'Download report (HTML)' }).waitFor();
  expect(problems).toEqual([]);
});

test('the scanner can be copied as console code', async ({ page }) => {
  await page.goto('seo-report/');
  await page.locator('summary', { hasText: 'Safari or no bookmarks bar' }).click();
  await expect(page.getByRole('button', { name: 'Copy console code' })).toBeVisible();
});
