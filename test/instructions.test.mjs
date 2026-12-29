// The instructions of the human: which are in force, whom each covers, who has not acknowledged, what holds a start, who is late.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import * as made from './support/registry.mjs';

const {
  REPO, T, addAcknowledgement, addGate, addInstruction, addNotice, addPlan, addQueued, addReport, addRun, addSession, close, dead,
  liveRun, makeRegistry, makeRepo, orchestrator,
} = made;

// Nothing of the git configuration of the machine counts, for the git of the console.
process.env.HOME = process.env.XDG_CONFIG_HOME = '/made/up/home';

function reader(t, { dir }) {
  const open = openRegistry({ dir });
  t.after(() => open.close());
  return () => {
    const { status, value } = readOverview(open);
    assert.equal(status, 'ok');
    return value;
  };
}

/** A registry that `write` fills, and its overview. */
function read(t, write, options) {
  const registry = makeRegistry(t, options);
  write(registry);
  return reader(t, registry)();
}

const BLOCKS = ['launch', 'integration', 'push', 'all', 'none'];
const sql = (registry, text) => registry.exec(`PRAGMA ignore_check_constraints = 1; ${text}`);

test('D1: each instruction in force, by id, with every field, for each scope and each word of blocks', (t) => {
  const value = read(t, (registry) => {
    liveRun(registry);
    addInstruction(registry, 5, { blocks: 'none', scope: 'plans', targets: '[1,9]', ends: 9e12, at: T + 5, words: 'One.\nTwo.' });
    addInstruction(registry, 2, { blocks: 'integration', scope: 'repo', targets: JSON.stringify([REPO]) });
    BLOCKS.forEach((blocks, index) => addInstruction(registry, 10 + index, { blocks }));
  });
  const [repo, plans, ...all] = value.instructions;
  const sessions = [{ address: 'S1', name: 'MAIN', acknowledged: null, owes: true }, { address: 'S2', name: 'RUN-S2', acknowledged: null, owes: true }];
  const words = 'Nothing is cut until the frost is over.';
  assert.deepEqual(repo, {
    id: 'I2', words, scope: 'repo', blocks: 'integration', since: T, ends: null, readable: true, targets: [REPO], sessions,
  });
  assert.deepEqual(plans, {
    id: 'I5', words: 'One.\nTwo.', scope: 'plans', blocks: 'none', since: T + 5, ends: 9e12, readable: true,
    targets: [`pruning (${REPO})`, '9'], sessions: [sessions[1]],
  });
  assert.deepEqual(all.map((one) => [one.id, one.scope, one.blocks, one.since, one.targets, one.sessions.length]),
    BLOCKS.map((blocks, index) => [`I${10 + index}`, 'all', blocks, T, [], 2]));
});

test('D1: without an instruction there is none, and a registry of schema 2 is read without the tables that it has not', (t) => {
  for (const schema of [2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    const registry = makeRegistry(t, { schema });
    made.interrupted(registry);
    const value = reader(t, registry)();
    assert.deepEqual([value.instructions, value.stuck[0].held, value.waiting], [[], null, []], `schema ${schema}`);
  }
});

test('D2: one lifted or expired is never shown; one whose end passes leaves, with what it held, without a write', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T });
  const registry = makeRegistry(t);
  made.interrupted(registry);
  addInstruction(registry, 1, { state: 'lifted' });
  addInstruction(registry, 2, { state: 'expired' });
  addInstruction(registry, 3, { ends: T + 1000 });
  const overview = reader(t, registry);
  const before = overview();
  assert.deepEqual(before.instructions.map((one) => one.id), ['I3']);
  assert.deepEqual(before.stuck[0].held, { instruction: 'I3', ends: T + 1000 });
  t.mock.timers.setTime(T + 1000);
  const after = overview();
  assert.deepEqual([after.instructions, after.stuck[0].held], [[], null]);
});

test('D3: each open session of the scope, with what it has done; refused alone is no acknowledgement', (t) => {
  const value = read(t, (registry) => {
    orchestrator(registry);
    for (let id = 2; id <= 9; id += 1) {
      addPlan(registry, id, `plan-${id}`);
      addSession(registry, `S${id}`, id === 7 ? { repo: '/made/up/pear' } : {});
      addRun(registry, `S${id}`, id, { live: id === 8 ? 0 : 1 });
    }
    addAcknowledgement(registry, 1, 'S2', { acknowledged_at: T + 10, refused_at: T + 5 });
    addAcknowledgement(registry, 1, 'S3', { refused_at: T + 5 });
    addReport(registry, 'S4', 'done', 'none');
    addReport(registry, 'S5', 'done', 'none', { stale: 1 });
    // The last report that counts is the one asked, and it is not done.
    addReport(registry, 'S6', 'done', 'none');
    addReport(registry, 'S6', 'blocked', 'x', { version: 2 });
    close(registry, 'S9', T);
    addInstruction(registry, 1, { scope: 'repo', targets: JSON.stringify([REPO]) });
    addInstruction(registry, 2, { scope: 'plans', targets: '[2,7,8,9]' });
  });
  const [repo, plans] = value.instructions;
  assert.deepEqual(repo.sessions.map((one) => [one.address, one.acknowledged, one.owes]), [
    ['S1', null, true], ['S2', T + 10, false], ['S3', null, true], ['S4', null, false], ['S5', null, true], ['S6', null, true],
    ['S8', null, true],
  ]);
  // S7 is of another repository; the run of S8 on its plan is over, and S9 is closed.
  // S2 has acknowledged the first one, not this one.
  assert.deepEqual(plans.sessions.map((one) => [one.address, one.acknowledged, one.owes]), [['S2', null, true], ['S7', null, true]]);
});

/** The orchestrator, in the made-up repository, and `pruning` in the queue of a git repository. */
function waiting(t, { gone = false, requires = '', schema } = {}) {
  const registry = makeRegistry(t, { schema });
  orchestrator(registry, { gone });
  const repo = makeRepo(t);
  addQueued(registry, 4, 'pruning', { repo: repo.dir, revision: repo.plan('pruning', requires), at: T });
  const overview = reader(t, registry);
  const entry = () => overview().queue[0];
  return { registry, repo, overview, entry };
}

const wait = (entry) => [entry.wait, entry.held?.instruction ?? null, entry.next];
const scoped = (scope, target) => ({ scope, targets: JSON.stringify(target === undefined ? [] : [target]) });

// Before schema 6, the repository of the orchestrator holds too.
test('D4: a queued plan is held by each scope that covers it, says by which and until when, and never waits for the human', (t) => {
  const { registry, repo, overview, entry } = waiting(t, { schema: 5 });
  for (const [scope, held] of [
    [scoped('all'), true], [scoped('repo', repo.dir), true], [scoped('plans', 4), true], [scoped('repo', REPO), true],
    [scoped('repo', '/made/up/pear'), false], [scoped('plans', 5), false],
  ]) {
    registry.exec('DELETE FROM instruction');
    addInstruction(registry, 3, { ...scope, ends: 9e12 });
    assert.deepEqual(wait(entry()), held ? ['instruction', 'I3', 'nobody'] : [null, null, 'orchestrator'], `${scope.scope} ${scope.targets}`);
    assert.deepEqual(entry().held, held ? { instruction: 'I3', ends: 9e12 } : null);
    assert.deepEqual(overview().waiting, []);
  }
});

test('D4: only launch and all hold a start', (t) => {
  const { registry, entry } = waiting(t);
  addInstruction(registry, 1);
  for (const blocks of BLOCKS) {
    registry.exec(`UPDATE instruction SET blocks = '${blocks}'`);
    assert.equal(entry().wait, ['launch', 'all'].includes(blocks) ? 'instruction' : null, blocks);
  }
});

test('D4: an instruction on the repository of the orchestrator holds no longer once it is gone, one on that of the plan still does', (t) => {
  const { registry, repo, entry } = waiting(t, { gone: true });
  addInstruction(registry, 1, scoped('repo', REPO));
  assert.deepEqual(wait(entry()), [null, null, 'restart']);
  addInstruction(registry, 2, scoped('repo', repo.dir));
  assert.deepEqual(wait(entry()), ['instruction', 'I2', 'nobody']);
});

test('D4: of two instructions the first by id is named, and the next one once it has ended', (t) => {
  const { registry, entry } = waiting(t);
  addInstruction(registry, 8);
  addInstruction(registry, 3, scoped('plans', 4));
  assert.equal(entry().held.instruction, 'I3');
  registry.exec(`UPDATE instruction SET state = 'lifted' WHERE id = 3`);
  assert.equal(entry().held.instruction, 'I8');
});

test('D4: the wait comes after changed and prerequisite, and before the setting and the slots', (t) => {
  const { registry, repo, entry } = waiting(t, { requires: 'sowing' });
  addInstruction(registry, 1);
  writeFileSync(join(registry.dir, 'config.json'), 'not json');
  assert.deepEqual(wait(entry()), ['prerequisite', null, 'nobody']);
  addPlan(registry, 5, 'sowing', { repo: repo.dir, state: 'done' });
  assert.equal(entry().wait, 'instruction', 'before setting');
  writeFileSync(join(registry.dir, 'config.json'), '{"slots":1}');
  addSession(registry, 'S2');
  addRun(registry, 'S2', 5);
  assert.equal(entry().wait, 'instruction', 'before no-slot');
  repo.plan('pruning', 'other');
  assert.equal(entry().wait, 'changed');
  registry.exec(`UPDATE plan SET repo = '/made/up/pear' WHERE id = 4`);
  assert.equal(entry().wait, 'unreadable');
});

test('D5: an interrupted session that is held keeps its cause and who moves', (t) => {
  for (const [options, instruction, held] of [
    [{}, scoped('all'), true], [{}, scoped('repo', REPO), true], [{}, scoped('plans', 1), true], [{ noGo: true }, scoped('all'), true],
    // Its run is over: it is no longer one of the plan, and the orchestrator has none.
    [{ over: true }, scoped('plans', 1), false], [{}, scoped('plans', 2), false], [{}, { blocks: 'push' }, false],
  ]) {
    const value = read(t, (registry) => {
      made.interrupted(registry, options);
      addInstruction(registry, 3, { ...instruction, ends: 9e12 });
    });
    const [stuck] = value.stuck;
    assert.deepEqual([stuck.cause, stuck.next, stuck.held], ['interrupted', options.noGo ? 'go' : 'orchestrator',
      held ? { instruction: 'I3', ends: 9e12 } : null], `${JSON.stringify(options)} ${JSON.stringify(instruction)}`);
  }
});

test('D5: a session of another repository than the orchestrator is held by an instruction on either, while it lives', (t) => {
  const of = (gone, target) => read(t, (registry) => {
    made.interrupted(registry, { gone });
    registry.exec(`UPDATE session SET repo = '/made/up/pear' WHERE address = 'S2'`);
    addInstruction(registry, 1, scoped('repo', target));
  }, { schema: 5 }).stuck[0].held?.instruction ?? null;
  assert.deepEqual([of(false, REPO), of(true, REPO), of(true, '/made/up/pear')], ['I1', null, 'I1']);
});

test('D5: no other cause of Stuck has the line', (t) => {
  for (const situation of ['startFailed', 'decisionToApply', 'failedTwice', 'reportBlocked', 'reportQuestion']) {
    const value = read(t, (registry) => {
      made[situation](registry);
      addInstruction(registry, 1);
    });
    assert.deepEqual(value.stuck.map((one) => [one.cause !== 'interrupted', one.held]), [[true, null]], situation);
  }
});

const unacknowledged = (value) => value.waiting.filter((one) => one.kind === 'unacknowledged');
const told = { signalled: 1 };

/** S2 is late for I1 and I2, and jorch has told the human with the notice 3. */
function lateRun(registry) {
  liveRun(registry);
  addInstruction(registry, 1);
  addInstruction(registry, 2, { ends: 9e12 });
  addNotice(registry, 'S2', 'instruction', 'I2', { id: 1, at: T + 20, ...told });
  addNotice(registry, 'S2', 'instruction', 'I1', { id: 2, at: T + 30, ...told });
  addNotice(registry, 'H', 'late', 'S2', { id: 3 });
}

test('D6: a session that is late, of which the human is told, waits last, with its late instructions and the oldest notice', (t) => {
  const value = read(t, (registry) => {
    lateRun(registry);
    addGate(registry, 'S2', { plan: 1 });
    // A plan of the queue that waits for the human: there is no repository to read.
    addQueued(registry, 4, 'liming', { repo: '/made/up/pear', revision: 'a1' });
    // The orchestrator too, told by an earlier number.
    addNotice(registry, 'S1', 'instruction', 'I1', { id: 4, ...told });
    addNotice(registry, 'H', 'late', 'S1', { id: 0 });
  }, { schema: 5 });
  assert.deepEqual(value.waiting.map((one) => one.kind), ['gate', 'plan', 'unacknowledged', 'unacknowledged']);
  assert.deepEqual(unacknowledged(value), [
    { kind: 'unacknowledged', address: 'S1', name: 'MAIN', orchestrator: true, instructions: ['I1'], notice: 0, since: T },
    { kind: 'unacknowledged', address: 'S2', name: 'RUN-S2', orchestrator: false, instructions: ['I1', 'I2'], notice: 3, since: T + 20 },
  ]);
});

test('D6: it leaves when the session acknowledges, when the instructions end, and when the late is handled', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T });
  for (const [name, leave] of [
    // As jorch does at an acknowledgement.
    ['acknowledged', (registry) => {
      for (const id of [1, 2]) addAcknowledgement(registry, id, 'S2');
      registry.exec(`UPDATE notice SET handled = 1 WHERE kind = 'instruction'`);
    }],
    ['ended', (registry) => registry.exec(`UPDATE instruction SET ends = ${T}`)],
    ['lifted', (registry) => registry.exec(`UPDATE instruction SET state = 'lifted'`)],
    ['handled', (registry) => registry.exec(`UPDATE notice SET handled = 1 WHERE kind = 'late'`)],
  ]) {
    const registry = makeRegistry(t);
    lateRun(registry);
    const overview = reader(t, registry);
    assert.equal(unacknowledged(overview()).length, 1);
    leave(registry);
    assert.deepEqual(unacknowledged(overview()), [], name);
  }
});

test('D6: nothing waits without both notices, nor for a session that no longer runs', (t) => {
  for (const [name, spoil] of [
    ['not yet signalled, while late for a report', `UPDATE notice SET signalled = 0 WHERE kind = 'instruction'`],
    ['no late', `DELETE FROM notice WHERE kind = 'late'`],
    ['a late for another reader', `UPDATE notice SET recipient = 'S0' WHERE kind = 'late'`],
    ['a late of another session', `UPDATE notice SET object = 'S1' WHERE kind = 'late'`],
    ['interrupted', `UPDATE session SET process = '${dead()}' WHERE address = 'S2'`],
    ['failed start', `UPDATE session SET state = 'launched', holder = '${dead()}', deadline = 0, process = NULL WHERE address = 'S2'`],
    ['closed', `UPDATE session SET state = 'closed' WHERE address = 'S2'`],
  ]) {
    const value = read(t, (registry) => {
      lateRun(registry);
      registry.exec(spoil);
    });
    assert.deepEqual(unacknowledged(value), [], name);
  }
});

test('D6: two late notices about one session give one entry, with the lowest number', (t) => {
  const value = read(t, (registry) => {
    lateRun(registry);
    addNotice(registry, 'H', 'late', 'S2', { id: 8 });
  });
  assert.deepEqual(unacknowledged(value).map((one) => [one.address, one.notice]), [['S2', 3]]);
});

test('D7: targets that are no list, or a word outside the lists, break nothing, are told as they are, and hold nothing', (t) => {
  for (const [column, word, covered] of [
    ['targets', 'not json', false], ['targets', '{"a":1}', false], ['scope', 'orchard', false], ['blocks', 'harvest', true],
  ]) {
    const value = read(t, (registry) => {
      made.interrupted(registry);
      addInstruction(registry, 1);
      sql(registry, `UPDATE instruction SET ${column} = '${word}'`);
    });
    const [one] = value.instructions;
    assert.equal(column === 'targets' ? one.targets[0] : one[column], word);
    assert.equal(one.readable, column === 'blocks', word);
    assert.equal(one.sessions.length > 0, covered, word);
    assert.equal(value.stuck[0].held, null, word);
  }
});
