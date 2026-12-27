// Judges of `/ideas`, on the server of the console with made-up registries and repositories: each name below says what it judges.
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import AxeBuilder from '@axe-core/playwright';
import { Locator, Page, expect } from '@playwright/test';
import { addSession, empty, makeRepo } from '../test/support/registry.mjs';
import { Live, test as base } from './support/live';
import { SIZES, THEMES, answersOf, connection, listen, open, twoUnchanged } from './support/site';

interface Repo {
  dir: string;
  git(...args: string[]): string;
  commit(at?: number): void;
  write(path: string, text: string): void;
  idea(name: string, of?: { title?: string; source?: string; state?: string; body?: string }): void;
}
const T = 1_700_000_000; // in seconds, as git takes it

const test = base.extend<{ repository: () => Repo }>({
  repository: async ({}, use) => {
    const cleanups: (() => void)[] = [];
    await use(() => makeRepo({ after: (one: () => void) => cleanups.push(one) }));
    cleanups.forEach((one) => one());
  },
});

/** A registry that knows the repositories `dirs`, with its orchestrator on the first one; then the page. */
async function show(page: Page, live: Live, dirs: string[], theme: 'dark' | 'light' = 'dark') {
  empty(live.registry);
  for (const path of dirs) live.registry.exec(`INSERT INTO repo (path, trunk) VALUES ('${path}', 'dev')`);
  if (dirs.length) orchestratorOn(live, 'S1', dirs[0]);
  await open(page, `${live.url}/ideas`, theme);
}
function orchestratorOn(live: Live, address: string, repo: string) {
  addSession(live.registry, address, { name: 'MAIN', type: 'orchestrator', repo });
  live.registry.exec(`INSERT INTO lease (session, state) VALUES ('${address}', 'closed')`);
}
/** A write in the registry: the next message comes at once, and the page reads the ideas again. */
let pokes = 0;
const poke = (live: Live) => live.registry.exec(`INSERT INTO event (at, actor, act) VALUES (${++pokes}, 'S1', 'poke')`);

const content = (page: Page) => page.locator('#content');
const groups = (page: Page) => content(page).locator('section');
const ideas = (page: Page) => content(page).locator('li[data-list="open"]');
const idea = (page: Page, title: string) => content(page).locator('li[data-idea]').filter({ has: page.getByRole('button', { name: title, exact: true }) });
const title = (page: Page, name: string) => page.getByRole('button', { name, exact: true });
const box = (page: Page, name: string) => page.getByRole('checkbox', { name: `To set aside: ${name}`, exact: true });
const line = (page: Page) => content(page).locator('pre');
const filter = (page: Page) => page.getByRole('searchbox', { name: 'Filter' });
const summary = (page: Page, word: string) => content(page).locator('summary').filter({ hasText: word });
const total = (page: Page) => content(page).getByText(/^Open ideas: /);

/** Three open ideas, one framed and one set aside, in one repository. */
function orchard(repo: Repo) {
  repo.idea('pears', { title: 'Poires en été', body: '\nKeep the ladder.\n\nAnd the basket.\n' });
  repo.commit(T);
  repo.idea('quinces', { title: 'Cook the quinces', source: 'session' });
  repo.commit(T + 100_000);
  repo.write('docs/ideas/loose.md', '<b>loose</b> <img src="x" onerror="alert(1)">\n');
  repo.idea('sloes', { title: 'Sloes', state: 'framed' });
  repo.idea('figs', { title: 'Figs', state: 'abandoned', body: 'Too cold.' });
  repo.commit(T + 200_000);
}

test('D4: the number, the ideas of the only repository, their facts and their texts, the folded lists', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  await expect(page).toHaveTitle('Ideas · jorch console');
  await expect(total(page)).toHaveText('Open ideas: 3');
  await expect(groups(page)).toHaveCount(1);
  await expect(content(page)).not.toContainText(repo.dir);
  await expect(ideas(page).locator('button')).toHaveText(['Poires en été', 'Cook the quinces', 'loose']);
  const day = (at: number) => new Date(at * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
  await expect(idea(page, 'Poires en été').locator('.facts > *')).toHaveText([day(T), 'by you']);
  await expect(idea(page, 'Cook the quinces').locator('.facts > *')).toHaveText([day(T + 100_000)]);
  await expect(idea(page, 'loose')).toContainText('jorch did not write this file in its form.');

  const text = idea(page, 'Poires en été').locator('.text');
  await expect(text).toHaveCount(0);
  await title(page, 'Poires en été').click();
  await expect(title(page, 'Poires en été')).toHaveAttribute('aria-expanded', 'true');
  expect(await text.innerText()).toBe('Keep the ladder.\n\nAnd the basket.');
  await title(page, 'Poires en été').click();
  await expect(text).toHaveCount(0);
  await title(page, 'Cook the quinces').click();
  await expect(idea(page, 'Cook the quinces')).toContainText('It has no text.');
  // HTML in a text stays text.
  await title(page, 'loose').click();
  await expect(idea(page, 'loose')).toContainText('<b>loose</b> <img src="x" onerror="alert(1)">');
  await expect(content(page).locator('b, img')).toHaveCount(0);

  await expect(content(page).locator('summary')).toHaveText(['Framed: 1', 'Set aside: 1']);
  await expect(title(page, 'Sloes')).toBeHidden();
  await expect(title(page, 'Figs')).toBeHidden();
  await summary(page, 'Set aside').click();
  await title(page, 'Figs').click();
  await expect(idea(page, 'Figs')).toContainText('Too cold.');
  await expect(content(page).locator('details input')).toHaveCount(0);
});

test('D4: the filter takes each word, in the title or else the name, whatever the case and the accents', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  await expect(content(page)).not.toContainText('shown by the filter');
  for (const [words, titles] of [
    ['ETE poir', ['Poires en été']], ['quin', ['Cook the quinces']], ['oos', ['loose']], ['poires quinces', []], ['pears', []],
  ] as const) {
    await filter(page).fill(words);
    await expect(ideas(page).locator('button')).toHaveText([...titles]);
    await expect(content(page)).toContainText(`Open ideas shown by the filter: ${titles.length}`);
    await expect(total(page)).toHaveText('Open ideas: 3');
    await expect(content(page).locator('summary')).toHaveText(['Framed: 1', 'Set aside: 1']);
  }
});

// Before schema 6, `jorch idea` acts on the repository of the last orchestrator alone.
test.describe('on schema 5', () => {
  test.use({ schema: 5 });

  test('D4: no idea, no repository, and unknown before any read', async ({ page, live, repository }) => {
    const [acts, other] = [repository(), repository()];
    acts.commit(T);
    other.commit(T);
    await show(page, live, [acts.dir, other.dir]);
    await expect(total(page)).toHaveText('Open ideas: 0');
    const of = (repo: Repo) => content(page).getByRole('region', { name: repo.dir, exact: true });
    await expect(of(acts).getByRole('heading', { level: 2 })).toHaveText(`${acts.dir}: 0 open`);
    await expect(of(acts).locator('p')).toHaveText(['No idea yet.']);
    await expect(of(acts).locator('pre')).toHaveText(['jorch idea "<title>"']);
    await expect(of(other).locator('p')).toHaveText(['No idea yet.']);
    await expect(of(other).locator('pre')).toHaveCount(0);
    live.registry.exec('DELETE FROM repo');
    await expect(content(page)).toContainText('No idea yet: jorch knows no repository. Start an orchestrator on one first, with '
      + 'this command.');
    await expect(content(page).locator('pre')).toHaveText(['jorch start <repository> --permission-mode <mode>']);
    await expect(total(page)).toHaveText('Open ideas: 0');

    await page.route('**/api/ideas', () => {});
    await page.reload();
    await expect(connection(page)).toContainText('Live');
    await expect(total(page)).toHaveText('Open ideas: unknown');
    await expect(content(page)).toContainText('Unknown: the ideas have not been read.');
    await expect(content(page)).not.toContainText('No idea yet');
  });
});

test('D4: a repository that cannot be read is told, and left out of the number', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir, '/made/up/nowhere']);
  const nowhere = content(page).getByRole('region', { name: '/made/up/nowhere' });
  await expect(nowhere).toContainText('What is wrong: git finds no branch dev that it can read in /made/up/nowhere.');
  await expect(nowhere).toContainText('Unknown: the ideas of this repository have not been read.');
  await expect(nowhere.getByRole('heading')).toHaveText('/made/up/nowhere: unknown open');
  await expect(total(page)).toHaveText('Open ideas: 3, without 1 repository that cannot be read');
  await expect(ideas(page)).toHaveCount(3);
  live.registry.exec(`DELETE FROM repo WHERE path = '${repo.dir}'`);
  await expect(total(page)).toHaveText('Open ideas: unknown');
});

test('D4: ideas read before stay when git or the registry cannot be read any more', async ({ page, live, repository }) => {
  const repo = repository();
  repo.commit(T);
  const other = repository();
  other.idea('figs', { title: 'Figs' });
  other.commit(T);
  await show(page, live, [repo.dir, other.dir]);
  await expect(title(page, 'Figs')).toBeVisible();
  repo.git('branch', '--move', 'main');
  other.git('branch', '--move', 'main');
  poke(live);
  await expect(total(page)).toHaveText('Open ideas: unknown');
  await expect(title(page, 'Figs')).toBeVisible();
  await expect(content(page).getByRole('region', { name: repo.dir })).toContainText('Unknown now: nothing was here at the last read.');
  live.registry.exec('UPDATE meta SET schema = schema + 1');
  await expect(content(page)).toContainText('The ideas cannot be read now: what follows is from an earlier read.');
  await expect(title(page, 'Figs')).toBeVisible();
});

test('D4: a server that does not answer the read is told, with what to do', async ({ page, live, repository }) => {
  await page.clock.install();
  await page.route('**/api/ideas', () => {});
  const repo = repository();
  repo.commit(T);
  await show(page, live, [repo.dir]);
  const words = 'The server does not answer the read of the ideas: close some other tabs of the console.';
  await expect(content(page)).not.toContainText(words);
  await page.clock.fastForward(11_000);
  await expect(content(page)).toContainText(words);
});

test('D3: a 304 takes "The server does not answer the read" away', async ({ page, live, repository }) => {
  await page.clock.install();
  let holding = false;
  let held = 0;
  await page.route('**/api/ideas', (route) => {
    if (!holding) return route.continue();
    held += 1;
  });
  const seen = answersOf(page, '/api/ideas');
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  await expect(title(page, 'Cook the quinces')).toBeVisible();
  const words = 'The server does not answer the read of the ideas: close some other tabs of the console.';
  holding = true;
  await expect.poll(() => held, { timeout: 10_000 }).toBeGreaterThan(0);
  await page.clock.fastForward(10_000);
  await expect(content(page)).toContainText(words, { timeout: 10_000 });
  const from = seen.length;
  holding = false;
  await expect.poll(() => seen.slice(from).some((one) => one.status === 304), { timeout: 20_000 }).toBe(true);
  // At one moment: a page that is disconnected for a while, as when its clock is moved on, does not say the words either.
  await expect.poll(() => page.evaluate((words) => document.querySelector('jc-connection [data-state-pill]')!.textContent!.includes('Live')
    && !document.querySelector('#content')!.textContent!.includes(words), words), { timeout: 10_000 }).toBe(true);
  expect(seen.slice(from).map((one) => one.status)).toEqual(seen.slice(from).map(() => 304));
});

test('D3: a reader who comes back to Ideas once the server has stopped reads that they cannot be read now', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  await expect(title(page, 'Cook the quinces')).toBeVisible();
  const go = (view: string) => page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: view }).click();
  await go('Sessions');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Sessions');
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  await go('Ideas');
  await expect(content(page)).toContainText('Unknown: the ideas cannot be read now.');
});

test('D4: a text that cannot be had is told, and asked for again at each message', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  let refused = 0;
  let refusing = true;
  await page.route('**/api/ideas/*', (route) => {
    if (!refusing) return route.continue();
    refused += 1;
    return route.fulfill({ status: 404, body: 'not found' });
  });
  await show(page, live, [repo.dir]);
  await title(page, 'Poires en été').click();
  await expect(idea(page, 'Poires en été')).toContainText('This text cannot be read now.');
  poke(live);
  await expect.poll(() => refused).toBeGreaterThan(1);
  refusing = false;
  poke(live);
  await expect(idea(page, 'Poires en été')).toContainText('Keep the ladder.');
});

test('D6: with nothing changed, the ideas are asked at each message and answered 304, and nothing moves; a change shows', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  const seen = answersOf(page, '/api/ideas');
  await listen(page);
  await show(page, live, [repo.dir]);
  await twoUnchanged(page, seen);
  repo.idea('plums', { title: 'Plums' });
  repo.commit(T + 300_000);
  poke(live);
  await expect(title(page, 'Plums')).toBeVisible();
});

test('D6: after a 503, the value of the ideas still shown is sent, and a 304 takes "cannot be read now" away', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  let failing = false;
  await page.route('**/api/ideas', (route) => (failing ? route.fulfill({ status: 503, json: { status: 'unreadable' } }) : route.continue()));
  const seen = answersOf(page, '/api/ideas');
  await show(page, live, [repo.dir]);
  await expect.poll(() => seen.some((one) => one.status === 304), { timeout: 10_000 }).toBe(true);
  const words = 'The ideas cannot be read now: what follows is from an earlier read.';
  failing = true;
  await expect(content(page)).toContainText(words, { timeout: 10_000 });
  const from = seen.length;
  failing = false;
  await expect(content(page)).not.toContainText(words, { timeout: 10_000 });
  await expect(title(page, 'Cook the quinces')).toBeVisible();
  expect(seen.slice(from).find((one) => one.status !== 503)).toMatchObject({ sent: seen[0].etag, status: 304 });
});

test('a text that is open is read again when its idea changes in git', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  await title(page, 'Poires en été').click();
  await expect(idea(page, 'Poires en été')).toContainText('Keep the ladder.');
  repo.idea('pears', { title: 'Poires en été', body: 'Take two baskets.' });
  repo.commit(T + 300_000);
  poke(live);
  await expect(idea(page, 'Poires en été')).toContainText('Take two baskets.');
  await expect(idea(page, 'Poires en été')).not.toContainText('Keep the ladder.');
});

test('a reader who leaves Ideas while a text is on its way causes no error in the console', async ({ page, live, repository }) => {
  const errors: string[] = [];
  page.on('console', (message) => message.type() === 'error' && errors.push(message.text()));
  page.on('pageerror', (error) => errors.push(error.message));
  let asked = 0;
  let answer = () => {};
  const held = new Promise<void>((resolve) => (answer = resolve));
  await page.route('**/api/ideas/*', async (route) => {
    asked += 1;
    await held;
    await route.continue();
  });
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  await title(page, 'Poires en été').click();
  await expect.poll(() => asked).toBe(1);
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Plans' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Plans');
  const response = page.waitForResponse('**/api/ideas/*');
  answer();
  await (await response).finished();
  await page.waitForTimeout(500); // for the page to take the text
  expect(errors).toEqual([]);
});

// Before schema 6, `jorch idea` acts on the repository of the last orchestrator alone.
test.describe('on schema 5', () => {
  test.use({ schema: 5 });

  test('D5: the line holds the names ticked in the order of the list, and a shell passes exactly these', async ({ page, live, repository, context }) => {
    const [repo, other] = [repository(), repository()];
    const names = ['-hyphen', 'a/b', 'cost $(touch pwned)', "it's", 'notes.md', 'two  spaces', 'with space'];
    for (const name of [...names, 'bell\u0007', 'no\u00a0break']) repo.idea(name, { title: `T ${names.indexOf(name)} ${name.charCodeAt(0)}` });
    repo.write('docs/ideas/loose.md', 'another form\n');
    // A name that is not UTF-8: the byte 0xe9 alone, in the form of jorch.
    writeFileSync(Buffer.concat([Buffer.from(join(repo.dir, 'docs/ideas/caf')), Buffer.from([0xe9]), Buffer.from('.md')]),
      '---\ntitle: Latin\nsource: human\nstate: open\n---\n');
    repo.commit(T);
    other.idea('elsewhere', { title: 'Elsewhere' });
    other.commit(T);
    await show(page, live, [repo.dir, other.dir]);
    const own = content(page).getByRole('region', { name: repo.dir });
    await expect(own.locator('li')).toHaveCount(names.length + 4);
    // No box: another form, a control character, a no-break space, which a copy of the page would turn into another one, and a
    // name that is not UTF-8.
    await expect(box(page, 'Latin')).toHaveCount(0);
    await expect(own.getByRole('checkbox')).toHaveCount(names.length);
    await expect(line(page)).toHaveCount(0);
    const boxes = await own.getByRole('checkbox').all();
    for (const one of boxes.reverse()) await one.check();
    await filter(page).fill('nothing has this');
    await expect(own.locator('li')).toHaveCount(0);

    const command = await line(page).innerText();
    const dir = mkdtempSync(join(tmpdir(), 'jorch-console-line-'));
    try {
      writeFileSync(join(dir, 'jorch'), `#!/bin/sh\nprintf '%s\\0' "$@" > '${dir}/args'\n`);
      chmodSync(join(dir, 'jorch'), 0o755);
      execFileSync('sh', ['-c', command], { cwd: dir, env: { PATH: `${dir}:${process.env['PATH']}` } });
      expect(readFileSync(join(dir, 'args'), 'utf8').split('\0').slice(0, -1)).toEqual(['idea', '--drop',
        'docs/ideas/-hyphen.md', 'a/b', 'cost $(touch pwned)', "it's", 'docs/ideas/notes.md.md', 'two  spaces', 'with space']);
      expect(() => readFileSync(join(dir, 'pwned'))).toThrow();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    // What a copy of the page gives, with its spaces.
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await line(page).click();
    await page.keyboard.press('Control+C');
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(command);

    // jorch acts on the other repository alone.
    await filter(page).fill('');
    const second = content(page).getByRole('region', { name: other.dir });
    await expect(second.getByRole('checkbox')).toHaveCount(0);
    await expect(second).toContainText(`jorch idea acts on ${repo.dir} alone: no idea of this repository can be ticked.`);
    await expect(own).not.toContainText('alone');
  });
});

/** Selects the words `words` of the page, in one text. */
const select = (page: Page, words: string) => page.evaluate((words) => {
  const walker = document.createTreeWalker(document.querySelector('#content')!, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const at = node.textContent!.indexOf(words);
    if (at >= 0) return document.getSelection()!.setBaseAndExtent(node, at, node, at + words.length);
  }
}, words);
const selected = (page: Page) => page.evaluate(() => document.getSelection()!.toString());

test('D6: an idea added or set aside shows at the next message, and takes nothing from the reader', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  await page.evaluate(() => Object.assign(window, { kept: true }));
  await box(page, 'Poires en été').check();
  await box(page, 'Cook the quinces').check();
  await title(page, 'Poires en été').click();
  await expect(idea(page, 'Poires en été')).toContainText('Keep the ladder.');
  await filter(page).fill('o');
  await select(page, 'the basket');
  await box(page, 'Cook the quinces').focus();

  repo.idea('older', { title: 'Older one' });
  repo.commit(T - 100_000);
  poke(live);
  await expect(ideas(page).locator('button')).toHaveText(['Older one', 'Poires en été', 'Cook the quinces', 'loose']);
  await expect(box(page, 'Cook the quinces')).toBeFocused();
  await expect(box(page, 'Cook the quinces')).toBeChecked();
  await expect(box(page, 'Older one')).not.toBeChecked();
  await expect(title(page, 'Poires en été')).toHaveAttribute('aria-expanded', 'true');
  expect(await selected(page)).toBe('the basket');
  await expect(filter(page)).toHaveValue('o');
  await expect(line(page)).toHaveText('jorch idea --drop pears quinces');

  repo.idea('quinces', { title: 'Cook the quinces', source: 'session', state: 'abandoned' });
  repo.commit(T + 300_000);
  poke(live);
  await expect(line(page)).toHaveText('jorch idea --drop pears');
  await expect(summary(page, 'Set aside')).toHaveText('Set aside: 2');
  await expect(summary(page, 'Set aside')).toBeFocused();
  expect(await selected(page)).toBe('the basket');
  // It is not ticked again when the box comes back.
  repo.idea('quinces', { title: 'Cook the quinces', source: 'session' });
  repo.commit(T + 400_000);
  poke(live);
  await expect(box(page, 'Cook the quinces')).not.toBeChecked();

  // An idea that goes for good leaves the focus to the filter.
  await title(page, 'Older one').focus();
  repo.git('rm', '--quiet', 'docs/ideas/older.md');
  repo.commit(T + 500_000);
  poke(live);
  await expect(title(page, 'Older one')).toHaveCount(0);
  await expect(filter(page)).toBeFocused();
  expect(await page.evaluate(() => 'kept' in window)).toBe(true);
});

test('D6: a selected text that has become shorter stops nothing', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await select(page, 'quinces');
  await box(page, 'Poires en été').focus();
  repo.idea('quinces', { title: 'Q', source: 'session' });
  repo.idea('pears', { title: 'Poires en été', state: 'abandoned' });
  repo.commit(T + 300_000);
  poke(live);
  await expect(title(page, 'Q')).toBeVisible();
  await expect(summary(page, 'Set aside')).toBeFocused();
  expect(errors).toEqual([]);
});

test('D6: entries that change place keep the focus and the selected text', async ({ page, live, repository }) => {
  const repo = repository();
  for (const [index, name] of ['apples', 'berries', 'cherries'].entries()) {
    repo.idea(name, { body: `text of ${name}` });
    repo.commit(T + index * 100_000);
  }
  await show(page, live, [repo.dir]);
  for (const name of ['apples', 'berries']) await title(page, name).click();
  await expect(idea(page, 'berries')).toContainText('text of berries');
  for (const [moved, order, held] of [
    ['apples', ['berries', 'cherries', 'apples'], 'apples'], ['berries', ['cherries', 'apples', 'berries'], 'apples'],
    ['cherries', ['apples', 'berries', 'cherries'], 'berries'],
  ] as const) {
    await title(page, held).focus();
    await select(page, `of ${held}`);
    // Removed and added again, in one move of the branch: it is now the newest.
    repo.git('switch', '--quiet', '--create', 'side');
    repo.git('rm', '--quiet', `docs/ideas/${moved}.md`);
    repo.commit();
    repo.idea(moved, { body: `text of ${moved}` });
    // Without a change in what `ls-tree` answers, the days would not be read again.
    repo.idea(`framed-after-${moved}`, { state: 'framed' });
    repo.commit();
    repo.git('switch', '--quiet', 'dev');
    repo.git('merge', '--quiet', '--ff-only', 'side');
    repo.git('branch', '--delete', 'side');
    poke(live);
    await expect(ideas(page).locator('button')).toHaveText([...order]);
    await expect(title(page, held)).toBeFocused();
    expect(await selected(page)).toBe(`of ${held}`);
  }
});

// Before schema 6, `jorch idea` acts on the repository of the last orchestrator alone.
test.describe('on schema 5', () => {
  test.use({ schema: 5 });

  test('D6: when the orchestrator of another repository is the last one, the boxes and the line of this one go', async ({ page, live, repository }) => {
    const [repo, other] = [repository(), repository()];
    orchard(repo);
    other.commit(T);
    await show(page, live, [repo.dir, other.dir]);
    await box(page, 'Poires en été').check();
    await box(page, 'Cook the quinces').focus();
    orchestratorOn(live, 'S2', other.dir);
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    // The group that jorch acts on now, without an idea, has the command that captures one.
    await expect(line(page)).toHaveText(['jorch idea "<title>"']);
    await expect(title(page, 'Cook the quinces')).toBeFocused();
    orchestratorOn(live, 'S3', repo.dir);
    await expect(box(page, 'Poires en été')).not.toBeChecked();
  });
});

for (const theme of THEMES) {
  for (const size of SIZES) {
    test(`${theme} at ${size.width}, everything opened: axe finds nothing and nothing scrolls sideways`, async ({ page, live, repository }) => {
      await page.setViewportSize(size);
      const [repo, other] = [repository(), repository()];
      orchard(repo);
      const long = 'graft'.repeat(40);
      repo.idea(long, { title: long, body: long });
      repo.commit(T + 300_000);
      other.commit(T);
      await show(page, live, [repo.dir, other.dir, `/made/up/${long}`], theme);
      await title(page, long).click();
      await box(page, long).check();
      for (const one of await content(page).locator('summary').all()) await one.click();
      await expect(idea(page, long).locator('.text')).toBeVisible();
      const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations
        .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
      expect(violations).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    });
  }
}

const dock = (page: Page) => content(page).getByRole('region', { name: 'Lines to copy' });
const announced = (page: Page) => content(page).getByRole('status').filter({ hasText: 'bottom of the window' });
const dockHeight = (page: Page) => page.evaluate(() => document.documentElement.style.getPropertyValue('--dock-h'));
const rect = (locator: Locator) => locator.evaluate((one) => {
  const { top, bottom, left, right, height, width } = one.getBoundingClientRect();
  return { top, bottom, left, right, height, width };
});
/** The distance from the bottom of `one` to the top of what is at the bottom of the window: negative when it is hidden. */
const above = async (page: Page, one: Locator) => (await rect(dock(page))).top - (await rect(one)).bottom;
/** `count` ideas, `Idea 00` and on, the oldest first. */
function many(repo: Repo, count: number, start = 'idea') {
  for (let index = 0; index < count; index++) {
    const two = `${index}`.padStart(2, '0');
    repo.idea(`${start}-${two}`, { title: `Idea ${two}` });
  }
  repo.commit(T);
}

for (const size of [{ width: 360, height: 740 }, { width: 820, height: 1180 }, { width: 1440, height: 900 }]) {
  test(`at ${size.width}, the line to copy is at the bottom of the window as soon as an idea is ticked, wherever the page is`, async ({ page, live, repository }) => {
    await page.setViewportSize(size);
    const repo = repository();
    many(repo, 16);
    await show(page, live, [repo.dir]);
    await expect(dock(page)).toHaveCount(0);
    expect(await dockHeight(page)).toBe('');
    await box(page, 'Idea 00').check();
    await expect(dock(page).locator('p')).toHaveText('To set aside 1 ticked idea, run this in a terminal, with jorch 0.2.0 or later:');
    await expect(line(page)).toHaveText('jorch idea --drop idea-00');
    await box(page, 'Idea 01').check();
    await expect(dock(page).locator('p')).toHaveText('To set aside 2 ticked ideas, run this in a terminal, with jorch 0.2.0 or later:');
    await expect(line(page)).toHaveText('jorch idea --drop idea-00 idea-01');
    for (const to of [0, 0.5, 1]) {
      await page.evaluate((to) => window.scrollTo(0, to * document.documentElement.scrollHeight), to);
      await expect(line(page)).toBeInViewport({ ratio: 1 });
      expect((await rect(dock(page))).bottom).toBe(size.height);
    }
    // The end of the page is above it.
    expect(await above(page, content(page).locator('li[data-idea]').last())).toBeGreaterThanOrEqual(0);
    // Those that the filter hides stay in the line.
    await filter(page).fill('nothing has this');
    await expect(line(page)).toHaveText('jorch idea --drop idea-00 idea-01');
    await filter(page).fill('');
    await box(page, 'Idea 00').uncheck();
    await box(page, 'Idea 01').uncheck();
    await expect(dock(page)).toHaveCount(0);
    await expect(line(page)).toHaveCount(0);
    await expect.poll(() => dockHeight(page)).toBe('');
  });
}

test('the property of the height goes with the page', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  await box(page, 'Poires en été').check();
  await expect.poll(() => dockHeight(page)).not.toBe('');
  await page.getByRole('navigation', { name: 'Views' }).getByRole('link', { name: 'Plans' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Plans');
  expect(await dockHeight(page)).toBe('');
  // The other pages keep no room at their foot.
  expect(await page.evaluate(() => getComputedStyle(document.documentElement).scrollPaddingBottom)).toBe('0px');
});

test('what has the focus is never under what is at the bottom: at a tick, with the keyboard, at a click and at an update', async ({ page, live, repository }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const repo = repository();
  many(repo, 16);
  await show(page, live, [repo.dir]);
  /** Scrolls so that the bottom of `one` is at the bottom of the window. */
  const atBottom = (one: Locator) => one.evaluate((one) => window.scrollBy(0, one.getBoundingClientRect().bottom - innerHeight));

  // The first tick brings the bar over the box that has been ticked.
  await atBottom(box(page, 'Idea 07'));
  await box(page, 'Idea 07').focus();
  await page.keyboard.press('Space');
  await expect(dock(page)).toBeVisible();
  await expect.poll(() => above(page, box(page, 'Idea 07'))).toBeGreaterThanOrEqual(0);

  // The keyboard goes down, one place after another.
  for (let step = 0; step < 8; step++) {
    await page.keyboard.press('Tab');
    expect(await above(page, page.locator(':focus'))).toBeGreaterThanOrEqual(0);
  }

  // A click on a title of which a part only is above the bar: the mouse of the page, which scrolls nothing before it.
  const clicked = title(page, 'Idea 14');
  await clicked.evaluate((one, to) => window.scrollBy(0, one.getBoundingClientRect().top - to), (await rect(dock(page))).top - 12);
  const at = await rect(clicked);
  expect(await above(page, clicked)).toBeLessThan(0);
  await page.mouse.click(at.left + 20, at.top + 4);
  await expect(clicked).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => above(page, clicked)).toBeGreaterThanOrEqual(-0.5);

  // An update makes the line longer, and so the bar higher, over what has the focus.
  await box(page, 'Idea 01').check();
  const held = title(page, 'Idea 10');
  await held.focus();
  await held.evaluate((one) => window.scrollBy(0, one.getBoundingClientRect().bottom - document.querySelector('[role="region"].dock')!.getBoundingClientRect().top));
  const before = (await rect(dock(page))).height;
  repo.idea(`idea-01-${'and-a-long-name-'.repeat(8)}`, { title: 'Idea 01' });
  repo.git('rm', '--quiet', 'docs/ideas/idea-01.md');
  repo.commit(T + 100);
  poke(live);
  // Another file, so another idea: the box of the new one makes the line long.
  await expect(line(page)).toHaveText('jorch idea --drop idea-07');
  await content(page).getByRole('checkbox', { name: 'To set aside: Idea 01' }).evaluate((one: HTMLInputElement) => one.click());
  await expect.poll(async () => (await rect(dock(page))).height).toBeGreaterThan(before);
  await expect(held).toBeFocused();
  await expect.poll(() => above(page, held)).toBeGreaterThanOrEqual(0);

  // And one that moves it down, under a bar that keeps its height, in a browser that does not keep the place by itself.
  await page.addStyleTag({ content: '* { overflow-anchor: none; }' });
  await held.evaluate((one) => window.scrollBy(0, one.getBoundingClientRect().bottom - document.querySelector('[role="region"].dock')!.getBoundingClientRect().top));
  repo.idea('older', { title: 'Older one' });
  repo.commit(T - 100_000);
  poke(live);
  await expect(title(page, 'Older one')).toHaveCount(1);
  await expect(held).toBeFocused();
  await expect.poll(() => above(page, held)).toBeGreaterThanOrEqual(-0.5); // a scroll is of whole pixels
});

for (const by of ['a click', 'Space', 'a click that gives no focus']) { // as in Safari
  test(`a first tick by ${by} on a box that the bottom of the window cuts leaves it above the bar`, async ({ page, live, repository }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    const repo = repository();
    many(repo, 16);
    await show(page, live, [repo.dir]);
    const held = box(page, 'Idea 07');
    const unfocused = by === 'a click that gives no focus';
    // Such a browser gives it to the nearest ancestor that can take it, which is around every page of the console.
    const around = page.locator('#content');
    if (unfocused) {
      await page.evaluate(() => document.addEventListener('mousedown', (event) => {
        event.preventDefault();
        document.getElementById('content')!.focus({ preventScroll: true });
      }, true));
    }
    // Where the focus is before the click: around the page, or still on another box or on the filter.
    for (const [below, from] of [[4, around], [12, box(page, 'Idea 00')], [18, filter(page)]] as const) {
      await (unfocused ? from : held).evaluate((one: HTMLElement) => one.focus({ preventScroll: true }));
      await held.evaluate((one, below) => window.scrollBy(0, one.getBoundingClientRect().bottom - innerHeight - below), below);
      await settle(page);
      await expect(unfocused ? from : held).toBeFocused();
      const { top, bottom, left } = await rect(held);
      expect(bottom, `${below}`).toBeGreaterThan(740);
      // The mouse of the page scrolls nothing before it, and Space neither.
      if (by === 'Space') await page.keyboard.press('Space');
      else await page.mouse.click(left + 12, top + 3);
      await expect(held).toBeChecked();
      await expect(dock(page)).toBeVisible();
      await expect.poll(() => above(page, held), `${below}`).toBeGreaterThanOrEqual(-0.5);
      await expect(held).toBeFocused();
      // No bar again, for the next tick to be a first one.
      await held.evaluate((one: HTMLInputElement) => one.click());
      await expect(dock(page)).toHaveCount(0);
    }
  });
}

/** One idea ticked, the page at its top, and the focus on a title that ends just above the bar: the height of the window is made for it. */
async function justAboveTheBar(page: Page, width: number, name: string) {
  await box(page, 'Idea 00').check();
  await expect(dock(page)).toBeVisible();
  await page.evaluate(() => window.scrollTo(0, 0));
  const held = title(page, name);
  const height = Math.ceil((await rect(held)).bottom + (await rect(dock(page))).height);
  await page.setViewportSize({ width, height });
  // The page has judged the new window: only the focus itself can tell it of what comes next.
  await settle(page);
  await held.evaluate((one: HTMLElement) => {
    (document.activeElement as HTMLElement).blur();
    one.focus({ preventScroll: true });
  });
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(await above(page, held)).toBeGreaterThanOrEqual(0);
  expect(await above(page, held)).toBeLessThan(2);
  return { held, height };
}

test('what has the focus stays above the bar when the line of the connection takes more rows', async ({ page, live, repository }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const repo = repository();
  many(repo, 16);
  await show(page, live, [repo.dir]);
  const { held } = await justAboveTheBar(page, 360, 'Idea 04');
  const before = (await rect(held)).top;
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  await expect.poll(() => page.evaluate(() => scrollY)).toBeGreaterThan(0);
  expect((await rect(held)).top + await page.evaluate(() => scrollY)).toBeGreaterThan(before); // it has been pushed down
  await expect(held).toBeFocused();
  await expect.poll(() => above(page, held)).toBeGreaterThanOrEqual(-0.5);
});

test('what has the focus stays above the bar when the page says that the ideas cannot be read', async ({ page, live, repository }) => {
  await page.setViewportSize({ width: 820, height: 900 });
  const repo = repository();
  many(repo, 16);
  let failing = false;
  await page.route('**/api/ideas', (route) => (failing ? route.fulfill({ status: 503, json: { status: 'unreadable' } }) : route.continue()));
  await show(page, live, [repo.dir]);
  const { held } = await justAboveTheBar(page, 820, 'Idea 07');
  failing = true;
  poke(live);
  await expect(content(page)).toContainText('The ideas cannot be read now: what follows is from an earlier read.');
  await expect(held).toBeFocused();
  await expect.poll(() => above(page, held)).toBeGreaterThanOrEqual(-0.5);
});

test('what has the focus stays above the bar when the window loses height', async ({ page, live, repository }) => {
  await page.setViewportSize({ width: 820, height: 1000 });
  const repo = repository();
  many(repo, 16);
  await show(page, live, [repo.dir]);
  const { held, height } = await justAboveTheBar(page, 820, 'Idea 07');
  await page.setViewportSize({ width: 820, height: height - 150 });
  await expect.poll(() => above(page, held)).toBeGreaterThanOrEqual(-0.5);
});

test('what the reader has put under the bar is left there: an update, the server and the window move nothing', async ({ page, live, repository }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const repo = repository();
  many(repo, 16);
  await show(page, live, [repo.dir]);
  await box(page, 'Idea 00').check();
  await expect(dock(page)).toBeVisible();
  const held = title(page, 'Idea 08');
  await held.focus();
  // A browser that keeps the place by itself would scroll here in the place of the page.
  await page.addStyleTag({ content: '* { overflow-anchor: none; }' });
  await held.evaluate((one) => window.scrollBy(0, one.getBoundingClientRect().top - document.querySelector('[role="region"].dock')!.getBoundingClientRect().top));
  const at = await page.evaluate(() => scrollY);
  expect(await above(page, held)).toBeLessThan(-40);
  /** Once the page has had the time to move. */
  const unmoved = async () => {
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 100)))));
    expect(await page.evaluate(() => scrollY)).toBe(at);
    await expect(held).toBeFocused();
  };
  repo.idea('older', { title: 'Older one' });
  repo.commit(T - 100_000);
  poke(live);
  await expect(title(page, 'Older one')).toHaveCount(1);
  await unmoved();
  await page.setViewportSize({ width: 360, height: 600 });
  await unmoved();
  await live.stop();
  await expect(connection(page)).toContainText('Disconnected');
  await unmoved();
});

/** Puts `height` more pixels above the list and says that the page has scrolled, before any observer can have come. */
const push = (page: Page, ...heights: number[]) => page.evaluate((heights) => {
  const first = document.querySelector<HTMLElement>('#content h1')!;
  for (const height of heights) {
    first.style.marginBottom = `${parseFloat(getComputedStyle(first).marginBottom) + height}px`;
    window.dispatchEvent(new Event('scroll'));
  }
}, heights);
/** Once the page has had the time to move. */
const settle = (page: Page) => page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(done, 100)))));
/** A browser that keeps the place by itself would scroll here in the place of the page. */
const noAnchoring = (page: Page) => page.addStyleTag({ content: '* { overflow-anchor: none; }' });
/** Scrolls so that the bottom of `one` is `under` pixels below the top of the bar. */
const toTheBar = (one: Locator, under = 0) => one.evaluate((one, under) =>
  window.scrollBy(0, one.getBoundingClientRect().bottom - document.querySelector('[role="region"].dock')!.getBoundingClientRect().top - under), under);

test('a scroll that comes before the observer has seen the bar leaves what has the focus above it', async ({ page, live, repository }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const repo = repository();
  many(repo, 16);
  await show(page, live, [repo.dir]);
  const held = box(page, 'Idea 07');
  await held.evaluate((one) => window.scrollBy(0, one.getBoundingClientRect().bottom - innerHeight));
  await held.focus();
  // As soon as the bar is in the page: before the observer, which comes with the next frame at the earliest.
  await page.evaluate(() => new MutationObserver((_, observer) => {
    if (!document.querySelector('.dock')) return;
    observer.disconnect();
    window.scrollBy(0, -3);
    window.dispatchEvent(new Event('scroll'));
  }).observe(document.querySelector('#content')!, { childList: true, subtree: true }));
  await page.keyboard.press('Space');
  await expect(dock(page)).toBeVisible();
  await settle(page);
  expect(await above(page, held)).toBeGreaterThanOrEqual(7); // with room for the outline of the focus
});

test('each change of the page keeps what has the focus above the bar, also two before the browser has scrolled', async ({ page, live, repository }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const repo = repository();
  many(repo, 16);
  await show(page, live, [repo.dir]);
  await box(page, 'Idea 00').check();
  await expect(dock(page)).toBeVisible();
  await noAnchoring(page);
  const held = title(page, 'Idea 08');
  await held.focus();
  await toTheBar(held);
  await settle(page);
  await push(page, 40, 40);
  await settle(page);
  expect(await above(page, held)).toBeGreaterThanOrEqual(-0.5);

  // And for what ends a part of a pixel under the bar, as after a scroll, which is of whole pixels.
  await held.evaluate((one: HTMLElement) => one.blur());
  await toTheBar(held);
  const off = -(await above(page, held));
  await push(page, .3 - off);
  expect(await above(page, held)).toBeLessThan(-0.2);
  expect(await above(page, held)).toBeGreaterThan(-0.45);
  await held.evaluate((one: HTMLElement) => one.focus({ preventScroll: true }));
  // A change under half a pixel is none, as two measures of the same place may differ by less.
  const at = await page.evaluate(() => scrollY);
  await push(page, .05);
  expect(await page.evaluate(() => scrollY)).toBe(at);
  await push(page, 40);
  await settle(page);
  expect(await above(page, held)).toBeGreaterThanOrEqual(-0.5);
});

test('an update that moves what has the focus down, in a page that keeps its height, keeps it above the bar', async ({ page, live, repository }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const repo = repository();
  many(repo, 16);
  await show(page, live, [repo.dir]);
  await box(page, 'Idea 00').check();
  await expect(dock(page)).toBeVisible();
  await noAnchoring(page);
  const held = title(page, 'Idea 08');
  await held.focus();
  await toTheBar(held);
  await settle(page);
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  repo.idea('older', { title: 'Older one' });
  repo.git('rm', '--quiet', 'docs/ideas/idea-15.md');
  repo.commit(T - 100_000);
  poke(live);
  await expect(title(page, 'Older one')).toHaveCount(1);
  await expect(title(page, 'Idea 15')).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(height);
  await expect(held).toBeFocused();
  await expect.poll(() => above(page, held)).toBeGreaterThanOrEqual(-0.5);
});

for (const [what, state, newPlace] of [
  ['is framed', 'framed', (page: Page) => summary(page, 'Framed')],
  ['goes to the end of the list', 'open', (page: Page) => title(page, 'Idea 03')],
] as const) {
  test(`when the idea that has the focus ${what}, far from here, the page does not jump to it`, async ({ page, live, repository }) => {
    await page.setViewportSize({ width: 820, height: 700 });
    const repo = repository();
    many(repo, 40);
    await show(page, live, [repo.dir]);
    await box(page, 'Idea 00').check();
    await expect(dock(page)).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await title(page, 'Idea 03').focus();
    expect(await above(page, title(page, 'Idea 03'))).toBeGreaterThanOrEqual(0);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    if (state === 'framed') repo.idea('idea-03', { title: 'Idea 03', state });
    else {
      // Removed and added again, in one move of the branch: it is now the newest.
      repo.git('switch', '--quiet', '--create', 'side');
      repo.git('rm', '--quiet', 'docs/ideas/idea-03.md');
      repo.commit();
      repo.idea('idea-03', { title: 'Idea 03' });
      repo.idea('framed-after', { state: 'framed' });
      repo.commit();
      repo.git('switch', '--quiet', 'dev');
      repo.git('merge', '--quiet', '--ff-only', 'side');
    }
    if (state === 'framed') repo.commit(T + 100);
    poke(live);
    await expect(newPlace(page)).toBeFocused();
    await expect.poll(async () => (await rect(newPlace(page))).top).toBeGreaterThan(700);
    await settle(page);
    expect(await page.evaluate(() => scrollY)).toBe(0);
    // Nor at a later change of the page.
    await live.stop();
    await expect(connection(page)).toContainText('Disconnected');
    await settle(page);
    expect(await page.evaluate(() => scrollY)).toBe(0);
  });
}

test('an update that takes the focus to a place under the bar moves nothing for a reader who had put it there', async ({ page, live, repository }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const repo = repository();
  many(repo, 16);
  await show(page, live, [repo.dir]);
  await box(page, 'Idea 00').check();
  await expect(dock(page)).toBeVisible();
  await noAnchoring(page);
  const held = title(page, 'Idea 15');
  await held.focus();
  await held.evaluate((one) => window.scrollBy(0, one.getBoundingClientRect().top - document.querySelector('[role="region"].dock')!.getBoundingClientRect().top - 10));
  await settle(page);
  const at = await page.evaluate(() => scrollY);
  repo.idea('idea-15', { title: 'Idea 15', state: 'framed' });
  repo.commit(T + 100);
  poke(live);
  await expect(summary(page, 'Framed')).toBeFocused();
  await settle(page);
  expect(await above(page, summary(page, 'Framed'))).toBeLessThan(0);
  expect((await rect(summary(page, 'Framed'))).top).toBeLessThan(640);
  expect(await page.evaluate(() => scrollY)).toBe(at);
});

test('an update that takes the focus to a place near, under the bar, brings it above', async ({ page, live, repository }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const repo = repository();
  many(repo, 16);
  await show(page, live, [repo.dir]);
  await box(page, 'Idea 00').check();
  await expect(dock(page)).toBeVisible();
  await noAnchoring(page);
  // The last but one: once it is framed, the last one takes its place, and the summary comes just under it.
  const held = title(page, 'Idea 14');
  await held.focus();
  await toTheBar(held);
  await settle(page);
  repo.idea('idea-14', { title: 'Idea 14', state: 'framed' });
  repo.commit(T + 100);
  poke(live);
  await expect(summary(page, 'Framed')).toBeFocused();
  await expect.poll(() => above(page, summary(page, 'Framed'))).toBeGreaterThanOrEqual(-0.5);
});

test('the page moves nothing for a focus put out of view, above it or under the bar, nor without a bar, nor at another click', async ({ page, live, repository }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const repo = repository();
  many(repo, 16);
  await show(page, live, [repo.dir]);
  await noAnchoring(page);
  const held = title(page, 'Idea 08');
  const at = () => page.evaluate(() => scrollY);
  // Without a bar, as before the bar: a change that takes it out of the window is not followed.
  await held.focus();
  await held.evaluate((one) => window.scrollBy(0, one.getBoundingClientRect().bottom - innerHeight));
  await settle(page);
  let before = await at();
  await push(page, 80);
  expect(await at()).toBe(before);

  await box(page, 'Idea 00').check();
  await expect(dock(page)).toBeVisible();
  // Above the window, then taken under the bar by one change.
  await held.focus();
  await held.evaluate((one) => window.scrollBy(0, one.getBoundingClientRect().bottom + 20));
  await settle(page);
  before = await at();
  await push(page, 640);
  expect((await rect(held)).top).toBeGreaterThan((await rect(dock(page))).top);
  expect(await at()).toBe(before);

  // The focus given by a script to what is under the bar, without a scroll.
  await box(page, 'Idea 00').evaluate((one: HTMLElement) => one.focus({ preventScroll: true }));
  await held.evaluate((one) => window.scrollTo(0, scrollY + one.getBoundingClientRect().bottom - innerHeight));
  await title(page, 'Idea 07').evaluate((one: HTMLElement) => one.focus({ preventScroll: true }));
  await settle(page);
  before = await at();
  await held.evaluate((one: HTMLElement) => one.focus({ preventScroll: true }));
  await settle(page);
  expect(await above(page, held)).toBeLessThan(0);
  expect(await at()).toBe(before);

  // A click on something else, as a screen reader makes one, while the focus is below the window.
  await page.evaluate(() => window.scrollTo(0, 0));
  await settle(page);
  expect((await rect(held)).top).toBeGreaterThan(640);
  await box(page, 'Idea 00').evaluate((one: HTMLInputElement) => one.parentElement!.click());
  await settle(page);
  expect(await at()).toBe(0);
});

test('the outline of a title that has the focus goes around its words, and does not cross the facts', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  await box(page, 'Cook the quinces').focus();
  await page.keyboard.press('Tab');
  const held = title(page, 'Cook the quinces');
  await expect(held).toBeFocused();
  await expect(held).toHaveCSS('outline-style', 'none');
  const words = held.locator('span');
  await expect(words).toHaveCSS('outline-style', 'solid');
  const reach = await words.evaluate((one) => parseFloat(getComputedStyle(one).outlineWidth) + parseFloat(getComputedStyle(one).outlineOffset));
  expect((await rect(words)).bottom + reach).toBeLessThanOrEqual((await rect(idea(page, 'Cook the quinces').locator('.facts'))).top + .5);
});

test('a touch on the facts of a folded card, or at its foot, opens it', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  const held = title(page, 'Poires en été');
  const card = idea(page, 'Poires en été');
  for (const width of [360, 820]) {
    await page.setViewportSize({ width, height: 800 });
    const day = await rect(card.locator('.facts span').first());
    const { left, bottom } = await rect(card);
    for (const [x, y] of [[day.left + day.width / 2, day.top + day.height / 2], [day.left + 2, day.bottom - 1], [left + 20, bottom - 3]]) { // inside the round corner
      await page.mouse.click(x, y);
      await expect(held).toHaveAttribute('aria-expanded', 'true');
      await held.click();
      await expect(held).toHaveAttribute('aria-expanded', 'false');
    }
  }
});

test('the first tick is announced once, and no update writes the announcement or a line that it does not change', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  const status = content(page).getByRole('status').last();
  await expect(status).toHaveText('');
  /** What is written from now on in the status and at the bottom. */
  const watch = () => page.evaluate(() => {
    const written: string[] = [];
    Object.assign(window, { written });
    const observer = new MutationObserver((records) => written.push(...records.map((record) => record.type)));
    for (const one of document.querySelectorAll('#content [role="status"]:not(jc-connection *), #content .dock')) {
      observer.observe(one, { subtree: true, childList: true, characterData: true, attributes: true });
    }
  });
  const written = () => page.evaluate(() => (window as unknown as { written: string[] }).written);

  await watch();
  await box(page, 'Poires en été').check();
  await expect(announced(page)).toHaveText('The line to copy is at the bottom of the window.');
  expect((await written()).length).toBe(1);
  // The line is no live region: it would be read again at each change.
  expect(await dock(page).evaluate((one) => one.closest('[aria-live], [role="status"], [role="alert"], [role="log"]'))).toBeNull();

  await watch();
  await box(page, 'Cook the quinces').check();
  await expect(line(page)).toHaveText('jorch idea --drop pears quinces');
  expect(await status.evaluate((one) => (window as unknown as { written: string[] }).written.length && one.textContent))
    .toBe('The line to copy is at the bottom of the window.');

  await watch();
  await select(page, 'drop pears');
  repo.idea('plums', { title: 'Plums' });
  repo.commit(T + 300_000);
  poke(live);
  await expect(title(page, 'Plums')).toBeVisible();
  expect(await written()).toEqual([]);
  expect(await selected(page)).toBe('drop pears');
});

test('the focus at the bottom stays there at an update, and goes to the filter when the bar goes', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  await box(page, 'Poires en été').check();
  await box(page, 'Cook the quinces').check();
  await dock(page).focus();
  // By the keyboard, which shows the outline: it is inside the bar, as outside the edges of the window would cut it.
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(dock(page)).toBeFocused();
  await expect(dock(page)).toHaveCSS('outline-style', 'solid');
  await expect(dock(page)).toHaveCSS('outline-offset', '-2px');
  repo.idea('pears', { title: 'Poires en été', state: 'abandoned' });
  repo.commit(T + 300_000);
  poke(live);
  await expect(line(page)).toHaveText('jorch idea --drop quinces');
  await expect(dock(page)).toBeFocused();
  repo.idea('quinces', { title: 'Cook the quinces', source: 'session', state: 'abandoned' });
  repo.commit(T + 400_000);
  poke(live);
  await expect(dock(page)).toHaveCount(0);
  await expect(filter(page)).toBeFocused();
});

test('several repositories have a line each with its short name, in 40 % of the height at most, which the keyboard scrolls', async ({ page, live, repository }) => {
  await page.setViewportSize({ width: 360, height: 600 });
  // The groups are in the order of the paths.
  const repos = [repository(), repository(), repository()].sort((a, b) => (a.dir < b.dir ? -1 : 1));
  const labels = ['web', 'api', 'orchardofthefarsideofthevalley'];
  repos.forEach((repo) => many(repo, 3, 'an-idea-with-a-rather-long-name'));
  empty(live.registry);
  live.registry.exec("INSERT INTO meta (id, schema, tool) SELECT 'meta', 6, 'test' WHERE NOT EXISTS (SELECT 1 FROM meta)");
  repos.forEach((repo, index) => live.registry.exec(
    `INSERT INTO repo (path, trunk, label, root) VALUES ('${repo.dir}', 'dev', '${labels[index]}', '${repo.git('rev-list', '--max-parents=0', 'dev')}')`));
  orchestratorOn(live, 'S1', repos[0].dir);
  await open(page, `${live.url}/ideas`, 'dark');
  await expect(content(page).getByRole('checkbox')).toHaveCount(9);
  for (const one of await content(page).getByRole('checkbox').all()) await one.check();
  await expect(dock(page).locator('p')).toHaveText(labels.map((label) => `To set aside 3 ticked ideas of ${label}, run this in a terminal, with jorch 0.2.0 or later:`));
  await expect(line(page)).toHaveText(labels.map((label) => new RegExp(`^jorch idea --drop --repo ${label} `)));
  const { height } = await rect(dock(page));
  expect(height).toBeLessThanOrEqual(0.4 * 600);
  expect(height).toBeGreaterThan(0.4 * 600 - 1);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
  await expect(line(page).last()).not.toBeInViewport();
  // The last place of the page before it is in the last group.
  await content(page).getByRole('checkbox').last().focus();
  await page.keyboard.press('Tab');
  await page.keyboard.press('Tab');
  await expect(dock(page)).toBeFocused();
  await page.keyboard.press('End');
  await expect(line(page).last()).toBeInViewport();
});

test('a title has a sign whose shape says whether it is open, a place to touch of 44 px to the edge of its card, and a text to select', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  for (const width of [360, 820]) {
    await page.setViewportSize({ width, height: 800 });
    for (const [name, card] of [['Cook the quinces', idea(page, 'Cook the quinces')], ['loose', idea(page, 'loose')]] as const) {
      const touch = await rect(title(page, name));
      expect(touch.height).toBeGreaterThanOrEqual(44);
      // Inside the border of the card.
      expect((await rect(card)).right - touch.right).toBeLessThanOrEqual(1);
      // The whole height answers, also over the facts.
      expect(await title(page, name).evaluate((button) => {
        button.scrollIntoView({ block: 'center' });
        const { left, top, height } = button.getBoundingClientRect();
        return [1, height / 2, height - 1].every((y) => button.contains(document.elementFromPoint(left + 30, top + y)));
      })).toBe(true);
    }
  }
  const sign = title(page, 'Cook the quinces').locator('svg');
  await expect(sign).toHaveAttribute('aria-hidden', 'true');
  const shape = () => sign.locator('path').getAttribute('d');
  const folded = await shape();
  await title(page, 'Cook the quinces').click();
  await expect(title(page, 'Cook the quinces')).toHaveAttribute('aria-expanded', 'true');
  expect(await shape()).not.toBe(folded);
  await title(page, 'Cook the quinces').click();
  await expect.poll(shape).toBe(folded);

  const words = await rect(title(page, 'Cook the quinces').locator('span'));
  await page.mouse.move(words.left + 1, words.top + words.height / 2);
  await page.mouse.down();
  await page.mouse.move(words.right - 1, words.top + words.height / 2, { steps: 5 });
  await page.mouse.up();
  expect(await selected(page)).toContain('the quinces');
});

test('the name of the file is on a card that is open, or in the place of a title, once', async ({ page, live, repository }) => {
  const repo = repository();
  orchard(repo);
  repo.write('docs/ideas/blank.md', '---\ntitle: \nsource: human\nstate: open\n---\n\nNo words above.\n');
  repo.write('docs/ideas/spaces.md', '---\ntitle:    \nsource: human\nstate: open\n---\n\nNothing but blanks above.\n');
  repo.commit(T + 300_000);
  await show(page, live, [repo.dir]);
  const times = async (card: Locator, name: string) => (await card.innerText()).split(name).length - 1;
  const quinces = idea(page, 'Cook the quinces');
  await expect(quinces.locator('code')).toHaveCount(0);
  await title(page, 'Cook the quinces').click();
  await expect(quinces.locator('.facts code')).toHaveText('quinces');
  await title(page, 'Cook the quinces').click();
  await expect(quinces.locator('code')).toHaveCount(0);
  expect(await times(idea(page, 'loose'), 'loose')).toBe(1);
  await title(page, 'loose').click();
  await expect(idea(page, 'loose').locator('.text')).toBeVisible();
  await expect(idea(page, 'loose').locator('.facts code')).toHaveCount(0);
  // A file in the form with an empty title: its name is in the place of the title.
  expect(await times(idea(page, 'blank'), 'blank')).toBe(1);
  await title(page, 'blank').click();
  await expect(idea(page, 'blank').locator('.text')).toHaveText('No words above.');
  expect(await times(idea(page, 'blank'), 'blank')).toBe(1);
  await expect(idea(page, 'blank')).not.toContainText('jorch did not write this file');
  // A title of spaces alone is none: the name is the title, and that of the box.
  await expect(box(page, 'spaces')).toHaveCount(1);
  expect(await times(idea(page, 'spaces'), 'spaces')).toBe(1);
  await filter(page).fill('spaces');
  await expect(ideas(page).locator('button')).toHaveText(['spaces']);
  await filter(page).fill('');
  await title(page, 'spaces').click();
  await expect(idea(page, 'spaces').locator('.text')).toHaveText('Nothing but blanks above.');
  expect(await times(idea(page, 'spaces'), 'spaces')).toBe(1);
  // The cards of the folded lists too, which have no box.
  await summary(page, 'Framed').click();
  await expect(idea(page, 'Sloes').locator('code')).toHaveCount(0);
  await title(page, 'Sloes').click();
  await expect(idea(page, 'Sloes').locator('.facts code')).toHaveText('sloes');
});

for (const [width, highest] of [[820, 64], [360, 84]] as const) {
  test(`at ${width}, a folded card with its title on one row is at most ${highest} px high`, async ({ page, live, repository }) => {
    await page.setViewportSize({ width, height: 900 });
    const repo = repository();
    orchard(repo);
    await show(page, live, [repo.dir]);
    await summary(page, 'Framed').click();
    for (const name of ['Poires en été', 'Cook the quinces', 'Sloes']) {
      // One row: the words are no higher than a line.
      expect((await rect(title(page, name).locator('span'))).height).toBeLessThan(30);
      const card = idea(page, name).filter({ has: page.locator('.facts') });
      expect((await rect(card)).height).toBeLessThanOrEqual(highest);
    }
  });
}

test('the filter is a panel with its label and a place to touch of 44 px, as wide as the page at 360, under the numbers', async ({ page, live, repository }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  const repo = repository();
  orchard(repo);
  await show(page, live, [repo.dir]);
  const panel = content(page).locator('label.panel');
  await expect(panel).toHaveText('Filter');
  expect((await rect(filter(page))).height).toBeGreaterThanOrEqual(44);
  const host = await rect(page.locator('jc-ideas-page'));
  expect((await rect(panel)).width).toBe(host.width);
  // The outline is inside the input, whose corners at the end of the panel are as round as it clips: nothing of it is cut.
  await filter(page).focus();
  await page.keyboard.press('Shift+Tab');
  await page.keyboard.press('Tab');
  await expect(filter(page)).toBeFocused();
  await expect(filter(page)).toHaveCSS('outline-style', 'solid');
  await expect(filter(page)).toHaveCSS('outline-offset', '-2px');
  const round = await panel.evaluate((one) => parseFloat(getComputedStyle(one).borderTopRightRadius));
  for (const corner of ['border-top-right-radius', 'border-bottom-right-radius']) {
    expect(await filter(page).evaluate((one, corner) => parseFloat(getComputedStyle(one).getPropertyValue(corner)), corner)).toBeGreaterThanOrEqual(round);
  }
  const before = await rect(panel);
  await filter(page).fill('quin');
  const shown = content(page).getByText('Open ideas shown by the filter: 1');
  expect((await rect(shown)).bottom).toBeLessThanOrEqual(before.top);
  expect((await rect(total(page))).bottom).toBeLessThanOrEqual(before.top);
  expect((await rect(panel)).top).toBe(before.top);
});

for (const theme of THEMES) {
  for (const width of [360, 820]) {
    test(`${theme} at ${width}, one idea open and two ticked: axe finds nothing`, async ({ page, live, repository }) => {
      await page.setViewportSize({ width, height: 800 });
      const repo = repository();
      orchard(repo);
      await show(page, live, [repo.dir], theme);
      await title(page, 'Poires en été').click();
      await expect(idea(page, 'Poires en été').locator('.text')).toBeVisible();
      await box(page, 'Poires en été').check();
      await box(page, 'Cook the quinces').check();
      await expect(dock(page)).toBeVisible();
      const violations = (await new AxeBuilder({ page: page as never }).analyze()).violations
        .map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target.join(' ')).join(', ')}`);
      expect(violations).toEqual([]);
    });
  }
}

test('nothing is wider than the window from 260 to 1440 px, with a long name in the line', async ({ page, live, repository }) => {
  const repo = repository();
  const long = 'graft'.repeat(40);
  repo.idea(long, { title: long });
  repo.commit(T);
  await show(page, live, [repo.dir]);
  await box(page, long).check();
  await title(page, long).click();
  for (const width of [260, 360, 820, 1440]) {
    await page.setViewportSize({ width, height: 700 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width}`).toBeLessThanOrEqual(width);
    // What scrolls or clips inside does not widen the page: each is looked at.
    expect(await content(page).locator('.dock, li.panel').evaluateAll((all) => all.filter((one) => one.scrollWidth > one.clientWidth).length), `${width}`).toBe(0);
  }
});
