// Judges of the page Costs, as docs/live-views.md, on made-up registries and a made-up repository.
import AxeBuilder from '@axe-core/playwright';
import { Page, expect } from '@playwright/test';
import { addEvent, addPlan, addSession, empty, makeRepo } from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { THEMES, Theme, answersOf, connection, listen, open, twoUnchanged } from './support/site';

const cleanups: (() => void)[] = [];
test.afterEach(() => cleanups.splice(0).forEach((one) => one()));

const WEB = '/made/up/web';
const TOOLS = '/made/up/tools';

/** Noon, `days` days ago, in the time zone of the tests, which is that of the browser. */
function ago(days: number): number {
  const now = new Date();
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - days, 12).getTime();
}
const date = (days: number) => new Date(ago(days)).toLocaleDateString('en-GB', {
  day: 'numeric', month: 'short', year: new Date(ago(days)).getFullYear() === new Date().getFullYear() ? undefined : 'numeric',
});

interface Closed { days?: number | null; usd?: number | null; whole?: boolean; minutes?: number; type?: string; repo?: string; name?: string; revision?: string | null }

/** A closed session with a conversation; with a `revision`, a run that took its run over. */
function closed(registry: any, id: number, { days = 0, usd = 1, whole = true, minutes = 10, type = 'run', repo = WEB, name = `job-${id}`, revision = 'a1' }: Closed = {}) {
  const address = `S${id}`;
  const end = days === null ? null : ago(days);
  addSession(registry, address, {
    name, type, repo, state: 'closed', closed_at: end, cost: usd === null ? '{}' : JSON.stringify({ usd, models: {}, whole }),
  });
  registry.insert('transcript', { session: address, harness_id: address, path: `/made/up/${address}` });
  if (end !== null) addEvent(registry, end - minutes * 60_000, 'S0', 'launch', address);
  if (type !== 'run' || revision === null) return;
  registry.insert('run', { id, plan: 1, session: address, revision, version: 'test', live: 0 });
  registry.insert('task', { run: id, state: 'done', failures: 0 });
}

function repositories(registry: any, web = WEB): void {
  registry.insert('repo', { path: web, trunk: 'dev', label: 'web' });
  registry.insert('repo', { path: TOOLS, trunk: 'dev', label: 'tools' });
  // That of every run, for its page.
  addPlan(registry, 1, 'a', { repo: web, revision: 'a1', state: 'done' });
}

/**
 * Fourteen sessions of the last 14 days, one of them of 20 days ago and one without a date, in two repositories: S1 has an
 * estimate, S2 is reopened, S3 is unknown, S4 is not whole, S5 never took its run over, S6 is an orchestrator.
 */
function loaded(registry: any): void {
  const web = makeRepo({ after: (one: () => void) => cleanups.push(one) });
  const revision = web.plan('a', '', '---\nid: a\n---\n\n## Task\n\n- estimate: 50 min, 5 $\n\nDo it.\n');
  repositories(registry, web.dir);
  closed(registry, 1, { days: 1, usd: 18.754, minutes: 133, name: 'export', repo: web.dir, revision });
  closed(registry, 2, { days: 1, usd: 12, name: 'again', repo: web.dir, revision });
  addEvent(registry, ago(1) - 2000, 'S0', 'reopen', 'S2');
  addEvent(registry, ago(1) - 1000, 'S2', 'claim');
  closed(registry, 3, { days: 2, usd: null, name: 'mystery', repo: TOOLS, type: 'talk' });
  closed(registry, 4, { days: 3, usd: 8.5, whole: false, name: 'partial', repo: TOOLS });
  closed(registry, 5, { days: 4, usd: 7, name: 'never', repo: web.dir, revision: null });
  closed(registry, 6, { days: 4, usd: 6, name: 'MAIN', repo: web.dir, type: 'orchestrator' });
  const vague = web.plan('c', '', '---\nid: c\n---\n\n## Task\n\n- estimate: about an hour\n\nDo it.\n');
  for (let id = 7; id <= 12; id += 1) closed(registry, id, { days: 6 + (id - 7), usd: id - 6, repo: web.dir, revision: id === 7 ? vague : 'a1' });
  closed(registry, 13, { days: 20, usd: 100, name: 'older', repo: TOOLS });
  closed(registry, 14, { days: null, usd: 50, name: 'undated', repo: TOOLS });
}

async function show(page: Page, live: Live, write: (registry: any) => void = loaded, query = '', theme: Theme = 'dark') {
  empty(live.registry);
  write(live.registry);
  await open(page, `${live.url}/costs${query}`, theme);
}

const intro = (page: Page) => page.locator('#content .intro');
const rows = (page: Page) => page.locator('tbody tr');
const names = (page: Page) => page.locator('tbody td.session :is(a, .name)');
const row = (page: Page, name: string) => rows(page).filter({ has: page.locator('td.session :is(a, .name)', { hasText: new RegExp(`^${name}$`) }) });
const total = (page: Page) => page.getByRole('region', { name: 'Total' }).locator(':scope > p').first();
const bars = (page: Page) => page.locator('.chart li');
const chart = (page: Page) => page.locator('.chart');
const period = (page: Page, word: string) => page.getByRole('group', { name: 'Period' }).getByRole('button', { name: word, exact: true });
const header = (page: Page, word: string) => page.getByRole('columnheader', { name: word });
const search = (page: Page) => page.getByRole('searchbox', { name: 'Filter by name or address' });
const query = (page: Page) => new URL(page.url()).search;
const PRICES = 'Amounts are at API prices: not your bill if you pay a subscription. A session counts once it is closed.';

test('D3, D6: the total of 14 days, a bar for each day with its amount, "none" or "unknown", and what is in no total', async ({ page, live }) => {
  await show(page, live);
  await expect(intro(page)).toHaveText(`${PRICES} 1 closed session of this selection has no known amount and is in no total.`);
  await expect(period(page, '14 days')).toHaveAttribute('aria-pressed', 'true');
  // 18.754 + 12 + 8.5 + 7 + 6 + 1..6, rounded once.
  await expect(total(page)).toHaveText('at least 73 $ 12 sessions closed in the last 14 days');
  await expect(bars(page)).toHaveCount(14);
  const said = ['none', 'none', '6.00 $', '5.00 $', '4.00 $', '3.00 $', '2.00 $', '1.00 $', 'none', '13 $', 'at least 8.50 $', 'unknown', '31 $', 'none'];
  await expect(bars(page)).toHaveText(said.map((word, index) => `${word} ${new Date(ago(13 - index)).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: new Date(ago(13 - index)).getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })}`));
  // No bar without an amount, and the greatest one is the highest.
  await expect(bars(page).locator('.bar')).toHaveCount(9);
  const heights = await bars(page).locator('.bar').evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().height)));
  expect(heights.at(-1)).toBe(128);
  expect(heights[0]).toBe(Math.round((128 * 6) / 30.754));
  await expect(page.locator('#content table')).toHaveCount(1); // the bars are not repeated
  await expect(total(page).locator('strong')).toHaveText('at least 73 $');
});

test('D4: the first 10 rows, the last closed first, what each says, and "Show all"', async ({ page, live }) => {
  await show(page, live);
  await expect(names(page)).toHaveText(['again', 'export', 'mystery', 'partial', 'MAIN', 'never', 'job-7', 'job-8', 'job-9', 'job-10']);
  await expect(page.getByRole('columnheader')).toHaveText(['Session', 'Closed ▼', 'Time', 'Cost']);
  const cells = (name: string) => row(page, name).locator('td');
  // The sessions of one day, closed at the same time: in the order of the answer, the last one of the registry first.
  await expect(cells('export')).toHaveText(['export run · web', date(1), '2 h 13 min estimated 50 min', '18.75 $ estimated 5.00 $']);
  await expect(cells('again')).toHaveText(['again run · web', date(1), '—unknown', '12.00 $ reopened']);
  await expect(cells('mystery')).toHaveText(['mystery talk · tools', date(2), '10 min', '—unknown']);
  await expect(cells('partial')).toHaveText(['partial run · tools', date(3), '10 min', 'at least 8.50 $']);
  // An estimate that is no figure is not shown.
  await expect(cells('job-7')).toHaveText(['job-7 run · web', date(6), '10 min', '1.00 $']);
  // A dash is read as "unknown".
  await expect(row(page, 'mystery').locator('td.cost')).toMatchAriaSnapshot('- cell "unknown"');
  await expect(row(page, 'export').getByRole('link')).toHaveAttribute('href', '/sessions/S1');
  // No page for one that never took its run over, nor for another type.
  for (const name of ['never', 'MAIN', 'mystery']) await expect(row(page, name).getByRole('link')).toHaveCount(0);
  await page.getByRole('button', { name: 'Show all 12' }).click();
  await expect(rows(page)).toHaveCount(12);
  expect(query(page)).toBe('?show=all');
  await page.getByRole('button', { name: 'Show the first 10' }).click();
  await expect(rows(page)).toHaveCount(10);
  expect(query(page)).toBe('');
});

test('D4: each header sorts both ways, says so by a sign and aria-sort, and an unknown value stays last', async ({ page, live }) => {
  await show(page, live, (registry) => {
    repositories(registry);
    closed(registry, 1, { name: 'plum', days: 0, usd: 2, minutes: 30 });
    closed(registry, 2, { name: 'apple', days: 1, usd: null, minutes: 50 });
    closed(registry, 3, { name: 'quince', days: 2, usd: 3, minutes: 20 });
  });
  const all = page.getByRole('columnheader');
  const sorts = () => all.evaluateAll((heads) => heads.map((one) => one.getAttribute('aria-sort')));
  await expect(names(page)).toHaveText(['plum', 'apple', 'quince']);
  expect(await sorts()).toEqual([null, 'descending', null, null]);
  for (const [word, index, first, order, then, search] of [
    ['Session', 0, 'ascending', ['apple', 'plum', 'quince'], ['quince', 'plum', 'apple'], '?sort=session'],
    ['Time', 2, 'descending', ['apple', 'plum', 'quince'], ['quince', 'plum', 'apple'], '?sort=time'],
    ['Cost', 3, 'descending', ['quince', 'plum', 'apple'], ['plum', 'quince', 'apple'], '?sort=cost'],
    ['Closed', 1, 'descending', ['plum', 'apple', 'quince'], ['quince', 'apple', 'plum'], ''],
  ] as const) {
    const other = first === 'ascending' ? 'descending' : 'ascending';
    await header(page, word).getByRole('button').click();
    await expect(names(page)).toHaveText(order);
    await expect.poll(sorts).toEqual([0, 1, 2, 3].map((one) => (one === index ? first : null)));
    await expect(header(page, word)).toHaveText(`${word} ${first === 'ascending' ? '▲' : '▼'}`);
    expect(query(page)).toBe(search);
    await header(page, word).getByRole('button').click();
    await expect(names(page)).toHaveText(then);
    await expect(header(page, word)).toHaveAttribute('aria-sort', other);
    await expect(header(page, word)).toHaveText(`${word} ${other === 'ascending' ? '▲' : '▼'}`);
  }
});

test('D5: the filters are on both blocks and in the address, which gives the same page on a reload, Back and a copy', async ({ page, live, context }) => {
  await page.setViewportSize({ width: 800, height: 500 });
  await show(page, live);
  const entries = await page.evaluate(() => history.length);
  await period(page, '7 days').click();
  await expect(bars(page)).toHaveCount(7);
  await expect(total(page)).toHaveText(/ 7 sessions closed in the last 7 days$/);
  await page.getByRole('combobox', { name: 'Repository' }).selectOption('web');
  await expect(names(page)).toHaveText(['again', 'export', 'MAIN', 'never', 'job-7']);
  await page.getByRole('combobox', { name: 'Type' }).selectOption('run');
  await expect(names(page)).toHaveText(['again', 'export', 'never', 'job-7']);
  await search(page).pressSequentially('EX');
  await expect(names(page)).toHaveText(['export']);
  await expect(total(page)).toHaveText('19 $ 1 session closed in the last 7 days');
  await expect(bars(page).filter({ hasText: '$' })).toHaveText([`19 $ ${date(1)}`]);
  await header(page, 'Cost').getByRole('button').click();
  const address = '?period=7&repo=web&type=run&q=EX&sort=cost';
  await expect.poll(() => query(page)).toBe(address);
  // No new entry in the history.
  expect(await page.evaluate(() => history.length)).toBe(entries);
  const same = async (shown: Page) => {
    await expect(names(shown)).toHaveText(['export']);
    await expect(period(shown, '7 days')).toHaveAttribute('aria-pressed', 'true');
    await expect(shown.getByRole('combobox', { name: 'Repository' })).toHaveValue('web');
    await expect(shown.getByRole('combobox', { name: 'Type' })).toHaveValue('run');
    await expect(search(shown)).toHaveValue('EX');
    await expect(header(shown, 'Cost')).toHaveAttribute('aria-sort', 'descending');
    expect(query(shown)).toBe(address);
  };
  await page.reload();
  await same(page);
  await row(page, 'export').getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('S1 export (web)');
  await page.goBack();
  await same(page);
  const other = await context.newPage();
  await other.goto(page.url());
  await same(other);
  // The address of the page without a parameter is that of the menu.
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Costs' }).click();
  await expect(period(page, '14 days')).toHaveAttribute('aria-pressed', 'true');
  await expect(search(page)).toHaveValue('');
  await expect(names(page)).toHaveCount(10);
});

test('D5: a filter does not move the page, and Back from a run finds the place', async ({ page, live }) => {
  await page.setViewportSize({ width: 800, height: 400 });
  await show(page, live, loaded, '?show=all');
  await search(page).focus();
  await page.evaluate(() => scrollTo(0, 120));
  await page.keyboard.type('job');
  await expect(names(page)).toHaveCount(6);
  expect(await page.evaluate(() => scrollY)).toBe(120);
  await row(page, 'job-12').getByRole('link').scrollIntoViewIfNeeded();
  const place = await page.evaluate(() => scrollY);
  expect(place).toBeGreaterThan(120);
  await row(page, 'job-12').getByRole('link').click();
  await expect(page.getByRole('heading', { level: 1 })).toContainText('S12');
  await page.goBack();
  await expect(names(page)).toHaveCount(6);
  await expect.poll(() => page.evaluate(() => scrollY)).toBe(place);
});

test('D5: values of the address that mean nothing there are ignored', async ({ page, live }) => {
  await show(page, live, loaded, '?period=30&repo=attic&type=robot&sort=name&order=up&show=some');
  await expect(period(page, '14 days')).toHaveAttribute('aria-pressed', 'true');
  await expect(names(page)).toHaveCount(10);
  await expect(page.getByRole('combobox', { name: 'Repository' })).toHaveValue('');
  await expect(page.getByRole('combobox', { name: 'Type' })).toHaveValue('');
  await expect(header(page, 'Closed')).toHaveAttribute('aria-sort', 'descending');
});

test('D5: with one repository, there is no choice of it', async ({ page, live }) => {
  await show(page, live, (registry) => {
    repositories(registry);
    closed(registry, 1);
    closed(registry, 2, { days: 1, repo: '/made/up/nowhere', type: 'talk' });
  }, '?repo=tools');
  await expect(names(page)).toHaveText(['job-1', 'job-2']);
  await expect(row(page, 'job-2').locator('td.session')).toHaveText('job-2 talk');
  await expect(page.getByRole('combobox', { name: 'Type' })).toBeVisible();
  await expect(page.getByRole('combobox', { name: 'Repository' })).toHaveCount(0);
});

test('D3, D6: All has a bar for each week, and says which amounts have no date', async ({ page, live }) => {
  await show(page, live, (registry) => {
    repositories(registry);
    closed(registry, 1, { days: 0, usd: 4 });
    closed(registry, 2, { days: 400, usd: 30 });
    closed(registry, 3, { days: null, usd: 5 });
    closed(registry, 4, { days: null, usd: null });
  }, '?period=all');
  await expect(total(page)).toHaveText('39 $ 4 sessions closed in all');
  await expect(intro(page)).toHaveText(`${PRICES} 1 closed session of this selection has no known amount and is in no total. 1 closed session has no known date and is in the total but in no bar.`);
  await expect(page.locator('.unit')).toHaveText('One bar for each week, from Monday.');
  const monday = (days: number) => days + ((new Date(ago(days)).getDay() + 6) % 7);
  const weeks = (monday(400) - monday(0)) / 7 + 1;
  await expect(bars(page)).toHaveCount(weeks);
  await expect(bars(page).first()).toHaveText(`30 $ week from ${date(monday(400))}`);
  await expect(bars(page).last()).toHaveText(`4.00 $ week from ${date(monday(0))}`);
  await expect(row(page, 'job-3').locator('td.closed')).toHaveText('—unknown');
  await expect(row(page, 'job-2').locator('td.closed')).toHaveText(new RegExp(` ${new Date(ago(400)).getFullYear()}$`));
  // In a period, none of these is.
  await period(page, '14 days').click();
  await expect(intro(page)).toHaveText(PRICES);
  await expect(page.locator('.unit')).toHaveText('One bar for each day.');
});

// Noon of 6 January: of its 14 days, eight are of the former year.
const JANUARY = new Date(2027, 0, 6, 12).getTime();
const dayOfJanuary = (days: number) => new Date(2027, 0, 6 - days, 12).getTime();

/** The labels of the bars: each one with its lines, what it takes, and what its bar takes. */
const labels = (page: Page) => page.locator('.chart li').evaluateAll((all) => all.map((item) => {
  const day = item.querySelector('.day')!;
  const text = [...day.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE && node.textContent!.trim()).at(-1)!;
  const range = document.createRange();
  range.selectNodeContents(text);
  const lines = [...range.getClientRects()].filter((line) => line.width > 0);
  const slot = item.getBoundingClientRect();
  return {
    text: text.textContent, slot: [slot.left, slot.right], top: day.getBoundingClientRect().top,
    left: Math.min(...lines.map((line) => line.left)), right: Math.max(...lines.map((line) => line.right)),
  };
}));

/** No label goes out of its bar, so none touches its neighbour, and the bars stand on one line. */
async function apart(page: Page): Promise<void> {
  const all = await labels(page);
  all.forEach(({ text, slot: [start, end], left, right, top }, index) => {
    expect(left, `${text} on the left`).toBeGreaterThanOrEqual(start - 0.5);
    expect(right, `${text} on the right`).toBeLessThanOrEqual(end + 0.5);
    if (index) expect(left - all[index - 1].right, `${text} from the one before`).toBeGreaterThan(2);
    expect(top, `${text} in height`).toBe(all[0].top);
  });
}

test.describe('in early January', () => {
  test.use({ at: JANUARY });

  /** The label of a bar, its year on a line of its own when it is not that of the server. */
  const label = (at: number) => {
    const day = new Date(at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
    return new Date(at).getFullYear() === 2027 ? day : `${day}\n${new Date(at).getFullYear()}`;
  };
  const write = (registry: any) => {
    repositories(registry);
    for (const [id, at] of [[1, dayOfJanuary(0)], [2, dayOfJanuary(13)], [3, dayOfJanuary(400)]]) {
      closed(registry, id, { usd: 12345.67, whole: false });
      registry.exec(`UPDATE session SET closed_at = ${at} WHERE address = 'S${id}'`);
    }
  };

  for (const width of [360, 820, 1440]) {
    test(`D8: the days of two years are apart and their bars on one line, at ${width}`, async ({ page, live }) => {
      await page.setViewportSize({ width, height: 800 });
      await show(page, live, write);
      await expect(bars(page)).toHaveCount(14);
      expect((await labels(page)).map((one) => one.text)).toEqual(Array.from({ length: 14 }, (_, index) => label(dayOfJanuary(13 - index))));
      await apart(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      // All, by weeks: more than a year, so the same day and month twice.
      await period(page, 'All').click();
      await expect(page.locator('.unit')).toHaveText('One bar for each week, from Monday.');
      const monday = (at: number) => new Date(at).setDate(new Date(at).getDate() - ((new Date(at).getDay() + 6) % 7));
      const weeks: string[] = [];
      for (let at = monday(dayOfJanuary(400)); at <= JANUARY; at = new Date(at).setDate(new Date(at).getDate() + 7)) weeks.push(label(at));
      await expect(bars(page)).toHaveCount(weeks.length);
      expect((await labels(page)).map((one) => one.text)).toEqual(weeks);
      await apart(page);
      // Also with a font much wider than the one here.
      await page.addStyleTag({ content: '.chart .day { letter-spacing: .3em }' });
      await apart(page);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    });
  }
});

test.describe('in late January', () => {
  // Its 14 days are all of this year, and All holds the former one.
  test.use({ at: new Date(2027, 0, 20, 12).getTime() });

  test('D8: with no former year, a label has one line and no room for a second one', async ({ page, live }) => {
    await show(page, live, (registry) => {
      repositories(registry);
      for (const [id, at] of [[1, dayOfJanuary(-14)], [2, dayOfJanuary(400)]]) {
        closed(registry, id);
        registry.exec(`UPDATE session SET closed_at = ${at} WHERE address = 'S${id}'`);
      }
    });
    const height = () => page.locator('.chart .day').last().evaluate((day) => day.getBoundingClientRect().height);
    await expect(bars(page)).toHaveCount(14);
    const one = await height();
    await period(page, 'All').click();
    await expect(page.locator('.unit')).toHaveText('One bar for each week, from Monday.');
    // The line of the year, of .875rem at 1.5.
    expect(await height() - one).toBeCloseTo(21, 0);
  });
});

test('D6: a total whose amounts are all unknown is "unknown", and several are said in the plural', async ({ page, live }) => {
  await show(page, live, (registry) => {
    repositories(registry);
    closed(registry, 1, { usd: null });
    closed(registry, 2, { usd: null });
    closed(registry, 3, { days: null, usd: 1 });
    closed(registry, 4, { days: null, usd: 1 });
  });
  await expect(total(page)).toHaveText('unknown 2 sessions closed in the last 14 days');
  await expect(intro(page)).toHaveText(`${PRICES} 2 closed sessions of this selection have no known amount and are in no total.`);
  await period(page, 'All').click();
  await expect(intro(page)).toContainText('2 closed sessions have no known date and are in the total but in no bar.');
});

test('D6: no closed session, then none that matches, each in words of their own', async ({ page, live }) => {
  await show(page, live, repositories);
  const words = page.getByText('No session with a conversation is closed yet.');
  await expect(words).toBeVisible();
  await expect(page.getByRole('region', { name: 'Total' })).toHaveCount(0);
  await expect(page.locator('#content')).not.toContainText('$');
  closed(live.registry, 1, { days: 30, usd: 3 });
  await expect(page.getByText('No closed session matches the period and the filters.')).toBeVisible();
  await expect(page.locator('#content')).not.toContainText('$');
  await expect(words).toHaveCount(0);
  await period(page, 'All').click();
  await expect(total(page)).toHaveText('3.00 $ 1 session closed in all');
});

test.describe('before schema 7', () => {
  test.use({ schema: 6 });

  test('D6: the registry keeps no cost, which the page says', async ({ page, live }) => {
    await open(page, `${live.url}/costs`, 'dark');
    await expect(page.getByText('This registry keeps no cost: jorch 0.2.0 or later keeps what each closed session has cost.')).toBeVisible();
    await expect(page.locator('#content')).not.toContainText('$');
  });
});

test('D6: nothing read, the page says so, and no amount', async ({ page, live }) => {
  await page.route('**/api/costs', (route) => route.fulfill({ status: 503, json: { status: 'unreadable' } }));
  await open(page, `${live.url}/costs`, 'dark');
  await expect(page.getByText('Unknown: the costs cannot be read now.')).toBeVisible();
  await expect(page.locator('#content')).not.toContainText('$');
});

test('D6: a later read that fails keeps what was read, and says that it is earlier', async ({ page, live }) => {
  let failing = false;
  await page.route('**/api/costs', (route) => (failing ? route.fulfill({ status: 503, json: { status: 'unreadable' } }) : route.continue()));
  await show(page, live);
  await expect(names(page)).toHaveCount(10);
  failing = true;
  // With the next message, within 5 seconds.
  await expect(page.getByText('The costs cannot be read now: what follows is from an earlier read.')).toBeVisible({ timeout: 15_000 });
  await expect(names(page)).toHaveCount(10);
  failing = false;
  await expect(page.getByText('The costs cannot be read now')).toHaveCount(0, { timeout: 15_000 });
});

test('D6: a busy registry tells nothing, and nothing here that a read that fails leaves stale is said to be so now', async ({ page, live }) => {
  let status: string | null = 'busy';
  let asked = 0;
  await page.route('**/api/costs', (route) => {
    asked += 1;
    return status ? route.fulfill({ status: 503, json: { status } }) : route.continue();
  });
  await open(page, `${live.url}/costs`, 'dark');
  await expect.poll(() => asked).toBeGreaterThan(0);
  await expect(page.getByText('Unknown: the costs have not been read.')).toBeVisible();
  status = null;
  empty(live.registry);
  repositories(live.registry);
  await expect(page.getByText('No session with a conversation is closed yet.')).toBeVisible({ timeout: 15_000 });
  status = 'unreadable';
  await expect(page.getByText('Unknown now: nothing was here at the last read.')).toBeVisible({ timeout: 15_000 });
});

test('D2: a read without an answer is said after 10 seconds, and no second one is asked meanwhile', async ({ page, live }) => {
  let asked = 0;
  await page.route('**/api/costs', () => { asked += 1; });
  await open(page, `${live.url}/costs`, 'dark');
  await expect.poll(() => asked).toBe(1);
  // Two more messages of the feed come, 5 seconds apart.
  await page.waitForTimeout(8000);
  expect(asked).toBe(1);
  await expect(page.getByText('The server does not answer the read of the costs')).toHaveText(
    'The server does not answer the read of the costs: close some other tabs of the console.', { timeout: 10_000 });
});

test('D3: All without any date of closure has the total and no bar', async ({ page, live }) => {
  await show(page, live, (registry) => {
    repositories(registry);
    closed(registry, 1, { days: null, usd: 5 });
  }, '?period=all');
  await expect(total(page)).toHaveText('5.00 $ 1 session closed in all');
  await expect(page.locator('.unit, .chart')).toHaveCount(0);
});

test('D8: the focus is not given back to a row that the reader has left', async ({ page, live }) => {
  await show(page, live);
  const link = row(page, 'export').getByRole('link');
  await link.focus();
  closed(live.registry, 15, { days: 0, usd: 2, name: 'job-new', repo: TOOLS });
  await expect(row(page, 'job-new')).toHaveCount(1);
  await link.blur();
  // Another message, which writes the page again.
  const line = page.locator('jc-connection p');
  const read = await line.innerText();
  await expect.poll(() => line.innerText(), { timeout: 15_000 }).not.toBe(read);
  await expect(link).not.toBeFocused();
});

test('D7: Costs is the current view of the bar on its page, by its shape too, with its parameters', async ({ page, live }) => {
  await page.goto(`${live.url}/plans`);
  const link = page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Costs' });
  await expect(link).not.toHaveAttribute('aria-current');
  await link.click();
  await expect(page).toHaveTitle('Costs · jorch console');
  await expect(link).toHaveAttribute('aria-current', 'page');
  await expect(link).toHaveCSS('text-decoration-thickness', '3px');
  await page.goto(`${live.url}/costs?period=7`);
  await expect(link).toHaveAttribute('aria-current', 'page');
});

for (const theme of THEMES) {
  for (const width of [820, 360]) {
    test(`D8: axe finds nothing on a loaded page, ${theme} at ${width}`, async ({ page, live }) => {
      await page.setViewportSize({ width, height: 800 });
      await show(page, live, loaded, '?period=all', theme);
      await expect(names(page)).toHaveCount(10);
      const violations = async () => (await new AxeBuilder({ page: page as never }).analyze()).violations
        .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
      expect(await violations()).toEqual([]);
    });
  }
}

test('D8: at 360 px only the bars scroll sideways, opened at the last day, and every control is 44 px high', async ({ page, live }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await show(page, live, (registry) => {
    loaded(registry);
    closed(registry, 15, { days: 0, usd: 12345.67, whole: false, minutes: 9000, name: 'a-very-long-name-of-a-plan-that-goes-on' });
  });
  await expect(names(page)).toHaveCount(10);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  for (const panel of await page.locator('#content .panel').all()) {
    expect(await panel.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
  }
  const place = () => chart(page).evaluate((element) => [element.scrollWidth - element.clientWidth, element.scrollLeft]);
  const [hidden, at] = await place();
  expect(hidden).toBeGreaterThan(0);
  expect(Math.abs(hidden - at)).toBeLessThanOrEqual(1);
  const controls = page.locator('#content :is(button, a, select, input)');
  expect(await controls.count()).toBeGreaterThan(10);
  for (const control of await controls.all()) {
    const box = (await control.boundingBox())!;
    expect(box.height, await control.evaluate((element) => element.outerHTML.slice(0, 80))).toBeGreaterThanOrEqual(44);
    expect(box.x + box.width).toBeLessThanOrEqual(360);
  }
  // Another period has other bars: at their end again.
  await chart(page).evaluate((element) => { element.scrollLeft = 0; });
  await period(page, '7 days').click();
  await expect(bars(page)).toHaveCount(7);
  await period(page, '14 days').click();
  await expect(bars(page)).toHaveCount(14);
  await expect.poll(async () => Math.abs((await place())[0] - (await place())[1])).toBeLessThanOrEqual(1);
});

test('D8: an update takes neither the focus, the typed text, the rows shown nor the place of the bars', async ({ page, live }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await show(page, live);
  await page.getByRole('button', { name: 'Show all 12' }).click();
  await search(page).pressSequentially('job ');
  await chart(page).evaluate((element) => { element.scrollLeft = 30; });
  closed(live.registry, 15, { days: 0, usd: 2, name: 'job-new', repo: TOOLS });
  await expect(row(page, 'job-new')).toHaveCount(1);
  await expect(search(page)).toBeFocused();
  await expect(search(page)).toHaveValue('job ');
  await expect(rows(page)).toHaveCount(7);
  expect(await chart(page).evaluate((element) => element.scrollLeft)).toBe(30);
  await search(page).fill('');
  await expect(rows(page)).toHaveCount(13);
  // A row that an update moves keeps the focus.
  await header(page, 'Cost').getByRole('button').click();
  const link = row(page, 'export').getByRole('link');
  await link.focus();
  live.registry.exec(`UPDATE session SET cost = '{"usd":0.5,"models":{},"whole":true}' WHERE address = 'S1'`);
  await expect(row(page, 'export').locator('td.cost')).toContainText('0.50 $');
  await expect(names(page).nth(11)).toHaveText('export');
  await expect(link).toBeFocused();
});

test('D8: a focused row that an update takes out of the first ones gives the focus to "Show all"', async ({ page, live }) => {
  await show(page, live);
  await row(page, 'export').getByRole('link').focus();
  await expect(rows(page)).toHaveCount(10);
  await header(page, 'Cost').getByRole('button').click();
  await row(page, 'export').getByRole('link').focus();
  live.registry.exec(`UPDATE session SET cost = '{"usd":0.5,"models":{},"whole":true}' WHERE address = 'S1'`);
  await expect(row(page, 'export')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Show all 12' })).toBeFocused();
});

test('D4: with 10 rows, there is no "Show all"', async ({ page, live }) => {
  await show(page, live, (registry) => {
    repositories(registry);
    for (let id = 1; id <= 10; id += 1) closed(registry, id);
  });
  await expect(rows(page)).toHaveCount(10);
  await expect(page.getByRole('button', { name: /^Show/ })).toHaveCount(0);
  closed(live.registry, 11);
  await expect(page.getByRole('button', { name: 'Show all 11' })).toBeVisible();
});

test('D8: a focused row whose session is reopened, with no "Show all", gives the focus to the title', async ({ page, live }) => {
  await show(page, live, (registry) => {
    repositories(registry);
    closed(registry, 1);
    closed(registry, 2);
  });
  await row(page, 'job-1').getByRole('link').focus();
  live.registry.exec(`UPDATE session SET state = 'active' WHERE address = 'S1'`);
  await expect(rows(page)).toHaveCount(1);
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused();
});

test('D2: the page asks again at each message with its ETag, and an unchanged answer writes nothing', async ({ page, live }) => {
  test.setTimeout(60_000);
  await listen(page);
  const seen = answersOf(page, '/api/costs');
  await show(page, live);
  await expect(connection(page)).toContainText('Live');
  await twoUnchanged(page, seen);
});
