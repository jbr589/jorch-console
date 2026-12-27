// Judges of the requests between sessions on `/sessions` and of the notes of the plans on `/plans`, on made-up registries.
import AxeBuilder from '@axe-core/playwright';
import { Locator, Page, expect } from '@playwright/test';
import {
  REPO, T, addGate, addNote, addNotice, addPlan, addRequest, addRun, addSession, close, dead, empty, orchestrator, severalPlans,
} from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { SIZES, THEMES, open } from './support/site';

const TITLE = 'Sessions · jorch console';
const HTML = '<img src=x onerror="window.run=1"><b>bold</b>';

const group = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
const requests = (page: Page) => group(page, 'Requests between sessions');
const entries = (page: Page, name: string) => group(page, name).locator(':scope > ul > li');
const entry = (page: Page, name: string, text: string) => entries(page, name).filter({ hasText: text });
const request = (page: Page, id: string) => entries(page, 'Requests between sessions').filter({ has: page.locator('h3', { hasText: `${id} ·` }) });
const lines = async (one: Locator) => (await one.locator('h3, p, pre').allInnerTexts()).map((line) => line.replace(/\s+/g, ' ').trim()
  .replace(/(Since:) \d.*? ago/, '$1 <time>').replace(/Deadline: \d.*\./, 'Deadline: <time>.'));

const row = (page: Page, name: string) => page.locator('#content li.panel').filter({ has: page.getByRole('heading', { name, exact: true }) });
const names = (page: Page) => page.getByRole('heading', { level: 2 });
const summary = (page: Page, name: string) => row(page, name).locator('summary');
const notes = (page: Page, name: string) => row(page, name).locator('details li');

/** As a mouse does: both ends of the selection inside the text, not on an element around it. */
const select = (within: Locator, text: string) => within.evaluate((element, text) => {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text;
  while (!node.data.includes(text)) node = walker.nextNode() as Text;
  getSelection()!.setBaseAndExtent(node, node.data.indexOf(text), node, node.data.indexOf(text) + text.length);
}, text);
const selected = (page: Page) => page.evaluate(() => String(getSelection()));

async function show(page: Page, live: Live, write: (registry: any) => void, path = 'sessions', theme: 'dark' | 'light' = 'dark') {
  empty(live.registry);
  orchestrator(live.registry);
  write(live.registry);
  await open(page, `${live.url}/${path}`, theme);
}

/** A live run on a plan of its own, in the session of its number. */
function run(registry: any, id: number, session: object = {}) {
  addPlan(registry, id, `plan-${id}`);
  addSession(registry, `S${id}`, session);
  addRun(registry, `S${id}`, id);
}

const overdue = (registry: any, id: number, notice: number) => addNotice(registry, 'H', 'request-overdue', `Q${id}`, { id: notice });

test('D1: the group is between At rest and Queue, one entry by request with every field; without any it is not there', async ({ page, live }) => {
  await show(page, live, (registry) => {
    run(registry, 2);
    run(registry, 3);
    run(registry, 4);
    close(registry, 'S4', T);
    addSession(registry, 'S5', { name: 'CHAT', type: 'talk' });
  });
  await expect(entries(page, 'Working')).toHaveCount(4);
  await expect(requests(page)).toHaveCount(0);
  await expect(page.locator('#content h2')).toHaveCount(6);
  live.server().kill('SIGSTOP');
  addRequest(live.registry, 4, { sender: 'S4', addressee: 'S3', type: 'act', text: 'Open the shed.' });
  addRequest(live.registry, 1, { sender: 'S2', addressee: 'S3', object: 'the far row' });
  addRequest(live.registry, 2, { sender: 'S5', addressee: 'S0' });
  addRequest(live.registry, 3, { sender: 'S0', addressee: 'S2' });
  live.server().kill('SIGCONT');
  await expect(entries(page, 'Requests between sessions')).toHaveCount(4);
  await expect(page.locator('#content h2')).toHaveText(
    [/^Waiting/, /^Stuck/, /^Working/, /^At rest/, 'Requests between sessions: 4', /^Queue/, /^Recently/]);
  await expect(requests(page).locator('h3')).toHaveText([/^Q1 /, /^Q2 /, /^Q3 /, /^Q4 /]);
  await expect(requests(page).getByRole('link')).toHaveCount(0);
  const end = 'Since: <time>. Deadline: <time>.';
  expect(await lines(request(page, 'Q1'))).toEqual(['Q1 · question ◆ Open', 'As S2 RUN-S2 (plan plan-2) asks it:', 'Which row is cut first?',
    'About, as S2 RUN-S2 (plan plan-2) says it:', 'the far row',
    'Asked by: S2 RUN-S2 (plan plan-2).', 'To answer: S3 RUN-S3 (plan plan-3).', end, 'Next: the session asked']);
  expect((await lines(request(page, 'Q2'))).slice(3)).toEqual(
    ['Asked by: S5 CHAT.', 'To answer: the orchestrator.', end, 'Next: the orchestrator']);
  expect((await lines(request(page, 'Q3'))).slice(3)).toEqual(
    ['Asked by: the orchestrator.', 'To answer: S2 RUN-S2 (plan plan-2).', end, 'Next: the session asked']);
  expect((await lines(request(page, 'Q4'))).slice(0, 4)).toEqual(['Q4 · act ◆ Open', 'As S4 RUN-S4 (plan plan-4) asks it:', 'Open the shed.',
    'Asked by: S4 RUN-S4 (plan plan-4), closed.']);
  // The orchestrator is gone.
  live.registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
  await expect(request(page, 'Q2')).toContainText('Next: you: restart the orchestrator', { timeout: 10_000 });
  live.registry.exec(`UPDATE request SET state = CASE id WHEN 1 THEN 'answered' WHEN 2 THEN 'withdrawn' WHEN 3 THEN 'lapsed' ELSE state END`);
  await expect(requests(page).locator('h3')).toHaveText([/^Q4 /]);
  live.registry.exec(`UPDATE request SET state = 'answered'`);
  await expect(requests(page)).toHaveCount(0);
});

test.describe('on schema 2', () => {
  test.use({ schema: 2 });

  test('D1, D4: there is no group, and a row of a plan has nothing about notes', async ({ page, live }) => {
    // The registry of the fixture, with its live run.
    await open(page, `${live.url}/sessions`, 'dark');
    await expect(group(page, 'Working')).toContainText('RUN-S2');
    await expect(requests(page)).toHaveCount(0);
    await expect(page.locator('#content h2')).toHaveCount(6);
    await open(page, `${live.url}/plans`, 'dark');
    await expect(row(page, 'pruning')).toContainText('RUN-S2');
    await expect(page.locator('#content details')).toHaveCount(0);
  });
});

test('D2: a request is overdue within 10 seconds of its deadline, without a write, with its sign and its word', async ({ page, live }) => {
  const deadline = Date.now() + 8000;
  await show(page, live, (registry) => {
    run(registry, 2);
    addRequest(registry, 1, { deadline });
  });
  const pill = request(page, 'Q1').locator('h3 [data-state-pill]');
  await expect(pill).toHaveText('◆Open');
  await expect(pill).toHaveText('!Overdue', { timeout: deadline - Date.now() + 10_000 });
  expect(Date.now()).toBeGreaterThan(deadline);
});

test('D3: an overdue request of which the human is told waits, is counted and announced once, and leaves', async ({ page, live }) => {
  await show(page, live, (registry) => {
    run(registry, 2);
    addRequest(registry, 3, { deadline: T + 1 });
    addRequest(registry, 4, { deadline: T + 1 });
  });
  await expect(page).toHaveTitle(TITLE);
  addGate(live.registry, 'S2', { plan: 2 });
  overdue(live.registry, 3, 12);
  addNotice(live.registry, 'S0', 'request-overdue', 'Q4', { id: 13 });
  const waits = entries(page, 'Waiting for you');
  await expect(waits).toHaveText([/^S2 RUN-S2 asks you[^]*G1\./, /^Q3 · question !Overdue/]);
  await expect(page).toHaveTitle(`(2) ${TITLE}`);
  expect(await lines(waits.last())).toEqual(['Q3 · question ! Overdue', 'As S2 RUN-S2 (plan plan-2) asks it:', 'Which row is cut first?',
    'Asked by: S2 RUN-S2 (plan plan-2). Since: <time>.', 'You: tell the orchestrator, S1 MAIN, in its window, to answer Q3.',
    'Once this is done, this command, in a terminal, takes the entry away:', 'jorch ack 12']);
  const said = page.getByRole('log').locator('p');
  const announced = [/^Waiting for you: G1/, 'Waiting for you: Q3, overdue: the orchestrator has not answered'];
  await expect(said).toHaveText(announced);
  // A second one while the first is still there: each has its entry, its count and its own line.
  overdue(live.registry, 4, 14);
  await expect(waits).toHaveText([/^S2 RUN-S2 asks you[^]*G1\./, /^Q3 /, /^Q4 /]);
  await expect(page).toHaveTitle(`(3) ${TITLE}`);
  announced.push('Waiting for you: Q4, overdue: the orchestrator has not answered');
  await expect(said).toHaveText(announced);
  // Announced once: the same line stays, whatever the entry says then. A line written again would be heard again.
  await said.last().evaluate((line) => line.setAttribute('data-first', ''));
  live.registry.exec(`UPDATE request SET text = 'Which row is left?' WHERE id = 3`);
  await expect(waits.nth(1)).toContainText('Which row is left?');
  await expect(said).toHaveText(announced);
  await expect(said.last()).toHaveAttribute('data-first', '');
  live.registry.exec('UPDATE notice SET handled = 1 WHERE id = 12');
  await expect(waits).toHaveText([/^S2 RUN-S2 asks you[^]*G1\./, /^Q4 /]);
  await expect(page).toHaveTitle(`(2) ${TITLE}`);
  live.registry.exec(`UPDATE request SET state = 'answered' WHERE id = 4`);
  await expect(waits).toHaveText([/^S2 RUN-S2 asks you[^]*G1\./]);
  await expect(page).toHaveTitle(`(1) ${TITLE}`);
  // The orchestrator gone: it is to be restarted, and nothing is to be told to it.
  overdue(live.registry, 3, 15);
  await expect(waits).toHaveText([/^S2 RUN-S2 asks you[^]*G1\./, /^Q3 /]);
  live.registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
  await expect(waits).toHaveText([/^Restart the orchestrator/, /^S2 RUN-S2 asks you[^]*G1\./], { timeout: 10_000 });
});

test('D3: the entry that waits says that its sender has closed, and keeps a selected name when it does', async ({ page, live }) => {
  await show(page, live, (registry) => {
    run(registry, 2);
    addRequest(registry, 1, { deadline: T + 1 });
    overdue(registry, 1, 1);
  });
  const line = entry(page, 'Waiting for you', 'Q1').locator('p').filter({ hasText: 'Asked by' });
  await expect(line).toContainText('Asked by: S2 RUN-S2 (plan plan-2). Since:');
  await select(line, 'RUN-S2');
  close(live.registry, 'S2', T);
  await expect(line).toContainText('Asked by: S2 RUN-S2 (plan plan-2), closed. Since:');
  expect(await selected(page)).toBe('RUN-S2');
});

test('D4: the number of notes and the last five, folded, each with its author, its time and its text', async ({ page, live }) => {
  await show(page, live, (registry) => {
    run(registry, 2);
    run(registry, 3);
    run(registry, 4);
    for (let id = 1; id <= 5; id += 1) addNote(registry, id, [2], { text: `Note ${id}.` });
    addNote(registry, 6, [2], { author: 'S0', text: 'From the orchestrator.' });
    addNote(registry, 7, [2, 3], { author: 'S3', text: 'First line.\nSecond line.' });
  }, 'plans');
  await expect(summary(page, 'plan-2')).toHaveText('Notes: the last 5 of 7');
  await expect(summary(page, 'plan-3')).toHaveText('Notes: 1');
  await expect(row(page, 'plan-4').locator('details')).toHaveCount(0);
  await expect(notes(page, 'plan-2').first()).toBeHidden();
  await summary(page, 'plan-2').click();
  await expect(notes(page, 'plan-2')).toHaveText([/^S3 RUN-S3, \d.*First line/s, /^the orchestrator, \d.*From the orchestrator\.$/s,
    /^you, \d.*Note 5\.$/s, /Note 4\.$/, /Note 3\.$/]);
  await expect.poll(() => notes(page, 'plan-2').first().locator('p.text').innerText()).toBe('First line.\nSecond line.');
  await summary(page, 'plan-3').click();
  await expect(notes(page, 'plan-3')).toHaveText([/First line/]);
});

test('D4: the notes stay unfolded, with the focus on their summary, when a note comes and when the row changes place', async ({ page, live }) => {
  empty(live.registry);
  severalPlans(live.registry);
  addNote(live.registry, 1, [4]);
  addNote(live.registry, 2, [2]);
  await open(page, `${live.url}/plans`, 'dark');
  await page.getByText('Finished: 1').click();
  let next = 3;
  for (const [name, plan, session, order] of [
    ['grafting', 4, 'S4', ['sowing', 'weeding', 'grafting', 'mulching']],
    ['sowing', 2, 'S3', ['weeding', 'grafting', 'sowing', 'mulching']],
  ] as const) {
    await summary(page, name).click();
    await expect(summary(page, name)).toBeFocused();
    addNote(live.registry, next, [plan], { text: `Another ${name}.` });
    next += 1;
    await expect(summary(page, name)).toHaveText('Notes: 2');
    await expect(summary(page, name)).toBeFocused();
    await expect(notes(page, name).first()).toBeVisible();
    close(live.registry, session, T);
    await expect(names(page)).toHaveText([...order]);
    await expect(summary(page, name)).toBeFocused();
    await expect(notes(page, name).first()).toBeVisible();
  }
});

test('D5: a long text is cut at 4,000 characters, in a request and in a note, and the page says how many are left out', async ({ page, live }) => {
  const long = 'a'.repeat(200_000);
  await show(page, live, (registry) => {
    run(registry, 2);
    addRequest(registry, 1, { text: long });
    addNote(registry, 1, [2], { text: long });
    overdue(registry, 1, 1);
  });
  const left = '196000 characters are left out: jorch export gives them.';
  for (const one of [request(page, 'Q1'), entry(page, 'Waiting for you', 'Q1')]) {
    await expect(one.locator('p.text')).toHaveText(long.slice(0, 4000));
    await expect(one).toContainText(left);
  }
  await open(page, `${live.url}/plans`, 'dark');
  await summary(page, 'plan-2').click();
  await expect(notes(page, 'plan-2').locator('p.text')).toHaveText(long.slice(0, 4000));
  await expect(notes(page, 'plan-2')).toContainText(left);
});

test('D6: texts and names that hold HTML stay text, and keep their lines', async ({ page, live }) => {
  const text = `${HTML}\n${HTML}`;
  await show(page, live, (registry) => {
    addPlan(registry, 2, HTML);
    addSession(registry, 'S2', { name: HTML });
    addRun(registry, 'S2', 2);
    addRequest(registry, 1, { text, object: HTML });
    addNote(registry, 1, [2], { author: 'S2', text });
    overdue(registry, 1, 1);
  });
  for (const one of [request(page, 'Q1'), entry(page, 'Waiting for you', 'Q1')]) {
    await expect.poll(() => one.locator('jc-cut-text p.text').innerText()).toBe(text);
    await expect(one).toContainText(`S2 ${HTML} (plan ${HTML})`);
  }
  const about = request(page, 'Q1').locator('.quote').last();
  await expect(about.locator('p.by')).toContainText('About, as S2 ');
  await expect(about.locator('p.text')).toHaveText(HTML);
  await expect(page.locator('#content').locator('img, b')).toHaveCount(0);
  await open(page, `${live.url}/plans`, 'dark');
  await summary(page, HTML).click();
  await expect.poll(() => notes(page, HTML).locator('p.text').innerText()).toBe(text);
  await expect(notes(page, HTML)).toContainText(`S2 ${HTML}`);
  await expect(page.locator('#content').locator('img, b')).toHaveCount(0);
});

test('D6: an update moves neither the focus nor a selected text in the group of the requests', async ({ page, live }) => {
  await show(page, live, (registry) => {
    run(registry, 2);
    run(registry, 3);
    // It stays open: the one that becomes overdue has to stay after it.
    addRequest(registry, 1, { sender: 'S3', addressee: 'S0' });
    addRequest(registry, 2, { sender: 'S3', addressee: 'S2' });
    addRequest(registry, 3, { sender: 'S2', addressee: 'S3' });
  });
  const link = group(page, 'Working').getByRole('link', { name: 'S3 RUN-S3' });
  await link.focus();
  const line = request(page, 'Q3').locator('p').filter({ hasText: 'Asked by' });
  await select(line, 'RUN-S2');
  // In one message: an entry leaves before the one selected, another comes after, and its sender has closed.
  live.server().kill('SIGSTOP');
  live.registry.exec(`UPDATE request SET state = 'answered' WHERE id = 2`);
  addRequest(live.registry, 4, { sender: 'S3', addressee: 'S0' });
  close(live.registry, 'S2', T);
  live.server().kill('SIGCONT');
  await expect(requests(page).locator('h3')).toHaveText([/^Q1 /, /^Q3 /, /^Q4 /]);
  await expect(line).toContainText(', closed');
  expect(await selected(page)).toBe('RUN-S2');
  await expect(link).toBeFocused();
  // And when it becomes overdue: the entry does not move.
  await select(request(page, 'Q3').locator('p.text'), 'row is cut');
  // Its deadline passes only now: written here, so that no machine is slow enough to have it overdue before.
  await expect(request(page, 'Q3').locator('h3')).toContainText('Open');
  live.registry.exec(`UPDATE request SET deadline = ${T + 1} WHERE id = 3`);
  await expect(request(page, 'Q3').locator('h3')).toContainText('Overdue');
  await expect(requests(page).locator('h3')).toHaveText([/^Q1 .*Open/, /^Q3 .*Overdue/, /^Q4 /]);
  expect(await selected(page)).toBe('row is cut');
});

test('D6: a selected text of a note stays when a note comes and when the state of the plan changes', async ({ page, live }) => {
  await show(page, live, (registry) => {
    run(registry, 2);
    for (let id = 1; id <= 5; id += 1) addNote(registry, id, [2], { author: 'S2', text: `Note ${id}.` });
  }, 'plans');
  await summary(page, 'plan-2').click();
  for (const [note, id] of [['Note 3.', 6], ['Note 6.', 7], ['RUN-S2', 8]] as const) {
    const line = notes(page, 'plan-2').filter({ hasText: note }).first();
    await select(line, note);
    addNote(live.registry, id, [2], { text: `Note ${id}.` });
    await expect(notes(page, 'plan-2').first()).toContainText(`Note ${id}.`);
    await expect(notes(page, 'plan-2')).toHaveCount(5);
    expect(await selected(page), `a note comes, with ${note} selected`).toBe(note);
  }
  await select(notes(page, 'plan-2').first(), 'Note 8.');
  live.registry.exec(`UPDATE plan SET state = 'done'`);
  await expect(row(page, 'plan-2')).toContainText('done');
  expect(await selected(page)).toBe('Note 8.');
});

/** What is out of its entry, or cut in its own box: the entry clips what goes beyond it, so the page would not scroll. */
const clipped = (page: Page) => page.locator('#content li.panel').evaluateAll((panels) => panels.flatMap((panel) =>
  [...panel.querySelectorAll('*')].filter((node) => node.getBoundingClientRect().right > panel.getBoundingClientRect().right + .5
    || (node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1)).map((node) => node.textContent)));

for (const theme of THEMES) {
  for (const size of SIZES) {
    test(`D6: ${theme} at ${size.width}, the two pages filled: axe finds nothing, nothing scrolls sideways`, async ({ page, live }) => {
      await page.setViewportSize(size);
      const long = 'graft'.repeat(900);
      await show(page, live, (registry) => {
        run(registry, 2, { name: 'graft'.repeat(20) });
        run(registry, 3);
        close(registry, 'S3', T);
        addRequest(registry, 1, { text: `${long}\n${long}`, object: 'graft'.repeat(60), deadline: T + 1 });
        addRequest(registry, 2, { sender: 'S3', addressee: 'S2', type: 'act' });
        addNote(registry, 1, [2], { text: `${long}\n${long}` });
        addNote(registry, 2, [2, 3], { author: 'S2' });
        overdue(registry, 1, 1);
      }, 'sessions', theme);
      const check = async () => {
        const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations
          .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
        expect(violations).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
        expect(await clipped(page)).toEqual([]);
      };
      await expect(entries(page, 'Requests between sessions')).toHaveCount(2);
      await expect(entry(page, 'Waiting for you', 'Q1')).toContainText('characters are left out');
      await check();
      await open(page, `${live.url}/plans`, theme);
      await summary(page, 'plan-2').click();
      await summary(page, 'plan-3').click();
      await expect(notes(page, 'plan-2')).toHaveCount(2);
      await check();
    });
  }
}

test('D4: a row has nothing about notes before the first one', async ({ page, live }) => {
  await show(page, live, (registry) => run(registry, 2), 'plans');
  await expect(row(page, 'plan-2')).toContainText(REPO);
  await expect(page.locator('#content details')).toHaveCount(0);
  addNote(live.registry, 1, [2]);
  await expect(summary(page, 'plan-2')).toHaveText('Notes: 1');
});
