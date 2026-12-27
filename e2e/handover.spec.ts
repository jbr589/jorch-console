// Judges of the handovers, on `/sessions` and on the page of a run, on the server of the console with made-up registries.
import AxeBuilder from '@axe-core/playwright';
import { Page, expect } from '@playwright/test';
import {
  CLOSURE, T, addGate, addNotice, close, dead, empty, handoverGivenUp, mainHandingOver, mainRelieved, orchestrator, runHandingOver,
  runRelieved, transfer,
} from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { SIZES, THEMES, open } from './support/site';

const group = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
const entry = (page: Page, name: string, text: string | RegExp) =>
  group(page, name).getByRole('listitem').filter({ has: page.getByRole('heading', { level: 3, name: text }) });
const headings = (page: Page) => page.getByRole('heading', { level: 2 });
const step = (page: Page, name: string | RegExp) =>
  page.locator('#content ol > li').filter({ has: page.getByRole('heading', { level: 3, name }) });

/** Opens `path` on the registry that `write` makes from an empty one. */
async function show(page: Page, live: Live, write: (registry: any) => void, path = '/sessions', theme: 'dark' | 'light' = 'dark') {
  empty(live.registry);
  write(live.registry);
  await open(page, `${live.url}${path}`, theme);
}
const has = async (one: ReturnType<typeof entry>, texts: (string | RegExp)[]) => {
  for (const text of texts) await expect(one).toContainText(text);
};

test('orchestrator: a handover in progress is said in words on both sessions, then the former one is shown apart, last', async ({ page, live }) => {
  await show(page, live, mainHandingOver);
  await expect(headings(page)).toHaveText(['Waiting for you: 0', 'Stuck: 0', 'Working: 2', 'At rest: 0', 'Queue: 0', 'Recently closed: 0']);
  const [former, next] = [entry(page, 'Working', 'S1 MAIN'), entry(page, 'Working', 'S2 MAIN')];
  await has(former, ['Handover in progress: S2 is to relieve S1, which keeps its job until then.', 'Inbox, to handle: 0']);
  await has(next, ['Handover in progress: S2 is to relieve S1, and has no right until then.']);
  await expect(next).not.toContainText('Inbox');

  transfer(live.registry, 'S1', 'S2');
  await expect(headings(page)).toHaveText(['Waiting for you: 0', 'Stuck: 0', 'Working: 1', 'At rest: 0', 'Queue: 0', 'Recently closed: 0', 'Relieved: 1'],
    { timeout: 10_000 });
  await expect(group(page, 'Working')).not.toContainText('Handover');
  await expect(group(page, 'At rest')).not.toContainText('Handover');
  const relieved = entry(page, 'Relieved', 'S1 MAIN');
  await has(relieved, ['relieved', 'Relieved by S2.', 'it has no right left, and is not to be resumed', 'jorch show S1']);
  await expect(relieved.locator('pre')).toHaveText(['jorch show S1', 'jorch close S1']);
  await expect(page.locator('#content')).not.toContainText(/Interrupted|Restart/);

  close(live.registry, 'S1', T + 100);
  await expect(group(page, 'Relieved')).toHaveCount(0, { timeout: 10_000 });
});

test('orchestrator: dead, the command that resumes it comes before the one that replaces it, which says what it loses', async ({ page, live }) => {
  await show(page, live, (registry) => orchestrator(registry, { gone: true }));
  const wait = entry(page, 'Waiting for you', 'Restart the orchestrator');
  await expect(wait.locator('pre')).toHaveText(['jorch resume S1', /^jorch start .* --replace$/]);
  await has(wait, ['S1 goes on, with its conversation and its payer.',
    'Only if that fails, this one starts another orchestrator, without the conversation of S1.']);
});

test('orchestrator: dead while the next one takes over, the page says that a handover is in progress and gives no command', async ({ page, live }) => {
  await show(page, live, (registry) => mainHandingOver(registry, { gone: true }));
  await has(entry(page, 'At rest', 'S1 MAIN'), ['◐Handover in progress', 'S2 is to relieve S1']);
  await expect(group(page, 'Waiting for you')).toContainText('Nothing waits for you.');
  // The next one dies too: the first is to be resumed, and nothing is asked for the second.
  live.registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S2'`);
  await expect(entry(page, 'Waiting for you', 'Restart the orchestrator').locator('pre').first()).toHaveText('jorch resume S1', { timeout: 10_000 });
  await has(entry(page, 'At rest', 'S2 MAIN'), ['■interrupted', 'S2 will not relieve S1: jorch ends it by itself. If it stays here, jorch status says why.']);
  await expect(group(page, 'Stuck')).toContainText('Nothing is stuck.');
});

test('closure: the question about a relieved session is answered in the window of the present orchestrator', async ({ page, live }) => {
  await show(page, live, (registry) => {
    mainRelieved(registry);
    addGate(registry, 'S2', { ...CLOSURE, target: 'S1', question: 'Close S1, the former orchestrator?', state: 'asked' });
  });
  await has(entry(page, 'Waiting for you', 'S2 MAIN asks you'), ['closure', 'G1.', 'Close S1, the former orchestrator?', 'Plan: none', 'jorch show S2']);
});

test('run: a handover in progress, then the former session is closed, relieved by a link, without the empty verdict of a run', async ({ page, live }) => {
  await show(page, live, (registry) => runHandingOver(registry, { session: { process: dead() } }));
  await has(entry(page, 'At rest', 'S2 RUN-S2'), ['◐Handover in progress', 'S3 is to relieve S2, which keeps its job until then.', 'Plan: pruning']);
  await has(entry(page, 'Working', 'S3 RUN-S2'), ['S3 is to relieve S2, and has no right until then.']);
  await expect(group(page, 'Working')).toContainText('1 of');
  await expect(group(page, 'Stuck')).toContainText('Nothing is stuck.');

  transfer(live.registry, 'S2', 'S3');
  const closed = entry(page, 'Recently closed', 'S2 RUN-S2');
  await expect(closed).toContainText('Relieved by S3, which took its run over.', { timeout: 10_000 });
  await expect(closed).not.toContainText(/Verdict|Merged/);
  await expect(closed.getByRole('link')).toHaveText(['S2 RUN-S2', 'S3']);
  await closed.getByRole('link', { name: 'S3' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('S3 RUN-S2');
});

test('run: the focus on the name of a session that is relieved follows it to Recently closed', async ({ page, live }) => {
  await show(page, live, (registry) => runHandingOver(registry));
  await entry(page, 'Working', 'S2 RUN-S2').getByRole('link', { name: 'S2 RUN-S2' }).focus();
  transfer(live.registry, 'S2', 'S3');
  await expect(entry(page, 'Recently closed', 'S2 RUN-S2').getByRole('link', { name: 'S2 RUN-S2' })).toBeFocused({ timeout: 10_000 });
});

test('run: a stuck session says that it is to be relieved, and a next one whose start failed says so in words', async ({ page, live }) => {
  await show(page, live, (registry) => runHandingOver(registry, { run: { task: 'failed', failures: 2 } }));
  await has(entry(page, 'Stuck', 'S2 RUN-S2'), ['Failed twice', 'Handover in progress: S3 is to relieve S2, which keeps its job until then.']);
  live.registry.exec(`UPDATE session SET state = 'launched', holder = '${dead()}', deadline = 0, process = NULL WHERE address = 'S3'`);
  await has(entry(page, 'At rest', 'S3 RUN-S2'), ['!Start failed', 'S3 will not relieve S2']);
});

test('given up: the run goes on, the one that never relieved it says why, and the human gets the commands', async ({ page, live }) => {
  await show(page, live, handoverGivenUp);
  await expect(page).toHaveTitle('(1) Sessions · jorch console');
  const wait = entry(page, 'Waiting for you', 'S2 RUN-S2');
  await has(wait, ['⇄Handover given up', 'Its handover was given up 2 times in a row. It still has its job.',
    'What jorch says of the last one: S4 has not taken over in time', 'jorch show S2', 'This command, in a terminal, takes the entry away:']);
  await expect(wait.locator('pre')).toHaveText(['jorch show S2', 'jorch ack 7']);
  await expect(wait.getByRole('link')).toHaveAttribute('href', '/sessions/S2');
  await expect(entry(page, 'Working', 'S2 RUN-S2')).not.toContainText('andover');
  const never = entry(page, 'Recently closed', 'S3 RUN-S2');
  await has(never, ['It never relieved S2: the handover was given up.',
    'What jorch says of it: S3 has not started, or no longer runs']);
  await expect(never).not.toContainText(/Verdict|Merged/);
  await expect(never.getByRole('link')).toHaveCount(0);

  addNotice(live.registry, 'H', 'handover-failed', 'S2', { id: 9 });
  await expect(wait.locator('pre')).toHaveText(['jorch show S2', 'jorch ack 7', 'jorch ack 9'], { timeout: 10_000 });
  await expect(wait).toContainText('These commands, in a terminal, take the entry away:');
  live.registry.exec("UPDATE notice SET handled = 1 WHERE recipient = 'H'");
  await expect(group(page, 'Waiting for you')).toContainText('Nothing waits for you.', { timeout: 10_000 });
});

test('page of a run: what came before the handovers is there, each gate and report with its session', async ({ page, live }) => {
  await show(page, live, runRelieved, '/sessions/S4');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('S4 RUN-S2');
  const header = page.locator('#content .panel').first();
  await has(header, ['Relieved beforeS2, then S3',
    'This run has gone from one session to the next. The worktree and the branch keep the name of the first one, S2.']);
  await has(step(page, 'Go'), ['GateG1, go', 'Go for pruning?', 'AnswerGive the go']);
  await expect(step(page, 'Launch')).toContainText('BranchS2');
  await expect(step(page, 'Launch')).toContainText(/Launched: 14 Nov 2023/);
  await expect(step(page, 'Gate G2 of S2')).toContainText('Which graft for the old trees?');
  await expect(step(page, 'Gate G3 of S3')).toContainText('Which row first?');
  await expect(step(page, 'Gate G4 of S4')).toContainText('Which shed?');
  await expect(step(page, /^Report, version 1 of S2/)).toContainText('blocked');
  await expect(step(page, /^Report, version 2 of S2/)).toContainText('question');
  await expect(step(page, /^Report, version 1 of S3/)).toContainText('the ladder is short');
  for (const act of ['launch', 'handover', 'takeover']) await expect(page.locator('#content')).toContainText(act, { useInnerText: false });
});

test('page of a run: open while its session is relieved, it says who has the run now, by a link', async ({ page, live }) => {
  await show(page, live, (registry) => runHandingOver(registry), '/sessions/S2');
  await expect(page.locator('#content .panel').first()).toContainText('Handover in progress: S3 is to relieve S2, which keeps its job until then.');
  transfer(live.registry, 'S2', 'S3');
  await expect(page.locator('#content')).toContainText('S2 was relieved. Its run is now that of S3, with all that came before.', { timeout: 10_000 });
  await expect(page.locator('#content')).not.toContainText('No run has this address');
  await page.locator('#content').getByRole('link', { name: 'S3' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('S3 RUN-S2');
  await expect(page.locator('#content .panel').first()).toContainText('Relieved beforeS2');
});

test('the reason of a handover given up stays text', async ({ page, live }) => {
  await show(page, live, (registry) => {
    handoverGivenUp(registry);
    registry.exec(`UPDATE handover SET reason = '<img src=x onerror=alert(1)> **now**'`);
  });
  await expect(entry(page, 'Waiting for you', 'S2 RUN-S2')).toContainText('<img src=x onerror=alert(1)> **now**');
  await expect(entry(page, 'Recently closed', 'S4 RUN-S2')).toContainText('<img src=x onerror=alert(1)> **now**');
  await expect(page.locator('#content img')).toHaveCount(0);
});

for (const theme of THEMES) {
  for (const size of SIZES) {
    test(`${theme} at ${size.width}: axe finds nothing and nothing scrolls sideways`, async ({ page, live }) => {
      await page.setViewportSize(size);
      const pages: [string, (registry: any) => void][] = [
        ['/sessions', (registry) => { handoverGivenUp(registry); registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`); }],
        ['/sessions', mainRelieved], ['/sessions/S4', runRelieved],
      ];
      for (const [path, write] of pages) {
        await show(page, live, (registry) => {
          write(registry);
          registry.exec(`UPDATE session SET name = '${'graft'.repeat(60)}'; UPDATE handover SET reason = '${'shears'.repeat(60)}'`);
        }, path, theme);
        await expect(page.locator('#content')).toContainText(/Relieved|relieve/);
        const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations
          .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
        expect(violations, path).toEqual([]);
        expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(size.width);
        // A panel clips what goes past it.
        const clipped = await page.locator('#content li.panel').evaluateAll((panels) => panels.flatMap((panel) =>
          [...panel.querySelectorAll('*')].filter((node) => node.getBoundingClientRect().right > panel.getBoundingClientRect().right)
            .map((node) => node.textContent)));
        expect(clipped, path).toEqual([]);
      }
    });
  }
}
