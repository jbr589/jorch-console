// The yes of the human to the work of a run before it is merged: when the console says "accepted", each way of losing it, and what
// it says of a run that waits for it. The registries are made here, as jorch writes them, and the repository and worktree are real.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import { readRun } from '../server/run.mjs';
import * as made from './support/registry.mjs';
import { realRun } from './support/real-registry.mjs';

const { T, dead, makeRegistry, addGate, addGo, addIntegration, addPlan, addReport, addRun, addSession } = made;
const YES = { state: 'decided', answer: 'Accept it (Recommended)', decision: 'accept', decided_at: T + 20 };
const UNTRIED = { state: 'decided', answer: 'Merge it without trying it', decision: 'merge-untried', decided_at: T + 20 };
const NO = { state: 'decided', answer: 'Not as it is', decision: null, decided_at: T + 30 };
const OPTIONS = '[["Accept it (Recommended)","accept","This commit may be merged."],["Not as it is",null,"Nothing is merged."]]';

/** A question of acceptance of S2 about the commit `subject`, asked and not answered unless `row` says so. */
const ask = ({ registry, revision }, id, subject, row = {}) => addGate(registry, row.session ?? 'S2', {
  id, type: 'acceptance', plan: 1, revision, target: 'pruning', subject, question: 'Accept the work of plan pruning?',
  options: OPTIONS, ...row,
});

/** The live run of `pruning`, checked green, with its go, in a real repository and its worktree. */
function run(t, options = {}) {
  const registry = makeRegistry(t);
  made.liveRun(registry, { run: { task: 'done' }, ...options });
  return realRun(t, registry);
}
const goAgain = ({ registry, revision }, at, row = {}) => addGo(registry, 1, at, { id: 3, revision, ...row });

function read(t, registry, reader = readRun) {
  const open = openRegistry({ dir: registry.dir });
  t.after(() => open.close());
  const result = reader(open, 'S2');
  assert.equal(result.status, 'ok');
  return result.value;
}
const acceptance = (t, registry) => read(t, registry).acceptance;
const holds = (gate) => ({ waiting: false, accepted: gate, unread: false });

test('accepted: the yes of the human to the commit of the worktree, since the last go', (t) => {
  const work = run(t);
  ask(work, 2, work.head, YES);
  assert.deepEqual(acceptance(t, work.registry), holds('G2'));
});

test('merge untried: a yes to merge without trying holds as one to accept, and says which it is', (t) => {
  const work = run(t);
  ask(work, 2, work.head, UNTRIED);
  assert.deepEqual(acceptance(t, work.registry), { waiting: false, accepted: 'G2', untried: true, unread: false });
  // The gate says it too, and no other gate: not a yes to accept, nor the same word on a question of another type.
  ask(work, 3, work.head, YES);
  addGate(work.registry, 'S2', { id: 4, plan: 1, ...UNTRIED });
  assert.deepEqual(acceptance(t, work.registry), holds('G3'));
  assert.deepEqual(read(t, work.registry).gates.map((gate) => [gate.gate, gate.untried]),
    [['G2', true], ['G3', undefined], ['G4', undefined]]);
});

// Each of these follows a yes that holds, and takes it back.
const LOST = {
  'a commit made since': ({ commit }) => commit(),
  'another branch at the same commit': ({ git }) => git('checkout', '--quiet', '-b', 'other'),
  'a detached head at the same commit': ({ git }) => git('checkout', '--quiet', '--detach'),
  'a plan changed on the trunk': ({ repo }) => repo.plan('pruning', 'mulching'),
  'a plan gone from the trunk': ({ repo }) => {
    repo.git('rm', '--quiet', 'docs/plans/pruning.md');
    repo.commit();
  },
  'a new go': (work) => goAgain(work, T + 40),
  'a go given at the time of the yes': (work) => goAgain(work, T + 20),
  'a go of the plan at another revision since': (work) => goAgain(work, T + 40, { revision: 'd4e5f6' }),
  'a go withdrawn': ({ registry }) => registry.exec("UPDATE plan SET state = 'no go'"),
  'a plan authorized at another revision': ({ registry }) => registry.exec("UPDATE plan SET revision = 'd4e5f6'"),
  'a run that is over': ({ registry }) => registry.exec('UPDATE run SET live = 0'),
  'a report of the run, which then merges nothing': ({ registry }) =>
    registry.exec("UPDATE session SET state = 'reported' WHERE address = 'S2'"),
  'the commit merged already': ({ registry, head }) => addIntegration(registry, 'S2', 'integrated', { head }),
  'the commit pushed already': ({ registry, head }) => addIntegration(registry, 'S2', 'pushed', { head }),
  'the merge of the commit reverted': ({ registry, head }) => addIntegration(registry, 'S2', 'reverted', { head }),
  'a “Not as it is” since': (work) => ask(work, 3, work.head, NO),
  'a “Keep it waiting” since': (work) => ask(work, 3, work.head, { ...NO, answer: 'Keep it waiting', decision: 'not-yet' }),
  'a question that has lapsed since': (work) => ask(work, 3, work.head, { state: 'lapsed' }),
  'a question answered since, not judged yet': (work) =>
    ask(work, 3, work.head, { answer: 'Accept it (Recommended)', tool_use: 'call-1', decided_at: T + 40 }),
};
for (const [way, lose] of Object.entries(LOST)) {
  for (const [kind, yes, said] of [['accepted', YES, holds('G2')], ['merge untried', UNTRIED, { ...holds('G2'), untried: true }]]) {
    test(`${kind}: not after ${way}`, (t) => {
      const work = run(t);
      ask(work, 2, work.head, yes);
      assert.deepEqual(acceptance(t, work.registry), said);
      lose(work);
      assert.equal(acceptance(t, work.registry), undefined);
    });
  }
}

test('accepted: still, while a new go is asked, and answered but not judged yet', (t) => {
  const work = run(t);
  ask(work, 2, work.head, YES);
  goAgain(work, null, { state: 'asked', answer: null, decision: null });
  assert.deepEqual(acceptance(t, work.registry), holds('G2'));
  work.registry.exec(`UPDATE gate SET answer = 'Give the go', tool_use = 'call-2', decided_at = ${T + 40} WHERE id = 3`);
  assert.deepEqual(acceptance(t, work.registry), holds('G2'));
});

test('accepted: not after a question asked since, for which the run waits', (t) => {
  const work = run(t);
  ask(work, 2, work.head, YES);
  ask(work, 3, work.head);
  assert.deepEqual(acceptance(t, work.registry), { waiting: true, accepted: null, unread: false });
});

test('accepted: not for a yes to another revision, to another plan or to another commit, nor without any', (t) => {
  const work = run(t);
  assert.equal(acceptance(t, work.registry), undefined);
  addPlan(work.registry, 2, 'mulching');
  ask(work, 2, work.head, { ...YES, revision: 'd4e5f6' });
  ask(work, 3, work.head, { ...YES, plan: 2, target: 'mulching' });
  ask(work, 4, 'a'.repeat(40), YES);
  assert.equal(acceptance(t, work.registry), undefined);
});

test('accepted: the last word on this commit counts, whoever of the plan has asked, and no word on anything else', (t) => {
  const work = run(t);
  const { registry, revision, head } = work;
  addSession(registry, 'S3', { process: dead() });
  ask(work, 2, head, NO);
  ask(work, 3, head, { ...YES, session: 'S3' });
  ask(work, 4, 'a'.repeat(40), NO);
  // A question of another type says nothing of the work, whatever its subject.
  addGate(registry, 'S2', { id: 5, plan: 1, revision, subject: head });
  // Nor does the go of another plan, or the merge of another run.
  addPlan(registry, 2, 'mulching');
  addGo(registry, 2, T + 40, { id: 6, revision });
  addIntegration(registry, 'S3', 'integrated', { head });
  assert.deepEqual(acceptance(t, registry), holds('G3'));
});

test('accepted: unknown, and not claimed, when git cannot say where the worktree or the plan is', (t) => {
  const unread = { waiting: false, accepted: null, unread: true };
  for (const lose of [
    "UPDATE worktree SET path = '/made/up/nowhere'",
    "UPDATE worktree SET state = 'removed'",
    "UPDATE plan SET repo = '/made/up/nowhere'; UPDATE repo SET path = '/made/up/nowhere'",
  ]) {
    const work = run(t);
    ask(work, 2, work.head, YES);
    work.registry.exec(lose);
    assert.deepEqual(acceptance(t, work.registry), unread, lose);
  }
});

test('waits for the yes: only with its own question unanswered, by a session that is there', (t) => {
  const waiting = { waiting: true, accepted: null, unread: false };
  const asked = run(t);
  ask(asked, 2, asked.head);
  assert.deepEqual(acceptance(t, asked.registry), waiting);
  asked.registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S2'`);
  assert.equal(acceptance(t, asked.registry), undefined);

  const answered = run(t);
  ask(answered, 2, answered.head, { answer: 'Not as it is', tool_use: 'call-1', decided_at: T + 40 });
  assert.equal(acceptance(t, answered.registry), undefined);

  const other = run(t);
  addSession(other.registry, 'S3');
  ask(other, 2, other.head, { session: 'S3' });
  addGate(other.registry, 'S2', { id: 3, plan: 1 });
  assert.equal(acceptance(t, other.registry), undefined);
});

test('commit to try: given with a question of acceptance, and with no other gate', (t) => {
  const work = run(t);
  const { registry, head } = work;
  ask(work, 2, head);
  addGate(registry, 'S2', { id: 3, plan: 1 });
  made.addEvent(registry, T + 15, 'S1', 'launch', 'S2');
  const commits = (gates) => gates.map(({ gate, commit }) => [gate, commit]);
  assert.deepEqual(commits(read(t, registry).gates), [['G2', head], ['G3', undefined]]);
  assert.deepEqual(commits(read(t, registry, readOverview).waiting), [['G2', head], ['G3', undefined]]);
  assert.equal('commit' in read(t, registry).go, false);
});

test('commit to try: of a talk, the commit alone, without the tests that jorch names under it', (t) => {
  const registry = makeRegistry(t);
  made.orchestrator(registry);
  // As jorch writes the question of a talk: its commit, then one line for each test that it names, and no plan.
  const subjects = { S3: ['c3c3c3', 'test/graft.test.mjs', 'test/prune.test.mjs'], S4: ['d4d4d4', 'test/graft.test.mjs'], S5: ['e5e5e5'] };
  for (const [index, [address, subject]] of Object.entries(subjects).entries()) {
    addSession(registry, address, { type: 'talk' });
    addGate(registry, address, { id: index + 1, type: 'acceptance', target: address, subject: subject.join('\n'), options: OPTIONS });
  }
  const { waiting } = read(t, registry, readOverview);
  assert.deepEqual(waiting.map((one) => [one.address, one.commit]), [['S3', 'c3c3c3'], ['S4', 'd4d4d4'], ['S5', 'e5e5e5']]);
  assert.doesNotMatch(JSON.stringify(waiting), /test\.mjs/);
});

test('running and plans: a run that waits for the yes says so, and only that one', (t) => {
  const work = run(t);
  const { registry, head } = work;
  // Another run waits beside it, for something else.
  addPlan(registry, 2, 'mulching');
  addSession(registry, 'S3');
  addRun(registry, 'S3', 2);
  addGate(registry, 'S3', { id: 9, plan: 2 });
  const states = () => {
    const { running, plans } = read(t, registry, readOverview);
    return [running.map((one) => [one.address, one.state, one.waitsForYes]), plans.map((plan) => plan.run?.waitsForYes)];
  };
  const others = (second) => [['S1', 'active', undefined], second, ['S3', 'waiting', undefined]];
  addGate(registry, 'S2', { id: 2, plan: 1 });
  assert.deepEqual(states(), [others(['S2', 'waiting', undefined]), [undefined, undefined]]);
  ask(work, 3, head);
  // The plans come by name: `pruning` has the lower number, and its run is first.
  assert.deepEqual(states(), [others(['S2', 'waiting', true]), [undefined, true]]);
  registry.exec(`UPDATE gate SET answer = 'Not as it is', tool_use = 'call-1' WHERE id = 3`);
  assert.deepEqual(states(), [others(['S2', 'waiting', undefined]), [undefined, undefined]]);
});

test('plans: a run that is dead does not wait for the yes, whatever it has asked', (t) => {
  const work = run(t, { session: { process: dead() } });
  ask(work, 2, work.head);
  const { plans, stuck } = read(t, work.registry, readOverview);
  assert.deepEqual([plans[0].run.state, plans[0].run.waitsForYes, stuck[0].gateOpen], ['interrupted', undefined, true]);
});

test('running: a merge refused for lack of the yes is told apart from the other refusals', (t) => {
  const { registry } = run(t);
  const last = () => {
    const [, one] = read(t, registry, readOverview).running;
    return [one.integration, one.notAccepted];
  };
  addIntegration(registry, 'S2', 'refused', { evidence: '{"code":"not-accepted","reason":"made up"}' });
  assert.deepEqual(last(), ['refused', true]);
  for (const evidence of ['{"code":"tests-red","reason":"made up"}', 'not json', null]) {
    addIntegration(registry, 'S2', 'refused', { evidence });
    assert.deepEqual(last(), ['refused', undefined], String(evidence));
  }
  // A merge that is at work holds what it was asked with, not a refusal.
  addIntegration(registry, 'S2', 'prepared', { evidence: '{"code":"not-accepted","reason":"made up"}' });
  assert.deepEqual(last(), ['prepared', undefined]);
});

// The decisions of an arbitration that are to be applied, and some that are not: of findings, of the ceiling, of an update.
const APPLIED = ['withdraw', 'abandon'];
const NOT_APPLIED = ['deliver', 'over', 'wait', 'set', 'update', null];
const arbitrate = (registry, decision) => addGate(registry, 'S2', { ...made.DECIDED, id: 7, plan: 1, subject: 'graft', decision });

test('decision to apply: only a go to withdraw or a plan to abandon, and after any other yes the run works', (t) => {
  for (const decision of [...APPLIED, ...NOT_APPLIED]) {
    const registry = makeRegistry(t);
    made.liveRun(registry);
    arbitrate(registry, decision);
    const { stuck, running } = read(t, registry, readOverview);
    const applied = APPLIED.includes(decision);
    assert.deepEqual(stuck.map((one) => [one.address, one.cause]), applied ? [['S2', 'decision']] : [], String(decision));
    assert.deepEqual(running.map((one) => one.address), applied ? ['S1'] : ['S1', 'S2'], String(decision));
  }
});

test('decision to apply: without its go, a run is held until its go is withdrawn or its plan abandoned, not after another yes', (t) => {
  for (const decision of [...APPLIED, ...NOT_APPLIED]) {
    const registry = makeRegistry(t);
    made.liveRun(registry, { run: { task: 'done' } });
    addReport(registry, 'S2', 'blocked');
    registry.exec("UPDATE plan SET state = 'no go'");
    arbitrate(registry, decision);
    assert.deepEqual(read(t, registry).noGo, { decided: APPLIED.includes(decision) }, String(decision));
    const [stuck] = read(t, registry, readOverview).stuck;
    assert.equal(stuck.next, APPLIED.includes(decision) ? 'orchestrator' : 'go', String(decision));
  }
});

test('decision to apply: a handover is given up for it, and goes on after another yes', (t) => {
  for (const decision of [...APPLIED, ...NOT_APPLIED]) {
    const registry = makeRegistry(t);
    made.runHandingOver(registry);
    arbitrate(registry, decision);
    const goesOn = !APPLIED.includes(decision);
    assert.equal(read(t, registry).handover.goesOn, goesOn, String(decision));
    const { running, stuck } = read(t, registry, readOverview);
    const outgoing = [...running, ...stuck].find((one) => one.address === 'S2');
    assert.equal(outgoing.handover.goesOn, goesOn, String(decision));
  }
});
