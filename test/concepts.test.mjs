// The copy of the concept pages, its addresses and the signs of the states; the three scripts, run as commands on a copy of
// this repository and on a repository that stands for jorch.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { MARKS } from '../app/concepts/marks.ts';
import { addressesOf, parse } from '../scripts/build-concepts.mjs';

const ROOT = join(import.meta.dirname, '..');
const COPY = join(ROOT, 'content/concepts');
const copy = Object.fromEntries(readdirSync(COPY).map((name) => [name, readFileSync(join(COPY, name), 'utf8')]));
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|CI_|CI$|JORCH_)/.test(name)));
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));

const states = parse(copy).concepts.flatMap((page) => page.sections.filter((section) => section.id === 'states')
  .flatMap((section) => section.entries.map((entry) => `${page.id}.${entry.id}`)));

test('every state has a mark, every mark a state', () => {
  assert.ok(states.length, 'no state read');
  assert.deepEqual(states.filter((state) => !MARKS[state]), [], 'states without a mark');
  assert.deepEqual(Object.keys(MARKS).filter((key) => !states.includes(key)), [], 'marks without a state');
});

test('two states of one concept never have the same sign, and no concept mixes signs that look alike', () => {
  const signs = new Map();
  for (const [key, [glyph]] of Object.entries(MARKS)) {
    const concept = key.split('.')[0];
    signs.set(concept, [...(signs.get(concept) ?? []), glyph]);
  }
  for (const [concept, glyphs] of signs) {
    assert.equal(new Set(glyphs).size, glyphs.length, `${concept}: ${glyphs.join(' ')}`);
    for (const alike of [['◐', '◔', '◷'], ['○', '⊘']]) {
      assert.ok(alike.filter((glyph) => glyphs.includes(glyph)).length <= 1, `${concept}: ${alike.join(' ')} look alike`);
    }
  }
});

/** A directory with what the scripts read and write, out of this repository. */
function workspace(t) {
  const dir = mkdtempSync(join(tmpdir(), 'jorch-console-concepts-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  cpSync(join(ROOT, 'content'), join(dir, 'content'), { recursive: true });
  mkdirSync(join(dir, 'app/concepts'), { recursive: true });
  return dir;
}

function run(script, dir, args = []) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(ROOT, 'scripts', script), ...args], { cwd: dir, env, encoding: 'utf8' });
  return { status, output: stdout + stderr };
}

/** A repository whose origin/main holds `files` under docs/concepts, as a checkout of jorch after a fetch. */
function jorch(t, files) {
  const dir = mkdtempSync(join(tmpdir(), 'jorch-source-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { env });
  git('init', '-q');
  const publish = (next) => {
    rmSync(join(dir, 'docs'), { recursive: true, force: true });
    for (const [name, content] of Object.entries(next)) {
      mkdirSync(dirname(join(dir, 'docs/concepts', name)), { recursive: true });
      writeFileSync(join(dir, 'docs/concepts', name), content);
    }
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'pages');
    git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  };
  publish(files);
  return { dir, publish };
}

test('build: the committed copy, its lock and its addresses agree', (t) => {
  const dir = workspace(t);
  const { status, output } = run('build-concepts.mjs', dir);
  assert.equal(status, 0, output);
  assert.ok(existsSync(join(dir, 'app/concepts/content.generated.ts')));
  assert.deepEqual(json(join(ROOT, 'content/addresses.json')), addressesOf(parse(copy)));
});

const tampered = [
  ['one character changed', (dir) => {
    const file = join(dir, 'content/concepts/gate.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace('closed question', 'closed questioN'));
  }, /content\/concepts\/gate\.md: differs from the lock/],
  ['a file too many', (dir) => writeFileSync(join(dir, 'content/concepts/extra.md'), '# Extra\n'), /extra\.md: not in the lock/],
  ['a file missing', (dir) => unlinkSync(join(dir, 'content/concepts/gate.md')), /gate\.md: missing/],
  ['an address without a page', (dir) => {
    const file = join(dir, 'content/addresses.json');
    writeFileSync(file, JSON.stringify([...json(file), '/concepts/gate#gone']));
  }, /published without a page: \/concepts\/gate#gone;/],
  ['an address taken off the list', (dir) => {
    const file = join(dir, 'content/addresses.json');
    writeFileSync(file, JSON.stringify(json(file).filter((address) => address !== '/concepts/gate#go')));
  }, /on a page but not listed: \/concepts\/gate#go$/m],
];
for (const [name, change, message] of tampered) {
  test(`build: ${name} fails`, (t) => {
    const dir = workspace(t);
    change(dir);
    const { status, output } = run('build-concepts.mjs', dir);
    assert.equal(status, 1, output);
    assert.match(output, message);
    assert.ok(!existsSync(join(dir, 'app/concepts/content.generated.ts')));
  });
}

// Each added at the end of gate.md, after an empty line: its line is `first`.
const first = copy['gate.md'].split('\n').length + 1;
const outside = [
  ['a table', '| a |\n|---|\n| b |', 'table', 0],
  ['an image', 'See ![x](x.png).', 'image', 0],
  ['HTML', 'A <b>word</b>.', 'html', 0],
  ['a rule', '---', 'hr', 0],
  ['a fenced block', '```\nx\n```', 'code', 0],
  ['a quote', '> x', 'blockquote', 0],
  ['italics, on its own line', 'One line\n*two*.', 'em', 1],
  ['a nested list', '- a\n  - b', 'a nested or composed list item', 0],
  ['a deeper heading', '#### `x`', 'this heading of level 4', 0],
  ['a heading of a state outside States', '### `x`', 'this heading of level 3', 0],
  ['a bare address', 'At https://example.com now.', 'this link form', 0],
  ['a link elsewhere', '[x](../other.md)', 'the link target', 0],
  ['another file of the root of jorch', '[x](../../CHANGELOG.md)', 'the link target', 0],
  ['a README that is not that of jorch', '[x](../README.md)', 'the link target', 0],
  ['an entity', 'a &amp; b', 'an HTML entity', 0],
];
for (const [name, added, reason, below] of outside) {
  test(`form: ${name} fails at its file and line`, () => {
    assert.throws(() => parse({ ...copy, 'gate.md': `${copy['gate.md']}\n${added}\n` }),
      (error) => error.message.startsWith(`content/concepts/gate.md:${first + below}: ${reason}`) || assert.fail(error.message));
  });
}

test('form: broken links and a page the README does not list fail', () => {
  for (const link of ['[x](absent.md)', '[x](session.md#absent)']) {
    assert.throws(() => parse({ ...copy, 'gate.md': `${copy['gate.md']}\n${link}\n` }), /gate\.md:\d+: broken link/);
  }
  assert.throws(() => parse({ ...copy, 'other.md': '# Other\n' }), /not listed: other/);
  assert.throws(() => parse({ ...copy, 'sub/other.md': '# Other\n' }), /sub\/other\.md:1: not a concept page/);
});

test('form: links between pages become routes, links to the other documents of jorch become text', () => {
  const { intro, concepts } = parse(copy);
  const links = JSON.stringify([intro, concepts]).match(/"to":"[^"]*"/g);
  assert.ok(links.includes('"to":"/concepts/session"'));
  assert.ok(links.every((link) => /^"to":"\/concepts\/[a-z-]+"$/.test(link)), links.join());
  const session = concepts.find((page) => page.id === 'session');
  assert.deepEqual(session.sections.at(-1).blocks, [{ p: [{ text: 'model.md, section Session' }] }]);
  const added = 'See [the README](../../README.md#what-it-refuses) and [the whole](../../README.md).';
  const [gate] = parse({ ...copy, 'gate.md': `${copy['gate.md']}\n${added}\n` }).concepts.filter((page) => page.id === 'gate');
  assert.deepEqual(gate.sections.at(-1).blocks.at(-1), { p: [{ text: 'See ' },
    { text: 'the README (README.md, section “what it refuses”)' }, { text: ' and ' }, { text: 'the whole (README.md)' }, { text: '.' }] });
});

const small = {
  'README.md': '# Small\n\n## The pages\n\n1. [One](one.md): first.\n',
  'one.md': '# One\n\nOne.\n\n## States\n\n### `on`\n\nOn.\n\n### `off`\n\nOff.\n',
};

test('sync: reads origin/main, not the working files, and writes the copy, the lock and the addresses', (t) => {
  const dir = workspace(t);
  unlinkSync(join(dir, 'content/addresses.json'));
  const source = jorch(t, small);
  appendFileSync(join(source.dir, 'docs/concepts/one.md'), '\nNot committed.\n');
  const { status, output } = run('sync-concepts.mjs', dir, ['--from', source.dir]);
  assert.equal(status, 0, output);
  assert.equal(readFileSync(join(dir, 'content/concepts/one.md'), 'utf8'), small['one.md']);
  assert.deepEqual(readdirSync(join(dir, 'content/concepts')).sort(), ['README.md', 'one.md']);
  const lock = json(join(dir, 'content/concepts.lock.json'));
  const head = execFileSync('git', ['-C', source.dir, 'rev-parse', 'HEAD'], { env, encoding: 'utf8' }).trim();
  assert.equal(lock.commit, head);
  assert.deepEqual(json(join(dir, 'content/addresses.json')), ['/concepts/one', '/concepts/one#off', '/concepts/one#on']);
  assert.equal(run('build-concepts.mjs', dir).status, 0, 'the copy, the lock and the addresses agree');
});

test('sync: refuses a published address that disappears, and writes nothing', (t) => {
  const dir = workspace(t);
  unlinkSync(join(dir, 'content/addresses.json'));
  const source = jorch(t, small);
  run('sync-concepts.mjs', dir, ['--from', source.dir]);
  const before = readFileSync(join(dir, 'content/concepts.lock.json'), 'utf8');
  source.publish({ ...small, 'one.md': small['one.md'].replace('### `off`\n\nOff.\n', '') });
  const { status, output } = run('sync-concepts.mjs', dir, ['--from', source.dir]);
  assert.equal(status, 1);
  assert.match(output, /would disappear, nothing is written: \/concepts\/one#off$/m);
  assert.equal(readFileSync(join(dir, 'content/concepts.lock.json'), 'utf8'), before);
  assert.equal(readFileSync(join(dir, 'content/concepts/one.md'), 'utf8'), small['one.md']);
});

test('drift: green with the current lock, red with an old one, another message when jorch cannot be read', (t) => {
  const dir = workspace(t);
  unlinkSync(join(dir, 'content/addresses.json'));
  const source = jorch(t, small);
  run('sync-concepts.mjs', dir, ['--from', source.dir]);
  const current = run('concepts-drift.mjs', dir, ['--from', source.dir]);
  assert.equal(current.status, 0);
  assert.match(current.output, /has no src\/, so the schema was not compared/);

  const { 'one.md': one, ...rest } = small;
  source.publish({ ...rest, 'README.md': `${small['README.md']}\nMore.\n`, 'two.md': one });
  const behind = run('concepts-drift.mjs', dir, ['--from', source.dir]);
  assert.equal(behind.status, 1);
  assert.match(behind.output, /differs from main of jorch .*; changed: README\.md; added: two\.md; removed: one\.md\./);

  for (const args of [['--from', join(source.dir, 'absent')], []]) {
    const unread = run('concepts-drift.mjs', dir, args);
    assert.equal(unread.status, 2);
    assert.match(unread.output, /cannot be read, so nothing was compared/);
    assert.doesNotMatch(unread.output, /differs/);
  }
});
