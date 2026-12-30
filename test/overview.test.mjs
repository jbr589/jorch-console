// The overview: what waits, what is stuck, what runs, what is closed and the plans, on registries made for each situation.
import assert from 'node:assert/strict';
import { copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import lock from '../content/registry.lock.json' with { type: 'json' };
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import { readRun } from '../server/run.mjs';
import * as made from './support/registry.mjs';

const { SIGN, T, REPO, dead, makeRegistry, temporary } = made;
const RESTART = { kind: 'orchestrator', former: 'S1', resume: null, keyed: null, command: `jorch start ${REPO} --permission-mode auto --replace` };
const RESUME = { ...RESTART, resume: 'jorch resume S1' }; // it ran, and is gone
const START = { kind: 'orchestrator', former: null, resume: null, keyed: null, command: 'jorch start <repository> --permission-mode <mode>' };
// Without a `usage.json`.
const NO_QUOTA = {
  problem: null, read: null, week: null, reset: null, stale: false, five: null,
  ceiling: { off: null, wrong: null, share: null, set: null, passed: false, yes: null, no: null },
};
// The entry of the run of `pruning` that needs a new go, while the orchestrator of its repository is there.
const NO_GO = {
  kind: 'no-go', address: 'S2', name: 'RUN-S2', plan: 'pruning', repo: REPO, tell: { address: 'S1', name: 'MAIN' }, keyed: null, command: null,
};
const withdraw = (registry) => registry.exec("UPDATE plan SET state = 'no go'");

/** A made registry after `situations`, and its overview, in which no session may be in two groups. */
function read(t, situation, ...options) {
  const registry = makeRegistry(t);
  situation?.(registry, ...options);
  return again(t, registry);
}

function again(t, registry) {
  const reader = openRegistry({ dir: registry.dir });
  t.after(() => reader.close());
  const { status, value } = readOverview(reader);
  assert.equal(status, 'ok');
  const addresses = [value.stuck, value.running, value.closed, value.relieved].flat().map((entry) => entry.address);
  assert.deepEqual(addresses, [...new Set(addresses)], 'a session is in one group only');
  const gone = value.waiting.find((entry) => entry.kind === 'orchestrator')?.former;
  assert.ok(!addresses.includes(gone), 'an orchestrator that is gone is in no group');
  return value;
}

const addresses = (entries) => entries.map((entry) => entry.address);
const gate = {
  kind: 'gate', gate: 'G1', type: 'arbitration', question: 'Which graft for the old trees?', plan: 'pruning', byJorch: false,
  options: [{ label: 'Whip', text: 'One cut.' }, { label: 'Cleft', text: 'Two cuts.' }],
};

test('read: an outcome other than ok is given as it is', (t) => {
  const registry = makeRegistry(t);
  registry.exec('UPDATE meta SET schema = 1');
  const reader = openRegistry({ dir: registry.dir });
  t.after(() => reader.close());
  assert.equal(readOverview(reader).status, 'other-schema');
});

test('overview: a closed run, a living orchestrator and a live run', (t) => {
  const unknown = { turn: null, turnSince: null, background: null };
  assert.deepEqual(read(t, made.orchard), {
    waiting: [{ ...gate, address: 'S3', name: 'PRUNE', since: T + 600 }],
    announced: [],
    instructions: [],
    requests: [],
    stuck: [],
    slots: { total: 3, holders: [{ address: 'S3', plan: 'pruning' }] },
    quota: NO_QUOTA,
    queue: [],
    running: [
      {
        address: 'S1', name: 'MAIN', type: 'orchestrator', state: 'turn-unknown', works: false, silent: false, sign: null, payer: 'claude',
        interactive: false, ...unknown, inbox: 2,
        plan: null, task: null, integration: null, report: null, last: { act: 'launch', at: T + 100 },
        handover: null,
      },
      {
        address: 'S3', name: 'PRUNE', type: 'run', state: 'waiting', works: false, silent: false, sign: SIGN, payer: 'claude',
        interactive: true, turn: true, turnSince: T + 200,
        background: 2, inbox: null, plan: 'pruning', task: { state: 'running', failures: 1 }, integration: 'refused', report: null,
        last: { act: 'task-check', at: T + 300 }, handover: null,
      },
    ],
    closed: [{ address: 'S2', name: 'MULCH', run: true, at: T + 900, verdict: 'done', openPoints: true, range: { from: 'b0', to: 'b1' }, duration: 800, handover: null }],
    relieved: [], ahead: null, closedTotal: 1,
    plans: [
      {
        repo: made.REPO, name: 'pruning', path: 'docs/plans/pruning.md', state: 'running', revision: 'd4e5f6', starts: 2, ceiling: 5,
        run: { address: 'S3', name: 'PRUNE', state: 'waiting', verdict: null },
        notes: { count: 0, last: [] },
      },
      {
        repo: made.REPO, name: 'mulching', path: 'docs/plans/mulching.md', state: 'done', revision: 'a1b2c3', starts: 1, ceiling: 5,
        run: { address: 'S2', name: 'MULCH', state: 'closed', verdict: 'done' },
        notes: { count: 0, last: [] },
      },
    ],
  });
});

test('running: the values of a run, its report, and a text that cannot be read', (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry, { session: { state: 'reported', background: 'not json', turn: 0 } });
  made.addReport(registry, 'S2', 'done', 'none', { stale: 1 });
  made.addReport(registry, 'S2', 'done', 'none', { version: 2 });
  made.addIntegration(registry, 'S2', 'refused');
  made.addIntegration(registry, 'S2', 'integrated');
  const [, run] = again(t, registry).running;
  assert.deepEqual([run.state, run.turn, run.background, run.integration], ['reported', false, null, 'integrated']);
  assert.deepEqual(run.report, { version: 2, verdict: 'done', stale: false });
  registry.exec(`UPDATE session SET background = '{"a":1}' WHERE address = 'S2'`);
  assert.equal(again(t, registry).running[1].background, null);
});

test('running: the last events are looked for among the newest only', (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  made.addEvent(registry, T, 'S2', 'UserPromptSubmit', null, 1);
  made.addEvent(registry, T + 1, 'S1', 'status', null, 20_000);
  assert.deepEqual(again(t, registry).running[1].last, { act: 'UserPromptSubmit', at: T });
  made.addEvent(registry, T + 2, 'S1', 'status', null, 20_001);
  const [, run] = again(t, registry).running;
  assert.deepEqual([run.turnSince, run.last], [null, null]);
});

test('waiting: a gate asked, and the same gate once its session is dead', (t) => {
  assert.deepEqual(read(t, made.gateAsked).waiting, [{ ...gate, address: 'S2', name: 'RUN-S2', since: T }]);
  assert.deepEqual(read(t, made.gateOfADeadSession).waiting, []);
});

test('waiting: a gate without a plan has none', (t) => {
  const registry = makeRegistry(t);
  made.orchestrator(registry);
  made.addGate(registry, 'S1', { type: 'go', target: 'a need', subject: 'talk' });
  const [entry] = again(t, registry).waiting;
  assert.deepEqual([entry.address, entry.plan, entry.type], ['S1', null, 'go']);
});

test('waiting: an answered gate and a decided one wait no longer', (t) => {
  assert.deepEqual(read(t, made.gateAnswered).waiting, []);
  const decided = read(t, made.gateDecided);
  assert.deepEqual(decided.waiting, []);
  assert.equal(decided.running[1].state, 'waiting');
});

test('waiting: an orchestrator that is dead with its lease active is to be restarted', (t) => {
  const { waiting, running, stuck } = read(t, made.orchestrator, { gone: true });
  assert.deepEqual([waiting, running, stuck], [[RESUME], [], []]);
});

test('waiting: an orchestrator whose start failed is to be restarted', (t) => {
  const session = { state: 'launched', holder: dead(), process: null, deadline: 9_000_000_000_000 };
  assert.deepEqual(read(t, made.orchestrator, session).waiting, [RESTART]);
});

test('waiting: with no lease, the last holder says how to restart, and without one the orchestrator is to be started', (t) => {
  const closed = read(t, made.orchestratorClosed);
  assert.deepEqual([closed.waiting, closed.running, closed.closed], [[{ ...RESTART, former: 'S2' }], [], []]);
  assert.deepEqual(read(t, made.repository).waiting, [START]);
});

test('waiting: an empty registry holds only the orchestrator to start', (t) => {
  const slots = { total: 3, holders: [] };
  assert.deepEqual(read(t), { waiting: [START], announced: [], instructions: [], requests: [], stuck: [], slots, quota: NO_QUOTA, running: [], queue: [], closed: [], closedTotal: 0, relieved: [], ahead: null, plans: [] });
});

test('waiting: the command quotes a path that the shell would cut, and names a mode that is not known', (t) => {
  const registry = makeRegistry(t);
  made.orchestrator(registry, { gone: true, permission_mode: null });
  registry.exec(`UPDATE repo SET path = '/made up/it''s'; UPDATE session SET repo = '/made up/it''s'`);
  assert.equal(again(t, registry).waiting[0].command, `jorch start '/made up/it'\\''s' --permission-mode <mode> --replace`);
});

for (const [name, situation, options, expected] of [
  ['a start that failed', made.startFailed, {}, { cause: 'failed-start' }],
  ['an interrupted session', made.interrupted, {}, { cause: 'interrupted' }],
  ['an interrupted session with a question', made.interrupted, { gate: true }, { cause: 'interrupted', gateOpen: true }],
  ['an interrupted session without a go', made.interrupted, { noGo: true }, { cause: 'interrupted', next: 'go' }],
  ['an interrupted session reopened after its run', made.interrupted, { over: true }, { cause: 'interrupted', over: true }],
  ['a decision to apply', made.decisionToApply, {}, { cause: 'decision', text: 'Abandon the plan' }],
  ['a task failed twice', made.failedTwice, {}, { cause: 'failed-twice', next: 'session' }],
  ['a report blocked', made.reportBlocked, {}, { cause: 'blocked', text: 'the shed key is missing' }],
  ['a report question', made.reportQuestion, {}, { cause: 'question', text: 'which of the two rows first?' }],
]) {
  test(`stuck: ${name}, with the orchestrator alive and with it gone`, (t) => {
    const entry = { address: 'S2', name: 'RUN-S2', plan: 'pruning', sign: SIGN, payer: 'claude', run: true, text: null, handover: null, gateOpen: false, held: null, next: 'orchestrator', ...expected };
    const alive = read(t, situation, options);
    assert.deepEqual(alive.stuck, [entry]);
    assert.deepEqual(addresses(alive.running), ['S1']);
    const lost = entry.next === 'go';
    assert.deepEqual(alive.waiting, lost ? [NO_GO] : []);
    const gone = read(t, situation, { ...options, gone: true });
    assert.deepEqual(gone.stuck, [{ ...entry, next: entry.next === 'orchestrator' ? 'restart' : entry.next }]);
    assert.deepEqual([gone.waiting, gone.running], [[RESUME, ...(lost ? [{ ...NO_GO, tell: null }] : [])], []]);
  });
}

/** After `situation`: who moves the stuck sessions, and the entries of the runs that need a new go. */
function moved(t, situation, ...options) {
  const value = read(t, situation, ...options);
  return [value.stuck.map((one) => one.next), value.waiting.filter((one) => one.kind === 'no-go')];
}
const LOST = [['go'], [NO_GO]];

/** The run of `pruning` in S2, reported with `verdict`, then without its go; `session` changes its row. */
function reportedWithoutGo(registry, { session, run, verdict = 'blocked', report } = {}) {
  made.liveRun(registry, { session: { state: 'reported', ...session }, run, plan: { state: 'no go' } });
  made.addReport(registry, 'S2', verdict, undefined, report);
}

for (const verdict of ['blocked', 'question']) {
  test(`D1: a run without its go that has reported ${verdict} waits for the human, with the orchestrator alive and with it gone`, (t) => {
    assert.deepEqual(moved(t, reportedWithoutGo, { verdict }), LOST);
    const gone = read(t, (registry) => {
      reportedWithoutGo(registry, { verdict });
      registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
    });
    assert.deepEqual([gone.stuck[0].next, gone.waiting], ['go', [RESUME, { ...NO_GO, tell: null }]]);
  });
}

test('D2: no entry while a new go of the plan is asked, nor when it has its answer and is not judged', (t) => {
  const registry = makeRegistry(t);
  made.interrupted(registry, { noGo: true });
  const entries = () => again(t, registry).waiting.filter((one) => one.kind === 'no-go');
  // A gate of another type, or a go of another plan, hides nothing.
  made.addGate(registry, 'S1', { plan: 1, subject: 'other' });
  made.addGate(registry, 'S1', { plan: 9, type: 'go', subject: '' });
  assert.deepEqual(entries(), [NO_GO]);
  made.addGate(registry, 'S1', { plan: 1, type: 'go', subject: 'again' });
  assert.deepEqual(entries(), []);
  registry.exec("UPDATE gate SET tool_use = 'call-1' WHERE subject = 'again'");
  assert.deepEqual(entries(), []);
  registry.exec("UPDATE gate SET state = 'lapsed' WHERE subject = 'again'");
  assert.deepEqual(entries(), [NO_GO]);
});

test('D2: no entry for a run that only needs the orchestrator, is over, still works, or whose handover goes on', (t) => {
  assert.deepEqual(moved(t, made.interrupted), [['orchestrator'], []]);
  assert.deepEqual(moved(t, made.interrupted, { over: true }), [['orchestrator'], []]);
  assert.deepEqual(moved(t, made.liveRun, { plan: { state: 'no go' } }), [[], []]);
  assert.deepEqual(moved(t, made.liveRun, { plan: { state: 'no go' }, run: { task: 'failed', failures: 2 } }), [[], []]);
  const handedOver = (registry) => {
    made.runHandingOver(registry, { session: { process: dead() } });
    withdraw(registry);
  };
  assert.deepEqual(moved(t, handedOver), [[], []]);
});

test('D2: no entry while a decision on the failure is not applied', (t) => {
  for (const [situation, next] of [
    [(registry) => made.interrupted(registry, { noGo: true }), 'orchestrator'],
    [reportedWithoutGo, 'orchestrator'],
  ]) {
    for (const gone of [false, true]) {
      const decided = (registry) => {
        situation(registry);
        made.addGate(registry, 'S2', { plan: 1, ...made.DECIDED });
        if (gone) registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
      };
      assert.deepEqual(moved(t, decided), [[gone ? 'restart' : next], []]);
    }
  }
});

/** A yes to the closure of S2, not carried out; `row` changes it. */
const closeIt = (registry, row) => made.addGate(registry, 'S2', {
  plan: 1, ...made.CLOSURE, answer: 'Close it (Recommended)', decision: 'close', decided_at: T + 60, ...row,
});

test('D2: no entry while the yes to the closure is not carried out and jorch can close on it', (t) => {
  // Alive, in its turn or not; dead once its turn is over.
  for (const session of [{}, { turn: 1 }, { process: dead(), turn: 0 }]) {
    const situation = (registry) => {
      reportedWithoutGo(registry, { session });
      closeIt(registry);
    };
    assert.deepEqual(moved(t, situation), [['orchestrator'], []], JSON.stringify(session));
  }
});

test('D2: the yes counts no longer once it is carried out, or once the last question of the closure has no yes', (t) => {
  for (const later of [
    (registry) => closeIt(registry, { executed: 1 }),
    (registry) => [closeIt(registry), closeIt(registry, { answer: 'Keep it open', decision: null })],
    (registry) => [closeIt(registry), closeIt(registry, { state: 'lapsed' })],
  ]) {
    const situation = (registry) => {
      reportedWithoutGo(registry);
      later(registry);
    };
    assert.deepEqual(moved(t, situation), LOST, String(later));
  }
});

test('D2: a session that died in its turn after the answer "Close it" has the entry', (t) => {
  const situation = (registry) => {
    reportedWithoutGo(registry, { session: { process: dead(), turn: 1 } });
    closeIt(registry);
  };
  assert.deepEqual(moved(t, situation), LOST);
});

test('D2: a report sent back after the answer "Close it", then a death: the session has the entry', (t) => {
  const situation = (registry) => {
    reportedWithoutGo(registry, { session: { state: 'active', process: dead(), turn: 0 }, report: { stale: 1 } });
    closeIt(registry);
  };
  assert.deepEqual(moved(t, situation), LOST);
});

test('D2: a run that failed twice, then reported blocked without its go, has the entry', (t) => {
  const value = read(t, reportedWithoutGo, { run: { task: 'failed', failures: 2 } });
  assert.deepEqual([value.stuck[0].cause, value.stuck[0].next, value.waiting], ['blocked', 'go', [NO_GO]]);
});

test('stuck: the first cause that is true is shown', (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry, { session: { state: 'reported', process: dead() }, run: { task: 'failed', failures: 2 } });
  made.addReport(registry, 'S2', 'blocked');
  made.addGate(registry, 'S2', { plan: 1, ...made.DECIDED });
  const first = () => again(t, registry).stuck.map((entry) => entry.cause);
  assert.deepEqual(first(), ['interrupted']);
  registry.exec(`UPDATE session SET process = '${made.alive()}' WHERE address = 'S2'`);
  assert.deepEqual(first(), ['decision']);
  registry.exec('DELETE FROM gate');
  assert.deepEqual(first(), ['failed-twice']);
  registry.exec('UPDATE task SET failures = 1');
  assert.deepEqual(first(), ['blocked']);
});

test('stuck: a decision carried out or without an act, a run that is over and a report sent back are nothing to do', (t) => {
  const carried = makeRegistry(t);
  made.decisionToApply(carried);
  carried.exec('UPDATE gate SET executed = 1');
  assert.deepEqual(again(t, carried).stuck, []);
  carried.exec('UPDATE gate SET executed = 0, decision = NULL');
  assert.deepEqual(again(t, carried).stuck, []);
  const over = makeRegistry(t);
  made.failedTwice(over);
  over.exec('UPDATE run SET live = 0');
  assert.deepEqual(again(t, over).stuck, []);
  const back = makeRegistry(t);
  made.reportBlocked(back);
  back.exec('UPDATE report SET stale = 1');
  assert.deepEqual(again(t, back).stuck, []);
});

test('stuck: a report whose open points cannot be read has no text', (t) => {
  const registry = makeRegistry(t);
  made.reportBlocked(registry);
  registry.exec(`UPDATE report SET fields = 'not json'`);
  assert.equal(again(t, registry).stuck[0].text, null);
});

for (const [name, situation, state] of [
  ['a go just given', made.goGiven, 'launched'],
  ['a first failure', made.firstFailure, 'active'],
  ['a refused integration', made.integrationRefused, 'active'],
  ['a report done to read', made.reportToRead, 'reported'],
  ['a gate asked after a second failure', made.gateAfterSecondFailure, 'waiting'],
]) {
  test(`stuck: ${name} is ordinary work`, (t) => {
    const { stuck, running } = read(t, situation);
    assert.deepEqual(stuck, []);
    assert.deepEqual(running.map((entry) => [entry.address, entry.state]), [['S1', 'active'], ['S2', state]]);
  });
}

test('ahead: the yes given ahead holds by the last question about S0, until its end', (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  const ahead = () => again(t, registry).ahead;
  const ask = (row) => made.addGate(registry, 'S1', {
    type: 'closure', target: 'S0', subject: '', state: 'decided', answer: 'Yes', decision: 'ahead', decided_at: made.T, ...row,
  });
  assert.equal(ahead(), null);
  ask({ id: 52 });
  assert.deepEqual(ahead(), { gate: 'G52', ends: null, runs: true });
  // A later question of another closure, and one of another type, say nothing of this yes.
  ask({ id: 53, target: 'S2', decision: 'close' });
  made.addGate(registry, 'S1', { id: 54, type: 'arbitration', target: 'S0', subject: 'x', state: 'decided', answer: 'No' });
  assert.equal(ahead().gate, 'G52');
  const end = Date.now() + 3_600_000;
  const utc = new Date(end).toISOString();
  for (const subject of [utc, utc.replace('Z', ''), utc.replace('Z', '+00:00')]) {
    registry.exec(`UPDATE gate SET subject = '${subject}' WHERE id = 52`);
    assert.deepEqual(ahead(), { gate: 'G52', ends: end, runs: true }, subject);
  }
  for (const subject of [new Date(Date.now() - 1000).toISOString(), 'soon']) {
    registry.exec(`UPDATE gate SET subject = '${subject}' WHERE id = 52`);
    assert.equal(ahead(), null, subject);
  }
  registry.exec("UPDATE gate SET subject = '' WHERE id = 52");
  // Asked again: waiting, lapsed, or answered otherwise, the former yes is over.
  ask({ id: 55, state: 'asked', answer: null, decision: null, decided_at: null });
  assert.equal(ahead(), null);
  for (const [state, decision] of [['lapsed', null], ['decided', null], ['decided', 'close']]) {
    registry.exec(`UPDATE gate SET state = '${state}', decision = ${decision ? `'${decision}'` : 'NULL'} WHERE id = 55`);
    assert.equal(ahead(), null, `${state} ${decision}`);
  }
  registry.exec("UPDATE gate SET decision = 'ahead' WHERE id = 55");
  assert.equal(ahead().gate, 'G55');
});

test('closed: the five closed last, the latest first, and no orchestrator', (t) => {
  assert.deepEqual(addresses(read(t, made.closures).closed), ['S3', 'S5', 'S7', 'S2', 'S6']);
});

test('closed: a closure without its time comes after the others, without a duration', (t) => {
  const { closed } = read(t, made.oldClosure);
  assert.deepEqual(closed.map((entry) => [entry.address, entry.duration]), [['S1', 20], ['S2', 10], ['S3', null]]);
  assert.deepEqual(closed[2], { address: 'S3', name: 'RUN-S3', run: false, at: null, verdict: null, openPoints: false, range: null, duration: null, handover: null });
});

test('closed: the start of a session is looked for much further back than its last events, and no further', (t) => {
  const registry = makeRegistry(t);
  made.repository(registry);
  made.addSession(registry, 'S1', { type: 'talk' });
  made.addEvent(registry, T, 'human', 'talk', 'S1', 1);
  made.close(registry, 'S1', T + 70);
  const duration = () => again(t, registry).closed[0].duration;
  made.addEvent(registry, T + 80, 'jorch', 'removed', 'S1', 500_000);
  assert.equal(duration(), 70);
  // Its start is now too old: what was done to it since is not taken for its start.
  made.addEvent(registry, T + 90, 'jorch', 'removed', 'S1', 500_001);
  assert.equal(duration(), null);
});

test('closed: open points are those that a done report leaves', (t) => {
  const open = (fields) => read(t, made.closedWithReport, fields).closed[0].openPoints;
  const points = (text) => JSON.stringify({ 'Open points': text });
  assert.equal(open(points('the far row is left')), true);
  assert.equal(open(points('none of the rows is done')), true);
  for (const fields of [points('none'), points('None.'), points('n/a'), points('N/A.'), 'not json', 'null', '{}', points(3)]) {
    assert.equal(open(fields), false, fields);
  }
  const registry = makeRegistry(t);
  made.closedWithReport(registry, points('the far row is left'));
  registry.exec(`UPDATE report SET verdict = 'blocked'`);
  assert.equal(again(t, registry).closed[0].openPoints, false);
});

test('plans: live runs first, then the queue, then the others by name, each with its last run', (t) => {
  const { plans } = read(t, made.severalPlans);
  assert.deepEqual(plans.map((plan) => [plan.name, plan.run?.address, plan.run?.state, plan.run?.verdict]), [
    ['grafting', 'S4', 'active', null],
    ['sowing', 'S3', 'active', null],
    ['weeding', undefined, undefined, undefined],
    ['mulching', 'S2', 'closed', 'done'],
  ]);
  assert.equal(plans[2].run, null);
});

for (const [schema, { columns }] of Object.entries(made.LOCKS)) test(`columns: an extra one changes nothing, whatever its name and its table, on schema ${schema}`, (t) => {
  const base = makeRegistry(t, { schema: Number(schema) });
  made.orchard(base);
  if (columns.session.includes('key_file')) base.exec(`UPDATE session SET key_file = '/made/up/key' WHERE address <> 'S1'`);
  // Schema 2 has neither: one of each, the request overdue and told to the human, for their queries to be read.
  if (columns.note) {
    made.addRequest(base, 1, { sender: 'S3', deadline: T + 1 });
    made.addNotice(base, 'H', 'request-overdue', 'Q1', { id: 9 });
    made.addNote(base, 1, [2], { author: 'S3' });
  }
  const db = new DatabaseSync(base.file, { readOnly: true });
  const types = new Map(Object.keys(columns).flatMap((table) =>
    db.prepare('SELECT name, type FROM pragma_table_info(?)').all(table).map(({ name, type }) => [name, type])));
  db.close();
  // And those that a query works out under a name that no table of the lock has.
  types.set('total', 'INTEGER').set('place', 'INTEGER').set('payer', 'TEXT');
  // A schema without the payer may be given this column by a later jorch only: until then, it says nothing.
  types.set('key_file', 'TEXT');
  const both = (dir) => {
    const reader = openRegistry({ dir });
    const results = [readOverview(reader), readRun(reader, 'S3'), readRun(reader, 'S2')];
    reader.close();
    // The rows of SQLite have no prototype: compared as they go out.
    return JSON.parse(JSON.stringify(results));
  };
  const reference = both(base.dir);
  // Two failed or empty reads would be equal too: the reference holds all that a shadowed column could take away.
  assert.deepEqual(reference.map(({ status }) => status), ['ok', 'ok', 'ok']);
  const [{ value: { waiting, running, closed, plans } }, { value: live }, { value: over }] = reference;
  assert.deepEqual(waiting.map((one) => [one.gate, one.address, one.plan]),
    [['G1', 'S3', 'pruning'], ...(columns.note ? [[undefined, 'S1', undefined]] : [])]);
  const { requests } = reference[0].value;
  assert.deepEqual([requests.map((one) => [one.id, one.from.address, one.overdue]), plans.map((plan) => plan.notes.count)],
    columns.note ? [[['Q1', 'S3', true]], [1, 0]] : [[], [0, 0]]);
  assert.deepEqual(running.map((one) => [one.address, one.state, one.inbox]), [['S1', 'turn-unknown', 2], ['S3', 'waiting', null]]);
  const keyed = columns.session.includes('key_file') ? 'key' : 'claude';
  assert.deepEqual([...running, live, over].map((one) => one.payer), ['claude', keyed, keyed, keyed]);
  assert.deepEqual(closed.map((one) => [one.address, one.run, one.duration, one.range?.to]), [['S2', true, 800, 'b1']]);
  assert.deepEqual(plans.map((plan) => plan.run?.address), ['S3', 'S2']);
  assert.deepEqual([live.observed, live.gates.length, live.integrations.length, live.events.length > 0], ['waiting', 1, 1, true]);
  assert.deepEqual([over.launchedAt, over.integrations.length, over.reports.length], [T + 100, 3, 1]);

  for (const [table, own] of Object.entries(columns)) {
    const dir = temporary(t);
    const file = join(dir, 'registry.db');
    copyFileSync(base.file, file);
    const extra = [...types].filter(([name]) => !own.includes(name));
    const changed = new DatabaseSync(file);
    changed.exec('BEGIN'); // one wait for the disk, not one for each column
    // With a value: one taken for that of another table is then seen, also where a NULL would pass.
    for (const [name, type] of extra) {
      changed.exec(`ALTER TABLE "${table}" ADD COLUMN "${name}" ${type} DEFAULT ${type === 'INTEGER' ? 987 : "'extra'"}`);
    }
    changed.exec('COMMIT');
    changed.close();
    assert.deepEqual(both(dir), reference, `extra columns in ${table}`);
  }
});

test('running: a report sent back is shown as stale, and is not stuck', (t) => {
  const registry = makeRegistry(t);
  made.reportBlocked(registry);
  registry.exec('UPDATE report SET stale = 1');
  const { stuck, running } = again(t, registry);
  assert.deepEqual([stuck, running[1].report], [[], { version: 1, verdict: 'blocked', stale: true }]);
});

test('running: of a run that is over, its session reopened, no report is given; closed and the plans leave the stale one out', (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry, { plan: { state: 'done' }, run: { task: 'done', live: 0 } });
  made.addReport(registry, 'S2', 'done', 'the far row is left', { stale: 1 });
  const reopened = again(t, registry);
  assert.equal(reopened.running[1].report, null);
  assert.equal(reopened.plans[0].run.verdict, null);
  made.close(registry, 'S2', T + 100);
  const [entry] = again(t, registry).closed;
  assert.deepEqual([entry.verdict, entry.openPoints], [null, false]);
});

test('run: a stuck or closed session has one, live or over, and a talk or a framing has none', (t) => {
  const registry = makeRegistry(t);
  made.interrupted(registry, { over: true });
  for (const [address, type] of [['S3', 'talk'], ['S4', 'framing']]) made.addSession(registry, address, { type, process: dead() });
  const runs = (entries) => entries.map((entry) => [entry.address, entry.run]);
  const expected = [['S2', true], ['S3', false], ['S4', false]];
  assert.deepEqual(runs(again(t, registry).stuck), expected);
  for (const [address] of expected) made.close(registry, address, T);
  assert.deepEqual(runs(again(t, registry).closed).sort(), expected);
});

test('asked: a gate with its answer makes no session wait, on Sessions, Plans and the page of its run, unlike one without', (t) => {
  const answered = { plan: 1, answer: 'Whip', tool_use: 'call-1', decided_at: T + 10 };
  const registry = makeRegistry(t);
  made.gateAnswered(registry);
  const states = () => {
    const value = again(t, registry);
    const reader = openRegistry({ dir: registry.dir });
    t.after(() => reader.close());
    const run = readRun(reader, 'S2').value;
    return [value.running[1].state, value.plans[0].run.state, run.observed, run.shown];
  };
  assert.deepEqual(states(), ['active', 'active', null, 'active']);
  // A report blocked beside it is not stuck: the rule of the report looks at every gate still asked.
  made.addReport(registry, 'S2', 'blocked');
  assert.deepEqual(again(t, registry).stuck, []);
  // A second gate without an answer: the session waits, as before.
  made.addGate(registry, 'S2', { plan: 1, subject: 'row' });
  assert.deepEqual(states(), ['waiting', 'waiting', 'waiting', 'waiting']);
  assert.deepEqual(again(t, registry).waiting.map((one) => one.gate), ['G2']);
  // Without its answer, a gate that no question shows hides no report, and nor does it with one.
  registry.exec("DELETE FROM gate WHERE subject = 'row'; UPDATE gate SET asks = 0");
  assert.deepEqual(again(t, registry).stuck.map((one) => one.cause), ['blocked']);
  const gone = makeRegistry(t);
  made.interrupted(gone);
  made.addGate(gone, 'S2', answered);
  const told = () => again(t, gone).stuck.map((one) => [one.cause, one.gateOpen, one.gateAnswered]);
  assert.deepEqual(told(), [['interrupted', false, true]]);
  made.addGate(gone, 'S2', { plan: 1, subject: 'row' });
  assert.deepEqual(told(), [['interrupted', true, undefined]]);
  gone.exec("UPDATE gate SET state = 'lapsed'");
  assert.deepEqual(told(), [['interrupted', false, undefined]]);
});

test('running: neither the integration of a framing nor its report is shown', (t) => {
  const registry = makeRegistry(t);
  made.orchestrator(registry);
  made.addSession(registry, 'S2', { type: 'framing', state: 'reported' });
  made.addIntegration(registry, 'S2', 'integrated', { run: null });
  made.addReport(registry, 'S2', 'done', 'none');
  const [, framing] = again(t, registry).running;
  assert.deepEqual([framing.type, framing.integration, framing.report], ['framing', null, null]);
});

test('ahead: it covers the runs from schema 10, and no former schema says so', (t) => {
  for (const [schema, runs] of [[2, {}], [9, {}], [10, { runs: true }]]) {
    const registry = makeRegistry(t, { schema });
    made.liveRun(registry);
    made.addGate(registry, 'S1', {
      id: 52, type: 'closure', target: 'S0', subject: '', state: 'decided', answer: 'Yes', decision: 'ahead', decided_at: made.T,
    });
    assert.deepEqual(again(t, registry).ahead, { gate: 'G52', ends: null, ...runs }, `schema ${schema}`);
  }
});
