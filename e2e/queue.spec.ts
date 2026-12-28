// Judges of the slots and the queue on `/sessions`, on made-up registries and git repositories made here.
import { renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { Page, expect } from '@playwright/test';
import {
  T, addGate, addGo, addPlan, addQueued, addReport, addRun, addSession, close, dead, empty, makeRepo, orchestrator, temporary,
} from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { SIZES, THEMES, open } from './support/site';

const TITLE = 'Sessions · jorch console';

interface Repo { dir: string; git(...args: string[]): string; commit(): void; plan(name: string, requires?: string): string }

const cleanups: (() => void)[] = [];
const t = { after: (cleanup: () => void) => cleanups.push(cleanup) };
// The last first: a folder that was renamed is put back before it is removed.
test.afterEach(() => cleanups.splice(0).reverse().forEach((cleanup) => cleanup()));
const repository = (): Repo => makeRepo(t);

const group = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
const heading = (page: Page, name: string) => group(page, name).getByRole('heading', { level: 2 });
const entries = (page: Page, name: string) => group(page, name).locator(':scope > ul > li');
const entry = (page: Page, name: string, text: string) => entries(page, name).filter({ hasText: text });
const names = (page: Page) => group(page, 'Queue').getByRole('heading', { level: 3 });
const slots = (page: Page) => group(page, 'Working').locator('.slots');
const config = (live: Live, text: string) => writeFileSync(join(live.registry.dir, 'config.json'), text);

async function show(page: Page, live: Live, write: (registry: any) => void, theme: 'dark' | 'light' = 'dark') {
  empty(live.registry);
  orchestrator(live.registry);
  write(live.registry);
  await open(page, `${live.url}/sessions`, theme);
}

/** A live run on a plan of its own, in the session of its number. */
function run(registry: any, id: number, session: object = {}) {
  addPlan(registry, id, `plan-${id}`);
  addSession(registry, `S${id}`, session);
  addRun(registry, `S${id}`, id);
}

/** A plan of the queue in `repo`, its file committed with its `requires`. */
function queue(registry: any, repo: Repo, id: number, name: string, requires = '') {
  addQueued(registry, id, name, { repo: repo.dir, revision: repo.plan(name, requires) });
}

test('D1: the first line under Working says the slots, with no run, more runs than slots, and any setting', async ({ page, live }) => {
  await show(page, live, () => {});
  await expect(slots(page)).toHaveText('Slots: 0 of 3');
  // Before the list of the runs.
  expect(await group(page, 'Working').evaluate((section) => section.querySelector('.head ~ *')!.className)).toBe('slots');
  run(live.registry, 2, { process: dead() });
  run(live.registry, 3, { state: 'reported' });
  run(live.registry, 4);
  addGate(live.registry, 'S4', { plan: 4 });
  run(live.registry, 5);
  const held = 'held by S2 (plan-2), S3 (plan-3), S4 (plan-4), S5 (plan-5)';
  await expect(slots(page)).toHaveText(`Slots: 4 of 3, ${held}`, { timeout: 10_000 });
  await expect(slots(page).getByRole('link')).toHaveCount(0);
  config(live, '{"slots":6}');
  await expect(slots(page)).toHaveText(`Slots: 4 of 6, ${held}`, { timeout: 10_000 });
  config(live, 'six');
  await expect(slots(page)).toHaveText(`Slots: 4 of unknown, ${held}`, { timeout: 10_000 });
});

test('D2: three live runs, one at work, one at a gate and one dead, each in its group, and all three hold a slot', async ({ page, live }) => {
  await show(page, live, (registry) => {
    run(registry, 2);
    run(registry, 3);
    addGate(registry, 'S3', { plan: 3 });
    run(registry, 4, { process: dead() });
    addReport(registry, 'S2', 'done', 'none');
  });
  const working = entry(page, 'Working', 'RUN-S2');
  for (const text of ['▶active', 'Plan: plan-2', /Task: ▶running/, /Last report: version 1\s*✓done/]) await expect(working).toContainText(text);
  const at = entry(page, 'At rest', 'RUN-S3');
  for (const text of ['◆waiting', 'Plan: plan-3']) await expect(at).toContainText(text);
  await expect(at).not.toContainText('Last report');
  await expect(entry(page, 'Stuck', 'RUN-S4')).toContainText('■Interrupted');
  await expect(entry(page, 'Working', 'RUN-S4')).toHaveCount(0);
  await expect(entry(page, 'At rest', 'RUN-S4')).toHaveCount(0);
  await expect(slots(page)).toHaveText('Slots: 3 of 3, held by S2 (plan-2), S3 (plan-3), S4 (plan-4)');
});

// Before schema 6, a folder that is not there makes a plan unreadable, and a new go may take `jorch start`.
test.describe('on schema 5', () => {
  test.use({ schema: 5 });

  test('D3: the queue, between At rest and Recently closed, in the order of the gos, with every field', async ({ page, live }) => {
    const repo = repository();
    await show(page, live, (registry) => {
      queue(registry, repo, 1, 'sowing');
      queue(registry, repo, 2, 'weeding', 'grafting, mulching');
      queue(registry, repo, 3, 'pruning');
      queue(registry, repo, 4, 'staking');
      addPlan(registry, 5, 'grafting', { repo: repo.dir, state: 'running' });
      repo.plan('pruning', 'sowing');
      repo.git('rm', '--quiet', 'docs/plans/staking.md');
      repo.commit();
      addQueued(registry, 6, 'liming', { repo: '/made/up/pear', revision: 'a1' });
    });
    await expect(page.locator('#content h2')).toHaveText([/^Waiting/, /^Stuck/, /^Working/, /^At rest/, 'Queue: 5', /^Recently closed/]);
    await expect(names(page)).toHaveText([/^sowing/, /^weeding/, /^pruning/, /^staking/, /^liming/]);
    const lines = async (name: string) => (await entry(page, 'Queue', `docs/plans/${name}.md`).locator('h3, p').allInnerTexts())
      .map((line) => line.replace(/\s+/g, ' ').replace(/Go given: \d.* ago\./, 'Go given.'));
    const fields = (name: string, pill: string, waits: string, ...more: string[]) =>
      [`${name} ${pill}`, `File: docs/plans/${name}.md`, `Repository: ${repo.dir}`, 'Go given.', waits, ...more];
    expect(await lines('sowing')).toEqual(fields('sowing', '↑ Can start', 'Waits for: nothing, it can start. Next: the orchestrator.'));
    expect(await lines('weeding')).toEqual(fields('weeding', '… Waits for a plan', 'Waits for: another plan. Next: nobody.',
      'Prerequisite grafting: ▶ running', 'Prerequisite mulching: no go asked'));
    expect(await lines('pruning')).toEqual(fields('pruning', '◆ Waits for you', 'Waits for: a new go, since its file has changed. Next: you.'));
    expect(await lines('staking')).toEqual(fields('staking', '◆ Waits for you', 'Waits for: a new go, since its file has changed. Next: you.',
      'What is wrong: there is no docs/plans/staking.md on dev, or no branch dev.'));
    await expect(entry(page, 'Queue', 'liming')).toContainText('◆Waits for you');
    await expect(entry(page, 'Queue', 'liming')).toContainText('Waits for: git, to read its file. Next: you.');
    await expect(entry(page, 'Queue', 'liming')).toContainText('What is wrong: git finds no repository that it can read at /made/up/pear.');
    await expect(group(page, 'Queue').getByRole('link')).toHaveCount(0);
  });
});

// Before schema 6, a folder that is not there makes a plan unreadable, and a new go may take `jorch start`.
test.describe('on schema 5', () => {
  test.use({ schema: 5 });

  test('D3: no free slot, then the setting that cannot be read', async ({ page, live }) => {
    const repo = repository();
    await show(page, live, (registry) => {
      config(live, '{"slots":1}');
      run(registry, 2);
      queue(registry, repo, 1, 'pruning');
    });
    const one = entry(page, 'Queue', 'pruning');
    await expect(one).toContainText('≡No free slot');
    await expect(one).toContainText('Waits for: a free slot. Next: nobody.');
    config(live, '{"slots":0}');
    await expect(one).toContainText('◆Waits for you', { timeout: 10_000 });
    await expect(one).toContainText('Waits for: the setting of the slots. Next: you.');
    const waits = entries(page, 'Waiting for you');
    await expect(waits).toHaveCount(1);
    for (const text of ['The setting of the slots cannot be read', `File: ${join(live.registry.dir, 'config.json')}`,
      'What is wrong: its "slots" is not a whole number above 0.', 'The orchestrator launches nothing until then.']) {
      await expect(waits).toContainText(text);
    }
    await expect(page).toHaveTitle(`(1) ${TITLE}`);
    await expect(page.getByRole('log').locator('p')).toHaveText(['Waiting for you: The setting of the slots cannot be read']);
  });
});

test('D3: an empty queue says so', async ({ page, live }) => {
  await show(page, live, () => {});
  await expect(heading(page, 'Queue')).toHaveText('Queue: 0');
  await expect(entries(page, 'Queue')).toHaveText('No plan waits in the queue.');
});

// Before schema 6, a folder that is not there makes a plan unreadable, and a new go may take `jorch start`.
test.describe('on schema 5', () => {
  test.use({ schema: 5 });

  test('D4: what only the human can start waits for you, with what to do, and is counted and announced once', async ({ page, live }) => {
    const [repo, pear] = [repository(), repository()];
    await show(page, live, (registry) => {
      queue(registry, repo, 1, 'pruning');
      queue(registry, repo, 2, 'sowing', 'weeding');
      addPlan(registry, 3, 'weeding', { repo: repo.dir, state: 'abandoned' });
      queue(registry, pear, 4, 'pruning');
    });
    const waits = entries(page, 'Waiting for you');
    await expect(waits).toHaveText([/Plan sowing/]);
    const said = page.getByRole('log').locator('p');
    await expect(said).toHaveCount(0);
    repo.plan('pruning', 'other');
    pear.plan('pruning', 'other');
    await expect(waits).toHaveCount(3, { timeout: 10_000 });
    await expect(page).toHaveTitle(`(3) ${TITLE}`);
    await expect(said).toHaveText([repo, pear].map(({ dir }) => `Waiting for you: Plan pruning of ${dir}: its file has changed`));

    const sowing = entry(page, 'Waiting for you', 'Plan sowing: a prerequisite is abandoned');
    for (const text of [`Repository: ${repo.dir}`, 'File: docs/plans/sowing.md', /Go given: \d.* ago\./,
      'Abandoned, so never to be done: weeding.', 'take it out of the requires of the plan on the trunk, by a commit of yours, then have a new go asked.',
      'have its go asked as it is, and answer “Not now”', 'You: the last orchestrator is on another repository.', 'and tell it: ask a new go for sowing.',
      'The answer “Not now” withdraws the go already given.']) await expect(sowing).toContainText(text);
    await expect(sowing).not.toContainText('jorch gate withdraw');
    for (const { dir } of [repo, pear]) {
      const one = entry(page, 'Waiting for you', `Repository: ${dir}`).filter({ hasText: 'its file has changed' });
      await expect(one).toContainText('and tell it: ask a new go for pruning.');
      await expect(one.locator('pre')).toHaveText(`jorch start ${dir} --permission-mode auto --replace`);
      await expect(one).not.toContainText('jorch gate withdraw');
    }

    const withdraw = 'If it is gone for good, withdraw the go with this command. Look on Plans first';
    pear.git('rm', '--quiet', 'docs/plans/pruning.md');
    pear.commit();
    const gone = entry(page, 'Waiting for you', `Repository: ${pear.dir}`);
    await expect(gone).toContainText('What is wrong: there is no docs/plans/pruning.md on dev, or no branch dev.', { timeout: 10_000 });
    for (const text of ['have the go asked with the new path of the file if it was moved, else put it back first', 'ask a new go', withdraw]) {
      await expect(gone).toContainText(text);
    }
    await expect(gone.locator('pre').filter({ hasText: 'withdraw' })).toHaveText('jorch gate withdraw pruning');
    renameSync(pear.dir, `${pear.dir}.away`);
    t.after(() => renameSync(`${pear.dir}.away`, pear.dir));
    await expect(gone).toContainText('Plan pruning: it cannot be read', { timeout: 10_000 });
    await expect(gone).toContainText(`What is wrong: git finds no repository that it can read at ${pear.dir}.`);
    await expect(gone).toContainText('You: end what stops the read.');
    await expect(gone).toContainText(withdraw);
    await expect(gone).not.toContainText('ask a new go');

    // The gate of a new go takes the place of the entry of the plan, then its answer, until it is judged.
    addGate(live.registry, 'S1', { plan: 2, type: 'go', subject: '', question: 'Go for sowing?' });
    await expect(sowing).toHaveCount(0);
    await expect(entry(page, 'Waiting for you', 'Go for sowing?')).toHaveCount(1);
    live.registry.exec(`UPDATE gate SET tool_use = 'call-1' WHERE state = 'asked'`);
    await expect(entry(page, 'Waiting for you', 'Go for sowing?')).toHaveCount(0);
    await expect(sowing).toHaveCount(0);
    await expect(entry(page, 'Queue', 'sowing')).toContainText('◆Waits for you');
    await expect(entry(page, 'Queue', 'sowing')).toContainText('Next: you.');
    await expect(waits).toHaveCount(2);
  });
});

test('D5: a queued plan says when the last slot-free names it, and that it can start also without an orchestrator', async ({ page, live }) => {
  const repo = repository();
  await show(page, live, (registry) => {
    queue(registry, repo, 2, 'sowing');
    queue(registry, repo, 12, 'pruning');
    registry.insert('notice', { recipient: 'S0', kind: 'slot-free', object: '1 2:prerequisite', text: 'made up', at: T });
  });
  const said = 'Named in the last slot-free notice, written:';
  await expect(entry(page, 'Queue', 'sowing')).toContainText(said);
  await expect(entry(page, 'Queue', 'pruning')).toContainText('Can start');
  await expect(entry(page, 'Queue', 'pruning')).not.toContainText(said);
  live.registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
  await expect(entry(page, 'Queue', 'pruning')).toContainText('Next: you: restart the orchestrator.', { timeout: 10_000 });
  await expect(entry(page, 'Queue', 'pruning')).toContainText('↑Can start');
});

test('D6: a change of the setting alone, and one of a plan file on the trunk alone, reach the page', async ({ page, live }) => {
  const repo = repository();
  await show(page, live, (registry) => queue(registry, repo, 1, 'pruning'));
  await page.evaluate(() => Object.assign(window, { kept: true }));
  config(live, '{"slots":7}');
  await expect(slots(page)).toHaveText('Slots: 0 of 7', { timeout: 10_000 });
  repo.plan('pruning', 'other');
  await expect(entry(page, 'Queue', 'pruning')).toContainText('its file has changed', { timeout: 10_000 });
  expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
});

/** A text of the entry `one` is selected; `change` comes in one message, and the text stays selected. */
async function selected(page: Page, live: Live, one: ReturnType<typeof entry>, line: string, change: () => void, seen: () => Promise<void>) {
  await one.getByText(line).evaluate((node) => getSelection()!.selectAllChildren(node));
  const selection = () => page.evaluate(() => String(getSelection()));
  expect(await selection()).toContain(line);
  live.server().kill('SIGSTOP');
  change();
  live.server().kill('SIGCONT');
  await seen();
  expect(await selection()).toContain(line);
}

test('D9: of two queued plans, a selected text of the second stays when the first gets a new go and goes after it', async ({ page, live }) => {
  const repo = repository();
  await show(page, live, (registry) => {
    queue(registry, repo, 1, 'pruning');
    queue(registry, repo, 2, 'sowing');
  });
  await selected(page, live, entry(page, 'Queue', 'sowing'), 'docs/plans/sowing.md', () => addGo(live.registry, 1, T + 100),
    () => expect(names(page)).toHaveText([/^sowing/, /^pruning/]));
});

test('D9: the same for the two entries of two plans in Waiting for you', async ({ page, live }) => {
  const repo = repository();
  await show(page, live, (registry) => {
    queue(registry, repo, 1, 'pruning');
    queue(registry, repo, 2, 'sowing');
    repo.plan('pruning', 'other');
    repo.plan('sowing', 'other');
  });
  await selected(page, live, entry(page, 'Waiting for you', 'Plan sowing'), 'docs/plans/sowing.md', () => addGo(live.registry, 1, T + 100),
    () => expect(entries(page, 'Waiting for you')).toContainText(['Plan sowing', 'Plan pruning']));
});

test('D9: an update moves neither the focus, the scroll nor a selected text in the queue', async ({ page, live }) => {
  await page.setViewportSize({ width: 800, height: 500 });
  const repo = repository();
  await show(page, live, (registry) => {
    run(registry, 2);
    queue(registry, repo, 1, 'pruning');
    queue(registry, repo, 3, 'sowing');
  });
  const link = group(page, 'Working').getByRole('link', { name: 'S2 RUN-S2' });
  await link.focus();
  const line = entry(page, 'Queue', 'sowing').getByText('docs/plans/sowing.md');
  await line.scrollIntoViewIfNeeded();
  await line.evaluate((node) => getSelection()!.selectAllChildren(node));
  // Where the reader sees the selected line: the browser may follow what moves above it.
  const state = async () => [
    ...await page.evaluate(() => [document.activeElement?.textContent, String(getSelection())]),
    await line.evaluate((node) => Math.round(node.getBoundingClientRect().top)),
  ];
  const before = await state();
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(0);
  addPlan(live.registry, 4, 'weeding', { repo: repo.dir, state: 'no go' });
  addGo(live.registry, 1, T + 200);
  config(live, '{"slots":1}');
  await expect(entry(page, 'Queue', 'sowing')).toContainText('No free slot', { timeout: 10_000 });
  await expect(names(page)).toHaveText([/^sowing/, /^pruning/]);
  expect(await state()).toEqual(before);
});

const HTML = '<img src=x onerror="window.run=1"><b>bold</b>';

test('D9: a name, a path and a prerequisite that hold HTML stay text', async ({ page, live }) => {
  const repo = repository();
  await show(page, live, (registry) => {
    queue(registry, repo, 1, 'pruning', HTML);
    addPlan(registry, 2, HTML, { repo: repo.dir, state: 'abandoned' });
    addQueued(registry, 3, `${HTML}3`, { repo: `/made/up/${HTML}`, revision: 'a1', path: HTML });
  });
  await expect(entry(page, 'Queue', 'pruning')).toContainText(`Prerequisite ${HTML}: ✕abandoned`);
  await expect(entry(page, 'Waiting for you', 'Plan pruning')).toContainText(`Abandoned, so never to be done: ${HTML}.`);
  const third = entry(page, 'Queue', `${HTML}3`);
  await expect(third.getByText(HTML, { exact: true })).toBeVisible();
  await expect(third).toContainText(`Repository: /made/up/${HTML}`);
  await expect(page.locator('#content').locator('img, b')).toHaveCount(0);
});

for (const theme of THEMES) {
  for (const size of SIZES) {
    test(`D9: ${theme} at ${size.width}, every group and every wait filled: axe finds nothing, nothing scrolls sideways`, async ({ page, live }) => {
      await page.setViewportSize(size);
      const long = 'graft'.repeat(30);
      const repo = repository();
      await show(page, live, (registry) => {
        run(registry, 2);
        run(registry, 3, { process: dead() });
        registry.exec("UPDATE plan SET state = 'no go' WHERE id = 3");
        run(registry, 4);
        addGate(registry, 'S4', { plan: 4 });
        run(registry, 5);
        close(registry, 'S5', T);
        config(live, `{"slots":1}`);
        queue(registry, repo, 11, long);
        queue(registry, repo, 12, 'sowing', `${long}, abandoned`);
        addPlan(registry, 13, 'abandoned', { repo: repo.dir, state: 'abandoned' });
        queue(registry, repo, 14, 'weeding', long);
        queue(registry, repo, 15, 'staking');
        repo.plan('staking', 'other');
        addQueued(registry, 16, 'liming', { repo: `${temporary(t)}/${long}`, revision: 'a1' });
      }, theme);
      await expect(entries(page, 'Queue')).toHaveCount(5);
      for (const name of ['Waiting for you', 'Stuck', 'Working', 'At rest', 'Recently closed']) await expect(heading(page, name)).not.toContainText(/: (0|unknown)$/);
      const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations
        .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
      expect(violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
      const clipped = await page.locator('#content li.panel').evaluateAll((panels) => panels.flatMap((panel) =>
        [...panel.querySelectorAll('*')].filter((node) => node.getBoundingClientRect().right > panel.getBoundingClientRect().right)
          .map((node) => node.textContent)));
      expect(clipped).toEqual([]);
    });
  }
}

/** The midnight that begins the day, `days` from now. */
function midnight(days: number) {
  const day = new Date();
  return new Date(day.getFullYear(), day.getMonth(), day.getDate() + days).getTime();
}

/**
 * A test that compares the quota with the day waits for midnight when the day ends within 30 s, the longest it may last: the
 * day it writes is then still the day the server reads.
 */
async function clearOfMidnight() {
  const left = midnight(1) - Date.now();
  if (left > 30_000) return;
  test.slow();
  await new Promise((done) => setTimeout(done, left + 100));
}

/** `usage.json` as jorch writes it, apart then renamed: a week that began today with 20% used and ends in four days. */
function usage(live: Live, used: number, week: object = {}, five?: object) {
  const seven = { at: Date.now(), used, resets: midnight(4), start: { at: midnight(0), used: 20 }, ...week };
  const file = join(live.registry.dir, 'usage.json');
  writeFileSync(`${file}.new`, JSON.stringify({ seven_day: seven, five_hour: five }));
  renameSync(`${file}.new`, file);
}
// Of that week, on the clock of this machine: a day of it may have 23 or 25 hours.
const share = () => `${Math.round(20 + (80 * (midnight(1) - midnight(0))) / (midnight(4) - midnight(0)))}%`;

const quota = (page: Page) => group(page, 'Working').locator('.quota');

/** A question of jorch about the ceiling of today, decided now. */
function decided(live: Live, decision: 'over' | 'wait') {
  const day = new Date();
  const target = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
  addGate(live.registry, 'S1', {
    target, subject: 'usage', options: '[["Launch until midnight","over",""],["Wait until tomorrow","wait",""]]',
    state: 'decided', answer: 'made up', decision, decided_at: Date.now(),
  });
}

test('D1, D2, D3: the quota under the slots follows its file alone, then a held plan says who it waits for', async ({ page, live }) => {
  await clearOfMidnight();
  const repo = repository();
  await show(page, live, (registry) => queue(registry, repo, 1, 'pruning'));
  await expect(quota(page)).toHaveText([
    'Claude quota: not read yet. It comes after the first turn of a session started or resumed since the update', "Today's ceiling: unknown",
  ]);
  usage(live, 30, {}, { at: Date.now(), used: 7, resets: Date.now() + 3_600_000 });
  await expect(quota(page)).toHaveText([
    /^Claude quota, read at .+: 30% of the week used, 10 points of it today; reset .+$/, `Today's ceiling: ${share()}`,
    /^5 hours: 7% used; reset .+$/,
  ], { timeout: 10_000 });
  const one = entry(page, 'Queue', 'pruning');
  await expect(one).toContainText('↑Can start');

  usage(live, 90);
  await expect(quota(page).nth(1)).toHaveText(`Today's ceiling: ${share()}, passed: the orchestrator asks you before a launch`, { timeout: 10_000 });
  await expect(one).toContainText('◆Waits for you');
  await expect(one).toContainText('Waits for: your go-ahead, since the ceiling of the day is passed. Next: you.');
  // Beside the entry of the made-up folder of the orchestrator.
  const wait = entry(page, 'Waiting for you', 'The ceiling of the day');
  await expect(wait).toHaveCount(1);
  for (const text of ['The ceiling of the day is passed', 'Waiting for it: pruning. What runs goes on.',
    'You: write to the orchestrator, S1 MAIN, in its window: it then asks you whether to launch.']) await expect(wait).toContainText(text);
  await expect(wait.locator('pre')).toHaveText('jorch show S1');
  await expect(page.getByRole('log').locator('p')).toHaveText(['Waiting for you: The ceiling of the day is passed']);

  decided(live, 'wait');
  await expect(one).toContainText('◷Waits for tomorrow', { timeout: 10_000 });
  await expect(one).toContainText(/Waits for: tomorrow, as you said to wait \(G\d+\)\. Nothing is asked of you\./);
  await expect(wait).toHaveCount(0);
  await expect(quota(page).nth(1)).toContainText(/passed; you said to wait until tomorrow \(G\d+\)$/);
  await expect(group(page, 'Stuck').getByRole('listitem')).toHaveText('Nothing is stuck.');
});

test('D4: a reset that passes reaches the page with nothing written, and so does a file that cannot be read', async ({ page, live }) => {
  usage(live, 30, { resets: Date.now() + 8000 });
  await show(page, live, () => {});
  await expect(quota(page).first()).toContainText('30% of the week used');
  await expect(quota(page).first()).toContainText(/the week was reset at .+, and nothing of it was read since$/, { timeout: 20_000 });
  writeFileSync(join(live.registry.dir, 'usage.json'), 'half');
  await expect(quota(page).first()).toHaveText('Claude quota: unknown: usage.json is not JSON', { timeout: 10_000 });
  await expect(heading(page, 'Queue')).toHaveText('Queue: 0');
});

for (const size of SIZES) {
  test(`D5: at ${size.width}, the quota and a held plan: axe finds nothing, nothing scrolls sideways`, async ({ page, live }) => {
    await clearOfMidnight();
    await page.setViewportSize(size);
    const repo = repository();
    await show(page, live, (registry) => {
      usage(live, 90, {}, { at: Date.now(), used: 7, resets: Date.now() + 3_600_000 });
      queue(registry, repo, 1, 'graft'.repeat(30));
    });
    await expect(quota(page)).toHaveCount(3);
    await expect(entries(page, 'Waiting for you')).toContainText(['The ceiling of the day is passed']);
    const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations.map(({ id }) => id);
    expect(violations).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
  });
}
