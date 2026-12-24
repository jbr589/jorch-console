// Judges of `/sessions/<address>`, on the server of the console with made-up registries: each name below says what it judges.
import AxeBuilder from '@axe-core/playwright';
import { Page, expect } from '@playwright/test';
import {
  CHOSEN, T, addEvent, addGate, addPlan, addReport, addRun, addSession, close, empty, fullRun, gateAnswered, interrupted, liveRun,
  startFailed,
} from '../test/support/registry.mjs';
import { time } from '../app/live/time';
import { Live, test } from './support/live';
import { SIZES, THEMES, barBox, connection, open } from './support/site';

const steps = (page: Page) => page.locator('#content ol > li');
const step = (page: Page, name: string | RegExp) => steps(page).filter({ has: page.getByRole('heading', { level: 3, name }) });
const header = (page: Page) => page.locator('#content .panel').first();
const names = (page: Page) => steps(page).locator('h3').allInnerTexts().then((all) => all.map((text) => text.split(/\s*\n|(?=[■▶✓✕?▲○↑])/)[0].trim()));

/** Opens the page of the run S2 of the registry that `write` makes from an empty one. */
async function show(page: Page, live: Live, write: (registry: unknown) => void, hash = '', theme: 'dark' | 'light' = 'dark') {
  empty(live.registry);
  write(live.registry);
  await open(page, `${live.url}/sessions/S2${hash}`, theme);
}
/** One more event, which the page shows: a whole message of the feed has been read since. */
async function read(page: Page, live: Live, act: string) {
  addEvent(live.registry, T + 3_600_000, 'S2', act);
  await expect(page.locator('#content')).toContainText(act, { timeout: 10_000, useInnerText: false });
}

test('D1: the header and the steps in their order, with every field of the run', async ({ page, live }) => {
  await show(page, live, fullRun);
  await expect(page).toHaveTitle('S2 · jorch console');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('S2 PRUNE');
  await expect(connection(page)).toContainText('Live');
  for (const text of [/⊘\s*Closed/, 'Planpruning', 'Plan filedocs/plans/pruning.md', 'Revisiona1b2c3', 'Versiontest', 'Runover',
    'Attempt2', 'Permission modeauto', 'Paid byClaude Code account', 'Interactiveyes']) await expect(header(page)).toContainText(text);
  await expect(header(page)).not.toContainText('stored');
  expect(await names(page)).toEqual(['Go', 'Launch', 'Task', 'Gate G2', 'Integration', 'Integration', 'Report, version 1',
    'Report, version 2', 'Closure']);

  const has = async (one: ReturnType<typeof step>, texts: (string | RegExp)[]) => {
    for (const text of texts) await expect(one).toContainText(text);
  };
  // Each step has its own time, and its own distance to the one above.
  const after = (minute: number, gap: number) => `${time(T + minute * 60_000)}, ${gap} min after the previous step with a time`;
  await expect(steps(page).locator('p.when')).toHaveText([
    `Decided: ${time(T)}`, `Launched: ${after(2, 2)}`, `Ended: ${after(5, 3)}`, `Decided: ${after(9, 4)}`, `Asked: ${after(14, 5)}`,
    `Asked: ${after(20, 6)}`, `Filed: ${after(27, 7)}`, `Filed: ${after(35, 8)}`, `Closed: ${after(44, 9)}`,
  ]);
  await has(step(page, 'Go'), ['GateG1, go', '✓decided', 'Go for pruning?', 'AnswerGive the go', 'Notenone']);
  await has(step(page, 'Launch'), ['Worktree/made/up/worktrees/S2', 'BranchS2', 'Basea0',
    'Worktree stateremoved']);
  await has(step(page, /^Task/), ['✓done', 'Failures1', 'Start commita0', 'Checked commitc3',
    'c2: red', 'Why it is red', 'c3: green']);
  await has(step(page, 'Gate G2'), ['GateG2, arbitration', 'Which graft for the old trees?', 'AnswerWhip',
    'Notethe short one']);
  const [refused, landed] = [steps(page).nth(4), steps(page).nth(5)];
  await has(refused, ['✕refused', 'Headc3', 'Expectednone', 'Mergenone', 'Refusednot-green', 'Reasonone test is red']);
  await has(landed, ['✓integrated', 'Expecteda0', 'Mergeb0', 'ReviewVerdict: no finding', 'Review file/made/up/review.md', 'Tests run3',
    'Test filesshears.test.mjs']);
  await has(step(page, /^Report, version 1/), ['▲blocked', 'PrecheckANOMALY', 'Acknowledgedno', 'Staleyes',
    'the shears are blunt', 'verdict: blocked']);
  await has(step(page, /^Report, version 2/), ['✓done', 'Acknowledgedyes', 'Staleno', 'the far row is left',
    'open points: the far row is left', 'Teststhree of them', 'D1: every tree is pruned.']);
});

test('D1: the long texts are folded, but the open points and the anomalies of the last report', async ({ page, live }) => {
  await show(page, live, fullRun);
  for (const text of ['the far row is not cut', 'three of them', 'D1: every tree is pruned.', 'the shears are blunt', 'verdict: blocked']) {
    await expect(page.getByText(text, { exact: true })).toBeHidden();
  }
  await expect(page.getByText('the far row is left', { exact: true })).toBeVisible();
  await expect(page.getByText('open points: the far row is left')).toBeVisible();
  const events = page.locator('#content details.panel');
  await expect(events.getByRole('listitem').first()).toBeHidden();
  await events.locator('summary').click();
  await expect(events.locator('summary')).toHaveText('The last 2, the latest first');
  await expect(events.getByRole('listitem')).toHaveText([/\d\d:\d\d:\d\d S2 report S2$/, /\d\d:\d\d:\d\d S1 launch S2$/]);
});

test('D1: a step not reached says so, and one without a time shows none', async ({ page, live }) => {
  await show(page, live, (registry) => {
    startFailed(registry);
    live.registry.exec('UPDATE task SET started_at = NULL');
  });
  await expect(step(page, 'Go')).toContainText('Not reached.');
  await expect(step(page, 'Gates')).toContainText('No gate was asked.');
  for (const name of [/^Integration/, /^Report/, 'Closure']) await expect(step(page, name)).toContainText('Not reached.');
  await expect(step(page, 'Launch')).not.toContainText('Launched:');
  await expect(step(page, /^Task/)).toContainText('Not reached.');
  await expect(steps(page)).not.toContainText(['the previous step']);
});

test('D1: what the registry has not kept is said', async ({ page, live }) => {
  await show(page, live, (registry) => {
    // Inserted closed, as an older jorch left it: an update to this state would keep the time.
    liveRun(registry, { session: { state: 'closed', process: null, permission_mode: null }, run: { live: 0 } });
    addEvent(registry, T, 'S1', 'launch', 'S2');
    live.registry.exec('DELETE FROM worktree');
  });
  await expect(header(page)).toContainText('Permission modeunknown');
  await expect(header(page)).not.toContainText('Interactive');
  await expect(step(page, 'Go')).toContainText('No go of this revision was found.');
  await expect(step(page, 'Launch')).toContainText('No worktree.');
  await expect(step(page, 'Closure')).toContainText('Closed, at a time that was not kept.');
});

test('D1: a gate answered but not decided says when it was answered', async ({ page, live }) => {
  await show(page, live, gateAnswered);
  const gate = step(page, 'Gate G1');
  await expect(gate).toContainText(/\?\s*asked/);
  await expect(gate).toContainText('Answered:');
  await expect(gate).not.toContainText('Decided:');
  live.registry.exec(`UPDATE gate SET state = 'lapsed'`);
  await expect(gate).toContainText('lapsed', { timeout: 10_000 });
  await expect(gate).toContainText('Answered:');
  await expect(gate).not.toContainText('Decided:');
});

test('D1: the time of a task is its start until it is done or has failed twice, then its end', async ({ page, live }) => {
  await show(page, live, liveRun);
  const task = step(page, /^Task/);
  await expect(task).toContainText('Started:');
  live.registry.exec(`UPDATE task SET state = 'failed', failures = 1`);
  await expect(task).toContainText('Failures1', { timeout: 10_000 });
  await expect(task).toContainText('Started:');
  live.registry.exec(`UPDATE task SET state = 'failed', failures = 2`);
  await expect(task).toContainText('Ended:', { timeout: 10_000 });
});

test('D1: a gate without a question says none', async ({ page, live }) => {
  await show(page, live, (registry) => {
    fullRun(registry);
    live.registry.exec(`UPDATE gate SET question = ''`);
  });
  await expect(step(page, 'Gate G2')).toContainText('Questionnone');
});

test('D2: an observed state hides the stored one and names it', async ({ page, live }) => {
  await show(page, live, interrupted);
  await expect(header(page).locator('.state')).toHaveText(/^\s*■\s*Interrupted\s*\(stored: active\)\s*$/);
  await show(page, live, startFailed);
  await expect(header(page).locator('.state')).toHaveText(/^\s*!\s*Start failed\s*\(stored: launched\)\s*$/, { timeout: 10_000 });
});

test('D2: an unknown word is the pill unknown with the raw word', async ({ page, live }) => {
  await show(page, live, (registry) => {
    liveRun(registry);
    live.registry.exec(`PRAGMA ignore_check_constraints = 1; UPDATE session SET state = 'dreaming'; UPDATE task SET state = 'pondering'`);
  });
  for (const [where, word] of [[header(page), 'dreaming'], [step(page, /^Task/), 'pondering']] as const) {
    const pill = where.locator('[data-state-pill]');
    await expect(pill).toHaveText(`?${word}`);
    await expect(pill).toHaveAttribute('data-tone', 'unknown');
  }
});

test('D3: a text of another shape is shown as it is', async ({ page, live }) => {
  await show(page, live, (registry) => {
    fullRun(registry);
    live.registry.exec(`UPDATE task SET results = '{"c3":"green"}'; UPDATE integration SET evidence = '{"code":7}';
      UPDATE report SET fields = '["no label"]', anomalies = 'not json {'`);
  });
  await expect(step(page, /^Task/).locator('pre')).toHaveText('{"c3":"green"}');
  await expect(steps(page).nth(4).locator('pre')).toHaveText('{"code":7}');
  const last = step(page, /^Report, version 2/);
  await expect(last.getByText('["no label"]', { exact: true })).toBeVisible();
  await expect(last.getByText('not json {', { exact: true })).toBeVisible();
});

test('D3: a text that holds HTML stays text', async ({ page, live }) => {
  const html = '<img src=x onerror="window.run=1"><b>bold</b>';
  await show(page, live, (registry) => {
    fullRun(registry);
    const json = JSON.stringify(html);
    live.registry.exec(`UPDATE session SET name = '${html}' WHERE address = 'S2'; UPDATE gate SET question = '${html}', note = '${html}';
      UPDATE task SET results = '${JSON.stringify({ c2: { green: false, why: html } })}';
      UPDATE integration SET evidence = '${JSON.stringify({ code: html, reason: html })}';
      UPDATE report SET detail = '${html}', fields = '{"Open points":${json},"Tests":${json}}', anomalies = '[${json}]'`);
  });
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(`S2 ${html}`);
  await page.locator('#content details').evaluateAll((all) => all.forEach((one) => { (one as HTMLDetailsElement).open = true; }));
  await expect(page.locator('#content').getByText(html, { exact: true }).first()).toBeVisible();
  // The questions and notes of two gates, a red check, two refusals, two reports of four texts.
  expect((await page.locator('#content').innerText()).split(html).length - 1).toBeGreaterThanOrEqual(17);
  await expect(page.locator('#content').locator('img, b')).toHaveCount(0);
});

test('D4: a change is shown without a reload; what was opened, the focus and the place stay', async ({ page, live }) => {
  await page.setViewportSize({ width: 800, height: 500 });
  await show(page, live, fullRun);
  const summary = step(page, /^Report, version 2/).locator('summary', { hasText: 'Detail' });
  await summary.click();
  await step(page, /^Task/).locator('summary').click();
  await summary.focus();
  await summary.evaluate((node) => Object.assign(window, { held: node }));
  const state = () => page.evaluate(() => {
    const { held } = window as unknown as { held: HTMLElement };
    return {
      focused: document.activeElement === held, top: Math.round(held.getBoundingClientRect().top),
      open: document.querySelectorAll('#content details[open]').length,
    };
  });
  const before = await state();
  expect(before).toMatchObject({ focused: true, open: 2 });
  // Above what is read: a question more, and a report more after it.
  addGate(live.registry, 'S2', { plan: 1, ...CHOSEN, subject: 'row', question: 'Which row first?' });
  addReport(live.registry, 'S2', 'question', 'one more point', { version: 3 });
  await expect(step(page, /^Report, version 3/)).toContainText('one more point', { timeout: 10_000 });
  await expect(page.getByText('Which row first?')).toBeVisible();
  expect(await state()).toEqual(before);
  // Read anew, the earlier report is folded.
  await page.reload();
  await expect(page.getByText('the far row is left', { exact: true })).toBeHidden();
  await expect(page.getByText('one more point', { exact: true })).toBeVisible();
});

test('D4: an address without a run says so and links to Sessions, and its run shows once it is there', async ({ page, live }) => {
  empty(live.registry);
  await page.goto(`${live.url}/sessions/S2`);
  await expect(page.locator('#content')).toContainText('No run has this address.');
  await expect(page.getByRole('link', { name: 'Go to Sessions' })).toHaveAttribute('href', '/sessions');
  liveRun(live.registry);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('S2 RUN-S2', { timeout: 10_000 });
  await expect(page.locator('#content')).not.toContainText('No run has this address.');
});

test('D4: a registry that cannot be read keeps the last read and says so; one never read is unknown', async ({ page, live }) => {
  await show(page, live, liveRun);
  live.registry.exec('UPDATE meta SET schema = schema + 1');
  await expect(page.locator('#content')).toContainText('The run cannot be read now: what follows is from an earlier read.', { timeout: 10_000 });
  await expect(steps(page).first()).toBeVisible();
  await page.reload();
  await expect(page.locator('#content')).toContainText('Unknown: the run has not been read.');
  await expect(connection(page)).toContainText('Other schema');
  live.registry.exec('UPDATE meta SET schema = schema - 1');
  await expect(steps(page).first()).toBeVisible({ timeout: 10_000 });
  await expect(page.locator('#content')).not.toContainText('cannot be read');
});

test('D4: a busy registry changes nothing and is not said to be unreadable', async ({ page, live }) => {
  let busy = false;
  let answered = 0;
  await page.route('**/api/runs/*', async (route) => {
    if (!busy) return route.continue();
    await route.fulfill({ status: 503, json: { status: 'busy' } });
    answered += 1;
  });
  await show(page, live, liveRun);
  busy = true;
  addEvent(live.registry, T, 'S2', 'task-check');
  await expect.poll(() => answered, { timeout: 10_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await expect(steps(page).first()).toBeVisible();
  await expect(page.locator('#content')).not.toContainText('cannot be read');
  busy = false;
  await expect(page.locator('#content')).toContainText('task-check', { timeout: 10_000, useInnerText: false });
});

test('D4: an answer that comes late does not replace a newer one, and a run is not shown at another address', async ({ page, live }) => {
  const held: (() => Promise<void>)[] = [];
  let hold = false;
  await page.route('**/api/runs/*', async (route) => {
    if (!hold) return route.continue();
    hold = false;
    const response = await route.fetch();
    held.push(() => route.fulfill({ response }));
  });
  await show(page, live, (registry) => {
    liveRun(registry);
    addPlan(registry, 2, 'mulching');
    addSession(registry, 'S3', { name: 'MULCH' });
    addRun(registry, 'S3', 2);
  });
  hold = true;
  await expect.poll(() => held.length, { timeout: 10_000 }).toBe(1);
  await read(page, live, 'task-check');
  // Suspended: no later read may put the page right again.
  live.server().kill('SIGSTOP');
  await held.pop()!();
  await page.waitForTimeout(500);
  expect(await page.locator('#content').textContent()).toContain('task-check');
  // The same page goes to another address, whose run cannot be read yet.
  await page.evaluate(() => { history.pushState(null, '', '/sessions/S3'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect(page.locator('#content')).toContainText('Unknown: the run has not been read.');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('S3');
  live.server().kill('SIGCONT');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('S3 MULCH', { timeout: 10_000 });
});

const UNANSWERED = 'The server does not answer the read of this run: close some other tabs of the console.';
/** Holds, without an answer, every read of a run asked while `on` is true. The clock of the page can then be moved on. */
async function holding(page: Page) {
  const reads = { on: false, held: 0, givenUp: 0 };
  await page.clock.install();
  await page.route('**/api/runs/*', (route) => {
    if (!reads.on) return route.continue();
    reads.held += 1;
  });
  page.on('requestfailed', (request) => { if (request.url().includes('/api/runs/')) reads.givenUp += 1; });
  return reads;
}
/** Opens the page of a run whose first read may never be answered: `show` would wait for it. */
async function arrive(page: Page, live: Live) {
  await page.goto(`${live.url}/sessions/S2`);
  await expect(connection(page)).toContainText('Live');
}

test('D4: a read without an answer is given up and said, before and after a first read, until the next answer', async ({ page, live }) => {
  const reads = await holding(page);
  reads.on = true;
  await arrive(page, live);
  const content = page.locator('#content');
  await expect.poll(() => reads.held).toBeGreaterThan(0);
  await expect(content).not.toContainText(UNANSWERED);
  await page.clock.fastForward(10_000);
  await expect(content).toContainText(UNANSWERED);
  await expect(content).toContainText('Unknown: the run has not been read.');
  await expect(content).not.toContainText('from an earlier read');
  expect(reads.givenUp).toBeGreaterThan(0);
  reads.on = false;
  await read(page, live, 'task-check');
  await expect(content).not.toContainText(UNANSWERED);

  reads.on = true;
  const held = reads.held;
  addEvent(live.registry, T, 'S2', 'sign');
  await expect.poll(() => reads.held, { timeout: 10_000 }).toBeGreaterThan(held);
  await page.clock.fastForward(10_000);
  await expect(content).toContainText(`${UNANSWERED} What follows is from an earlier read.`);
  await expect(steps(page).first()).toBeVisible();
  reads.on = false;
  addEvent(live.registry, T, 'S2', 'integrate');
  await expect(content).not.toContainText(UNANSWERED, { timeout: 10_000 });
});

test('D4: a read given up after a later answer says nothing', async ({ page, live }) => {
  const reads = await holding(page);
  await show(page, live, liveRun);
  await expect(steps(page).first()).toBeVisible();
  reads.on = true;
  addEvent(live.registry, T, 'S2', 'sign');
  await expect.poll(() => reads.held, { timeout: 10_000 }).toBe(1);
  reads.on = false;
  await read(page, live, 'task-check');
  // Suspended: no later read may take the words away again.
  live.server().kill('SIGSTOP');
  await page.clock.fastForward(10_000);
  await expect.poll(() => reads.givenUp).toBeGreaterThan(0);
  await page.waitForTimeout(500);
  await expect(page.locator('#content')).not.toContainText(UNANSWERED);
});

test('D4: a read given up does not speak for another address', async ({ page, live }) => {
  const reads = await holding(page);
  reads.on = true;
  await arrive(page, live);
  await expect.poll(() => reads.held).toBeGreaterThan(0);
  // No later message of the feed: no other read is asked.
  live.server().kill('SIGSTOP');
  // Under 15 seconds in all: past that the page is disconnected, and no longer speaks of the tabs.
  await page.clock.fastForward(2000);
  const held = reads.held;
  await page.evaluate(() => { history.pushState(null, '', '/sessions/S3'); dispatchEvent(new PopStateEvent('popstate')); });
  await expect.poll(() => reads.held).toBeGreaterThan(held);
  await page.clock.fastForward(8000);
  await expect.poll(() => reads.givenUp).toBe(held);
  await page.waitForTimeout(500);
  await expect(page.locator('#content')).not.toContainText(UNANSWERED);
  await page.clock.fastForward(2000);
  await expect(page.locator('#content')).toContainText(UNANSWERED);
});

test('a page that is disconnected does not ask to close other tabs', async ({ page, live }) => {
  const reads = await holding(page);
  reads.on = true;
  await arrive(page, live);
  await expect.poll(() => reads.held).toBeGreaterThan(0);
  await page.clock.fastForward(10_000);
  await expect(page.locator('#content')).toContainText(UNANSWERED);
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  await expect(page.locator('#content')).not.toContainText('close some other tabs');
});

/** A run whose last report has open points long enough for the page to scroll on past its top. */
function longReport(registry: any) {
  fullRun(registry);
  const fields = JSON.stringify({ 'Open points': Array.from({ length: 40 }, (_, row) => `row ${row} is left`).join('\n') });
  registry.exec(`UPDATE report SET fields = '${fields}' WHERE version = 2`);
}
const report = (page: Page) => page.locator('#report');
/** The last report is at the top of the window, right under the bar. */
async function onReport(page: Page) {
  await expect(report(page)).toContainText('Report, version 2');
  const gap = async () => (await report(page).boundingBox())!.y - (await barBox(page)).bottom;
  await expect.poll(gap).toBeGreaterThanOrEqual(0);
  expect(await gap()).toBeLessThan(40);
}

for (const size of SIZES) {
  test(`D5: #report opens on the last report, clear of the bar, on a load and a reload, at ${size.width}`, async ({ page, live }) => {
    await page.setViewportSize({ width: size.width, height: 500 });
    await show(page, live, longReport, '#report');
    await onReport(page);
    await page.reload();
    await onReport(page);
  });
}

test('D5: from the link of /sessions, also after going back; a later read does not scroll again', async ({ page, live }) => {
  await page.setViewportSize({ width: 800, height: 500 });
  empty(live.registry);
  longReport(live.registry);
  await open(page, `${live.url}/sessions`, 'dark');
  await page.getByRole('link', { name: 'open points' }).click();
  await expect(page).toHaveURL(/\/sessions\/S2#report$/);
  await onReport(page);
  await page.goBack();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sessions');
  await page.goForward();
  await onReport(page);
  await page.evaluate(() => scrollTo(0, 0));
  await read(page, live, 'task-check');
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

/** Both runs of D6, with texts that do not break by themselves. */
const long = 'graft'.repeat(60);
const RUNS: [name: string, write: (registry: any) => void][] = [
  ['a closed run', (registry) => {
    fullRun(registry);
    registry.exec(`UPDATE session SET name = '${long}' WHERE address = 'S2'; UPDATE plan SET name = '${long}', path = '${long}';
      UPDATE worktree SET path = '/${long}', branch = '${long}'; UPDATE gate SET question = '${long}';
      UPDATE integration SET head = '${long}'; UPDATE report SET detail = '${long}', anomalies = '["${long}"]';
      UPDATE event SET object = '${long}' WHERE act = 'report'`);
  }],
  ['an interrupted run', (registry) => {
    interrupted(registry, { gate: true });
    registry.exec(`UPDATE task SET results = '${long}'; UPDATE gate SET question = '${long}'`);
    close(registry, 'S1', T);
  }],
];
for (const theme of THEMES) {
  for (const size of SIZES) {
    for (const [name, write] of RUNS) {
      test(`D6: ${theme} at ${size.width}, ${name}: axe finds nothing and nothing scrolls sideways`, async ({ page, live }) => {
        await page.setViewportSize(size);
        await show(page, live, write, '', theme);
        const check = async () => {
          const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations
            .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
          expect(violations).toEqual([]);
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
          // A panel clips what goes past it: nothing may, or it would be lost rather than scroll.
          const clipped = await page.locator('#content .panel').evaluateAll((panels) => panels.flatMap((panel) =>
            [...panel.querySelectorAll('*')].filter((node) => node.getBoundingClientRect().right > panel.getBoundingClientRect().right + .5)
              .map((node) => node.textContent)));
          expect(clipped).toEqual([]);
        };
        await check();
        await page.locator('#content details').evaluateAll((all) => all.forEach((one) => { (one as HTMLDetailsElement).open = true; }));
        await check();
      });
    }
  }
}
