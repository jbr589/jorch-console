// Judges of the shell (fixed bar, views, theme, keyboard) on the built site.
import { Page, expect } from '@playwright/test';
import { test } from './support/live';
import { PAGES, SIZES, THEMES, at, barBox, open, openSettings, settingsButton, watch } from './support/site';

const LATER = ['Costs'];

for (const theme of THEMES) {
  for (const size of SIZES) {
    test.describe(`${theme} at ${size.width}`, () => {
      test.use({ viewport: size });

      test('j2: no visible text is under 13 px', async ({ page, live }) => {
        for (const entry of PAGES) {
          const { path } = entry;
          await open(page, at(entry, live), theme);
          await openSettings(page);
          const small = await page.evaluate(() => {
            const found: string[] = [];
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            for (let node = walker.nextNode(); node; node = walker.nextNode()) {
              const parent = node.parentElement!;
              if (!node.textContent!.trim() || parent.closest('script, style, .sr-only') || !parent.getClientRects().length) continue;
              const px = parseFloat(getComputedStyle(parent).fontSize);
              if (px < 13) found.push(`${node.textContent!.trim()}: ${px}`);
            }
            return found;
          });
          expect(small, path).toEqual([]);
        }
      });

      test('j12: the heading is never under the bar', async ({ page, live }) => {
        for (const entry of PAGES) {
          const { path } = entry;
          await open(page, at(entry, live), theme);
          const under = () => page.getByRole('heading', { level: 1 }).evaluate((h1) =>
            document.querySelector('header')!.getBoundingClientRect().bottom - h1.getBoundingClientRect().top);
          expect(await under(), `${path}, settings closed`).toBeLessThanOrEqual(0);
          const closed = (await barBox(page)).height;
          await openSettings(page);
          expect((await barBox(page)).height, 'the settings row grows the bar').toBeGreaterThan(closed);
          await expect.poll(under, { message: `${path}, settings open`, timeout: 2000 }).toBeLessThanOrEqual(0);
        }
      });

      test('j13: the bar is one low row', async ({ page }) => {
        await open(page, '/', theme);
        const { height } = await barBox(page);
        expect(height).toBeLessThanOrEqual(size.width === 390 ? size.height * 0.15 : 60);
        // The brand and the views to come leave the row under 640 px: only what is drawn is compared.
        const middles = await page.locator('.brand, header li, header button[aria-controls]').evaluateAll((cells) =>
          cells.map((cell) => cell.getBoundingClientRect()).filter((box) => box.height > 0).map((box) => Math.round(box.top + box.height / 2)));
        expect(middles).toHaveLength(size.width < 640 ? 5 : 7);
        expect(Math.max(...middles) - Math.min(...middles), `one row: ${middles}`).toBeLessThanOrEqual(2);
      });

      test('j6: the bar stays, and neither the focus nor an anchor ends under it', async ({ page }) => {
        await open(page, '/', theme);
        // The pages of this stage are short: the judge gives them a long content with links and an anchor.
        await page.locator('#content').evaluate((content) => {
          for (let n = 1; n <= 6; n += 1) {
            const block = document.createElement('div');
            block.style.height = '60vh';
            const link = Object.assign(document.createElement('a'), { href: '#', id: `probe-${n}`, textContent: `Probe ${n}` });
            block.append(link);
            content.append(block);
          }
        });
        await page.evaluate(() => window.scrollTo(0, document.documentElement.scrollHeight));
        await expect(page.locator('header')).toHaveCSS('position', 'fixed');
        expect((await barBox(page)).top).toBe(0);
        expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
        expect(await page.evaluate(() => document.elementFromPoint(20, 10)!.closest('header') !== null)).toBe(true);

        for (let n = 6; n >= 1; n -= 1) {
          await page.keyboard.press('Shift+Tab');
          const probe = page.locator(`#probe-${n}`);
          await expect(probe).toBeFocused();
          expect((await probe.boundingBox())!.y, `probe ${n}`).toBeGreaterThanOrEqual((await barBox(page)).bottom);
        }
        await page.evaluate(() => { location.hash = 'probe-4'; });
        expect((await page.locator('#probe-4').boundingBox())!.y).toBeGreaterThanOrEqual((await barBox(page)).bottom);
      });

      test('nav: the views to come are text marked "soon", the current view shows without colour', async ({ page }) => {
        await open(page, '/', theme);
        const nav = page.getByRole('navigation', { name: 'Views' });
        // What a screen reader gets: four links, then, from 640 px, a word followed by "soon".
        await expect(nav).toMatchAriaSnapshot(`
          - navigation "Views":
            - list:
              - listitem:
                - link "Concepts"
              - listitem:
                - link "Sessions"
              - listitem:
                - link "Plans"
              - listitem:
                - link "Ideas"${size.width < 640 ? '' : `
              - listitem: Costs soon`}
        `);
        for (const name of size.width < 640 ? [] : LATER) {
          const entry = nav.getByRole('listitem').filter({ hasText: name });
          await expect(entry.getByText('soon', { exact: true })).toBeVisible();
          await expect(entry.getByText('soon', { exact: true })).toHaveCSS('border-top-style', 'dashed');
          await expect(entry.locator('a, button, [tabindex]')).toHaveCount(0);
        }
        const current = nav.getByRole('link', { name: 'Concepts' });
        await expect(current).toHaveAttribute('aria-current', 'page');
        await expect(current).toHaveCSS('text-decoration-line', 'underline');
        await expect(current).toHaveCSS('text-decoration-thickness', '3px');
        await expect(current).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');

        await open(page, '/no-such-page', theme);
        await expect(current).not.toHaveAttribute('aria-current');
        await expect(current).toHaveCSS('text-decoration-line', 'none');
      });

      test('j15: every state is a glyph and a word, "unknown" has a dashed edge', async ({ page, live }) => {
        let met = 0;
        for (const entry of PAGES) {
          const { path } = entry;
          await open(page, at(entry, live), theme);
          for (const pill of await page.locator('[data-state-pill]').all()) {
            met += 1;
            const { glyph, word } = await pill.evaluate((element) => {
              const glyph = element.querySelector('[data-glyph]')?.textContent?.trim() ?? '';
              return { glyph, word: element.textContent!.replace(glyph, '').trim() };
            });
            expect(glyph, path).not.toBe('');
            await expect(pill.locator('[data-glyph]'), path).toBeVisible();
            expect(word, path).not.toBe('');
            if (await pill.getAttribute('data-tone') === 'unknown') await expect(pill).toHaveCSS('outline-style', 'dashed');
          }
        }
        expect(met, 'at least one pill on the site').toBeGreaterThan(0);
      });

      test('no console error and no request beyond this machine', async ({ page, live }) => {
        const seen = watch(page);
        for (const entry of PAGES) {
          const { title, heading } = entry;
          await open(page, at(entry, live), theme);
          await expect(page).toHaveTitle(title);
          await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
          await openSettings(page);
          await page.getByRole('button', { name: 'Light' }).click();
        }
        // Hosts first: a third party that fails to answer also shows in the console.
        expect([...seen.hosts]).toEqual(['127.0.0.1']);
        expect(seen.errors).toEqual([]);
      });
    });
  }
}

for (const width of [360, 390, 480, 639, 640, 800]) {
  test(`D7: at ${width} px the four views are whole in their row, without scrolling`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await open(page, '/', 'dark');
    const nav = page.getByRole('navigation', { name: 'Views' });
    const row = (await nav.boundingBox())!;
    for (const name of ['Concepts', 'Sessions', 'Plans', 'Ideas']) {
      const box = (await nav.getByRole('link', { name }).boundingBox())!;
      expect(box.x, name).toBeGreaterThanOrEqual(row.x);
      expect(box.x + box.width, name).toBeLessThanOrEqual(row.x + row.width);
    }
    expect(row.x + row.width).toBeLessThanOrEqual(width);
    // From 640 px, what is not a view is drawn too, and all of it still fits.
    expect(await nav.evaluate((element) => [element.scrollWidth - element.clientWidth, element.scrollLeft])).toEqual([0, 0]);
    await expect(page.locator('.brand')).toBeVisible({ visible: width >= 640 });
    await expect(nav.getByText('soon', { exact: true })).toBeVisible({ visible: width >= 640 });
  });
}

test.describe('at 360 px', () => {
  test.use({ viewport: { width: 360, height: 800 } });

  test('nothing overflows sideways, and the views scroll in their own row', async ({ page, live }) => {
    // A fixed bar never widens the page: its own cells are checked, before any click on one that may be out of reach.
    const inside = async (name: string) => {
      const box = (await page.getByRole('button', { name }).boundingBox())!;
      expect(box.x + box.width, name).toBeLessThanOrEqual(360);
    };
    for (const entry of PAGES) {
      const { path } = entry;
      await open(page, at(entry, live), 'dark');
      await inside('Display settings');
      await openSettings(page);
      await inside('Light');
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(360);
      const nav = page.getByRole('navigation', { name: 'Views' });
      const last = nav.getByRole('listitem').last();
      await last.scrollIntoViewIfNeeded();
      const [row, box] = [(await nav.boundingBox())!, (await last.boundingBox())!];
      expect(box.x + box.width, path).toBeLessThanOrEqual(row.x + row.width + 1);
      expect(row.x + row.width, path).toBeLessThanOrEqual(360);
    }
  });
});

/** The names of what takes the focus, from the top of the page until the focus leaves it. */
async function tabOrder(page: Page): Promise<string[]> {
  const names: string[] = [];
  for (let press = 0; press < 20; press += 1) {
    await page.keyboard.press('Tab');
    const name = await page.evaluate(() => (document.activeElement === document.body ? '' : document.activeElement!.textContent!.trim()));
    if (!name) break;
    names.push(name);
  }
  return names;
}


for (const size of SIZES) {
  test.describe(`keyboard at ${size.width}`, () => {
    test.use({ viewport: size });

    test('keyboard: the order of the tab stops, none for the views to come', async ({ page }) => {
      const bar = ['Skip to content', ...(size.width < 640 ? [] : ['jorch console']), 'Concepts', 'Sessions', 'Plans', 'Ideas', 'Display settings'];
      // The bar comes first; the links of the introduction follow it.
      await open(page, '/', 'dark');
      expect((await tabOrder(page)).slice(0, bar.length)).toEqual(bar);
      await open(page, '/no-such-page', 'dark');
      expect(await tabOrder(page)).toEqual([...bar, 'Go to the concepts']);
    });

    test('keyboard: skip to content, settings, and the way out of the 404 page', async ({ page }) => {
      await open(page, '/no-such-page', 'dark');
      const skip = page.getByRole('link', { name: 'Skip to content' });
      await expect(skip).not.toBeInViewport();
      await page.keyboard.press('Tab');
      await expect(skip).toBeInViewport();
      await page.keyboard.press('Enter');
      await expect(page.locator('#content')).toBeFocused();
      await expect(page).toHaveURL('/no-such-page#content');
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');

      const button = settingsButton(page);
      await button.focus();
      await page.keyboard.press('Enter');
      await expect(button).toHaveAttribute('aria-expanded', 'true');
      await page.keyboard.press('Tab');
      await expect(page.getByRole('button', { name: 'Dark' })).toBeFocused();
      await page.keyboard.press('Tab');
      await page.keyboard.press('Space');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await page.keyboard.press('Escape');
      await expect(button).toHaveAttribute('aria-expanded', 'false');
      await expect(button).toBeFocused();

      await page.getByRole('link', { name: 'Go to the concepts' }).press('Enter');
      await expect(page).toHaveURL('/');
      await expect(page).toHaveTitle('jorch console');
    });
  });
}

test('an unknown address answers 404 with a written page', async ({ request }) => {
  const response = await request.get('/no-such-page');
  expect(response.status()).toBe(404);
  expect(await response.text()).toContain('Page not found');
});

test('j4: the theme is dark until chosen, and the choice survives a reload', async ({ page }) => {
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  await openSettings(page);
  await expect(page.getByRole('button', { name: 'Dark' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Light' }).click();
  await page.reload({ waitUntil: 'networkidle' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await expect(page.locator('body')).toHaveCSS('background-color', 'rgb(243, 243, 241)');
  await openSettings(page);
  await expect(page.getByRole('button', { name: 'Light' })).toHaveAttribute('aria-pressed', 'true');
});

test('j4: the stored theme is applied without the application, so before the first paint', async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('jc.theme', 'light'));
  await page.route('**/*.js', (route) => route.abort());
  await page.goto('/');
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
});

test('j4: a stored value outside the table is discarded with a warning', async ({ page }) => {
  const warnings: string[] = [];
  page.on('console', (message) => { if (message.type() === 'warning') warnings.push(message.text()); });
  await page.addInitScript(() => localStorage.setItem('jc.theme', 'sepia'));
  await page.goto('/', { waitUntil: 'networkidle' });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  expect(warnings).toEqual([expect.stringContaining('jc.theme')]);
});

test('j4: a browser that refuses storage still shows the site and takes a choice', async ({ page }) => {
  const seen = watch(page);
  await page.addInitScript(() => {
    Storage.prototype.getItem = Storage.prototype.setItem = () => { throw new DOMException('refused', 'SecurityError'); };
  });
  await page.goto('/', { waitUntil: 'networkidle' });
  await openSettings(page);
  await page.getByRole('button', { name: 'Light' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  expect(seen.errors).toEqual([]);
});
