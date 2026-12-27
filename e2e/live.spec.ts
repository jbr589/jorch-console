// Judges of the connection of the live pages, on the server of the console with a made-up registry.
import { renameSync } from 'node:fs';
import { createServer } from 'node:http';
import AxeBuilder from '@axe-core/playwright';
import { Page, expect } from '@playwright/test';
import { killWriter, test } from './support/live';
import { PAGES, SIZES, THEMES, connection, open } from './support/site';

const line = (page: Page) => page.locator('jc-connection p');
/** The whole line of a page that is live: nothing to do, so no sentence. */
const LIVE = /^\s*●\s*Live\s*Last read: \d\d:\d\d:\d\d\s*$/;
const lastRead = async (page: Page) => (await line(page).innerText()).match(/Last read: ([\d:]+|unknown)/)![1];

/** Records, from now on, every feed the page opens. */
const recordFeeds = (page: Page) => page.addInitScript(() => {
  const feeds: EventSource[] = [];
  Object.assign(window, {
    feeds,
    EventSource: class extends EventSource {
      constructor(url: string) {
        super(url);
        feeds.push(this);
      }
    },
  });
});
const feeds = (page: Page) => page.evaluate(() => (window as unknown as { feeds: EventSource[] }).feeds.map((feed) => feed.readyState));

test('the page has its title, its heading and the line of the connection', async ({ page, live }) => {
  await open(page, `${live.url}/sessions`, 'dark');
  await expect(page).toHaveTitle('Sessions · jorch console');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sessions');
  await expect(connection(page)).toHaveText('●Live');
  await expect(line(page)).toHaveText(LIVE);
  await expect(page.locator('body')).not.toContainText('Nothing to do');
});

test('before the first message, the page says that it is connecting', async ({ page, live }) => {
  // Written so at build time, and so until the server answers.
  expect(await (await page.request.get(`${live.url}/sessions`)).text()).toContain('Connecting');
  let asked = false;
  await page.route('**/api/overview?changes', () => { asked = true; });
  await page.goto(`${live.url}/sessions`);
  await expect.poll(() => asked).toBe(true);
  await expect(connection(page)).toHaveText('…Connecting');
  await expect(line(page)).toContainText('Last read: unknown Wait for the first message of the server.');
  await expect(page.locator('#content')).toContainText('Unknown: the registry has not been read.');
});

test('each state of the registry says what to do, another schema with all the numbers', async ({ page, live }) => {
  const { registry } = live;
  const shows = async (word: string, toDo: RegExp) => {
    await expect(connection(page)).toContainText(word);
    await expect(line(page)).toContainText(toDo);
  };
  const isLive = () => expect(line(page)).toHaveText(LIVE);
  await open(page, `${live.url}/sessions`, 'dark');

  renameSync(registry.file, `${registry.file}.saved`);
  await shows('No registry', /Last read: \d\d:\d\d:\d\d Folder read: \S+\. Start jorch on a repository, or .*JORCH_STATE_DIR.*\./);
  renameSync(`${registry.file}.saved`, registry.file);
  await isLive();

  const numbers = (found: number | string) => `The registry has schema ${found} and the console reads schemas 2, 3, 4, 5, 6, 7 and 8`;
  for (const without of [1, 9]) {
    registry.exec(`UPDATE meta SET schema = ${without}`);
    await shows('Other schema', new RegExp(`${numbers(without)}: update the one that is behind\\.`));
  }
  registry.exec('UPDATE meta SET schema = 8');
  await isLive();

  // A number that the console reads, and a column of its lock is missing: neither side is behind.
  for (const schema of [8, 7, 6, 5, 4, 3, 2]) {
    registry.exec(`UPDATE meta SET schema = ${schema}; ALTER TABLE notice RENAME COLUMN handled TO done`);
    await shows('Other schema', new RegExp(`Last read: \\d\\d:\\d\\d:\\d\\d ${numbers(schema)}, `
      + 'yet a table or a column is missing: update jorch or the console, or repair the registry\\.'));
    registry.exec('UPDATE meta SET schema = 8; ALTER TABLE notice RENAME COLUMN done TO handled');
    await isLive();
  }

  // No number to read.
  registry.exec('ALTER TABLE meta RENAME COLUMN schema TO other');
  await shows('Other schema', new RegExp(`${numbers('unknown')}: repair the registry, or start the server on another one\\.`));
  registry.exec('ALTER TABLE meta RENAME COLUMN other TO schema');
  await isLive();

  const read = await lastRead(page);
  killWriter(registry);
  await shows('Needs recovery', /Run a jorch command: it repairs the registry\./);
  // A time is above "unknown" in the order of texts: its shape is looked at too.
  const stays = async () => {
    const now = await lastRead(page);
    expect(now).toMatch(/^\d\d:\d\d:\d\d$/);
    expect(now >= read).toBe(true);
  };
  await stays();
  registry.exec(`INSERT INTO repo (path, trunk) VALUES ('/made/up/pear', 'dev')`);
  await isLive();

  registry.exec(`UPDATE session SET process = 'not json' WHERE address = 'S2'`);
  await shows('Unreadable registry', /Read the error in the terminal of the server/);
  await stays();
});

test('D6: under No registry every live page says which folder was read, and in no other state', async ({ page, live }) => {
  const { registry } = live;
  const said = `Folder read: ${registry.dir}. Start jorch`;
  const paths = ['/sessions', '/sessions/S2', '/plans', '/ideas'];
  const shows = async (state: string, folder: boolean) => {
    for (const path of paths) {
      await page.goto(live.url + path);
      await expect(connection(page)).toContainText(state);
      if (folder) await expect(line(page)).toContainText(said);
      else await expect(line(page)).not.toContainText('Folder read');
    }
  };
  await shows('Live', false);
  renameSync(registry.file, `${registry.file}.saved`);
  await shows('No registry', true);
  // Once the server has stopped, the state is another one.
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  await expect(line(page)).not.toContainText('Folder read');
  renameSync(`${registry.file}.saved`, registry.file);
  await live.start();
  registry.exec('UPDATE meta SET schema = 1');
  await shows('Other schema', false);
});

test.describe('with a folder of one long name, with no place to break', () => {
  const name = 'quince'.repeat(20);
  test.use({ absent: name });

  test('D6: the folder takes more rows: nothing scrolls sideways', async ({ page, live }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${live.url}/sessions`);
    await expect(line(page)).toContainText(`${name}. Start jorch`);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  });
});

test('a server that stops is told, its last read kept; back on its port, the page is live without a reload', async ({ page, live }) => {
  await open(page, `${live.url}/sessions`, 'dark');
  await page.evaluate(() => Object.assign(window, { kept: true }));
  // Suspended first: no message can come between the time read here and the loss.
  live.server().kill('SIGSTOP');
  await page.waitForTimeout(500); // the one already sent is shown
  const read = await lastRead(page);
  expect(read).toMatch(/^\d\d:\d\d:\d\d$/);
  await live.stop();
  await expect(connection(page)).toHaveText('✕Disconnected');
  await expect(line(page)).toContainText('Start the server with npm start');
  expect(await lastRead(page)).toBe(read);
  await page.waitForTimeout(3000); // past a new try, which fails
  await expect(connection(page)).toContainText('Disconnected');
  expect(await lastRead(page)).toBe(read);
  await live.start();
  await expect(connection(page)).toContainText('Live', { timeout: 10_000 });
  expect(await lastRead(page)).not.toBe(read);
  expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
});

test('left disconnected past midnight, the page gives the date of the last read', async ({ page, live }) => {
  await page.clock.install();
  await open(page, `${live.url}/sessions`, 'dark');
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  await expect(line(page)).toContainText(/Last read: \d\d:\d\d:\d\d /);
  const read = await lastRead(page);
  await page.clock.fastForward('26:00:00');
  await expect(line(page)).toContainText(new RegExp(`Last read: \\d{1,2} \\w+ \\d{4}, ${read} `));
});

test('an answer on which the browser gives up does not end the feed', async ({ page, live }) => {
  await open(page, `${live.url}/sessions`, 'dark');
  await live.stop();
  let refused = 0;
  const other = createServer((_request, response) => {
    refused += 1;
    response.writeHead(503, { connection: 'close' }).end();
  });
  await new Promise<void>((resolve) => other.listen(live.port, '127.0.0.1', resolve));
  try {
    await expect.poll(() => refused, { timeout: 10_000 }).toBeGreaterThan(0);
    await expect(connection(page)).toContainText('Disconnected');
  } finally {
    other.closeAllConnections();
    await new Promise((resolve) => other.close(resolve));
  }
  await live.start();
  await expect(connection(page)).toContainText('Live', { timeout: 10_000 });
});

test('without a message for 15 seconds, the page is disconnected', async ({ page, live }) => {
  await page.clock.install();
  await open(page, `${live.url}/sessions`, 'dark');
  // Suspended: the connection stays open, and nothing comes.
  live.server().kill('SIGSTOP');
  await page.clock.fastForward(10_000);
  await expect(connection(page)).toContainText('Live');
  await page.clock.fastForward(6000);
  await expect(connection(page)).toContainText('Disconnected');
  live.server().kill('SIGCONT');
  await expect(connection(page)).toContainText('Live', { timeout: 10_000 });
});

test('with messages arriving, the page stays live past 15 seconds', async ({ page, live }) => {
  await page.clock.install();
  await recordFeeds(page);
  await open(page, `${live.url}/sessions`, 'dark');
  await page.evaluate(() => {
    const { feeds } = window as unknown as { feeds: EventSource[] };
    feeds[0].addEventListener('message', () => Object.assign(window, { heard: ((window as unknown as { heard?: number }).heard ?? 0) + 1 }));
  });
  const heard = () => page.evaluate(() => (window as unknown as { heard?: number }).heard ?? 0);
  // Paused: the time of the page passes only as told here, however slow the machine.
  await page.clock.pauseAt(await page.evaluate(() => Date.now()) + 5000);
  for (let round = 0; round < 4; round += 1) {
    const before = await heard();
    await expect.poll(heard, { timeout: 15_000 }).toBeGreaterThan(before);
    await page.clock.runFor(6000);
    await expect(connection(page)).toContainText('Live');
  }
  expect(await feeds(page)).toEqual([1]);
});

test('a change of the connection is announced once, not at every message', async ({ page, live }) => {
  await open(page, `${live.url}/sessions`, 'dark');
  const status = page.getByRole('status');
  await expect(status).toHaveText('Live.');
  await status.evaluate((region) => {
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver(() => said.push(region.textContent!)).observe(region, { childList: true, characterData: true, subtree: true });
  });
  const said = () => page.evaluate(() => (window as unknown as { said: string[] }).said);
  const read = await lastRead(page);
  await expect.poll(() => lastRead(page), { timeout: 10_000 }).not.toBe(read); // a later message
  expect(await said()).toEqual([]);
  await live.stop();
  await expect(status).toContainText('Disconnected');
  await page.waitForTimeout(3000);
  expect(await said()).toHaveLength(1);
});

test('the menu: Sessions is a link, current on /sessions and under it, by its shape too', async ({ page, live }) => {
  const nav = page.getByRole('navigation', { name: 'Views' });
  const sessions = nav.getByRole('link', { name: 'Sessions' });
  for (const path of ['/sessions', '/sessions/S2']) {
    await page.goto(live.url + path);
    await expect(sessions).toHaveAttribute('aria-current', 'page');
    await expect(sessions).toHaveCSS('text-decoration-line', 'underline');
    await expect(sessions).toHaveCSS('text-decoration-thickness', '3px');
    await expect(nav.getByRole('link', { name: 'Concepts' })).not.toHaveAttribute('aria-current');
  }
  await nav.getByRole('link', { name: 'Concepts' }).click();
  await expect(sessions).not.toHaveAttribute('aria-current');
  await expect(sessions).toHaveCSS('text-decoration-line', 'none');
  await expect(nav.getByRole('listitem').filter({ hasText: 'Costs' })).toHaveText('Costs soon');
});

test('the other pages ask nothing to /api, and the feed stops when the reader leaves the live pages', async ({ page, live }) => {
  const asked: string[] = [];
  page.on('request', (request) => { if (new URL(request.url()).pathname.startsWith('/api')) asked.push(request.url()); });
  await recordFeeds(page);
  for (const { path } of PAGES.filter((entry) => !entry.live)) {
    await page.goto(live.url + path, { waitUntil: 'networkidle' });
  }
  expect(asked).toEqual([]);

  const nav = page.getByRole('navigation', { name: 'Views' });
  await nav.getByRole('link', { name: 'Sessions' }).click();
  await expect(connection(page)).toContainText('Live');
  expect(await feeds(page)).toEqual([1]);
  await nav.getByRole('link', { name: 'Concepts' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('jorch concepts');
  await expect.poll(() => feeds(page)).toEqual([2]);
  await page.waitForTimeout(3000);
  expect(asked).toHaveLength(1);
  await nav.getByRole('link', { name: 'Sessions' }).click();
  await expect(connection(page)).toContainText('Live');
  expect(await feeds(page)).toEqual([2, 1]);
});

test('the page of the sessions is loaded on demand', async ({ page, live }) => {
  const scripts: Promise<string>[] = [];
  page.on('response', (response) => { if (response.url().endsWith('.js')) scripts.push(response.text()); });
  const loaded = async () => (await Promise.all(scripts)).some((code) => code.includes('such as a failed turn of a run, are not seen here.'));
  await page.goto(`${live.url}/`, { waitUntil: 'networkidle' });
  expect(await loaded()).toBe(false);
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Sessions' }).click();
  await expect(connection(page)).toContainText('Live');
  expect(await loaded()).toBe(true);
});

test('the text of the concept pages is loaded on demand', async ({ page, live }) => {
  const scripts: Promise<string>[] = [];
  page.on('response', (response) => { if (response.request().resourceType() === 'script') scripts.push(response.text()); });
  const loaded = async (sentence: string) => (await Promise.all(scripts)).some((code) => code.includes(sentence));
  // Of `content/concepts/session.md`, in plain words: a script holds it as it is written.
  const concept = 'You want borrowers to get an email before their loan ends.';
  await open(page, `${live.url}/sessions`, 'dark');
  // The scripts of this page are there and read.
  expect(await loaded('such as a failed turn of a run, are not seen here.')).toBe(true);
  expect(await loaded(concept)).toBe(false);
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Concepts' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('jorch concepts');
  expect(await loaded(concept)).toBe(true);
});

const GROUPS = ['Waiting for you', 'Stuck', 'Working', 'At rest', 'Queue', 'Recently closed'];
const UNREADABLE = 'Unknown: the registry cannot be read now.';
/** The lists of the two pages that are not there, after a read. */
async function cannotBeRead(page: Page, time: string) {
  for (const name of GROUPS) {
    await expect(page.getByRole('region', { name: new RegExp(`^${name}:`) }).getByRole('listitem')).toHaveText(UNREADABLE);
  }
  expect(await lastRead(page)).toBe(time);
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Plans' }).click();
  await expect(page.locator('#content li')).toHaveText(UNREADABLE);
  expect(await lastRead(page)).toBe(time);
}

/** The home of the concepts and both live pages loaded, then `/sessions`, with the time of the last read that the server has told: it says no other. */
async function readThenSilent(page: Page, url: string, server: () => { kill: (signal: NodeJS.Signals) => void }) {
  // One load by address: a second one would lose what the tab has loaded.
  await open(page, `${url}/`, 'dark');
  const nav = page.getByRole('navigation', { name: 'Views' });
  await nav.getByRole('link', { name: 'Plans' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Plans');
  await nav.getByRole('link', { name: 'Sessions' }).click();
  // The line is on `/plans` too: the code of `/sessions` is there once its heading is.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sessions');
  await expect(line(page)).toHaveText(LIVE);
  server().kill('SIGSTOP');
  await page.waitForTimeout(500); // the one already sent is shown
  return lastRead(page);
}

test('a new server that finds a registry to recover leaves the time of the last read, and lists that cannot be read', async ({ page, live }) => {
  const read = await readThenSilent(page, live.url, live.server);
  await live.stop();
  killWriter(live.registry);
  await live.start();
  await expect(connection(page)).toContainText('Needs recovery', { timeout: 10_000 });
  await cannotBeRead(page, read);
});

test('a reader who leaves the live pages and comes back once the server has stopped finds the lists and the time of the last read', async ({ page, live }) => {
  const read = await readThenSilent(page, live.url, live.server);
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  const nav = page.getByRole('navigation', { name: 'Views' });
  await nav.getByRole('link', { name: 'Concepts' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('jorch concepts');
  await nav.getByRole('link', { name: 'Sessions' }).click();
  await expect(connection(page)).toContainText('Disconnected');
  for (const name of GROUPS) {
    await expect(page.getByRole('region', { name: new RegExp(`^${name}:`) }).getByRole('listitem'))
      .toContainText([name === 'Working' ? 'S2 RUN-S2' : 'Unknown now: nothing was here at the last read.']);
  }
  expect(await lastRead(page)).toBe(read);
  await nav.getByRole('link', { name: 'Plans' }).click();
  await expect(page.locator('#content li')).toContainText(['pruning']);
  expect(await lastRead(page)).toBe(read);
});

const NOT_LOADED = 'The page you asked for could not be loaded. If the server has stopped, start it with npm start, then click again. '
  + 'If it still fails, the site was built again: reload this page.';
/** The sentence is in view, announced, and axe finds nothing while it is shown. */
async function saysNotLoaded(page: Page) {
  await expect(page.getByRole('alert')).toHaveText(NOT_LOADED);
  await expect(page.getByRole('alert')).toBeInViewport({ ratio: 1 });
  const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations
    .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
  expect(violations).toEqual([]);
}
const scrollDown = async (page: Page) => {
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
};

test('a click on Concepts that the server cannot answer says so, and works once the server is back', async ({ page, live }) => {
  await open(page, `${live.url}/sessions`, 'dark');
  const concepts = page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Concepts' });
  const heading = page.getByRole('heading', { level: 1 });
  await live.stop();
  await concepts.click();
  await saysNotLoaded(page);
  await expect(page).toHaveURL(`${live.url}/sessions`);
  await expect(heading).toHaveText('Sessions');
  await live.start();
  await concepts.click();
  await expect(heading).toHaveText('jorch concepts');
  await expect(page).toHaveURL(`${live.url}/`);
  await expect(page.getByRole('alert')).toHaveText('');
});

for (const theme of THEMES) {
  for (const { width } of SIZES) {
    test(`${theme} at ${width}: a click that the server cannot answer says so, and works once the server is back`, async ({ page, live }) => {
      await page.setViewportSize({ width, height: 320 });
      await open(page, `${live.url}/`, theme);
      await page.evaluate(() => Object.assign(window, { kept: true }));
      const nav = page.getByRole('navigation', { name: 'Views' });
      const heading = page.getByRole('heading', { level: 1 });
      await live.stop();
      await scrollDown(page);
      await expect(page.getByRole('alert')).toHaveText('');
      for (const name of ['Sessions', 'Plans']) {
        // A navigation to the page that is shown: the sentence of the one before leaves.
        await nav.getByRole('link', { name: 'Concepts' }).click();
        await expect(page.getByRole('alert')).toHaveText('');
        await page.waitForTimeout(300); // the router scrolls to the top a moment later
        await scrollDown(page);
        await nav.getByRole('link', { name }).click();
        await saysNotLoaded(page);
        await expect(page).toHaveURL(`${live.url}/`);
        await expect(heading).toHaveText('jorch concepts');
      }
      await live.start();
      for (const name of ['Plans', 'Sessions']) {
        await nav.getByRole('link', { name }).click();
        await expect(heading).toHaveText(name);
        await expect(page.getByRole('alert')).toHaveText('');
      }

      // The page of a run is another one to load.
      await expect(connection(page)).toContainText('Live');
      await live.stop();
      const run = page.getByRole('link', { name: 'S2 RUN-S2' });
      await scrollDown(page);
      await run.click();
      await saysNotLoaded(page);
      await expect(page).toHaveURL(`${live.url}/sessions`);
      await expect(heading).toHaveText('Sessions');
      await live.start();
      await run.click();
      await expect(heading).toHaveText('S2 RUN-S2');
      await expect(page.getByRole('alert')).toHaveText('');
      expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
    });
  }
}
