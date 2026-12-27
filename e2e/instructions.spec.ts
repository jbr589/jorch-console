// Judges of the instructions on `/sessions`, on made-up registries and git repositories made here.
import AxeBuilder from '@axe-core/playwright';
import { Locator, Page, expect } from '@playwright/test';
import {
  REPO, T, addAcknowledgement, addGate, addInstruction, addNotice, addPlan, addQueued, addReport, addRun, addSession, close, dead, empty,
  makeRepo, orchestrator,
} from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { SIZES, THEMES, open } from './support/site';

const TITLE = 'Sessions · jorch console';
const LIFT = 'until you lift it: say so in any session of jorch';
const WORDS = 'Nothing is cut until the frost is over.';

interface Repo { dir: string; plan(name: string, requires?: string): string }

const cleanups: (() => void)[] = [];
const t = { after: (cleanup: () => void) => cleanups.push(cleanup) };
test.afterEach(() => cleanups.splice(0).reverse().forEach((cleanup) => cleanup()));

const group = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
const instructions = (page: Page) => group(page, 'Instructions in force');
const entries = (page: Page, name: string) => group(page, name).locator(':scope > ul > li');
const entry = (page: Page, name: string, text: string) => entries(page, name).filter({ hasText: text });
const lines = async (page: Page, name: string, text: string) =>
  (await entry(page, name, text).locator('h3, p, pre').allInnerTexts()).map((line) => line.replace(/\s+/g, ' ').trim()
    .replace(/(Since:|acknowledged) \d.*? ago/, '$1 <time>'));

/** Opens the sessions of each instruction, which are folded. */
const unfold = async (page: Page) => {
  for (const one of await instructions(page).locator('summary').all()) await one.click();
};

/** As a mouse does: both ends of the selection inside the text, not on an element around it. */
const select = (within: Locator, text: string) => within.evaluate((element, text) => {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  let node = walker.nextNode() as Text;
  while (!node.data.includes(text)) node = walker.nextNode() as Text;
  getSelection()!.setBaseAndExtent(node, node.data.indexOf(text), node, node.data.indexOf(text) + text.length);
}, text);

async function show(page: Page, live: Live, write: (registry: any) => void, theme: 'dark' | 'light' = 'dark') {
  empty(live.registry);
  orchestrator(live.registry);
  write(live.registry);
  await open(page, `${live.url}/sessions`, theme);
}

/** A live run on a plan of its own, in the session of its number. */
function run(registry: any, id: number, session: object = {}) {
  addPlan(registry, id, `plan-${id}`);
  addSession(registry, `S${id}`, session);
  addRun(registry, `S${id}`, id);
}

const late = (registry: any, address: string, id: number, instruction: string) => {
  addNotice(registry, address, 'instruction', instruction, { signalled: 1, at: T });
  addNotice(registry, 'H', 'late', address, { id });
};

test('D1: the group comes after At rest, one entry by instruction with every field; without any it is not there', async ({ page, live }) => {
  await show(page, live, (registry) => run(registry, 2));
  await expect(instructions(page)).toHaveCount(0);
  await expect(page.locator('#content h2')).toHaveCount(6);
  addInstruction(live.registry, 2, { scope: 'repo', targets: JSON.stringify([REPO]), blocks: 'integration' });
  addInstruction(live.registry, 1, { words: 'First line.\nSecond line.', ends: 9e12 });
  addInstruction(live.registry, 3, { scope: 'plans', targets: '[2]', blocks: 'push' });
  addInstruction(live.registry, 4, { blocks: 'all' });
  addInstruction(live.registry, 5, { blocks: 'none' });
  await expect(entries(page, 'Instructions in force')).toHaveCount(5);
  await expect(page.locator('#content h2')).toHaveText([/^Waiting/, /^Stuck/, /^Working/, /^At rest/, 'Instructions in force: 5', /^Queue/, /^Recently/]);
  await expect(entries(page, 'Instructions in force').locator('h3')).toHaveText([1, 2, 3, 4, 5].map((id) => new RegExp(`^I${id} ■In force$`)));
  // `toHaveText` would take a new line for a space.
  await expect.poll(() => entry(page, 'Instructions in force', 'I1').locator('p.text').innerText()).toBe('First line.\nSecond line.');
  await unfold(page);
  const sessions = ['S1 MAIN: not acknowledged yet', 'S2 RUN-S2: not acknowledged yet'];
  const whole = async (id: number, to: string, blocks: string, until: string | RegExp, scoped = sessions) => {
    const [, , since, ...rest] = await lines(page, 'Instructions in force', `I${id}`);
    expect(since).toBe('Since: <time>.');
    expect(rest).toEqual([to, `Blocks: ${blocks}.`, expect.stringMatching(until), ...scoped]);
  };
  await whole(1, 'Applies to: every session, the orchestrator included.', 'every start and resume of a session', /^In force until \d.*\.$/);
  await whole(2, `Applies to: every session of ${REPO}.`, 'every landing on the trunk', `In force ${LIFT}.`);
  await whole(3, `Applies to the plans: plan-2 (${REPO}).`, 'every push, which jorch does not enforce', `In force ${LIFT}.`, [sessions[1]]);
  await whole(4, 'Applies to: every session, the orchestrator included.',
    'every act that starts, changes or lands work; jorch does not enforce it for a push', `In force ${LIFT}.`);
  await whole(5, 'Applies to: every session, the orchestrator included.', 'nothing: it is only to be read and acknowledged', `In force ${LIFT}.`);
  await expect(instructions(page).getByRole('link')).toHaveCount(0);
  live.registry.exec(`UPDATE instruction SET state = 'lifted'`);
  await expect(instructions(page)).toHaveCount(0);
});

test.describe('on schema 2', () => {
  test.use({ schema: 2 });

  test('D1: the group is not there', async ({ page, live }) => {
    // The registry of the fixture, with its live run.
    await open(page, `${live.url}/sessions`, 'dark');
    await expect(group(page, 'Working')).toContainText('RUN-S2');
    await expect(instructions(page)).toHaveCount(0);
    await expect(page.locator('#content h2')).toHaveCount(6);
  });
});

test('D2: an instruction whose end passes leaves within 10 seconds without a write, and holds no longer', async ({ page, live }) => {
  const ends = Date.now() + 8000;
  await show(page, live, (registry) => {
    run(registry, 2, { process: dead() });
    addInstruction(registry, 1, { ends });
    addInstruction(registry, 2, { state: 'expired' });
    addInstruction(registry, 3, { state: 'lifted' });
  });
  await expect(entries(page, 'Instructions in force')).toHaveCount(1);
  const stuck = entry(page, 'Stuck', 'RUN-S2');
  await expect(stuck).toContainText('Your instruction I1 is in force');
  await expect(instructions(page)).toHaveCount(0, { timeout: ends - Date.now() + 10_000 });
  await expect(stuck).toContainText('Interrupted');
  await expect(stuck).not.toContainText('instruction');
});

test('D3: each open session of the scope has acknowledged, has nothing to acknowledge, or has not yet', async ({ page, live }) => {
  await show(page, live, (registry) => {
    run(registry, 2);
    run(registry, 3);
    run(registry, 4);
    run(registry, 5, { repo: '/made/up/pear' });
    run(registry, 6);
    close(registry, 'S6', T);
    addReport(registry, 'S4', 'done', 'none');
    addInstruction(registry, 1, { scope: 'repo', targets: JSON.stringify([REPO]) });
    addAcknowledgement(registry, 1, 'S2');
    addAcknowledgement(registry, 1, 'S3', { refused_at: T });
    addInstruction(registry, 2, { scope: 'plans', targets: '[6]' });
  });
  await unfold(page);
  expect((await lines(page, 'Instructions in force', 'I1')).slice(6)).toEqual([
    'S1 MAIN: not acknowledged yet', 'S2 RUN-S2: acknowledged <time>', 'S3 RUN-S3: not acknowledged yet', 'S4 RUN-S4: nothing to acknowledge',
  ]);
  await expect(entry(page, 'Instructions in force', 'I2')).toContainText('No open session is in its scope.');
});

// Before schema 6, the made-up folder of the orchestrator, which does not exist, is no matter.
test.describe('on schema 5', () => {
  test.use({ schema: 5 });

  test('D4, D5: what an instruction holds says which and until when, and waits for nobody', async ({ page, live }) => {
    const repo: Repo = makeRepo(t);
    await show(page, live, (registry) => {
      addQueued(registry, 1, 'pruning', { repo: repo.dir, revision: repo.plan('pruning') });
      run(registry, 2, { process: dead() });
    });
    const queued = entry(page, 'Queue', 'pruning');
    const stuck = entry(page, 'Stuck', 'RUN-S2');
    await expect(queued).toContainText('Can start');
    addInstruction(live.registry, 3);
    const held = 'Next: nobody until it ends: jorch refuses the launch to the orchestrator.';
    await expect(queued.locator('h3')).toHaveText(/^pruning ■Held by an instruction$/);
    await expect(queued).toContainText(`Waits for: the end of instruction I3, in force ${LIFT}. ${held}`);
    const refused = 'Your instruction I3 is in force: jorch refuses to let the orchestrator resume it,';
    await expect(stuck).toContainText(`${refused} ${LIFT}.`);
    await expect(stuck).toContainText('■Interrupted');
    await expect(stuck).toContainText('Next: the orchestrator');
    await expect(entries(page, 'Waiting for you')).toHaveText('Nothing waits for you.');
    live.registry.exec('UPDATE instruction SET ends = 9000000000000');
    await expect(queued).toContainText(/I3, in force until \d.*\d\. Next: nobody/);
    await expect(stuck).toContainText(/resume it, until \d.*\d\./);
  });
});

test('D6: a session that is late waits last, is counted and announced once, and leaves', async ({ page, live }) => {
  await show(page, live, (registry) => {
    run(registry, 2);
    addInstruction(registry, 1);
    addInstruction(registry, 2);
  });
  await expect(page).toHaveTitle(TITLE);
  addNotice(live.registry, 'S2', 'instruction', 'I1', { signalled: 1, at: T });
  addNotice(live.registry, 'S2', 'instruction', 'I2', { signalled: 1, at: T + 5 });
  addGate(live.registry, 'S2', { plan: 2 });
  addNotice(live.registry, 'H', 'late', 'S2', { id: 12 });
  const waits = entries(page, 'Waiting for you');
  await expect(waits).toHaveText([/^S2 RUN-S2 asks you[^]*G1\./, /^S2 RUN-S2(?! asks)/]);
  await expect(page).toHaveTitle(`(2) ${TITLE}`);
  expect(await lines(page, 'Waiting for you', 'RUN-S2 !')).toEqual([
    'S2 RUN-S2 ! Not acknowledged', 'Late to acknowledge: I1, I2. Since: <time>.', 'You: look at the window of this session.',
    'This command, in a terminal, takes the entry away:', 'jorch ack 12',
  ]);
  await expect(waits.last().getByRole('link', { name: 'S2 RUN-S2' })).toBeVisible();
  const said = page.getByRole('log').locator('p');
  const announced = [/^Waiting for you: G1/, 'Waiting for you: S2 RUN-S2 has not acknowledged I1, I2'];
  await expect(said).toHaveText(announced);
  // One of the two is acknowledged: the entry stays, and is not announced again.
  live.registry.exec(`UPDATE notice SET handled = 1 WHERE object = 'I2'`);
  await expect(waits.last()).toContainText('Late to acknowledge: I1.');
  await expect(said).toHaveText(announced);

  addNotice(live.registry, 'S1', 'instruction', 'I1', { signalled: 1, at: T });
  addNotice(live.registry, 'H', 'late', 'S1', { id: 14 });
  await expect(entry(page, 'Waiting for you', 'S1 MAIN')).toContainText(
    'It is the orchestrator: the notice may be about something else as well, such as a report that it has not read. Read jorch status first.');
  await expect(page).toHaveTitle(`(3) ${TITLE}`);
  live.registry.exec(`UPDATE notice SET handled = 1 WHERE kind = 'late'`);
  await expect(waits).toHaveText([/^S2 RUN-S2 asks you[^]*G1\./]);
  await expect(page).toHaveTitle(`(1) ${TITLE}`);
});

test('D7: a list or a word that cannot be read is shown as it is, and holds nothing', async ({ page, live }) => {
  await show(page, live, (registry) => {
    run(registry, 2, { process: dead() });
    addInstruction(registry, 1, { scope: 'repo', targets: 'not json' });
    addInstruction(registry, 2);
    addInstruction(registry, 3);
    registry.exec(`PRAGMA ignore_check_constraints = 1;
      UPDATE instruction SET scope = 'orchard' WHERE id = 2; UPDATE instruction SET blocks = 'harvest' WHERE id = 3`);
  });
  const unreadable = async (id: number, scope: string, targets: string) => {
    const one = entry(page, 'Instructions in force', `I${id}`);
    await expect(one).toContainText('Applies to: ?cannot be read');
    await expect(one).toContainText(`Scope: ${scope}. Targets: ${targets}`);
    await expect(one).toContainText('No open session is in its scope.');
  };
  await unreadable(1, 'repo', 'not json');
  await unreadable(2, 'orchard', '[]');
  await expect(entry(page, 'Instructions in force', 'I3')).toContainText('Blocks: ?harvest');
  await expect(entry(page, 'Stuck', 'RUN-S2')).not.toContainText('instruction');
});

const HTML = '<img src=x onerror="window.run=1"><b>bold</b>';

test('D8: words, a repository, a plan and a name that hold HTML stay text', async ({ page, live }) => {
  await show(page, live, (registry) => {
    addPlan(registry, 2, HTML, { repo: HTML });
    addSession(registry, 'S2', { name: HTML, repo: HTML });
    addRun(registry, 'S2', 2);
    addInstruction(registry, 1, { words: HTML, scope: 'repo', targets: JSON.stringify([HTML]) });
    addInstruction(registry, 2, { scope: 'plans', targets: '[2]' });
    addInstruction(registry, 3, { scope: 'repo', targets: HTML });
    late(registry, 'S2', 9, 'I1');
  });
  await expect(entry(page, 'Instructions in force', 'I1').locator('p.text')).toHaveText(HTML);
  await expect(entry(page, 'Instructions in force', 'I1')).toContainText(`every session of ${HTML}.`);
  await expect(entry(page, 'Instructions in force', 'I1')).toContainText(`S2 ${HTML}: not acknowledged yet`);
  await expect(entry(page, 'Instructions in force', 'I2')).toContainText(`${HTML} (${HTML})`);
  await expect(entry(page, 'Instructions in force', 'I3')).toContainText(HTML);
  await expect(entry(page, 'Waiting for you', 'S2')).toContainText(HTML);
  await expect(page.locator('#content').locator('img, b')).toHaveCount(0);
});

test('D8: an update moves neither the focus nor a selected text in the group', async ({ page, live }) => {
  await show(page, live, (registry) => {
    run(registry, 2);
    run(registry, 3);
    addInstruction(registry, 2);
    addInstruction(registry, 3);
  });
  await unfold(page);
  const link = group(page, 'Working').getByRole('link', { name: 'S3 RUN-S3' });
  await link.focus();
  const line = entry(page, 'Instructions in force', 'I3').locator('p').filter({ hasText: 'S3 RUN-S3' });
  await select(line, 'RUN-S3');
  const state = () => page.evaluate(() => [document.activeElement?.textContent, String(getSelection())]);
  const before = await state();
  expect(before[1]).toBe('RUN-S3');
  await expect(line).toHaveText('S3 RUN-S3: not acknowledged yet');
  // In one message: an entry and a session leave before the line, others come after, and the line changes its state.
  live.server().kill('SIGSTOP');
  close(live.registry, 'S2', T);
  run(live.registry, 4);
  live.registry.exec(`UPDATE instruction SET state = 'lifted' WHERE id = 2`);
  addInstruction(live.registry, 4);
  addAcknowledgement(live.registry, 3, 'S3');
  live.server().kill('SIGCONT');
  await expect(entries(page, 'Instructions in force').locator('h3')).toHaveText([/^I3/, /^I4/]);
  await expect(entry(page, 'Instructions in force', 'I3')).toContainText('S4 RUN-S4');
  await expect(line).toContainText('S3 RUN-S3: acknowledged');
  expect(await state()).toEqual(before);
});

test('D8: what a session is late for stays selected while the time since then changes', async ({ page, live }) => {
  await show(page, live, (registry) => {
    run(registry, 2);
    addInstruction(registry, 1);
    late(registry, 'S2', 9, 'I1');
  });
  const line = entry(page, 'Waiting for you', 'RUN-S2').locator('p').filter({ hasText: 'Late to acknowledge' });
  await select(line, 'Late to acknowledge: I1.');
  const before = await line.innerText();
  live.registry.exec(`UPDATE notice SET at = ${Date.now()} WHERE kind = 'instruction'`);
  await expect(line).toContainText('less than 1 min ago');
  expect(await line.innerText()).not.toBe(before);
  expect(await page.evaluate(() => String(getSelection()))).toBe('Late to acknowledge: I1.');
});

test('D8: a selected time stays while the duration after it changes', async ({ page, live }) => {
  await page.clock.install();
  // Recent: a duration of days would not change within the test.
  const at = Date.now() - 5 * 60_000;
  await show(page, live, (registry) => {
    run(registry, 2);
    addInstruction(registry, 1, { at });
    addAcknowledgement(registry, 1, 'S2', { acknowledged_at: at });
    addInstruction(registry, 2);
    registry.exec('UPDATE instruction SET at = NULL WHERE id = 2');
  });
  await expect(entry(page, 'Instructions in force', 'I2')).toContainText('Since: unknown.');
  await unfold(page);
  const one = entry(page, 'Instructions in force', 'I1');
  for (const [before, filter] of [['Since: ', 'Since:'], ['acknowledged ', 'S2 RUN-S2']]) {
    const line = one.locator('p').filter({ hasText: filter });
    await expect(line).toContainText(' ago');
    const text = await line.innerText();
    const time = text.split(before)[1].split(/, (?:\d+ (?:h|min)|less than)/)[0];
    await select(line, time);
    await page.clock.fastForward(65_000);
    await expect(line).not.toHaveText(text);
    expect(await page.evaluate(() => String(getSelection())), `the time after "${before}"`).toBe(time);
  }
});

for (const theme of THEMES) {
  for (const size of SIZES) {
    test(`D8: ${theme} at ${size.width}, every group filled and held: axe finds nothing, nothing scrolls sideways`, async ({ page, live }) => {
      await page.setViewportSize(size);
      const long = 'graft'.repeat(30);
      const repo: Repo = makeRepo(t);
      await show(page, live, (registry) => {
        run(registry, 2);
        run(registry, 3, { process: dead() });
        run(registry, 5);
        close(registry, 'S5', T);
        addQueued(registry, 11, long, { repo: repo.dir, revision: repo.plan(long) });
        addInstruction(registry, 1, { words: `${long}\n${long}`, ends: 9e12 });
        addInstruction(registry, 2, { scope: 'plans', targets: '[11, 2]', blocks: 'all' });
        addInstruction(registry, 3, { scope: 'repo', targets: long });
        addInstruction(registry, 4);
        registry.exec(`PRAGMA ignore_check_constraints = 1; UPDATE instruction SET blocks = 'harvest' WHERE id = 4`);
        addAcknowledgement(registry, 1, 'S2');
        late(registry, 'S2', 9, 'I2');
        late(registry, 'S1', 20, 'I1');
      }, theme);
      await expect(entries(page, 'Queue')).toContainText(['Held by an instruction']);
      await expect(entry(page, 'Stuck', 'RUN-S3')).toContainText('Your instruction I1');
      for (const name of ['Waiting for you', 'Instructions in force', 'Stuck', 'Working', 'Recently closed']) {
        await expect(group(page, name).getByRole('heading', { level: 2 })).not.toContainText(/: (0|unknown)$/);
      }
      const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations
        .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
      expect(violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
      // Out of its entry, or cut in its own box: the entry clips what goes beyond it, so the page would not scroll.
      const clipped = await page.locator('#content li.panel').evaluateAll((panels) => panels.flatMap((panel) =>
        [...panel.querySelectorAll('*')].filter((node) => node.getBoundingClientRect().right > panel.getBoundingClientRect().right
          || (node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1)).map((node) => node.textContent)));
      expect(clipped).toEqual([]);
    });
  }
}
