// Judges of the yes of the human on the live pages: what waits for it, the commit to try, and "Accepted by you", which is said only
// while jorch would merge on that yes. The repository and the worktree of the run are real, since the page reads them.
import AxeBuilder from '@axe-core/playwright';
import { Page, expect } from '@playwright/test';
import { realRun } from '../test/support/real-registry.mjs';
import { T, addGate, addGo, addIntegration } from '../test/support/registry.mjs';
import { Live, test } from './support/live';
import { THEMES, open } from './support/site';

const YES = { state: 'decided', answer: 'Accept it (Recommended)', decision: 'accept', decided_at: T + 20 };
const UNTRIED = { ...YES, answer: 'Merge it without trying it', decision: 'merge-untried' };
const OPTIONS = '[["Accept it (Recommended)","accept","This commit may be merged."],["Not as it is",null,"Nothing is merged."]]';
const PROOF = { review: { file: '/made/up/review.md', verdict: 'Verdict: no finding' }, tests: { files: ['a.test.mjs'], ran: 1 } };

/** The fixture's live run, checked green with its go, in a real repository and its worktree. */
function tried(live: Live, cleanups: (() => void)[]) {
  live.registry.exec(`UPDATE task SET state = 'done'`);
  return realRun({ after: (one: () => void) => cleanups.push(one) }, live.registry);
}
const ask = (live: Live, { head, revision }: { head: string; revision: string }, row: object = {}) => addGate(live.registry, 'S2', {
  id: 2, type: 'acceptance', plan: 1, revision, target: 'pruning', subject: head,
  question: 'Accept the work of plan pruning? Nothing is merged yet.\n\nOpen the page.', options: OPTIONS, ...row,
});
const refused = (live: Live) => addIntegration(live.registry, 'S2', 'refused', {
  evidence: '{"code":"not-accepted","reason":"plan pruning needs the yes of the human to this very commit"}',
});
const merged = (live: Live, state: string, head: string, evidence: object) =>
  addIntegration(live.registry, 'S2', state, { head, evidence: JSON.stringify(evidence) });

const header = (page: Page) => page.locator('#content .panel').first();
const step = (page: Page, name: string | RegExp) =>
  page.locator('#content ol > li').filter({ has: page.getByRole('heading', { level: 3, name }) });
const run = (page: Page, live: Live, theme: 'dark' | 'light' = 'dark') => open(page, `${live.url}/sessions/S2`, theme);
const cleanups: (() => void)[] = [];
test.afterEach(() => cleanups.splice(0).forEach((one) => one()));

test('a run whose acceptance is asked says so, with the commit to try, and its refused merge is no failure', async ({ page, live }) => {
  const work = tried(live, cleanups);
  const { head } = work;
  refused(live);
  ask(live, work);
  await run(page, live);
  await expect(header(page).locator('.state')).toHaveText(/^\s*◆\s*Waits for your yes, not merged\s*\(active in the registry\)\s*$/);
  await expect(header(page)).not.toContainText('Accepted by you');
  await expect(step(page, 'Gate G2')).toContainText(`Commit to try${head}`);

  const integration = step(page, /^Integration/);
  const pill = integration.locator('h3 [data-state-pill]');
  await expect(pill).toHaveText('○Not merged: your yes was missing');
  await expect(pill).toHaveAttribute('data-tone', 'idle');
  await expect(integration).toContainText('Not a failure: when this merge was asked, your word did not let this very commit land.');
  await expect(integration).toContainText('Codenot-accepted');
  await expect(integration).not.toContainText('Refused');
  await expect(integration).not.toContainText('✕');
});

test('any other refusal of a merge stays a failure', async ({ page, live }) => {
  tried(live, cleanups);
  addIntegration(live.registry, 'S2', 'refused', { evidence: '{"code":"tests-red","reason":"one test is red"}' });
  await run(page, live);
  const integration = step(page, /^Integration/);
  await expect(integration.locator('h3 [data-state-pill]')).toHaveText('✕refused');
  await expect(integration).toContainText('Refusedtests-red');
  await expect(integration).not.toContainText('Not a failure');
});

test('accepted: said with a link to the gate, until a commit is made since', async ({ page, live }) => {
  const work = tried(live, cleanups);
  ask(live, work, YES);
  await run(page, live);
  const said = header(page).getByText('Accepted by you: G2. No merge of it is recorded yet.');
  await expect(said).toBeVisible();
  await said.getByRole('link', { name: 'G2' }).click();
  await expect(page).toHaveURL(`${live.url}/sessions/S2#G2`);
  await expect(page.locator('#content li[id="G2"]')).toBeInViewport();
  // Nothing of it changes the registry: the next message of the feed reads git again.
  work.commit();
  await expect(header(page)).not.toContainText('Accepted by you', { timeout: 15_000 });
});

test('accepted: unknown, in words, when the commit of the worktree cannot be read', async ({ page, live }) => {
  ask(live, tried(live, cleanups), YES);
  live.registry.exec(`UPDATE worktree SET path = '/made/up/nowhere'`);
  await run(page, live);
  await expect(header(page)).toContainText('Whether your yes still holds cannot be told: git cannot read the worktree of the run');
  await expect(header(page)).not.toContainText('Accepted by you');
});

test('the evidence of a merge says who accepted it, and a merge at work only while that yes holds', async ({ page, live }) => {
  const work = tried(live, cleanups);
  const { head, revision } = work;
  ask(live, work, YES);
  merged(live, 'integrated', 'b'.repeat(40), { ...PROOF, accepted: 'G2' });
  merged(live, 'integrated', 'c'.repeat(40), PROOF);
  merged(live, 'integrated', 'd'.repeat(40), { ...PROOF, tests: { ...PROOF.tests, criterion: true }, accepted: 'G9' });
  merged(live, 'prepared', head, { ...PROOF, accepted: 'G2' });
  await run(page, live);
  const [landed, without, elsewhere, atWork] = [0, 1, 2, 3].map((index) => step(page, /^Integration/).nth(index));
  await expect(landed.getByText('Accepted by you: G2', { exact: true })).toBeVisible();
  await expect(landed.getByRole('link', { name: 'G2' })).toHaveAttribute('href', '/sessions/S2#G2');
  await expect(without).toContainText('ReviewVerdict: no finding');
  await expect(without).not.toContainText(/Accepted|your yes/);
  // A gate that is not on the page has no link.
  await expect(elsewhere).toContainText('Accepted by you: G9');
  await expect(elsewhere).toContainText('Criteriongreen on the merge too');
  await expect(elsewhere.getByRole('link')).toHaveCount(0);
  await expect(atWork.getByText('Accepted by you: G2', { exact: true })).toBeVisible();
  // A new go ends the yes: what has landed keeps its record, the merge at work claims nothing.
  addGo(live.registry, 1, T + 40, { id: 3, revision });
  await expect(atWork).toContainText('Your yes in G2, given when this merge was prepared, is not confirmed to hold any more.', { timeout: 15_000 });
  await expect(atWork).not.toContainText('Accepted by you');
  await expect(landed).toContainText('Accepted by you: G2');
});

// The evidence of jorch 0.3.0, of a work delivered with a finding and not tried.
const DELIVERED = {
  review: { ...PROOF.review, verdict: 'Verdict: 5 findings', critical: 0, major: 1, minor: 4, gate: 'G3' },
  tests: { ...PROOF.tests, suite: true }, untried: true,
};
const UNTRIED_LINE = /had not tried the work/;

test('the findings, the yes to deliver them, the suite and the work not tried are said, before the merge and once landed', async ({ page, live }) => {
  const work = tried(live, cleanups);
  addGate(live.registry, 'S2', { id: 3, plan: 1, state: 'decided', answer: 'Deliver it', decision: 'deliver', decided_at: T + 20 });
  merged(live, 'prepared', work.head, DELIVERED);
  merged(live, 'integrated', 'b'.repeat(40), DELIVERED);
  merged(live, 'pushed', 'c'.repeat(40), { ...DELIVERED, review: { ...DELIVERED.review, gate: 'G9' } });
  merged(live, 'reverted', 'd'.repeat(40), PROOF);
  await run(page, live);
  const [atWork, landed, elsewhere, former] = [0, 1, 2, 3].map((index) => step(page, /^Integration/).nth(index));
  for (const one of [atWork, landed]) {
    await expect(one.locator('dt', { hasText: /^Findings$/ }).locator('+ dd')).toHaveText('0 critical, 1 major, 4 minor');
    await expect(one.locator('dt', { hasText: /^Whole suite$/ }).locator('+ dd')).toHaveText('green on the merge');
    await expect(one.getByRole('link', { name: 'G3' })).toHaveAttribute('href', '/sessions/S2#G3');
    await expect(one.locator('pre')).toHaveCount(0);
  }
  await expect(landed.locator('p').filter({ hasText: 'findings' })).toHaveText('Delivered with its findings by your yes: G3');
  await expect(landed.locator('p').filter({ hasText: UNTRIED_LINE })).toHaveText('You had not tried the work when it was merged.');
  await expect(atWork.locator('p').filter({ hasText: 'findings' })).toHaveText('Your yes to its findings, when this merge was prepared: G3');
  await expect(atWork.locator('p').filter({ hasText: UNTRIED_LINE })).toHaveText('When this merge was prepared, you had not tried the work.');
  await expect(atWork).not.toContainText(/delivered|merged/i);
  // A gate that is not on the page has no link.
  await expect(elsewhere).toContainText('Delivered with its findings by your yes: G9');
  await expect(elsewhere.getByRole('link')).toHaveCount(0);
  await expect(former).toContainText('Tests run1');
  await expect(former).not.toContainText(/Findings|Whole suite|findings by|not tried/);
});

test('merge untried: said before the merge and once landed, and only once', async ({ page, live }) => {
  const work = tried(live, cleanups);
  const { head } = work;
  ask(live, work, UNTRIED);
  merged(live, 'prepared', head, { ...PROOF, accepted: 'G2', untried: true });
  merged(live, 'integrated', 'b'.repeat(40), { ...PROOF, accepted: 'G2', untried: true });
  // A gate that is not on the page: `untried` tells which yes it was.
  merged(live, 'integrated', 'c'.repeat(40), { ...PROOF, accepted: 'G9', untried: true });
  merged(live, 'integrated', 'd'.repeat(40), { ...PROOF, accepted: 'G9' });
  // The gate is on the page, and says it, though the work has been tried by the time of the merge.
  merged(live, 'integrated', 'e'.repeat(40), { ...PROOF, accepted: 'G2' });
  await run(page, live);
  await expect(header(page)).toContainText('You agreed to its merge without trying it: G2.');
  const [atWork, landed, elsewhere, accepted, triedSince] = [0, 1, 2, 3, 4].map((index) => step(page, /^Integration/).nth(index));
  for (const [one, gate] of [[atWork, 'G2'], [landed, 'G2'], [elsewhere, 'G9'], [triedSince, 'G2']] as const) {
    await expect(one.locator('p').filter({ hasText: /without trying|not tried|Accepted/ })).toHaveText([`You agreed to its merge without trying it: ${gate}`]);
  }
  await expect(accepted.locator('p').filter({ hasText: /without trying|not tried|Accepted/ })).toHaveText(['Accepted by you: G9']);
  // A new go ends the yes: the merge at work claims it no more, and then says by itself that the work was not tried.
  addGo(live.registry, 1, T + 40, { id: 3, revision: work.revision });
  await expect(atWork).toContainText('Your yes in G2, given when this merge was prepared, is not confirmed to hold any more.', { timeout: 15_000 });
  await expect(atWork.locator('p').filter({ hasText: UNTRIED_LINE })).toHaveText('When this merge was prepared, you had not tried the work.');
  await expect(atWork).not.toContainText('You agreed');
  await expect(header(page)).not.toContainText('without trying');
  await expect(landed).toContainText('You agreed to its merge without trying it: G2');
  await expect(landed.locator('p').filter({ hasText: UNTRIED_LINE })).toHaveCount(0);
});

test('merge untried: the header says so while no merge of the commit is recorded, not that it was accepted', async ({ page, live }) => {
  ask(live, tried(live, cleanups), UNTRIED);
  await run(page, live);
  await expect(header(page).getByText('You agreed to its merge without trying it: G2. No merge of it is recorded yet.')).toBeVisible();
  await expect(header(page)).not.toContainText('Accepted by you');
});

test('the sessions and the plans say that the run waits for your yes, and give the commit to try', async ({ page, live }) => {
  const work = tried(live, cleanups);
  const { head } = work;
  refused(live);
  ask(live, work);
  await open(page, `${live.url}/sessions`, 'dark');
  const waiting = page.getByRole('region', { name: /^Waiting for you:/ }).locator(':scope > ul > li').filter({ hasText: 'G2.' });
  await expect(waiting).toContainText(`Commit to try: ${head}`);
  const running = page.getByRole('region', { name: /^At rest:/ }).getByRole('listitem').filter({ hasText: 'RUN-S2' });
  await expect(running).toContainText('◆Waits for your yes, not merged');
  await expect(running).toContainText('Integration: ○Not merged: your yes was missing');
  await expect(running).not.toContainText(/◆waiting|✕/);

  await open(page, `${live.url}/plans`, 'dark');
  await expect(page.locator('#content')).toContainText('Run state: ◆Waits for your yes, not merged');
});

for (const theme of THEMES) {
  test(`what the pages of an acceptance add has no fault of accessibility, ${theme}`, async ({ page, live }) => {
    const work = tried(live, cleanups);
    refused(live);
    ask(live, work, YES);
    merged(live, 'integrated', 'b'.repeat(40), { ...PROOF, accepted: 'G2' });
    await run(page, live, theme);
    await expect(header(page)).toContainText('Accepted by you: G2');
    // The cast, as in a11y.spec.ts: axe declares its `page` from a second copy of playwright-core.
    expect((await new AxeBuilder({ page: page as never }).analyze()).violations).toEqual([]);
  });
}
