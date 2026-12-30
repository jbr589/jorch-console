// Judges of `/sessions`, on the server of the console with made-up registries: each name below says what it judges.
import AxeBuilder from '@axe-core/playwright';
import { Page, expect } from '@playwright/test';
import {
  DECIDED, REPO, T, addEvent, addGate, addIntegration, addPlan, addReport, addRun, addSession, alive, close, closedWithReport, dead, decisionToApply, empty,
  failedTwice, gateAsked,
  interrupted, liveRun, oldClosure, orchard, orchestrator, reportBlocked, reportQuestion, reportToRead, severalPlans, startFailed,
} from '../test/support/registry.mjs';
import { time } from '../app/live/time';
import { Live, killWriter, test } from './support/live';
import { SIZES, THEMES, connection, open } from './support/site';

const TITLE = 'Sessions · jorch console';
const HOUR = 3_600_000;

const group = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
const heading = (page: Page, name: string) => group(page, name).getByRole('heading', { level: 2 });
const entries = (page: Page, name: string) => group(page, name).locator(':scope > ul > li');
const entry = (page: Page, name: string, text: string) => entries(page, name).filter({ hasText: text });
/** Opens the page on the registry that `write` makes from an empty one. */
async function show(page: Page, live: Live, write: (registry: unknown) => void, theme: 'dark' | 'light' = 'dark') {
  empty(live.registry);
  write(live.registry);
  await open(page, `${live.url}/sessions`, theme);
}

/** Every group filled: the closed run S2, the live run S3 that asks, the interrupted talk S4; `gone` adds the command to run. */
function everything(registry: any, { gone = false } = {}) {
  orchard(registry);
  registry.exec(`UPDATE session SET closed_at = ${T + 100 + 2 * HOUR + 60_000} WHERE address = 'S2'`);
  addSession(registry, 'S4', { name: 'CHAT', type: 'talk', process: dead() });
  if (gone) registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
}

test('D1: the six groups in their order, each with its count, the limit under the first', async ({ page, live }) => {
  await show(page, live, everything);
  await expect(page.getByRole('heading', { level: 2 }))
    .toHaveText(['Waiting for you: 1', 'Stuck: 1', 'Working: 0', 'At rest: 2', 'Queue: 0', 'Recently closed: 1']);
  await expect(group(page, 'Waiting for you')).toContainText(
    'Permission prompts, other question dialogs and some notices of jorch, such as a failed turn of a run, are not seen here. jorch status lists them.');
});

test('D1: every field of a gate that waits, of a stuck session, of a running one and of a closed one', async ({ page, live }) => {
  await show(page, live, everything);
  const gate = entries(page, 'Waiting for you');
  for (const text of ['S3 PRUNE asks you', '?arbitration', 'G1.', 'Which graft for the old trees?', 'Plan: pruning.',
    /Asked: \d.*, \d+ days ago\./, 'jorch show S3']) await expect(gate).toContainText(text);
  await expect(gate.getByRole('link', { name: 'S3 PRUNE' })).toHaveAttribute('href', '/sessions/S3');

  const stuck = entries(page, 'Stuck');
  for (const text of ['S4 CHAT', '■Interrupted', 'Paid by: Claude Code account', 'Next: the orchestrator']) await expect(stuck).toContainText(text);
  await expect(stuck.getByRole('link')).toHaveCount(0); // a talk has no page

  const run = entry(page, 'At rest', 'PRUNE');
  for (const text of ['S3 PRUNE', '◆waiting', 'run, interactive', 'Paid by: Claude Code account', /Turn: in progress\. Last prompt: \d.* ago\./, 'Background tasks: 2',
    /Last act: task check asked, \d.* ago/, 'Plan: pruning', /Task: ▶running\s*Failures: 1/, 'Integration: ✕refused']) {
    await expect(run).toContainText(text);
  }
  await expect(run).not.toContainText('Last report');
  await expect(run.locator('a[href^="/sessions/"]')).toHaveAttribute('href', '/sessions/S3');
  const main = entry(page, 'At rest', 'MAIN');
  for (const text of ['S1 MAIN', '?Unknown', 'orchestrator', 'Inbox, to handle: 2']) await expect(main).toContainText(text);
  await expect(main).not.toContainText('interactive');
  await expect(main.getByRole('link')).toHaveCount(0);

  const closed = entries(page, 'Recently closed');
  for (const text of ['S2 MULCH', 'Verdict: ✓done', 'Merged: b0..b1', 'Duration: 2 h 1 min', '▲open points']) {
    await expect(closed).toContainText(text);
  }
  await expect(closed.getByRole('link', { name: 'S2 MULCH' })).toHaveAttribute('href', '/sessions/S2');
});

test('D1: a running session shows the version and the verdict of its last report, and what it has none of', async ({ page, live }) => {
  await show(page, live, reportToRead);
  const run = entry(page, 'Working', 'S2');
  await expect(run).toContainText(/Last report: version 1\s*✓done/);
  await expect(run).not.toContainText('Integration');
});

test('D1: a closed session without a report has no verdict', async ({ page, live }) => {
  await show(page, live, oldClosure);
  await expect(entry(page, 'Recently closed', 'S3')).toContainText('Verdict: none');
});

test('D1: a closed run links to its page, also once its plan was started again', async ({ page, live }) => {
  await show(page, live, severalPlans);
  for (const address of ['S1', 'S2']) {
    await expect(entry(page, 'Recently closed', address).getByRole('link')).toHaveAttribute('href', `/sessions/${address}`);
  }
});

test('D1: a gate links to its session when that one runs a plan, stuck or not, and not for a go', async ({ page, live }) => {
  await show(page, live, (registry) => {
    failedTwice(registry);
    addGate(registry, 'S2', { plan: 1, subject: 'row', question: 'Which row first?' });
    addGate(registry, 'S1', { plan: 1, type: 'go', subject: '', question: 'Give the go?' });
  });
  await expect(entry(page, 'Stuck', 'S2')).toContainText('Failed twice');
  await expect(entry(page, 'Waiting for you', 'Which row first?').locator('a[href^="/sessions/"]')).toHaveAttribute('href', '/sessions/S2');
  await expect(entry(page, 'Waiting for you', 'Give the go?')).toContainText('jorch show S1');
  await expect(entry(page, 'Waiting for you', 'Give the go?').locator('a[href^="/sessions/"]')).toHaveCount(0);
});

test('D1: an empty group says so in one line, and does not claim it once the page is no longer up to date', async ({ page, live }) => {
  await show(page, live, orchestrator);
  await expect(entries(page, 'Waiting for you')).toHaveText('Nothing waits for you.');
  await expect(entries(page, 'Stuck')).toHaveText('Nothing is stuck.');
  await expect(entries(page, 'Recently closed')).toHaveText('No closed session to show.');
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  await expect(entries(page, 'Waiting for you')).toHaveText('Unknown now: nothing was here at the last read.');
  await expect(heading(page, 'Waiting for you')).toHaveText('Waiting for you: unknown');
  await expect(heading(page, 'Working')).toHaveText('Working: 1');
});

test('D1: nothing runs is said, and without any read every group is unknown', async ({ page, live }) => {
  await show(page, live, () => {});
  await expect(entries(page, 'Working')).toHaveText('No session is working.');
  await expect(entries(page, 'At rest')).toHaveText('No session is at rest.');
  // A server that has never read, and a page that has not either.
  await page.goto('about:blank');
  await live.stop();
  live.registry.exec('UPDATE meta SET schema = 1');
  await live.start();
  await page.goto(`${live.url}/sessions`);
  await expect(connection(page)).toContainText('Other schema');
  await expect(group(page, 'Working').locator('.slots')).toHaveText('Slots: unknown');
  for (const name of ['Waiting for you', 'Stuck', 'Working', 'At rest', 'Queue', 'Recently closed']) {
    await expect(heading(page, name)).toHaveText(`${name}: unknown`);
    await expect(entries(page, name)).toHaveText('Unknown: the registry has not been read.');
  }
  await expect(page).toHaveTitle(TITLE);
});

test('D1: durations go on without a message of the server, and the page stops its clock when left', async ({ page, live }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const running = new Set<unknown>();
    const { setInterval: set, clearInterval: clear } = window;
    Object.assign(window, {
      running,
      setInterval: (work: () => void, every: number) => {
        const timer = set(work, every);
        running.add(timer);
        return timer;
      },
      clearInterval: (timer: number) => {
        running.delete(timer);
        clear(timer);
      },
    });
  });
  const intervals = () => page.evaluate(() => (window as unknown as { running: Set<unknown> }).running.size);
  await show(page, live, (registry) => {
    gateAsked(registry);
    live.registry.exec(`UPDATE gate SET asked_at = ${Date.now() - 52_000}`);
  });
  await expect(entries(page, 'Waiting for you')).toContainText('less than 1 min ago');
  live.server().kill('SIGSTOP');
  await page.clock.fastForward(10_000);
  await expect(entries(page, 'Waiting for you')).toContainText(', 1 min ago');
  await expect(connection(page)).toContainText('Live');
  live.server().kill('SIGCONT');
  expect(await intervals()).toBe(1);
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Concepts' }).click();
  await expect.poll(intervals).toBe(0);
});

// Before schema 6, the made-up folder of the orchestrator, which does not exist, is no matter.
test.describe('on schema 5', () => {
  test.use({ schema: 5 });

  test('an empty group is not claimed empty, nor counted, when the registry needs recovery or cannot be read', async ({ page, live }) => {
    await show(page, live, orchestrator);
    const unknown = async (word: string) => {
      await expect(connection(page)).toContainText(word);
      for (const name of ['Waiting for you', 'Stuck', 'At rest', 'Queue', 'Recently closed']) {
        await expect(heading(page, name)).toHaveText(`${name}: unknown`);
        await expect(entries(page, name)).toHaveText('Unknown now: nothing was here at the last read.');
      }
    };
    killWriter(live.registry);
    await unknown('Needs recovery');
    live.registry.exec(`INSERT INTO repo (path, trunk) VALUES ('/made/up/pear', 'dev')`);
    await expect(heading(page, 'Stuck')).toHaveText('Stuck: 0');
    live.registry.exec(`UPDATE session SET process = 'not json' WHERE address = 'S1'`);
    await unknown('Unreadable registry');
  });
});

test('a gate without a plan and a report without readable open points say so', async ({ page, live }) => {
  await show(page, live, (registry: any) => {
    reportBlocked(registry);
    registry.exec(`UPDATE report SET fields = 'not json'`);
    addSession(registry, 'S3');
    addGate(registry, 'S3');
  });
  await expect(entries(page, 'Waiting for you')).toContainText('Plan: none.');
  await expect(entries(page, 'Stuck')).toContainText('Open points: unknown');
});

test('a question, an answer to apply and open points of several lines are shown on several lines', async ({ page, live }) => {
  const two = (what: string) => `${what} one\n${what} two`;
  await show(page, live, (registry: any) => {
    liveRun(registry);
    addGate(registry, 'S2', { plan: 1, question: two('question') });
    addSession(registry, 'S3');
    addGate(registry, 'S3', { ...DECIDED, answer: two('answer') });
    addSession(registry, 'S4', { state: 'reported' });
    addReport(registry, 'S4', 'blocked', two('point'));
  });
  for (const [name, what] of [['Waiting for you', 'question'], ['Stuck', 'answer'], ['Stuck', 'point']] as const) {
    const shown = group(page, name).getByText(`${what} one`);
    expect(await shown.innerText()).toContain(two(what));
  }
});

test('D2: a gate that is decided leaves without a reload, and the title holds the number that waits', async ({ page, live }) => {
  await show(page, live, (registry) => {
    gateAsked(registry);
    addGate(registry, 'S2', { plan: 1, subject: 'row', question: 'Which row first?' });
  });
  await expect(page).toHaveTitle(`(2) ${TITLE}`);
  // The router writes the title of the route at each navigation: the number stays, also with no message to write it again.
  live.server().kill('SIGSTOP');
  await page.waitForTimeout(500); // the one already sent is shown
  await page.getByRole('link', { name: 'Skip to content' }).focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/#content$/);
  await page.waitForTimeout(500);
  await expect(page).toHaveTitle(`(2) ${TITLE}`);
  live.server().kill('SIGCONT');
  await page.evaluate(() => Object.assign(window, { kept: true }));
  live.registry.exec(`UPDATE gate SET state = 'decided', answer = 'Whip', decided_at = ${T} WHERE id = 1`);
  await expect(page).toHaveTitle(`(1) ${TITLE}`);
  await expect(entries(page, 'Waiting for you')).toHaveCount(1);
  await expect(entries(page, 'Waiting for you')).toContainText('Which row first?');
  live.registry.exec(`UPDATE gate SET state = 'decided', answer = 'Whip', decided_at = ${T} WHERE id = 2`);
  await expect(page).toHaveTitle(TITLE);
  await expect(entries(page, 'Waiting for you')).toHaveText('Nothing waits for you.');
  expect(await page.evaluate(() => (window as unknown as { kept?: boolean }).kept)).toBe(true);
});

test('D2: the number leaves the title with the reader', async ({ page, live }) => {
  await show(page, live, gateAsked);
  await expect(page).toHaveTitle(`(1) ${TITLE}`);
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Concepts' }).click();
  await expect(page).toHaveTitle('jorch console');
  live.registry.exec(`INSERT INTO repo (path, trunk) VALUES ('/made/up/pear', 'dev')`);
  await page.waitForTimeout(1500);
  await expect(page).toHaveTitle('jorch console');
});

test('a report sent back, or of a session reopened after its run, no longer counts; one that counts is not said so', async ({ page, live }) => {
  await show(page, live, reportToRead);
  const run = entry(page, 'Working', 'S2');
  await expect(run).toContainText(/Last report: version 1\s*✓done/);
  await expect(run).not.toContainText('it no longer counts');
  live.registry.exec('UPDATE report SET stale = 1');
  await expect(run).toContainText(/Last report: version 1\s*✓done\s+it no longer counts/);
  // Its run is over, and the session at work again.
  live.registry.exec(`UPDATE run SET live = 0; UPDATE session SET state = 'active'`);
  await expect(run).toContainText('▶active');
  await expect(run).toContainText('its run is over');
  await expect(run).not.toContainText('Last report');
  await expect(page.locator('#content')).not.toContainText(/sent back/i);
});

test('a stuck or closed talk or framing has no link, on its name, its open points or its gate; a run keeps both', async ({ page, live }) => {
  await show(page, live, (registry: any) => {
    closedWithReport(registry, JSON.stringify({ 'Open points': 'the far row is left' }));
    addSession(registry, 'S2', { type: 'framing', process: dead() });
    // A talk that is stuck, a decision to apply, and alive: its other gate still waits for the human.
    addSession(registry, 'S3', { type: 'talk' });
    addGate(registry, 'S3', DECIDED);
    addGate(registry, 'S3', { subject: 'row', question: 'Which row first?' });
    for (const [address, plan, name] of [['S4', 1, 'pruning'], ['S5', 2, 'mulching']] as const) {
      addPlan(registry, plan, name);
      addSession(registry, address, { process: dead() });
      addRun(registry, address, plan);
    }
    addReport(registry, 'S5', 'done', 'the near row is left');
    close(registry, 'S5', T + 10);
  });
  for (const address of ['S2', 'S3']) {
    await expect(entry(page, 'Stuck', address)).toContainText(`RUN-${address}`);
    await expect(entry(page, 'Stuck', address).getByRole('link')).toHaveCount(0);
  }
  const gate = entry(page, 'Waiting for you', 'Which row first?');
  await expect(gate).toContainText('S3 RUN-S3');
  await expect(gate.locator('a[href^="/sessions/"]')).toHaveCount(0);
  await expect(entry(page, 'Stuck', 'S4').locator('a[href^="/sessions/"]')).toHaveAttribute('href', '/sessions/S4');
  const talk = entry(page, 'Recently closed', 'S1');
  await expect(talk).toContainText('▲open points');
  await expect(talk.getByRole('link')).toHaveCount(0);
  const run = entry(page, 'Recently closed', 'S5');
  await expect(run.getByRole('link', { name: 'S5 RUN-S5' })).toHaveAttribute('href', '/sessions/S5');
  await expect(run.getByRole('link', { name: 'open points' })).toHaveAttribute('href', '/sessions/S5#report');
});

const CAUSES: [name: string, write: typeof startFailed, sign: string, why: string | null, next: string | null][] = [
  ['start failed', startFailed, '!Start failed', null, null],
  ['interrupted', interrupted, '■Interrupted', null, null],
  ['decision to apply', decisionToApply, '⇢Decision to apply', 'Answer to apply: Abandon the plan', null],
  ['failed twice', failedTwice, '!!Failed twice', null, 'the session'],
  ['report blocked', reportBlocked, '▲Report blocked', 'wrote, as its open points:the shed key is missing', null],
  ['report question', reportQuestion, '?Report question', 'wrote, as its open points:which of the two rows first?', null],
];
for (const [name, write, sign, why, mover] of CAUSES) {
  for (const gone of [false, true]) {
    test(`D3: ${name}, orchestrator ${gone ? 'gone' : 'alive'}: its sign, its word and who moves`, async ({ page, live }) => {
      await show(page, live, (registry) => write(registry, { gone }));
      const stuck = entries(page, 'Stuck');
      await expect(stuck.locator('[data-state-pill]')).toHaveText(sign);
      await expect(stuck).toContainText(`Next: ${mover ?? (gone ? 'you: restart the orchestrator' : 'the orchestrator')}`);
      if (why) await expect(stuck).toContainText(why);
      await expect(stuck).not.toContainText('cannot be answered'); // no gate of it is open
      await expect(stuck.getByRole('link', { name: 'S2 RUN-S2' })).toHaveAttribute('href', '/sessions/S2');
      const waiting = entries(page, 'Waiting for you');
      if (!gone) return expect(waiting).toHaveText('Nothing waits for you.');
      await expect(waiting).toContainText('Restart the orchestrator');
      await expect(waiting).toContainText('The last one was S1.');
      await expect(waiting.locator('code')).toHaveText(['jorch resume S1', `jorch start ${REPO} --permission-mode auto --replace`]);
      for (const command of await waiting.locator('pre').all()) await expect(command).toHaveCSS('user-select', 'all');
    });
  }
}

test('D3: an interrupted session of a plan without its go waits for you, and says its question is stuck', async ({ page, live }) => {
  await show(page, live, (registry) => interrupted(registry, { noGo: true, gate: true }));
  const stuck = entries(page, 'Stuck');
  await expect(stuck).toContainText('Its question cannot be answered until it is resumed.');
  await expect(stuck).toContainText('Next: you: its plan needs a new go');
  const waiting = entries(page, 'Waiting for you');
  await expect(waiting).toHaveText([/Plan pruning: its run needs a new go/]);
  await expect(waiting.locator('pre')).toHaveText(['jorch abandon S2']);
});

test('D3: without any former orchestrator, the command starts one', async ({ page, live }) => {
  await show(page, live, () => {});
  const waiting = entries(page, 'Waiting for you');
  await expect(waiting).toContainText('Start the orchestrator');
  await expect(waiting).toContainText('No session has been the orchestrator yet.');
  await expect(waiting.locator('code')).toHaveText('jorch start <repository> --permission-mode <mode>');
});

test('D8: the closure agreed ahead is said under the slots while it holds, and its question waits with its own words', async ({ page, live }) => {
  const end = Date.now() + 7_200_000;
  const ask = (row: object) => addGate(live.registry, 'S1', { type: 'closure', target: 'S0', subject: '', ...row });
  await show(page, live, (registry) => {
    orchestrator(registry);
    ask({ id: 52, state: 'decided', answer: 'Yes', decision: 'ahead', subject: new Date(end).toISOString(), decided_at: T });
  });
  const line = group(page, 'Working').getByText('You agreed ahead');
  const covers = (until: string) => 'You agreed ahead (G52) to the closure of each finished talk, framing or run whose work is all on the '
    + `trunk, and of each orchestrator that has handed its job over, until ${until} Not of a session that you chose to keep open, nor of one where you have written since it `
    + 'finished. To take it back, run this command in a terminal.';
  await expect(line).toHaveText(covers(`${time(end)}.`));
  await expect(group(page, 'Working').locator('pre')).toHaveText('jorch gate withdraw G52');
  // Under the line of the slots.
  await expect(group(page, 'Working').getByText('Slots:').locator('+ p')).toContainText('You agreed ahead');
  live.registry.exec("UPDATE gate SET subject = '' WHERE id = 52");
  await expect(line).toHaveText(covers('you take it back.'));
  live.registry.exec(`UPDATE gate SET subject = '${new Date(Date.now() - 1000).toISOString()}' WHERE id = 52`);
  await expect(line).toHaveCount(0);
  live.registry.exec("UPDATE gate SET subject = '' WHERE id = 52");
  await expect(line).toHaveCount(1);
  ask({ id: 53, question: 'Agree ahead to the closure of the former orchestrators?' });
  live.registry.exec("UPDATE session SET dialog = 'question' WHERE address = 'S1'");
  await expect(entry(page, 'Waiting for you', 'G53')).toContainText('Agree ahead to the closure of the former orchestrators?');
  await expect(line).toHaveCount(0);
  for (const [state, decision] of [['lapsed', 'NULL'], ['decided', 'NULL']]) {
    live.registry.exec("UPDATE gate SET state = 'decided', decision = 'ahead' WHERE id = 53");
    await expect(line).toContainText('(G53)');
    live.registry.exec(`UPDATE gate SET state = '${state}', decision = ${decision} WHERE id = 53`);
    await expect(line).toHaveCount(0);
  }
});

for (const schema of [2, 9]) {
  test.describe(`a registry of schema ${schema}`, () => {
    test.use({ schema });

    test('D8: the closure agreed ahead covers no run, in the sentence of before', async ({ page, live }) => {
      await show(page, live, (registry) => {
        orchestrator(registry);
        addGate(registry, 'S1', { id: 52, type: 'closure', target: 'S0', subject: '', state: 'decided', answer: 'Yes', decision: 'ahead', decided_at: T });
      });
      await expect(group(page, 'Working').getByText('You agreed ahead')).toHaveText('You agreed ahead (G52) to the closure of each finished '
        + 'talk or framing, and of each orchestrator that has handed its job over, until you take it back. Not of a session that you chose '
        + 'to keep open, nor of one where you have written since it finished. To take it back, run this command in a terminal.');
    });
  });
}

test('D4: what is not known is written unknown, never idle', async ({ page, live }) => {
  await show(page, live, (registry) => orchestrator(registry, { turn: null, turn_at: null, background: null }));
  const main = entries(page, 'At rest');
  await expect(main).toContainText('Last sign of life: unknown.');
  await expect(main).toContainText('Turn: unknown. Last prompt: unknown.');
  await expect(main).toContainText('Background tasks: unknown');
  await expect(main).toContainText('Last act: unknown');
  await expect(page.locator('#content')).not.toContainText(/idle/i);
  live.registry.exec(`UPDATE session SET turn = 0, background = '[]' WHERE address = 'S1'`);
  await expect(main).toContainText('Turn: none in progress.');
  await expect(main).not.toContainText('Background tasks');
});

test('D4: a state of an unknown word is the pill unknown with the raw word', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    live.registry.exec(`PRAGMA ignore_check_constraints = 1; UPDATE session SET state = 'dreaming' WHERE address = 'S1'`);
  });
  const pill = entries(page, 'At rest').locator('[data-state-pill]');
  await expect(pill).toHaveText('?dreaming');
  await expect(pill).toHaveAttribute('data-tone', 'unknown');
});

test('D4: a text of the registry that holds HTML stays text', async ({ page, live }) => {
  const html = '<img src=x onerror="window.run=1"><b>bold</b>';
  await show(page, live, (registry) => {
    gateAsked(registry, { plan: { name: html } });
    live.registry.exec(`UPDATE gate SET question = '${html}'; UPDATE session SET name = '${html}' WHERE address = 'S2'`);
  });
  const waiting = entries(page, 'Waiting for you');
  await expect(waiting.getByText(html, { exact: true })).toBeVisible();
  await expect(waiting).toContainText(`Plan: ${html}.`);
  await expect(entry(page, 'At rest', 'S2')).toContainText(`S2 ${html}`);
  await expect(page.locator('#content').locator('img, b')).toHaveCount(0);
});

test('D5: a closed run that leaves open points links to its report, one that leaves none does not', async ({ page, live }) => {
  await show(page, live, everything);
  const link = entries(page, 'Recently closed').getByRole('link', { name: 'open points' });
  await expect(link).toHaveAttribute('href', '/sessions/S2#report');
  await expect(link.locator('[data-state-pill]')).toHaveText('▲open points');
  await expect(link.locator('[data-state-pill]')).toHaveCSS('text-decoration-line', 'underline');
});

test('D5: a done report without open points has no such pill', async ({ page, live }) => {
  await show(page, live, (registry) => closedWithReport(registry, JSON.stringify({ 'Open points': 'None.' })));
  await expect(entries(page, 'Recently closed')).toContainText('Verdict: ✓done');
  await expect(entries(page, 'Recently closed')).not.toContainText('open points');
  await expect(entries(page, 'Recently closed')).toContainText('Merged: none');
  await expect(entries(page, 'Recently closed')).toContainText('Duration: unknown');
});

test('D6: an update moves neither the focus nor the scroll', async ({ page, live }) => {
  await page.setViewportSize({ width: 800, height: 500 });
  await show(page, live, everything);
  const link = entry(page, 'At rest', 'PRUNE').locator('a[href^="/sessions/"]');
  await link.focus();
  await link.evaluate((node) => Object.assign(window, { held: node }));
  const state = () => page.evaluate(() => {
    const { held } = window as unknown as { held: Element };
    return { focused: document.activeElement === held, top: Math.round(held.getBoundingClientRect().top), scroll: Math.round(scrollY) };
  });
  const before = await state();
  expect(before.scroll).toBeGreaterThan(0);
  addEvent(live.registry, T + 700, 'S3', 'report-write');
  await expect(entry(page, 'At rest', 'PRUNE')).toContainText('Last act: report-write');
  expect(await state()).toEqual(before);
  // An entry more, above: the browser may follow it, the reader sees the same place.
  addGate(live.registry, 'S3', { plan: 2, subject: 'row', question: 'Which row first?' });
  await expect(entries(page, 'Waiting for you')).toHaveCount(2);
  expect(await state()).toMatchObject({ focused: true, top: before.top });
});

/** The entry holds the focus on its link and a selected line; `change` comes in one message, and both stay where they were. */
async function held(page: Page, live: Live, one: ReturnType<typeof entry>, line: string, change: () => void, seen: () => Promise<void>) {
  const link = one.locator('a[href^="/sessions/"]');
  await link.focus();
  await link.evaluate((node) => Object.assign(window, { held: node }));
  await one.getByText(line).evaluate((node) => getSelection()!.selectAllChildren(node));
  const state = () => page.evaluate(() => {
    const { held } = window as unknown as { held: Element };
    return { focused: document.activeElement === held, selected: String(getSelection()), top: held.getBoundingClientRect().top };
  });
  const before = await state();
  expect(before.selected).toContain(line);
  live.server().kill('SIGSTOP');
  change();
  live.server().kill('SIGCONT');
  await seen();
  // Under a pixel, not the same rounded pixel: the browser follows an entry by whole pixels, and the heights have parts of one.
  const after = await state();
  expect(after).toEqual({ ...before, top: after.top });
  expect(Math.abs(after.top - before.top)).toBeLessThan(1);
}

test('D6: a working entry that stays keeps focus, selection and place when one before it leaves and one comes', async ({ page, live }) => {
  await page.setViewportSize({ width: 800, height: 500 });
  // One plan has one live run: each comes with a plan of its own.
  const run = (registry: any, address: string) => {
    const id = Number(address.slice(1));
    addPlan(registry, id, `plan-${id}`);
    addSession(registry, address);
    addRun(registry, address, id);
  };
  await show(page, live, (registry) => {
    liveRun(registry);
    run(registry, 'S3');
  });
  await held(page, live, entry(page, 'Working', 'S3'), 'Plan: plan-3', () => {
    close(live.registry, 'S2', T);
    run(live.registry, 'S4');
  }, async () => {
    await expect(entries(page, 'Working')).toContainText(['S1 MAIN', 'S3 RUN-S3', 'S4 RUN-S4']);
    await expect(entries(page, 'Working')).toHaveCount(3);
  });
});

/**
 * A line of `one` is selected; `change` comes in one message, and the line stays selected. The entry holds no focus: given back
 * to it, the focus would not tell an entry that was moved, while the selection does.
 */
async function selected(page: Page, live: Live, one: ReturnType<typeof entry>, line: string, change: () => void, seen: () => Promise<void>) {
  await one.getByText(line).evaluate((node) => getSelection()!.selectAllChildren(node));
  const selection = () => page.evaluate(() => String(getSelection()));
  expect(await selection()).toContain(line);
  live.server().kill('SIGSTOP');
  change();
  live.server().kill('SIGCONT');
  await seen();
  expect(await selection()).toContain(line);
}

test('a stuck entry that stays keeps its selected text when one before it leaves and one comes', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    for (const address of ['S2', 'S3']) otherRun(registry, address, { process: dead() });
  });
  await selected(page, live, entry(page, 'Stuck', 'S3'), 'Next: the orchestrator', () => {
    close(live.registry, 'S2', T);
    otherRun(live.registry, 'S4', { process: dead() });
  }, () => expect(entries(page, 'Stuck')).toContainText(['S3 RUN-S3', 'S4 RUN-S4']));
});

test('the last closed run keeps its selected text when the one above it is reopened and an older one comes', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    for (let id = 3; id <= 8; id += 1) {
      otherRun(registry, `S${id}`);
      addIntegration(registry as never, `S${id}`, 'integrated', { expected: 'a0', merge: `m${id}` });
      close(registry as never, `S${id}`, T + id);
    }
  });
  await expect(entries(page, 'Recently closed')).toContainText(['S8', 'S7', 'S6', 'S5', 'S4']);
  await selected(page, live, entry(page, 'Recently closed', 'S4'), 'Merged: a0..m4',
    () => live.registry.exec(`UPDATE session SET state = 'active', closed_at = NULL WHERE address = 'S5'`),
    () => expect(entries(page, 'Recently closed')).toContainText(['S8', 'S7', 'S6', 'S4', 'S3']));
});

test('D6: a gate that stays keeps focus, selection and place, and no empty line shows when all are replaced', async ({ page, live }) => {
  await page.setViewportSize({ width: 800, height: 500 });
  const ask = (registry: any, subject: string) => addGate(registry, 'S2', { plan: 1, subject, question: `Which ${subject} first?` });
  const decide = (id: number) => live.registry.exec(`UPDATE gate SET state = 'decided', answer = 'Whip', decided_at = ${T} WHERE id = ${id}`);
  await show(page, live, (registry) => {
    liveRun(registry);
    ask(registry, 'row');
    ask(registry, 'tree');
  });
  await held(page, live, entry(page, 'Waiting for you', 'tree'), 'Which tree first?', () => {
    decide(1);
    ask(live.registry, 'graft');
  }, () => expect(entries(page, 'Waiting for you')).toContainText(['Which tree first?', 'Which graft first?']));
  await page.locator('#content').evaluate((content) => {
    const added: string[] = [];
    Object.assign(window, { added });
    new MutationObserver((changes) => changes.forEach((change) => change.addedNodes.forEach((node) => added.push(node.textContent!))))
      .observe(content, { childList: true, subtree: true });
  });
  live.server().kill('SIGSTOP');
  decide(2);
  decide(3);
  ask(live.registry, 'stake');
  live.server().kill('SIGCONT');
  await expect(entries(page, 'Waiting for you')).toContainText(['Which stake first?']);
  await expect(entries(page, 'Waiting for you')).toHaveCount(1);
  expect((await page.evaluate(() => (window as unknown as { added: string[] }).added)).join()).not.toContain('Nothing waits for you.');
});

const link = (page: Page, name: string, text: string) => group(page, name).getByRole('link', { name: text });
/** A second run, on a plan of its own. */
function otherRun(registry: any, address: string, session: object = {}) {
  const id = Number(address.slice(1));
  addPlan(registry, id, `plan-${id}`);
  addSession(registry, address, session);
  addRun(registry, address, id);
}
/** The focus is put on the link `from`; `change` moves its entry, and the focus goes to the link `to`. */
async function follows(from: ReturnType<typeof link>, to: ReturnType<typeof link>, change: () => void) {
  await from.focus();
  change();
  await expect(from).toHaveCount(0);
  await expect(to).toBeFocused();
}

test('the focus follows an entry from Working to Stuck, where others are', async ({ page, live }) => {
  await show(page, live, (registry) => {
    liveRun(registry);
    otherRun(registry, 'S3', { process: dead() });
  });
  await follows(link(page, 'Working', 'S2 RUN-S2'), link(page, 'Stuck', 'S2 RUN-S2'),
    () => live.registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S2'`));
});

test('the focus follows an entry from Stuck to Working', async ({ page, live }) => {
  await show(page, live, interrupted);
  await follows(link(page, 'Stuck', 'S2 RUN-S2'), link(page, 'Working', 'S2 RUN-S2'),
    () => live.registry.exec(`UPDATE session SET process = '${alive()}' WHERE address = 'S2'`));
});

test('the focus follows an entry from Working to Recently closed, where others are, without scrolling', async ({ page, live }) => {
  await page.setViewportSize({ width: 800, height: 320 });
  await show(page, live, (registry) => {
    liveRun(registry);
    otherRun(registry, 'S3');
    close(registry as never, 'S3', T);
  });
  const from = link(page, 'Working', 'S2 RUN-S2');
  await from.evaluate((node: HTMLElement) => node.focus({ preventScroll: true }));
  close(live.registry, 'S2', T + 10);
  await expect(from).toHaveCount(0);
  await expect(link(page, 'Recently closed', 'S2 RUN-S2')).toBeFocused();
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test('the focus on the open points of a closed run that is reopened goes to its entry in Working', async ({ page, live }) => {
  await show(page, live, (registry) => {
    liveRun(registry);
    addReport(registry as never, 'S2', 'done', 'the far row is left');
    close(registry as never, 'S2', T);
  });
  await follows(link(page, 'Recently closed', 'open points'), link(page, 'Working', 'S2 RUN-S2'),
    () => live.registry.exec(`UPDATE session SET state = 'active', closed_at = NULL WHERE address = 'S2'`));
});

test('the focus on a gate that no longer waits goes to the entry of its session in Working', async ({ page, live }) => {
  await show(page, live, gateAsked);
  await follows(link(page, 'Waiting for you', 'S2 RUN-S2'), link(page, 'Working', 'S2 RUN-S2'),
    () => live.registry.exec(`UPDATE gate SET state = 'decided', answer = 'Whip', decided_at = ${T}`));
});

test('a reader who has left a link does not get the focus back', async ({ page, live }) => {
  await show(page, live, liveRun);
  const from = link(page, 'Working', 'S2 RUN-S2');
  await from.focus();
  // A message while the link is held, and no other one after it.
  addEvent(live.registry, T, 'S2', 'sign');
  await expect(entry(page, 'Working', 'S2')).toContainText('Last act: sign of life');
  live.server().kill('SIGSTOP');
  await page.mouse.click(4, 300); // the margin of the page
  const onBody = () => page.evaluate(() => document.activeElement === document.body);
  expect(await onBody()).toBe(true);
  // Written again without a message, then with one.
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  expect(await onBody()).toBe(true);
  await live.start();
  await expect(connection(page)).toContainText('Live', { timeout: 10_000 });
  close(live.registry, 'S2', T);
  await expect(from).toHaveCount(0);
  expect(await onBody()).toBe(true);
});

test('D6: entries read after the page has said unknown are announced, once', async ({ page, live }) => {
  empty(live.registry);
  gateAsked(live.registry);
  live.registry.exec('UPDATE meta SET schema = schema + 1');
  await page.goto(`${live.url}/sessions`);
  await expect(connection(page)).toContainText('Other schema');
  live.registry.exec('UPDATE meta SET schema = schema - 1');
  const said = page.getByRole('log').locator('p');
  await expect(said).toHaveText(['Waiting for you: G1, arbitration, as S2 asks it: Which graft for the old trees?']);
  addEvent(live.registry, T + 700, 'S2', 'report-write');
  await expect(entry(page, 'At rest', 'S2')).toContainText('report-write');
  await expect(said).toHaveCount(1);
});

/** What is added to the log from now on. */
async function heard(page: Page) {
  await page.getByRole('log').evaluate((region) => {
    const said: string[] = [];
    Object.assign(window, { said });
    new MutationObserver((changes) => changes.forEach((change) => change.addedNodes.forEach((node) => {
      if (node.nodeType === Node.ELEMENT_NODE) said.push(node.textContent!);
    }))).observe(region, { childList: true, subtree: true });
  });
  return () => page.evaluate(() => (window as unknown as { said: string[] }).said);
}

test('D6: an announced entry that still waits is not said again when one before it leaves and one comes', async ({ page, live }) => {
  const ask = (registry: any, subject: string) => addGate(registry, 'S2', { plan: 1, subject, question: `Which ${subject} first?` });
  const line = (id: number, subject: string) => `Waiting for you: G${id}, arbitration, as S2 asks it: Which ${subject} first?`;
  await show(page, live, liveRun);
  await expect(connection(page)).toContainText('Live');
  const said = await heard(page);
  ask(live.registry, 'row');
  await expect.poll(said).toEqual([line(1, 'row')]);
  ask(live.registry, 'tree');
  await expect.poll(said).toEqual([line(1, 'row'), line(2, 'tree')]);
  live.server().kill('SIGSTOP');
  live.registry.exec(`UPDATE gate SET state = 'decided', answer = 'Whip', decided_at = ${T} WHERE id = 1`);
  ask(live.registry, 'stake');
  live.server().kill('SIGCONT');
  await expect(page.getByRole('log').locator('p')).toHaveText([line(2, 'tree'), line(3, 'stake')]);
  expect(await said()).toEqual([line(1, 'row'), line(2, 'tree'), line(3, 'stake')]);
});

test('D6: a new entry that waits for you is announced once, what was there is not, nor again after a loss', async ({ page, live }) => {
  await show(page, live, gateAsked);
  const log = page.getByRole('log');
  await expect(log).toHaveText('');
  const said = await heard(page);
  const first = 'Waiting for you: G2, arbitration, as S2 asks it: Which row first?';
  addGate(live.registry, 'S2', { plan: 1, subject: 'row', question: 'Which row first?' });
  await expect.poll(said).toEqual([first]);
  await page.waitForTimeout(6000); // past a message that says nothing new
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  await live.start();
  await expect(connection(page)).toContainText('Live', { timeout: 10_000 });
  // Nor after a read without an overview.
  live.registry.exec('UPDATE meta SET schema = schema + 1');
  await expect(connection(page)).toContainText('Other schema');
  live.registry.exec('UPDATE meta SET schema = schema - 1');
  await expect(connection(page)).toContainText('Live');
  await expect(entries(page, 'Waiting for you')).toHaveCount(2);
  expect(await said()).toEqual([first]);
  live.registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
  await expect.poll(said, { timeout: 10_000 }).toEqual([first, 'Waiting for you: Restart the orchestrator']);
});

for (const theme of THEMES) {
  for (const size of SIZES) {
    test(`D7: ${theme} at ${size.width}, all groups filled: axe finds nothing and nothing scrolls sideways`, async ({ page, live }) => {
      await page.setViewportSize(size);
      const long = 'graft'.repeat(60);
      await show(page, live, (registry) => {
        everything(registry, { gone: true });
        live.registry.exec(`UPDATE gate SET question = '${long}'; UPDATE session SET name = '${long}' WHERE address IN ('S2', 'S4');
          UPDATE session SET repo = '/made/up/${long}'; UPDATE integration SET "merge" = '${long}' WHERE "merge" = 'b1'`);
      }, theme);
      await expect(entries(page, 'Waiting for you')).toHaveCount(2);
      for (const name of ['Stuck', 'At rest', 'Recently closed']) await expect(heading(page, name)).not.toContainText(/: (0|unknown)$/);
      const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations
        .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
      expect(violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
      // A panel clips what goes past it: nothing may, or it would be lost rather than scroll.
      const clipped = await page.locator('#content li.panel').evaluateAll((panels) => panels.flatMap((panel) =>
        [...panel.querySelectorAll('*')].filter((node) => node.getBoundingClientRect().right > panel.getBoundingClientRect().right)
          .map((node) => node.textContent)));
      expect(clipped).toEqual([]);
    });
  }
}
