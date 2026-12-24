// Judges of `/plans`, on the server of the console with made-up registries: each name below says what it judges.
import AxeBuilder from '@axe-core/playwright';
import { Page, expect } from '@playwright/test';
import {
  REPO, T, addPlan, addRun, addSession, close, empty, orchestrator, severalPlans, startFailed,
} from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { SIZES, THEMES, connection, open } from './support/site';

const SENTENCE = 'Only the plans for which a go was asked at least once are listed.';

const rows = (page: Page) => page.locator('#content li');
const row = (page: Page, name: string) => rows(page).filter({ has: page.getByRole('heading', { name, exact: true }) });
const names = (page: Page) => page.getByRole('heading', { level: 2 });
/** Opens the page on the registry that `write` makes from an empty one. */
async function show(page: Page, live: Live, write: (registry: unknown) => void, theme: 'dark' | 'light' = 'dark') {
  empty(live.registry);
  write(live.registry);
  await open(page, `${live.url}/plans`, theme);
}

test('D1: one row for each plan, live runs first, then the queue, then by name, and the sentence that says which are listed', async ({ page, live }) => {
  await show(page, live, severalPlans);
  await expect(names(page)).toHaveText(['grafting', 'sowing', 'weeding', 'mulching']);
  await expect(rows(page)).toHaveCount(4);
  await expect(page.locator('#content').getByText(SENTENCE, { exact: true })).toBeVisible();
});

test('D1: every field of a plan and of its last run, and what a plan or a run has none of', async ({ page, live }) => {
  await show(page, live, (registry) => {
    severalPlans(registry);
    live.registry.exec(`UPDATE plan SET ceiling = 7 WHERE name = 'mulching'; UPDATE plan SET revision = NULL WHERE name = 'weeding'`);
  });
  const done = row(page, 'mulching');
  for (const text of ['docs/plans/mulching.md', `Repository: ${REPO}`, /State: ✓done/, 'Revision: a1b2c3', 'Starts: 2 of 7', 'Last run: S2 RUN-S2',
    /Run state: ⊘closed/, /Verdict: ✓done/]) await expect(done).toContainText(text);
  await expect(done.getByRole('link', { name: 'S2 RUN-S2' })).toHaveAttribute('href', '/sessions/S2');

  const running = row(page, 'grafting');
  for (const text of [/State: ▶running/, 'Starts: 1 of 5', /Run state: ▶active/, 'Verdict: none']) await expect(running).toContainText(text);

  const queued = row(page, 'weeding');
  for (const text of [/State: ≡queued/, 'Revision: none', 'Starts: 0 of 5', 'Last run: none']) await expect(queued).toContainText(text);
  await expect(queued).not.toContainText('Verdict');
  await expect(queued).not.toContainText('Run state');
  await expect(queued.getByRole('link')).toHaveCount(0);

  await done.getByRole('link').click();
  await expect(page).toHaveURL(`${live.url}/sessions/S2`);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('S2 RUN-S2');
});

test('D1: a plan without go and a start that failed have their sign, an unknown word is shown as it is', async ({ page, live }) => {
  await show(page, live, (registry) => {
    startFailed(registry);
    live.registry.exec(`UPDATE plan SET state = 'no go'`);
  });
  const plan = row(page, 'pruning');
  await expect(plan).toContainText(/State: ⊘no go/);
  await expect(plan).toContainText(/Run state: !Start failed/);
  live.registry.exec(`PRAGMA ignore_check_constraints = 1; UPDATE plan SET state = 'dreaming'`);
  const pill = plan.locator('[data-state-pill]').first();
  await expect(pill).toHaveText('?dreaming');
  await expect(pill).toHaveAttribute('data-tone', 'unknown');
});

test('D3: the page follows the feed without a reload, and keeps the focus on a link whose row changes place', async ({ page, live }) => {
  await show(page, live, severalPlans);
  await page.evaluate(() => Object.assign(window, { kept: true }));
  for (const [name, order] of [
    ['grafting', ['sowing', 'weeding', 'grafting', 'mulching']],
    ['sowing', ['weeding', 'grafting', 'mulching', 'sowing']],
  ] as const) {
    const link = row(page, name).getByRole('link');
    await link.focus();
    close(live.registry, name === 'grafting' ? 'S4' : 'S3', T);
    await expect(names(page)).toHaveText([...order]);
    await expect(row(page, name)).toContainText(/Run state: ⊘closed/);
    await expect(link).toBeFocused();
  }
  expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
});

const PEAR = '/made/up/pear';
/** The focused link leads to the run `address`, in the row of the repository `repo`. */
async function focusedOn(page: Page, repo: string, address: string) {
  const link = rows(page).filter({ hasText: `Repository: ${repo}` }).getByRole('link');
  await expect(link).toHaveAttribute('href', `/sessions/${address}`);
  await expect(link).toBeFocused();
}
/** Two plans of one name and path, in two repositories: S2 runs that of the orchard, S3 that of the pear trees. */
function twins(registry: any) {
  orchestrator(registry);
  for (const [address, id, repo] of [['S2', 1, REPO], ['S3', 2, PEAR]] as const) {
    addPlan(registry, id, 'pruning', { repo });
    addSession(registry, address);
    addRun(registry, address, id);
  }
}
const repositories = (page: Page) => rows(page).locator('p', { hasText: 'Repository:' });

test('two plans of one name and path are told apart by their repository, and the focus stays on the link of one', async ({ page, live }) => {
  await show(page, live, twins);
  await expect(repositories(page)).toHaveText([`Repository: ${REPO}`, `Repository: ${PEAR}`]);
  // The row of the other one goes above: that of the orchard is no longer live.
  await rows(page).filter({ hasText: PEAR }).getByRole('link').focus();
  close(live.registry, 'S2', T);
  await expect(repositories(page)).toHaveText([`Repository: ${PEAR}`, `Repository: ${REPO}`]);
  await focusedOn(page, PEAR, 'S3');
  // And back, with the focus on the row of the orchard.
  await rows(page).filter({ hasText: REPO }).getByRole('link').focus();
  close(live.registry, 'S3', T);
  await expect(repositories(page)).toHaveText([`Repository: ${REPO}`, `Repository: ${PEAR}`]);
  await focusedOn(page, REPO, 'S2');
});

test('the row of a plan that is started again keeps the focus on its link, which leads to the new run', async ({ page, live }) => {
  await show(page, live, (registry) => {
    twins(registry);
    close(registry as never, 'S2', T);
  });
  await rows(page).filter({ hasText: REPO }).getByRole('link').focus();
  live.server().kill('SIGSTOP');
  addSession(live.registry, 'S4');
  addRun(live.registry, 'S4', 1);
  live.server().kill('SIGCONT');
  await expect(repositories(page)).toHaveText([`Repository: ${REPO}`, `Repository: ${PEAR}`]);
  await focusedOn(page, REPO, 'S4');
});

test('D3: the line of the connection, and an empty list that is not claimed empty once out of date', async ({ page, live }) => {
  await show(page, live, orchestrator);
  await expect(connection(page)).toContainText('Live');
  await expect(rows(page)).toHaveText('No plan has had its go asked.');
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  await expect(rows(page)).toHaveText('Unknown now: nothing was here at the last read.');
  live.registry.exec('UPDATE meta SET schema = schema + 1');
  await live.start();
  await expect(connection(page)).toContainText('Other schema', { timeout: 10_000 });
  await expect(rows(page)).toHaveText('Unknown: the registry cannot be read now.');
});

test('D3: a text of the registry that holds HTML stays text', async ({ page, live }) => {
  const html = '<img src=x onerror="window.run=1"><b>bold</b>';
  await show(page, live, (registry) => {
    startFailed(registry);
    live.registry.exec(`UPDATE plan SET name = '${html}', path = '${html}', revision = '${html}';
      UPDATE session SET name = '${html}' WHERE address = 'S2'`);
  });
  for (const text of [`Revision: ${html}`, `Last run: S2 ${html}`]) await expect(rows(page)).toContainText(text);
  await expect(rows(page).getByText(html, { exact: true })).toHaveCount(3); // name, path and revision
  await expect(page.locator('#content').locator('img, b')).toHaveCount(0);
});

test('D4: in the menu, Plans is a link, current on /plans only, by its shape too; Costs stays soon', async ({ page, live }) => {
  const nav = page.getByRole('navigation', { name: 'Views' });
  const plans = nav.getByRole('link', { name: 'Plans' });
  for (const path of ['/', '/sessions', '/sessions/S2', '/no-such-page']) {
    await page.goto(live.url + path);
    await expect(plans).toHaveAttribute('href', '/plans');
    await expect(plans).not.toHaveAttribute('aria-current');
  }
  await plans.click();
  await expect(page).toHaveTitle('Plans · jorch console');
  await expect(plans).toHaveAttribute('aria-current', 'page');
  await expect(plans).toHaveCSS('text-decoration-thickness', '3px');
  for (const name of ['Concepts', 'Sessions']) await expect(nav.getByRole('link', { name })).not.toHaveAttribute('aria-current');
  await expect(nav.getByRole('listitem').filter({ hasText: 'Costs' })).toHaveText('Costs soon');
  // The longer row of views is still whole on a small screen.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await nav.evaluate((row) => row.scrollWidth - row.clientWidth)).toBeLessThanOrEqual(0);
});

test('D2: a known state stays on one line, in a row and in a card', async ({ page, live }) => {
  await page.setViewportSize({ width: 720, height: 900 });
  await show(page, live, (registry) => {
    startFailed(registry);
    live.registry.exec(`UPDATE plan SET state = 'abandoned'`);
  });
  const pills = () => rows(page).locator('[data-state-pill]').evaluateAll((all) => all.map((pill) => pill.getBoundingClientRect().height));
  for (const width of [720, 390]) {
    await page.setViewportSize({ width, height: 900 });
    const heights = await pills();
    expect(heights).toHaveLength(2);
    expect(Math.max(...heights), `${width}: ${heights}`).toBeLessThan(30);
  }
});

/** Every kind of long value, with no space to break at; the two states and the verdict are words that no list knows. */
function long(live: Live) {
  const word = 'graft'.repeat(60);
  return (registry: unknown) => {
    severalPlans(registry);
    live.registry.exec(`PRAGMA ignore_check_constraints = 1;
      UPDATE plan SET name = name || '${word}', path = path || '${word}', revision = '${word}' WHERE id IN (2, 3);
      UPDATE plan SET repo = '/made/up/${word}' WHERE id = 2;
      UPDATE plan SET state = '${word}' WHERE id = 3;
      UPDATE session SET name = '${word}', state = '${word}' WHERE address = 'S2';
      UPDATE report SET verdict = '${word}' WHERE session = 'S2'`);
  };
}

/** What goes past its cell, or a cell past its panel: a panel clips it, so it would be lost rather than scroll. */
const clipped = (page: Page) => page.locator('#content li.panel').evaluateAll((panels) => panels.flatMap((panel) =>
  [...panel.children].flatMap((cell) => {
    const edge = Math.min(cell.getBoundingClientRect().right, panel.getBoundingClientRect().right);
    return [cell, ...cell.querySelectorAll('*')].filter((node) => node.getBoundingClientRect().right > edge + .5 ||
      node.scrollWidth > node.clientWidth && node.clientWidth > 0).map((node) => node.textContent);
  })));

for (const theme of THEMES) {
  for (const size of SIZES) {
    test(`D2: ${theme} at ${size.width}: axe finds nothing and nothing scrolls sideways`, async ({ page, live }) => {
      await page.setViewportSize(size);
      await show(page, live, long(live), theme);
      await expect(rows(page)).toHaveCount(4);
      const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations
        .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
      expect(violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
      expect(await clipped(page)).toEqual([]);
    });
  }
}

test('D2: under 720 pixels each plan is a card, from there on a row, and nothing scrolls sideways', async ({ page, live }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await show(page, live, long(live));
  await expect(rows(page)).toHaveCount(4);
  /** The distinct left edges and tops of the five cells of the first plan. */
  const cells = () => rows(page).first().evaluate((panel) => {
    const boxes = [...panel.children].map((cell) => cell.getBoundingClientRect());
    return [new Set(boxes.map((box) => Math.round(box.left))).size, new Set(boxes.map((box) => Math.round(box.top))).size];
  });
  for (const [width, layout] of [[390, [1, 5]], [719, [1, 5]], [720, [5, 1]]] as const) {
    await page.setViewportSize({ width, height: 844 });
    expect(await cells(), `${width}`).toEqual([...layout]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}`).toBeLessThanOrEqual(width);
    expect(await clipped(page), `${width}`).toEqual([]);
  }
});
