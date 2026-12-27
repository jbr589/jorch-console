// What the cards of Sessions say, as docs/live-views.md, "The cards of Sessions": whether a session works and the state shown,
// the answers of a question, and whether jorch alone has worded it.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import lock from '../content/registry.lock.json' with { type: 'json' };
import { questionOf } from '../server/gates.mjs';
import { doing } from '../server/observed.mjs';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import { readRun } from '../server/run.mjs';
import * as made from './support/registry.mjs';

const { SIGN, addGate, dead, makeRegistry } = made;
const NOW = 1_800_000_000_000;
const TWO_HOURS = 2 * 60 * 60_000;
const DIALOG = '{"tool":"Bash","since":1}';

test('D1: whether a session works, and the state that is shown', () => {
  const row = { state: 'active', observed: null, process: 'live', turn: 1, turn_at: NOW - 1, dialog: null, background: '[]' };
  const rest = { turn: 0 };
  const task = { background: '["a"]' };
  const old = { turn_at: NOW - TWO_HOURS };
  for (const [changes, works, silent, state] of [
    // A turn runs while its last sign of life is less than 2 hours old.
    [{ turn_at: NOW - TWO_HOURS + 1 }, true, false, 'active'],
    [old, false, true, 'silent'],
    [{ turn_at: null }, false, true, 'silent'],
    [{ ...old, background: null }, false, true, 'silent'],
    // Without a turn.
    [{ ...rest, ...task }, true, false, 'active'],
    [rest, false, false, 'at-rest'],
    [{ turn: null }, false, false, 'turn-unknown'],
    [{ turn: null, ...task }, true, false, 'active'],
    [{ ...rest, background: null }, false, false, 'turn-unknown'],
    [{ ...rest, background: 'not json' }, false, false, 'turn-unknown'],
    [{ ...rest, background: '{"a":1}' }, false, false, 'turn-unknown'],
    // A background task works beside a turn that is not believed.
    [{ ...old, ...task }, true, true, 'active'],
    // A session that has reported keeps its state, at work or not.
    [{ state: 'reported' }, true, false, 'reported'],
    [{ state: 'reported', ...rest }, false, false, 'reported'],
    [{ state: 'reported', ...rest, ...task }, true, false, 'reported'],
    [{ state: 'reported', ...old }, false, true, 'reported'],
    [{ state: 'reported', ...old, ...task }, true, true, 'reported'],
    // One that waits for the human gives no sign of life: its turn is believed whatever its age.
    [{ observed: 'waiting', ...old, dialog: DIALOG }, false, false, 'waiting'],
    [{ observed: 'waiting', turn_at: null, dialog: DIALOG }, false, false, 'waiting'],
    [{ observed: 'waiting', ...old }, false, true, 'waiting'],
    // The others keep their state, and never work.
    [{ state: 'launched', turn: null, ...task }, false, false, 'launched'],
    [{ state: 'closed', ...task }, false, false, 'closed'],
    [{ observed: 'interrupted', ...task }, false, false, 'interrupted'],
    [{ observed: 'failed-start', state: 'launched' }, false, false, 'failed-start'],
    [{ observed: 'handing-over', ...task }, false, false, 'handing-over'],
    // A dead harness records no end of turn: its turn does not run, with a recent sign of life or a dialog left set.
    [{ observed: 'interrupted', process: 'dead' }, false, true, 'interrupted'],
    [{ observed: 'interrupted', process: 'dead', dialog: DIALOG }, false, true, 'interrupted'],
    [{ observed: 'handing-over', process: 'dead', dialog: DIALOG }, false, true, 'handing-over'],
  ]) {
    const session = { ...row, ...changes };
    const found = doing(session, { alive: (process) => process === 'live', now: NOW });
    assert.deepEqual(found, { works, silent, state }, JSON.stringify(changes));
  }
});

function read(t, registry, address) {
  const reader = openRegistry({ dir: registry.dir });
  t.after(() => reader.close());
  const { status, value } = address ? readRun(reader, address) : readOverview(reader);
  assert.equal(status, 'ok');
  return value;
}

test('D1: a dead session at rest, relieved or relieving, has no turn in progress, also with a dialog left set', (t) => {
  const left = { process: dead(), dialog: DIALOG };
  for (const [situation, options, address, state] of [
    [made.runHandingOver, { session: left }, 'S2', 'handing-over'],
    [made.runHandingOver, { incoming: left }, 'S3', 'interrupted'],
    [made.mainHandingOver, { incoming: left }, 'S2', 'interrupted'],
  ]) {
    const registry = makeRegistry(t);
    situation(registry, options);
    const card = read(t, registry).running.find((one) => one.address === address);
    assert.deepEqual([card.state, card.works, card.turn, card.silent, card.sign], [state, false, true, true, SIGN]);
  }
});

test('D1: Plans and the page of a run show the state of the card', (t) => {
  for (const [session, state] of [
    [{}, 'active'], [{ turn: 0 }, 'at-rest'], [{ turn_at: SIGN - TWO_HOURS }, 'silent'], [{ background: null, turn: 0 }, 'turn-unknown'],
    [{ state: 'reported', turn: 0 }, 'reported'],
  ]) {
    const registry = makeRegistry(t);
    made.liveRun(registry, { session });
    const { running, plans } = read(t, registry);
    assert.deepEqual([running[1].state, plans[0].run.state, read(t, registry, 'S2').shown], [state, state, state]);
  }
});

test('D4: the answers of a question, in order, and none of a text of another shape', () => {
  const options = (text) => questionOf({ type: 'arbitration', plan: 1, subject: 'x', options: text }, true).options;
  assert.deepEqual(options('[["Whip (Recommended)",null,"One cut."],["Cleft","abandon","Two cuts."]]'),
    [{ label: 'Whip (Recommended)', text: 'One cut.' }, { label: 'Cleft', text: 'Two cuts.' }]);
  for (const text of ['not json', '', 'null', '{"a":1}', '["Whip"]', '[["Whip"]]', '[["Whip",null]]', '[[1,null,"One cut."]]',
    '[["Whip",null,2]]', '[["Whip",3,"One cut."]]', '[["Whip",null,"One cut.","more"]]', '[["Whip",null,"One cut."],null]']) {
    assert.deepEqual(options(text), [], text);
  }
});

test('D4: on the page of a run, only a gate that waits has its answers', (t) => {
  const gates = (situation, ...options) => {
    const registry = makeRegistry(t);
    situation(registry, ...options);
    return read(t, registry, 'S2').gates.map((one) => [one.gate, one.options?.length ?? null]);
  };
  assert.deepEqual(gates(made.gateAsked), [['G1', 2]]);
  assert.deepEqual(gates(made.gateAnswered), [['G1', null]]);
  assert.deepEqual(gates(made.gateDecided), [['G1', null]]);
  assert.deepEqual(gates(made.gateOfADeadSession), [['G1', null]]);
  // One left asked by a former session of the run, as only a damaged registry has it, beside that of the session that has the run.
  const relieved = makeRegistry(t);
  made.runRelieved(relieved);
  relieved.exec("UPDATE gate SET state = 'asked', tool_use = NULL WHERE session = 'S2'");
  const found = read(t, relieved, 'S4').gates.filter((one) => one.state === 'asked').map((one) => [one.session, one.options?.length ?? null]);
  assert.deepEqual(found, [['S2', null], ['S4', 2]]);
});

test('D5: jorch alone words the go of a plan, a closure and the arbitration of a second failure, and no other question', (t) => {
  const types = lock.sql.table.gate.match(/type IN \(([^)]*)\)/)[1].match(/[a-z-]+/g);
  const found = [];
  const expected = [];
  for (const type of types) {
    for (const plan of [1, null]) {
      for (const subject of type === 'arbitration' ? ['', 'graft'] : ['graft']) {
        const byJorch = (type === 'go' && plan !== null) || type === 'closure' || (type === 'arbitration' && subject === '');
        expected.push([type, plan, subject, byJorch]);
        const registry = makeRegistry(t);
        made.liveRun(registry);
        addGate(registry, 'S2', { type, plan, subject });
        const [wait] = read(t, registry).waiting;
        assert.equal(wait.byJorch, read(t, registry, 'S2').gates[0].byJorch);
        found.push([type, plan, subject, wait.byJorch]);
      }
    }
  }
  assert.deepEqual(found, expected);
  assert.equal(found.length, 16);
  assert.equal(found.filter(([, , , byJorch]) => byJorch).length, 5);
});
