// Judges of the concept pages on the built site: the published addresses, the text without JavaScript, the states, the copy
// links, the list and the way from page to page. What is expected is read from the copy, never from the application.
import { readFileSync } from 'node:fs';
import { Page, expect, test } from '@playwright/test';
import { SIZES, open } from './support/site';

const markdown = (name: string) => readFileSync(`content/concepts/${name}.md`, 'utf8');
const ADDRESSES: string[] = JSON.parse(readFileSync('content/addresses.json', 'utf8'));
/** The pages in the order of the README. */
const PAGES = [...markdown('README').matchAll(/^\d+\. \[([^\]]+)\]\(([a-z-]+)\.md\)/gm)].map(([, title, id]) => ({ title, id }));
const statesOf = (id: string) => [...(markdown(id).split(/^## /m).find((part) => part.startsWith('States\n')) ?? '')
  .matchAll(/^### `(.+)`$/gm)].map((match) => match[1]);

/** The heading an address leads to is visible under the bar, and the page is scrolled to it. */
async function expectShown(page: Page, address: string): Promise<void> {
  const [path, anchor] = address.split('#');
  const title = PAGES.find(({ id }) => path === `/concepts/${id}`)!.title;
  await expect(page).toHaveURL(address);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  const heading = anchor ? page.locator(`h3[id="${anchor}"]`) : page.getByRole('heading', { level: 1 });
  await expect.poll(() => heading.evaluate((element, anchored) => {
    const bar = document.querySelector('header')!.getBoundingClientRect().bottom;
    const { top, bottom } = element.getBoundingClientRect();
    if (top < bar || bottom > innerHeight) return `between ${top} and ${bottom}, bar ${bar}`;
    // An anchor is brought just under the bar, unless the page ends first; a page opens at its top.
    const atEnd = scrollY + innerHeight >= document.documentElement.scrollHeight - 1;
    return (anchored ? top <= bar + 40 || atEnd : scrollY === 0) ? 'shown' : `not scrolled to: ${top}, bar ${bar}, at ${scrollY}`;
  }, !!anchor), { message: address }).toBe('shown');
}

test('the published addresses are those of the pages of the README', () => {
  expect([...new Set(ADDRESSES.map((address) => address.split('#')[0]))].sort())
    .toEqual(PAGES.map(({ id }) => `/concepts/${id}`).sort());
});

for (const size of [SIZES[0], SIZES[2]]) {
  test.describe(`addresses at ${size.width}`, () => {
    test.use({ viewport: size });

    for (const [index, { id, title }] of PAGES.entries()) {
      const addresses = ADDRESSES.filter((address) => address.split('#')[0] === `/concepts/${id}`);

      test(`${id}: every address leads to its heading, opened directly and by a click`, async ({ page }) => {
        test.slow(); // one load per address
        for (const address of addresses) {
          // From a blank page: a change of the fragment alone would not load the page again.
          await page.goto('about:blank');
          await open(page, address, 'dark');
          await expectShown(page, address);
          await page.reload({ waitUntil: 'networkidle' });
          await expectShown(page, address);
        }
        // The page: from the bottom of the one before it.
        await open(page, index ? `/concepts/${PAGES[index - 1].id}` : '/', 'dark');
        await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        await page.getByRole('main').getByRole('link', { name: index ? `Next: ${title}` : title, exact: true }).click();
        await expectShown(page, `/concepts/${id}`);
        // Its states and kinds: by their link.
        for (const address of addresses.filter((one) => one.includes('#'))) {
          const tile = page.getByRole('listitem').filter({ has: page.locator(`h3[id="${address.split('#')[1]}"]`) });
          await tile.getByRole('link').filter({ hasText: /^Copy link to / }).click();
          await expectShown(page, address);
        }
      });
    }
  });
}

for (const size of [SIZES[0], SIZES[2]]) {
  test.describe(`history at ${size.width}`, () => {
    test.use({ viewport: size });
    const [first, second] = ['/concepts/session#active', '/concepts/session#interrupted'];

    // The two ways an entry of the history is made: the address alone changed, or a link of the page followed.
    for (const way of ['address', 'link']) {
      test(`back and forward between two states bring each heading back, after a change by ${way}`, async ({ page }) => {
        await open(page, first, 'dark');
        await expectShown(page, first);
        if (way === 'address') await page.goto(second);
        else await page.getByRole('link', { name: 'Copy link to interrupted' }).click();
        await expectShown(page, second);
        await page.goBack();
        await expectShown(page, first);
        await page.goForward();
        await expectShown(page, second);
      });
    }
  });
}

/** The paragraphs, list items and headings of a page, as a reader gets them. */
const written = (name: string) => markdown(name).split(/\n\s*\n|\n(?=-\s|\d+\.\s|#)/).map((block) => block
  .replace(/^(#+|-|\d+\.)\s+/, '')
  .replace(/\[([^\]]+), in the model\]\(\.\.\/spec\/model\.md#[^)]*\)/g, 'model.md, section $1')
  .replace(/\[([^\]]+)\]\(\.\.\/spec\/([\w-]+\.md)\)/g, '$1 ($2)')
  .replace(/\[([^\]]+)\]\(\.\.\/\.\.\/README\.md#what-it-refuses\)/g, '$1 (README.md, section “what it refuses”)')
  .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
  .replace(/\*\*|`/g, '')
  .replace(/\s+/g, ' ').trim()).filter(Boolean);

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the whole text of every page is readable', async ({ page }) => {
    for (const name of ['README', ...PAGES.map(({ id }) => id)]) {
      await page.goto(name === 'README' ? '/' : `/concepts/${name}`);
      const shown = (await page.getByRole('article').innerText()).replace(/\s+/g, ' ');
      expect(written(name).filter((block) => !shown.includes(block)), name).toEqual([]);
    }
  });
});

test('every state has a sign and the word of jorch, and the signs of a page differ once drawn', async ({ page }) => {
  let met = 0;
  for (const { id } of PAGES) {
    await open(page, `/concepts/${id}`, 'dark');
    const pills = await page.locator('[data-state-pill]').evaluateAll((elements) => elements.map((element) => {
      const sign = element.querySelector('[data-glyph]')!;
      const glyph = sign.textContent!.trim();
      // Drawn alone, in the font of the pill: colour and place cannot tell two equal signs apart.
      const draw = (text: string) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: 32, height: 32 });
        const context = canvas.getContext('2d')!;
        const { fontWeight, fontSize, fontFamily } = getComputedStyle(sign);
        context.font = `${fontWeight} ${fontSize} ${fontFamily}`;
        context.fillText(text, 4, 24);
        return canvas.toDataURL();
      };
      return { glyph, word: element.textContent!.replace(glyph, '').trim(), drawn: draw(glyph), blank: draw(''), absent: draw('\u{10FFFD}') };
    }));
    met += pills.length;
    expect(pills.map((pill) => pill.word), id).toEqual(statesOf(id));
    // A sign in the text is not yet a sign on the screen.
    await expect(page.locator('[data-state-pill] [data-glyph]').filter({ visible: true }), `${id}: signs on screen`).toHaveCount(pills.length);
    for (const pill of pills) {
      expect([pill.blank, pill.absent], `${id}: ${pill.word} has no drawn sign`).not.toContain(pill.drawn);
    }
    expect(new Set(pills.map((pill) => pill.drawn)).size, `${id}: ${pills.map((pill) => pill.glyph).join(' ')}`).toBe(pills.length);
  }
  expect(met).toBeGreaterThan(0);
});

test('a link in a text is underlined', async ({ page }) => {
  let met = 0;
  for (const path of ['/', ...PAGES.map(({ id }) => `/concepts/${id}`)]) {
    await open(page, path, 'dark');
    for (const link of await page.locator('jc-blocks a').all()) {
      met += 1;
      await expect(link, path).toHaveCSS('text-decoration-line', 'underline');
    }
  }
  expect(met).toBeGreaterThan(0);
});

test.describe('copy links', () => {
  test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

  test('reached and used with the keyboard, the link is copied and the result announced', async ({ page }) => {
    await open(page, '/concepts/session', 'dark');
    const link = page.getByRole('link', { name: 'Copy link to waiting' });
    const result = page.getByRole('listitem').filter({ has: link }).getByRole('status');
    await expect(result).toHaveText('');
    for (let press = 0; press < 60 && !(await link.evaluate((element) => element === document.activeElement)); press += 1) {
      await page.keyboard.press('Tab');
    }
    await expect(link).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(result).toHaveText('Link copied.');
    await expectShown(page, '/concepts/session#waiting');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(new URL('/concepts/session#waiting', page.url()).href);
  });

  test('a refused clipboard is announced, and the address bar holds the link', async ({ page }) => {
    await page.addInitScript(() => { navigator.clipboard.writeText = () => Promise.reject(new Error('refused')); });
    await open(page, '/concepts/gate', 'dark');
    const link = page.getByRole('link', { name: 'Copy link to lapsed' });
    await link.click();
    await expect(page.getByRole('listitem').filter({ has: link }).getByRole('status')).toHaveText('Not copied: see the address bar.');
    await expect(page).toHaveURL('/concepts/gate#lapsed');
  });
});

for (const size of SIZES) {
  test.describe(`list at ${size.width}`, () => {
    test.use({ viewport: size });

    test('every page is listed, the current one is marked by its shape, the list is beside or above', async ({ page }) => {
      await open(page, '/concepts/session', 'dark');
      const list = page.getByRole('navigation', { name: 'Concept pages' });
      await expect(list.getByRole('link')).toHaveText(['Introduction', ...PAGES.map(({ title }) => title)]);
      const current = list.locator('[aria-current="page"]');
      await expect(current).toHaveText(['Session']);
      await expect(current).toHaveCSS('text-decoration-line', 'underline');
      await expect(list.getByRole('link', { name: 'Plan' })).toHaveCSS('text-decoration-line', 'none');
      const [side, heading] = [(await list.boundingBox())!, (await page.getByRole('heading', { level: 1 }).boundingBox())!];
      if (size.width < 960) expect(side.y + side.height).toBeLessThanOrEqual(heading.y);
      else expect(side.x + side.width).toBeLessThanOrEqual(heading.x);
    });
  });
}

test('a page followed from further down opens at its top, and back returns to where the reader was', async ({ page }) => {
  await open(page, '/concepts/plan', 'dark');
  await page.evaluate(() => scrollTo(0, 500));
  // Dispatched: a real click would first scroll the link into view.
  await page.getByRole('navigation', { name: 'Concept pages' }).getByRole('link', { name: 'Session' }).dispatchEvent('click');
  await expectShown(page, '/concepts/session');
  await page.goBack();
  await expect(page).toHaveURL('/concepts/plan');
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(500);
});

test('previous and next walk the pages in the order of the README', async ({ page }) => {
  await open(page, '/', 'dark');
  await page.getByRole('article').getByRole('link', { name: PAGES[0].title, exact: true }).click();
  const near = page.getByRole('navigation', { name: 'Previous and next' });
  for (const [index, { title }] of PAGES.entries()) {
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
    await expect(near.getByRole('link')).toHaveText([
      `Previous: ${index ? PAGES[index - 1].title : 'Introduction'}`,
      ...(index + 1 < PAGES.length ? [`Next: ${PAGES[index + 1].title}`] : []),
    ]);
    if (index + 1 < PAGES.length) await near.getByRole('link', { name: `Next: ${PAGES[index + 1].title}` }).click();
  }
});
