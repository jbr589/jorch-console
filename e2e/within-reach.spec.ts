// Judges of "Within reach on a tablet", as docs/live-views.md: the button that copies a command, the links to touch, the words
// that lead to their explanation, and the question that waits, on the page of a run. The registries are made up.
import AxeBuilder from '@axe-core/playwright';
import { Locator, Page, expect } from '@playwright/test';
import {
  CLOSURE, KEY_FILE, REPO, T, addGate, addInstruction, addNotice, addPlan, addReport, addRequest, addRun, addSession, close, dead,
  empty, gateAnswered, gateAsked, gateDecided, gateOfADeadSession, handoverGivenUp, liveRun, mainRelieved, makeRepo, orchestrator, repository,
  runHandingOver, runRelieved, transfer,
} from '../test/support/registry.mjs';
import { realRun } from '../test/support/real-registry.mjs';
import { Live, test } from './support/live';
import { THEMES, Theme, open } from './support/site';

test.use({ permissions: ['clipboard-read', 'clipboard-write'] });

const cleanups: (() => void)[] = [];
test.afterEach(() => cleanups.splice(0).forEach((one) => one()));
const newRepo = () => makeRepo({ after: (one: () => void) => cleanups.push(one) });

async function show(page: Page, live: Live, write: (registry: any) => void, path = 'sessions', theme: Theme = 'dark') {
  empty(live.registry);
  write(live.registry);
  await open(page, `${live.url}/${path}`, theme);
}

const group = (page: Page, name: string) => page.getByRole('region', { name: new RegExp(`^${name}:`) });
const entry = (page: Page, name: string, text: string | RegExp) => group(page, name).locator(':scope > ul > li').filter({ hasText: text });
const blocks = (page: Page) => page.locator('#content jc-command');
const copyButton = (block: Locator) => block.getByRole('button');
const said = (block: Locator) => block.locator('[aria-live="polite"]');
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());
const selection = (page: Page) => page.evaluate(() => getSelection()!.toString());

/** A run of its own plan, in the session of its number. */
function run(registry: any, id: number, session: object = {}, plan = `plan-${id}`, row: object = {}) {
  addPlan(registry, id, plan, row);
  addSession(registry, `S${id}`, session);
  addRun(registry, `S${id}`, id);
}

/**
 * Each command of the page is in a block of its own, in this order, with its button beside it, which copies it to the letter
 * and says so.
 */
async function copies(page: Page, commands: string[]) {
  await expect(blocks(page).locator('pre')).toHaveText(commands, { useInnerText: true });
  // No command is left in a block without a button: the other `pre` of a page are raw texts, without a `code`.
  await expect(page.locator('#content pre code')).toHaveCount(commands.length);
  for (const [i, command] of commands.entries()) {
    const block = blocks(page).nth(i);
    const button = copyButton(block);
    await expect(button).toHaveText('Copy');
    // Its name for a screen reader, which starts with the word shown: only those of one command are alike.
    await expect(button).toHaveAccessibleName(`Copy ${command}`);
    const [pre, box] = [(await block.locator('pre').boundingBox())!, (await button.boundingBox())!];
    expect(box.height).toBeGreaterThanOrEqual(44);
    expect(box.x, 'beside, at the right').toBeGreaterThanOrEqual(pre.x + pre.width);
    expect(box.y < pre.y + pre.height && pre.y < box.y + box.height, 'beside, at its height').toBe(true);
    await page.evaluate(() => navigator.clipboard.writeText('nothing yet'));
    await button.click();
    await expect(button).toHaveText('Copied');
    await expect(button).toHaveAccessibleName(`Copied ${command}`);
    await expect(said(block)).toHaveText('Copied');
    expect(await clipboard(page)).toBe(command);
    // The word of the button says it: the other one is for a screen reader alone.
    expect((await said(block).boundingBox())!.width).toBeLessThanOrEqual(1);
    expect((await block.locator('pre').boundingBox())!.width, 'the word moves nothing').toBe(pre.width);
  }
}

test('D1: a dead orchestrator: both commands are copied, the place to fill included', async ({ page, live }) => {
  await show(page, live, (registry) => orchestrator(registry, { gone: true, key_file: KEY_FILE }));
  await copies(page, ['jorch resume S1', `jorch start ${REPO} --permission-mode auto --api-key-file <the same key file> --replace`]);
});

test('D1: a relieved orchestrator: the command that shows its window and the one that closes it', async ({ page, live }) => {
  await show(page, live, mainRelieved);
  await copies(page, ['jorch show S1', 'jorch close S1']);
});

test('D1: a question and a handover given up: the window of each, and the notice', async ({ page, live }) => {
  await show(page, live, (registry) => {
    handoverGivenUp(registry);
    addGate(registry, 'S2', { plan: 1 });
  });
  await copies(page, ['jorch show S2', 'jorch show S2', 'jorch ack 7']);
});

test('D1: a go announced, a request overdue, a late acknowledgement and a closure agreed ahead', async ({ page, live }) => {
  await show(page, live, (registry) => {
    orchestrator(registry);
    addGate(registry, 'S1', { id: 9, type: 'go', subject: 'need', asks: 0 });
    run(registry, 4);
    addRequest(registry, 1, { sender: 'S4', addressee: 'S0' });
    addNotice(registry, 'H', 'request-overdue', 'Q1', { id: 101 });
    addInstruction(registry, 1, { scope: 'plans', targets: '[4]' });
    addNotice(registry, 'S4', 'instruction', 'I1', { signalled: 1, id: 90 });
    addNotice(registry, 'H', 'late', 'S4', { id: 102 });
    addGate(registry, 'S1', { ...CLOSURE, id: 52, target: 'S0', subject: '', decision: 'ahead' });
  });
  // In the order of the page: what waits, the go announced under it, and Working.
  await copies(page, ['jorch ack 101', 'jorch ack 102', 'jorch show S1', 'jorch gate withdraw G52']);
});

test('D1: a repository without its trunk, a plan whose file is gone and a run that needs a new go', async ({ page, live }) => {
  const [web, api] = [newRepo(), newRepo()];
  const revision = web.plan('sowing');
  api.plan('other');
  api.git('branch', '--quiet', '--move', 'main');
  await show(page, live, (registry) => {
    orchestrator(registry, { repo: web.dir });
    registry.exec('DELETE FROM repo');
    registry.insert('repo', { path: web.dir, trunk: 'dev', label: 'web', root: web.git('rev-parse', 'dev') });
    registry.insert('repo', { path: api.dir, trunk: 'dev', label: 'api', root: api.git('rev-parse', 'main') });
    addPlan(registry, 1, 'sowing', { repo: web.dir, revision, state: 'queued' });
    addPlan(registry, 3, 'mulching', { repo: api.dir, revision: 'a1', state: 'queued' });
    for (const [plan, id] of [[1, 20], [3, 21]]) {
      addGate(registry, 'S1', { id, plan, type: 'go', subject: '', state: 'decided', decision: 'go', executed: 0, decided_at: T });
    }
    run(registry, 2, { repo: web.dir, process: dead() }, 'pruning', { repo: web.dir, state: 'no go' });
  });
  web.git('rm', '--quiet', 'docs/plans/sowing.md');
  web.commit();
  await expect(blocks(page).locator('pre')).toHaveCount(3, { timeout: 10_000 });
  await copies(page, [`jorch repo add ${api.dir} --trunk <its branch>`, 'jorch abandon S2', 'jorch gate withdraw web:sowing']);
  // The words of the server stay a sentence, and a command that a sentence only names has no button.
  await expect(entry(page, 'Waiting for you', 'the repository api')).toContainText('You: put the branch back, or give another one with this command.');
  await expect(group(page, 'Waiting for you').locator('p.note code')).toHaveText('jorch status');
});

test('D1: on the page of a run, the command of its question', async ({ page, live }) => {
  await show(page, live, gateAsked, 'sessions/S2');
  await copies(page, ['jorch show S2']);
});

test('D1: on Ideas, the command without any repository, the one that captures, and the line that sets aside', async ({ page, live }) => {
  const repo = newRepo();
  repo.commit(T);
  await show(page, live, () => {}, 'ideas');
  await copies(page, ['jorch start <repository> --permission-mode <mode>']);
  repository(live.registry as never);
  live.registry.exec(`UPDATE repo SET path = '${repo.dir}'`);
  addSession(live.registry as never, 'S1', { type: 'orchestrator', repo: repo.dir });
  live.registry.exec("INSERT INTO lease (session) VALUES ('S1')");
  await expect(blocks(page).locator('pre')).toHaveText(['jorch idea "<title>"'], { timeout: 10_000 });
  await copies(page, ['jorch idea "<title>"']);
  repo.idea('pears', { title: 'Pears' });
  repo.idea('plums', { title: 'Plums' });
  repo.commit();
  addNotice(live.registry as never, 'S0', 'report', 'S1');
  await page.getByRole('checkbox', { name: 'To set aside: Pears' }).check({ timeout: 10_000 });
  await copies(page, ['jorch idea --drop pears']);
  // A line that has changed has not been copied.
  await page.getByRole('checkbox', { name: 'To set aside: Plums' }).check();
  await expect(blocks(page).locator('pre')).toHaveText(['jorch idea --drop pears plums']);
  await expect(copyButton(blocks(page))).toHaveAccessibleName('Copy jorch idea --drop pears plums');
  // At once: the word of the former line would leave by itself after a while.
  expect(await copyButton(blocks(page)).textContent()).toBe('Copy');
  expect(await said(blocks(page)).textContent()).toBe('');
});

test('D1: "Copied" is said for 3 seconds, counted from the last press, and a tap on the command selects it', async ({ page, live }) => {
  await page.clock.install();
  await show(page, live, gateAsked, 'sessions/S2');
  const block = blocks(page);
  await copyButton(block).click();
  await expect(copyButton(block)).toHaveText('Copied');
  await page.clock.runFor(2000);
  await copyButton(block).click();
  await expect(copyButton(block)).toHaveText('Copied');
  await page.clock.runFor(2000);
  expect(await copyButton(block).textContent()).toBe('Copied');
  // At 3.1 seconds after the last press: not waited for longer.
  await page.clock.runFor(1100);
  expect(await copyButton(block).textContent()).toBe('Copy');
  expect(await said(block).textContent()).toBe('');
  await page.evaluate(() => navigator.clipboard.writeText('nothing yet'));
  await block.locator('pre').click();
  expect(await selection(page)).toBe('jorch show S2');
  expect(await clipboard(page)).toBe('nothing yet');
});

for (const [browser, script] of [
  ['refuses', `navigator.clipboard.writeText = () => Promise.reject(new DOMException('made up', 'NotAllowedError'))`],
  ['has no clipboard', `Object.defineProperty(navigator, 'clipboard', { value: undefined })`],
]) {
  test(`D1: when the browser ${browser}, the page says "Not copied" and selects the command`, async ({ page, live }) => {
    await page.addInitScript(script);
    await show(page, live, mainRelieved);
    const block = blocks(page).last();
    await copyButton(block).click();
    // At once, and not once the browser is said not to answer.
    await expect(said(block)).toHaveText('Not copied: select the command', { timeout: 2000 });
    expect((await said(block).boundingBox())!.width, 'in sight').toBeGreaterThan(100);
    await expect(copyButton(block)).toHaveText('Copy');
    expect(await selection(page)).toBe('jorch close S1');
    await expect(said(blocks(page).first())).toHaveText('');
  });
}

test('D1: a browser that does not answer is not waited for longer than 3 seconds, and a late answer is told', async ({ page, live }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    navigator.clipboard.writeText = () => new Promise((done) => Object.assign(window, { done }));
  });
  await show(page, live, gateAsked, 'sessions/S2');
  const block = blocks(page);
  await copyButton(block).click();
  await page.clock.runFor(2000);
  expect(await said(block).textContent()).toBe('');
  await page.clock.runFor(1100);
  await expect(said(block)).toHaveText('Not copied: select the command');
  expect(await selection(page)).toBe('jorch show S2');
  await page.evaluate(() => (window as unknown as { done(): void }).done());
  await expect(copyButton(block)).toHaveText('Copied');
  await expect(said(block)).toHaveText('Copied');
});

test('D1: of two presses, only the answer to the second is told', async ({ page, live }) => {
  await page.addInitScript(() => {
    const asked: { done(): void; refuse(): void }[] = [];
    Object.assign(window, { asked });
    navigator.clipboard.writeText = () => new Promise((done, refuse) => asked.push({ done: () => done(), refuse: () => refuse(new Error('made up')) }));
  });
  await show(page, live, gateAsked, 'sessions/S2');
  const block = blocks(page);
  await copyButton(block).click();
  await copyButton(block).click();
  await page.evaluate(() => {
    const { asked } = window as unknown as { asked: { done(): void; refuse(): void }[] };
    asked[1].done();
    asked[0].refuse();
  });
  await expect(copyButton(block)).toHaveText('Copied');
  await page.waitForTimeout(500);
  expect(await said(block).textContent()).toBe('Copied');
  expect(await selection(page)).toBe('');
});

test('D1: a message takes from a button neither its focus nor its word "Copied", also when its entry moves', async ({ page, live }) => {
  // The word stays long enough for the messages: its 3 seconds are judged above.
  await page.addInitScript(() => {
    const later = window.setTimeout.bind(window);
    window.setTimeout = ((run: () => void, ms?: number) => later(run, ms === 3000 ? 60_000 : ms)) as typeof setTimeout;
  });
  await show(page, live, (registry) => {
    mainRelieved(registry);
    addSession(registry, 'S3', { name: 'OLD', type: 'orchestrator', state: 'relieved' });
  });
  const relieved = (address: string) => entry(page, 'Relieved', address).locator('jc-command').last();
  const titles = group(page, 'Relieved').getByRole('heading', { level: 3 });
  await expect(titles).toContainText(['S1 MAIN', 'S3 OLD']);
  // Each of the two in turn, since one of them alone is moved in the page when they change places.
  for (const [address, row, order] of [['S1', 100, ['S3', 'S1']], ['S1', 1, ['S1', 'S3']], ['S3', 100, ['S3', 'S1']], ['S3', 1, ['S3', 'S1']]] as const) {
    const button = copyButton(relieved(address));
    await button.click();
    await expect(button).toHaveText('Copied');
    await expect(button).toBeFocused();
    live.registry.exec(`UPDATE session SET rowid = ${row} WHERE address = '${row === 100 ? order[1] : order[0]}'`);
    await expect(titles).toContainText([...order]);
    await expect(button).toBeFocused();
    await expect(button).toHaveText('Copied');
  }
});

/** Every link to a session of the pages Sessions and Plans, in a title, in a sentence, and on two lines or more. */
function linked(registry: any) {
  orchestrator(registry);
  // Closed with open points: its title and its pill lead to it.
  addPlan(registry, 1, 'mulching', { state: 'done' });
  addSession(registry, 'S2', { name: 'MULCH', state: 'reported', harness_id: 'h' });
  addRun(registry, 'S2', 1);
  addReport(registry, 'S2', 'done', 'the far row is left');
  close(registry, 'S2', T);
  // Relieved: "Relieved by S4".
  addPlan(registry, 3, 'pruning');
  addSession(registry, 'S3', { name: 'PRUNE' });
  addRun(registry, 'S3', 3);
  addSession(registry, 'S4', { name: 'PRUNE' });
  registry.insert('handover', { outgoing: 'S3', outgoing_attempt: 0, incoming: 'S4', note: 'made up', deadline: 9e12, at: T });
  transfer(registry, 'S3', 'S4');
  run(registry, 5, { name: 'The long name of a run at work in the far row of the old orchard', process: dead() }, 'sowing', { state: 'no go' });
  run(registry, 6, { turn: 0 });
  addRequest(registry, 1, { sender: 'S6', addressee: 'S0' });
  addNotice(registry, 'H', 'request-overdue', 'Q1', { id: 101 });
  addGate(registry, 'S6', { plan: 6 });
}

const SESSION_LINKS = 'main a[href^="/sessions/"]';

/** The parts to touch of the links to a session that are too low, or covered by something, or over another link to one. */
async function untouchable(page: Page) {
  // From a key on, a focus has its ring.
  await page.keyboard.press('Tab');
  return page.evaluate((selector) => {
    const found: string[] = [];
    const all: { link: Element; box: DOMRect }[] = [];
    for (const link of document.querySelectorAll(selector)) {
      link.scrollIntoView({ block: 'center' });
      for (const box of link.getClientRects()) {
        const x = box.x + box.width / 2;
        if (box.height < 44) found.push(`${link.textContent}: ${box.height} high`);
        for (const y of [box.y + 1, box.y + box.height / 2, box.bottom - 1]) {
          if (document.elementFromPoint(x, y)?.closest('a') !== link) found.push(`${link.textContent}: covered at ${y - box.y}`);
        }
      }
      // Its ring at the focus is not cut by the card.
      (link as HTMLElement).focus();
      if (!link.matches(':focus-visible')) found.push(`${link.textContent}: no ring`);
      const { outlineOffset, outlineWidth } = getComputedStyle(link);
      const ring = Math.max(0, parseFloat(outlineOffset) + parseFloat(outlineWidth));
      const card = link.closest('li.panel')!.getBoundingClientRect();
      for (const box of link.getClientRects()) {
        if (box.top - ring < card.top || box.bottom + ring > card.bottom) found.push(`${link.textContent}: its ring is cut`);
      }
    }
    scrollTo(0, 0);
    for (const link of document.querySelectorAll(selector)) for (const box of link.getClientRects()) all.push({ link, box });
    for (const [i, one] of all.entries()) {
      for (const two of all.slice(i + 1)) {
        if (one.link !== two.link && one.box.left < two.box.right && two.box.left < one.box.right && one.box.top < two.box.bottom
          && two.box.top < one.box.bottom) found.push(`${one.link.textContent} is over ${two.link.textContent}`);
      }
    }
    return found;
  }, SESSION_LINKS);
}

/** The height that the places to touch give to each entry, beyond that of its text alone. */
async function grown(page: Page) {
  const heights = () => page.locator('#content li.panel').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height));
  const with_ = await heights();
  const bare = await page.addStyleTag({ content: `${SESSION_LINKS} { padding: 0 !important; margin: 0 !important }` });
  const without = await heights();
  await bare.evaluate((style) => style.parentNode!.removeChild(style));
  return with_.map((height, i) => height - without[i]);
}

for (const width of [360, 820, 1440]) {
  test(`D2: at ${width}, each link to a session is 44 pixels high to touch, over no other, and its entry at most 12 higher`, async ({ page, live }) => {
    await page.setViewportSize({ width, height: 900 });
    await show(page, live, linked);
    await expect(page.locator(SESSION_LINKS)).toHaveText(
      [/^S6 /, /^S5 /, /^S5 /, /^S4 /, /^S6 /, /^S3 /, 'S4', /^S2 /, /open points/], { timeout: 10_000 });
    expect(await untouchable(page)).toEqual([]);
    expect((await grown(page)).filter((one) => one > 12)).toEqual([]);
    await open(page, `${live.url}/plans`, 'dark');
    await page.locator('#content summary').first().click();
    await expect(page.locator(SESSION_LINKS)).toHaveCount(4);
    expect(await untouchable(page)).toEqual([]);
    expect((await grown(page)).filter((one) => one > 12)).toEqual([]);
  });
}

/** How far under the line of the connection a row of Plans is, in pixels: 16 once it is reached by its link. */
// In one call, from the row, which only Plans has: the line measured is never that of the page that the router takes away.
const under = (row: Locator) => () => row.evaluate((one) =>
  one.getBoundingClientRect().top - one.closest('jc-plans-page')!.querySelector('jc-connection')!.getBoundingClientRect().bottom);
const row = (page: Page, name: string) => page.locator('li[data-plan]').filter({ has: page.getByRole('heading', { name, exact: true }) });
const reachedRow = (page: Page, name: string) => expect.poll(async () => Math.abs(await under(row(page, name))() - 16)).toBeLessThanOrEqual(1);

/** Puts `link` in the middle of the window and follows it; Back then finds it where it was. */
async function thereAndBack(page: Page, link: Locator, there: () => Promise<void>) {
  await link.evaluate((one) => one.scrollIntoView({ block: 'center' }));
  const place = async () => [await page.evaluate(() => scrollY), Math.round((await link.boundingBox())!.y)];
  const [before, from] = [await place(), page.url()];
  expect(before[0], 'a place that is not the top').toBeGreaterThan(0);
  await link.click();
  await there();
  await page.goBack();
  await expect(page).toHaveURL(from);
  await expect.poll(place).toEqual(before);
  await page.waitForTimeout(500); // and it stays there
  expect(await place()).toEqual(before);
}

/** Many plans with a live run, so that pages are long: the row of `plan-N` is far down, and others are under it. */
function many(registry: any) {
  orchestrator(registry);
  for (let id = 10; id < 30; id += 1) run(registry, id, id < 13 ? {} : id < 16 ? { turn: 0 } : id < 19 ? { process: dead() } : {});
}

for (const width of [360, 820]) {
  test(`D3: at ${width}, the type of a gate leads to the concept page of the gates, and Back finds the place`, async ({ page, live }) => {
    await page.setViewportSize({ width, height: 700 });
    await show(page, live, (registry) => {
      many(registry);
      for (const id of [10, 11, 12]) addGate(registry, `S${id}`, { plan: id, subject: `row ${id}` });
    });
    await thereAndBack(page, entry(page, 'Waiting for you', 'S12 ').getByRole('link', { name: 'arbitration' }), async () => {
      await expect(page).toHaveURL(`${live.url}/concepts/gate`);
      await expect(page.getByRole('heading', { level: 1 })).toHaveText('Gate');
    });
  });

  test(`D3: at ${width}, the plan of Working, At rest and Stuck leads to its row on Plans, under the line, and Back finds the place`, async ({ page, live }) => {
    await page.setViewportSize({ width, height: 700 });
    await show(page, live, many);
    for (const [name, plan] of [['Working', 'plan-25'], ['At rest', 'plan-15'], ['Stuck', 'plan-17']]) {
      await thereAndBack(page, group(page, name).getByRole('link', { name: plan, exact: true }), async () => {
        await expect(page).toHaveURL(`${live.url}/plans`);
        await reachedRow(page, plan);
        await page.waitForTimeout(500);
        await reachedRow(page, plan);
      });
    }
  });

  test(`D3: at ${width}, the plan in the header of a run leads to its row, and Back finds the place`, async ({ page, live }) => {
    await page.setViewportSize({ width, height: 300 });
    await show(page, live, many, 'sessions/S25');
    await thereAndBack(page, page.locator('#content dd').getByRole('link', { name: 'plan-25' }), async () => {
      await expect(page).toHaveURL(`${live.url}/plans`);
      await reachedRow(page, 'plan-25');
    });
  });
}

test('D3: a finished plan is opened on the way, from a link and from the address, and Back to Plans finds the place of the reader', async ({ page, live }) => {
  await page.setViewportSize({ width: 820, height: 700 });
  await show(page, live, (registry) => {
    many(registry);
    for (let id = 40; id < 60; id += 1) addPlan(registry, id, `old-${id}`, { state: 'done' });
    addSession(registry, 'S50', { name: 'OLD' });
    registry.insert('run', { id: 50, plan: 50, session: 'S50', revision: 'a1b2c3', version: 'test', live: 0 });
    registry.insert('task', { run: 50, state: 'done', failures: 0, started_at: T });
  });
  const finished = page.locator('details.finished');
  const reached = async () => {
    await expect(finished).toHaveAttribute('open');
    await expect(page).toHaveURL(`${live.url}/plans`);
    await reachedRow(page, 'old-50');
  };
  const link = group(page, 'Working').getByRole('link', { name: 'old-50' });
  const address = `${live.url}${await link.getAttribute('href')}`;
  await link.click();
  await reached();
  // The reader goes elsewhere on Plans, then to a run and Back: to that place, and not to the row.
  const other = row(page, 'plan-12').getByRole('link');
  await thereAndBack(page, other, () => expect(page).toHaveURL(`${live.url}/sessions/S12`));
  // Opened directly, the rows come after the page.
  await page.goto('about:blank');
  await page.goto(address);
  await reached();
  // The row is reached once: the reader folds the list and goes up, and a message leaves both as they are.
  await finished.locator('summary').click();
  await page.evaluate(() => scrollTo(0, 0));
  live.registry.exec(`UPDATE plan SET name = 'plan-99' WHERE id = 29`);
  await expect(row(page, 'plan-99')).toHaveCount(1);
  await page.waitForTimeout(500);
  await expect(finished).not.toHaveAttribute('open');
  expect(await page.evaluate(() => scrollY)).toBe(0);
  // A row that is there no more: the page is shown, without the anchor.
  await page.goto('about:blank');
  await page.goto(`${live.url}/plans#gone`);
  await expect(page).toHaveURL(`${live.url}/plans`);
  await expect(row(page, 'plan-12')).toBeVisible();
});

/** The rows of the plans of one name in two repositories, and the sessions of them, before schema 6. */
test.describe('on schema 5', () => {
  test.use({ schema: 5 });

  test('D3: of two plans of one name, the row whose last run is the session, else no link; the only one of a name is linked', async ({ page, live }) => {
    await show(page, live, (registry) => {
      liveRun(registry);
      run(registry, 3, {}, 'pruning', { repo: '/made/up/pear' });
      // S4 ran the plan of S2 before it, and S5 that of S6: opened again, their runs are over.
      addPlan(registry, 6, 'mulching');
      for (const [address, id, plan] of [['S4', 4, 1], [ 'S5', 5, 6]] as const) {
        addSession(registry, address);
        registry.insert('run', { id, plan, session: address, revision: 'a1b2c3', version: 'test', live: 0 });
        registry.insert('task', { run: id, state: 'done', failures: 0, started_at: T });
      }
      // The last run of a plan is the one of the greatest number: that of S2, after that of S4.
      registry.exec("UPDATE run SET id = 100 WHERE session = 'S2'; UPDATE task SET run = 100 WHERE run = 2");
      addSession(registry, 'S6');
      addRun(registry, 'S6', 6);
    });
    const plan = (id: string) => entry(page, 'Working', new RegExp(`${id} RUN`));
    await expect(plan('S4')).toContainText('Plan: pruning, its run is over');
    await expect(plan('S4').locator('a[href^="/plans"]')).toHaveCount(0);
    await expect(plan('S5').getByRole('link', { name: 'mulching' })).toHaveCount(1);
    for (const [id, repo, name] of [['S2', REPO, 'pruning'], ['S3', '/made/up/pear', 'pruning'], ['S5', REPO, 'mulching']]) {
      await plan(id).getByRole('link', { name }).click();
      const reached = row(page, name).filter({ hasText: `Repository: ${repo}` });
      await expect.poll(under(reached)).toBeLessThanOrEqual(await page.evaluate(() => innerHeight) / 2);
      expect(await page.evaluate(() => location.hash)).toBe('');
      await page.goBack();
    }
  });
});

test('D3: with several repositories, the full name of a plan leads to the row of its own', async ({ page, live }) => {
  await page.setViewportSize({ width: 820, height: 420 });
  await show(page, live, (registry) => {
    orchestrator(registry);
    registry.exec(`UPDATE repo SET label = 'web'`);
    registry.insert('repo', { path: '/made/up/pear', trunk: 'dev', label: 'api' });
    run(registry, 2, {}, 'pruning');
    run(registry, 3, { repo: '/made/up/pear' }, 'pruning', { repo: '/made/up/pear' });
    for (let id = 4; id < 12; id += 1) run(registry, id, {}, `z-${id}`);
    // Its run on the plan of `web` is over, and that of S2 came after: the full name alone tells the row.
    addSession(registry, 'S20', { name: 'OLD' });
    registry.insert('run', { id: 1, plan: 2, session: 'S20', revision: 'a1b2c3', version: 'test', live: 0 });
    registry.insert('task', { run: 1, state: 'done', failures: 0, started_at: T });
  });
  for (const [id, name] of [['S3', 'api:pruning'], ['S2', 'web:pruning'], ['S20', 'web:pruning']]) {
    await entry(page, 'Working', new RegExp(`${id} (RUN|OLD)`)).getByRole('link', { name }).click();
    await reachedRow(page, name);
    await page.goBack();
  }
});

/** The focus is put on `from`; `change` moves or removes its entry. */
async function moved(from: Locator, change: () => void) {
  await from.focus();
  await from.evaluate((node) => Object.assign(window, { held: node }));
  change();
}

for (const [group_, change] of [['At rest', 'turn = 0'], ['Stuck', `process = '${dead()}'`]]) {
  test(`D3: the focus on the plan of a session follows its entry to ${group_}, and never goes to that of another`, async ({ page, live }) => {
    await show(page, live, (registry) => {
      orchestrator(registry);
      for (const id of [2, 3]) run(registry, id);
      // Another one is there before it, in the group where it goes.
      live.registry.exec(`UPDATE session SET ${change} WHERE address = 'S2'`);
    });
    const link = (name: string, id: number) => group(page, name).getByRole('link', { name: `plan-${id}` });
    await moved(link('Working', 3), () => live.registry.exec(`UPDATE session SET ${change} WHERE address = 'S3'`));
    await expect(link(group_, 3)).toBeFocused();
  });
}

test('D3: the focus on the type of a gate that is gone does not go to that of another gate', async ({ page, live }) => {
  await show(page, live, (registry) => {
    liveRun(registry);
    addGate(registry, 'S2', { plan: 1, subject: 'row' });
    addGate(registry, 'S2', { plan: 1, subject: 'tree' });
  });
  const links = group(page, 'Waiting for you').locator('a[href="/concepts/gate"]');
  await moved(links.nth(1), () => live.registry.exec(`UPDATE gate SET state = 'decided', answer = 'Whip', decided_at = ${T} WHERE id = 2`));
  await expect(links).toHaveCount(1);
  await expect(group(page, 'At rest').getByRole('heading', { level: 3, name: /^S2 / })).toBeFocused();
});

/** The three pages with their blocks and new links, on a registry that fills them; a plan and a session with a long word. */
function filled(repo: ReturnType<typeof makeRepo>) {
  return (registry: any) => {
    const long = 'graft'.repeat(30);
    handoverGivenUp(registry);
    registry.exec(`UPDATE plan SET name = '${long}' WHERE id = 1; UPDATE repo SET path = '${repo.dir}'; UPDATE session SET repo = '${repo.dir}';
      UPDATE plan SET repo = '${repo.dir}'`);
    addGate(registry, 'S2', { plan: 1 });
    addGate(registry, 'S1', { id: 52, ...CLOSURE, target: 'S0', subject: '', decision: 'ahead' });
    addPlan(registry, 3, 'mulching', { state: 'done', repo: repo.dir });
  };
}

const violations = async (page: Page) => (await new AxeBuilder({ page: page as never }).analyze()).violations
  .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);

/** The path of each page, and what it takes to show a block on it. */
const FILLED = ['sessions', 'sessions/S2', 'plans', 'ideas'];

/** Opens a page of `filled`, with a command refused where it has one, which shows the most. */
async function full(page: Page, live: Live, path: string, theme: Theme) {
  await open(page, `${live.url}/${path}`, theme);
  if (path === 'ideas') await page.getByRole('checkbox', { name: `To set aside: ${'pear'.repeat(30)}` }).check();
  if (path === 'plans') return;
  await copyButton(blocks(page).first()).click();
  await expect(said(blocks(page).first())).toHaveText('Not copied: select the command');
}

const refusing = (page: Page) => page.addInitScript(() => {
  navigator.clipboard.writeText = () => Promise.reject(new Error('made up'));
});

function ideas() {
  const repo = newRepo();
  repo.idea('pears', { title: 'pear'.repeat(30) });
  repo.commit();
  return repo;
}

for (const theme of THEMES) {
  for (const width of [360, 820]) {
    test(`D4: ${theme} at ${width}: axe finds nothing`, async ({ page, live }) => {
      await page.setViewportSize({ width, height: 900 });
      await refusing(page);
      empty(live.registry);
      filled(ideas())(live.registry);
      for (const path of FILLED) {
        await full(page, live, path, theme);
        expect(await violations(page), path).toEqual([]);
      }
    });
  }
}

test('D4: nothing is wider than the window from 260 to 1440 pixels', async ({ page, live }) => {
  await refusing(page);
  empty(live.registry);
  filled(ideas())(live.registry);
  for (const path of FILLED) {
    await page.setViewportSize({ width: 800, height: 900 });
    await full(page, live, path, 'dark');
    for (const width of [260, 280, 320, 360, 480, 600, 720, 768, 820, 1000, 1200, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      const beyond = await page.evaluate(() => {
        const found = [...document.querySelectorAll('#content jc-command')].filter((block) => {
          const right = (block.closest('li.panel, .dock, .panel') ?? document.querySelector('#content')!).getBoundingClientRect().right;
          return [...block.querySelectorAll('pre, button')].some((one) => one.getBoundingClientRect().right > right + .5);
        }).map((block) => block.textContent!.slice(0, 40));
        return document.documentElement.scrollWidth > innerWidth ? [`the page is ${document.documentElement.scrollWidth} wide`, ...found] : found;
      });
      expect(beyond, `${path} at ${width}`).toEqual([]);
    }
  }
});

const LONG_PLAN = 'the-old-pear-trees-of-the-far-orchard-grafted-again-in-spring';

/** Plan names and types of gates beside, above and under the other places to touch of their cards. */
function crowded(registry: any) {
  orchestrator(registry);
  // Waiting: the type beside a short name, on a second line under a longer one, and a go of the orchestrator, without a link.
  for (const [id, name] of [[10, 'A'], [11, 'ORCHARD-ROW-TWELVE'], [12, 'The long name of a run at work in the far row']] as const) {
    run(registry, id, { name });
    addGate(registry, `S${id}`, { plan: id, subject: `row ${id}` });
  }
  addGate(registry, 'S1', { type: 'go', plan: 10, subject: '' });
  // Stuck: the plan right under the title, under a button, and on two lines.
  run(registry, 20, { name: 'A', process: dead() }, LONG_PLAN);
  run(registry, 21, { name: 'B', process: dead() });
  run(registry, 22, { name: 'C', state: 'reported' });
  addReport(registry, 'S22', 'blocked', Array.from({ length: 14 }, (_, row) => `row ${row} is left`).join('\n'));
  // At work, at rest, with a plan that needs a new go, and with a run that is over.
  run(registry, 30, {}, `${LONG_PLAN}-and-again`);
  run(registry, 31, { turn: 0 });
  run(registry, 32, {}, 'plan-32', { state: 'no go' });
  addPlan(registry, 33, 'plan-33');
  addSession(registry, 'S33', { name: 'OVER', turn: 0 });
  addRun(registry, 'S33', 33, { live: 0 });
}

const PLAN_LINKS = 'main jc-plan-name a';

/**
 * What is wrong with the places to touch of `selector`: each line of one is 44 pixels high, nothing covers it, and it is over no
 * link, button nor summary of the page.
 */
async function places(page: Page, selector: string) {
  return page.evaluate((selector) => {
    const found: string[] = [];
    const targets = [...document.querySelectorAll(selector)];
    const name = (one: Element) => `${one.textContent!.trim()} (${one.closest('li.panel')?.getAttribute('data-entry') ?? 'no entry'})`;
    for (const one of targets) {
      one.scrollIntoView({ block: 'center' });
      for (const box of one.getClientRects()) {
        if (box.height < 44) found.push(`${name(one)}: ${box.height} high`);
        for (const y of [box.y + 1, box.y + box.height / 2, box.bottom - 1]) {
          if (document.elementFromPoint(box.x + box.width / 2, y)?.closest('a, button, summary') !== one) {
            found.push(`${name(one)}: covered at ${Math.round(y - box.y)}`);
          }
        }
      }
    }
    scrollTo(0, 0);
    const others = [...document.querySelectorAll('main :is(a, button, summary)')];
    for (const one of targets) {
      for (const two of others.filter((other) => other !== one)) {
        const over = [...one.getClientRects()].some((a) => [...two.getClientRects()].some((b) =>
          a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom));
        if (over) found.push(`${name(one)} is over ${name(two)}`);
      }
    }
    return found;
  }, selector);
}

/** How much higher each entry is than without what makes room for the places to touch of plans and types. */
async function taller(page: Page) {
  const heights = () => page.locator('#content .panel').evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height));
  const after = await heights();
  const bare = await page.addStyleTag({ content: `${PLAN_LINKS}, main a.type { padding: 0 !important; margin: 0 !important }
    main h3.ask { row-gap: .5rem !important } main p.below { margin-top: .35rem !important }` });
  const before = await heights();
  await bare.evaluate((style) => style.parentNode!.removeChild(style));
  return after.map((height, i) => height - before[i]);
}

for (const width of [360, 820]) {
  test(`at ${width}, on Sessions, plan names and types of gates are 44 pixels high to touch, over nothing, in entries at most 12 higher`, async ({ page, live }) => {
    await page.setViewportSize({ width, height: 900 });
    await show(page, live, crowded);
    await expect(page.locator('#content a.type')).toHaveCount(4, { timeout: 10_000 });
    await expect(page.locator(PLAN_LINKS)).toHaveCount(10);
    await expect(group(page, 'Stuck').getByRole('button', { name: 'Read all' })).toBeVisible();
    expect(await places(page, `${PLAN_LINKS}, main a.type`)).toEqual([]);
    expect((await taller(page)).filter((one) => one > 12)).toEqual([]);
  });

  test(`at ${width}, in the header of a run, the plan and each gate that waits are 44 pixels high to touch, over nothing`, async ({ page, live }) => {
    await page.setViewportSize({ width, height: 1180 });
    // The yes of the human is said, with its link, right above the plan: its gate has a number long enough to reach over it.
    live.registry.exec(`UPDATE task SET state = 'done'`);
    const work = realRun({ after: (one: () => void) => cleanups.push(one) }, live.registry);
    addGate(live.registry as never, 'S2', {
      id: 123456, type: 'acceptance', plan: 1, revision: work.revision, target: 'pruning', subject: work.head, state: 'decided',
      answer: 'Accept it', decision: 'accept', decided_at: T + 20,
    });
    addGate(live.registry as never, 'S2', { id: 7, plan: 1 });
    addGate(live.registry as never, 'S2', { id: 9, plan: 1, subject: 'row' });
    await open(page, `${live.url}/sessions/S2`, 'dark');
    const header = page.locator('#content .panel').first();
    await expect(header.getByRole('link', { name: 'G123456' })).toBeVisible();
    await expect(header.locator('jc-plan-name a')).toBeVisible();
    expect(await places(page, `${PLAN_LINKS}, main .waits a`)).toEqual([]);
    expect((await taller(page)).filter((one) => one > 12)).toEqual([]);
  });

  test(`at ${width}, the header of a run says which gates wait, under the line of the connection, and leads to them`, async ({ page, live }) => {
    await page.setViewportSize({ width, height: 1180 });
    await show(page, live, (registry) => {
      liveRun(registry);
      addGate(registry, 'S2', { id: 3, plan: 1, state: 'decided', answer: 'Whip', decided_at: T + 10 });
      addGate(registry, 'S2', { id: 7, plan: 1 });
      // Its answers cannot be read: it waits all the same.
      addGate(registry, 'S2', { id: 12, plan: 1, subject: 'row', options: 'made up' });
    }, 'sessions/S2');
    const line = page.locator('jc-connection + p');
    await expect(line).toHaveText('Waits for your answer: G7, G12', { useInnerText: true });
    const box = (await line.boundingBox())!;
    expect(box.y + box.height, 'in the first screen').toBeLessThanOrEqual(1180);
    expect(box.y).toBeLessThan((await page.locator('#content .panel').first().boundingBox())!.y);
    for (const gate of ['G7', 'G12']) {
      await page.evaluate(() => scrollTo(0, 0));
      await line.getByRole('link', { name: gate, exact: true }).click();
      await expect(page).toHaveURL(`${live.url}/sessions/S2#${gate}`);
      await expect(page.locator(`#content li[id="${gate}"]`)).toBeInViewport();
    }
    // Answered: the line follows the gate, and goes with the last one.
    live.registry.exec(`UPDATE gate SET state = 'decided', answer = 'Whip', decided_at = ${T + 30} WHERE id = 7`);
    await expect(line).toHaveText('Waits for your answer: G12', { useInnerText: true, timeout: 10_000 });
    live.registry.exec(`UPDATE gate SET state = 'decided', answer = 'Whip', decided_at = ${T + 30} WHERE id = 12`);
    await expect(page.locator('#content')).not.toContainText('Waits for your answer', { timeout: 10_000 });
  });
}

for (const [gate, write] of [
  ['no gate is asked', liveRun],
  ['its gate is decided', gateDecided],
  ['its gate has an answer that jorch has not judged', gateAnswered],
  ['its session is dead, and its gate cannot be answered', gateOfADeadSession],
] as const) {
  test(`the header of a run has no line of a question when ${gate}`, async ({ page, live }) => {
    await show(page, live, write, 'sessions/S2');
    await expect(page.locator('#content .panel').first()).toBeVisible();
    await expect(page.locator('#content')).not.toContainText('Waits for your answer');
  });
}

test('after a handover, the header says the gate of the session that has the run, and no former one', async ({ page, live }) => {
  await show(page, live, runRelieved, 'sessions/S4');
  // The gates of S2 and S3 are decided: that of S4 is the last one, and waits.
  const gate = await page.locator('#content li[id^="G"]').last().getAttribute('id');
  await expect(page.locator('jc-connection + p')).toHaveText(`Waits for your answer: ${gate}`, { useInnerText: true });
});
