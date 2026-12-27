// The ideas of the page Ideas: the three reads of git, on real repositories made here, and what the page works out from them.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { dropLine, hasBox, matches } from '../app/ideas/ideas.ts';
import { ideasReader } from '../server/ideas.mjs';
import { makeRepo, temporary } from './support/registry.mjs';

// Nothing of the git configuration of the machine counts, for the git of the console neither, which gets no `GIT_*`.
process.env.HOME = process.env.XDG_CONFIG_HOME = '/made/up/home';
const PATH = process.env.PATH;
const T = 1_700_000_000; // in seconds, as git takes it
const limit = { timeout: 60_000 };

const at = (seconds) => seconds * 1000;
const one = async (reader, repo, trunk = 'dev') => (await reader.read([{ path: repo.dir, trunk }]))[0];
const named = (answer) => answer.ideas.map((idea) => idea.name);
const revisionOf = (repo, name) => repo.git('rev-parse', `dev:docs/ideas/${name}.md`);
const objectOf = (repo, revision) => join(repo.dir, '.git/objects', revision.slice(0, 2), revision.slice(2));

/** A repository with the ideas `names`, one commit each, a minute apart. */
function repository(t, names = ['pears']) {
  const repo = makeRepo(t);
  names.forEach((name, index) => {
    repo.idea(name);
    repo.commit(T + 60 * index);
  });
  return repo;
}

/**
 * A `git` in the place of that of the machine, until the end of the test. `mode(command, what)` sets what the command does from
 * then on; `calls()` gives the commands made since the last look, with their repository; `asked()` what `cat-file` was asked.
 */
function fakeGit(t) {
  const dir = temporary(t);
  const log = join(dir, 'calls');
  writeFileSync(join(dir, 'git'), `#!/bin/sh
echo "$3 $2" >> ${log}
case "$(cat ${dir}/mode-$3 2>/dev/null)" in
  hang) exec sleep 20;;
  orphan) sleep 7; exit 0;;
  fail) exit 1;;
  die) kill -TERM $$;;
esac
PATH='${PATH}'
if [ "$3" = cat-file ]; then tee ${dir}/asked | git "$@"; else exec git "$@"; fi
`);
  chmodSync(join(dir, 'git'), 0o755);
  process.env.PATH = `${dir}:${PATH}`;
  t.after(() => (process.env.PATH = PATH));
  return {
    mode: (command, what) => (what ? writeFileSync(join(dir, `mode-${command}`), what) : rmSync(join(dir, `mode-${command}`), { force: true })),
    calls() {
      if (!existsSync(log)) return [];
      const lines = readFileSync(log, 'utf8').trim().split('\n');
      rmSync(log);
      return lines.map((line) => line.split(' ')[0]).sort();
    },
    asked: () => readFileSync(join(dir, 'asked'), 'utf8').trim().split('\n'),
  };
}

/** The clock of the server, moved ahead by hand. */
function clock(t) {
  const now = performance.now.bind(performance);
  let ahead = 0;
  t.mock.method(performance, 'now', () => now() + ahead);
  return (ms) => (ahead += ms);
}

const ALL = ['cat-file', 'log', 'ls-tree'];

test('D1: an idea of each source and state, a text that holds a state, and a file of another form', limit, async (t) => {
  const repo = makeRepo(t);
  repo.idea('human', { title: 'Prune by night', body: '\nThe moon helps.\nstate: abandoned\n' });
  repo.idea('session', { source: 'session', state: 'framed' });
  repo.idea('voice', { source: 'voice', state: 'abandoned' });
  repo.write('docs/ideas/loose.md', 'just a note\nstate: abandoned\n');
  repo.write('docs/ideas/dos.md', '---\r\ntitle: dos\r\nsource: human\r\nstate: abandoned\r\n---\r\n');
  repo.write('docs/ideas/open-ended.md', '---\ntitle: open-ended\nsource: human\nstate: open\nno fifth line');
  repo.write('docs/ideas/longer.md', '---\ntitle: longer\nsource: human\nstate: openly\n---\n');
  repo.commit(T);
  const reader = ideasReader();
  const answer = await one(reader, repo);
  assert.deepEqual([answer.problem, answer.days, answer.read], [null, null, true]);
  assert.deepEqual(answer.ideas.map((idea) => [idea.name, idea.title, idea.source, idea.state]), [
    ['dos', null, null, 'open'],
    ['human', 'Prune by night', 'human', 'open'],
    ['longer', null, null, 'open'],
    ['loose', null, null, 'open'],
    ['open-ended', 'open-ended', 'human', 'open'],
    ['session', 'session', 'session', 'framed'],
    ['voice', 'voice', 'voice', 'abandoned'],
  ]);
  assert.deepEqual(answer.ideas[1], {
    name: 'human', revision: revisionOf(repo, 'human'), title: 'Prune by night', source: 'human', state: 'open', at: at(T),
  });
  // What follows the five lines, or the whole file without them; no other revision of the repository has a text.
  const text = (name) => reader.text(revisionOf(repo, name));
  assert.equal(text('human'), '\nThe moon helps.\nstate: abandoned\n');
  assert.equal(text('session'), '');
  assert.equal(text('loose'), 'just a note\nstate: abandoned\n');
  assert.equal(text('open-ended'), '---\ntitle: open-ended\nsource: human\nstate: open\nno fifth line');
  assert.equal(reader.text(repo.git('rev-parse', 'dev')), null);
  assert.equal(reader.text(repo.git('rev-parse', 'dev:docs/ideas')), null);
  assert.equal(reader.text('constructor'), null);
});

test('a title left empty or of spaces is not the lack of one: such a file has a box, one of another form has none', limit, async (t) => {
  const repo = makeRepo(t);
  repo.idea('bare quince', { title: '' });
  repo.idea('blank-sloe', { title: '   ' });
  repo.idea('pears', { title: 'Poires en été' });
  repo.write('docs/ideas/loose-fig.md', 'just a note\n');
  repo.commit(T);
  const answer = await one(ideasReader(), repo);
  // Null for another form alone, of which the page says so; else a string, that trims to nothing when there is no word in it.
  assert.deepEqual(answer.ideas.map((idea) => [idea.name, idea.title === null ? null : idea.title.trim()]), [
    ['bare quince', ''], ['blank-sloe', ''], ['loose-fig', null], ['pears', 'Poires en été'],
  ]);
  // On the repository on which `jorch idea` acts.
  const boxed = answer.ideas.filter((idea) => hasBox(idea, { ...answer, acts: answer.path }));
  // The line says the names of the files, never the titles.
  assert.equal(dropLine(boxed.map((idea) => idea.name)), "jorch idea --drop 'bare quince' blank-sloe pears");
  // The filter looks in the name of a file that has an empty title or none, and in the title alone of one that has words.
  const kept = (filter) => named({ ideas: answer.ideas.filter((idea) => matches(idea, filter)) });
  assert.deepEqual(['quince', 'fig', 'ete poires', 'pears'].map(kept), [['bare quince'], ['loose-fig'], ['pears'], []]);
});

test('D1: the files of the folder and below, their names, and only those that end in .md', limit, async (t) => {
  const repo = makeRepo(t);
  repo.idea('below/deeper');
  repo.idea('a pêche', { title: 'Pêches', body: 'é'.repeat(3000) });
  repo.idea('zest');
  repo.write('docs/ideas/note.txt', 'no idea');
  repo.write('docs/ideas-old/elsewhere.md', 'no idea');
  repo.commit(T);
  // What a checkout has, and the branch has not, is no idea.
  repo.idea('uncommitted');
  repo.git('switch', '--quiet', '--create', 'side');
  repo.idea('of-another-branch');
  repo.commit(T);
  const reader = ideasReader();
  const answer = await one(reader, repo);
  assert.deepEqual(named(answer), ['a pêche', 'below/deeper', 'zest']);
  // The sizes of `cat-file` are in bytes: a text with accents cuts none of those that follow.
  assert.equal(reader.text(answer.ideas[0].revision), 'é'.repeat(3000));
  assert.equal(answer.ideas[2].title, 'zest');
});

test('D1: the day of an idea is that of its arrival on the trunk, under its name, and the oldest comes first', limit, async (t) => {
  const repo = makeRepo(t);
  repo.git('config', 'log.showRoot', 'false');
  repo.git('config', 'diff.renames', 'true');
  repo.idea('zz-first');
  repo.commit(T);
  repo.idea('old-name', { body: 'the same text, so that git sees a rename' });
  repo.idea('back');
  repo.commit(T + 100);
  repo.git('switch', '--quiet', '--create', 'side');
  repo.idea('merged');
  repo.commit(T + 200);
  repo.git('switch', '--quiet', 'dev');
  repo.git('mv', 'docs/ideas/old-name.md', 'docs/ideas/renamed.md');
  repo.git('rm', '--quiet', 'docs/ideas/back.md');
  repo.commit(T + 300);
  repo.idea('back');
  repo.commit(T + 400);
  execFileSync('git', ['-C', repo.dir, 'merge', '--quiet', '--no-ff', '--message=made up', 'side'], {
    env: {
      PATH, HOME: repo.dir, GIT_CONFIG_GLOBAL: '/dev/null', GIT_AUTHOR_NAME: 'Made Up', GIT_AUTHOR_EMAIL: 'made.up',
      GIT_COMMITTER_NAME: 'Made Up', GIT_COMMITTER_EMAIL: 'made.up', GIT_COMMITTER_DATE: `@${T + 500} +0000`,
    },
  });
  repo.idea('b-last');
  repo.idea('a-last');
  repo.commit(T + 600);
  const answer = await one(ideasReader(), repo);
  assert.deepEqual(answer.ideas.map((idea) => [idea.name, idea.at]), [
    ['zz-first', at(T)], ['renamed', at(T + 300)], ['back', at(T + 400)], ['merged', at(T + 500)],
    // The same time: in the order of `ls-tree`.
    ['a-last', at(T + 600)], ['b-last', at(T + 600)],
  ]);
});

test('D1: no folder gives no idea; no branch and no repository are told', limit, async (t) => {
  const repo = makeRepo(t);
  repo.commit(T);
  const reader = ideasReader();
  const none = { path: repo.dir, problem: null, days: null, read: true, ideas: [] };
  assert.deepEqual(await one(reader, repo), none);
  assert.deepEqual(await one(reader, repo, 'main'), {
    ...none, read: false, problem: `git finds no branch main that it can read in ${repo.dir}`,
  });
  const gone = join(temporary(t), 'gone');
  assert.equal((await one(reader, { dir: gone })).problem, `git finds no branch dev that it can read in ${gone}`);
  // Another trunk of the same repository is read afresh.
  repo.idea('pears');
  repo.git('switch', '--quiet', '--create', 'main');
  repo.commit(T);
  assert.deepEqual(named(await one(reader, repo, 'main')), ['pears']);
  assert.deepEqual(named(await one(reader, repo)), []);
  // Also when `ls-tree` answers the same on both: the days are those of its own line.
  repo.git('switch', '--quiet', '--orphan', 'other');
  repo.idea('pears');
  repo.commit(T + 500);
  assert.deepEqual([(await one(reader, repo, 'main')).ideas[0].at, (await one(reader, repo, 'other')).ideas[0].at], [at(T), at(T + 500)]);
});

test('D2: while ls-tree answers the same, nothing else is read, and a revision is read once', limit, async (t) => {
  const repo = repository(t);
  const git = fakeGit(t);
  const reader = ideasReader();
  await one(reader, repo);
  assert.deepEqual(git.calls(), ALL);
  // The head moves, the ideas do not.
  repo.commit(T + 30);
  assert.deepEqual(named(await one(reader, repo)), ['pears']);
  assert.deepEqual(git.calls(), ['ls-tree']);
  repo.idea('quinces');
  repo.commit(T + 60);
  assert.deepEqual(named(await one(reader, repo)), ['pears', 'quinces']);
  assert.deepEqual(git.calls(), ALL);
  assert.deepEqual(git.asked(), [revisionOf(repo, 'quinces')]);
  // Two requests at once read the repository once.
  repo.idea('sloes');
  repo.commit(T + 90);
  await Promise.all([one(reader, repo), one(reader, repo)]);
  assert.deepEqual(git.calls(), ALL);
});

test('D2: a git log that failed once gives the days at the next read, without a change in git', limit, async (t) => {
  const repo = repository(t);
  const git = fakeGit(t);
  const reader = ideasReader();
  git.mode('log', 'fail');
  const failed = await one(reader, repo);
  assert.deepEqual([failed.days, failed.problem, failed.read, failed.ideas.map((idea) => idea.at)], ['git fails', null, true, [null]]);
  git.mode('log');
  git.calls();
  const answer = await one(reader, repo);
  assert.deepEqual([answer.days, answer.ideas[0].at], [null, at(T)]);
  // The texts were read: only the days are asked for again.
  assert.deepEqual(git.calls(), ['log', 'ls-tree']);
  // The days read before stay, those of a new idea are unknown, and it comes last.
  repo.idea('apples');
  repo.commit(T + 60);
  git.mode('log', 'die');
  const later = await one(reader, repo);
  assert.equal(later.days, 'git cannot be run (SIGTERM)');
  assert.deepEqual(later.ideas.map((idea) => [idea.name, idea.at]), [['pears', at(T)], ['apples', null]]);
});

test('D2: cat-file that says missing, and ls-tree that fails, leave what was read, and are made again', limit, async (t) => {
  const repo = repository(t);
  const git = fakeGit(t);
  const reader = ideasReader();
  await one(reader, repo);
  repo.idea('quinces');
  repo.commit(T + 60);
  const revision = revisionOf(repo, 'quinces');
  renameSync(objectOf(repo, revision), `${objectOf(repo, revision)}.away`);
  const missing = await one(reader, repo);
  assert.deepEqual([missing.problem, missing.days, named(missing)], [`git cannot read the ideas in ${repo.dir}`, null, ['pears']]);
  renameSync(`${objectOf(repo, revision)}.away`, objectOf(repo, revision));
  git.calls();
  const answer = await one(reader, repo);
  assert.deepEqual([answer.problem, named(answer)], [null, ['pears', 'quinces']]);
  assert.deepEqual(git.calls(), ALL);
  git.mode('ls-tree', 'fail');
  const lost = await one(reader, repo);
  assert.deepEqual([lost.problem, lost.read, named(lost)], [`git finds no branch dev that it can read in ${repo.dir}`, true, ['pears', 'quinces']]);
  git.mode('ls-tree');
  git.calls();
  assert.equal((await one(reader, repo)).problem, null);
  // The answer of `ls-tree` is that of the last whole read: it is the only one.
  assert.deepEqual(git.calls(), ['ls-tree']);
  process.env.PATH = temporary(t);
  const without = await one(reader, repo);
  assert.deepEqual([without.problem, named(without)], ['git cannot be run (ENOENT)', ['pears', 'quinces']]);
});

test('D2: a git log without an answer is left alone for one minute, while the two other reads go on', limit, async (t) => {
  const repo = repository(t);
  const git = fakeGit(t);
  const later = clock(t);
  const reader = ideasReader();
  await one(reader, repo);
  repo.idea('quinces');
  repo.commit(T + 60);
  git.mode('log', 'hang');
  const given = await one(reader, repo);
  const days = 'git did not answer within 3 s: it is asked for them again in one minute';
  assert.deepEqual([given.problem, given.days, given.ideas.map((idea) => [idea.name, idea.at])], [null, days, [['pears', at(T)], ['quinces', null]]]);
  git.mode('log');
  repo.idea('sloes');
  repo.commit(T + 90);
  git.calls();
  later(59_000);
  const meanwhile = await one(reader, repo);
  assert.deepEqual([meanwhile.days, named(meanwhile)], [days, ['pears', 'quinces', 'sloes']]);
  assert.deepEqual(git.calls(), ['cat-file', 'ls-tree']);
  later(2000);
  const answer = await one(reader, repo);
  assert.deepEqual([answer.days, answer.ideas.map((idea) => idea.at)], [null, [at(T), at(T + 60), at(T + 90)]]);
  assert.deepEqual(git.calls(), ['log', 'ls-tree']);
});

for (const command of ['ls-tree', 'cat-file']) {
  test(`D2: ${command} without an answer is given up after 3 seconds, and git is left alone for one minute`, limit, async (t) => {
    const repo = repository(t);
    const git = fakeGit(t);
    const later = clock(t);
    const reader = ideasReader();
    await one(reader, repo);
    repo.idea('quinces');
    repo.commit(T + 60);
    // A process that holds its output open beyond its end: the limit is that of the server.
    git.mode(command, 'orphan');
    const from = performance.now();
    const given = await one(reader, repo);
    const took = performance.now() - from;
    assert.ok(took > 2900 && took < 6000, `${took} ms`);
    const problem = `git did not answer within 3 s in ${repo.dir}: it is not called there again for one minute`;
    assert.deepEqual([given.problem, given.days, named(given)], [problem, null, ['pears']]);
    git.mode(command);
    git.calls();
    later(59_000);
    assert.equal((await one(reader, repo)).problem, problem);
    assert.deepEqual(git.calls(), []);
    later(2000);
    assert.deepEqual(named(await one(reader, repo)), ['pears', 'quinces']);
  });
}

test('D2: four repositories where git does not answer give their answer as fast as one, as do two reads of one', limit, async (t) => {
  const git = fakeGit(t);
  const reader = ideasReader();
  const took = async (repos) => {
    const from = performance.now();
    const answers = await reader.read(repos);
    return [performance.now() - from, answers];
  };
  git.mode('ls-tree', 'hang');
  const [four, answers] = await took([1, 2, 3, 4].map((number) => ({ path: `/made/up/pear-${number}`, trunk: 'dev' })));
  assert.ok(four < 6000, `${four} ms`);
  assert.equal(answers.filter((answer) => answer.problem.startsWith('git did not answer')).length, 4);
  // `cat-file` and `log` are read side by side: three seconds, not six.
  git.mode('ls-tree');
  const repo = repository(t);
  git.mode('cat-file', 'hang');
  git.mode('log', 'hang');
  const [both] = await took([{ path: repo.dir, trunk: 'dev' }]);
  assert.ok(both < 5500, `${both} ms`);
});

test('D2: an answer that has come while the server was held is taken, not given up', limit, async (t) => {
  const repo = repository(t);
  const reader = ideasReader();
  const answer = one(reader, repo);
  // As `readPlans` does, for longer than the limit of a call.
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3500);
  assert.deepEqual([(await answer).problem, named(await answer)], [null, ['pears']]);
});

test('the text of an idea is given as long as the last read has this idea, and no longer', limit, async (t) => {
  const repo = repository(t, ['pears', 'quinces']);
  const reader = ideasReader();
  await one(reader, repo);
  const revision = revisionOf(repo, 'quinces');
  const text = reader.text(revision);
  assert.notEqual(text, null);
  // Another idea comes: what is still there keeps its text.
  repo.idea('sloes');
  repo.commit(T + 200);
  await one(reader, repo);
  assert.equal(reader.text(revision), text);
  repo.git('rm', '--quiet', 'docs/ideas/quinces.md');
  repo.commit(T + 300);
  assert.deepEqual(named(await one(reader, repo)), ['pears', 'sloes']);
  assert.equal(reader.text(revision), null);
});
