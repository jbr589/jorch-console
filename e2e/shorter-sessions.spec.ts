// Judges of the shorter `/sessions`: long texts folded, instructions lower and folded, two columns on a wide screen, the last
// act in words and how a session was closed. Made-up registries, on the server of the console.
import AxeBuilder from '@axe-core/playwright';
import { Locator, Page, expect } from '@playwright/test';
import {
  DECIDED, REPO, T, addAcknowledgement, addEvent, addGate, addHandover, addInstruction, addNote, addNotice, addPlan, addQueued, addReport,
  addRequest, addRun, addSession, close, dead, empty, gateAsked, makeRepo, orchestrator,
} from '../test/support/registry.mjs';
import { time } from '../app/live/time';
import { Live, test } from './support/live';
import { THEMES, open } from './support/site';

const group = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
const entries = (page: Page, name: string) => group(page, name).locator(':scope > ul > li');
const entry = (page: Page, name: string, text: string | RegExp) => entries(page, name).filter({ hasText: text });
const all = (page: Page) => page.getByRole('button', { name: 'Read all' });

/** `count` lines that no width of the tests wraps. */
const lines = (count: number, word = 'Row') => Array.from({ length: count }, (_, i) => `${word} ${i + 1}.`).join('\n');

async function show(page: Page, live: Live, write: (registry: any) => void, path = 'sessions', theme: 'dark' | 'light' = 'dark') {
  empty(live.registry);
  write(live.registry);
  await open(page, `${live.url}/${path}`, theme);
}

/** A live run on a plan of its own, in the session of its number. */
function run(registry: any, id: number, session: object = {}) {
  addPlan(registry, id, `plan-${id}`);
  addSession(registry, `S${id}`, session);
  addRun(registry, `S${id}`, id);
}

const overdue = (registry: any, id: number) => addNotice(registry, 'H', 'request-overdue', `Q${id}`, { id: 100 + id });

/**
 * One text of each kind that is folded: a question (S2), a go that is announced, the open points of a stuck session (S3) and a
 * request, which is also overdue, so that it waits. `of(word)` gives each its text.
 */
function folds(registry: any, of: (word: string) => string) {
  orchestrator(registry);
  run(registry, 2);
  addGate(registry, 'S2', { plan: 2, question: of('Question') });
  addGate(registry, 'S1', { id: 9, type: 'go', subject: 'need', question: of('Need'), asks: 0 });
  run(registry, 3, { state: 'reported' });
  addReport(registry, 'S3', 'blocked', of('Point'));
  run(registry, 4);
  addRequest(registry, 1, { sender: 'S4', addressee: 'S0', text: of('Request') });
  overdue(registry, 1);
}

/** The entries of `folds` that hold a folded text, and the first word of each. */
const folded = (page: Page) => [
  [entry(page, 'Waiting for you', 'asks you'), 'Question'],
  [page.getByRole('list', { name: /^Announced/ }).locator(':scope > li'), 'Need'],
  [entry(page, 'Stuck', 'S3'), 'Point'],
  [entry(page, 'Waiting for you', 'Q1 ·'), 'Request'],
  [entry(page, 'Requests between sessions', 'Q1 ·'), 'Request'],
] as const;

/** What the reader sees of the folded text of an entry, in lines of it. */
const shownLines = (one: Locator) => one.locator('jc-folded p.text').evaluate((text) =>
  text.parentElement!.getBoundingClientRect().height / parseFloat(getComputedStyle(text).lineHeight));

for (const width of [360, 820]) {
  test(`D1: at ${width}, ten lines of a long text are shown, then "Read all", which opens it and folds it again, with the keyboard too`,
    async ({ page, live }) => {
      await page.setViewportSize({ width, height: 900 });
      await show(page, live, (registry) => folds(registry, (word) => lines(30, word)));
      for (const [one, word] of folded(page)) {
        const button = one.locator('jc-folded button');
        await expect(button).toHaveText('Read all');
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        expect(await shownLines(one), word).toBeCloseTo(10, 0);
        // Whole in the page, though not in view.
        expect(await one.locator('jc-folded p.text').textContent()).toBe(lines(30, word));
        // Under the quote, and no part of what the session wrote.
        await expect(one.locator('.quote button')).toHaveCount(0);
        await expect(one.locator('.quote + button')).toHaveCount(1);
        await button.click();
        await expect(button).toHaveText('Fold');
        await expect(button).toHaveAttribute('aria-expanded', 'true');
        expect(await shownLines(one), word).toBeGreaterThanOrEqual(29.9);
        await button.press('Enter');
        await expect(button).toHaveText('Read all');
        await expect(button).toHaveAttribute('aria-expanded', 'false');
        expect(await shownLines(one), word).toBeCloseTo(10, 0);
        await button.press('Space');
        await expect(button).toHaveAttribute('aria-expanded', 'true');
        await expect(button).toBeFocused();
      }
      // The answers, the command and the words that give an announced go are whole, the text folded or not.
      await page.reload();
      const [question, need] = [folded(page)[0][0], folded(page)[1][0]];
      await expect(question.locator('jc-folded button')).toHaveText('Read all');
      for (const part of [question.getByText('Two cuts.'), question.locator('pre'), need.getByText(/write “yes to G9”/), need.locator('pre')]) {
        await expect(part).toBeVisible();
        expect(await part.evaluate((one) => one.closest('.clip'))).toBeNull();
      }
      // The answers are in the quote of the question, and the button comes after them.
      await expect(question.locator('.quote ol')).toHaveCount(1);
      expect(await question.locator('.quote').evaluate((quote) => quote.scrollHeight - quote.clientHeight)).toBeLessThanOrEqual(1);
    });
}

test('D1: a text of ten lines has no button, one of eleven has, and the width of the window decides for a line that wraps', async ({ page, live }) => {
  const wrapped = 'graft '.repeat(90).trim();
  await page.setViewportSize({ width: 1100, height: 900 });
  await show(page, live, (registry) => {
    orchestrator(registry);
    for (const [id, text] of [[2, lines(10)], [3, lines(11)], [4, wrapped]] as const) {
      run(registry, id, { state: 'reported' });
      addReport(registry, `S${id}`, 'blocked', text);
    }
  });
  const stuck = (id: string) => entry(page, 'Stuck', `${id} RUN`);
  await expect(stuck('S3').getByRole('button')).toHaveText('Read all');
  await expect(stuck('S2').getByRole('button')).toHaveCount(0);
  await expect(stuck('S4').getByRole('button')).toHaveCount(0);
  expect(await shownLines(stuck('S2'))).toBeCloseTo(10, 0);
  await page.setViewportSize({ width: 320, height: 900 });
  await expect(stuck('S4').getByRole('button')).toHaveText('Read all');
  await page.setViewportSize({ width: 1100, height: 900 });
  await expect(stuck('S4').getByRole('button')).toHaveCount(0);
});

test('D1: a text that a message makes long gets its button, and loses it when it is short again', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    run(registry, 2, { state: 'reported' });
    addReport(registry, 'S2', 'blocked', 'short');
  });
  await expect(entry(page, 'Stuck', 'S2')).toContainText('short');
  await expect(all(page)).toHaveCount(0);
  // Whether the button is there as soon as the page has a new text, and not a frame later, which would move the page twice.
  await page.locator('#content').evaluate((content) => {
    const seen: string[] = (window as any).seen = [];
    new MutationObserver(() => {
      const text = content.querySelector('jc-folded p.text');
      const now = `${text!.textContent!.split('\n').length} lines, ${content.querySelector('jc-folded button') ? 'a' : 'no'} button`;
      if (seen.at(-1) !== now) seen.push(now);
    }).observe(content, { subtree: true, childList: true, characterData: true });
  });
  const write = (text: string) => live.registry.exec(`UPDATE report SET fields = json_set(fields, '$."Open points"', '${text}')`);
  // A short text, then a long one, a longer one and a short one again: each is in the page with what goes under it.
  for (const [text, count] of [[lines(20), 20], [lines(30), 30], ['short again', 1]] as const) {
    write(text);
    await expect(entry(page, 'Stuck', 'S2').locator('p.text')).toHaveText(text);
    await expect(all(page)).toHaveCount(count > 10 ? 1 : 0);
  }
  await expect(page.locator('#content button.btn')).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).seen)).toEqual(['20 lines, a button', '30 lines, a button', '1 lines, no button']);
});

for (const width of [820, 1440]) {
  test(`D1: at ${width}, Back from a run finds the place of the reader under folded texts`, async ({ page, live }) => {
    await page.setViewportSize({ width, height: 900 });
    await show(page, live, (registry) => {
      orchestrator(registry);
      for (let id = 2; id <= 11; id += 1) {
        run(registry, id, { state: 'reported' });
        addReport(registry, `S${id}`, 'blocked', lines(11));
      }
    });
    await expect(all(page)).toHaveCount(10);
    const link = entry(page, 'Stuck', 'S10 RUN').getByRole('link', { name: /^S10 / });
    await link.evaluate((one) => one.scrollIntoView({ block: 'center' }));
    const place = async () => [await page.evaluate(() => scrollY), (await link.boundingBox())!.y];
    const before = await place();
    await link.click();
    await expect(page).toHaveURL(`${live.url}/sessions/S10`);
    await expect(all(page)).toHaveCount(0);
    await page.goBack();
    await expect(page).toHaveURL(`${live.url}/sessions`);
    await expect.poll(place).toEqual(before);
    await page.waitForTimeout(500); // and it stays there
    expect(await place()).toEqual(before);
  });
}

test('D1: what the reader has opened stays open at each message, with their focus', async ({ page, live }) => {
  await show(page, live, (registry) => folds(registry, (word) => lines(12, word)));
  const buttons = folded(page).map(([one]) => one.locator('jc-folded button'));
  for (const button of buttons) await button.click();
  await buttons[2].focus();
  // Entries come before and after, and the open ones change.
  live.server().kill('SIGSTOP');
  run(live.registry, 5);
  addGate(live.registry, 'S5', { plan: 5, subject: 'row' });
  addRequest(live.registry, 2, { sender: 'S5', addressee: 'S0' });
  live.registry.exec(`UPDATE session SET name = 'PRUNE' WHERE address = 'S3'`);
  live.server().kill('SIGCONT');
  await expect(entry(page, 'Stuck', 'S3 PRUNE')).toBeVisible();
  await expect(entries(page, 'Requests between sessions')).toHaveCount(2);
  for (const button of buttons) {
    await expect(button).toHaveText('Fold');
    await expect(button).toHaveAttribute('aria-expanded', 'true');
  }
  await expect(buttons[2]).toBeFocused();
});

test('D1: a question that jorch alone has worded folds too, without a quote', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    addPlan(registry, 1, 'pruning', { state: 'no go' });
    addGate(registry, 'S1', { plan: 1, type: 'go', subject: '', question: lines(14) });
    registry.exec(`UPDATE session SET turn = 0, dialog = '{"tool":"AskUserQuestion","since":1}' WHERE address = 'S1'`);
  });
  const gate = entry(page, 'Waiting for you', 'asks you');
  await expect(gate.locator('jc-folded button')).toHaveText('Read all');
  await expect(gate.locator('.quote')).toHaveCount(0);
});

test('D1: the page of a run and the notes of Plans show their texts whole', async ({ page, live }) => {
  await show(page, live, (registry) => {
    gateAsked(registry);
    registry.exec(`UPDATE gate SET question = '${lines(30)}'`);
    addNote(registry, 1, [1], { text: lines(30) });
  }, 'sessions/S2');
  const whole = async (text: Locator) => {
    await expect(text).toBeVisible();
    expect(await text.evaluate((p) => p.parentElement!.getBoundingClientRect().height / parseFloat(getComputedStyle(p).lineHeight)))
      .toBeGreaterThanOrEqual(29.9);
    await expect(page.locator('#content jc-folded button')).toHaveCount(0);
  };
  await whole(page.locator('jc-question p.text'));
  await open(page, `${live.url}/plans`, 'dark');
  await page.locator('#content li summary').click();
  await whole(page.locator('jc-cut-text p.text'));
});

/** I1 on two plans, S2 to S5 being in it: S2 has acknowledged, S3 owes it, S4 has nothing to, and S5 is closed. */
function instructed(registry: any) {
  orchestrator(registry);
  for (const id of [2, 3, 4, 5]) run(registry, id);
  close(registry, 'S5', T);
  addReport(registry, 'S4', 'done', 'none');
  addInstruction(registry, 1, { scope: 'plans', targets: '[2,3,4,5]' });
  addAcknowledgement(registry, 1, 'S2');
  addInstruction(registry, 2, { scope: 'plans', targets: '[4]' });
  addInstruction(registry, 3, { scope: 'plans', targets: '[5]' });
}

test('D2: the instructions come after At rest, their sessions folded under a summary that counts those that have to acknowledge', async ({ page, live }) => {
  await show(page, live, (registry) => {
    instructed(registry);
    addRequest(registry, 1, { sender: 'S2', addressee: 'S0' });
  });
  await expect(page.locator('#content h2')).toHaveText([/^Waiting/, /^Stuck/, /^Working/, /^At rest/, 'Instructions in force: 3',
    /^Requests/, /^Queue/, /^Recently/]);
  const one = (id: number) => entry(page, 'Instructions in force', new RegExp(`^I${id} `));
  await expect(one(1).locator('summary')).toHaveText('1 of 2 acknowledged');
  await expect(one(2).locator('summary')).toHaveText('nothing to acknowledge');
  await expect(one(3).locator('details')).toHaveCount(0);
  await expect(one(3)).toContainText('No open session is in its scope.');
  await expect(one(1).getByText('S2 RUN-S2')).toBeHidden();
  await one(1).locator('summary').click();
  await expect(one(1).locator('details p')).toHaveText(
    [/^S2 RUN-S2: acknowledged \d/, 'S3 RUN-S3: not acknowledged yet', 'S4 RUN-S4: nothing to acknowledge']);
});

test('D2: the sessions that the reader has opened stay open, also when all of them are replaced at once', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    addPlan(registry, 1, 'pruning');
    addSession(registry, 'S2');
    addRun(registry, 'S2', 1);
    addInstruction(registry, 1, { scope: 'plans', targets: '[1]' });
  });
  const details = entry(page, 'Instructions in force', 'I1').locator('details');
  await details.locator('summary').click();
  live.server().kill('SIGSTOP');
  close(live.registry, 'S2', T);
  addSession(live.registry, 'S3');
  addRun(live.registry, 'S3', 1);
  live.server().kill('SIGCONT');
  await expect(details.locator('p')).toHaveText(['S3 RUN-S3: not acknowledged yet']);
  await expect(details).toHaveAttribute('open');
  await expect(details.locator('summary')).toBeFocused();
});

/** Three entries in each group that has two columns, two in Waiting for you, all with long lines. */
function loaded(registry: any, repo: { dir: string; plan(name: string): string }) {
  const long = 'The far row of the old orchard is cut before the frost, and the near one after it. '.repeat(4);
  orchestrator(registry);
  for (const id of [2, 3, 4]) {
    run(registry, id, { name: long.slice(0, 100), state: 'reported' }); // stuck
    addReport(registry, `S${id}`, 'blocked', long);
    run(registry, id + 3); // working
    run(registry, id + 6, { turn: 0, name: long }); // at rest
    addSession(registry, `S${id + 9}`, { type: 'talk', name: long, harness_id: 'h' });
    close(registry, `S${id + 9}`, T + id);
    addQueued(registry, 20 + id, `queued-${id}`, { repo: repo.dir, revision: repo.plan(`queued-${id}`) });
  }
  addGate(registry, 'S5', { plan: 5, question: long });
  addGate(registry, 'S6', { plan: 6, question: long, subject: 'row' });
  addInstruction(registry, 1, { words: long });
  addRequest(registry, 1, { sender: 'S5', addressee: 'S0', text: long, object: long });
}

const PAIRED = ['Stuck', 'Working', 'At rest', 'Queue', 'Recently closed'];
/** The distinct lefts of the entries of a group, and whether they are read row by row. */
const columns = (page: Page, name: string) => entries(page, name).evaluateAll((all) => {
  const boxes = all.map((one) => one.getBoundingClientRect()).map(({ x, y }) => [Math.round(x), Math.round(y)]);
  const rowByRow = boxes.every(([x, y], i) => i === 0 || y > boxes[i - 1][1] || (y === boxes[i - 1][1] && x > boxes[i - 1][0]));
  return { columns: new Set(boxes.map(([x]) => x)).size, rowByRow, first: boxes[0][1] === boxes[1]?.[1] };
});

test('D3: from 1200 pixels two columns, row by row in the same order; Waiting for you in one, and all in one under it', async ({ page, live }) => {
  const repo = makeRepo({ after: (one: () => void) => cleanups.push(one) });
  await page.setViewportSize({ width: 1200, height: 900 });
  await show(page, live, (registry) => loaded(registry, repo));
  const order = () => Promise.all(PAIRED.map((name) => entries(page, name).locator('h3').allInnerTexts()));
  const wide = await order();
  for (const name of PAIRED) expect(await columns(page, name), name).toEqual({ columns: 2, rowByRow: true, first: true });
  expect((await columns(page, 'Waiting for you')).columns).toBe(1);
  await page.setViewportSize({ width: 1199, height: 900 });
  for (const name of [...PAIRED, 'Waiting for you']) expect((await columns(page, name)).columns, name).toBe(1);
  expect(await order()).toEqual(wide);
});

/** Each line of text that is wider than 75 characters of its own font, a character being as wide as its "0". */
const tooWide = (page: Page) => page.locator('#content').evaluate((content) => {
  const canvas = document.createElement('canvas').getContext('2d')!;
  const walker = document.createTreeWalker(content, NodeFilter.SHOW_TEXT);
  const found: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const parent = node.parentElement!;
    const style = getComputedStyle(parent);
    canvas.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    const range = document.createRange();
    range.selectNodeContents(node);
    if ([...range.getClientRects()].some((box) => box.width > 75 * canvas.measureText('0').width + 1)) found.push(node.textContent!.slice(0, 60));
  }
  return found;
});

test('D3: from 1200 pixels no text is wider than 75 characters, open or folded, and a command stays whole to copy', async ({ page, live }) => {
  const repo = makeRepo({ after: (one: () => void) => cleanups.push(one) });
  // Paths with no place to break but their ends, longer than a line: in a command, in a text, and in the range of a merge, which
  // has two full ids.
  const far = `/made/up/${'farrowoftheoldorchard'.repeat(5)}/pear`;
  const command = `jorch start ${far} --permission-mode auto --replace`;
  const [from, to] = ['a', 'b'].map((digit) => digit.repeat(40));
  // What a session or jorch words at length, under a text or in a smaller font than its entry: the answers of a question, in a
  // quote and worded by jorch alone, the decision to apply, the reason of a handover given up, and the plans of an instruction.
  const prose = 'The far row of the old orchard is cut before the frost, and the near one after it. '.repeat(3).trim();
  const options = JSON.stringify([[prose, null, prose], ['Cleft', null, 'graft'.repeat(60)]]);
  await page.setViewportSize({ width: 1440, height: 900 });
  await show(page, live, (registry) => {
    loaded(registry, repo);
    registry.exec(`UPDATE session SET repo = '${far}', process = '${dead()}' WHERE address = 'S1'`);
    registry.exec(`UPDATE plan SET path = '${far}/plan.md' WHERE id = 22`);
    registry.insert('integration', { session: 'S11', run: 11, state: 'integrated', head: 'c3', expected: from, merge: to, at: T });
    registry.exec(`UPDATE gate SET options = '${options}'`);
    addGate(registry, 'S7', { plan: 7, subject: '', question: prose, options });
    run(registry, 14, {});
    registry.exec(`UPDATE task SET state = 'failed', failures = 2 WHERE run = 14`);
    addGate(registry, 'S14', { plan: 14, ...DECIDED, answer: prose });
    // S13, closed, was to relieve S8 and never did: both entries say why.
    addHandover(registry, 'S8', 'S13', { state: 'given-up', reason: prose });
    addNotice(registry, 'H', 'handover-failed', 'S8');
    addInstruction(registry, 2, { scope: 'plans', targets: '[2,3,4,5,6,7,8,9,10,14,22,23,24]' });
  });
  for (const summary of await page.locator('#content summary').all()) await summary.click();
  await expect(entries(page, 'Stuck')).toHaveCount(4);
  // Three questions, each with its two answers and their explanations, one quoted and one worded by jorch alone at least.
  await expect(page.locator('jc-question li > div', { hasText: prose })).toHaveCount(3);
  await expect(page.locator('jc-question li > div', { hasText: 'graft'.repeat(60) })).toHaveCount(3);
  await expect(page.locator('jc-question .quote')).toHaveCount(2);
  await expect(entries(page, 'Stuck').getByText(`Answer to apply: ${prose}`)).toBeVisible();
  await expect(entries(page, 'Waiting for you').getByText(`What jorch says of the last one: ${prose}`)).toBeVisible();
  await expect(entries(page, 'Recently closed').getByText(`What jorch says of it: ${prose}`)).toBeVisible();
  await expect(entries(page, 'Instructions in force').getByText(/^Applies to the plans: .*queued-4/)).toBeVisible();
  const block = entry(page, 'Waiting for you', /^Restart the orchestrator/).locator('pre').last();
  await expect(block).toHaveText(command);
  await expect(entries(page, 'Queue').locator('code', { hasText: `${far}/plan.md` })).toBeVisible();
  await expect(entries(page, 'Recently closed').getByText(`${from}..${to}`)).toBeVisible();
  expect(await tooWide(page)).toEqual([]);
  // With an interface font as wide as this one, 75 of its characters leave room for more than 75 of a path in a line of text.
  const wider = await page.addStyleTag({ content: ':root { --font-ui: var(--font-mono) }' });
  expect(await tooWide(page)).toEqual([]);
  await wider.evaluate((style) => style.parentNode!.removeChild(style));
  // One click takes the whole command, and nothing else: no line break comes with the lines of the screen.
  await block.click();
  expect(await page.evaluate(() => getSelection()!.toString())).toBe(command);
  await live.stop();
  await expect(page.locator('jc-connection')).toContainText('Disconnected');
  expect(await tooWide(page)).toEqual([]);
});

const cleanups: (() => void)[] = [];
test.afterEach(() => cleanups.splice(0).forEach((one) => one()));

test('D4: the last act in words, one that the page does not know as it is, and the stored state on the page of a run', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    for (const [id, act] of [[2, 'UserPromptSubmit'], [3, 'Stop'], [4, 'graft-the-tree']] as const) {
      run(registry, id);
      addEvent(registry, Date.now(), `S${id}`, act);
    }
    run(registry, 5, { turn: 0 });
  });
  for (const [id, words] of [['S2', 'prompt received'], ['S3', 'turn ended'], ['S4', 'graft-the-tree']]) {
    await expect(entry(page, 'Working', id).getByText(/^Last act:/)).toHaveText(new RegExp(`^Last act: ${words}, \\d`));
  }
  await open(page, `${live.url}/sessions/S5`, 'dark');
  await expect(page.locator('#content .state')).toHaveText(/At rest\s*\(active in the registry\)$/);
});

test('D5: a closed session says when, and "never started" or "abandoned" without the verdict and the merge that it has not', async ({ page, live }) => {
  const now = Date.now();
  await show(page, live, (registry) => {
    orchestrator(registry);
    const talk = (address: string, at: number, row = {}) => {
      addSession(registry, address, { type: 'talk', harness_id: `h-${address}`, ...row });
      close(registry, address, at);
    };
    talk('S2', now - 60_000);
    addEvent(registry, now, 'T', 'abandoned', 'S3');
    talk('S3', now - 120_000);
    talk('S4', now - 180_000, { harness_id: null });
    addEvent(registry, now, 'T', 'abandoned', 'S5');
    addEvent(registry, now, 'H', 'reopen', 'S5');
    talk('S5', now - 240_000);
    // Abandoned, with a report and a merge: both are still said.
    addSession(registry, 'S6', { harness_id: 'h6' });
    addPlan(registry, 6, 'plan-6');
    addRun(registry, 'S6', 6);
    addReport(registry, 'S6', 'blocked', 'none');
    registry.insert('integration', { session: 'S6', run: 6, state: 'integrated', head: 'c3', expected: 'a0', merge: 'b0', at: T });
    addEvent(registry, now, 'T', 'abandoned', 'S6');
    close(registry, 'S6', now - 300_000);
  });
  const closed = (id: string) => entry(page, 'Recently closed', id);
  const line = (id: string) => closed(id).getByText(/^Closed:/);
  const when = (ago: number) => `Closed: ${time(now - ago * 60_000, Date.now())}, ${ago} min ago`;
  await expect(line('S2')).toHaveText(`${when(1)}.`);
  await expect(line('S3')).toHaveText(`${when(2)}, abandoned.`);
  await expect(line('S4')).toHaveText(`${when(3)}, never started.`);
  await expect(line('S5')).toHaveText(`${when(4)}.`);
  await expect(line('S6')).toHaveText(`${when(5)}, abandoned.`);
  for (const id of ['S3', 'S4']) await expect(closed(id)).not.toContainText(/Verdict|Merged/);
  for (const id of ['S2', 'S5']) for (const text of ['Verdict: none', 'Merged: none']) await expect(closed(id)).toContainText(text);
  for (const text of [/Verdict: ▲\s*blocked/, 'Merged: a0..b0']) await expect(closed('S6')).toContainText(text);
});

test('D5: the title says how many are closed when it shows the last five alone, the orchestrators left out', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    addSession(registry, 'S2', { type: 'orchestrator' });
    close(registry, 'S2', T);
    for (let id = 3; id <= 7; id += 1) {
      addSession(registry, `S${id}`, { type: 'talk', harness_id: 'h' });
      close(registry, `S${id}`, T + id);
    }
  });
  const title = page.getByRole('heading', { level: 2, name: /^Recently closed:/ });
  await expect(title).toHaveText('Recently closed: 5');
  for (let id = 8; id <= 11; id += 1) {
    addSession(live.registry, `S${id}`, { type: 'talk', harness_id: 'h' });
    close(live.registry, `S${id}`, T + id);
  }
  await expect(title).toHaveText('Recently closed: the last 5 of 9');
});

async function openAll(page: Page) {
  // One at a time, once it is written: the first "Read all" is then another button.
  for (let left = await all(page).count(); left; left -= 1) {
    await all(page).first().click();
    await expect(all(page)).toHaveCount(left - 1);
  }
}

const violations = async (page: Page) => (await new AxeBuilder({ page: page as never }).analyze()).violations
  .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);

/** What makes the page scroll sideways, or goes past its entry, which would clip it. */
const beyond = (page: Page) => page.evaluate(() => {
  const found = [...document.querySelectorAll('#content li.panel')].flatMap((panel) => [...panel.querySelectorAll('*')]
    .filter((node) => node.getBoundingClientRect().right > panel.getBoundingClientRect().right + .5
      // Or cut in its own box, as a line that does not wrap is in the box of a folded text.
      || (node.clientWidth > 0 && node.scrollWidth > node.clientWidth + 1)).map((node) => node.textContent!.slice(0, 40)));
  return document.documentElement.scrollWidth > innerWidth ? [`the page is ${document.documentElement.scrollWidth} wide`, ...found] : found;
});

/** Folded texts, long words without a space, and the sessions of an instruction. */
function heavy(registry: any) {
  folds(registry, (word) => `${word}${'graft'.repeat(60)}\n${lines(20, word)}`);
  addInstruction(registry, 1, { words: 'graft'.repeat(60) });
  addSession(registry, 'S5', { type: 'talk', name: 'graft'.repeat(30), harness_id: null });
  close(registry, 'S5', T);
}

for (const theme of THEMES) {
  for (const width of [360, 820, 1440]) {
    test(`D11: ${theme} at ${width}, folded and open: axe finds nothing, and a button is 44 pixels high`, async ({ page, live }) => {
      await page.setViewportSize({ width, height: 900 });
      await show(page, live, heavy, 'sessions', theme);
      const buttons = page.locator('#content button');
      await expect(all(page)).toHaveCount(5);
      const heights = async () => (await buttons.evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height)))
        .filter((height) => height > 0 && height < 44);
      expect(await violations(page)).toEqual([]);
      expect(await heights()).toEqual([]);
      await openAll(page);
      await page.locator('#content summary').first().click();
      await expect(page.getByRole('button', { name: 'Fold' }).first()).toBeVisible();
      expect(await violations(page)).toEqual([]);
      expect(await heights()).toEqual([]);
    });
  }
}

test('D11: nothing is wider than the window from 260 to 1440 pixels, folded and open', async ({ page, live }) => {
  await show(page, live, heavy);
  await expect(all(page)).toHaveCount(5);
  const sweep = async () => {
    for (const width of [260, 280, 320, 360, 480, 600, 720, 767, 768, 820, 1000, 1199, 1200, 1300, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(await beyond(page), `${width}`).toEqual([]);
    }
  };
  await sweep();
  await openAll(page);
  await page.locator('#content summary').first().click();
  await sweep();
});
