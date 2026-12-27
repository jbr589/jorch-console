// A go that is only announced, asked 0 times: it waits for nobody, and is shown apart while the orchestrator can be given its yes.
// And a go given in writing, on the page of its run.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import { readRun } from '../server/run.mjs';
import * as made from './support/registry.mjs';

const {
  T, addGate, addGo, addPlan, addQueued, dead, interrupted, liveRun, mainHandingOver, makeRegistry, makeRepo, orchestrator,
} = made;

function read(t, registry, from = readOverview, ...args) {
  const reader = openRegistry({ dir: registry.dir });
  t.after(() => reader.close());
  const { status, value } = from(reader, ...args);
  assert.equal(status, 'ok');
  // As it goes out: the rows of SQLite have no prototype.
  return JSON.parse(JSON.stringify(value));
}

/** A go that `session` has announced: no question was on screen. */
const announce = (registry, session = 'S1', row = {}) => addGate(registry, session, {
  type: 'go', plan: 1, revision: 'a1b2c3', subject: '', question: 'Go for pruning?', options: '[]', asks: 0, ...row,
});
const names = (entries) => entries.map((entry) => entry.gate ?? entry.kind);

test('announced D1: an idle orchestrator with an announced go is at rest, and waiting beside a question', (t) => {
  const registry = makeRegistry(t);
  orchestrator(registry, { turn: 0 });
  announce(registry, 'S1', { plan: null, target: 'a need' });
  const alone = read(t, registry);
  assert.deepEqual([alone.running[0].state, alone.waiting], ['at-rest', []]);
  addGate(registry, 'S1', { subject: 'row' });
  const beside = read(t, registry);
  assert.equal(beside.running[0].state, 'waiting');
  assert.deepEqual([names(beside.waiting), names(beside.announced)], [['G2'], ['G1']]);
});

test('announced D1: an announced go hides no cause of Stuck, and is no question that a resume would give back', (t) => {
  const registry = makeRegistry(t);
  made.reportBlocked(registry);
  announce(registry, 'S2');
  assert.deepEqual(read(t, registry).stuck.map((one) => one.cause), ['blocked']);
  const gone = makeRegistry(t);
  interrupted(gone);
  announce(gone, 'S2');
  assert.equal(read(t, gone).stuck[0].gateOpen, false);
});

test('announced D1: the page of a run does not wait for an announced go, and gives answers to the question beside it only', (t) => {
  const registry = makeRegistry(t);
  liveRun(registry);
  announce(registry, 'S2');
  const alone = read(t, registry, readRun, 'S2');
  assert.deepEqual([alone.observed, alone.gates.map((one) => one.options)], [null, [null]]);
  addGate(registry, 'S2', { plan: 1 });
  const beside = read(t, registry, readRun, 'S2');
  assert.equal(beside.observed, 'waiting');
  assert.deepEqual(beside.gates.map((one) => one.options?.length ?? null), [null, 2]);
});

test('announced D2: the entry of a run that needs a new go stays, and names the announced one while it is shown', (t) => {
  const registry = makeRegistry(t);
  interrupted(registry, { noGo: true });
  announce(registry);
  const value = read(t, registry);
  assert.deepEqual(value.waiting.map((one) => [one.kind, one.announced, one.tell?.address]), [['no-go', 'G1', 'S1']]);
  assert.deepEqual(names(value.announced), ['G1']);
  // The orchestrator is dead: nobody takes the yes, and the entry keeps its text.
  registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
  const gone = read(t, registry);
  assert.deepEqual(gone.announced, []);
  const [restart, entry] = gone.waiting;
  assert.deepEqual([restart.kind, entry.kind, 'announced' in entry, entry.tell], ['orchestrator', 'no-go', false, null]);
});

test('announced D2: the entry of a plan that needs a new go stays, and names the go announced for this plan alone', (t) => {
  const registry = makeRegistry(t, { schema: 5 });
  orchestrator(registry);
  const repo = makeRepo(t);
  addQueued(registry, 1, 'pruning', { repo: repo.dir, revision: repo.plan('pruning') });
  addQueued(registry, 2, 'sowing', { repo: repo.dir, revision: repo.plan('sowing') });
  repo.plan('pruning', 'other');
  repo.plan('sowing', 'other');
  announce(registry, 'S1', { plan: 2 });
  assert.deepEqual(read(t, registry).waiting.map((one) => [one.name, one.announced]), [['pruning', undefined], ['sowing', 'G3']]);
});

test('announced D3: what an entry says, for the go of a plan and the go of a need', (t) => {
  const registry = makeRegistry(t);
  liveRun(registry);
  announce(registry);
  announce(registry, 'S1', { plan: null, target: 'a need', question: 'A talk about the far row?', asked_at: T + 5 });
  const go = { type: 'go', address: 'S1', name: 'MAIN', options: null };
  const expected = [
    { ...go, gate: 'G1', question: 'Go for pruning?', plan: 'pruning', since: T, byJorch: true },
    { ...go, gate: 'G2', question: 'A talk about the far row?', plan: null, since: T + 5, byJorch: false },
  ];
  assert.deepEqual(read(t, registry).announced, expected);
  // With several repositories, the go of a need says its own.
  registry.exec(`UPDATE repo SET label = 'orchard';
    INSERT INTO repo (path, trunk, label) VALUES ('/made/up/pear', 'dev', 'pear');
    UPDATE gate SET repo = '/made/up/pear' WHERE id = 2`);
  assert.deepEqual(read(t, registry).announced.map((one) => [one.plan, one.repo]), [['orchard:pruning', undefined], [null, 'pear: /made/up/pear']]);
});

test('announced D4: shown while the orchestrator hands its job over alive, not once it is dead, relieved or not', (t) => {
  const shown = (options) => {
    const registry = makeRegistry(t);
    mainHandingOver(registry, options);
    addPlan(registry, 1, 'pruning');
    announce(registry);
    return names(read(t, registry).announced);
  };
  assert.deepEqual(shown(), ['G1']);
  assert.deepEqual(shown({ gone: true }), []); // another one is to relieve it
  const registry = makeRegistry(t);
  orchestrator(registry, { gone: true });
  announce(registry, 'S1', { plan: null });
  assert.deepEqual(read(t, registry).announced, []);
});

test('announced D4: only that of the orchestrator, until it is decided or lapsed', (t) => {
  const registry = makeRegistry(t);
  liveRun(registry);
  announce(registry);
  announce(registry, 'S2', { subject: 'made up' }); // jorch lets no run announce
  const shown = () => names(read(t, registry).announced);
  assert.deepEqual(shown(), ['G1']);
  registry.exec("UPDATE gate SET state = 'decided' WHERE id = 1");
  assert.deepEqual(shown(), []);
  registry.exec("UPDATE gate SET state = 'asked' WHERE id = 1");
  assert.deepEqual(shown(), ['G1']);
  registry.exec("UPDATE gate SET state = 'lapsed' WHERE id = 1");
  assert.deepEqual(shown(), []);
});

test('announced D5: the page of a run is told which gate was given in writing', (t) => {
  const registry = makeRegistry(t);
  liveRun(registry);
  made.addEvent(registry, T + 5, 'S1', 'launch', 'S2');
  addGo(registry, 1, T, { revision: 'a1b2c3', source: 'free', question: '', answer: 'go for pruning', options: '[]' });
  addGate(registry, 'S2', { plan: 1, ...made.CHOSEN });
  const run = read(t, registry, readRun, 'S2');
  assert.deepEqual([run.go.free, run.go.answer, 'free' in run.gates[0]], [true, 'go for pruning', false]);
});
