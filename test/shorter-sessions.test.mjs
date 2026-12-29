// What Sessions and Plans say in fewer words: the acts of "Last act", how a session was closed, how many are closed, and the
// filter of Plans.
import assert from 'node:assert/strict';
import test from 'node:test';
import { actWords } from '../app/sessions/acts.ts';
import { holds } from '../app/ideas/ideas.ts';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import * as made from './support/registry.mjs';

const { T, makeRegistry } = made;

// Each act of `CLASSES` of jorch that a session is the author of, but `listen` and `deliver`, which the card leaves out.
const ACTS = {
  SessionStart: 'agent started or context renewed', UserPromptSubmit: 'prompt received', Stop: 'turn ended',
  StopFailure: 'turn ended on an error',
  Interrupt: 'turn stopped by you', PermissionRequest: 'permission or question shown', PostToolUse: 'question closed',
  claim: 'window claimed', sign: 'sign of life', handled: 'notice closed', note: 'note written', 'gate-ask': 'go or question asked',
  'gate-answer': 'question closed or go answered', decide: 'decision recorded', withdraw: 'go or question withdrawn', 'task-start': 'task started',
  'task-check': 'task check asked', 'task-checked': 'task check ended', 'task-failed': 'try of the task given up',
  'task-write': 'writing by OpenCode asked', 'task-written': 'writing by OpenCode ended', trial: 'trial of the work shown to you',
  integrate: 'integration asked', prepared: 'merge prepared', integrated: 'branch merged', 'merge-found': 'merge found on the trunk',
  push: 'push asked', report: 'report filed', ack: 'report acknowledged or sent back', request: 'request sent', answer: 'request answered',
  'request-withdraw': 'request withdrawn', 'request-lapse': 'request given up', start: 'orchestrator started', launch: 'session launched',
  talk: 'talk started', frame: 'framing started', resume: 'session resumed', reopen: 'session reopened', close: 'session closed',
  abandon: 'run abandoned', handover: 'handover started', stopping: 'stop of the former session begun', takeover: 'job taken over',
  idea: 'idea written', 'idea-drop': 'idea set aside', repo: 'repository settings changed',
};

test('each act that a session writes is said in words, and an act that the page does not know as it is', () => {
  assert.deepEqual(Object.fromEntries(Object.keys(ACTS).map((act) => [act, actWords(act)])), ACTS);
  for (const act of ['report-write', 'constructor', 'toString', 'userpromptsubmit', '']) assert.equal(actWords(act), act);
});

/** What the overview says of the closed sessions of `registry`. */
function closed(t, registry) {
  const reader = openRegistry({ dir: registry.dir });
  t.after(() => reader.close());
  const { value } = readOverview(reader);
  return { entries: value.closed, total: value.closedTotal, how: Object.fromEntries(value.closed.map((one) => [one.address, one.how])) };
}

test('closed: when, and how when it is not an ordinary closure: never started, or abandoned by the act that closed it', (t) => {
  const registry = makeRegistry(t);
  made.repository(registry);
  const session = (address, at, events, row = {}) => {
    made.addSession(registry, address, { type: 'talk', harness_id: `h-${address}`, ...row });
    for (const [index, act] of events.entries()) made.addEvent(registry, T + index, 'T', act, address);
    made.close(registry, address, at);
  };
  session('S1', T + 50, []);
  session('S2', T + 40, ['abandoned']);
  // Abandoned, opened again, then closed in the ordinary way.
  session('S3', T + 30, ['abandoned', 'reopen']);
  // And abandoned once more: the last of the two counts.
  session('S4', T + 20, ['abandoned', 'reopen', 'abandoned']);
  // No harness has ever said anything of it, abandoned or not.
  session('S5', T + 10, ['abandoned'], { harness_id: null });
  const { entries, how } = closed(t, registry);
  assert.deepEqual(entries.map((one) => [one.address, one.at]), [['S1', T + 50], ['S2', T + 40], ['S3', T + 30], ['S4', T + 20], ['S5', T + 10]]);
  assert.deepEqual(how, { S1: undefined, S2: 'abandoned', S3: undefined, S4: 'abandoned', S5: 'never-started' });
  assert.deepEqual(entries.map((one) => 'how' in one), [false, true, false, true, true]);
});

test('closed: the abandon of another session, or another act on this one, says nothing of how it was closed', (t) => {
  const registry = makeRegistry(t);
  made.repository(registry);
  for (const address of ['S1', 'S2']) made.addSession(registry, address, { type: 'talk', harness_id: `h-${address}` });
  made.addEvent(registry, T, 'T', 'abandoned', 'S1');
  made.addEvent(registry, T + 1, 'T', 'reopen', 'S2');
  made.addEvent(registry, T + 2, 'T', 'removed', 'S1');
  made.close(registry, 'S1', T + 20);
  made.close(registry, 'S2', T + 10);
  assert.deepEqual(closed(t, registry).how, { S1: 'abandoned', S2: undefined });
});

test('closed: the number of all of them, the orchestrators left out, beside the five that are shown', (t) => {
  const registry = makeRegistry(t);
  made.closures(registry); // seven with their time, one without, and an orchestrator
  made.addSession(registry, 'S9', { type: 'talk' }); // open
  const { entries, total } = closed(t, registry);
  assert.deepEqual([entries.length, total], [5, 7]);
});

test('the filter: each word in one of the texts, whatever the case and the accents', () => {
  const texts = ['Élagage', 'docs/plans/pruning.md', '/made/up/Verger'];
  for (const filter of ['', '  ', 'elagage', 'ÉLAGAGE', 'prun', 'verger', 'élag PLANS vergér', ' up   prun ']) {
    assert.equal(holds(filter, ...texts), true, filter);
  }
  // A word that is in none, one of two, and one that would run from a text into the next.
  for (const filter of ['poire', 'elagage poire', 'Élagagedocs']) assert.equal(holds(filter, ...texts), false, filter);
});
