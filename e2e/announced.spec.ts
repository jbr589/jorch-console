// Judges of a go that is only announced, apart under the list of Waiting for you, and of a go given in writing on the page of its run.
import AxeBuilder from '@axe-core/playwright';
import { Page, expect } from '@playwright/test';
import {
  CLOSURE, T, addEvent, addGate, addGo, addPlan, addReport, addRun, addSession, dead, empty, liveRun, orchestrator,
} from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { THEMES, Theme, open } from './support/site';

async function show(page: Page, live: Live, write: (registry: any) => void, path = '/sessions', theme: Theme = 'dark') {
  empty(live.registry);
  write(live.registry);
  await open(page, `${live.url}${path}`, theme);
}

const waiting = (page: Page) => page.getByRole('region', { name: /^Waiting for you:/ });
const entries = (page: Page) => waiting(page).locator(':scope > ul > li');
const title = (page: Page) => waiting(page).getByRole('heading', { level: 3, name: /^Announced, waits for nobody:/ });
const list = (page: Page) => waiting(page).getByRole('list', { name: /^Announced, waits for nobody:/ });
const announced = (page: Page) => list(page).locator(':scope > li');
const LATE = { timeout: 10_000 };

/** A go that the orchestrator has announced: no question was on screen. */
const announce = (registry: any, id: number, row = {}) => addGate(registry, 'S1', {
  id, type: 'go', plan: 1, revision: 'a1b2c3', subject: '', question: 'Go for pruning?', options: '[]', asks: 0, ...row,
});
const need = (registry: any, id: number, row = {}) =>
  announce(registry, id, { plan: null, target: `need ${id}`, question: 'A talk about the far row?', ...row });

/** The run of `pruning`, in S2, has reported blocked and its go is withdrawn: it needs a new go. */
function withoutGo(registry: any) {
  liveRun(registry, { session: { state: 'reported' }, plan: { state: 'no go' } });
  addReport(registry, 'S2', 'blocked');
}

test('D2: an announced go is in no count and is not said, and the entry of its plan has one more line while it is shown', async ({ page, live }) => {
  await show(page, live, (registry) => {
    withoutGo(registry);
    // Older than the question: it would be the oldest one.
    need(registry, 4, { asked_at: T });
    addGate(registry, 'S1', { id: 5, subject: 'row', asked_at: Date.now() - 65_000 });
  });
  const counted = async () => {
    await expect(waiting(page).getByRole('heading', { level: 2 })).toHaveText('Waiting for you: 2');
    await expect(entries(page)).toHaveCount(2);
    await expect(page).toHaveTitle('(2) Sessions · jorch console');
    await expect(page.locator('header').getByRole('link', { name: /^Sessions/ })).toHaveText('Sessions (2)');
    await expect(page.getByRole('navigation', { name: 'Groups' }).getByRole('button').first()).toHaveText(/2\s*for you/);
    await expect(waiting(page).locator('.head p')).toHaveText('Oldest question: 1 min ago.');
  };
  await counted();
  const lost = entries(page).filter({ hasText: 'needs a new go' });
  await expect(lost).not.toContainText('announced');
  announce(live.registry, 12);
  await expect(lost).toContainText('Its new go is announced: G12, below.', LATE);
  await expect(lost).toContainText('You: tell the orchestrator, S1 MAIN, in its window: ask a new go for pruning.');
  await expect(announced(page)).toHaveCount(2);
  await counted();
  await expect(page.getByRole('log').locator('p')).toHaveCount(0);
  live.registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
  await expect(list(page)).toHaveCount(0, LATE);
  await expect(lost).not.toContainText('announced');
  await expect(lost).toContainText('once the orchestrator is back');
});

test('D3: two announced gos apart, under their titles, without answers, and nothing without one', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    addPlan(registry, 1, 'pruning', { state: 'no go' });
  });
  await expect(entries(page)).toHaveText(['Nothing waits for you.']);
  await expect(title(page)).toHaveCount(0);
  await expect(waiting(page).getByRole('list')).toHaveCount(1);
  announce(live.registry, 12, { asked_at: Date.now() - 65_000 });
  need(live.registry, 13);
  await expect(title(page)).toHaveText('Announced, waits for nobody: 2', LATE);
  await expect(announced(page)).toHaveCount(2);
  await expect(entries(page)).toHaveText(['Nothing waits for you.']);
  // Under the list, in the same section.
  const below = async () => (await title(page).boundingBox())!.y > (await entries(page).boundingBox())!.y;
  expect(await below()).toBe(true);
  const [plan, talk] = [announced(page).nth(0), announced(page).nth(1)];
  for (const [one, gate] of [[plan, 'G12'], [talk, 'G13']] as const) {
    await expect(one.getByRole('heading', { level: 4 })).toHaveText(/^S1 MAIN\s*◇\s*announced$/);
    await expect(one.locator('[data-state-pill]')).toHaveAttribute('data-tone', 'idle');
    // No thick edge: the left one is as the right one.
    expect(await one.evaluate((node) => getComputedStyle(node).borderLeftWidth === getComputedStyle(node).borderRightWidth)).toBe(true);
    await expect(one).toContainText(`No question is on screen. To give this go, write “yes to ${gate}” in the window that this command opens: `
      + 'a bare yes counts only for the last message there.');
    await expect(one.locator('pre')).toHaveText(['jorch show S1']);
    await expect(one.locator('ol')).toHaveCount(0);
    await expect(one).not.toContainText('Answer in its window');
  }
  await expect(plan).toContainText('Go for pruning?');
  await expect(plan.locator('.quote')).toHaveCount(0);
  await expect(plan).toContainText('G12. Plan: pruning. Since: ');
  await expect(plan).toContainText('1 min ago.');
  await expect(talk.locator('.quote')).toHaveText(/As S1 asks it:\s*A talk about the far row\?/);
  await expect(talk).toContainText('G13. Plan: none. Since: ');
  await expect(list(page)).not.toContainText('Repository:');
  live.registry.exec(`UPDATE repo SET label = 'orchard'; INSERT INTO repo (path, trunk, label) VALUES ('/made/up/pear', 'dev', 'pear');
    UPDATE gate SET repo = '/made/up/pear' WHERE id = 13`);
  await expect(talk).toContainText('Repository: pear: /made/up/pear', LATE);
  await expect(plan).not.toContainText('Repository:');
  live.registry.exec("UPDATE gate SET state = 'decided' WHERE id = 12; UPDATE gate SET state = 'lapsed' WHERE id = 13");
  await expect(title(page)).toHaveCount(0, LATE);
  await expect(waiting(page).getByRole('list')).toHaveCount(1);
});

test('D3: an announced go that stays keeps the selected text, when one leaves before it and another comes', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    need(registry, 12);
    need(registry, 13, { question: 'A talk about the near row?' });
  });
  await expect(announced(page)).toHaveCount(2);
  const kept = announced(page).nth(1).getByText('A talk about the near row?');
  await kept.selectText();
  live.registry.exec("UPDATE gate SET state = 'lapsed' WHERE id = 12");
  need(live.registry, 14);
  await expect(announced(page)).toContainText(['G13. Plan', 'G14. Plan'], LATE);
  expect(await page.evaluate(() => String(getSelection()))).toBe('A talk about the near row?');
});

/** The run of `pruning` in S2, launched after its go, which `row` words. */
function launched(registry: any, row: Record<string, unknown>) {
  liveRun(registry);
  addGo(registry, 1, T, { id: 7, revision: 'a1b2c3', ...row });
  addEvent(registry, T + 5, 'S1', 'launch', 'S2');
}
const step = (page: Page, name: string) => page.locator('#content ol > li').filter({ has: page.getByRole('heading', { level: 3, name }) });

test('D5: a go given in writing has your words, by a yes, by the name of the plan, and so does a decision; a question does not change', async ({ page, live }) => {
  const written = [
    { row: { source: 'free', question: 'Go for pruning?', options: '[]', answer: 'yes to G7' }, question: 'Go for pruning?', words: 'yes to G7' },
    { row: { source: 'free', question: '', options: '[]', answer: 'go for pruning' }, question: 'none: no question was shown', words: 'go for pruning' },
  ];
  const go = step(page, 'Go');
  const field = (name: string, of = go) => of.locator('dl > div').filter({ has: page.locator('dt', { hasText: new RegExp(`^${name}$`) }) }).locator('dd');
  /** The words are under "You wrote:", not beside it, in a wide window and in a narrow one. */
  const stacked = async (of = go) => {
    const size = page.viewportSize()!;
    const [by, said] = [0, 1].map((index) => field('Your words', of).locator('.quote > p').nth(index));
    for (const width of [820, 360]) {
      await page.setViewportSize({ width, height: size.height });
      const [above, under] = [(await by.boundingBox())!, (await said.boundingBox())!];
      expect(under.y, `at ${width}`).toBeGreaterThanOrEqual(above.y + above.height);
      expect(under.x, `at ${width}`).toBe(above.x);
    }
    await page.setViewportSize(size);
  };
  for (const { row, question, words } of written) {
    await show(page, live, (registry) => launched(registry, row), '/sessions/S2');
    await expect(field('Question')).toHaveText(question);
    await expect(field('Your words').locator('.quote > p')).toHaveText(['You wrote:', words]);
    await stacked();
    await expect(field('Answer')).toHaveCount(0);
  }
  await show(page, live, (registry) => launched(registry, {}), '/sessions/S2');
  await expect(field('Question')).toContainText('Which graft for the old trees?');
  await expect(field('Answer')).toHaveText('Give the go');
  await expect(go).not.toContainText('Your words');
  await expect(go).not.toContainText('You wrote');
  // As `jorch decide` records it.
  await show(page, live, (registry) => {
    liveRun(registry);
    addGate(registry, 'S2', {
      id: 8, plan: 1, subject: 'row', source: 'free', question: '', options: '[]', state: 'decided', entry: 'Whip the old trees.',
      answer: 'Whip the old trees', decided_at: T + 10,
    });
  }, '/sessions/S2');
  const gate = step(page, 'Gate G8');
  await expect(field('Question', gate)).toHaveText('none: no question was shown');
  await expect(field('Your words', gate).locator('.quote > p')).toHaveText(['You wrote:', 'Whip the old trees']);
  await stacked(gate);
  await expect(field('Answer', gate)).toHaveCount(0);
});

const LONG = 'graft'.repeat(60);
for (const theme of THEMES) {
  for (const width of [820, 360]) {
    test(`D6: ${theme} at ${width}, an announced go and a written one: axe finds nothing and nothing is wider than the window`, async ({ page, live }) => {
      await page.setViewportSize({ width, height: 800 });
      const checked = async () => {
        const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations
          .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
        expect(violations).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
        // A panel clips what goes past it, and a box what goes past its own edge.
        const clipped = await page.locator('#content .panel').evaluateAll((panels) => panels.flatMap((panel) =>
          [...panel.querySelectorAll('*')].filter((node) => node.getBoundingClientRect().right > panel.getBoundingClientRect().right
            || (node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1)).map((node) => node.textContent)));
        expect(clipped).toEqual([]);
      };
      await show(page, live, (registry) => {
        withoutGo(registry);
        announce(registry, 12);
        need(registry, 13, { question: LONG });
        addSession(registry, 'S3', { name: LONG });
        addPlan(registry, 2, LONG);
        addRun(registry, 'S3', 2);
        announce(registry, 14, { plan: 2, target: 'other', question: `Go for ${LONG}?` });
        registry.exec(`UPDATE session SET name = '${LONG}' WHERE address = 'S1'`);
      }, '/sessions', theme);
      await expect(announced(page)).toHaveCount(3);
      await checked();
      await show(page, live, (registry) => launched(registry, { source: 'free', question: '', options: '[]', answer: `${LONG}\n${LONG}` }),
        '/sessions/S2', theme);
      await expect(step(page, 'Go')).toContainText('You wrote:');
      await checked();
    });
  }
}

/** The closure of the finished talk and framing S3 and S4, as `jorch gate ask closure --all --announce` words it. */
const CLOSING = 'Close these finished sessions?\nS3 OAK, talk\nS4 ELM, framing';
function announceBoth(registry: any) {
  for (const [address, name, type] of [['S3', 'OAK', 'talk'], ['S4', 'ELM', 'framing']]) {
    addSession(registry, address, { name, type, state: 'reported', turn: 0 });
  }
  announce(registry, 12);
  addGate(registry, 'S1', {
    id: 13, type: 'closure', target: 'S3 S4', subject: '', question: CLOSING, asks: 0,
    options: '[["Close them (Recommended)","close","All is kept."],["Keep them open",null,"Nothing is closed."]]',
  });
}

test('D3: a closure of two sessions announced beside a go is not called a go, has no plan, and waits for nobody', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry, { turn: 0 });
    addPlan(registry, 1, 'pruning', { state: 'no go' });
    announceBoth(registry);
  });
  await expect(title(page)).toHaveText('Announced, waits for nobody: 2');
  await expect(entries(page)).toHaveText(['Nothing waits for you.']);
  await expect(waiting(page).getByRole('heading', { level: 2 })).toHaveText('Waiting for you: 0');
  await expect(page).toHaveTitle('Sessions · jorch console');
  const main = page.getByRole('region', { name: /^At rest:/ }).locator('li').filter({ hasText: 'S1 MAIN' });
  await expect(main.getByRole('heading', { level: 3 }).locator('[data-state-pill]')).toContainText('At rest');
  const [go, closure] = [announced(page).nth(0), announced(page).nth(1)];
  await expect(go).toContainText('No question is on screen. To give this go, write “yes to G12” in the window that this command opens: '
    + 'a bare yes counts only for the last message there.');
  await expect(go).toContainText('G12. Plan: pruning. Since: ');
  await expect(closure.getByRole('heading', { level: 4 })).toHaveText(/^S1 MAIN\s*◇\s*announced$/);
  await expect(closure.locator('p.text')).toHaveText(CLOSING, { useInnerText: true });
  await expect(closure.locator('.quote')).toHaveCount(0);
  await expect(closure.locator('ol')).toHaveCount(0);
  await expect(closure.locator(':scope > p').first()).toHaveText(/^G13\. Since: /);
  await expect(closure).not.toContainText('Plan:');
  await expect(closure).toContainText('No question is on screen. To close, write “yes to G13” in the window that this command opens: '
    + 'a bare yes counts only for the last message there.');
  await expect(closure).not.toContainText(/\bgo\b/);
  await expect(closure.locator('pre')).toHaveText(['jorch show S1']);
});

for (const theme of THEMES) {
  for (const width of [820, 360]) {
    test(`release D12: ${theme} at ${width}, an announced closure and a yes given ahead: axe finds nothing and nothing is wider than the window`, async ({ page, live }) => {
      await page.setViewportSize({ width, height: 800 });
      await show(page, live, (registry) => {
        orchestrator(registry);
        addPlan(registry, 1, 'pruning', { state: 'no go' });
        announceBoth(registry);
        addGate(registry, 'S1', { id: 52, ...CLOSURE, target: 'S0', subject: '', decision: 'ahead' });
        registry.exec(`UPDATE gate SET question = '${CLOSING}\n${LONG}' WHERE id = 13`);
      }, '/sessions', theme);
      await expect(announced(page)).toHaveCount(2);
      await expect(page.getByText('You agreed ahead (G52)')).toBeVisible();
      const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations
        .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
      expect(violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const clipped = await page.locator('#content .panel').evaluateAll((panels) => panels.flatMap((panel) =>
        [...panel.querySelectorAll('*')].filter((node) => node.getBoundingClientRect().right > panel.getBoundingClientRect().right
          || (node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1)).map((node) => node.textContent)));
      expect(clipped).toEqual([]);
    });
  }
}
