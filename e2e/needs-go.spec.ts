// Judges of the runs that need a new go of their plan, and of how a new go is asked, on made-up registries and git repositories.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Page, expect } from '@playwright/test';
import {
  KEY_FILE, REPO, addPlan, addQueued, addReport, addRun, addSession, dead, empty, liveRun, makeRepo, orchestrator,
} from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { open } from './support/site';

const cleanups: (() => void)[] = [];
const t = { after: (cleanup: () => void) => cleanups.push(cleanup) };
test.afterEach(() => cleanups.splice(0).reverse().forEach((cleanup) => cleanup()));

const group = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
const entries = (page: Page, name: string) => group(page, name).locator(':scope > ul > li');
const entry = (page: Page, name: string, text: string) => entries(page, name).filter({ hasText: text });

async function show(page: Page, live: Live, write: (registry: any) => void) {
  empty(live.registry);
  write(live.registry);
  await open(page, `${live.url}/sessions`, 'dark');
}

/** The run of `pruning`, in S2, has reported blocked and its go is withdrawn. */
function withdraw(registry: any) {
  registry.exec(`UPDATE session SET state = 'reported' WHERE address = 'S2'`);
  registry.exec("UPDATE plan SET state = 'no go' WHERE name = 'pruning'");
  addReport(registry, 'S2', 'blocked');
}

test('D1: a run that needs a new go waits for you, with both ways out, and is counted and announced once', async ({ page, live }) => {
  await show(page, live, (registry) => liveRun(registry));
  await expect(entries(page, 'Waiting for you')).toHaveText('Nothing waits for you.');
  withdraw(live.registry);
  const waits = entries(page, 'Waiting for you');
  await expect(waits).toHaveText([/Plan pruning: its run needs a new go/], { timeout: 10_000 });
  for (const text of [`Repository: ${REPO}`, 'Session: S2 RUN-S2', 'Nothing of this run goes on without a new go of its plan, and it keeps its slot.',
    'You: tell the orchestrator, S1 MAIN, in its window: ask a new go for pruning.',
    'this command closes the session and frees the slot, and the branch is kept.',
    'what is left when jorch refuses the new go because the file of the plan has changed since the run started.']) {
    await expect(waits).toContainText(text);
  }
  await expect(waits.getByRole('link', { name: 'S2 RUN-S2' })).toHaveAttribute('href', '/sessions/S2');
  await expect(waits.locator('pre')).toHaveText(['jorch abandon S2']);
  await expect(entries(page, 'Stuck')).toContainText('Next: you: its plan needs a new go');
  await expect(page).toHaveTitle('(1) Sessions · jorch console');
  const said = page.getByRole('log').locator('p');
  await expect(said).toHaveText(['Waiting for you: S2 RUN-S2: the plan pruning needs a new go']);
  await said.evaluate((node) => Object.assign(node, { kept: true }));
  // What the entry says changes, and it stays the same entry: not said again.
  live.registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
  await expect(entry(page, 'Waiting for you', 'needs a new go')).toContainText('once the orchestrator is back', { timeout: 10_000 });
  // The other line is that of the orchestrator, which is new.
  await expect(said).toHaveCount(2);
  const own = said.filter({ hasText: 'needs a new go' });
  await expect(own).toHaveCount(1);
  expect(await own.evaluate((node) => (node as unknown as { kept?: boolean }).kept)).toBe(true);
});

// Before schema 6, a new go is asked by an orchestrator of the repository of the plan alone, and the made-up folder is no matter.
test.describe('on schema 5', () => {
  test.use({ schema: 5 });

  test('D3: in the entry of a run and in that of a plan, the three ways to have a new go asked', async ({ page, live }) => {
    const repo = makeRepo(t);
    await show(page, live, (registry) => {
      orchestrator(registry, { repo: repo.dir, key_file: KEY_FILE });
      addQueued(registry, 1, 'sowing', { repo: repo.dir, revision: repo.plan('sowing') });
      repo.plan('sowing', 'other');
      addPlan(registry, 2, 'pruning', { repo: repo.dir, state: 'no go' });
      addSession(registry, 'S2', { process: dead() });
      addRun(registry, 'S2', 2);
    });
    const both = [['needs a new go', 'pruning'], ['its file has changed', 'sowing']].map(([text, plan]) =>
      ({ plan, one: entry(page, 'Waiting for you', `Plan ${plan}`).filter({ hasText: text }) }));
    const command = `jorch start ${repo.dir} --permission-mode auto --api-key-file <the same key file> --replace`;
    for (const { plan, one } of both) {
      await expect(one).toContainText(`You: tell the orchestrator, S1 MAIN, in its window: ask a new go for ${plan}.`);
      await expect(one).not.toContainText('jorch start');
      await expect(one).not.toContainText('API key');
    }
    live.registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
    for (const { plan, one } of both) {
      await expect(one).toContainText(`You: once the orchestrator is back, tell it, in its window: ask a new go for ${plan}.`, { timeout: 10_000 });
      await expect(one).not.toContainText('jorch start');
      await expect(one).not.toContainText('API key');
    }
    live.registry.exec(`UPDATE session SET repo = '/made/up/pear' WHERE address = 'S1'`);
    for (const { plan, one } of both) {
      await expect(one).toContainText('You: the last orchestrator is on another repository. Start one on this one, with this command, which closes the '
        + `other one, and tell it: ask a new go for ${plan}.`, { timeout: 10_000 });
      await expect(one).toContainText('The API key of the orchestrator S1 pays for the new sessions.');
      await expect(one.locator('pre').filter({ hasText: 'jorch start' })).toHaveText(command);
    }
    await expect(page.locator('#content')).not.toContainText(KEY_FILE);
  });
});

// Before schema 6, a new go is asked by an orchestrator of the repository of the plan alone, and the made-up folder is no matter.
test.describe('on schema 5', () => {
  test.use({ schema: 5 });

  test('D4: a slot that only you can free: the queue says you, keeps the sign of no free slot, and the plan has no entry', async ({ page, live }) => {
    const repo = makeRepo(t);
    await show(page, live, (registry) => {
      writeFileSync(join(live.registry.dir, 'config.json'), '{"slots":1}');
      liveRun(registry);
      withdraw(registry);
      addQueued(registry, 2, 'sowing', { repo: repo.dir, revision: repo.plan('sowing') });
    });
    const queued = entry(page, 'Queue', 'sowing');
    await expect(queued).toContainText('≡No free slot');
    await expect(queued).toContainText('Waits for: a free slot. Next: you.');
    await expect(entries(page, 'Waiting for you')).toHaveText([/Plan pruning: its run needs a new go/]);
  });
});
