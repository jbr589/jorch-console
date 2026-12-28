// The slots and the queue: the setting and the two reads of git, on real repositories made here, and what the overview makes of them.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire, syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { MessagePort } from 'node:worker_threads';
import { readOverview } from '../server/overview.mjs';
import { readPlans, readSlots } from '../server/queue.mjs';
import { openRegistry } from '../server/registry.mjs';
import * as made from './support/registry.mjs';

const { T, addGate, addGo, addPlan, addQueued, addRun, addSession, dead, makeRegistry, makeRepo, orchestrator, temporary } = made;

// Nothing of the git configuration of the machine counts, for the git of the console neither, which gets no `GIT_*`.
process.env.HOME = process.env.XDG_CONFIG_HOME = '/made/up/home';
const PATH = process.env.PATH;

function overview(t, registry, now) {
  const reader = openRegistry({ dir: registry.dir });
  t.after(() => reader.close());
  const { status, value } = readOverview(reader, { now });
  assert.equal(status, 'ok');
  return value;
}

/** A registry with its orchestrator and, in a git repository, the plan `pruning` in the queue. */
function waiting(t, { requires = '', gone = false, text, schema } = {}) {
  const registry = makeRegistry(t, { schema });
  orchestrator(registry, { gone });
  const repo = makeRepo(t);
  const revision = repo.plan('pruning', requires, text);
  addQueued(registry, 1, 'pruning', { repo: repo.dir, revision, at: T });
  return { registry, repo, revision };
}

const config = (registry, text) => writeFileSync(join(registry.dir, 'config.json'), text);
const entry = (t, registry, name = 'pruning', now) => overview(t, registry, now).queue.find((one) => one.name === name);
const told = (one) => [one.wait, one.next, one.problem, one.requires];
const plans = (value) => value.waiting.filter((one) => one.kind === 'plan');

/** A live run, on a plan of its own, in the session of its number. */
function live(registry, id, session = {}) {
  addPlan(registry, id, `plan-${id}`);
  addSession(registry, `S${id}`, session);
  addRun(registry, `S${id}`, id);
}

/** A `git` that runs `script` in the place of that of the machine, until the end of the test. */
function fakeGit(t, script) {
  const dir = temporary(t);
  writeFileSync(join(dir, 'git'), script);
  chmodSync(join(dir, 'git'), 0o755);
  process.env.PATH = `${dir}:${PATH}`;
  t.after(() => (process.env.PATH = PATH));
  return dir;
}

test('slots: 3 without the file or the key, else the whole number above 0 that is there', (t) => {
  const registry = makeRegistry(t);
  assert.equal(readSlots(registry.dir).total, 3);
  for (const [text, total] of [['{}', 3], ['{"other":true}', 3], ['{"slots":1}', 1], ['{"slots":5,"other":[]}', 5]]) {
    config(registry, text);
    assert.deepEqual(readSlots(registry.dir), { total, file: join(registry.dir, 'config.json'), problem: null }, text);
  }
});

test('slots: any other content, or a file that cannot be read, is a number that is not known, with what is wrong', (t) => {
  const registry = makeRegistry(t);
  const number = 'its "slots" is not a whole number above 0';
  const object = 'it does not hold a JSON object';
  for (const [text, problem] of [
    ['', 'it is not valid JSON'], ['{"slots":', 'it is not valid JSON'], ['[]', object], ['4', object], ['null', object],
    ['{"slots":0}', number], ['{"slots":-1}', number], ['{"slots":1.5}', number], ['{"slots":"4"}', number], ['{"slots":null}', number],
  ]) {
    config(registry, text);
    assert.deepEqual([readSlots(registry.dir).total, readSlots(registry.dir).problem], [null, problem], text);
  }
  rmSync(join(registry.dir, 'config.json'));
  mkdirSync(join(registry.dir, 'config.json'));
  assert.deepEqual([readSlots(registry.dir).total, readSlots(registry.dir).problem], [null, 'it cannot be read (EISDIR)']);
});

test('slots: each live run holds one, whatever its session, in the order of the runs, and also above the number', (t) => {
  const registry = makeRegistry(t);
  orchestrator(registry);
  assert.deepEqual(overview(t, registry).slots, { total: 3, holders: [] });
  live(registry, 5, { process: dead() });
  live(registry, 3, { state: 'reported' });
  live(registry, 4);
  addGate(registry, 'S4', { plan: 4 });
  live(registry, 2);
  // A run that is over holds none.
  addPlan(registry, 6, 'over');
  addSession(registry, 'S6');
  addRun(registry, 'S6', 6, { live: 0 });
  const holders = [2, 3, 4, 5].map((id) => ({ address: `S${id}`, plan: `plan-${id}` }));
  assert.deepEqual(overview(t, registry).slots, { total: 3, holders });
  config(registry, '{"slots":2}');
  assert.deepEqual(overview(t, registry).slots, { total: 2, holders });
  config(registry, 'no');
  assert.deepEqual(overview(t, registry).slots, { total: null, holders });
});

test('runs: with three at once, the one at work and the one at a gate run, the dead one is stuck, and all hold a slot', (t) => {
  const registry = makeRegistry(t);
  orchestrator(registry);
  live(registry, 2);
  live(registry, 3);
  addGate(registry, 'S3', { plan: 3 });
  live(registry, 4, { process: dead() });
  const { running, stuck, slots } = overview(t, registry);
  assert.deepEqual(running.map((one) => [one.address, one.state, one.plan, one.task?.state]),
    [['S1', 'active', null, undefined], ['S2', 'active', 'plan-2', 'running'], ['S3', 'waiting', 'plan-3', 'running']]);
  assert.deepEqual(stuck.map((one) => [one.address, one.cause]), [['S4', 'interrupted']]);
  assert.deepEqual(slots.holders.map((one) => `${one.address} ${one.plan}`), ['S2 plan-2', 'S3 plan-3', 'S4 plan-4']);
});

test('queue: every field of an entry', (t) => {
  const { registry, repo } = waiting(t);
  assert.deepEqual(overview(t, registry).queue, [{
    repo: repo.dir, name: 'pruning', path: 'docs/plans/pruning.md', since: T, wait: null, problem: null, requires: [], held: null,
    next: 'orchestrator', told: null, level: null,
  }]);
});

test('queue: in the order of the last go given, then by number; a plan in another state is not in it', (t) => {
  const registry = makeRegistry(t);
  orchestrator(registry);
  const repo = makeRepo(t);
  for (const [id, name, at] of [[4, 'sowing', 20], [3, 'weeding', 20], [2, 'mulching', 10], [1, 'grafting', 30]]) {
    addQueued(registry, id, name, { repo: repo.dir, revision: repo.plan(name), at: T + at });
  }
  // A newer go moves a plan to the end; a go refused, or asked and not judged, does not.
  addGo(registry, 2, T + 40);
  addGo(registry, 3, T + 50, { decision: null, answer: 'Not now' });
  addGo(registry, 4, T + 60, { state: 'asked', decision: null, tool_use: 'call-1' });
  addPlan(registry, 5, 'over', { repo: repo.dir, state: 'done' });
  assert.deepEqual(overview(t, registry).queue.map((one) => [one.name, one.since - T]),
    [['weeding', 20], ['sowing', 20], ['grafting', 30], ['mulching', 40]]);
});

test('wait: changed, for another revision on the trunk, a file or a branch that is not there', (t) => {
  const { registry, repo } = waiting(t, { schema: 5 });
  repo.plan('pruning', '', '---\nrequires: \n---\nanother text\n');
  assert.deepEqual(told(entry(t, registry)), ['changed', 'human', null, []]);
  const gone = 'there is no docs/plans/pruning.md on dev, or no branch dev';
  repo.git('rm', '--quiet', 'docs/plans/pruning.md');
  repo.commit();
  assert.deepEqual(told(entry(t, registry)), ['changed', 'human', gone, []]);
  repo.git('branch', '--quiet', '--move', 'main');
  assert.deepEqual(told(entry(t, registry)), ['changed', 'human', gone, []]);
});

test('wait: changed by the trunk of the registry only, not by the checkout', (t) => {
  const { registry, repo } = waiting(t);
  repo.git('switch', '--quiet', '--create', 'side');
  repo.plan('pruning', 'other');
  assert.equal(entry(t, registry).wait, null);
});

test('wait: unreadable, with what stops the read named', (t) => {
  const { registry, repo, revision } = waiting(t, { schema: 5 });
  const problem = () => {
    const [wait, next, what] = told(entry(t, registry));
    assert.deepEqual([wait, next], ['unreadable', 'human']);
    return what;
  };
  process.env.PATH = temporary(t);
  t.after(() => (process.env.PATH = PATH));
  assert.equal(problem(), 'git cannot be run (ENOENT)');
  process.env.PATH = PATH;
  rmSync(join(repo.dir, '.git/objects', revision.slice(0, 2), revision.slice(2)));
  assert.equal(problem(), `git cannot read the revision ${revision} in ${repo.dir}`);
  rmSync(join(repo.dir, '.git'), { recursive: true });
  assert.equal(problem(), `git finds no repository that it can read at ${repo.dir}`);
  rmSync(repo.dir, { recursive: true });
  assert.equal(problem(), `git finds no repository that it can read at ${repo.dir}`);
});

test('wait: unreadable without the line `requires` in the header, also when the body has one', (t) => {
  const { registry, revision } = waiting(t, { text: '---\nstatus: ready\n---\nrequires: nothing\n' });
  assert.deepEqual(told(entry(t, registry)), ['unreadable', 'human', `the revision ${revision} has no line "requires" in its header`, []]);
});

test('wait: a prerequisite that is not done, with the state of its plan, or none without a row', (t) => {
  // CRLF counts as LF, and the spaces around an id do not count.
  const { registry, repo } = waiting(t, { text: '---\r\nrequires:  sowing ,weeding,  mulching \r\n---\r\n' });
  addPlan(registry, 2, 'sowing', { repo: repo.dir, state: 'running' });
  addPlan(registry, 3, 'mulching', { repo: repo.dir, state: 'done' });
  // A plan of this name that is done in another repository does nothing.
  addPlan(registry, 4, 'weeding', { repo: made.REPO, state: 'done' });
  assert.deepEqual(told(entry(t, registry)),
    ['prerequisite', 'nobody', null, [{ name: 'sowing', state: 'running' }, { name: 'weeding', state: null }]]);
  registry.exec(`UPDATE plan SET state = 'abandoned' WHERE id = 2`);
  assert.deepEqual([entry(t, registry).next, entry(t, registry).requires[0].state], ['human', 'abandoned']);
  registry.exec(`UPDATE plan SET state = 'done' WHERE id = 2`);
  addPlan(registry, 5, 'weeding', { repo: repo.dir, state: 'done' });
  assert.deepEqual(told(entry(t, registry)), [null, 'orchestrator', null, []]);
});

test('wait: the setting, then no free slot with as many held as there are or more, else it can start', (t) => {
  const { registry } = waiting(t);
  live(registry, 2);
  live(registry, 3);
  config(registry, 'no');
  assert.deepEqual(told(entry(t, registry)), ['setting', 'human', null, []]);
  for (const slots of [1, 2]) {
    config(registry, `{"slots":${slots}}`);
    assert.deepEqual(told(entry(t, registry)), ['no-slot', 'nobody', null, []], `${slots}`);
  }
  config(registry, '{"slots":3}');
  assert.deepEqual(told(entry(t, registry)), [null, 'orchestrator', null, []]);
});

// The ceiling depends on the day: its tests read at this time, so that no midnight passes during one.
const NOW = new Date(2026, 11, 28, 17, 29).getTime();

/** A week whose ceiling of the day is passed, or is not, read at `NOW`. */
function week(registry, used) {
  const day = new Date(NOW);
  const midnight = (days) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + days).getTime();
  const start = { at: midnight(0), used: 20 };
  writeFileSync(join(registry.dir, 'usage.json'), JSON.stringify({ seven_day: { at: NOW, used, resets: midnight(4), start } }));
}

/** A question of jorch about the ceiling of today, decided at `NOW` unless `row` says otherwise. */
function usageGate(registry, decision, row = {}) {
  const day = new Date(NOW);
  const target = [day.getFullYear(), day.getMonth() + 1, day.getDate()].map((part) => String(part).padStart(2, '0')).join('-');
  addGate(registry, 'S1', {
    target, subject: 'usage', options: '[["Launch until midnight","over",""],["Wait until tomorrow","wait",""]]',
    state: 'decided', answer: 'made up', decision, decided_at: NOW, ...row,
  });
}

const ceilings = (value) => value.waiting.filter((one) => one.kind === 'ceiling');

test('D3: a plan held by the ceiling waits for the human, in the queue and in one entry for all', (t) => {
  const { registry, repo } = waiting(t);
  week(registry, 30);
  assert.deepEqual([entry(t, registry, 'pruning', NOW).wait, ceilings(overview(t, registry, NOW))], [null, []]);
  week(registry, 90);
  addQueued(registry, 2, 'sowing', { repo: repo.dir, revision: repo.plan('sowing'), at: T + 1 });
  assert.deepEqual(told(entry(t, registry, 'pruning', NOW)), ['over-quota', 'human', null, []]);
  assert.equal(entry(t, registry, 'pruning', NOW).declined, undefined);
  const value = overview(t, registry, NOW);
  const all = { kind: 'ceiling', plans: ['pruning', 'sowing'], since: null, tell: { address: 'S1', name: 'MAIN' } };
  assert.deepEqual(ceilings(value), [all]);
  assert.deepEqual(plans(value), []);
  registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
  assert.deepEqual(ceilings(overview(t, registry, NOW)), [{ ...all, tell: null }]);
});

test('D3: no entry of the ceiling while its question is on screen or judged, and none of a decision to apply once answered', (t) => {
  const { registry } = waiting(t);
  week(registry, 90);
  // A question of a session with the same subject and target is not that of jorch.
  usageGate(registry, null, { state: 'asked', answer: null, decided_at: null, options: '[["Whip",null,""]]' });
  assert.equal(ceilings(overview(t, registry, NOW)).length, 1);
  registry.exec('DELETE FROM gate');
  // Nor is one that is judged, and said neither yes nor wait.
  usageGate(registry, null, { tool_use: 'call-0' });
  assert.equal(ceilings(overview(t, registry, NOW)).length, 1);
  usageGate(registry, null, { state: 'asked', answer: null, decided_at: null });
  assert.deepEqual(ceilings(overview(t, registry, NOW)), []);
  assert.equal(entry(t, registry, 'pruning', NOW).next, 'human');
  // Its window is gone: nobody sees the question.
  registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
  assert.equal(ceilings(overview(t, registry, NOW)).length, 1);
  // Answered, and not judged yet.
  registry.exec("UPDATE gate SET tool_use = 'call-1' WHERE state = 'asked'");
  assert.deepEqual(ceilings(overview(t, registry, NOW)), []);
  registry.exec(`DELETE FROM gate; UPDATE session SET process = '${made.alive()}'`);
  usageGate(registry, 'over');
  const value = overview(t, registry, NOW);
  assert.deepEqual([value.queue[0].wait, value.queue[0].next, ceilings(value)], [null, 'orchestrator', []]);
});

test('D3: after a wait, the plan waits for tomorrow and asks nothing', (t) => {
  const { registry } = waiting(t);
  week(registry, 90);
  usageGate(registry, 'wait');
  const value = overview(t, registry, NOW);
  assert.deepEqual([value.queue[0].wait, value.queue[0].next, value.queue[0].declined], ['over-quota', 'tomorrow', 'G2']);
  // What waits is only what the made-up folder of the orchestrator gives.
  assert.deepEqual(value.waiting.map((one) => one.kind), ['repository']);
  // The wait holds also under the ceiling.
  week(registry, 30);
  assert.deepEqual([entry(t, registry, 'pruning', NOW).wait, entry(t, registry, 'pruning', NOW).declined], ['over-quota', 'G2']);
});

test('D3: no free slot comes before the ceiling, and a slot-free of jorch that names it refuses nothing', (t) => {
  const { registry } = waiting(t);
  week(registry, 90);
  registry.insert('notice', { recipient: 'S0', kind: 'slot-free', object: '1:over-quota', text: 'made up', at: T });
  assert.equal(entry(t, registry, 'pruning', NOW).wait, 'over-quota');
  week(registry, 30);
  assert.equal(entry(t, registry, 'pruning', NOW).wait, null);
  week(registry, 90);
  live(registry, 2);
  config(registry, '{"slots":1}');
  assert.equal(entry(t, registry, 'pruning', NOW).wait, 'no-slot');
});

test('wait: one that can start asks for a restart when the orchestrator is gone', (t) => {
  const { registry } = waiting(t, { gone: true });
  assert.deepEqual(told(entry(t, registry)), [null, 'restart', null, []]);
});

test('wait: the first line of the table that is true', (t) => {
  const { registry, repo } = waiting(t, { requires: 'sowing' });
  live(registry, 2);
  config(registry, 'no');
  const wait = () => entry(t, registry).wait;
  repo.plan('pruning', 'other');
  assert.equal(wait(), 'changed');
  registry.exec(`UPDATE plan SET revision = '${repo.git('rev-parse', 'dev:docs/plans/pruning.md')}' WHERE id = 1`);
  assert.equal(wait(), 'prerequisite');
  addPlan(registry, 3, 'other', { repo: repo.dir, state: 'done' });
  assert.equal(wait(), 'setting');
  config(registry, '{"slots":1}');
  assert.equal(wait(), 'no-slot');
  config(registry, '{"slots":2}');
  assert.equal(wait(), null);
});

test('wait: unreadable comes before the setting and before no free slot', (t) => {
  const { registry } = waiting(t, { text: '---\nstatus: ready\n---\n' });
  live(registry, 2);
  for (const text of ['no', '{"slots":1}']) {
    config(registry, text);
    const value = overview(t, registry);
    assert.deepEqual([value.queue[0].wait, value.queue[0].next], ['unreadable', 'human'], text);
    assert.deepEqual(plans(value).map((one) => [one.name, one.cause]), [['pruning', 'unreadable']], text);
  }
});

test('waiting: the setting first, then the orchestrator, the gates and the plans that only the human can start', (t) => {
  const { registry, repo } = waiting(t, { gone: true, schema: 5 });
  repo.plan('pruning', 'other');
  // Of its two prerequisites, one is only not done: the entry names the abandoned one.
  addQueued(registry, 2, 'sowing', { repo: repo.dir, revision: repo.plan('sowing', 'weeding, liming') });
  addPlan(registry, 3, 'weeding', { repo: repo.dir, state: 'abandoned' });
  addQueued(registry, 4, 'mulching', { repo: repo.dir, revision: repo.plan('mulching') }); // waits for the setting only
  addQueued(registry, 5, 'grafting', { repo: repo.dir, revision: repo.plan('grafting', 'mulching') }); // for a plan
  live(registry, 6);
  addGate(registry, 'S6', { plan: 6 });
  config(registry, 'no');
  const value = overview(t, registry);
  assert.deepEqual(value.waiting.map((one) => [one.kind, one.name]),
    [['setting', undefined], ['orchestrator', undefined], ['gate', 'RUN-S6'], ['plan', 'pruning'], ['plan', 'sowing']]);
  assert.deepEqual(value.waiting[0], { kind: 'setting', file: join(registry.dir, 'config.json'), problem: 'it is not valid JSON' });
  const command = `jorch start ${repo.dir} --permission-mode auto --replace`;
  assert.deepEqual(plans(value), [
    {
      kind: 'plan', repo: repo.dir, name: 'pruning', path: 'docs/plans/pruning.md', cause: 'changed', requires: [], since: T,
      problem: null, tell: null, keyed: null, command,
    },
    {
      kind: 'plan', repo: repo.dir, name: 'sowing', path: 'docs/plans/sowing.md', cause: 'prerequisite', requires: ['weeding'],
      since: T + 2, problem: null, tell: null, keyed: null, command,
    },
  ]);
});

test('waiting: the command names the repository of the plan, quoted, also without any former orchestrator', (t) => {
  const registry = makeRegistry(t, { schema: 5 });
  const repo = `${temporary(t)}/no such repository`;
  addQueued(registry, 1, 'pruning', { repo, revision: 'a1' });
  const [plan] = plans(overview(t, registry));
  assert.deepEqual([plan.cause, plan.keyed, plan.command], ['unreadable', null, `jorch start '${repo}' --permission-mode <mode>`]);
});

test('waiting: two plans of one name in two repositories each have their entry, with their own command', (t) => {
  const { registry, repo } = waiting(t, { schema: 5 });
  const other = makeRepo(t);
  addQueued(registry, 2, 'pruning', { repo: other.dir, revision: other.plan('pruning') });
  repo.plan('pruning', 'a');
  other.plan('pruning', 'b');
  assert.deepEqual(plans(overview(t, registry)).map((one) => [one.repo, one.command]),
    [repo, other].map(({ dir }) => [dir, `jorch start ${dir} --permission-mode auto --replace`]));
});

test('waiting: no entry for a changed plan or an abandoned prerequisite while the gate of its new go is shown, then judged', (t) => {
  const { registry, repo } = waiting(t);
  repo.plan('pruning', 'other');
  addQueued(registry, 2, 'sowing', { repo: repo.dir, revision: repo.plan('sowing', 'weeding') });
  addPlan(registry, 3, 'weeding', { repo: repo.dir, state: 'abandoned' });
  const names = () => plans(overview(t, registry)).map((one) => one.name);
  assert.deepEqual(names(), ['pruning', 'sowing']);
  // A gate of another type, or of another plan, hides nothing.
  addGate(registry, 'S1', { plan: 1, subject: 'other' });
  addGate(registry, 'S1', { plan: 2, subject: 'answered', tool_use: 'call-0' });
  assert.deepEqual(names(), ['pruning', 'sowing']);
  for (const plan of [1, 2]) addGate(registry, 'S1', { plan, type: 'go', subject: `${plan}`, question: 'Go?' });
  assert.deepEqual(names(), []);
  registry.exec(`UPDATE gate SET tool_use = 'call-1' WHERE state = 'asked' AND type = 'go'`);
  assert.deepEqual(names(), []);
  assert.equal(entry(t, registry).next, 'human');
  registry.exec(`UPDATE gate SET state = 'decided' WHERE state = 'asked'`);
  assert.deepEqual(names(), ['pruning', 'sowing']);
});

test('waiting: a go asked by a session that no longer waits hides nothing, and an unreadable plan is never hidden', (t) => {
  const { registry, repo } = waiting(t, { gone: true, schema: 5 });
  repo.plan('pruning', 'other');
  addGate(registry, 'S1', { plan: 1, type: 'go', subject: '', question: 'Go?' });
  assert.equal(plans(overview(t, registry)).length, 1);
  registry.exec(`UPDATE session SET process = '${made.alive()}'`);
  assert.equal(plans(overview(t, registry)).length, 0);
  rmSync(repo.dir, { recursive: true });
  assert.deepEqual(plans(overview(t, registry)).map((one) => one.cause), ['unreadable']);
  registry.exec(`UPDATE gate SET tool_use = 'call-1'`);
  assert.deepEqual(plans(overview(t, registry)).map((one) => one.cause), ['unreadable']);
});

test('D3: how to have a new go asked, for a plan and for a run, by the repository of the last orchestrator and its state', (t) => {
  const situation = (same) => {
    const { registry } = waiting(t, { schema: 5 });
    // The queued `pruning` has changed, and the run of `plan-2`, in the same repository, has lost its go.
    live(registry, 2, { process: dead() });
    registry.exec(`UPDATE plan SET state = 'no go', repo = (SELECT repo FROM plan WHERE id = 1) WHERE id = 2`);
    registry.exec(`UPDATE plan SET revision = 'a1' WHERE id = 1`);
    if (same) registry.exec(`UPDATE session SET repo = (SELECT repo FROM plan WHERE id = 1) WHERE type = 'orchestrator'`);
    return registry;
  };
  const gone = (registry) => registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
  // Its window is gone while it hands its job over to S9.
  const handingOver = (registry) => {
    gone(registry);
    addSession(registry, 'S9', { name: 'MAIN', type: 'orchestrator' });
    made.addHandover(registry, 'S1', 'S9');
    registry.exec("UPDATE lease SET state = 'handing-over'");
  };
  const tell = { address: 'S1', name: 'MAIN' };
  for (const [name, same, change, expected] of [
    ['the same, there', true, () => {}, { tell, command: false }],
    ['the same, gone', true, gone, { tell: null, command: false }],
    ['the same, handing over without its window', true, handingOver, { tell: null, command: false }],
    ['another one, there', false, () => {}, { tell: null, command: true }],
    ['another one, gone', false, gone, { tell: null, command: true }],
  ]) {
    const registry = situation(same);
    change(registry);
    const entries = overview(t, registry).waiting.filter((one) => ['no-go', 'plan'].includes(one.kind));
    assert.deepEqual(entries.map((one) => one.kind), ['no-go', 'plan'], name);
    for (const one of entries) {
      const command = expected.command ? `jorch start ${one.repo} --permission-mode auto --replace` : null;
      assert.deepEqual([one.tell, one.keyed, one.command], [expected.tell, null, command], `${name}: ${one.kind}`);
    }
  }
});

test('D1: the entry of a run comes after the gates and before the plans of the queue', (t) => {
  const { registry, repo } = waiting(t, { schema: 5 });
  repo.plan('pruning', 'other');
  live(registry, 2, { process: dead() });
  registry.exec(`UPDATE plan SET state = 'no go' WHERE id = 2`);
  live(registry, 3);
  addGate(registry, 'S3', { plan: 3 });
  assert.deepEqual(overview(t, registry).waiting.map((one) => one.kind), ['gate', 'no-go', 'plan']);
});

/** What becomes of the run in `S<id>`. */
const RUNS = {
  'goes on': () => {},
  'waits by a gate': (registry, id) => addGate(registry, `S${id}`, { plan: id }),
  'waits by a gate answered': (registry, id) => addGate(registry, `S${id}`, { plan: id, tool_use: 'call-1' }),
  'waits by a dialog': (registry, id) => registry.exec(`UPDATE session SET dialog = '{}' WHERE address = 'S${id}'`),
  'waits by a missing go': (registry, id) => {
    registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S${id}'`);
    registry.exec(`UPDATE plan SET state = 'no go' WHERE id = ${id}`);
  },
  'has reported blocked without its go': (registry, id) => {
    registry.exec(`UPDATE session SET state = 'reported' WHERE address = 'S${id}'`);
    registry.exec(`UPDATE plan SET state = 'no go' WHERE id = ${id}`);
    made.addReport(registry, `S${id}`, 'blocked');
  },
  'is dead': (registry, id) => registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S${id}'`),
  'failed twice': (registry, id) => registry.exec(`UPDATE task SET state = 'failed', failures = 2 WHERE run = ${id}`),
  'failed twice with a dialog': (registry, id) => {
    RUNS['failed twice'](registry, id);
    RUNS['waits by a dialog'](registry, id);
  },
  'is to be closed': (registry, id) => {
    registry.exec(`UPDATE session SET state = 'reported' WHERE address = 'S${id}'`);
    registry.exec(`UPDATE plan SET state = 'done' WHERE id = ${id}`);
    made.addReport(registry, `S${id}`, 'done', 'none');
  },
  // Of both kinds.
  'is to be closed, its closure asked': (registry, id) => {
    RUNS['is to be closed'](registry, id);
    addGate(registry, `S${id}`, { plan: id, ...made.CLOSURE, target: `S${id}`, state: 'asked' });
  },
};

/** Who is next for a plan that waits for one of `slots`, held by a run for each of `runs`, in S2 and after. */
function freed(t, runs, { slots = 2, gone = false } = {}) {
  const { registry } = waiting(t, { gone });
  config(registry, `{"slots":${slots}}`);
  runs.forEach((name, index) => {
    live(registry, index + 2);
    RUNS[name](registry, index + 2);
  });
  const value = overview(t, registry);
  assert.equal(value.queue[0].wait, 'no-slot', runs.join(', '));
  assert.deepEqual(plans(value), [], 'a plan that waits for a slot has no entry');
  return value.queue[0].next;
}

for (const [name, cases] of [
  ['runs that go on free a slot by themselves', [[['goes on', 'goes on'], 'nobody'], [['waits by a gate', 'goes on'], 'nobody']]],
  ['as many runs as slots that wait for the human: you', [
    [['waits by a gate', 'waits by a dialog'], 'human'], [['waits by a missing go', 'waits by a gate answered'], 'human'],
    [['has reported blocked without its go', 'waits by a gate'], 'human'], [['failed twice with a dialog', 'waits by a gate'], 'human'],
  ]],
  ['one for the human and one for the orchestrator: the orchestrator', [
    [['waits by a gate', 'is dead'], 'orchestrator'], [['waits by a gate', 'is to be closed'], 'orchestrator'],
  ]],
  ['more runs than slots', [
    [['goes on', 'goes on', 'goes on'], 'nobody'], [['waits by a gate', 'waits by a dialog', 'goes on'], 'human'],
    [['waits by a gate', 'is dead', 'goes on'], 'orchestrator'],
  ]],
  ['a run that failed twice, without its question yet, is of neither kind', [
    [['failed twice', 'waits by a gate'], 'nobody'], [['failed twice', 'is dead'], 'nobody'],
  ]],
  ['a run of both kinds is counted once', [[['is to be closed, its closure asked', 'goes on'], 'nobody']]],
]) {
  test(`D4: ${name}`, (t) => {
    for (const [runs, next] of cases) assert.equal(freed(t, runs), next, runs.join(', '));
  });
}

test('D4: with one slot, a run that is to be closed waits for the orchestrator, one blocked without its go for the human', (t) => {
  assert.equal(freed(t, ['is to be closed'], { slots: 1 }), 'orchestrator');
  assert.equal(freed(t, ['has reported blocked without its go'], { slots: 1 }), 'human');
});

test('D4: without an orchestrator, nobody closes a run: restart it, unless the human is needed for all the slots', (t) => {
  for (const [runs, next] of [
    [['goes on', 'goes on'], 'restart'], [['waits by a gate', 'is dead'], 'restart'], [['is to be closed', 'goes on'], 'restart'],
    [['waits by a missing go', 'waits by a missing go'], 'human'],
  ]) assert.equal(freed(t, runs, { gone: true }), next, runs.join(', '));
});

test('D3: an answer not judged yet counts for the human, but for a session that is dead for the orchestrator', (t) => {
  const answered = (registry, id) => addGate(registry, `S${id}`, { plan: id, answer: 'Whip', tool_use: 'call-1', decided_at: T + 10 });
  const next = (session) => {
    const { registry } = waiting(t);
    config(registry, '{"slots":1}');
    live(registry, 2, session);
    answered(registry, 2);
    return overview(t, registry).queue[0].next;
  };
  assert.equal(next({}), 'human');
  assert.equal(next({ process: dead() }), 'orchestrator');
});

test('D4: a run that jorch is closing counts for the orchestrator, though it is not stuck', (t) => {
  const next = ({ gone = false, answered = false, row = {} } = {}) => {
    const { registry } = waiting(t, { gone });
    config(registry, '{"slots":1}');
    live(registry, 2, { state: 'reported', turn: 0, process: dead(), ...row });
    made.addReport(registry, 'S2', 'blocked');
    addGate(registry, 'S2', { plan: 2, ...made.CLOSURE, answer: 'Close it (Recommended)', decision: 'close', decided_at: T + 60 });
    if (answered) addGate(registry, 'S2', { plan: 2, answer: 'Whip', tool_use: 'call-1', decided_at: T + 10 });
    const value = overview(t, registry);
    assert.deepEqual(value.stuck, []);
    return value.queue[0].next;
  };
  assert.equal(next(), 'orchestrator');
  assert.equal(next({ answered: true }), 'orchestrator');
  assert.equal(next({ gone: true, row: { deadline: 9_000_000_000_000 } }), 'restart');
});

test('told: when the last slot-free names the plan, by its exact number, open or handled', (t) => {
  const { registry } = waiting(t);
  addQueued(registry, 12, 'sowing', { repo: made.REPO, revision: 'a1' });
  const notice = (object, at, row = {}) =>
    registry.insert('notice', { recipient: 'S0', kind: 'slot-free', object, text: 'made up', at, ...row });
  const both = () => overview(t, registry).queue.map((one) => one.told);
  assert.deepEqual(both(), [null, null]);
  notice('1 2:prerequisite', T + 1);
  assert.deepEqual(both(), [T + 1, null]);
  notice('12:unreadable 3', T + 2, { handled: 1 });
  assert.deepEqual(both(), [null, T + 2]);
  notice('12 1', T + 3);
  // A notice of another kind is none of these.
  notice('1', T + 4, { kind: 'report' });
  assert.deepEqual(both(), [T + 3, T + 3]);
});

test('plans: the live runs first, by name, then the queue in its order, then the others by name', (t) => {
  const registry = makeRegistry(t);
  orchestrator(registry);
  addPlan(registry, 1, 'apple', { state: 'done' });
  addQueued(registry, 2, 'walnut', { repo: made.REPO, revision: 'a1', at: T + 1 });
  addQueued(registry, 3, 'cherry', { repo: made.REPO, revision: 'a1', at: T + 2 });
  addPlan(registry, 4, 'zinnia');
  addSession(registry, 'S4');
  addRun(registry, 'S4', 4);
  addPlan(registry, 5, 'yew', { state: 'abandoned' });
  assert.deepEqual(overview(t, registry).plans.map((one) => one.name), ['zinnia', 'walnut', 'cherry', 'apple', 'yew']);
});

test('git: two reads only, outside the transaction, with their environment, a text read once, and not that of a failed read', (t) => {
  const { registry, repo, revision } = waiting(t, { schema: 5 });
  const log = join(temporary(t), 'log');
  const fail = `${log}.fail`;
  // It tells how it is called, and writes in the registry, which a transaction still open would refuse.
  fakeGit(t, `#!${process.execPath}
    const { appendFileSync, existsSync } = require('node:fs');
    const { spawnSync } = require('node:child_process');
    const { DatabaseSync } = require('node:sqlite');
    const args = process.argv.slice(2);
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.startsWith('GIT_')));
    appendFileSync(${JSON.stringify(log)}, JSON.stringify({ args, env }) + '\\n');
    const db = new DatabaseSync(${JSON.stringify(registry.file)});
    db.exec("INSERT INTO event (at, actor, act) VALUES (1, 'git', 'called')");
    db.close();
    if (existsSync(${JSON.stringify(fail)}) && args.includes('cat-file')) process.exit(128);
    const run = spawnSync('git', args, { env: { ...process.env, PATH: ${JSON.stringify(PATH)} }, stdio: 'inherit' });
    process.exit(run.status);`);
  Object.assign(process.env, { GIT_DIR: '/made/up/dir', GIT_INDEX_FILE: '/made/up/index', GIT_OPTIONAL_LOCKS: '1' });
  t.after(() => ['GIT_DIR', 'GIT_INDEX_FILE', 'GIT_OPTIONAL_LOCKS'].forEach((name) => delete process.env[name]));
  const calls = () => {
    const lines = readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line));
    writeFileSync(log, '');
    for (const { env } of lines) assert.deepEqual(env, { GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1' });
    return lines.map(({ args }) => args.join(' '));
  };
  const first = `-C ${repo.dir} rev-parse --verify --quiet refs/heads/dev:docs/plans/pruning.md`;
  const second = `-C ${repo.dir} cat-file blob ${revision}`;
  writeFileSync(fail, '');
  assert.equal(entry(t, registry).wait, 'unreadable');
  assert.deepEqual(calls(), [first, second]);
  rmSync(fail);
  assert.equal(entry(t, registry).wait, null);
  assert.deepEqual(calls(), [first, second]);
  assert.equal(entry(t, registry).wait, null);
  assert.deepEqual(calls(), [first]);
  // A file that has changed has its text left alone.
  repo.plan('pruning', 'other');
  assert.equal(entry(t, registry).wait, 'changed');
  assert.deepEqual(calls(), [first]);
});

/** Each file and folder under `dir`, with its size and its times of change. */
const files = (dir) => readdirSync(dir, { recursive: true }).toSorted().map((name) => {
  const { size, mtimeMs, ctimeMs } = statSync(join(dir, name));
  return `${name} ${size} ${mtimeMs} ${ctimeMs}`;
});

test('git: a read creates and changes no file of the repository, nor of the folder of the registry', (t) => {
  const { registry, repo } = waiting(t);
  config(registry, '{"slots":2}');
  // A file whose time no longer is that of the index is what git would write the index again for.
  writeFileSync(join(repo.dir, 'docs/plans/pruning.md'), readFileSync(join(repo.dir, 'docs/plans/pruning.md')));
  const before = [files(repo.dir), files(registry.dir)];
  assert.equal(entry(t, registry).wait, null);
  assert.deepEqual([files(repo.dir), files(registry.dir)], before);
});

test('git: a call is waited for, then given up after 3 seconds, and its repository left alone for a minute', (t) => {
  const { registry, repo } = waiting(t, { schema: 5 });
  const other = makeRepo(t);
  addQueued(registry, 2, 'sowing', { repo: other.dir, revision: other.plan('sowing') });
  addQueued(registry, 3, 'mulching', { repo: repo.dir, revision: repo.plan('mulching') });
  const log = join(temporary(t), 'log');
  // Slow for the file of one plan of the first repository: `$SLOW` seconds.
  fakeGit(t, `#!/bin/sh
echo "$2" >> ${log}
case "$*" in *mulching.md) sleep "$(cat ${log}.slow)";; esac
PATH='${PATH}' exec git "$@"
`);
  const calls = (dir) => readFileSync(log, 'utf8').split('\n').filter((line) => line === dir).length;
  let ahead = 0;
  const now = performance.now.bind(performance);
  t.mock.method(performance, 'now', () => now() + ahead);
  const waits = () => overview(t, registry).queue.map((one) => one.wait);

  writeFileSync(`${log}.slow`, '2');
  assert.deepEqual(waits(), [null, null, null]);
  writeFileSync(`${log}.slow`, '20');
  writeFileSync(log, '');
  const from = now();
  // Also the plan of this repository that was read before the call.
  const value = overview(t, registry);
  assert.ok(now() - from > 2900 && now() - from < 4500, `${now() - from} ms`);
  assert.deepEqual(value.queue.map((one) => [one.name, one.wait]), [['pruning', 'unreadable'], ['sowing', null], ['mulching', 'unreadable']]);
  const problem = `git did not answer within 3 s in ${repo.dir}: it is not called there again for one minute`;
  assert.deepEqual(plans(value).map((one) => one.problem), [problem, problem]);

  writeFileSync(`${log}.slow`, '0');
  writeFileSync(log, '');
  ahead = 59_000;
  assert.deepEqual(waits(), ['unreadable', null, 'unreadable']);
  assert.deepEqual([calls(repo.dir), calls(other.dir)], [0, 1]);
  ahead = 61_000;
  assert.deepEqual(waits(), [null, null, null]);
});

test('git: the repositories that do not answer are waited for together, and a healthy one is read', (t) => {
  const { registry, repo } = waiting(t, { requires: 'sowing' });
  for (const id of [2, 3, 4, 5, 6]) addQueued(registry, id, `hung-${id}`, { repo: `/made/up/hung-${id}`, revision: 'a1' });
  fakeGit(t, `#!/bin/sh\ncase "$2" in /made/up/*) exec sleep 20;; esac\nPATH='${PATH}' exec git "$@"\n`);
  const from = performance.now();
  const { queue } = overview(t, registry);
  assert.ok(performance.now() - from < 4500, `${performance.now() - from} ms`);
  assert.deepEqual(queue.map((one) => [one.repo, one.wait]),
    [[repo.dir, 'prerequisite'], ...[2, 3, 4, 5, 6].map((id) => [`/made/up/hung-${id}`, 'unreadable'])]);
});

/** A clock that the test moves ahead, by the milliseconds that it gives. */
function clock(t) {
  let ahead = 0;
  const now = performance.now.bind(performance);
  t.mock.method(performance, 'now', () => now() + ahead);
  return (more) => (ahead += more);
}

test('git: several plans of one repository are read at the same time, in the time of two calls', (t) => {
  const { registry, repo } = waiting(t, { requires: 'other' });
  for (const id of [2, 3, 4]) addQueued(registry, id, `p${id}`, { repo: repo.dir, revision: repo.plan(`p${id}`, 'other') });
  fakeGit(t, `#!/bin/sh\nsleep 2\nPATH='${PATH}' exec git "$@"\n`);
  const from = performance.now();
  const { queue } = overview(t, registry);
  assert.ok(performance.now() - from < 5500, `${performance.now() - from} ms`);
  assert.deepEqual(queue.map((one) => one.wait), Array(4).fill('prerequisite'));
});

test('git: a thread that gives no answer ends the read: its plans are unreadable, and the rest is right', (t) => {
  const { registry, repo } = waiting(t);
  live(registry, 2);
  const ahead = clock(t);
  // What the thread is sent is lost.
  const lost = t.mock.method(MessagePort.prototype, 'postMessage', () => {});
  const from = performance.now();
  const value = overview(t, registry);
  assert.ok(performance.now() - from > 2900 && performance.now() - from < 4500, `${performance.now() - from} ms`);
  assert.deepEqual(value.queue.map((one) => [one.wait, one.problem]),
    [['unreadable', `git did not answer within 3 s in ${repo.dir}: it is not called there again for one minute`]]);
  assert.deepEqual(value.running.map((one) => one.address), ['S1', 'S2']);
  assert.deepEqual(value.slots, { total: 3, holders: [{ address: 'S2', plan: 'plan-2' }] });
  lost.mock.restore();
  ahead(61_000);
  assert.equal(entry(t, registry).wait, null);
});

test('git: a thread that dies, or cannot start, ends no read, and the next call starts another one', async (t) => {
  const { registry } = waiting(t);
  const ahead = clock(t);
  const post = MessagePort.prototype.postMessage;
  // A call that the thread cannot take apart ends it, with an error.
  const die = async () => {
    const broken = t.mock.method(MessagePort.prototype, 'postMessage', function () {
      post.call(this, null);
    });
    assert.equal(entry(t, registry).wait, 'unreadable');
    broken.mock.restore();
    await pause(100); // its end is told between two reads
    ahead(61_000);
  };
  await die();
  assert.equal(entry(t, registry).wait, null);
  await die();
  const threads = createRequire(import.meta.url)('node:worker_threads');
  const { Worker } = threads;
  const start = (value) => {
    threads.Worker = value;
    syncBuiltinESMExports();
  };
  t.after(() => start(Worker));
  start(class {
    constructor() {
      throw new Error('made up');
    }
  });
  assert.equal(entry(t, registry).wait, 'unreadable');
  start(Worker);
  ahead(61_000);
  assert.equal(entry(t, registry).wait, null);
});

test('git: a late answer, of a call given up in an earlier read, is dropped', (t) => {
  const { registry } = waiting(t);
  const ahead = clock(t);
  // Slow for the made repository only, so that the late answer, of another one, comes first.
  fakeGit(t, `#!/bin/sh\ncase "$2" in /made/up/*) ;; *) sleep 1;; esac\nPATH='${PATH}' exec git "$@"\n`);
  const post = MessagePort.prototype.postMessage;
  let first;
  const sending = t.mock.method(MessagePort.prototype, 'postMessage', (call) => (first = call));
  assert.equal(entry(t, registry).wait, 'unreadable');
  ahead(61_000);
  // The call of the first read reaches the thread just before that of this one, and finds no repository.
  sending.mock.mockImplementation(function (call) {
    sending.mock.restore();
    post.call(this, { ...first, args: ['-C', '/made/up/pear', ...first.args.slice(2)] });
    post.call(this, call);
  });
  assert.equal(entry(t, registry).wait, null);
});

test('git: the thread that runs it does not keep a process that has read', () => {
  const module = JSON.stringify(pathToFileURL(join(import.meta.dirname, '../server/queue.mjs')));
  const code = `const { readPlans } = await import(${module});
    console.log(readPlans([{ repo: '/made/up/pear', trunk: 'dev', path: 'p', revision: 'a1' }])[0].problem);`;
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', code], { encoding: 'utf8', timeout: 20_000 });
  assert.deepEqual([child.status, child.stderr], [0, '']);
  assert.match(child.stdout, /no repository that it can read/);
});

test('git: a text that a call cannot be made of stops the read of its plan only', () => {
  const [answer] = readPlans([{ repo: '/made/up/pear', trunk: 'dev\0', path: 'p', revision: 'a1' }]);
  assert.match(answer.problem, /^git cannot be run/);
});
