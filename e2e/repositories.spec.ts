// Several repositories under one orchestrator (schema 6): what the pages say of each, and that with one they say what they
// said on schema 5. The registries are made up, and so are the repositories, which are true ones.
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { Page, expect } from '@playwright/test';
import {
  T, addGate, addGo, addNotice, addPlan, addQueued, empty, follow, makeRepo, orchestrator, upgrade,
} from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { open } from './support/site';

const cleanups: (() => void)[] = [];
const t = { after: (cleanup: () => void) => cleanups.push(cleanup) };
test.afterEach(() => cleanups.splice(0).forEach((one) => one()));

const group = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
const entries = (page: Page, name: string) => group(page, name).locator(':scope > ul > li');
const entry = (page: Page, name: string, text: string) => entries(page, name).filter({ hasText: text });
const content = (page: Page) => page.locator('#content');

/** A true repository with the plans `pruning` and `sowing` and the idea `pears` on its trunk. */
function trueRepo() {
  const repo = makeRepo(t);
  repo.idea('pears', { title: 'Pears', body: 'Not yet ripe.\n' });
  const plans = { pruning: repo.plan('pruning'), sowing: repo.plan('sowing') };
  const root = repo.git('rev-list', '--first-parent', '--max-parents=0', 'refs/heads/dev');
  return { ...repo, plans, root };
}

/** `web` and the repository of `label`, with their rows, the orchestrator in that of `web`, and nothing else. */
function both(live: Live, label = 'api') {
  const [web, api] = [trueRepo(), trueRepo()];
  empty(live.registry);
  live.registry.exec("INSERT INTO meta (id, schema, tool) SELECT 'meta', 10, 'test' WHERE NOT EXISTS (SELECT 1 FROM meta)");
  for (const [repo, name] of [[web, 'web'], [api, label]] as const) {
    live.registry.exec(`INSERT INTO repo (path, trunk, label, root) VALUES ('${repo.dir}', 'dev', '${name}', '${repo.root}')`);
  }
  orchestrator({ ...live.registry, insert: (table: string, row: object) => table === 'repo' || insert(live, table, row) });
  live.registry.exec(`UPDATE session SET repo = '${web.dir}'`);
  return { web, api };
}

function insert(live: Live, table: string, row: object) {
  const value = (one: unknown) => (one === null ? 'NULL' : typeof one === 'number' ? `${one}` : `'${`${one}`.replaceAll("'", "''")}'`);
  live.registry.exec(`INSERT INTO ${table} (${Object.keys(row).join()}) VALUES (${Object.values(row).map(value).join()})`);
}

/** The made-up registry of the fixture, written as the situations are. */
const writer = (live: Live) => ({ ...live.registry, insert: (table: string, row: object) => insert(live, table, row) });

test.describe('with one repository', () => {
  test.use({ schema: 5 });

  test('D1: the pages of Sessions, Plans, Ideas and a run say the same on schema 5 and once upgraded to 10', async ({ page, live }) => {
    const repo = trueRepo();
    follow(live.registry, repo);
    const registry = writer(live);
    live.registry.exec(`UPDATE plan SET revision = '${repo.plans.pruning}'; UPDATE run SET revision = '${repo.plans.pruning}'`);
    addQueued(registry, 2, 'sowing', { repo: repo.dir, revision: repo.plans.sowing });
    addGate(registry, 'S2', { plan: 1 });
    const texts = async () => {
      const read: string[] = [];
      for (const [path, shown] of [
        ['/sessions', 'Waiting for you: 1'], ['/plans', 'sowing'], ['/ideas', 'Pears'], ['/sessions/S2', 'Closure'],
      ]) {
        await open(page, `${live.url}${path}`, 'dark');
        await expect(content(page)).toContainText(shown);
        read.push((await content(page).innerText()).replace(/Last read: .*/, '').replace(/\d+ (s|min|h|d)\b[^.\n]*ago/g, 'some time ago'));
        if (path === '/ideas') read.push(String(await page.getByRole('checkbox').count()));
      }
      return read;
    };
    const fifth = await texts();
    upgrade(live.registry, 5);
    live.registry.exec(`UPDATE repo SET label = 'orchard', root = '${repo.root}'`);
    expect(await texts()).toEqual(fifth);
    expect(fifth[2]).not.toContain('orchard');
  });
});

test('D7: the entry of a repository and the one of a plan that jorch refuses are announced once each', async ({ page, live }) => {
  const { web, api } = both(live);
  const registry = writer(live);
  addQueued(registry, 1, 'pruning', { repo: web.dir, revision: web.plans.pruning });
  addQueued(registry, 2, 'pruning', { repo: api.dir, revision: api.plans.pruning });
  addNotice(registry, 'S0', 'slot-free', '1 2');
  await open(page, `${live.url}/sessions`, 'dark');
  await expect(entries(page, 'Waiting for you')).toHaveText('Nothing waits for you.');
  api.git('branch', '--quiet', '--move', 'main');
  live.registry.exec("UPDATE notice SET object = '1:plan-tier 2'");
  const waits = entries(page, 'Waiting for you');
  await expect(waits).toHaveCount(2, { timeout: 10_000 });

  const repository = waits.first();
  await expect(repository.locator('h3')).toHaveText('jorch cannot work in the repository api');
  await expect(repository).toContainText('What is wrong: it has no branch dev.');
  await expect(repository).toContainText('You: put the branch back, or give another one with this command.');
  await expect(repository.locator('pre')).toHaveText(`jorch repo add ${api.dir} --trunk <its branch>`);

  const refused = waits.last();
  await expect(refused.locator('h3')).toHaveText('Plan web:pruning: jorch refuses to start it');
  await expect(refused).toContainText(`Repository: web: ${web.dir}`);
  await expect(refused).toContainText('What is wrong: the level that it asks has no model in the policy of jorch.');
  await expect(refused).toContainText('You: give this tier a model in setup/model-policy.toml of jorch');
  await expect(refused).toContainText('ask a new go for web:pruning.');
  for (const text of ['with the new path of the file', 'gone for good', 'jorch gate withdraw']) {
    await expect(refused).not.toContainText(text);
  }

  // Both plans of the queue say in words that they wait for the human, and for what.
  const queued = entry(page, 'Queue', 'api:pruning');
  await expect(queued.locator('h3')).toHaveText(/^api:pruning ◆Waits for you$/);
  await expect(queued).toContainText('Waits for: its repository. Next: you.');
  await expect(entry(page, 'Queue', 'web:pruning')).toContainText('Waits for: jorch, which refuses to start it. Next: you.');

  const said = page.getByRole('log').locator('p');
  const announced = ['Waiting for you: jorch cannot work in the repository api',
    `Waiting for you: Plan web:pruning of web: ${web.dir}: jorch refuses to start it`];
  await expect(said).toHaveText(announced);
  // Another read of the same says nothing more.
  addNotice(registry, 'S0', 'report', 'S1');
  await expect(entry(page, 'Working', 'MAIN')).toContainText('Inbox, to handle: 2', { timeout: 10_000 });
  await expect(said).toHaveText(announced);
});

test('D7: two plans of one name on Sessions and Plans, and a go without a plan says its repository', async ({ page, live }) => {
  const { web, api } = both(live);
  const registry = writer(live);
  for (const [id, repo] of [[1, web], [2, api]] as const) addQueued(registry, id, 'pruning', { repo: repo.dir, revision: 'a1b2c3' });
  addGate(registry, 'S1', { type: 'go', target: 'ladder', subject: '', question: 'A go for a talk?', repo: api.dir });
  await open(page, `${live.url}/sessions`, 'dark');
  await expect(entry(page, 'Waiting for you', 'G3.')).toContainText(`Repository: api: ${api.dir}`);
  await expect(group(page, 'Queue').getByRole('heading', { level: 3 })).toHaveText([/^web:pruning/, /^api:pruning/]);
  await expect(entry(page, 'Waiting for you', 'Plan web:pruning: its file has changed')).toContainText('ask a new go for web:pruning.');

  // A file that is gone: `jorch gate withdraw` with the full name is exact.
  web.git('rm', '--quiet', 'docs/plans/pruning.md');
  web.commit();
  const gone = entry(page, 'Waiting for you', 'Plan web:pruning');
  await expect(gone).toContainText('If it is gone for good, withdraw the go with this command.', { timeout: 10_000 });
  await expect(gone.locator('pre').filter({ hasText: 'withdraw' })).toHaveText('jorch gate withdraw web:pruning');
  await expect(gone).not.toContainText('Look on Plans first');

  await open(page, `${live.url}/plans`, 'dark');
  await expect(content(page).getByRole('heading', { level: 2 })).toHaveText(['web:pruning', 'api:pruning']);
  await expect(content(page)).toContainText(`Repository: api: ${api.dir}`);
});

test('D7: nothing overflows at 360 px with a short name of 30 letters', async ({ page, live }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const label = 'orchardofthefarsideofthevalley'; // 30 letters, with nowhere to break it
  const { web, api } = both(live, label);
  const registry = writer(live);
  addQueued(registry, 1, 'pruning', { repo: api.dir, revision: 'a1b2c3' });
  addPlan(registry, 2, 'sowing', { repo: web.dir });
  addGo(registry, 2, T);
  addNotice(registry, 'S0', 'slot-free', '1:not-trusted');
  addPlan(registry, 3, 'liming', { repo: api.dir, state: 'done' });
  for (const [path, shown] of [['/sessions', `jorch cannot work in the repository ${label}`], ['/plans', `${label}:liming`],
    ['/ideas', `${label}: `]]) {
    await open(page, `${live.url}${path}`, 'dark');
    await expect(content(page)).toContainText(shown);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(360);
    // A panel clips what goes past it: a text cut there would not scroll the page.
    const cut = await content(page).locator('li.panel, section').locator('h2, h3, p, pre').evaluateAll((all) =>
      all.filter((one) => one.scrollWidth > one.clientWidth).map((one) => one.textContent));
    expect(cut, path).toEqual([]);
  }
});

test('D6: on Ideas two repositories have boxes, each line names its own, and a taken one says so', async ({ page, live }) => {
  const { web, api } = both(live);
  await open(page, `${live.url}/ideas`, 'dark');
  const of = (name: string) => content(page).getByRole('region', { name, exact: true });
  const [first, second] = [of(`web: ${web.dir}`), of(`api: ${api.dir}`)];
  await expect(first.getByRole('heading', { level: 2 })).toHaveText(`web: ${web.dir}: 1 open`);
  await expect(second.getByRole('checkbox')).toHaveCount(1);
  await expect(content(page)).not.toContainText('acts on');
  // The same name in both: the line is that of the group where it is ticked.
  await second.getByRole('checkbox').check();
  // The lines are at the bottom of the window, outside the groups: any `pre` of the page is one.
  const lines = content(page).locator('pre');
  await expect(lines).toHaveText(['jorch idea --drop --repo api pears']);
  await expect(lines.filter({ hasText: '--repo web' })).toHaveCount(0);

  live.registry.exec(`UPDATE repo SET path = '${web.dir}//(web)' WHERE label = 'web'`);
  addNotice(writer(live), 'S0', 'report', 'S1');
  const taken = of(`web: gone from ${web.dir}`);
  await expect(taken).toContainText(`What is wrong: it is gone from ${web.dir}, where another repository stands.`, { timeout: 10_000 });
  await expect(taken.locator('li')).toHaveCount(0);
  await expect(second.locator('li')).toHaveCount(1);

  // With no idea, the command to capture one names the repository.
  rmSync(join(api.dir, 'docs/ideas'), { recursive: true });
  api.commit();
  addNotice(writer(live), 'S0', 'report', 'S1');
  await expect(second.locator('pre')).toHaveText(['jorch idea --repo api "<title>"'], { timeout: 10_000 });
  await expect(second).toContainText('No idea yet.');
});

test('D6: a tick on Ideas survives a read, and does not pass to the repository that takes its path', async ({ page, live }) => {
  empty(live.registry);
  live.registry.exec("INSERT INTO meta (id, schema, tool) SELECT 'meta', 10, 'test' WHERE NOT EXISTS (SELECT 1 FROM meta)");
  const web = trueRepo();
  const add = (label: string) => `INSERT INTO repo (path, trunk, label, root) VALUES ('${web.dir}', 'dev', '${label}', '${web.root}')`;
  const read = () => addNotice(writer(live), 'S0', 'report', 'S1');
  live.registry.exec(add('web'));
  await open(page, `${live.url}/ideas`, 'dark');
  const boxes = content(page).getByRole('checkbox');
  await boxes.check();

  web.idea('plums', { title: 'Plums' });
  web.commit();
  read();
  await expect(boxes).toHaveCount(2, { timeout: 10_000 });
  await expect(content(page).getByRole('checkbox', { name: 'To set aside: Pears' })).toBeChecked();

  // At once: `web` is set aside, and `api` takes its path, with the same first commit: a clone of it, say.
  live.registry.exec(`BEGIN; UPDATE repo SET path = '${web.dir}//(web)' WHERE label = 'web'; ${add('api')}; COMMIT`);
  read();
  const api = content(page).getByRole('region', { name: `api: ${web.dir}`, exact: true });
  await expect(api.getByRole('checkbox')).toHaveCount(2, { timeout: 10_000 });
  await expect(api.getByRole('checkbox', { checked: true })).toHaveCount(0);
  await expect(content(page).locator('pre')).toHaveCount(0);
});

test('D2: on Ideas, a second repository takes nothing from the reader, and another first commit takes the tick', async ({ page, live }) => {
  empty(live.registry);
  live.registry.exec("INSERT INTO meta (id, schema, tool) SELECT 'meta', 10, 'test' WHERE NOT EXISTS (SELECT 1 FROM meta)");
  const [web, api] = [trueRepo(), trueRepo()];
  const add = (label: string, repo: typeof web) =>
    live.registry.exec(`INSERT INTO repo (path, trunk, label, root) VALUES ('${repo.dir}', 'dev', '${label}', '${repo.root}')`);
  const read = () => addNotice(writer(live), 'S0', 'report', 'S1');
  add('web', web);
  await open(page, `${live.url}/ideas`, 'dark');
  const box = content(page).getByRole('checkbox');
  const title = content(page).getByRole('button', { name: 'Pears', exact: true });
  await box.check();
  await title.click();
  await expect(content(page)).toContainText('Not yet ripe.');
  await box.focus();

  add('api', api);
  read();
  const of = (name: string) => content(page).getByRole('region', { name, exact: true });
  const first = of(`web: ${web.dir}`);
  await expect(of(`api: ${api.dir}`).getByRole('checkbox')).not.toBeChecked({ timeout: 10_000 });
  await expect(first.getByRole('checkbox')).toBeChecked();
  await expect(first.getByRole('checkbox')).toBeFocused();
  await expect(first.getByRole('button', { name: 'Pears' })).toHaveAttribute('aria-expanded', 'true');
  await expect(first).toContainText('Not yet ripe.');
  await expect(content(page).locator('pre')).toHaveText(['jorch idea --drop --repo web pears']);

  // The same path and the same short name, with another first commit: one that the folder holds, so that its ideas are still read.
  live.registry.exec(`UPDATE repo SET root = '${web.git('rev-parse', 'dev')}' WHERE label = 'web'`);
  read();
  await expect(first.getByRole('checkbox')).not.toBeChecked({ timeout: 10_000 });
  await expect(content(page).locator('pre')).toHaveCount(0);
});
