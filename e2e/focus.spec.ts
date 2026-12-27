// Judges of where the focus of Sessions goes when an update takes away what has it, as docs/live-views.md. Made-up registries.
import { Page, expect } from '@playwright/test';
import {
  CLOSURE, T, addAcknowledgement, addGate, addInstruction, addNotice, addRequest, addRun, addPlan, addSession, alive, close, dead,
  empty, handoverGivenUp, liveRun, mainRelieved, orchestrator,
} from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { open } from './support/site';

async function show(page: Page, live: Live, write: (registry: any) => void) {
  empty(live.registry);
  write(live.registry);
  await open(page, `${live.url}/sessions`, 'dark');
}

const group = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
const entry = (page: Page, name: string, text: string | RegExp) => group(page, name).locator(':scope > ul > li').filter({ hasText: text });
const title = (page: Page, name: string, of: RegExp) => group(page, name).getByRole('heading', { level: 3, name: of });
const heading = (page: Page, name: string) => group(page, name).getByRole('heading', { level: 2 });
const top = (page: Page) => page.getByRole('heading', { level: 1 });
const copy = (page: Page, command: string) => page.getByRole('button', { name: `Copy ${command}`, exact: true });
const LATE = { timeout: 10_000 };

/** The orchestrator and two live runs, S2 before S3: S2 is the other session, which never gets the focus. */
function two(registry: any) {
  liveRun(registry);
  addPlan(registry, 3, 'sowing');
  addSession(registry, 'S3');
  addRun(registry, 'S3', 3);
}
const gate = (registry: any, session: string, row: object = {}) => addGate(registry, session, { subject: `row ${session}`, ...row });
const answer = (id: number) => `UPDATE gate SET state = 'decided', answer = 'Whip', decided_at = ${T} WHERE id = ${id}`;

test('D2: the lost link of a plan gives the focus to the title of its entry, where the plan is no link', async ({ page, live }) => {
  await show(page, live, two);
  await group(page, 'Working').getByRole('link', { name: 'sowing' }).focus();
  close(live.registry, 'S3', T);
  await expect(title(page, 'Recently closed', /^S3 /)).toBeFocused(LATE);
  // The next Tab goes on from there: to the link that this title holds.
  await page.keyboard.press('Tab');
  await expect(title(page, 'Recently closed', /^S3 /).getByRole('link')).toBeFocused();
});

for (const [other, there] of [[false, 'Working'], [true, 'At rest']] as const) {
  test(`D2: the type of a gate that is answered gives the focus to the title of its session, in ${there}`, async ({ page, live }) => {
    await show(page, live, (registry) => {
      two(registry);
      gate(registry, 'S3', { id: 2 });
      if (other) gate(registry, 'S3', { id: 3, subject: 'tree' });
    });
    const type = group(page, 'Waiting for you').getByRole('link', { name: 'arbitration' });
    await type.first().focus();
    live.registry.exec(answer(2));
    await expect(type).toHaveCount(other ? 1 : 0, LATE);
    await expect(title(page, there, /^S3 /)).toBeFocused();
  });
}

test('D2: the button of a gate that is answered gives the focus to the title of its session, which keeps it at rest', async ({ page, live }) => {
  await show(page, live, (registry) => {
    two(registry);
    gate(registry, 'S3', { id: 2 });
  });
  await copy(page, 'jorch show S3').focus();
  live.registry.exec(answer(2));
  await expect(title(page, 'Working', /^S3 /)).toBeFocused(LATE);
  live.registry.exec("UPDATE session SET turn = 0 WHERE address = 'S3'");
  await expect(title(page, 'At rest', /^S3 /)).toBeFocused(LATE);
});

test('D2: the button of a gate whose session is closed gives the focus to its title in Recently closed', async ({ page, live }) => {
  await show(page, live, (registry) => {
    two(registry);
    gate(registry, 'S3', { id: 2 });
  });
  await copy(page, 'jorch show S3').focus();
  close(live.registry, 'S3', T);
  await expect(title(page, 'Recently closed', /^S3 /)).toBeFocused(LATE);
});

test('D2: the button of an answered gate whose session has died gives the focus to its title in Stuck', async ({ page, live }) => {
  await show(page, live, (registry) => {
    two(registry);
    gate(registry, 'S3', { id: 2 });
  });
  await copy(page, 'jorch show S3').focus();
  live.registry.exec(`${answer(2)}; UPDATE session SET process = '${dead()}' WHERE address = 'S3'`);
  await expect(title(page, 'Stuck', /^S3 /)).toBeFocused(LATE);
});

/** S2 asks the orchestrator, which has not answered in time: in Waiting for you and in Requests, under the one id Q1. */
function overdue(registry: any, row: object = {}) {
  liveRun(registry);
  addRequest(registry, 1, { sender: 'S2', addressee: 'S0', ...row });
  addNotice(registry, 'H', 'request-overdue', 'Q1', { id: 101 });
}

test('D2: the button of an entry of no session gives the focus to the title of its group, not to the same id elsewhere', async ({ page, live }) => {
  await show(page, live, overdue);
  await copy(page, 'jorch ack 101').focus();
  live.registry.exec('UPDATE notice SET handled = 1 WHERE id = 101');
  await expect(heading(page, 'Waiting for you')).toBeFocused(LATE);
  await expect(entry(page, 'Requests between sessions', 'Q1')).toHaveCount(1);
});

const LONG = Array.from({ length: 20 }, (_, i) => `line ${i}`).join('\n');

for (const [name, level] of [['Requests between sessions', 'Q1 '], ['Waiting for you', 'Q1 ']] as const) {
  test(`D2: "Read all" that goes gives the focus to the title of its own entry, in ${name}`, async ({ page, live }) => {
    await show(page, live, (registry) => overdue(registry, { text: LONG }));
    await entry(page, name, 'Q1').getByRole('button', { name: 'Read all' }).focus();
    live.registry.exec("UPDATE request SET text = 'Which row?' WHERE id = 1");
    await expect(title(page, name, new RegExp(`^${level}`))).toBeFocused(LATE);
  });
}

test('D2: "Read all" of an announced question that goes gives the focus to the title of its own entry', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    addGate(registry, 'S1', { id: 9, type: 'go', target: 'need', subject: 'talk X', question: LONG, options: '[]', asks: 0 });
  });
  const list = group(page, 'Waiting for you').getByRole('list', { name: /^Announced/ });
  await list.getByRole('button', { name: 'Read all' }).focus();
  live.registry.exec("UPDATE gate SET question = 'A talk?' WHERE id = 9");
  await expect(list.getByRole('heading', { level: 4 })).toBeFocused(LATE);
  // And this title is not lost in its turn.
  live.registry.exec("UPDATE gate SET state = 'lapsed' WHERE id = 9");
  await expect(title(page, 'Working', /^S1 /)).toBeFocused(LATE);
});

test('D2: the button of an announced go that lapses gives the focus to the title of its orchestrator', async ({ page, live }) => {
  await show(page, live, (registry) => {
    two(registry);
    addGate(registry, 'S1', { id: 9, type: 'go', target: 'need', subject: 'talk X', question: 'A talk?', options: '[]', asks: 0 });
  });
  await copy(page, 'jorch show S1').focus();
  live.registry.exec("UPDATE gate SET state = 'lapsed' WHERE id = 9");
  await expect(title(page, 'Working', /^S1 /)).toBeFocused(LATE);
});

test('D2: the title of the group that the button has left, then that of the page once the group is gone', async ({ page, live }) => {
  await show(page, live, (registry) => {
    mainRelieved(registry);
    addSession(registry, 'S3', { name: 'OLD', type: 'orchestrator', state: 'relieved' });
  });
  await copy(page, 'jorch close S1').focus();
  close(live.registry, 'S1', T);
  await expect(heading(page, 'Relieved')).toBeFocused(LATE);
  close(live.registry, 'S3', T);
  await expect(top(page)).toBeFocused(LATE);
});

test('D2: the button of the only relieved orchestrator, once it is closed, gives the focus to the title of the page', async ({ page, live }) => {
  await show(page, live, mainRelieved);
  await copy(page, 'jorch close S1').focus();
  close(live.registry, 'S1', T);
  await expect(top(page)).toBeFocused(LATE);
});

test('D2: a button in no entry gives the focus to the title of its group', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    addGate(registry, 'S1', { ...CLOSURE, id: 52, target: 'S0', subject: '', decision: 'ahead' });
  });
  await copy(page, 'jorch gate withdraw G52').focus();
  live.registry.exec("UPDATE gate SET decision = NULL WHERE id = 52");
  await expect(heading(page, 'Working')).toBeFocused(LATE);
});

test('D2: the button of an announced go gives the focus to its orchestrator in Relieved, once it has handed over', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    addGate(registry, 'S1', { id: 9, type: 'go', target: 'need', subject: 'talk X', question: 'A talk?', options: '[]', asks: 0 });
  });
  await copy(page, 'jorch show S1').focus();
  addSession(live.registry, 'S2', { name: 'MAIN', type: 'orchestrator' });
  live.registry.exec(`UPDATE session SET state = 'relieved' WHERE address = 'S1'; UPDATE lease SET state = 'relieved';
    INSERT INTO lease (session) VALUES ('S2')`);
  await expect(title(page, 'Relieved', /^S1 /)).toBeFocused(LATE);
});

test('D2: "Restart the orchestrator" is of the last one: once it is resumed, the focus is on its title', async ({ page, live }) => {
  await show(page, live, (registry) => orchestrator(registry, { gone: true }));
  await copy(page, 'jorch resume S1').focus();
  live.registry.exec(`UPDATE session SET process = '${alive()}' WHERE address = 'S1'`);
  await expect(title(page, 'Working', /^S1 /)).toBeFocused(LATE);
});

test('D2: a late acknowledgement and a handover given up are of their session', async ({ page, live }) => {
  await show(page, live, (registry) => {
    handoverGivenUp(registry);
    addInstruction(registry, 1);
    addNotice(registry, 'S2', 'instruction', 'I1', { signalled: 1, id: 90 });
    addNotice(registry, 'H', 'late', 'S2', { id: 102 });
  });
  for (const [command, id] of [['jorch ack 102', 102], ['jorch ack 7', 7]] as const) {
    await copy(page, command).focus();
    live.registry.exec(`UPDATE notice SET handled = 1 WHERE id = ${id}`);
    await expect(copy(page, command)).toHaveCount(0, LATE);
    await expect(title(page, 'Working', /^S2 /)).toBeFocused();
  }
});

test('D2: a summary that goes gives the focus to the title of its instruction, then to that of the group, then of the page', async ({ page, live }) => {
  await show(page, live, (registry) => {
    liveRun(registry);
    addInstruction(registry, 1, { scope: 'plans', targets: '[1]' });
    addAcknowledgement(registry, 1, 'S2');
    addInstruction(registry, 2, { scope: 'plans', targets: '[1]' });
  });
  const name = 'Instructions in force';
  const summary = (id: string) => group(page, name).locator('li', { hasText: id }).locator('summary');
  await summary('I1').focus();
  live.registry.exec("UPDATE instruction SET targets = '[99]' WHERE id = 1");
  await expect(title(page, name, /^I1 /)).toBeFocused(LATE);
  await summary('I2').focus();
  live.registry.exec('DELETE FROM instruction WHERE id = 2');
  await expect(heading(page, name)).toBeFocused(LATE);
  live.registry.exec("UPDATE instruction SET targets = '[1]' WHERE id = 1");
  await summary('I1').focus(LATE);
  live.registry.exec('DELETE FROM instruction');
  await expect(top(page)).toBeFocused(LATE);
});

test('D2: the focus moves without scrolling, and a reader who has left the place is not brought back', async ({ page, live }) => {
  await page.setViewportSize({ width: 390, height: 500 });
  await show(page, live, mainRelieved);
  await copy(page, 'jorch close S1').focus();
  const at = await page.evaluate(() => scrollY);
  expect(at, 'far from the title of the page').toBeGreaterThan(100);
  close(live.registry, 'S1', T);
  await expect(top(page)).toBeFocused(LATE);
  // The page is shorter than it was: it has not gone further up than its new end asks.
  expect(await page.evaluate(() => [scrollY, document.documentElement.scrollHeight - innerHeight]))
    .toEqual(await page.evaluate((was) => [Math.min(was, document.documentElement.scrollHeight - innerHeight),
      document.documentElement.scrollHeight - innerHeight], at));
  await top(page).blur();
  live.registry.exec("UPDATE session SET name = 'LEFT' WHERE address = 'S2'");
  await expect(title(page, 'Working', /LEFT/)).toHaveCount(1, LATE);
  await expect(page.locator('body')).toBeFocused();
});
