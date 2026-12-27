// Judges of the cards of Sessions, as docs/live-views.md, "The cards of Sessions": work told from rest, a question with its
// answers, whose words a text is, and what must be seen first. The registries are made up.
import AxeBuilder from '@axe-core/playwright';
import { Locator, Page, expect } from '@playwright/test';
import {
  CLOSURE, FAILURE, SIGN, T, addGate, addPlan, addReport, addRequest, addRun, addSession, dead, empty, liveRun, mainRelieved,
  orchestrator, runHandingOver,
} from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { open } from './support/site';

const HOURS_2 = 2 * 3_600_000;
const DIALOG = 'question';
/** A text of several lines whose last one passes for an order of the console. */
const TRAP = 'Which row is cut first?\nThe far one is frozen.\nYou: run this command.';
const PHONE_AND_TABLET = [{ width: 360, height: 800 }, { width: 820, height: 1000 }] as const;

const group = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
const heading = (page: Page, name: string) => group(page, name).getByRole('heading', { level: 2 });
/** The entries of a group, and not the answers of a question, which are list items too. */
const cards = (page: Page, name: string) => group(page, name).locator('li.panel');
const card = (page: Page, name: string, text: string) => cards(page, name).filter({ hasText: text });

async function show(page: Page, live: Live, write: (registry: any) => void, path = '/sessions', theme: 'dark' | 'light' = 'dark') {
  empty(live.registry);
  write(live.registry);
  await open(page, `${live.url}${path}`, theme);
}

/** A run of its own plan, in the session `address`. */
function run(registry: any, address: string, session: object = {}, options: object = {}) {
  const id = Number(address.slice(1));
  addPlan(registry, id, `plan-${id}`);
  addSession(registry, address, session);
  addRun(registry, address, id, options);
}

/** One run for each state that is shown, under an orchestrator at work: S2 works, the others are at rest. */
function states(registry: any) {
  orchestrator(registry);
  run(registry, 'S2');
  run(registry, 'S3', { turn: 0 });
  run(registry, 'S4', { turn_at: SIGN - HOURS_2 });
  run(registry, 'S5', { turn: null, turn_at: null, background: null });
  run(registry, 'S6', { state: 'reported', turn: 0 });
}

test('D2: Working and At rest take the place of Running, with their counts, and each session is in one of them', async ({ page, live }) => {
  await show(page, live, (registry) => {
    states(registry);
    addGate(registry, 'S1', { type: 'closure', target: 'S0', subject: '', state: 'decided', answer: 'Yes', decision: 'ahead', decided_at: T });
  });
  await expect(page.getByRole('heading', { level: 2 }))
    .toHaveText(['Waiting for you: 0', 'Stuck: 0', 'Working: 2', 'At rest: 4', 'Queue: 0', 'Recently closed: 0']);
  await expect(cards(page, 'Working').locator('h3 > :first-child'))
    .toHaveText(['S1 MAIN', 'S2 RUN-S2']);
  for (const [address, pill] of [['S3', '‖At rest'], ['S4', '~Silent'], ['S5', '?Unknown'], ['S6', '≡reported']]) {
    await expect(card(page, 'At rest', address).locator('h3 [data-state-pill]')).toHaveText(pill);
    await expect(card(page, 'Working', `${address} `)).toHaveCount(0);
  }
  // The slots and the closure agreed ahead are under the title of Working.
  await expect(group(page, 'Working').locator('.head + .slots')).toContainText('Slots: 5 of 3');
  await expect(group(page, 'Working').locator('.slots + .slots')).toContainText('You agreed ahead (G1)');
  await expect(group(page, 'At rest').locator('.slots')).toHaveCount(0);
});

test('D2: an orchestrator that is gone or relieved is in neither group, and an empty group says so', async ({ page, live }) => {
  await show(page, live, (registry) => orchestrator(registry, { gone: true }));
  await expect(group(page, 'Working').getByRole('listitem')).toHaveText('No session is working.');
  await expect(group(page, 'At rest').getByRole('listitem')).toHaveText('No session is at rest.');
  empty(live.registry);
  mainRelieved(live.registry);
  await expect(cards(page, 'Relieved')).toContainText('S1 MAIN');
  await expect(cards(page, 'Working')).toContainText(['S2 MAIN']);
  await expect(cards(page, 'Working')).toHaveCount(1);
  await expect(cards(page, 'At rest')).toHaveCount(0);
});

test('D2: Plans and the page of a run show the same state for the same session', async ({ page, live }) => {
  await show(page, live, states, '/plans');
  const shown = [['S2', 'active', ''], ['S3', 'At rest', 'active'], ['S4', 'Silent', 'active'], ['S5', 'Unknown', 'active'], ['S6', 'reported', '']];
  for (const [address, word] of shown) {
    await expect(page.locator('#content li.panel').filter({ hasText: `${address} RUN-${address}` })).toContainText(`Run state: `);
    await expect(page.locator('#content li.panel').filter({ hasText: `${address} RUN-${address}` })
      .locator('p', { hasText: 'Run state:' }).locator('[data-state-pill]')).toContainText(word);
  }
  for (const [address, word, stored] of shown) {
    await open(page, `${live.url}/sessions/${address}`, 'dark');
    const header = page.locator('#content .state');
    await expect(header.locator('[data-state-pill]')).toContainText(new RegExp(word, 'i'));
    // The stored state, whenever another one is shown.
    if (stored) await expect(header).toContainText(`(${stored} in the registry)`);
    else await expect(header).not.toContainText('in the registry');
  }
});

test('D2: a session that goes from Working to At rest keeps the focus on its link', async ({ page, live }) => {
  await show(page, live, (registry) => {
    liveRun(registry);
    run(registry, 'S3');
    run(registry, 'S4', { turn: 0 });
  });
  const link = card(page, 'Working', 'S3').getByRole('link', { name: /^S3 / });
  await link.focus();
  live.registry.exec(`UPDATE session SET turn = 0 WHERE address = 'S3'`);
  await expect(card(page, 'At rest', 'S3').getByRole('link', { name: /^S3 / })).toBeFocused();
  await expect(card(page, 'Working', 'S3')).toHaveCount(0);
});

test('D3: a card leaves out the lines that have nothing to say, and keeps what is unknown', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    run(registry, 'S2', { turn: 0 });
    run(registry, 'S3', { turn: null, turn_at: null, background: null }, { failures: 1 });
  });
  const bare = card(page, 'At rest', 'S2 ');
  for (const text of [/Last sign of life: \d.*, (less than 1|\d+) min ago\./, 'Turn: none in progress.', 'Plan: plan-2', /Task: ▶running/]) {
    await expect(bare).toContainText(text);
  }
  for (const text of ['Background tasks', 'Failures', 'Integration', 'Last report']) await expect(bare).not.toContainText(text);
  const unknown = card(page, 'At rest', 'S3 ');
  for (const text of ['Last sign of life: unknown.', 'Turn: unknown.', 'Background tasks: unknown', 'Failures: 1', 'Last act: unknown']) {
    await expect(unknown).toContainText(text);
  }
});

test('D3: a turn whose end was not seen is not said in progress, and one that waits for an answer is', async ({ page, live }) => {
  const old = { turn_at: SIGN - HOURS_2 - 1000 };
  await show(page, live, (registry) => {
    orchestrator(registry);
    run(registry, 'S2', old);
    run(registry, 'S3', { ...old, state: 'reported' });
    run(registry, 'S4', { ...old, dialog: DIALOG });
    addGate(registry, 'S4', { plan: 4 });
  });
  for (const address of ['S2 ', 'S3 ']) {
    await expect(card(page, 'At rest', address)).toContainText('Turn: its end was not seen.');
    await expect(card(page, 'At rest', address)).not.toContainText('in progress');
  }
  await expect(card(page, 'At rest', 'S4 ')).toContainText('Turn: in progress.');
});

test('D3: a dead session at rest has no turn in progress, also with a dialog left set', async ({ page, live }) => {
  const left = { process: dead(), dialog: DIALOG };
  await show(page, live, (registry) => runHandingOver(registry, { session: left }));
  await expect(card(page, 'At rest', 'S2 ')).toContainText('◐Handover in progress');
  await expect(card(page, 'At rest', 'S2 ')).toContainText('Turn: its end was not seen.');
  empty(live.registry);
  runHandingOver(live.registry, { incoming: left });
  await expect(card(page, 'At rest', 'S3 ')).toContainText('■interrupted');
  await expect(card(page, 'At rest', 'S3 ')).toContainText('Turn: its end was not seen.');
});

const ANSWERS = '[["Whip (Recommended)",null,"One cut."],["Cleft",null,"Two cuts."],["Bud",null,"None yet."]]';

test('D4: a question says who asks, gives its answers in order and the command, on Sessions and on the page of its run', async ({ page, live }) => {
  await show(page, live, (registry) => {
    liveRun(registry, { session: { name: 'EXPORT' } });
    addGate(registry, 'S2', { plan: 1, options: ANSWERS });
  });
  const asks = async (entry: Locator) => {
    await expect(entry.locator('.quote p.by')).toHaveText('As S2 asks it:');
    await expect(entry.locator('ol > li')).toHaveText([/Whip \(Recommended\)\s*One cut\./, /Cleft\s*Two cuts\./, /Bud\s*None yet\./]);
    await expect(entry).toContainText('Answer in its window:');
    await expect(entry.locator('pre code')).toHaveText('jorch show S2');
  };
  const waiting = cards(page, 'Waiting for you');
  await expect(waiting.locator('h3')).toHaveText(/S2 EXPORT asks you\s*\?arbitration/);
  await expect(waiting.getByRole('link', { name: 'S2 EXPORT' })).toHaveAttribute('href', '/sessions/S2');
  await expect(waiting).toContainText('G1. Plan: pruning. Asked:');
  await asks(waiting);

  await open(page, `${live.url}/sessions/S2`, 'dark');
  const gate = page.locator('#G1');
  await asks(gate);
  // Answered, and not judged yet.
  live.registry.exec(`UPDATE gate SET answer = 'Cleft', tool_use = 'call-1'`);
  await expect(gate.locator('ol')).toHaveCount(0);
  await expect(gate).not.toContainText('jorch show');
  await expect(gate.locator('.quote')).toContainText('Which graft for the old trees?');
});

test('D4: answers that cannot be read are left out, and the rest stays', async ({ page, live }) => {
  await show(page, live, (registry) => {
    liveRun(registry);
    addGate(registry, 'S2', { plan: 1, options: '{"a":1}' });
  });
  const waiting = cards(page, 'Waiting for you');
  await expect(waiting.locator('.quote')).toContainText('Which graft for the old trees?');
  await expect(waiting.locator('ol')).toHaveCount(0);
  await expect(waiting.locator('pre code')).toHaveText('jorch show S2');
});

test('D5: all the lines of a question and of what a request is about are in the quote, and the command is outside', async ({ page, live }) => {
  await show(page, live, (registry) => {
    liveRun(registry);
    addGate(registry, 'S2', { plan: 1, question: TRAP });
    addRequest(registry, 1, { object: TRAP });
  });
  const inside = async (quote: Locator, line: string) => {
    await expect(quote.locator('p.by')).toHaveText(line);
    expect(await quote.locator('p.text').last().innerText()).toBe(TRAP);
    await expect(quote).toHaveCSS('border-left-style', 'solid');
  };
  const waiting = cards(page, 'Waiting for you');
  await inside(waiting.locator('.quote'), 'As S2 asks it:');
  await expect(waiting.locator('.quote')).not.toContainText('jorch show');
  await expect(waiting.locator('pre')).toHaveText('jorch show S2');
  const request = cards(page, 'Requests between sessions');
  await expect(request.locator('.quote')).toHaveCount(2);
  await inside(request.locator('.quote').last(), 'About, as S2 RUN-S2 (plan pruning) says it:');
  await expect(request.locator('.quote').first().locator('.by')).toHaveText('As S2 RUN-S2 (plan pruning) asks it:');
});

test('D5: the questions of jorch alone, and a text that is empty or unknown, have no quote', async ({ page, live }) => {
  await show(page, live, (registry) => {
    liveRun(registry, { session: { state: 'reported' } });
    addGate(registry, 'S2', { plan: 1, ...CLOSURE, state: 'asked' });
    addGate(registry, 'S2', { plan: 1, ...FAILURE });
    addGate(registry, 'S1', { plan: 1, type: 'go', subject: '', question: 'Give the go?' });
    addPlan(registry, 2, 'sowing');
    addSession(registry, 'S3');
    addRun(registry, 'S3', 2);
    addSession(registry, 'S4', { state: 'reported' });
    addReport(registry, 'S4', 'blocked', '');
    addReport(registry, 'S3', 'question', 'made up', { fields: 'not json' });
    addRequest(registry, 1, { sender: 'S0', addressee: 'S3', text: '', object: '' });
  });
  await expect(cards(page, 'Waiting for you')).toHaveCount(3);
  await expect(cards(page, 'Waiting for you').locator('pre')).toHaveCount(3);
  await expect(card(page, 'Stuck', 'S3 ')).toContainText('Open points: unknown');
  await expect(card(page, 'Stuck', 'S4 ')).toContainText('Open points: none');
  const request = cards(page, 'Requests between sessions');
  await expect(request).toContainText('About: none');
  await expect(page.locator('#content .quote')).toHaveCount(0);
});

test('D5: the open points of a report are in a quote that says who wrote them', async ({ page, live }) => {
  await show(page, live, (registry) => {
    liveRun(registry, { session: { state: 'reported' } });
    addReport(registry, 'S2', 'blocked');
    addRequest(registry, 1, { sender: 'S0', addressee: 'S2' });
  });
  const points = card(page, 'Stuck', 'S2 ').locator('.quote');
  await expect(points.locator('.by')).toHaveText('S2 wrote, as its open points:');
  await expect(points.locator('.text')).toHaveText('the shed key is missing');
  await expect(cards(page, 'Requests between sessions').locator('.quote p.by')).toHaveText('As the orchestrator asks it:');
});

test('D5: the announcement of a new question says who asks it when the question is in a quote, and only then', async ({ page, live }) => {
  await show(page, live, liveRun);
  const log = page.getByRole('log', { name: 'New in Waiting for you' });
  addGate(live.registry, 'S2', { plan: 1 });
  await expect(log.locator('p')).toHaveText(['Waiting for you: G1, arbitration, as S2 asks it: Which graft for the old trees?']);
  addGate(live.registry, 'S2', { plan: 1, ...FAILURE });
  await expect(log.locator('p').last()).toHaveText(`Waiting for you: G2, arbitration: ${FAILURE.question}`);
});

test('D5: what the console says of the part of a request that is left out is outside the quote', async ({ page, live }) => {
  const text = 'a'.repeat(4001);
  await show(page, live, (registry) => {
    liveRun(registry);
    addRequest(registry, 1, { text, deadline: T + 1 });
    registry.insert('notice', { recipient: 'H', kind: 'request-overdue', object: 'Q1', text: 'made up', at: T });
  });
  for (const name of ['Waiting for you', 'Requests between sessions']) {
    const entry = card(page, name, 'Q1');
    await expect(entry).toContainText('1 character is left out: jorch export gives it.');
    await expect(entry.locator('.quote')).toHaveCount(1);
    await expect(entry.locator('.quote')).toContainText('asks it:');
    await expect(entry.locator('.quote')).not.toContainText('left out');
  }
});

/** All that the cards can say, on Sessions and on the page of the run S2. */
function everything(registry: any) {
  orchestrator(registry);
  addPlan(registry, 1, 'pruning');
  addSession(registry, 'S2', { name: 'EXPORT' });
  addRun(registry, 'S2', 1);
  addGate(registry, 'S2', { plan: 1, question: `${TRAP}\n${'graft'.repeat(60)}`, options: ANSWERS });
  addRequest(registry, 1, { text: 'graft'.repeat(900), object: TRAP, deadline: T + 1 });
  registry.insert('notice', { recipient: 'H', kind: 'request-overdue', object: 'Q1', text: 'made up', at: T });
  run(registry, 'S3', { state: 'reported' });
  addReport(registry, 'S3', 'blocked', 'graft'.repeat(60));
  addSession(registry, 'S4', { name: 'CHAT', type: 'talk', process: dead() });
  run(registry, 'S5', { turn: 0 });
  run(registry, 'S6', { turn_at: SIGN - HOURS_2 });
  run(registry, 'S7', { turn: null, background: null });
}

test('D6: what waits for you and what is stuck have the thick edge, and no other entry', async ({ page, live }) => {
  await show(page, live, everything);
  await expect(cards(page, 'Waiting for you')).toHaveCount(2);
  await expect(cards(page, 'Stuck')).toHaveCount(2);
  for (const size of PHONE_AND_TABLET) {
    await page.setViewportSize(size);
    const edges = await page.locator('#content section li.panel').evaluateAll((all) => all.map((one) => {
      const { borderLeftWidth, borderLeftColor, color } = getComputedStyle(one);
      const first = one.closest('section')!.querySelector('h2')!.textContent!.split(':')[0];
      return { first, width: borderLeftWidth, inTextColour: borderLeftColor === color };
    }));
    expect(edges.length).toBeGreaterThan(6);
    for (const { first, width, inTextColour } of edges) {
      const thick = first === 'Waiting for you' || first === 'Stuck';
      expect([first, width, inTextColour]).toEqual([first, thick ? '6px' : '1px', thick]);
    }
  }
});

test('D6: a stuck entry says its plan, none without a run, and its last sign of life', async ({ page, live }) => {
  await show(page, live, everything);
  await expect(card(page, 'Stuck', 'S3 ')).toContainText(/Plan: plan-3\. Last sign of life: \d.* ago\./);
  await expect(card(page, 'Stuck', 'S4 ')).toContainText(/Plan: none\. Last sign of life: \d.* ago\./);
  // With several repositories, the name of the plan says its repository.
  live.registry.exec(`UPDATE repo SET label = 'web'; INSERT INTO repo (path, trunk, label) VALUES ('/made/up/press', 'dev', 'api');
    UPDATE session SET turn_at = NULL WHERE address = 'S3'`);
  await expect(card(page, 'Stuck', 'S3 ')).toContainText('Plan: web:plan-3. Last sign of life: unknown.');
});

for (const theme of ['dark', 'light'] as const) {
  for (const size of PHONE_AND_TABLET) {
    test(`D7: ${theme} at ${size.width}, Sessions and the page of a run filled: axe finds nothing, nothing is wider than the window`, async ({ page, live }) => {
      await page.setViewportSize(size);
      await show(page, live, everything, '/sessions', theme);
      const check = async () => {
        const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations
          .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
        expect(violations).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
        // An entry clips what goes beyond it, so the page would not scroll: nothing is out of its entry, or cut in its own box.
        expect(await page.locator('#content .panel').evaluateAll((panels) => panels.flatMap((panel) => [...panel.querySelectorAll('*')]
          .filter((node) => node.getBoundingClientRect().right > panel.getBoundingClientRect().right + .5
            || (node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1))
          .map((node) => node.textContent)))).toEqual([]);
      };
      await expect(cards(page, 'Waiting for you')).toHaveCount(2);
      await check();
      await open(page, `${live.url}/sessions/S2`, theme);
      await expect(page.locator('#G1 ol > li')).toHaveCount(3);
      await check();
    });
  }
}
