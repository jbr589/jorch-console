// The open requests between sessions, what the human is to do about them, and the notes of the plans.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import * as made from './support/registry.mjs';

const {
  T, addGate, addInstruction, addNote, addNotice, addPlan, addQueued, addRequest, addRun, addSession, close, dead, liveRun, makeRegistry,
  orchestrator,
} = made;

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

const ORCHESTRATOR = { address: null, name: null, plan: null, closed: false };
const S2 = { address: 'S2', name: 'RUN-S2', plan: 'pruning', closed: false };
const whole = (text) => ({ text, left: 0 });

/** S2 and S3 run; S4, which ran `mulching`, has closed. */
function sessions(registry) {
  liveRun(registry);
  addPlan(registry, 2, 'sowing');
  addSession(registry, 'S3');
  addRun(registry, 'S3', 2);
  addPlan(registry, 3, 'liming', { state: 'done' });
  addPlan(registry, 4, 'mulching', { state: 'done' });
  addSession(registry, 'S4');
  addRun(registry, 'S4', 4, { live: 0 });
  close(registry, 'S4', T);
}

test('D1: each open request by id, with every field: between runs, from a talk, with the orchestrator, from a closed session', (t) => {
  const value = read(t, (registry) => {
    sessions(registry);
    addSession(registry, 'S5', { name: 'CHAT', type: 'talk' });
    addRequest(registry, 7, { sender: 'S4', addressee: 'S3', type: 'act', at: T + 7, object: 'the far row', text: 'Cut it.\nThen tell.' });
    addRequest(registry, 2, { sender: 'S2', addressee: 'S3', deadline: 8e12 });
    addRequest(registry, 3, { sender: 'S5', addressee: 'S0' });
    addRequest(registry, 4, { sender: 'S0', addressee: 'S2' });
  });
  const [between, toOrchestrator, fromOrchestrator, fromClosed] = value.requests;
  assert.deepEqual(between, {
    id: 'Q2', type: 'question', text: whole('Which row is cut first?'), object: null, from: S2,
    to: { address: 'S3', name: 'RUN-S3', plan: 'sowing', closed: false }, since: T, deadline: 8e12, overdue: false, next: 'addressee',
  });
  assert.deepEqual([toOrchestrator.id, toOrchestrator.from, toOrchestrator.to, toOrchestrator.next],
    ['Q3', { address: 'S5', name: 'CHAT', plan: null, closed: false }, ORCHESTRATOR, 'orchestrator']);
  assert.deepEqual([fromOrchestrator.id, fromOrchestrator.from, fromOrchestrator.to, fromOrchestrator.next], ['Q4', ORCHESTRATOR, S2, 'addressee']);
  // With the plan of its run, although it has closed.
  assert.deepEqual([fromClosed.id, fromClosed.type, fromClosed.from, fromClosed.object, fromClosed.since, fromClosed.text],
    ['Q7', 'act', { address: 'S4', name: 'RUN-S4', plan: 'mulching', closed: true }, 'the far row', T + 7, whole('Cut it.\nThen tell.')]);
});

test('D1: a request that is answered, withdrawn or lapsed is not there, and a registry of schema 2 has none, nor any note', (t) => {
  const registry = makeRegistry(t);
  liveRun(registry);
  addRequest(registry, 1);
  const overview = reader(t, registry);
  for (const state of ['answered', 'withdrawn', 'lapsed']) {
    registry.exec(`UPDATE request SET state = 'open'`);
    assert.equal(overview().requests.length, 1);
    registry.exec(`UPDATE request SET state = '${state}'`);
    assert.deepEqual(overview().requests, [], state);
  }
  const older = read(t, liveRun, { schema: 2 });
  assert.deepEqual([older.requests, older.plans[0].notes], [[], { count: 0, last: [] }]);
});

test('D1: to the orchestrator that is gone, the human is to restart it', (t) => {
  const value = read(t, (registry) => {
    liveRun(registry, { gone: true });
    addRequest(registry, 1);
    addRequest(registry, 2, { sender: 'S0', addressee: 'S2' });
  });
  assert.deepEqual(value.requests.map((one) => one.next), ['restart', 'addressee']);
});

test('D2: a request is overdue from the instant of its deadline, by the clock and without a write, and stays open', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T });
  const registry = makeRegistry(t);
  liveRun(registry);
  addRequest(registry, 1, { deadline: T + 1000 });
  const overview = reader(t, registry);
  const overdue = () => overview().requests.map((one) => [one.id, one.overdue]);
  t.mock.timers.setTime(T + 999);
  assert.deepEqual(overdue(), [['Q1', false]]);
  t.mock.timers.setTime(T + 1000);
  assert.deepEqual(overdue(), [['Q1', true]]);
});

const waits = (value) => value.waiting.filter((one) => one.kind === 'request');
const overdue = (registry, id, row = {}) => addNotice(registry, 'H', 'request-overdue', `Q${id}`, row);

test('D3: an overdue request of which the human is told waits after the plans, by the id of the request, before who is late', (t) => {
  const value = read(t, (registry) => {
    sessions(registry);
    addGate(registry, 'S2', { plan: 1 });
    addQueued(registry, 5, 'grafting', { repo: '/made/up/pear', revision: 'a1' });
    addRequest(registry, 2, { at: T + 2 });
    addRequest(registry, 5, { sender: 'S4', type: 'act', text: 'Open the shed.' });
    overdue(registry, 5, { id: 1 });
    overdue(registry, 2, { id: 8 });
    addInstruction(registry, 1);
    addNotice(registry, 'S2', 'instruction', 'I1', { id: 20, signalled: 1 });
    addNotice(registry, 'H', 'late', 'S2', { id: 0 });
  }, { schema: 5 });
  assert.deepEqual(value.waiting.map((one) => one.kind), ['gate', 'plan', 'request', 'request', 'unacknowledged']);
  assert.deepEqual(waits(value), [
    { kind: 'request', request: 'Q2', type: 'question', text: whole('Which row is cut first?'), from: S2, address: 'S1', name: 'MAIN',
      notice: 8, since: T + 2 },
    { kind: 'request', request: 'Q5', type: 'act', text: whole('Open the shed.'),
      from: { address: 'S4', name: 'RUN-S4', plan: 'mulching', closed: true }, address: 'S1', name: 'MAIN', notice: 1, since: T },
  ]);
});

test('D3: it leaves when the request is no longer open and when the notice is handled', (t) => {
  for (const [name, leave] of [
    ['answered', `UPDATE request SET state = 'answered'`], ['withdrawn', `UPDATE request SET state = 'withdrawn'`],
    ['handled', `UPDATE notice SET handled = 1`],
  ]) {
    const registry = makeRegistry(t);
    liveRun(registry);
    addRequest(registry, 1);
    overdue(registry, 1);
    const overview = reader(t, registry);
    assert.equal(waits(overview()).length, 1);
    registry.exec(leave);
    assert.deepEqual(waits(overview()), [], name);
  }
});

test('D3: nothing waits for a notice to the orchestrator, another kind, another request, or an orchestrator that is gone', (t) => {
  for (const [name, spoil] of [
    ['for the orchestrator', `UPDATE notice SET recipient = 'S0'`], ['another kind', `UPDATE notice SET kind = 'request-lapsed'`],
    ['another request', `UPDATE notice SET object = 'Q11'`], ['gone', `UPDATE session SET process = '${dead()}' WHERE address = 'S1'`],
    ['no lease', `UPDATE lease SET state = 'closed'`],
  ]) {
    const value = read(t, (registry) => {
      liveRun(registry);
      addRequest(registry, 1);
      overdue(registry, 1);
      registry.exec(`PRAGMA ignore_check_constraints = 1; ${spoil}`);
    });
    assert.deepEqual(waits(value), [], name);
  }
});

test('D2, D3: the requests and their entries that wait stay by id when one becomes overdue, whatever their deadlines', (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: T });
  const registry = makeRegistry(t);
  liveRun(registry);
  addRequest(registry, 1, { deadline: T + 2000 });
  addRequest(registry, 2, { deadline: T + 1000 });
  overdue(registry, 1);
  overdue(registry, 2);
  const overview = reader(t, registry);
  const order = () => {
    const value = overview();
    return [value.requests.map((one) => [one.id, one.overdue]), waits(value).map((one) => one.request)];
  };
  t.mock.timers.setTime(T + 1001);
  assert.deepEqual(order(), [[['Q1', false], ['Q2', true]], ['Q1', 'Q2']]);
  t.mock.timers.setTime(T + 2001);
  assert.deepEqual(order(), [[['Q1', true], ['Q2', true]], ['Q1', 'Q2']]);
});

const notes = (value, name) => value.plans.find((one) => one.name === name).notes;

test('D4: the number of the notes of a plan and the last five, the latest first; a note of two plans is on both', (t) => {
  const value = read(t, (registry) => {
    sessions(registry);
    for (let id = 1; id <= 6; id += 1) addNote(registry, id, [1], { at: T + id, text: `Note ${id}.` });
    addNote(registry, 7, [1, 2], { author: 'S4', at: T + 7, text: 'Both.' });
    addNote(registry, 8, [2], { author: 'S0', at: T + 8 });
  });
  const pruning = notes(value, 'pruning');
  assert.equal(pruning.count, 7);
  assert.deepEqual(pruning.last.map((one) => one.id), [7, 6, 5, 4, 3]);
  const both = { id: 7, from: { address: 'S4', name: 'RUN-S4', plan: 'mulching', closed: true }, at: T + 7, text: whole('Both.') };
  assert.deepEqual(pruning.last[0], both);
  assert.deepEqual(pruning.last[1], { id: 6, from: null, at: T + 6, text: whole('Note 6.') });
  const sowing = notes(value, 'sowing');
  assert.deepEqual([sowing.count, sowing.last[1]], [2, both]);
  assert.deepEqual(sowing.last[0], { id: 8, from: ORCHESTRATOR, at: T + 8, text: whole('The ladder is in the far shed.') });
  assert.deepEqual(notes(value, 'liming'), { count: 0, last: [] });
});

test('D5: a long text is cut after 4,000 characters, none of them in two, and says how many are left out', (t) => {
  const value = read(t, (registry) => {
    orchestrator(registry);
    addPlan(registry, 1, 'pruning');
    // Each of these is two code units.
    addRequest(registry, 1, { sender: 'S0', addressee: 'S1', text: '𝄞'.repeat(200_000) });
    addRequest(registry, 2, { sender: 'S1', text: 'a'.repeat(4000) });
    addNote(registry, 1, [1], { text: `${'a'.repeat(3999)}${'𝄞'.repeat(196_001)}` });
    overdue(registry, 1);
  });
  const cut = { text: '𝄞'.repeat(4000), left: 196_000 };
  assert.deepEqual(value.requests[0].text, cut);
  assert.deepEqual(waits(value)[0].text, cut);
  assert.deepEqual(value.requests[1].text, whole('a'.repeat(4000)));
  assert.deepEqual(notes(value, 'pruning').last[0].text, { text: `${'a'.repeat(3999)}𝄞`, left: 196_000 });
});
