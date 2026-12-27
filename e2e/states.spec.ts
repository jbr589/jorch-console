// Judges of what the pages say of a run without its go, of a plan whose run is stuck, of a gate that has its answer and of a
// session opened again after its run, on made-up registries.
import { Page, expect } from '@playwright/test';
import {
  DECIDED, T, addGate, addIntegration, addReport, dead, empty, failedTwice, liveRun,
} from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { open } from './support/site';

const SENTENCE = 'Nothing of this run goes on without a new go of its plan.';
const ANSWERED = 'Its question has your answer, which jorch has not counted yet.';
const UNANSWERABLE = 'Its question cannot be answered until it is resumed.';

const group = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
const entry = (page: Page, name: string, text: string) => group(page, name).locator(':scope > ul > li').filter({ hasText: text });
const line = (page: Page, name: string) => entry(page, name, 'S2 RUN-S2').locator('p').filter({ hasText: /^Plan:/ });
const header = (page: Page) => page.locator('#content .panel').first();
const planState = (page: Page) => header(page).locator('dl > div').filter({ hasText: 'Plan state' }).locator('dd');

async function show(page: Page, live: Live, path: string, write: (registry: any) => void) {
  empty(live.registry);
  write(live.registry);
  await open(page, `${live.url}${path}`, 'dark');
}

test('D1: the page of a live run whose plan is no go says so, and no longer asks for a go once you have decided', async ({ page, live }) => {
  await show(page, live, '/sessions/S2', (registry) => liveRun(registry));
  await expect(planState(page)).toHaveCount(0);
  await expect(header(page)).not.toContainText(SENTENCE);
  live.registry.exec("UPDATE plan SET state = 'no go'");
  await expect(planState(page)).toHaveText('⊘no go', { timeout: 10_000 });
  await expect(header(page).getByText(SENTENCE, { exact: true })).toBeVisible();
  addGate(live.registry, 'S2', { plan: 1, ...DECIDED });
  await expect(header(page)).not.toContainText(SENTENCE, { timeout: 10_000 });
  await expect(planState(page)).toHaveText('⊘no go');
  live.registry.exec('UPDATE run SET live = 0');
  await expect(planState(page)).toHaveCount(0, { timeout: 10_000 });
});

test('D1: in Working and At rest, the line of a plan that is no go has its pill', async ({ page, live }) => {
  await show(page, live, '/sessions', (registry) => liveRun(registry));
  await expect(line(page, 'Working')).toHaveText('Plan: pruning');
  live.registry.exec("UPDATE plan SET state = 'no go'");
  await expect(line(page, 'Working')).toHaveText(/^Plan: pruning\s+⊘no go$/, { timeout: 10_000 });
  live.registry.exec("UPDATE session SET turn = 0 WHERE address = 'S2'");
  await expect(line(page, 'At rest')).toHaveText(/^Plan: pruning\s+⊘no go$/, { timeout: 10_000 });
});

for (const width of [360, 820]) {
  test(`D2: on Plans, the cause of a stuck run follows the state of its plan, and nothing is wider than ${width}`, async ({ page, live }) => {
    await page.setViewportSize({ width, height: 900 });
    await show(page, live, '/plans', (registry) => failedTwice(registry));
    const state = page.locator('#content li p').filter({ hasText: /^State:/ });
    const fits = () => page.evaluate(() => [...document.querySelectorAll('#content li, #content li [data-state-pill]')]
      .every((one) => one.getBoundingClientRect().right <= document.documentElement.clientWidth)
      && document.documentElement.scrollWidth <= document.documentElement.clientWidth);
    await expect(state.locator('[data-state-pill]')).toHaveText(['▶running', '!!Failed twice']);
    await expect(state.locator('[data-state-pill]').nth(1)).toHaveAttribute('data-tone', 'failed');
    expect(await fits()).toBe(true);
    addGate(live.registry, 'S2', { plan: 1, ...DECIDED });
    await expect(state.locator('[data-state-pill]')).toHaveText(['▶running', '⇢Decision to apply'], { timeout: 10_000 });
    expect(await fits()).toBe(true);
    live.registry.exec('UPDATE run SET live = 0');
    await expect(state.locator('[data-state-pill]')).toHaveText(['▶running'], { timeout: 10_000 });
  });
}

test('D3: in Stuck, a question with your answer is not said to wait for a resume, unlike one without', async ({ page, live }) => {
  await show(page, live, '/sessions', (registry) => {
    liveRun(registry, { session: { process: dead() } });
    addGate(registry, 'S2', { plan: 1, answer: 'Whip', tool_use: 'call-1', decided_at: T + 10 });
  });
  const stuck = entry(page, 'Stuck', 'S2 RUN-S2');
  await expect(stuck.getByText(ANSWERED, { exact: true })).toBeVisible();
  await expect(stuck).not.toContainText(UNANSWERABLE);
  addGate(live.registry, 'S2', { plan: 1, subject: 'row' });
  await expect(stuck.getByText(UNANSWERABLE, { exact: true })).toBeVisible({ timeout: 10_000 });
  await expect(stuck).not.toContainText(ANSWERED);
});

test('D5: a session opened again after its run was over says so, with its link and nothing of its former work', async ({ page, live }) => {
  await show(page, live, '/sessions', (registry) => {
    liveRun(registry, { plan: { state: 'done' }, run: { task: 'done', live: 0 } });
    addIntegration(registry, 'S2', 'integrated');
    addReport(registry, 'S2', 'done', 'none', { stale: 1 });
    addGate(registry, 'S2', { subject: 'row', question: 'Which row first?' });
  });
  const asks = entry(page, 'Waiting for you', 'Which row first?');
  await expect(asks.getByRole('link', { name: 'S2 RUN-S2' })).toHaveAttribute('href', '/sessions/S2');
  const over = async (name: string) => {
    const card = entry(page, name, 'S2 RUN-S2');
    await expect(line(page, name)).toHaveText('Plan: pruning, its run is over', { timeout: 10_000 });
    for (const text of ['Task:', 'Integration:', 'Last report']) await expect(card).not.toContainText(text);
    await expect(card.getByRole('link', { name: 'S2 RUN-S2' })).toHaveAttribute('href', '/sessions/S2');
  };
  await over('At rest');
  live.registry.exec("UPDATE gate SET state = 'lapsed'");
  await over('Working');
  live.registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S2'`);
  await expect(entry(page, 'Stuck', 'S2 RUN-S2')).toContainText('Plan: pruning, its run is over. Last sign of life:', { timeout: 10_000 });
});
