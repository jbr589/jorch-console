// Judges of the banner of Sessions, the details beside its titles and the number in the menu, on made-up registries.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { Page, expect } from '@playwright/test';
import {
  addAcknowledgement, addGate, addInstruction, addNotice, addPlan, addQueued, addRun, addSession, dead, empty, makeRepo, orchestrator,
} from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { THEMES, barBox, connection, open } from './support/site';

const TITLE = 'Sessions · jorch console';
const MINUTE = 60_000;
const GROUPS = [
  ['◆', 'for you', 'Waiting for you'], ['!!', 'stuck', 'Stuck'], ['▶', 'working', 'Working'], ['‖', 'at rest', 'At rest'], ['≡', 'queued', 'Queue'],
] as const;
const TONES = ['blocked', 'failed', 'working', 'idle', 'awaiting-ci'];

const banner = (page: Page) => page.getByRole('navigation', { name: 'Groups' });
const buttons = (page: Page) => banner(page).getByRole('button');
const button = (page: Page, word: string) => banner(page).getByRole('button', { name: new RegExp(` ${word}$`) });
const region = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
const title = (page: Page, name: string) => region(page, name).getByRole('heading', { level: 2 });
const detail = (page: Page, name: string) => region(page, name).locator('.head p');
const menu = (page: Page) => page.getByRole('navigation', { name: 'Views' }).locator('a[href="/sessions"]');
const bottomOfLine = (page: Page) => page.locator('jc-connection p').evaluate((line) => line.getBoundingClientRect().bottom);
const scrollToEnd = (page: Page) => page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
const tones = (page: Page) => buttons(page).evaluateAll((all) => all.map((one) => one.getAttribute('data-tone')));

interface Numbers { gates?: number; stuck?: number; working?: number; rest?: number; queued?: number }

/**
 * An orchestrator, which counts at rest, and so many of each: gates, each of a session at rest, interrupted runs, runs at work,
 * runs at rest, and plans queued for a repository that is not there, which gives Waiting for you one entry for it and one for the other one.
 */
function loaded(registry: any, { gates = 0, stuck = 0, working = 0, rest = 0, queued = 0 }: Numbers) {
  orchestrator(registry, { turn: 0 });
  let id = 1;
  const run = (session: object) => {
    id += 1;
    addPlan(registry, id, `plan-${id}`);
    addSession(registry, `S${id}`, session);
    addRun(registry, `S${id}`, id);
    return id;
  };
  for (let n = 0; n < gates; n += 1) {
    const plan = run({ turn: 0 });
    addGate(registry, `S${plan}`, { plan });
  }
  for (let n = 0; n < stuck; n += 1) run({ process: dead() });
  for (let n = 0; n < working; n += 1) run({});
  for (let n = 0; n < rest; n += 1) run({ turn: 0 });
  for (let n = 0; n < queued; n += 1) addQueued(registry, 100 + n, `queued-${n}`, { repo: '/made/up/pear', revision: 'a1' });
}

/** Two digits in every group: 12 or more. */
const MANY: Numbers = { gates: 12, stuck: 12, working: 12, rest: 12, queued: 12 };

async function show(page: Page, live: Live, write: (registry: any) => void, theme: 'dark' | 'light' = 'dark', path = '/sessions') {
  empty(live.registry);
  write(live.registry);
  await open(page, live.url + path, theme);
}

/** Each number of the banner is the one of the title of its group, and "unknown" is `?`. */
async function sameAsTitles(page: Page) {
  await expect.poll(async () => {
    const titles = await Promise.all(GROUPS.map(async ([, word, name]) => `${(await title(page, name).innerText()).split(': ')[1]} ${word}`));
    const names = await buttons(page).evaluateAll((all) => all.map((one) => {
      const copy = one.cloneNode(true) as HTMLElement;
      copy.querySelectorAll('[aria-hidden]').forEach((hidden) => hidden.remove());
      return copy.textContent!.replace(/\s+/g, ' ').trim();
    }));
    return JSON.stringify(names) === JSON.stringify(titles) ? 'same' : JSON.stringify({ names, titles });
  }).toBe('same');
}

test('D1: five buttons, each with its sign, its number and its word, the numbers those of the titles also under the open page', async ({ page, live }) => {
  await show(page, live, (registry) => loaded(registry, { gates: 1, stuck: 2, working: 3, rest: 4, queued: 6 }));
  await expect(buttons(page)).toHaveText([/^◆ 3\s*for you$/, /^!! 2\s*stuck$/, /^▶ 3\s*working$/, /^‖ 6\s*at rest$/, /^≡ 6\s*queued$/]);
  for (const [n, name] of ['3 for you', '2 stuck', '3 working', '6 at rest', '6 queued'].entries()) {
    await expect(buttons(page).nth(n)).toHaveAccessibleName(name);
  }
  expect(await tones(page)).toEqual(TONES);
  await sameAsTitles(page);
  // Between the title of the page and the line of the connection.
  const tops = await Promise.all(['h1', 'jc-connection nav', 'jc-connection p'].map((one) => page.locator(one).evaluate((e) => e.getBoundingClientRect().top)));
  expect(tops).toEqual([...tops].sort((a, b) => a - b));

  live.registry.exec(`UPDATE session SET turn = 0 WHERE address IN (SELECT address FROM session WHERE turn = 1 AND type = 'run' AND address = 'S5')`);
  await expect(button(page, 'working')).toHaveAccessibleName('2 working');
  await expect(button(page, 'at rest')).toHaveAccessibleName('7 at rest');
  live.registry.exec(`UPDATE gate SET state = 'decided', answer = 'Whip', decided_at = 1 WHERE type = 'arbitration'`);
  await expect(button(page, 'for you')).toHaveAccessibleName('2 for you');
  await sameAsTitles(page);
});

for (const width of [820, 360]) {
  test(`D1: at ${width} px, a click or Enter brings the title under the line, or the page to its end, also a second time`, async ({ page, live }) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: 800 });
    await show(page, live, (registry) => loaded(registry, { gates: 3, stuck: 4, working: 4, rest: 3, queued: 1 }));
    const landed: Record<string, string> = {};
    /** Where the title of `name` has stopped, once it has the focus. */
    const arrives = async (name: string) => {
      await expect(title(page, name)).toBeFocused();
      await expect(page).toHaveURL(`${live.url}/sessions`);
      const gap = await title(page, name).evaluate((h2) => h2.getBoundingClientRect().top) - await bottomOfLine(page);
      const atEnd = await page.evaluate(() => scrollY >= document.documentElement.scrollHeight - innerHeight - 1);
      if (Math.abs(gap - 16) <= 1) return 'under the line';
      expect({ name, atEnd, below: gap > 16 }).toEqual({ name, atEnd: true, below: true });
      return 'end of the page';
    };
    for (const [, word, name] of GROUPS) {
      for (const press of ['click', 'Enter']) {
        await page.evaluate(() => scrollTo(0, 0));
        const go = () => (press === 'click' ? button(page, word).click() : button(page, word).press('Enter'));
        await go();
        landed[name] = await arrives(name);
        const at = await page.evaluate(() => scrollY);
        await page.evaluate(() => scrollBy(0, -150));
        expect(await page.evaluate(() => scrollY)).not.toBe(at);
        await go();
        expect(await arrives(name)).toBe(landed[name]);
        expect(await page.evaluate(() => scrollY)).toBe(at);
      }
    }
    // Both endings are met.
    expect([landed['Waiting for you'], landed['Stuck'], landed['Working'], landed['Queue']])
      .toEqual(['under the line', 'under the line', 'under the line', 'end of the page']);
  });

  test(`D1: at ${width} px, the next Tab goes to the first link of Stuck, and Back from a run finds the place of the reader`, async ({ page, live }) => {
    await page.setViewportSize({ width, height: 800 });
    await show(page, live, (registry) => loaded(registry, { gates: 3, stuck: 6, working: 4, rest: 3 }));
    await button(page, 'stuck').click();
    await expect(title(page, 'Stuck')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(region(page, 'Stuck').getByRole('link').first()).toBeFocused();

    await button(page, 'stuck').press('Enter');
    await expect(title(page, 'Stuck')).toBeFocused();
    await page.evaluate(() => scrollBy(0, 300));
    // A link that is in view under the line: the click does not scroll to it.
    const line = await bottomOfLine(page);
    const links = page.locator('#content section h3 a');
    const tops = await links.evaluateAll((all) => all.map((one) => one.getBoundingClientRect().top));
    const link = links.nth(tops.findIndex((top) => top > line + 20 && top < 700));
    const at = await page.evaluate(() => scrollY);
    await link.click();
    await expect(page).toHaveURL(/\/sessions\/S\d+$/);
    await expect(page.getByRole('heading', { name: 'Closure' })).toBeVisible();
    await page.goBack();
    await expect(page).toHaveURL(`${live.url}/sessions`);
    await expect.poll(() => page.evaluate(() => scrollY)).toBe(at);
    await page.waitForTimeout(500); // and it stays there
    expect(await page.evaluate(() => scrollY)).toBe(at);
  });
}

/** What is wrong in the boxes of the banner: a text that leaves its button or takes two rows, a button out of the window. */
const faults = (page: Page) => buttons(page).evaluateAll((all) => all.flatMap((one, n) => {
  const box = one.getBoundingClientRect();
  const found: string[] = [];
  if (box.left < 0 || box.right > document.documentElement.clientWidth) found.push(`button ${n} out of the window`);
  const walker = document.createTreeWalker(one, NodeFilter.SHOW_TEXT);
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    if (!text.textContent!.trim() || text.parentElement!.closest('.sr-only')) continue;
    const range = document.createRange();
    range.selectNodeContents(text);
    const rects = [...range.getClientRects()].filter((rect) => rect.width > 0);
    if (new Set(rects.map((rect) => Math.round(rect.top))).size > 1) found.push(`button ${n}: "${text.textContent}" on two rows`);
    for (const rect of rects) {
      if (rect.left < box.left || rect.right > box.right || rect.top < box.top || rect.bottom > box.bottom) {
        found.push(`button ${n}: "${text.textContent}" out of its box`);
      }
    }
  }
  return found;
}));
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
/** For each button: whether its word is under its number, or beside it on one line. */
const shapes = (page: Page) => buttons(page).evaluateAll((all) => all.map((one) => {
  const number = one.querySelector('.number')!.getBoundingClientRect();
  const word = one.lastElementChild!.getBoundingClientRect();
  if (word.top >= number.bottom - 1) return 'under';
  return Math.abs(word.top + word.height / 2 - number.top - number.height / 2) <= 3 && word.left >= number.right ? 'one line' : 'other';
}));
const rows = (page: Page) => buttons(page).evaluateAll((all) => new Set(all.map((one) => Math.round(one.getBoundingClientRect().top))).size);
const five = (shape: string) => Array(5).fill(shape);

async function judge(page: Page, width: number) {
  await page.setViewportSize({ width, height: 800 });
  await expect.poll(() => faults(page), { message: `at ${width}` }).toEqual([]);
  expect(await overflow(page), `at ${width}`).toBeLessThanOrEqual(0);
  if (width >= 768) expect(await shapes(page), `at ${width}`).toEqual(five('one line'));
  else expect(await shapes(page), `at ${width}`).toEqual(five('under'));
  expect(await rows(page), `at ${width}`).toBe(width < 340 ? 2 : 1);
}
const WIDTHS = [820, 768, 767, 640, 360, 340, 339, 320, 260];

test('D2: with numbers of two digits, every sign, number and word is whole in its button at every width', async ({ page, live }) => {
  await show(page, live, (registry) => loaded(registry, MANY));
  for (const [, word] of GROUPS) await expect(button(page, word)).toHaveAccessibleName(new RegExp(`^\\d\\d ${word}$`));
  for (const width of WIDTHS) await judge(page, width);
});

test('D2: with every number unknown, every sign, number and word is whole in its button at every width', async ({ page, live }) => {
  await page.route('**/api/overview?changes', () => {});
  await page.goto(`${live.url}/sessions`);
  await expect(buttons(page)).toHaveCount(5);
  for (const width of WIDTHS) await judge(page, width);
});

test('D2: with a larger font of the browser, the layout follows it, and no word is cut', async ({ page, live }) => {
  const browser = await page.context().newCDPSession(page);
  await browser.send('Page.enable');
  await show(page, live, (registry) => loaded(registry, MANY));
  const cases = [
    { font: 18, width: 768, rows: 1 }, { font: 20, width: 820, rows: 1 }, { font: 20, width: 360, rows: 2 },
  ];
  for (const unknown of [false, true]) {
    if (unknown) {
      await page.route('**/api/overview?changes', () => {});
      await page.reload();
      await expect(button(page, 'stuck')).toHaveAccessibleName('unknown stuck');
    }
    for (const one of cases) {
      await browser.send('Page.setFontSizes', { fontSizes: { standard: one.font } });
      await page.setViewportSize({ width: one.width, height: 800 });
      await expect(page.locator('html')).toHaveCSS('font-size', `${one.font}px`);
      await expect.poll(() => faults(page), { message: `${one.font} px at ${one.width}` }).toEqual([]);
      expect(await shapes(page), `${one.font} px at ${one.width}`).toEqual(five('under'));
      expect(await rows(page), `${one.font} px at ${one.width}`).toBe(one.rows);
      expect(await banner(page).evaluate((nav) => nav.getBoundingClientRect().right), 'the banner in the window').toBeLessThanOrEqual(one.width);
    }
  }
});

for (const [width, height] of [[820, 139], [360, 147]]) {
  test(`D2: at ${width} px, scrolled to the end, the banner and the line stay under the bar, ${height} px in all`, async ({ page, live }) => {
    await page.setViewportSize({ width, height: 480 }); // 30rem: the lowest window that has the banner
    await show(page, live, (registry) => loaded(registry, MANY));
    await scrollToEnd(page);
    await expect(banner(page)).toBeInViewport({ ratio: 1 });
    await expect(page.locator('jc-connection p')).toBeInViewport({ ratio: 1 });
    expect((await banner(page).boundingBox())!.y).toBeGreaterThanOrEqual((await barBox(page)).bottom);
    expect(Math.abs(await bottomOfLine(page) - height)).toBeLessThanOrEqual(1);
  });
}

/** The line of the connection, with the room that it keeps, and the height of what sticks under the bar. */
const lineBox = (page: Page) => page.locator('jc-connection p').evaluate((line) => {
  const { marginTop, marginBottom, paddingTop, paddingBottom } = getComputedStyle(line);
  return { marginTop, marginBottom, paddingTop, paddingBottom, height: line.getBoundingClientRect().height, host: line.parentElement!.offsetHeight };
});

test('D3: in a window under 30rem high there is no banner, and the line is as on the other pages, which do not change', async ({ page, live }) => {
  await show(page, live, (registry) => loaded(registry, { gates: 1 }), 'dark', '/plans');
  for (const width of [820, 360]) {
    await page.setViewportSize({ width, height: 800 });
    const today = await lineBox(page);
    expect(today).toMatchObject({ marginTop: '8px', marginBottom: '8px', paddingTop: '8px', paddingBottom: '8px' });
    for (const path of ['/plans', '/ideas', '/sessions/S2']) {
      await open(page, live.url + path, 'dark');
      await expect(banner(page)).toHaveCount(0);
      expect(await lineBox(page), path).toEqual(today);
    }
    await open(page, `${live.url}/sessions`, 'dark');
    await expect(banner(page)).toBeVisible();
    for (const height of [479, 360]) {
      await page.setViewportSize({ width, height });
      await expect(banner(page)).toBeHidden();
      await expect.poll(() => lineBox(page), { message: `${width} × ${height}` }).toEqual(today);
      await expect(title(page, 'Waiting for you')).toHaveText('Waiting for you: 1');
    }
    await page.setViewportSize({ width, height: 480 });
    await expect(banner(page)).toBeVisible();
    await open(page, `${live.url}/plans`, 'dark');
  }
});

test('D4: before any read, five numbers unknown, each with its name and the tone of at rest', async ({ page, live }) => {
  await page.route('**/api/overview?changes', () => {});
  await page.goto(`${live.url}/sessions`);
  await expect(buttons(page)).toHaveText(GROUPS.map(([sign, word]) => new RegExp(`^${sign} \\?unknown\\s*${word}$`)));
  for (const [n, [, word]] of GROUPS.entries()) await expect(buttons(page).nth(n)).toHaveAccessibleName(`unknown ${word}`);
  expect(await tones(page)).toEqual(Array(5).fill('idle'));
});

test('D4: a number of 0 has the tone of at rest, and once the server has stopped a number stays as its title keeps it', async ({ page, live }) => {
  await show(page, live, (registry) => loaded(registry, { stuck: 2 }));
  await expect(button(page, 'for you')).toHaveAccessibleName('0 for you');
  expect(await tones(page)).toEqual(['idle', 'failed', 'idle', 'idle', 'idle']);
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  await expect(button(page, 'for you')).toHaveAccessibleName('unknown for you');
  await expect(button(page, 'stuck')).toHaveAccessibleName('2 stuck');
  await expect(button(page, 'at rest')).toHaveAccessibleName('1 at rest');
  await sameAsTitles(page);
  expect(await tones(page)).toEqual(['idle', 'failed', 'idle', 'idle', 'idle']);
});

/** A run in the session of `id`, its last sign of life so many minutes ago, or unknown. */
function signed(registry: any, id: number, minutes: number | null, session: object = {}) {
  addPlan(registry, id, `plan-${id}`);
  // Half a minute more: the text stays the same for as long as the test reads it.
  addSession(registry, `S${id}`, { turn_at: minutes === null ? null : Date.now() - (minutes + .5) * MINUTE, ...session });
  addRun(registry, `S${id}`, id);
}

test.describe('on schema 5, whose repositories need no more than git', () => {
  test.use({ schema: 5 });
  const cleanups: (() => void)[] = [];
  test.afterEach(() => cleanups.splice(0).reverse().forEach((cleanup) => cleanup()));

  test('D5: beside the titles, the oldest question of a gate, the oldest known sign of life, and the plans that wait for you', async ({ page, live }) => {
    const repo = makeRepo({ after: (cleanup: () => void) => cleanups.push(cleanup) });
    await show(page, live, (registry) => {
      writeFileSync(join(registry.dir, 'config.json'), '{"slots":1}');
      orchestrator(registry, { turn: 0, turn_at: null });
      // Two gates, at rest: the oldest one 41 minutes ago.
      for (const [id, minutes] of [[2, 12], [3, 41]]) {
        signed(registry, id, null, { turn: 0 });
        addGate(registry, `S${id}`, { plan: id, asked_at: Date.now() - (minutes + .5) * MINUTE });
      }
      // Older than both, and no gate: an instruction that S4 is late to acknowledge.
      signed(registry, 4, 87, { turn: 0 });
      addInstruction(registry, 1, { blocks: 'push' }); // it holds no launch
      addAcknowledgement(registry, 1, 'S2');
      addAcknowledgement(registry, 1, 'S3');
      addNotice(registry, 'S4', 'instruction', 'I1', { signalled: 1, at: Date.now() - 300 * MINUTE });
      addNotice(registry, 'H', 'late', 'S4');
      signed(registry, 5, 9, { turn: 0 });
      signed(registry, 6, 130, { process: dead() });
      signed(registry, 7, null, { process: dead() });
      signed(registry, 8, 3, { process: dead() });
      // Older than every other, and at work by its task in the background: Stuck and At rest do not count it.
      signed(registry, 9, 200, { turn: 0, background: '["graft"]' });
      // Two plans whose file has changed, and one that waits for the only slot, which the human frees: the holders wait for them.
      for (const [id, name] of [[20, 'sowing'], [21, 'weeding'], [22, 'grafting']] as const) {
        addQueued(registry, id, name, { repo: repo.dir, revision: repo.plan(name) });
      }
      for (const name of ['weeding', 'grafting']) repo.plan(name, 'sowing');
    });
    await expect(detail(page, 'Waiting for you')).toHaveText('Oldest question: 41 min ago.');
    await expect(region(page, 'Waiting for you')).toContainText(/Late to acknowledge: I1\. Since: .*, 5 h \d+ min ago\./);
    // The clock has its date before it when the sign is of the day before, as from midnight to 03:20.
    await expect(region(page, 'Working')).toContainText(/Last sign of life: (?:\d{1,2} \w+ \d{4}, )?\d\d:\d\d, 3 h 20 min ago\./);
    await expect(detail(page, 'Stuck')).toHaveText('Oldest sign of life: 2 h 10 min ago.');
    await expect(detail(page, 'At rest')).toHaveText('Oldest sign of life: 1 h 27 min ago.');
    await expect(region(page, 'Queue').locator(':scope > ul > li').filter({ hasText: 'sowing' }).first()).toContainText('≡No free slot');
    await expect(region(page, 'Queue')).toContainText('Waits for: a free slot. Next: you.');
    await expect(detail(page, 'Queue')).toHaveText('Waits for you: 2.');
    await expect(detail(page, 'Working')).toHaveCount(0);
    await expect(page.locator('#content .head p')).toHaveCount(4);
    // Beside the title when there is room, under it when there is none.
    await page.setViewportSize({ width: 820, height: 800 });
    const boxes = async () => [(await title(page, 'Stuck').boundingBox())!, (await detail(page, 'Stuck').boundingBox())!];
    let [name, said] = await boxes();
    expect(said.x).toBeGreaterThan(name.x + name.width);
    expect(said.y).toBeLessThan(name.y + name.height);
    await page.setViewportSize({ width: 260, height: 800 });
    [name, said] = await boxes();
    expect(said.y).toBeGreaterThanOrEqual(name.y + name.height);
  });
});

test('D5: nothing is said beside a title when nothing is known', async ({ page, live }) => {
  const said = page.locator('#content .head p');
  await page.route('**/api/overview?changes', (route) => route.abort());
  await page.goto(`${live.url}/sessions`);
  await expect(connection(page)).toContainText('Disconnected');
  await expect(said).toHaveCount(0);
  await page.unroute('**/api/overview?changes');
  // Read, with nothing in any group; then with sessions whose sign is unknown, a question that no gate asks, and a plan that
  // can start.
  await show(page, live, orchestrator);
  live.registry.exec(`UPDATE session SET turn_at = NULL`);
  await expect(title(page, 'Stuck')).toHaveText('Stuck: 0');
  await expect(said).toHaveCount(0);
  signed(live.registry, 2, null, { turn: 0 });
  signed(live.registry, 3, null, { process: dead() });
  addInstruction(live.registry, 1);
  addNotice(live.registry, 'S2', 'instruction', 'I1', { signalled: 1 });
  addNotice(live.registry, 'H', 'late', 'S2');
  await expect(title(page, 'Waiting for you')).toHaveText('Waiting for you: 1');
  await expect(title(page, 'Stuck')).toHaveText('Stuck: 1');
  await expect(title(page, 'At rest')).toHaveText('At rest: 2');
  await expect(said).toHaveCount(0);
});

/** Two entries that wait, on a live run. */
function two(registry: any) {
  orchestrator(registry);
  signed(registry, 2, 1);
  addGate(registry, 'S2', { plan: 2 });
  addGate(registry, 'S1', { plan: 2, type: 'go', subject: '', question: 'Give the go?' });
}
const PAGES_OF_THE_MENU = [['/sessions', TITLE], ['/plans', 'Plans · jorch console'], ['/ideas', 'Ideas · jorch console'], ['/costs', 'Costs · jorch console'], ['/sessions/S2', 'S2 · jorch console']];

test('D6: every live page has the number in the menu, which changes under it; only Sessions has it in the title of the tab', async ({ page, live }) => {
  test.setTimeout(60_000);
  for (const [path, name] of PAGES_OF_THE_MENU) {
    await show(page, live, two, 'dark', path);
    const tab = path === '/sessions' ? [`(2) ${name}`, `(1) ${name}`] : [name, name];
    await expect(menu(page), path).toHaveText('Sessions (2)');
    await expect(menu(page)).toHaveAccessibleName('Sessions (2)');
    await expect(page).toHaveTitle(tab[0]);
    live.registry.exec(`UPDATE gate SET state = 'decided', answer = 'Whip', decided_at = 1 WHERE type = 'arbitration'`);
    await expect(menu(page), path).toHaveText('Sessions (1)');
    await expect(page).toHaveTitle(tab[1]);
    live.registry.exec(`UPDATE gate SET state = 'decided', answer = 'Whip', decided_at = 1`);
    await expect(menu(page), path).toHaveText('Sessions');
    await expect(page).toHaveTitle(name);
  }
});

test('D6: the number leaves the menu once the server has stopped, and on Concepts after a live page', async ({ page, live }) => {
  for (const [path] of PAGES_OF_THE_MENU) {
    await show(page, live, two, 'dark', path);
    await expect(menu(page), path).toHaveText('Sessions (2)');
    await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Concepts' }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('jorch concepts');
    await expect(menu(page), path).toHaveText('Sessions');
    await open(page, live.url + path, 'dark');
    await expect(menu(page), path).toHaveText('Sessions (2)');
    await live.stop();
    await expect(connection(page)).toContainText('Disconnected');
    await expect(menu(page), path).toHaveText('Sessions');
    await live.start();
  }
});

test.describe('a site built again', () => {
  test.use({ rebuilt: true });

  test('D6: a page out of date has no number in its menu', async ({ page, live }) => {
    test.setTimeout(90_000);
    const index = join(live.site, 'index.html');
    const own = readFileSync(index, 'utf8');
    for (const [path] of PAGES_OF_THE_MENU) {
      writeFileSync(index, own);
      await show(page, live, two, 'dark', path);
      await expect(menu(page), path).toHaveText('Sessions (2)');
      writeFileSync(index, own.replace(/main-[^"]+\.js/g, 'main-OTHER.js'));
      await expect(connection(page)).toHaveText('«Page out of date', { timeout: 15_000 });
      await expect(menu(page), path).toHaveText('Sessions');
    }
  });
});

/** The font of the system stack here, and DejaVu Sans, in which the CI draws: wider, and it must be installed. */
for (const font of ['of the system', 'DejaVu Sans']) {
  test(`D6: at 360 px the five views are whole in their row with "Sessions (12)", without scrolling, in the font ${font}`, async ({ page, live }) => {
    await page.setViewportSize({ width: 360, height: 800 });
    await show(page, live, (registry) => loaded(registry, { gates: 12 }));
    const nav = page.getByRole('navigation', { name: 'Views' });
    const links = nav.getByRole('link');
    await expect(menu(page)).toHaveText('Sessions (12)');
    if (font === 'DejaVu Sans') {
      await page.evaluate(() => document.documentElement.style.setProperty('--font-ui', '"DejaVu Sans"'));
      // A family that is not installed falls back without a word: the browser is asked what it has drawn each link with.
      const cdp = await page.context().newCDPSession(page);
      await cdp.send('DOM.enable');
      await cdp.send('CSS.enable');
      // It answers with what is already laid out, the old font until the browser has drawn a frame: asked until it has drawn.
      await expect.poll(async () => {
        const { root } = await cdp.send('DOM.getDocument');
        const { nodeIds } = await cdp.send('DOM.querySelectorAll', { nodeId: root.nodeId, selector: 'nav[aria-label="Views"] a' });
        return Promise.all(nodeIds.map(async (nodeId) =>
          (await cdp.send('CSS.getPlatformFontsForNode', { nodeId })).fonts.map((used) => used.postScriptName).join()));
      }, { message: 'DejaVu Sans must be installed' }).toEqual(['DejaVuSans', 'DejaVuSans-Bold', 'DejaVuSans', 'DejaVuSans', 'DejaVuSans']);
      await expect(links.nth(1)).toHaveCSS('font-weight', '600');
    }
    const row = (await nav.boundingBox())!;
    for (const name of ['Concepts', 'Sessions (12)', 'Plans', 'Ideas', 'Costs']) {
      const link = nav.getByRole('link', { name });
      const box = (await link.boundingBox())!;
      expect(box.x, name).toBeGreaterThanOrEqual(row.x);
      expect(box.x + box.width, name).toBeLessThanOrEqual(row.x + row.width);
      expect(box.height, name).toBeLessThanOrEqual(33);
    }
    expect(row.x + row.width).toBeLessThanOrEqual(360);
    expect(await nav.evaluate((element) => [element.scrollWidth - element.clientWidth, element.scrollLeft])).toEqual([0, 0]);
    for (const link of await links.all()) await expect(link).toHaveCSS('font-size', '13px');
  });
}

test('D6: the links of the views take 13 px under 480 px, and 14 px from there', async ({ page }) => {
  const links = page.getByRole('navigation', { name: 'Views' }).getByRole('link');
  await open(page, '/', 'dark');
  await expect(links).toHaveCount(5);
  for (const [width, size] of [[479, '13px'], [480, '14px']] as const) {
    await page.setViewportSize({ width, height: 800 });
    for (const link of await links.all()) await expect(link, `at ${width}`).toHaveCSS('font-size', size);
  }
});

for (const theme of THEMES) {
  for (const width of [820, 360]) {
    test(`D7: axe finds nothing on the banner and the details, ${theme} at ${width}`, async ({ page, live }) => {
      await page.setViewportSize({ width, height: 800 });
      await show(page, live, (registry) => loaded(registry, { gates: 2, stuck: 2, working: 2, rest: 2, queued: 2 }), theme);
      await expect(page.locator('#content .head p')).not.toHaveCount(0);
      const violations = async () => (await new AxeBuilder({ page: page as never }).analyze()).violations
        .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
      expect(await violations()).toEqual([]);
      await button(page, 'stuck').press('Enter');
      await expect(title(page, 'Stuck')).toBeFocused();
      expect(await violations()).toEqual([]);
      // And with numbers of 0 and unknown ones.
      await live.stop();
      await expect(connection(page)).toContainText('Disconnected');
      expect(await violations()).toEqual([]);
    });
  }
}
