// The handovers: what the overview and the page of a run say while a new session relieves another one, once it has, and when it could
// not. The rows are those that jorch leaves, S1 being the orchestrator and S2 the run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { heirOf, lineOf } from '../server/handover.mjs';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import { readRun } from '../server/run.mjs';
import * as made from './support/registry.mjs';

const { T, makeRegistry, dead, addGate, addNotice, addRequest, addSession, addHandover, transfer } = made;

/** `see` and `run` read the registry that `write` has made: as it goes out, the rows of SQLite having no prototype. */
function setUp(t, write, ...options) {
  const registry = makeRegistry(t);
  write(registry, ...options);
  const reader = openRegistry({ dir: registry.dir });
  t.after(() => reader.close());
  const value = (result) => {
    assert.equal(result.status, 'ok');
    return result.value && JSON.parse(JSON.stringify(result.value));
  };
  return { ...registry, registry, see: () => value(readOverview(reader)), run: (address) => value(readRun(reader, address)) };
}
const states = (entries) => entries.map(({ address, state }) => `${address} ${state}`);
const GONE = () => ({ process: dead() });
const outgoing = (other, goesOn = true) => ({ role: 'outgoing', other, goesOn });
const incoming = (other, goesOn = true) => ({ role: 'incoming', other, goesOn });

// ---- The orchestrator ----

test('orchestrator: while it hands over it is still the one, and the next one is neither gone nor in charge', (t) => {
  const { registry, see } = setUp(t, made.mainHandingOver);
  addNotice(registry, 'S0', 'report', 'S9');
  const { waiting, stuck, running, relieved } = see();
  assert.deepEqual([waiting, stuck, relieved], [[], [], []]);
  assert.deepEqual(running.map((one) => [one.address, one.state, one.inbox, one.handover]),
    [['S1', 'active', 1, outgoing('S2')], ['S2', 'active', null, incoming('S1')]]);
});

test('orchestrator: dead while the next one takes over, there is nothing to run; dead for good, its resume comes first', (t) => {
  const { exec, see } = setUp(t, made.mainHandingOver, { gone: true });
  const first = see();
  assert.deepEqual([first.waiting, first.stuck, states(first.running)], [[], [], ['S1 handing-over', 'S2 active']]);
  const toResume = (message) => {
    const { waiting, stuck, running } = see();
    assert.deepEqual([waiting.map((one) => [one.kind, one.former, one.resume]), stuck], [[['orchestrator', 'S1', 'jorch resume S1']], []], message);
    assert.match(waiting[0].command, /^jorch start .* --replace$/);
    assert.deepEqual(running.map((one) => [one.address, one.handover]), [['S2', incoming('S1', false)]], message);
  };
  // Each reason for which jorch gives a handover up at its next look, the console having seen it before.
  exec(`UPDATE handover SET deadline = ${T}`);
  toResume('the deadline has passed');
  exec('UPDATE handover SET deadline = 9000000000000, outgoing_attempt = 7');
  toResume('another start of S1');
  exec("UPDATE handover SET outgoing_attempt = 0, state = 'given-up', reason = 'made up'");
  toResume('given up, and the next one not closed yet');
  exec(`UPDATE handover SET state = 'open', reason = NULL; UPDATE session SET process = '${dead()}' WHERE address = 'S2'`);
  toResume('the next one is dead');
});

test('orchestrator: a start that failed or a lease that is closed has no resume; nor has any before schema 5', (t) => {
  const failed = setUp(t, (registry) => {
    made.orchestrator(registry, { state: 'launched', holder: dead(), deadline: 9e12, process: null });
  });
  assert.deepEqual(failed.see().waiting.map((one) => [one.former, one.resume]), [['S1', null]]);
  const closed = setUp(t, made.orchestratorClosed);
  assert.deepEqual(closed.see().waiting.map((one) => [one.former, one.resume]), [['S2', null]]);
  for (const schema of [2, 3, 4, 5, 6, 7, 8, 9, 10]) {
    const registry = makeRegistry(t, { schema });
    made.orchestrator(registry, { gone: true });
    const reader = openRegistry({ dir: registry.dir });
    t.after(() => reader.close());
    assert.equal(readOverview(reader).value.waiting[0].resume, schema < 5 ? null : 'jorch resume S1', `schema ${schema}`);
  }
});

test('relieved: shown apart, alive or dead, with who relieved it and the command that closes it, and owed nothing by anybody', (t) => {
  const { registry, exec, see } = setUp(t, made.mainRelieved);
  made.addInstruction(registry, 1);
  const expected = [{ address: 'S1', name: 'MAIN', by: 'S2', command: 'jorch close S1' }];
  for (const process of [null, dead()]) {
    if (process) exec(`UPDATE session SET process = '${process}' WHERE address = 'S1'`);
    const { waiting, stuck, running, relieved, instructions } = see();
    assert.deepEqual([relieved, waiting, stuck], [expected, [], []]);
    assert.deepEqual(running.map((one) => [one.address, one.handover]), [['S2', null]]);
    assert.deepEqual(instructions[0].sessions.map((one) => [one.address, one.owes]), [['S1', false], ['S2', true]]);
  }
  made.close(registry, 'S1', T + 100);
  assert.deepEqual([see().relieved, see().closed], [[], []]);
  // Its row lost, it is still not one to restart.
  const alone = setUp(t, made.mainRelieved);
  alone.exec('DELETE FROM handover');
  assert.deepEqual(alone.see().relieved, [{ ...expected[0], by: null }]);
});

test('orchestrator: S3 has it after S2 had it after S1, both relieved and open', (t) => {
  const { registry, see } = setUp(t, made.mainRelieved);
  addSession(registry, 'S3', { name: 'MAIN', type: 'orchestrator' });
  addHandover(registry, 'S2', 'S3');
  transfer(registry, 'S2', 'S3');
  const { waiting, running, relieved } = see();
  assert.deepEqual([waiting, states(running), relieved.map((one) => [one.address, one.by])], [[], ['S3 active'], [['S1', 'S2'], ['S2', 'S3']]]);
});

test('acknowledgements: the next one owes none before the transfer, and one that is dead while relieved is not late', (t) => {
  const { registry, exec, see } = setUp(t, made.mainHandingOver);
  made.addInstruction(registry, 1);
  const owes = () => see().instructions[0].sessions.map((one) => [one.address, one.owes]);
  assert.deepEqual(owes(), [['S1', true], ['S2', false]]);
  addNotice(registry, 'S1', 'instruction', 'I1', { signalled: 1 });
  addNotice(registry, 'H', 'late', 'S1');
  assert.deepEqual(see().waiting.map((one) => one.kind), ['unacknowledged']);
  exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
  assert.deepEqual(see().waiting, []);
});

test('requests: nobody is sent to the window of an orchestrator that is dead while it is relieved', (t) => {
  const { registry, exec, see } = setUp(t, made.mainHandingOver);
  made.addPlan(registry, 1, 'pruning');
  addSession(registry, 'S3');
  made.addRun(registry, 'S3', 1);
  addRequest(registry, 1, { sender: 'S3', deadline: T + 1 });
  addNotice(registry, 'H', 'request-overdue', 'Q1');
  assert.deepEqual(see().waiting.map((one) => [one.kind, one.address]), [['request', 'S1']]);
  exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
  assert.deepEqual(see().waiting, []);
  transfer(registry, 'S1', 'S2');
  assert.deepEqual(see().waiting.map((one) => [one.kind, one.address]), [['request', 'S2']]);
});

test('closure: the question about a relieved session waits in the window of the one that asks, without a plan', (t) => {
  const { registry, see } = setUp(t, made.mainRelieved);
  addGate(registry, 'S2', { ...made.CLOSURE, target: 'S1', question: 'Close S1, the former orchestrator?', state: 'asked' });
  const { waiting } = see();
  assert.deepEqual(waiting.map(({ kind, type, address, plan }) => [kind, type, address, plan]), [['gate', 'closure', 'S2', null]]);
});

// ---- A run ----

test('run: two open sessions, one slot, and the plan has one line, of the session that has it', (t) => {
  const { registry, see, run } = setUp(t, made.runHandingOver);
  const during = see();
  assert.deepEqual([during.stuck, during.waiting, during.slots.holders], [[], [], [{ address: 'S2', plan: 'pruning' }]]);
  assert.deepEqual(during.running.map((one) => [one.address, one.plan, one.handover]),
    [['S1', null, null], ['S2', 'pruning', outgoing('S3')], ['S3', null, incoming('S2')]]);
  assert.equal(during.plans[0].run.address, 'S2');
  assert.deepEqual([run('S2').handover, run('S3')], [outgoing('S3'), undefined]);
  transfer(registry, 'S2', 'S3');
  const after = see();
  assert.deepEqual([after.stuck, after.slots.holders, states(after.running)], [[], [{ address: 'S3', plan: 'pruning' }], ['S1 active', 'S3 active']]);
  assert.deepEqual([after.plans[0].run.address, run('S2'), run('S3').handover], ['S3', { movedTo: 'S3' }, null]);
});

test('run: dead while the next one takes over, it is a handover in progress and not an interruption, on every page', (t) => {
  const { exec, see, run } = setUp(t, made.runHandingOver, { session: GONE() });
  const { stuck, running, plans } = see();
  assert.deepEqual([stuck, states(running), plans[0].run.state, run('S2').observed],
    [[], ['S1 active', 'S2 handing-over', 'S3 active'], 'handing-over', 'handing-over']);
  exec(`UPDATE handover SET deadline = ${T}`);
  const late = see();
  assert.deepEqual([late.stuck.map((one) => [one.address, one.cause]), run('S2').observed, late.plans[0].run.state],
    [[['S2', 'interrupted']], 'interrupted', 'interrupted']);
});

test('run: the next one is dead: nothing is proposed for it, and the run goes on', (t) => {
  for (const row of [GONE(), { state: 'launched', holder: dead(), deadline: 9e12, process: null }]) {
    const { see, run } = setUp(t, made.runHandingOver, { incoming: row });
    const { stuck, running } = see();
    assert.deepEqual([stuck, running.map((one) => [one.address, one.state, one.handover])], [[], [['S1', 'active', null],
      ['S2', 'active', outgoing('S3', false)], ['S3', row.state ? 'failed-start' : 'interrupted', incoming('S2', false)]]]);
    assert.deepEqual(run('S2').handover, outgoing('S3', false));
  }
});

test('run: what the human has decided of a failure ends a handover, before the stop of the session has begun and after', (t) => {
  const { registry, exec, see, run } = setUp(t, made.runHandingOver, { session: GONE(), run: { task: 'failed', failures: 2 } });
  addGate(registry, 'S2', { plan: 1, ...made.DECIDED });
  assert.deepEqual([see().stuck.map((one) => one.address), run('S2').handover], [['S2'], outgoing('S3', false)]);
  exec(`UPDATE handover SET stopping = ${T + 5}`);
  assert.deepEqual([see().stuck.map((one) => one.address), run('S2').handover], [['S2'], outgoing('S3', false)]);
  // A decision carried out or taken back by a new go, a choice that allows no act, and a question of another kind are no reason.
  for (const row of ['executed = 1', 'decision = NULL', "state = 'lapsed'", "type = 'closure'"]) {
    exec(`UPDATE gate SET executed = 0, decision = 'abandon', state = 'decided', type = 'arbitration'`);
    assert.deepEqual(run('S2').handover, outgoing('S3', false));
    exec(`UPDATE gate SET ${row}`);
    assert.deepEqual([see().running.find((one) => one.address === 'S2')?.handover, run('S2').handover], [outgoing('S3'), outgoing('S3')], row);
  }
});

test('run: the decision on a failure of a former session is no reason to end the handover of the next one', (t) => {
  const { registry, see, run } = setUp(t, made.runHandingOver);
  addGate(registry, 'S2', { plan: 1, ...made.DECIDED });
  transfer(registry, 'S2', 'S3');
  addSession(registry, 'S4', { name: 'RUN-S2' });
  addHandover(registry, 'S3', 'S4');
  assert.deepEqual([see().running.find((one) => one.address === 'S3').handover, run('S3').handover], [outgoing('S4'), outgoing('S4')]);
});

test('run: a session that is stuck says that it is to be relieved', (t) => {
  const { see } = setUp(t, made.runHandingOver, { run: { task: 'failed', failures: 2 } });
  assert.deepEqual(see().stuck.map((one) => [one.address, one.cause, one.handover]), [['S2', 'failed-twice', outgoing('S3')]]);
});

test('run: given up once, then relieved by another one: that one has the run, and the first never had it', (t) => {
  const { registry, exec, see, run } = setUp(t, made.runHandingOver);
  exec("UPDATE handover SET state = 'given-up', reason = 'S3 has not taken over in time'");
  made.close(registry, 'S3', T + 10);
  addSession(registry, 'S4', { name: 'RUN-S2' });
  addHandover(registry, 'S2', 'S4');
  assert.deepEqual(see().running.map((one) => [one.address, one.handover]), [['S1', null], ['S2', outgoing('S4')], ['S4', incoming('S2')]]);
  transfer(registry, 'S2', 'S4');
  assert.deepEqual(see().closed.map((one) => [one.address, one.handover]), [
    ['S2', { role: 'outgoing', other: 'S4', reason: null }],
    ['S3', { role: 'incoming', other: 'S2', reason: 'S3 has not taken over in time' }],
  ]);
  assert.deepEqual([run('S2'), run('S3'), run('S4').former], [{ movedTo: 'S4' }, undefined, ['S2']]);
});

test('run: abandoned while it was being relieved, it is over as any other, and the next one never had it', (t) => {
  const { registry, exec, see, run } = setUp(t, made.runHandingOver);
  made.close(registry, 'S2', T + 10);
  exec("UPDATE handover SET state = 'given-up', reason = 'S2 has been resumed, replaced or ended meanwhile'");
  made.close(registry, 'S3', T + 20);
  assert.deepEqual(see().closed.map((one) => [one.address, one.run, one.handover?.role]), [['S3', false, 'incoming'], ['S2', true, undefined]]);
  assert.equal(run('S2').address, 'S2');
});

test('run: a session that has reported is not relieved any more, and its report counts', (t) => {
  const { registry, exec, see, run } = setUp(t, made.runHandingOver);
  assert.deepEqual(run('S2').handover, outgoing('S3'));
  exec("UPDATE session SET state = 'reported' WHERE address = 'S2'");
  made.addReport(registry, 'S2', 'blocked');
  assert.deepEqual([see().stuck.map((one) => [one.address, one.cause]), run('S2').handover], [[['S2', 'blocked']], outgoing('S3', false)]);
});

test('closed: relieved, by whom; or the one that never relieved, and why; the duration from the handover that started it', (t) => {
  const { registry, see } = setUp(t, made.runRelieved);
  assert.deepEqual(see().closed.map(({ address, run, duration, handover }) => [address, run, duration, handover]), [
    ['S3', false, 25, { role: 'outgoing', other: 'S4', reason: null }],
    ['S2', false, 15, { role: 'outgoing', other: 'S3', reason: null }],
  ]);
  made.close(registry, 'S4', T + 100);
  assert.deepEqual(see().closed.map((one) => [one.address, one.run, one.handover])[0], ['S4', true, null]);
  const givenUp = setUp(t, made.handoverGivenUp);
  assert.deepEqual(givenUp.see().closed.map((one) => [one.address, one.handover]), [
    ['S4', { role: 'incoming', other: 'S2', reason: 'S4 has not taken over in time' }],
    ['S3', { role: 'incoming', other: 'S2', reason: 'S3 has not started, or no longer runs' }],
  ]);
});

test('given up: the run goes on as before, and the human is told from the second time, once by session, with every number', (t) => {
  const { registry, exec, see, run } = setUp(t, made.handoverGivenUp);
  const wait = {
    kind: 'handover', address: 'S2', name: 'RUN-S2', times: 2, reason: 'S4 has not taken over in time', notices: [7], since: T + 20,
  };
  const { waiting, stuck, running, slots } = see();
  assert.deepEqual([waiting, stuck, slots.holders], [[wait], [], [{ address: 'S2', plan: 'pruning' }]]);
  assert.deepEqual(running.map((one) => [one.address, one.handover]), [['S1', null], ['S2', null]]);
  assert.deepEqual([run('S2').handover, run('S2').former, run('S3'), run('S4')], [null, [], undefined, undefined]);
  addSession(registry, 'S5', { name: 'RUN-S2', state: 'closed', process: null });
  addHandover(registry, 'S2', 'S5', { state: 'given-up', reason: 'a third one' });
  addNotice(registry, 'H', 'handover-failed', 'S2', { id: 9, at: T + 30 });
  assert.deepEqual(see().waiting, [{ ...wait, times: 3, reason: 'a third one', notices: [7, 9] }]);
  exec('UPDATE notice SET handled = 1 WHERE id = 7');
  assert.deepEqual(see().waiting.map((one) => one.notices), [[9]]);
  // The one of the session itself is for its agent, and of a session that has closed there is nothing left to do.
  exec('UPDATE notice SET handled = 1 WHERE id = 9');
  assert.deepEqual(see().waiting, []);
  exec('UPDATE notice SET handled = 0');
  made.close(registry, 'S2', T + 100);
  assert.deepEqual(see().waiting, []);
});

test('page: the run of the last session has the launch, the go, the gates, the reports and the events of all of them', (t) => {
  const { run } = setUp(t, made.runRelieved);
  const detail = run('S4');
  assert.deepEqual([detail.address, detail.former, detail.worktree.branch, detail.worktree.path], ['S4', ['S2', 'S3'], 'S2', '/made/up/worktrees/S2']);
  assert.deepEqual([detail.launchedAt, detail.go.gate, detail.go.session, detail.task.failures], [T + 5, 'G1', 'S1', 1]);
  assert.deepEqual(detail.gates.map((one) => [one.gate, one.session, one.state]), [['G2', 'S2', 'decided'], ['G3', 'S3', 'decided'], ['G4', 'S4', 'asked']]);
  assert.deepEqual(detail.reports.map((one) => [one.session, one.version, one.verdict]), [['S2', 1, 'blocked'], ['S2', 2, 'question'], ['S3', 1, 'blocked']]);
  assert.deepEqual(detail.integrations.map((one) => one.merge), ['b0']);
  assert.deepEqual(detail.events.map((one) => `${one.actor} ${one.act} ${one.object}`).toReversed(),
    ['S1 launch S2', 'S2 handover S3', 'S3 takeover S2', 'S3 handover S4']);
  // Each former address says who has the run now, however many there were between them.
  assert.deepEqual([run('S2'), run('S3')], [{ movedTo: 'S4' }, { movedTo: 'S4' }]);
});

test('page: another run, relieved too, gives nothing to this one', (t) => {
  const { registry, run } = setUp(t, made.runRelieved);
  made.addPlan(registry, 2, 'mulching');
  addSession(registry, 'S20');
  made.addRun(registry, 'S20', 2);
  addSession(registry, 'S21');
  addHandover(registry, 'S20', 'S21');
  addGate(registry, 'S20', { plan: 2, ...made.CHOSEN });
  made.addReport(registry, 'S20', 'done');
  made.addEvent(registry, T + 60, 'S20', 'handover', 'S21');
  transfer(registry, 'S20', 'S21');
  const [first, second] = [run('S4'), run('S21')];
  assert.deepEqual([first.gates.length, first.reports.length, first.events.length], [3, 3, 4]);
  assert.deepEqual([second.former, second.gates.map((one) => one.session), second.reports.length, second.events.length], [['S20'], ['S20'], 1, 1]);
});

test('page: a former orchestrator has none, and neither has an address whose heir has no run', (t) => {
  const { run } = setUp(t, made.mainRelieved);
  assert.deepEqual([run('S1'), run('S2')], [undefined, undefined]);
});

test('line: a damaged registry, whose sessions relieve each other in a circle, ends', () => {
  const row = (from, to) => ({ outgoing: from, incoming: to, state: 'transferred' });
  const circle = [row('S1', 'S2'), row('S2', 'S3'), row('S3', 'S1')];
  assert.deepEqual([lineOf(circle, 'S1'), heirOf(circle, 'S1')], [['S2', 'S3', 'S1'], 'S3']);
});
