import { expect, test } from '@playwright/test';

test('the home page is dark, quiet and asks no third party', async ({ page }) => {
  const errors: string[] = [];
  const hosts = new Set<string>();
  page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => { if (request.url().startsWith('http')) hosts.add(new URL(request.url()).hostname); });
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('jorch concepts');
  await expect(page).toHaveTitle('jorch console');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(18, 19, 22)');
  expect(errors).toEqual([]);
  expect([...hosts]).toEqual(['127.0.0.1']);
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the page is already written, in the dark theme', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('main')).toContainText('You keep the decisions');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(18, 19, 22)');
  });
});
