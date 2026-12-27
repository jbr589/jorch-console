// Judges of what a live page says when it is not up to date, and of its line that says so: it stays in view under the bar.
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Page, expect } from '@playwright/test';
import { addGate, addPlan, addRun, addSession } from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { barBox, connection, listen, messages, open } from './support/site';

const line = (page: Page) => page.locator('jc-connection p');
const host = (page: Page) => page.locator('jc-connection');
const nav = (page: Page) => page.getByRole('navigation', { name: 'Views' });
const WAITING = '(1) Sessions · jorch console';
const TITLE = 'Sessions · jorch console';
const bottomOfLine = async (page: Page) => {
  const box = (await host(page).boundingBox())!;
  return box.y + box.height;
};
const paddingTop = (page: Page) => page.evaluate(() => getComputedStyle(document.documentElement).scrollPaddingTop);

/** Enough runs and plans for the pages to scroll, each run with a link. */
function crowd(live: Live) {
  for (let number = 3; number <= 8; number += 1) {
    addPlan(live.registry, number, `pruning-${number}`);
    addSession(live.registry, `S${number}`);
    addRun(live.registry, `S${number}`, number);
  }
}

/** Scrolled to the end, the line is right under the bar, and nothing shows through it. */
async function lineStays(page: Page) {
  const start = (await host(page).boundingBox())!.y + await page.evaluate(() => scrollY);
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  const { bottom } = await barBox(page);
  // Far enough for a line that goes with the page to have left.
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(start - bottom + 20);
  await expect(host(page)).toBeInViewport({ ratio: 1 });
  expect(Math.abs((await host(page).boundingBox())!.y - bottom)).toBeLessThan(1);
  await expect(host(page)).toHaveCSS('background-color', await page.evaluate(() => getComputedStyle(document.body).backgroundColor));
  expect(await host(page).evaluate((node) => {
    const { left, right, top, bottom: end } = node.getBoundingClientRect();
    const points = [.02, .5, .98].flatMap((x) => [.1, .5, .9].map((y) => [left + (right - left) * x, top + (end - top) * y]));
    return points.filter(([x, y]) => !node.contains(document.elementFromPoint(x, y))).length;
  })).toBe(0);
}

for (const width of [820, 360]) {
  test(`at ${width}, the line stays in view under the bar when the page scrolls, also once disconnected`, async ({ page, live }) => {
    await page.setViewportSize({ width, height: 260 });
    crowd(live);
    for (const path of ['/sessions', '/plans', '/ideas', '/sessions/S2']) {
      await open(page, live.url + path, 'dark');
      await lineStays(page);
    }
    await open(page, `${live.url}/sessions`, 'dark');
    await live.stop();
    await expect(connection(page)).toContainText('Disconnected');
    await lineStays(page);
  });
}

test('the room kept at the top is that of the bar and of the line, and that of the bar alone without one', async ({ page, live }) => {
  await page.setViewportSize({ width: 360, height: 500 });
  await open(page, `${live.url}/sessions`, 'dark');
  const height = (selector: string) => page.locator(selector).evaluate((node: HTMLElement) => node.offsetHeight);
  const bar = await height('header');
  const own = await height('jc-connection');
  expect(own).toBeGreaterThan(20);
  await expect.poll(() => paddingTop(page)).toBe(`${bar + own + 16}px`);
  // Wider, the line has fewer rows.
  await page.setViewportSize({ width: 1440, height: 500 });
  await expect.poll(() => height('jc-connection')).toBeLessThanOrEqual(own);
  await page.setViewportSize({ width: 260, height: 500 });
  await expect.poll(() => height('jc-connection')).toBeGreaterThan(own);
  await expect.poll(async () => paddingTop(page)).toBe(`${await height('header') + await height('jc-connection') + 16}px`);
  await page.setViewportSize({ width: 360, height: 500 });
  await expect.poll(() => height('jc-connection')).toBe(own);
  await nav(page).getByRole('link', { name: 'Concepts' }).click();
  await expect(host(page)).toHaveCount(0);
  await expect.poll(() => paddingTop(page)).toBe(`${bar + 16}px`);
});

test('the room follows the line as soon as its text has changed, before what may scroll to an anchor', async ({ page, live }) => {
  await page.setViewportSize({ width: 360, height: 500 });
  await open(page, `${live.url}/sessions`, 'dark');
  // Read as soon as the text is written, before the next frame.
  await page.evaluate(() => {
    const line = document.querySelector('jc-connection') as HTMLElement;
    const before = line.offsetHeight;
    new MutationObserver((_, observer) => {
      if (!line.textContent!.includes('Disconnected')) return;
      observer.disconnect();
      const kept = getComputedStyle(document.documentElement).scrollPaddingTop;
      const due = document.querySelector('header')!.offsetHeight + line.offsetHeight + 16;
      Object.assign(window, { seen: { grown: line.offsetHeight - before, kept, due: `${due}px` } });
    }).observe(line, { subtree: true, childList: true, characterData: true });
  });
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  const seen = await page.evaluate(() => (window as unknown as { seen: { grown: number; kept: string; due: string } }).seen);
  expect(seen.grown).toBeGreaterThan(20);
  expect(seen.kept).toBe(seen.due);
});

test('once the line has grown, a link reached by Shift+Tab is not under it', async ({ page, live }) => {
  await page.setViewportSize({ width: 360, height: 500 });
  crowd(live);
  await open(page, `${live.url}/sessions`, 'dark');
  const before = await bottomOfLine(page);
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  await expect.poll(() => bottomOfLine(page)).toBeGreaterThan(before + 20);
  const links = page.locator('#content a');
  const count = await links.count();
  expect(count).toBeGreaterThan(5);
  for (let index = count - 2; index >= 0; index -= 1) {
    await links.nth(index + 1).evaluate((link: HTMLElement) => link.focus({ preventScroll: true }));
    // The one before is in the window, but under the line.
    await links.nth(index).evaluate((link) => scrollBy(0, link.getBoundingClientRect().top - document.querySelector('header')!.offsetHeight - 24));
    await page.keyboard.press('Shift+Tab');
    await expect(links.nth(index)).toBeFocused();
    expect((await links.nth(index).boundingBox())!.y).toBeGreaterThanOrEqual(await bottomOfLine(page));
  }
});

test('the title of the tab has a number only while the page is Live', async ({ page, live }) => {
  addGate(live.registry, 'S2', { plan: 1 });
  await open(page, `${live.url}/sessions`, 'dark');
  await expect(page).toHaveTitle(WAITING);
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  await expect(page).toHaveTitle(TITLE);
  await live.start();
  await expect(connection(page)).toContainText('Live', { timeout: 10_000 });
  await expect(page).toHaveTitle(WAITING);
});

/** Another program that locks the registry against every reader, until the call of what is returned. */
function lockOut({ registry }: Live) {
  const db = new DatabaseSync(registry.file, { timeout: 5000 });
  db.exec('BEGIN EXCLUSIVE');
  return () => db.close();
}
const CLOSE_IT = 'Close the other program that keeps the registry locked, such as a database browser.';

test('a registry busy before any read is said at once, with all that is unknown', async ({ page, live }) => {
  const release = lockOut(live);
  await page.goto(`${live.url}/sessions`);
  await expect(connection(page)).toHaveText('⊠Registry busy');
  await expect(line(page)).toContainText(`Last read: unknown ${CLOSE_IT}`);
  await expect(page.getByRole('region', { name: /^Working: unknown/ })).toContainText('Unknown: the registry has not been read.');
  release();
  await expect(connection(page)).toContainText('Live', { timeout: 15_000 });
});

test('a registry that stays busy is said so with the last read, then the page is Live again by itself', async ({ page, live }) => {
  test.setTimeout(90_000);
  addGate(live.registry, 'S2', { plan: 1 });
  await open(page, `${live.url}/sessions`, 'dark');
  await expect(page).toHaveTitle(WAITING);
  const release = lockOut(live);
  await expect(connection(page)).toHaveText('⊠Registry busy', { timeout: 40_000 });
  await expect(line(page)).toContainText(new RegExp(`Last read: \\d\\d:\\d\\d:\\d\\d ${CLOSE_IT}`));
  await expect(page.getByRole('status')).toHaveText(`Registry busy. ${CLOSE_IT}`);
  await expect(page).toHaveTitle(TITLE);
  await expect(page.getByRole('region', { name: /^At rest:/ })).toContainText('S2 RUN-S2');
  await expect(page.getByRole('region', { name: /^Stuck: unknown/ })).toContainText('Unknown now: nothing was here at the last read.');
  release();
  await expect(connection(page)).toContainText('Live', { timeout: 15_000 });
  await expect(page).toHaveTitle(WAITING);
});

/** The built site of the test, and the same one as after another build. */
function builds(live: Live) {
  const index = join(live.site, 'index.html');
  const own = readFileSync(index, 'utf8');
  const other = own.replace(/main-[^"]+\.js/g, 'main-OTHER.js');
  expect(other).not.toBe(own);
  return { index, own, other };
}
const outOfDate = async (page: Page) => {
  await expect(connection(page)).toHaveText('«Page out of date', { timeout: 15_000 });
  await expect(line(page)).toContainText('Reload this page.');
};
const isLive = (page: Page) => expect(connection(page)).toContainText('Live', { timeout: 15_000 });

/**
 * Writes with `write`, then waits for a message that the page has got since, and that holds `wanted`. They are counted before the
 * write: an overview is sent once, so the message that has it may be there as soon as the write is done.
 */
async function heard(page: Page, wanted: string, write: () => void) {
  const before = (await messages(page)).length;
  write();
  await expect.poll(async () => (await messages(page)).slice(before).some((data) => data.includes(wanted)), { timeout: 15_000 }).toBe(true);
}

test('D3: messages without an overview leave what the page shows, the time of the read goes on; a null one makes it unknown', async ({ page, live }) => {
  await listen(page);
  addGate(live.registry, 'S2', { plan: 1 });
  await open(page, `${live.url}/sessions`, 'dark');
  await expect(page).toHaveTitle(WAITING);
  const last = () => line(page).textContent().then((text) => text!.match(/Last read: (\S+)/)![1]);
  const read = await last();
  const short = async () => (await messages(page)).filter((data) => !data.includes('"overview"')).length;
  await expect.poll(short, { timeout: 20_000 }).toBeGreaterThanOrEqual(2);
  await expect.poll(last).not.toBe(read);
  await expect(page.getByRole('region', { name: /^Waiting for you:/ }).locator(':scope > ul > li')).toHaveCount(1);
  await expect(page.getByRole('region', { name: /^At rest:/ })).toContainText('S2 RUN-S2');
  await expect(page).toHaveTitle(WAITING);
  await heard(page, '"overview":null', () => live.registry.exec('UPDATE meta SET schema = 1'));
  // And still so after the next message, which leaves the `null` out.
  const from = await short();
  await expect.poll(short, { timeout: 15_000 }).toBeGreaterThan(from);
  await expect(connection(page)).toHaveText('≠Other schema');
  await expect(page.getByRole('region', { name: /^Working: unknown/ })).toContainText('Unknown');
  await expect(page).toHaveTitle(TITLE);
});

test.describe('a site built again', () => {
  test.use({ rebuilt: true });

  test('the page keeps what it showed and says to reload it, until the site is its own again', async ({ page, live }) => {
    test.setTimeout(90_000);
    const { index, own, other } = builds(live);
    await listen(page);
    const waiting = page.getByRole('region', { name: /^Waiting for you:/ }).locator(':scope > ul > li');
    const said = page.getByRole('log').locator('p');

    addGate(live.registry, 'S2', { plan: 1 });
    await open(page, `${live.url}/sessions`, 'dark');
    await expect(page).toHaveTitle(WAITING);

    writeFileSync(index, other);
    await outOfDate(page);
    await expect(page).toHaveTitle(TITLE);
    await heard(page, 'Which ladder?', () => {
      addSession(live.registry, 'S3');
      addGate(live.registry, 'S3', { question: 'Which ladder?' });
    });
    await outOfDate(page);
    await expect(waiting).toHaveCount(1);
    await expect(said).toHaveCount(0);

    await heard(page, '"site":null', () => rmSync(index));
    await outOfDate(page);

    writeFileSync(index, own);
    await isLive(page);
    await expect(waiting).toHaveCount(2);
    await expect(said).toHaveCount(1);
    await expect(page).toHaveTitle('(2) Sessions · jorch console');

    // The name is not known: a page that was Live stays so.
    await heard(page, '"site":null', () => rmSync(index));
    await isLive(page);

    writeFileSync(index, other);
    await outOfDate(page);
    for (const content of [null, other]) {
      await live.stop();
      await expect(connection(page)).toContainText('Disconnected');
      if (content === null) rmSync(index);
      else writeFileSync(index, content);
      await live.start();
      await outOfDate(page);
    }
    writeFileSync(index, own);
    await isLive(page);
  });

  test('D4: a page out of date that is sent a new overview, then messages without one from its own site, shows the new one', async ({ page, live }) => {
    const { index, own, other } = builds(live);
    await listen(page);
    await open(page, `${live.url}/sessions`, 'dark');
    writeFileSync(index, other);
    await outOfDate(page);
    await heard(page, 'Which ladder?', () => addGate(live.registry, 'S2', { plan: 1, question: 'Which ladder?' }));
    const waiting = page.getByRole('region', { name: /^Waiting for you:/ }).locator(':scope > ul > li');
    await outOfDate(page);
    await expect(page.locator('#content')).not.toContainText('Which ladder?');
    const before = (await messages(page)).length;
    writeFileSync(index, own);
    await isLive(page);
    await expect(waiting).toContainText(['Which ladder?']);
    // The first message of its own site again did not have it: the page had kept it.
    const back = (await messages(page)).slice(before).find((data) => data.includes(own.match(/main-[^"]+\.js/)![0]))!;
    expect(back).not.toContain('"overview"');
  });

  for (const moment of ['before', 'after']) {
    test(`a reader who comes back to a live page, the site built again ${moment} they left, finds what it showed`, async ({ page, live }) => {
      test.setTimeout(90_000);
      const { index, own, other } = builds(live);
      const go = async (view: string, heading: string = view) => {
        await nav(page).getByRole('link', { name: view }).click();
        await expect(page.getByRole('heading', { level: 1 })).toHaveText(heading);
      };
      const region = (name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
      /** What each view has to show, as it was at the last message that the page has taken. */
      const shown: Record<string, () => Promise<void>> = {
        Sessions: async () => {
          await expect(region('Working')).toContainText('S2 RUN-S2');
          await expect(region('Waiting for you').locator(':scope > ul > li')).toHaveText(['Unknown now: nothing was here at the last read.']);
        },
        Plans: () => expect(page.locator('#content li')).toContainText(['pruning']),
        // No list of its own in the feed: it reads its ideas again.
        Ideas: () => expect(page.locator('#content section')).toBeVisible(),
      };
      await open(page, `${live.url}/sessions`, 'dark');
      for (const view of Object.keys(shown)) {
        writeFileSync(index, own);
        await go(view);
        await isLive(page);
        if (moment === 'before') {
          writeFileSync(index, other);
          await outOfDate(page);
        }
        await go('Concepts', 'jorch concepts');
        if (moment === 'after') writeFileSync(index, other);
        // Not taken by a page out of date: Sessions, the first view, keeps what it showed.
        if (view === 'Sessions') addGate(live.registry, 'S2', { plan: 1 });
        await go(view);
        await outOfDate(page);
        await shown[view]();
        await expect(page.locator('#content')).not.toContainText('cannot be read now');
      }
    });
  }

  test('a page out of date that goes on getting messages keeps its connection past 15 seconds', async ({ page, live }) => {
    const { index, other } = builds(live);
    await page.clock.install();
    await listen(page);
    await open(page, `${live.url}/sessions`, 'dark');
    writeFileSync(index, other);
    await outOfDate(page);
    // 18 seconds in all, and never 15 without a message.
    for (const [address, question] of [['S3', 'Which ladder?'], ['S4', 'Which basket?']]) {
      await page.clock.runFor(9000);
      await heard(page, question, () => {
        addSession(live.registry, address);
        addGate(live.registry, address, { question });
      });
    }
    await outOfDate(page);
    // A connection given up is made again, and the page says "Page out of date" all the same.
    expect(await page.evaluate(() => (window as unknown as { feeds: number }).feeds)).toBe(1);
  });
});

test('an entry of a kind that the page does not know says so, and passes for nothing else', async ({ page, live }) => {
  const message = (...waiting: object[]) => ({
    status: 'live', readAt: Date.now(), schema: null,
    overview: {
      waiting, instructions: [], requests: [], stuck: [], slots: { total: 3, holders: [] }, running: [], relieved: [], ahead: null,
      queue: [], closed: [], plans: [],
    },
  });
  const first = { kind: 'frost', field: 'north' };
  const feeds = [message(), message(first), message(first, { kind: 'frost', field: 'south' })];
  let asked = 0;
  // Each answer ends at once: the page tries again, and keeps what it got.
  await page.route('**/api/overview?changes', (route) => route.fulfill({
    contentType: 'text/event-stream', body: `data: ${JSON.stringify(feeds[Math.min(asked++, 2)])}\n\n`,
  }));
  await page.goto(`${live.url}/sessions`);
  const entries = page.getByRole('region', { name: /^Waiting for you:/ }).locator(':scope > ul > li');
  await expect(entries).toHaveText([/^An entry that this page does not know ?You: read jorch status\.$/,
    /^An entry that this page does not know ?You: read jorch status\.$/], { timeout: 15_000 });
  // Two keys: the second one is new, although the first one of its kind was known.
  const unknown = 'Waiting for you: An entry that this page does not know';
  await expect(page.getByRole('log').locator('p')).toHaveText([unknown, unknown]);
});
