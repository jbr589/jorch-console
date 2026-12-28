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

test('the tab has one icon for each theme of the browser, both served', async ({ page, request }) => {
  await page.goto('/');
  const icons = await page.locator('link[rel="icon"]').evaluateAll((links) =>
    (links as HTMLLinkElement[]).map((link) => ({ url: link.href, media: link.media })));
  expect(icons.map(({ url, media }) => [new URL(url).pathname, media])).toEqual([
    ['/icons/icon-jorch-console-dark.svg', '(prefers-color-scheme: dark)'],
    ['/icons/icon-jorch-console.svg', '(prefers-color-scheme: light)'],
  ]);
  for (const { url } of icons) {
    const file = await request.get(url);
    expect(file.status(), url).toBe(200);
    expect(file.headers()['content-type'], url).toBe('image/svg+xml');
  }
});

// Firefox skips `media` and takes the last icon. The tests run Chromium: they read the order it leaves in the page.
test('the icon of the theme of the browser is the last one, also after a change of theme', async ({ browser }) => {
  const dark = ['/icons/icon-jorch-console-dark.svg', '(prefers-color-scheme: dark)'];
  const light = ['/icons/icon-jorch-console.svg', '(prefers-color-scheme: light)'];
  for (const [first, then] of [['dark', 'light'], ['light', 'dark']] as const) {
    const page = await browser.newPage({ colorScheme: first });
    // The theme chosen in the console is the other one: the tab does not follow it.
    await page.addInitScript((theme) => localStorage.setItem('jc.theme', theme), then);
    const icons = () => page.locator('link[rel="icon"]').evaluateAll((links) =>
      (links as HTMLLinkElement[]).map((link) => [new URL(link.href).pathname, link.media]));
    await page.goto('/');
    expect(await icons(), `opened in ${first}`).toEqual(first === 'dark' ? [light, dark] : [dark, light]);
    await page.emulateMedia({ colorScheme: then });
    await expect.poll(icons, `turned ${then}`).toEqual(then === 'dark' ? [light, dark] : [dark, light]);
    await page.close();
  }
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the page is already written, in the dark theme', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('main')).toContainText('You keep the decisions');
    await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(18, 19, 22)');
    // The light one last, for a browser that skips `media`: nothing moves it here.
    await expect(page.locator('link[rel="icon"]')).toHaveCount(2);
    await expect(page.locator('link[rel="icon"]').last()).toHaveAttribute('href', 'icons/icon-jorch-console.svg');
  });
});
