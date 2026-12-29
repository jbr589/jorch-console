// The level asked for a plan, from schema 6: what its go and its text ask, in Queue and on the page of its run. On true git
// repositories.
import assert from 'node:assert/strict';
import { chmodSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { levelInText } from '../server/level.mjs';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import { readRun } from '../server/run.mjs';
import * as made from './support/registry.mjs';

const { T, addGo, addPlan, close, follow, liveRun, makeRegistry, makeRepo, orchestrator, temporary } = made;

process.env.HOME = process.env.XDG_CONFIG_HOME = '/made/up/home'; // nothing of the git configuration of the machine counts
const PATH = process.env.PATH;

/** The text of a plan whose task has the lines `fields`; `done` goes in its definition of done, `prompt` in its prompt. */
const plan = (fields = '', { header = '', done = '- D1: it is done', prompt = 'Do it.' } = {}) => `---
status: ready
requires:
${header}---

# Pruning

## Definition of done

${done}

## Task

- role: implement
${fields}- scope: ["a"]

${prompt}
`;
const HEAVY = plan('- tier: heavy\n- effort: high\n');

function reader(t, { dir }) {
  const open = openRegistry({ dir });
  t.after(() => open.close());
  return open;
}

function value(result) {
  assert.equal(result.status, 'ok');
  return JSON.parse(JSON.stringify(result.value)); // as it goes out
}

const queued = (t, registry) => value(readOverview(reader(t, registry))).queue[0];
const page = (t, registry) => value(readRun(reader(t, registry), 'S2'));

/** The plan `pruning` in the queue, its text being `text`; `gos` are the rows of its gates, at its revision unless they say. */
function waiting(t, { text = plan(), gos = [], schema = 6 } = {}) {
  const registry = makeRegistry(t, { schema });
  orchestrator(registry);
  const repo = makeRepo(t);
  const revision = repo.plan('pruning', '', text);
  follow(registry, repo);
  addPlan(registry, 1, 'pruning', { repo: repo.dir, revision, state: 'queued', attempts: 0 });
  gos.forEach((go, index) => addGo(registry, 1, T + index, { id: index + 1, revision, ...go }));
  return { registry, repo, revision };
}

/** The live run of `pruning` in S2, the text of its plan being `text`, and the gos of its gates. */
function running(t, { text = plan(), gos = [], schema = 6 } = {}) {
  const registry = makeRegistry(t, { schema });
  liveRun(registry);
  const repo = makeRepo(t);
  const revision = repo.plan('pruning', '', text);
  follow(registry, repo);
  registry.exec(`UPDATE plan SET revision = '${revision}'; UPDATE run SET revision = '${revision}'`);
  gos.forEach((go, index) => addGo(registry, 1, T + index, { id: index + 1, revision, ...go }));
  return { registry, repo, revision };
}

/** A `git` that logs the name of each command before it runs that of the machine; the function returned gives them, then forgets. */
function counted(t) {
  const dir = temporary(t);
  const log = join(dir, 'log');
  writeFileSync(log, '');
  writeFileSync(join(dir, 'git'), `#!/bin/sh\necho "$3" >> ${log}\nPATH='${PATH}' exec git "$@"\n`);
  chmodSync(join(dir, 'git'), 0o755);
  process.env.PATH = `${dir}:${PATH}`;
  t.after(() => (process.env.PATH = PATH));
  return () => {
    const calls = readFileSync(log, 'utf8').split('\n').filter(Boolean).sort();
    writeFileSync(log, '');
    return calls;
  };
}

// D1: who asks.

const CASES = [
  ['the go alone', { gos: [{ tier: 'light', effort: 'low' }] }, 'tier light, effort low'],
  ['the text alone', { text: HEAVY, gos: [{}] }, 'tier heavy, effort high'],
  ['the tier by the go, the effort by the text', { text: plan('- effort: high\n'), gos: [{ tier: 'light' }] }, 'tier light, effort high'],
  ['the tier by the text, the effort by the go', { text: plan('- tier: heavy\n'), gos: [{ effort: 'low' }] }, 'tier heavy, effort low'],
  ['both parts by both: the go wins', { text: HEAVY, gos: [{ tier: 'light', effort: 'low' }] }, 'tier light, effort low'],
  ['a former go of another revision', { gos: [{ tier: 'light', effort: 'low', revision: 'a1b2c3' }] }, null],
  ['two gos, the last decided', { gos: [{ tier: 'light', decided_at: T + 20 }, { tier: 'heavy', decided_at: T + 10 }] }, 'tier light'],
  ['two gos decided at once, the last one', { gos: [{ tier: 'light', decided_at: T }, { tier: 'heavy', decided_at: T }] }, 'tier heavy'],
  ['the last go asks nothing: a former one does not', { gos: [{ tier: 'light' }, {}] }, null],
  ['a gate whose decision is not go', { gos: [{}, { tier: 'light', decision: null, answer: 'Not now' }] }, null],
  ['a later gate that is not a go, whatever its decision', { gos: [{}, { tier: 'light', type: 'arbitration' }] }, null],
  ['a part by the go alone', { gos: [{ effort: 'max' }] }, 'effort max'],
  ['nobody', { gos: [{}] }, null],
];

test('D1: in Queue, the level is what the go asks, else the text, else nothing', (t) => {
  for (const [name, options, level] of CASES) assert.equal(queued(t, waiting(t, options).registry).level, level, name);
});

// D2: the fields of the task alone.

test('D2: a tier counts among the fields of the task only, with LF as with CRLF', () => {
  const nothing = { tier: null, effort: null };
  const elsewhere = [
    plan('', { prompt: '- tier: heavy\n- effort: high' }),
    plan('', { prompt: 'Do it.\n\n## Notes\n\n- tier: heavy' }),
    plan('', { done: '- tier: heavy\n- effort: high' }),
    plan('', { header: '- tier: heavy\n' }),
    plan('', { header: '## Task\n- tier: heavy\n' }),
    '---\nrequires:\n---\n\n# No task\n\n- tier: heavy\n',
  ];
  for (const ending of ['\n', '\r\n']) {
    const read = (text) => levelInText(text.replaceAll('\n', ending));
    for (const text of elsewhere) assert.deepEqual(read(text), nothing, JSON.stringify(text));
    // The empty line after the heading ends nothing, nor two of them, and a field goes on over indented lines.
    assert.deepEqual(read(HEAVY), { tier: 'heavy', effort: 'high' });
    assert.deepEqual(read(HEAVY.replace('## Task\n\n', '## Task\n')), { tier: 'heavy', effort: 'high' });
    assert.deepEqual(read(HEAVY.replace('## Task\n\n', '## Task\n\n\n')), { tier: 'heavy', effort: 'high' });
    assert.deepEqual(read(plan('- tier: the very\n  heavy one\n')), { tier: 'the very heavy one', effort: null });
  }
});

// D3: a text that is not read, and no call more.

test('D3: a plan whose file has changed, or that git does not read, has what its go asks, and no word for the rest', (t) => {
  const changed = waiting(t, { text: HEAVY, gos: [{ effort: 'low' }] });
  changed.repo.plan('pruning', '', `${HEAVY}more\n`);
  assert.deepEqual([queued(t, changed.registry).wait, queued(t, changed.registry).level], ['changed', 'effort low']);

  const gone = waiting(t, { text: HEAVY, gos: [{ effort: 'low' }] });
  renameSync(gone.repo.dir, `${gone.repo.dir}.away`);
  t.after(() => renameSync(`${gone.repo.dir}.away`, gone.repo.dir));
  assert.equal(queued(t, gone.registry).level, 'effort low');
  gone.registry.exec('UPDATE gate SET effort = NULL');
  assert.equal(queued(t, gone.registry).level, null);
});

test('D3: the level adds no call of git to those of Queue', (t) => {
  const { registry } = waiting(t, { text: HEAVY, gos: [{}] });
  const calls = counted(t);
  // The three that tell what the repository lacks, the revision of the file on the trunk, and its text once.
  assert.equal(queued(t, registry).level, 'tier heavy, effort high');
  assert.deepEqual(calls(), ['cat-file', 'rev-parse', 'rev-parse', 'rev-parse', 'rev-parse']);
  assert.equal(queued(t, registry).level, 'tier heavy, effort high');
  assert.deepEqual(calls(), ['rev-parse', 'rev-parse', 'rev-parse', 'rev-parse']);
});

test('D3: a plan in the queue whose text is read and has no line `requires` has the level that this text asks', (t) => {
  const { registry } = waiting(t, { text: HEAVY.replace('requires:\n', ''), gos: [{}] });
  const { wait, level } = queued(t, registry);
  assert.deepEqual([wait, level], ['unreadable', 'tier heavy, effort high']);
});

// D4: the page of a run.

test('D4: a live run has the level of its next start, so without any go once the plan is `no go`', (t) => {
  const { registry } = running(t, { text: plan('- effort: high\n'), gos: [{ tier: 'light', effort: 'low' }] });
  assert.equal(page(t, registry).level, 'tier light, effort low');
  // A go given while the run lives counts, whenever it is.
  addGo(registry, 1, T + 100, { revision: page(t, registry).revision, tier: 'heavy' });
  assert.equal(page(t, registry).level, 'tier heavy, effort high');
  registry.exec("UPDATE plan SET state = 'no go'");
  assert.equal(page(t, registry).level, 'effort high');
});

test('D4: a run that is over has the last go until its session closed, whatever became of the plan', (t) => {
  const { registry, revision } = running(t, { gos: [{ tier: 'light' }] });
  close(registry, 'S2', T + 50);
  // Not before the closure: decided at the same time.
  addGo(registry, 1, T + 50, { revision, tier: 'heavy' });
  addGo(registry, 1, T + 100, { revision, tier: 'heavy' });
  registry.exec("UPDATE plan SET state = 'no go'");
  assert.deepEqual([page(t, registry).live, page(t, registry).level], [false, 'tier light']);
});

test('D4: a run that is over in a session that is not closed has the last go', (t) => {
  const { registry, revision } = running(t, { gos: [{ tier: 'light' }] });
  addGo(registry, 1, T + 100, { revision, tier: 'heavy' });
  registry.exec("UPDATE run SET live = 0; UPDATE plan SET state = 'no go'");
  assert.deepEqual([page(t, registry).live, page(t, registry).closedAt, page(t, registry).level], [false, null, 'tier heavy']);
});

test('D4: the go and the text are those of the revision of the run, also once the plan has another one', (t) => {
  const { registry, repo } = running(t, { text: plan('- effort: high\n'), gos: [{ tier: 'light' }] });
  const next = repo.plan('pruning', '', plan('- effort: low\n'));
  registry.exec(`UPDATE plan SET revision = '${next}'`);
  addGo(registry, 1, T + 100, { revision: next, tier: 'heavy' });
  assert.equal(page(t, registry).level, 'tier light, effort high');
});

test('D4: git reads the text of the revision of the run once, whatever the number of reads', (t) => {
  const { registry, repo } = running(t, { text: HEAVY });
  // The plan has another text on the trunk since: the run keeps its own.
  repo.plan('pruning', '', plan('- tier: light\n'));
  const calls = counted(t);
  for (const _ of [1, 2, 3]) assert.equal(page(t, registry).level, 'tier heavy, effort high');
  assert.deepEqual(calls(), ['cat-file']);
});

test('D4: a text already read is said also while git is not called in its repository', (t) => {
  const { registry, repo } = running(t, { text: HEAVY });
  const other = repo.plan('mulching', '', plan());
  addPlan(registry, 2, 'mulching', { repo: repo.dir, revision: other, state: 'queued', attempts: 0 });
  assert.equal(page(t, registry).level, 'tier heavy, effort high');
  // A `git` of which `rev-parse` does not answer: Queue gives the call up, and leaves the repository alone for one minute.
  const dir = temporary(t);
  writeFileSync(join(dir, 'git'), `#!/bin/sh\n[ "$3" = rev-parse ] && exec sleep 10\nPATH='${PATH}' exec git "$@"\n`);
  chmodSync(join(dir, 'git'), 0o755);
  process.env.PATH = `${dir}:${PATH}`;
  t.after(() => (process.env.PATH = PATH));
  assert.match(queued(t, registry).problem, /^git did not answer within 3 s/);
  assert.equal(page(t, registry).level, 'tier heavy, effort high');
});

test('D4: when the text cannot be read, what the go does not give is unknown, and the rest of the page is as before', (t) => {
  for (const [gos, unread] of [[[{}], 'tier unknown, effort unknown'], [[{ tier: 'light' }], 'tier light, effort unknown']]) {
    const { registry, repo } = running(t, { text: HEAVY, gos });
    renameSync(repo.dir, `${repo.dir}.away`);
    const { level, ...rest } = page(t, registry);
    renameSync(`${repo.dir}.away`, repo.dir);
    assert.equal(level, unread);
    const { level: known, ...after } = page(t, registry);
    assert.equal(known, unread.replace('tier unknown', 'tier heavy').replace('effort unknown', 'effort high'));
    assert.deepEqual(rest, after);
  }
});

// D5: nothing to say.

test('D5: on schemas 2 to 5 there is no level, also when the text asks for one, and git reads no text for a run', (t) => {
  for (const schema of [2, 3, 4, 5]) {
    const inQueue = waiting(t, { text: HEAVY, schema, gos: [{}] });
    assert.equal(queued(t, inQueue.registry).level, null, `${schema}`);
    const run = running(t, { text: HEAVY, schema, gos: [{}] });
    const calls = counted(t);
    assert.equal(page(t, run.registry).level, null, `${schema}`);
    assert.deepEqual(calls(), []);
  }
});

test('D5: on schemas 6 to 10, a level is said when asked, and none when nothing was asked and the text can be read', (t) => {
  for (const schema of [6, 7, 8, 9, 10]) {
    for (const [text, level] of [[plan(), null], [HEAVY, 'tier heavy, effort high']]) {
      assert.equal(queued(t, waiting(t, { text, schema, gos: [{}] }).registry).level, level, `${schema}`);
      assert.equal(page(t, running(t, { text, schema, gos: [{}] }).registry).level, level, `${schema}`);
    }
  }
});
