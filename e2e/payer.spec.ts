// Judges of who pays, on the server of the console with made-up registries: said in words on each open session and on a run,
// and kept by the command that starts the orchestrator again, without the path of the key file.
import AxeBuilder from '@axe-core/playwright';
import { Page, expect } from '@playwright/test';
import { KEY_FILE, REPO, T, addQueued, addSession, close, dead, empty, liveRun, makeRepo } from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { SIZES, THEMES, open } from './support/site';

const cleanups: (() => void)[] = [];
test.afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

const group = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
const entry = (page: Page, name: string, text: string) => group(page, name).locator(':scope > ul > li').filter({ hasText: text });
const PLACE = '--api-key-file <the same key file>';
const NOTE = 'The API key of the orchestrator S1 pays for the new sessions. Put the path of its file, between quotes, in the place of '
  + '<the same key file>: jorch export gives it, as the key_file of S1. Without this option, the Claude Code account pays from then on.';

/** The orchestrator S1, the live run S2, the interrupted talk S3 and the living one S4: a key pays S1, S2 and S3. */
async function show(page: Page, live: Live, { gone = false, theme = 'dark' as 'dark' | 'light', path = '/sessions' } = {}) {
  const registry = live.registry as any;
  empty(registry);
  liveRun(registry, { gone });
  addSession(registry, 'S3', { name: 'CHAT', type: 'talk', process: dead() });
  addSession(registry, 'S4', { name: 'WALK', type: 'talk' });
  registry.exec(`UPDATE session SET key_file = '${KEY_FILE.replaceAll("'", "''")}' WHERE address <> 'S4'`);
  await open(page, live.url + path, theme);
}

test('each open session says who pays it, in words and without a sign', async ({ page, live }) => {
  await show(page, live);
  for (const [name, session, payer] of [['Working', 'MAIN', 'API key'], ['Working', 'RUN-S2', 'API key'],
    ['Working', 'WALK', 'Claude Code account'], ['Stuck', 'CHAT', 'API key']]) {
    const line = entry(page, name, session).getByText('Paid by:');
    await expect(line).toHaveText(`Paid by: ${payer}`);
    // Not by a colour: the line is a text as those around it.
    await expect(line.locator('*')).toHaveCount(0);
  }
  expect(await page.content()).not.toMatch(/quince|medlar/);
});

test('the page of a run says who pays it', async ({ page, live }) => {
  await show(page, live, { path: '/sessions/S2' });
  const payer = page.locator('#content dl').first().locator('div').filter({ hasText: 'Paid by' }).locator('dd');
  await expect(payer).toHaveText('API key');
  live.registry.exec("UPDATE session SET key_file = NULL WHERE address = 'S2'");
  await expect(payer).toHaveText('Claude Code account');
  expect(await page.content()).not.toMatch(/quince|medlar/);
});

test('the command that starts the orchestrator again has a place for the key file, and says what goes there', async ({ page, live }) => {
  await show(page, live, { gone: true });
  const waiting = entry(page, 'Waiting for you', 'Restart the orchestrator');
  await expect(waiting.locator('pre')).toHaveText(['jorch resume S1', `jorch start ${REPO} --permission-mode auto ${PLACE} --replace`]);
  await expect(waiting).toContainText(NOTE);
  expect(await page.content()).not.toMatch(/quince|medlar/);
  // Paid by Claude Code, the command is that of before, and nothing is said of a key.
  live.registry.exec("UPDATE session SET key_file = NULL WHERE address = 'S1'");
  await expect(waiting.locator('pre')).toHaveText(['jorch resume S1', `jorch start ${REPO} --permission-mode auto --replace`]);
  await expect(waiting).not.toContainText('key');
});

test('after a start of the orchestrator that was cut, the entry names the one whose key pays, and not the last one', async ({ page, live }) => {
  await show(page, live);
  const registry = live.registry as any;
  registry.exec("UPDATE session SET harness_id = 'made-up' WHERE address = 'S1'");
  close(registry, 'S1', T);
  addSession(registry, 'S9', { name: 'MAIN', type: 'orchestrator', state: 'launched', holder: dead(), deadline: 0, process: null });
  registry.insert('lease', { session: 'S9' });
  const waiting = entry(page, 'Waiting for you', 'Restart the orchestrator');
  await expect(waiting).toContainText('The last one was S9.');
  await expect(waiting).toContainText(NOTE);
  await expect(waiting.locator('pre')).toHaveText(`jorch start ${REPO} --permission-mode auto ${PLACE} --replace`);
});

// Before schema 6, a new go is asked by an orchestrator of the repository of the plan alone.
test.describe('on schema 5', () => {
  test.use({ schema: 5 });

  test('so has the command of a plan that waits for a new go, with the orchestrator alive', async ({ page, live }) => {
    const repo = makeRepo({ after: (cleanup: () => void) => cleanups.push(cleanup) });
    await show(page, live);
    addQueued(live.registry, 9, 'grafting', { repo: repo.dir, revision: 'a1b2c3' });
    const waiting = entry(page, 'Waiting for you', 'Plan grafting');
    await expect(waiting.locator('pre')).toHaveText([`jorch start ${repo.dir} --permission-mode auto ${PLACE} --replace`, 'jorch gate withdraw grafting']);
    await expect(waiting).toContainText(NOTE);
  });
});

for (const theme of THEMES) {
  for (const size of SIZES) {
    test(`${theme} at ${size.width}, paid by a key: axe finds nothing and nothing scrolls sideways`, async ({ page, live }) => {
      await page.setViewportSize(size);
      await show(page, live, { gone: true, theme });
      await expect(entry(page, 'Waiting for you', 'Restart the orchestrator')).toContainText(PLACE);
      const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations
        .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
      expect(violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
      // A panel clips what goes past it: a command cut there would not scroll the page.
      const cut = await page.locator('#content li.panel').locator('p, pre').evaluateAll((all) =>
        all.filter((one) => one.scrollWidth > one.clientWidth).map((one) => one.textContent));
      expect(cut).toEqual([]);
    });
  }
}
