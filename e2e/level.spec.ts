// Judges of the level asked for a plan, in Queue and on the page of its run, on made-up registries of the last schema and true git
// repositories.
import { Locator, Page, expect } from '@playwright/test';
import { addGo, addPlan, empty, follow, liveRun, makeRepo, orchestrator } from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { open } from './support/site';

interface Repo { dir: string; plan(name: string, requires: string, text: string): string }

const cleanups: (() => void)[] = [];
const t = { after: (cleanup: () => void) => cleanups.push(cleanup) };
test.afterEach(() => cleanups.splice(0).forEach((cleanup) => cleanup()));

const text = (fields: string) => `---\nrequires:\n---\n\n## Task\n\n- role: implement\n${fields}\nDo it.\n`;
// A tier is any word of the human: this one is long, and holds HTML.
const LONG = `<b>${'graft'.repeat(20)}</b>`;
const SIZES = [{ width: 1440, height: 900 }, { width: 360, height: 800 }];
// Nothing scrolls sideways, and the line itself stays in the window: a panel could cut it instead.
async function fits(page: Page, line: Locator, width: number) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  expect(await line.evaluate((node) => node.getBoundingClientRect().left + node.scrollWidth)).toBeLessThanOrEqual(width);
}

for (const size of SIZES) {
  test(`D6: in Queue at ${size.width} px, a plan has one line for the level asked, and none when nothing was`, async ({ page, live }) => {
    await page.setViewportSize(size);
    empty(live.registry);
    orchestrator(live.registry);
    const repo: Repo = makeRepo(t);
    const revisions = ['pruning', 'sowing'].map((name) => repo.plan(name, '', text(name === 'pruning' ? '- tier: heavy\n' : '')));
    follow(live.registry, repo);
    revisions.forEach((revision, index) => {
      addPlan(live.registry, index + 1, ['pruning', 'sowing'][index], { repo: repo.dir, revision, state: 'queued', attempts: 0 });
      addGo(live.registry, index + 1, index + 1, { revision, ...(index === 0 && { effort: 'high' }) });
    });
    await open(page, `${live.url}/sessions`, 'dark');
    const entry = (name: string) => page.getByRole('region', { name: /^Queue:/ }).getByRole('listitem').filter({ hasText: name });
    await expect(entry('pruning').getByText('Level asked for:')).toHaveText('Level asked for: tier heavy, effort high');
    await expect(entry('sowing')).toContainText('Can start');
    await expect(entry('sowing')).not.toContainText('Level asked');
    // A new go changes the line under the open page.
    addGo(live.registry, 1, 10, { revision: revisions[0], tier: LONG });
    await expect(entry('pruning').getByText('Level asked for:')).toHaveText(`Level asked for: tier ${LONG}`, { timeout: 10_000 });
    await expect(page.locator('#content b')).toHaveCount(0);
    await fits(page, entry('pruning').getByText('Level asked for:'), size.width);
  });

  test(`D6: on the page of a run at ${size.width} px, the header has one line for the level asked`, async ({ page, live }) => {
    await page.setViewportSize(size);
    empty(live.registry);
    liveRun(live.registry);
    const repo: Repo = makeRepo(t);
    const revision = repo.plan('pruning', '', text('- effort: high\n'));
    follow(live.registry, repo);
    live.registry.exec(`UPDATE plan SET revision = '${revision}'; UPDATE run SET revision = '${revision}'`);
    addGo(live.registry, 1, 1, { revision, tier: LONG });
    await open(page, `${live.url}/sessions/S2`, 'dark');
    const line = page.locator('#content .panel').first().locator('dl > div').filter({ hasText: 'Level asked for' });
    await expect(line.locator('dt')).toHaveText('Level asked for');
    await expect(line.locator('dd')).toHaveText(`tier ${LONG}, effort high`);
    await expect(page.locator('#content b')).toHaveCount(0);
    await fits(page, line.locator('dd'), size.width);
  });
}
