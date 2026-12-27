// What the pages say of a run without its go, of a plan whose run is stuck, of a run that jorch is closing and of a session opened
// again after its run, on made-up registries.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import { readRun } from '../server/run.mjs';
import * as made from './support/registry.mjs';

const { T, addGate, addInstruction, addNotice, addPlan, addReport, addRun, addSession, alive, dead, liveRun, makeRegistry } = made;
const FAR = 9_000_000_000_000;

function read(t, registry) {
  const reader = openRegistry({ dir: registry.dir });
  t.after(() => reader.close());
  const overview = readOverview(reader);
  assert.equal(overview.status, 'ok');
  return { ...overview.value, page: (address = 'S2') => readRun(reader, address).value };
}

/** A yes to the closure of `address`, not carried out, unless `row` says otherwise. */
const closeIt = (registry, row, address = 'S2') => addGate(registry, address, {
  plan: 1, ...made.CLOSURE, target: address, answer: 'Close it (Recommended)', decision: 'close', decided_at: T + 60, ...row,
});

test('D1: a live run whose plan is no go says so, on Sessions and on its page, and no other run does', (t) => {
  const said = (options) => {
    const registry = makeRegistry(t);
    liveRun(registry, options);
    const value = read(t, registry);
    return [value.running[1].noGo, value.page().noGo];
  };
  assert.deepEqual(said({ plan: { state: 'no go' } }), [true, { decided: false }]);
  assert.deepEqual(said({}), [undefined, undefined]);
  assert.deepEqual(said({ plan: { state: 'no go' }, run: { live: 0 } }), [undefined, undefined]);
});

test('D1: on the page of the run, what the human has decided of the session is that of Sessions', (t) => {
  // In a blocked report, unless `session`, `report` or `gates` say otherwise.
  const decided = ({ session, report, gates = [], other } = {}) => {
    const registry = makeRegistry(t);
    liveRun(registry, { session: { state: 'reported', turn: 0, ...session }, plan: { state: 'no go' } });
    addReport(registry, 'S2', 'blocked', undefined, report);
    for (const row of gates) closeIt(registry, row);
    if (other) closeIt(registry, {}, 'S1');
    return read(t, registry).page().noGo.decided;
  };
  assert.equal(decided(), false);
  assert.equal(decided({ gates: [{}] }), true);
  assert.equal(decided({ gates: [{}], session: { turn: 1 } }), true);
  assert.equal(decided({ gates: [{}], session: { process: dead() } }), true);
  assert.equal(decided({ gates: [{}], session: { process: dead(), turn: 1 } }), false);
  assert.equal(decided({ gates: [{}], session: { state: 'active' } }), false);
  assert.equal(decided({ gates: [{}], report: { stale: 1 } }), false);
  assert.equal(decided({ gates: [{ executed: 1 }] }), false);
  assert.equal(decided({ gates: [{ decision: null }] }), false);
  assert.equal(decided({ gates: [{ state: 'lapsed' }] }), false);
  // The last question of the closure alone counts, and that of this session.
  assert.equal(decided({ gates: [{}, { answer: 'Keep it open', decision: null }] }), false);
  assert.equal(decided({ gates: [{ answer: 'Keep it open', decision: null }, {}] }), true);
  assert.equal(decided({ other: true }), false);
  // A later gate of another type is no question of the closure.
  const later = makeRegistry(t);
  liveRun(later, { session: { state: 'reported', turn: 0 }, plan: { state: 'no go' } });
  addReport(later, 'S2', 'blocked');
  closeIt(later);
  addGate(later, 'S2', { plan: 1, ...made.CHOSEN });
  assert.equal(read(t, later).page().noGo.decided, true);
  const arbitrated = makeRegistry(t);
  made.decisionToApply(arbitrated);
  arbitrated.exec("UPDATE plan SET state = 'no go'");
  assert.deepEqual(read(t, arbitrated).page().noGo, { decided: true });
});

test('D1: on the page of a relieved run, neither the yes nor the report of a former session is that of the present one', (t) => {
  const decided = (closed, reported) => {
    const registry = makeRegistry(t);
    made.runRelieved(registry);
    registry.exec("UPDATE plan SET state = 'no go'; UPDATE session SET state = 'reported', turn = 0 WHERE address = 'S4'; DELETE FROM report");
    closeIt(registry, {}, closed);
    addReport(registry, reported, 'blocked');
    return read(t, registry).page('S4').noGo.decided;
  };
  assert.equal(decided('S4', 'S4'), true);
  assert.equal(decided('S2', 'S4'), false);
  assert.equal(decided('S4', 'S2'), false);
});

test('D2: a plan that runs has the cause of its live run that is stuck, and no other plan has', (t) => {
  const cause = (situation, options, change) => {
    const registry = makeRegistry(t);
    situation(registry, options);
    if (change) registry.exec(change);
    return read(t, registry).plans[0].run.cause;
  };
  assert.equal(cause(made.failedTwice), 'failed-twice');
  assert.equal(cause(made.interrupted), 'interrupted');
  assert.equal(cause(made.reportBlocked), 'blocked');
  assert.equal(cause(made.liveRun), undefined);
  assert.equal(cause(made.interrupted, {}, "UPDATE plan SET state = 'no go'"), undefined);
  assert.equal(cause(made.interrupted, {}, "UPDATE plan SET state = 'done'"), undefined);
  assert.equal(cause(made.interrupted, {}, 'UPDATE run SET live = 0'), undefined);
});

/**
 * The run of `pruning` in S2, reported and dead, whose blocked report the human has answered by a yes to its closure: jorch is
 * closing it. `session`, `plan` and `run` change its rows.
 */
function closing(t, { gone, session, plan, run, gate = {}, report = 'blocked' } = {}) {
  const registry = makeRegistry(t);
  liveRun(registry, { gone, plan, run, session: { state: 'reported', turn: 0, process: dead(), background: '["a"]', ...session } });
  if (report) addReport(registry, 'S2', report);
  if (gate) closeIt(registry, gate);
  return registry;
}

/** Where S2 is: at rest or working, with its state, or stuck, with its cause. */
function where(t, registry) {
  const { stuck, running, plans, page } = read(t, registry);
  const found = stuck.find((one) => one.address === 'S2');
  if (found) return `stuck ${found.cause}`;
  const card = running.find((one) => one.address === 'S2');
  const run = page();
  // The plan and the page of the run say the same.
  assert.deepEqual([plans[0].run.state, plans[0].run.cause, run.shown, run.observed], [card.state, undefined, card.state, null]);
  return `${card.works ? 'working' : 'at rest'} ${card.state}`;
}
const CLOSING = 'at rest reported';
const STUCK = 'stuck interrupted';

test('D4: a run that jorch is closing is at rest with its stored state, on Sessions, Plans and its page, whatever its background', (t) => {
  const registry = closing(t);
  assert.equal(where(t, registry), CLOSING);
  const [, card] = read(t, registry).running;
  assert.equal(card.background, 0);
  assert.equal(read(t, registry).page().stored, 'reported');
  // With its plan done, too.
  assert.equal(where(t, closing(t, { plan: { state: 'done' } })), CLOSING);
  // One that is alive is left as it is, and works by its background.
  assert.equal(where(t, closing(t, { session: { process: alive() }, report: 'done' })), 'working reported');
});

test('D4: a run that jorch is closing is not late to acknowledge an instruction, as one that is alive is', (t) => {
  const waits = (session) => {
    const registry = closing(t, { session });
    addInstruction(registry, 1);
    addNotice(registry, 'S2', 'instruction', 'I1', { signalled: 1 });
    addNotice(registry, 'H', 'late', 'S2');
    return read(t, registry).waiting.map((one) => [one.kind, one.address]);
  };
  assert.deepEqual(waits({}), []);
  assert.deepEqual(waits({ process: alive() }), [['unacknowledged', 'S2']]);
});

test('D4: the conditions look at the run, the last report and the gates of this session only', (t) => {
  // Beside S2, S3 has its own live run of a plan that runs, a later report than that of S2 and a question without an answer.
  const beside = (options) => {
    const registry = closing(t, options);
    addPlan(registry, 2, 'sowing');
    addSession(registry, 'S3');
    addRun(registry, 'S3', 2);
    addReport(registry, 'S3', 'blocked', 'none', { version: 2 });
    addGate(registry, 'S3', { plan: 2 });
    return registry;
  };
  const registry = beside({ plan: { state: 'done' }, gate: null, report: null });
  addReport(registry, 'S2', 'done', 'none', { acknowledged: 1 });
  assert.equal(where(t, registry), CLOSING);
  // The run of S3 does not stand for that of S2, whose plan is no go.
  assert.equal(where(t, beside({ plan: { state: 'no go' } })), STUCK);
});

test('D4: each condition of the rule, on the session, its run and its plan', (t) => {
  assert.equal(where(t, closing(t, { session: { state: 'active' } })), STUCK);
  assert.equal(where(t, closing(t, { session: { turn: 1 } })), STUCK);
  assert.equal(where(t, closing(t, { session: { turn: null } })), STUCK);
  for (const state of ['no go', 'queued', 'abandoned']) assert.equal(where(t, closing(t, { plan: { state } })), STUCK, state);
  const over = closing(t, { run: { live: 0 } });
  assert.deepEqual(read(t, over).stuck.map((one) => one.cause), ['interrupted']);
});

test('D4: a notice closure-needed of the session that is not handled brings it back', (t) => {
  const registry = closing(t);
  addNotice(registry, 'S0', 'closure-needed', 'S9');
  addNotice(registry, 'S0', 'interrupted', 'S2');
  assert.equal(where(t, registry), CLOSING);
  addNotice(registry, 'S0', 'closure-needed', 'S2');
  assert.equal(where(t, registry), STUCK);
  registry.exec('UPDATE notice SET handled = 1');
  assert.equal(where(t, registry), CLOSING);
});

test('D4: the yes to the closure is a closure gate of the session, not carried out', (t) => {
  assert.equal(where(t, closing(t, { gate: { executed: 1 } })), STUCK);
  assert.equal(where(t, closing(t, { gate: { decision: null } })), STUCK);
  assert.equal(where(t, closing(t, { gate: { type: 'arbitration' } })), 'stuck interrupted');
  const other = closing(t, { gate: null });
  closeIt(other, {}, 'S1');
  assert.equal(where(t, other), STUCK);
});

test('D4: without a yes, the plan done, the last report that counts done and acknowledged, and no gate asked', (t) => {
  const done = ({ plan = { state: 'done' }, reports = [['done', { acknowledged: 1 }]], asked } = {}) => {
    const registry = closing(t, { plan, gate: null, report: null });
    reports.forEach(([verdict, row], index) => addReport(registry, 'S2', verdict, 'none', { version: index + 1, ...row }));
    if (asked) addGate(registry, 'S2', { plan: 1, ...asked });
    return where(t, registry);
  };
  const acknowledged = { acknowledged: 1 };
  assert.equal(done(), CLOSING);
  assert.equal(done({ plan: { state: 'running' } }), STUCK);
  assert.equal(done({ reports: [] }), STUCK);
  assert.equal(done({ reports: [['done', {}]] }), STUCK);
  assert.equal(done({ reports: [['blocked', acknowledged]] }), 'stuck interrupted');
  assert.equal(done({ reports: [['done', { ...acknowledged, stale: 1 }]] }), STUCK);
  assert.equal(done({ reports: [['done', acknowledged], ['blocked', acknowledged]] }), STUCK);
  assert.equal(done({ reports: [['blocked', acknowledged], ['done', acknowledged]] }), CLOSING);
  assert.equal(done({ reports: [['done', acknowledged], ['blocked', { ...acknowledged, stale: 1 }]] }), CLOSING);
  assert.equal(done({ asked: {} }), STUCK);
  assert.equal(done({ asked: { asks: 0 } }), STUCK);
  assert.equal(done({ asked: { tool_use: 'call-1' } }), STUCK);
  assert.equal(done({ asked: { state: 'lapsed' } }), CLOSING);
});

test('D4: it ends once the time that jorch has set is past, and before one is set it needs an orchestrator', (t) => {
  assert.equal(where(t, closing(t, { session: { deadline: FAR } })), CLOSING);
  assert.equal(where(t, closing(t, { session: { deadline: Date.now() - 1000 } })), STUCK);
  assert.equal(where(t, closing(t, { gone: true, session: { deadline: FAR } })), CLOSING);
  assert.equal(where(t, closing(t, { gone: true })), STUCK);
  const none = closing(t);
  none.exec('DELETE FROM lease');
  assert.equal(where(t, none), STUCK);
});

test('D4: an orchestrator that is dead while another one relieves it is there, on Sessions and on the page', (t) => {
  const registry = makeRegistry(t);
  made.mainHandingOver(registry, { gone: true });
  addPlan(registry, 1, 'pruning');
  addSession(registry, 'S3', { state: 'reported', turn: 0, process: dead() });
  addRun(registry, 'S3', 1);
  closeIt(registry, {}, 'S3');
  const shown = () => {
    const { running, page } = read(t, registry);
    return [running.some((one) => one.address === 'S3'), page('S3').observed];
  };
  assert.deepEqual(shown(), [true, null]);
  registry.exec("UPDATE handover SET state = 'given-up'");
  assert.deepEqual(shown(), [false, 'interrupted']);
});

test('D5: a session opened again after its run was over says so, and nothing of the former work', (t) => {
  const registry = makeRegistry(t);
  liveRun(registry, { plan: { state: 'done' }, run: { task: 'done', failures: 1 } });
  made.addIntegration(registry, 'S2', 'refused', { evidence: '{"code":"not-accepted","reason":"made up"}' });
  addReport(registry, 'S2', 'done', 'none');
  const card = () => {
    const [, one] = read(t, registry).running;
    return [one.plan, one.over, one.task, one.integration, one.notAccepted, one.report];
  };
  assert.deepEqual(card(), ['pruning', undefined, { state: 'done', failures: 1 }, 'refused', true, { version: 1, verdict: 'done', stale: false }]);
  registry.exec("UPDATE run SET live = 0; UPDATE session SET state = 'active'");
  assert.deepEqual(card(), ['pruning', true, null, null, undefined, null]);
  registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S2'`);
  assert.deepEqual(read(t, registry).stuck.map((one) => [one.plan, one.over, one.run]), [['pruning', true, true]]);
  registry.exec('UPDATE run SET live = 1');
  assert.equal(read(t, registry).stuck[0].over, undefined);
});
