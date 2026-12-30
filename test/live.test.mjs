// What the live pages write, without a browser: the signs, the durations and the times.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LIVE_MARKS, MARKS, markOf } from '../app/concepts/marks.ts';
import { leftOut } from '../app/live/left-out.ts';
import { readAnomalies, readEvidence, readFields, readResults, sinceStepAbove } from '../app/live/run.ts';
import { handoverSaying } from '../app/live/party.ts';
import { apart, duration, time } from '../app/live/time.ts';

test('signs: those of the specification, each with its word', () => {
  const written = Object.fromEntries(Object.entries(LIVE_MARKS).map(([key, [glyph, , word]]) => [key, `${glyph} ${word}`]));
  assert.deepEqual(written, {
    // Not in the specification: what the page says before the first message.
    'connection.connecting': '… Connecting',
    'connection.live': '● Live',
    'connection.disconnected': '✕ Disconnected',
    'connection.needs-recovery': '↻ Needs recovery',
    'connection.no-registry': '○ No registry',
    'connection.other-schema': '≠ Other schema',
    'connection.unreadable': '▲ Unreadable registry',
    'connection.busy': '⊠ Registry busy',
    'connection.out-of-date': '« Page out of date',
    'session.handing-over': '◐ Handover in progress',
    'session.at-rest': '‖ At rest',
    'session.silent': '~ Silent',
    'session.turn-unknown': '? Unknown',
    'gate.announced': '◇ announced',
    'group.waiting': '◆ for you',
    'group.stuck': '!! stuck',
    'group.working': '▶ working',
    'group.at-rest': '‖ at rest',
    'group.queue': '≡ queued',
    'cause.failed-start': '! Start failed',
    'cause.failed-twice': '!! Failed twice',
    'cause.decision': '⇢ Decision to apply',
    'run.waits-for-yes': '◆ Waits for your yes, not merged',
    'run.not-accepted': '○ Not merged: your yes was missing',
    'verdict.done': '✓ done',
    'verdict.blocked': '▲ blocked',
    'verdict.question': '? question',
    'closed.open-points': '▲ open points',
    'queue.human': '◆ Waits for you',
    'queue.prerequisite': '… Waits for a plan',
    'queue.no-slot': '≡ No free slot',
    'queue.instruction': '■ Held by an instruction',
    'queue.over-quota': '◷ Waits for tomorrow',
    'queue.start': '↑ Can start',
    'wait.unacknowledged': '! Not acknowledged',
    'wait.handover': '⇄ Handover given up',
    'request.overdue': '! Overdue',
  });
});

test('signs: no two of a group are the same', () => {
  const session = Object.entries(MARKS).filter(([key]) => key.startsWith('session.')).map(([, [glyph]]) => glyph);
  const groups = { cause: [MARKS['session.interrupted'][0]], session };
  for (const [key, [glyph]] of Object.entries(LIVE_MARKS)) (groups[key.split('.')[0]] ??= []).push(glyph);
  assert.equal(groups.cause[0], '■');
  for (const [name, glyphs] of Object.entries(groups)) assert.equal(new Set(glyphs).size, glyphs.length, `${name}: ${glyphs.join(' ')}`);
});

test('durations: under a minute, in minutes, then in hours and minutes', () => {
  const minute = 60_000;
  const cases = [
    [0, 'less than 1 min'], [minute - 1, 'less than 1 min'], [minute, '1 min'], [18 * minute + 59_000, '18 min'],
    [59 * minute, '59 min'], [60 * minute, '1 h 0 min'], [125 * minute, '2 h 5 min'],
  ];
  for (const [ms, written] of cases) assert.equal(duration(ms), written, String(ms));
});

test('D3: durations from 24 hours in days and hours, from 7 days in days only', () => {
  const hour = 60 * 60_000;
  const day = 24 * hour;
  const cases = [
    [day - 1, '23 h 59 min'], [day, '1 day'], [day + hour - 1, '1 day'], [day + hour, '1 day 1 h'], [2 * day - 1, '1 day 23 h'],
    [2 * day, '2 days'], [3 * day + 4 * hour + 59 * 60_000, '3 days 4 h'], [7 * day - 1, '6 days 23 h'], [7 * day, '7 days'],
    [7 * day + 5 * hour, '7 days'], [40 * day + 23 * hour, '40 days'],
  ];
  for (const [ms, written] of cases) assert.equal(duration(ms), written, String(ms));
});

test('D4: times: the time of the day, without seconds unless asked, after its date when it is another day', () => {
  const now = new Date(2026, 11, 23, 14, 0, 0).getTime();
  const today = new Date(2026, 11, 23, 9, 5, 7).getTime();
  const before = new Date(2026, 11, 22, 23, 59, 59).getTime();
  assert.equal(time(today, now), '09:05');
  assert.equal(time(before, now), '22 Dec 2026, 23:59');
  assert.equal(time(today, now, true), '09:05:07');
  assert.equal(time(before, now, true), '22 Dec 2026, 23:59:59');
});

test('pills: a state has its sign and its word, and an unknown word is shown as it is, with the tone unknown', () => {
  assert.deepEqual(markOf('session.waiting', 'waiting'), ['◆', 'blocked', 'waiting']);
  assert.deepEqual(markOf('verdict.question', 'question'), ['?', 'blocked', 'question']);
  assert.deepEqual(markOf('session.dreaming', 'dreaming'), ['?', 'unknown', 'dreaming']);
});

test('steps: each one with a time says how long after the previous one that has one, the others nothing', () => {
  const run = {
    go: { at: 1000 }, launchedAt: null, task: { at: 9000 }, gates: [{ gate: 'G2', at: null }, { gate: 'G3', at: 4000 }],
    integrations: [{ at: 4000 }, { at: null }], reports: [{ session: 'S2', version: 1, at: null }, { session: 'S2', version: 2, at: 6000 }], closedAt: 7000,
  };
  assert.deepEqual(sinceStepAbove(run), { task: 8000, G3: -5000, 'integration 0': 0, 'report S2 2': 2000, closure: 1000 });
  assert.deepEqual(sinceStepAbove({ ...run, go: null }), { G3: -5000, 'integration 0': 0, 'report S2 2': 2000, closure: 1000 });
  assert.equal(apart(125 * 60_000), '2 h 5 min after the previous step with a time');
  assert.equal(apart(-3 * 60_000), '3 min before the previous step with a time');
  assert.equal(apart(76 * 60 * 60_000), '3 days 4 h after the previous step with a time');
});

/** `read` gives what it reads of each text that has the shape, and nothing for the others. */
function shapes(read, good, bad) {
  for (const [text, expected] of good) assert.deepEqual(read(text), expected, text);
  for (const text of bad) assert.equal(read(text), null, text);
}
const NOT_OBJECTS = ['', 'not json', 'null', '7', '"text"', '[]'];

test('texts: the results of the checks, by commit', () => {
  shapes(readResults, [
    ['{}', []],
    ['{"c3":{"green":true},"c4":{"green":false,"why":"red"}}',
      [{ commit: 'c3', green: true, why: null }, { commit: 'c4', green: false, why: 'red' }]],
  ], [
    ...NOT_OBJECTS, '{"c3":true}', '{"c3":{}}', '{"c3":{"green":"yes"}}', '{"c3":{"green":false}}', '{"c3":{"green":false,"why":1}}',
    '{"c3":{"green":true,"why":"odd"}}', '{"c3":{"green":true},"c4":null}',
  ]);
});

test('texts: the evidence of an integration, proven or refused', () => {
  const review = { file: 'review.md', verdict: 'no finding' };
  const tests = { files: ['a.test.mjs'], ran: 2 };
  const counted = { ...review, critical: 0, major: 1, minor: 4 };
  const json = JSON.stringify;
  shapes(readEvidence, [
    [json({ review, tests }), { review, tests }],
    [json({ review }), { review, tests: null }],
    // Others had landed beside the branch: the criterion of the plan was run on the merge too.
    [json({ review, tests: { ...tests, criterion: true } }), { review, tests: { ...tests, criterion: true } }],
    // With the yes of the human, when the plan asks it.
    [json({ review, tests, accepted: 'G12' }), { review, tests, accepted: 'G12' }],
    [json({ review, accepted: 'G2' }), { review, tests: null, accepted: 'G2' }],
    ['{"code":"not-green","reason":"made up"}', { code: 'not-green', reason: 'made up' }],
    // The work of others that the merge takes out, by file, or that jorch could not compare.
    [json({ review, tests, undone: ['a.mjs', 'b.mjs'] }), { review, tests, undone: ['a.mjs', 'b.mjs'] }],
    [json({ review, accepted: 'G2', undone: ['unknown'] }), { review, tests: null, accepted: 'G2', undone: ['unknown'] }],
    // What jorch 0.3.0 adds: the numbers of findings, the yes to deliver them, the suite, and work that was not tried.
    ...[
      { review: counted, tests }, { review: { ...counted, gate: 'G12' }, tests }, { review: { ...review, gate: 'G12' }, tests },
      { review, tests: { ...tests, suite: true } }, { review, tests: { ...tests, criterion: true, suite: true } },
      { review, tests, untried: true }, { review: { ...counted, gate: 'G12' }, tests, accepted: 'G13', untried: true },
    ].map((one) => [json(one), one]),
  ], [
    null, ...NOT_OBJECTS, '{}', json({ tests }), json({ review, tests, more: 1 }), json({ review: { file: 'a' } }),
    json({ review: { ...review, verdict: 1 } }), json({ review: { ...review, more: '' } }), json({ review, tests: { ran: 2 } }),
    json({ review, tests: { ...tests, ran: '2' } }), json({ review, tests: { ...tests, files: [1] } }), '{"code":"x"}',
    '{"code":1,"reason":"x"}',
    // What is no gate, or comes with a key that the page does not know, is shown as it is.
    json({ review, accepted: null }), json({ review, accepted: 2 }), json({ review, accepted: 'G0' }), json({ review, accepted: 'yes' }),
    json({ review, accepted: ['G2'] }), json({ review, accepted: 'G2 and G3' }), json({ review, accepted: 'G2', more: 1 }),
    json({ review, tests: { ...tests, criterion: false } }), json({ review, tests: { ...tests, criterion: 'green' } }),
    json({ review, tests, acceptedBy: 'G2' }), json({ code: 'not-accepted', reason: 'x', accepted: 'G2' }),
    json({ review, undone: [] }), json({ review, undone: [1] }), json({ review, undone: ['a.mjs', null] }),
    json({ review, undone: 'a.mjs' }), json({ review, undone: null }), json({ code: 'x', reason: 'y', undone: ['a.mjs'] }),
    // The three numbers, or none, and each a whole number from 0.
    ...['critical', 'major', 'minor'].flatMap((grade) => [undefined, -1, 1.5, '1', null]
      .map((wrong) => json({ review: { ...counted, [grade]: wrong }, tests }))),
    ...['G0', 'G2 and G3', 2, null].map((gate) => json({ review: { ...counted, gate }, tests })),
    ...[false, 'green', null].map((suite) => json({ review, tests: { ...tests, suite } })),
    ...[false, 'true', 1, null].map((untried) => json({ review, tests, untried })),
    // A talk without code has no review, and no page here.
    json({ review: null, tests, accepted: 'G2' }), json({ code: 'x', reason: 'y', untried: true }),
  ]);
});

test('texts: the fields of a report, and its anomalies', () => {
  shapes(readFields, [['{"Verdict":"done","Tests":"npm test"}', [['Verdict', 'done'], ['Tests', 'npm test']]], ['{}', []]],
    [...NOT_OBJECTS, '{"Tests":1}', '{"Tests":["a"]}']);
  shapes(readAnomalies, [['["no review"]', ['no review']], ['[]', []], [null, []]], ['', 'not json', '{}', '"a"', '[1]', 'null']);
});

test('a cut text: one character left out, or several', () => {
  assert.deepEqual([leftOut(1), leftOut(2)], [{ said: '1 character is', them: 'it' }, { said: '2 characters are', them: 'them' }]);
});

test('handover: each side says who relieves whom, and what becomes of it when it cannot be made', () => {
  const said = (role, goesOn) => handoverSaying('S2', { role, other: 'S3', goesOn });
  assert.deepEqual([said('outgoing', true), said('outgoing', false), said('incoming', true), said('incoming', false)], [
    'Handover in progress: S3 is to relieve S2, which keeps its job until then.',
    'The handover to S3 cannot be made any more: jorch gives it up by itself.',
    'Handover in progress: S2 is to relieve S3, and has no right until then.',
    'S2 will not relieve S3: jorch ends it by itself. If it stays here, jorch status says why.',
  ]);
});
