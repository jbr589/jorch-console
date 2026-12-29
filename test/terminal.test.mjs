// The console in the terminal: the screen, drawn from overviews written by hand and read from made registries, the rhythm of
// the reads, and `server/terminal.mjs` in a pseudo-terminal, with a false `jorch` and, for one test, a `git` that never answers.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { duration, time } from '../app/live/time.ts';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import { changes, choose, clean, cut, entries, keysIn, mouseIn, move, render, scrolled, widthOf, wrap } from '../server/screen.mjs';
import { makeFeed } from '../server/terminal-reads.mjs';
import * as made from './support/registry.mjs';

const { T, addGate, addInstruction, addNotice, addQueued, addRequest, addSession, dead, makeRegistry, makeRepo, temporary } = made;

const NOW = new Date(2030, 0, 2, 11, 27, 43).getTime();
const ago = (minutes) => NOW - minutes * 60_000;
const EMPTY = { waiting: [], announced: [], stuck: [], running: [], queue: [], slots: { total: 3, holders: [] } };
// The last line of a detail that is too high, seen from its top.
const MORE = '… more below: d or the wheel';
const live = (overview, more) => ({ status: 'live', readAt: NOW, schema: null, received: NOW, overview: { ...EMPTY, ...overview }, ...more });
const draw = (message, more) => render({ message, cols: 80, rows: 30, now: NOW, ...more });
const text = (lines) => lines.map((line) => line.replace(/\x1b\[[\d;]*m/g, '').trimEnd());

const session = (address, name, more) => ({
  address, name, type: 'run', state: 'active', works: true, plan: null, task: { state: 'running', failures: 0 }, integration: null,
  report: null, handover: null, sign: ago(12), ...more,
});
const stuckOne = (address, name, more) => ({
  address, name, run: true, plan: 'backup', cause: 'failed-twice', next: 'session', text: null, handover: null, gateOpen: false,
  held: null, sign: ago(18), ...more,
});
const gateOne = (gate, address, name, more) => ({
  kind: 'gate', gate, type: 'arbitration', question: 'Which separator should the export use?', plan: 'export-csv', address, name,
  since: ago(4), byJorch: false, options: [{ label: 'A comma (Recommended)', text: '' }, { label: 'A semicolon', text: '' }], ...more,
});
const queuedOne = (name, more) => ({
  repo: 'orchard', name, path: `docs/plans/${name}.md`, since: ago(60), wait: null, held: null, problem: null, requires: [],
  next: 'orchestrator', told: null, level: null, ...more,
});

// The made-up data of the drawing of the plan.
const DRAWING = {
  waiting: [
    gateOne('G12', 'S4', 'EXPORT'),
    { kind: 'plan', repo: 'orchard', name: 'mail-digest', path: 'docs/plans/mail-digest.md', cause: 'changed', requires: [],
      since: ago(60), problem: null, tell: { address: 'S1', name: 'JORCH' }, keyed: null, command: null },
  ],
  stuck: [stuckOne('S8', 'BACKUP')],
  running: [
    session('S1', 'JORCH', { type: 'orchestrator', task: null, sign: ago(1) }),
    session('S3', 'SEARCH'),
    session('S6', 'NAMES', { type: 'talk', works: false, state: 'at-rest', task: null, sign: ago(31) }),
    session('S4', 'EXPORT', { state: 'waiting', works: false }),
  ],
  slots: { total: 3, holders: [{}, {}, {}] },
  queue: [
    queuedOne('csv-import', { wait: 'prerequisite', requires: [{ name: 'export-csv', state: 'running' }] }),
    queuedOne('dark-theme', { wait: 'no-slot' }),
    queuedOne('mail-digest', { wait: 'changed', next: 'human' }),
  ],
};

test('screen: the drawing of the plan, at 80 columns', () => {
  const rule = '─'.repeat(79);
  const lines = text(draw(live(DRAWING), { rows: 22 }).lines);
  assert.equal(lines.length, 22);
  assert.deepEqual(lines.filter(Boolean), [
    '◆ 2 for you   !! 1 stuck   ▶ 2 working   ‖ 1 at rest   ≡ 2 queued', rule, 'FOR YOU',
    '> ◆  S4  EXPORT     Which separator should the export use?                4 min',
    '  ◆  mail-digest    its file has changed: it needs a new go           1 h 0 min',
    'WORKING                                                            slots 3 of 3',
    '  !! S8  BACKUP     failed twice, next: the session                      18 min',
    '  ▶  S1  JORCH      orchestrator                                          1 min',
    '  ▶  S3  SEARCH     run, task running                                    12 min',
    '  ‖  S6  NAMES      talk, at rest                                        31 min',
    'QUEUE', '  ≡  csv-import     waits for the plan export-csv', '  ≡  dark-theme     waits for a free slot', rule,
    '◆  S4  EXPORT  run of export-csv, G12, asked 11:23', 'Which separator should the export use?',
    '  1. A comma (Recommended)', '  2. A semicolon', rule,
    '↑↓ choose  Enter open its window  q quit  m mouse: on     ● live, read 11:27:43',
  ]);
});

test('screen: a long name is cut in its column', () => {
  const lines = text(draw(live({ running: [session('S2', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ')] })).lines);
  assert.ok(lines.some((line) => line.startsWith('> ▶  S2  ABCDEFGHIJKLMNO… run, task running')), lines.join('\n'));
});

test('screen: the time is whole, and the text is cut to leave it room', () => {
  const lines = text(draw(live({ waiting: [gateOne('G1', 'S4', 'EXPORT', { question: 'why '.repeat(40), since: ago(0) })] })).lines);
  const line = lines.find((one) => one.startsWith('> '));
  assert.match(line, /^> ◆ {2}S4 {2}EXPORT {5}why .*… {2}less than 1 min$/);
  assert.equal(widthOf(line), 79);
});

// --- The table of the lines ----------------------------------------------------------------------------------------------

const tell = { address: 'S1', name: 'JORCH' };
const asks = { tell, keyed: null, command: null };
const EVERY = [
  [gateOne('G1', 'S2', 'A'), 'gate G1', 'S2', 'Which separator should the export use?', []],
  [{ kind: 'no-go', address: 'S3', name: 'B', plan: 'pruning', repo: 'orchard', ...asks },
    'no-go S3', 'S1', 'the plan pruning needs a new go', ['jorch abandon S3']],
  [{ kind: 'plan', repo: 'orchard', name: 'sowing', path: 'p', cause: 'refused', requires: [], since: T, problem: 'no', act: 'see to it', ...asks },
    'plan orchard\nsowing', 'S1', 'jorch refuses to start it', []],
  [{ kind: 'ceiling', plans: ['sowing', 'liming'], tell, since: null }, 'ceiling', 'S1', 'The ceiling of the day is passed: sowing, liming', []],
  [{ kind: 'request', request: 'Q1', type: 'question', text: { text: 'Which row?', left: 0 }, from: { address: 'S2', name: 'A', plan: null, closed: false },
    address: 'S1', name: 'JORCH', notice: 4, since: T }, 'request Q1', 'S1', 'Q1 overdue: Which row?', ['jorch ack 4']],
  [{ kind: 'unacknowledged', address: 'S5', name: 'C', orchestrator: false, instructions: ['I1', 'I2'], notice: 5, since: T },
    'late S5', 'S5', 'has not acknowledged I1, I2', ['jorch ack 5']],
  [{ kind: 'handover', address: 'S6', name: 'D', times: 2, reason: 'late', notices: [7, 8], since: T },
    'handover S6', 'S6', 'handover given up 2 times in a row', ['jorch ack 7', 'jorch ack 8']],
  [{ kind: 'orchestrator', former: 'S9', resume: 'jorch resume S9', keyed: null, command: 'jorch start /x --replace' },
    'orchestrator', null, 'Restart the orchestrator', ['jorch resume S9', 'jorch start /x --replace']],
  [{ kind: 'setting', file: '/x/config.json', problem: 'it is not valid JSON' }, 'setting', null, 'The setting of the slots cannot be read', []],
  [{ kind: 'repository', name: 'web', problem: 'it is gone', act: 'put it back', command: 'jorch repo add /x', since: null },
    'repository web', null, 'jorch cannot work in this repository: it is gone', ['jorch repo add /x']],
  [{ kind: 'weather', address: 'S7', name: 'E', command: 'jorch status' }, null, null,
    'An entry that this version does not know (weather)', ['jorch status']],
];

test('table: each kind of entry that waits has its line, its window and its command', () => {
  for (const [wait, key, open, line, commands] of EVERY) {
    const list = entries({ ...EMPTY, waiting: [wait] }, NOW);
    assert.equal(list.length, 1, wait.kind);
    assert.deepEqual([list[0].section, list[0].group, list[0].open, list[0].text, (list[0].commands ?? []).map(([, command]) => command)],
      ['FOR YOU', 'waiting', open, line, commands], wait.kind);
    if (key) assert.equal(list[0].key, key, wait.kind);
  }
});

test('table: the detail says what the human has to do, and what a plan of the queue waits for', () => {
  const does = [
    'Which separator should the export use?', 'You: tell the orchestrator, S1 JORCH, in its window: ask a new go for pruning.',
    'You: see to it.', 'You: write to the orchestrator, S1 JORCH, in its window: it then asks you whether to launch.',
    'You: tell the orchestrator, in its window, to answer Q1.', 'You: look at the window of this session.', 'You: look at its window.',
    'No orchestrator is running. The last one was S9.', 'You: correct it. The orchestrator launches nothing until then.',
    'You: put it back.', 'You: read jorch status.',
  ];
  const detail = (overview) => text(draw(live(overview), { cols: 200, rows: 60 }).lines).join('\n');
  EVERY.forEach(([wait], index) => assert.ok(detail({ waiting: [wait] }).includes(does[index]), `${wait.kind}: ${detail({ waiting: [wait] })}`));
  assert.match(detail({ waiting: [EVERY[0][0]] }), / {2}1\. A comma \(Recommended\)\n {2}2\. A semicolon\n/);
  const queued = detail({ queue: [queuedOne('sowing', {
    wait: 'instruction', held: { instruction: 'I3', ends: null }, next: 'nobody', problem: 'the frost',
    requires: [{ name: 'weeding', state: 'abandoned' }, { name: 'liming', state: null }], level: 'high',
  })] });
  for (const line of ['In the queue: held by instruction I3.', 'The instruction is in force until you lift it: say so in any session of jorch.',
    'Next: nobody.', 'What is wrong: the frost.', 'Prerequisite weeding: abandoned.', 'Prerequisite liming: no go asked.', 'Level asked for: high',
    'File: docs/plans/sowing.md']) assert.ok(queued.includes(line), line);
});

test('table: without an orchestrator in `tell`, a new go, a plan and the ceiling open nothing', () => {
  const start = { tell: null, keyed: 'S1', command: 'jorch start /x --api-key-file <the same key file>' };
  const waits = [
    { kind: 'no-go', address: 'S3', name: 'B', plan: 'pruning', repo: 'orchard', ...start },
    { kind: 'plan', repo: 'orchard', name: 'sowing', path: 'p', cause: 'changed', requires: [], since: T, problem: null, ...start },
    { kind: 'ceiling', plans: ['liming'], tell: null, since: null },
  ];
  assert.deepEqual(entries({ ...EMPTY, waiting: waits }, NOW).map((entry) => entry.open), [null, null, null]);
});

test('table: what is announced comes after the others, opens its session, and is in no number', () => {
  const announced = [{ gate: 'G9', type: 'go', question: 'Go for liming?', plan: 'liming', address: 'S1', name: 'JORCH', since: ago(2) }];
  const message = live({ waiting: [gateOne('G1', 'S2', 'A')], announced });
  const list = entries(message.overview, NOW);
  assert.deepEqual(list.map((one) => [one.key, one.section, one.group, one.open]), [
    ['gate G1', 'FOR YOU', 'waiting', 'S2'], ['announced G9', 'FOR YOU', null, 'S1'],
  ]);
  const { lines } = draw(message, { choice: { key: 'announced G9', index: 1 } });
  assert.match(text(lines)[0], /^◆ 1 for you/);
  assert.ok(text(lines).includes('> ◇  S1  JORCH      announced: Go for liming?                             2 min'));
  assert.match(text(lines).join('\n'), /write “yes to G9” in its window/);
});

test('table: a session with a gate or a new go has no line in WORKING, whatever else names it', () => {
  const overview = {
    ...EMPTY,
    waiting: [
      gateOne('G1', 'S2', 'A'), gateOne('G2', 'S2', 'A', { question: 'And the header?' }),
      { kind: 'no-go', address: 'S3', name: 'B', plan: 'pruning', repo: 'orchard', ...asks },
      { kind: 'unacknowledged', address: 'S3', name: 'B', orchestrator: false, instructions: ['I1'], notice: 5, since: T },
      { kind: 'unacknowledged', address: 'S5', name: 'C', orchestrator: false, instructions: ['I1'], notice: 6, since: T },
    ],
    stuck: [stuckOne('S3', 'B', { cause: 'blocked', next: 'go', text: 'the key is missing' })],
    running: [session('S2', 'A', { state: 'waiting', works: false }), session('S5', 'C')],
  };
  const list = entries(overview, NOW);
  assert.deepEqual(list.map((one) => `${one.section} ${one.key}`), [
    'FOR YOU gate G1', 'FOR YOU gate G2', 'FOR YOU no-go S3', 'FOR YOU late S3', 'FOR YOU late S5', 'WORKING session S5',
  ]);
  // The stuck one is counted in no number of its own, and its cause is in the detail of its line.
  const lines = text(draw(live(overview), { choice: { key: 'no-go S3', index: 2 }, rows: 50 }).lines);
  assert.match(lines[0], /^◆ 5 for you {3}!! 0 stuck {3}▶ 1 working {3}‖ 0 at rest/);
  assert.ok(lines.includes('Stuck: report blocked. Next: you: its plan needs a new go.'));
  assert.ok(lines.includes('the key is missing'));
});

test('table: WORKING holds the stuck first, then what works, then what is at rest, a prompt among them', () => {
  const overview = {
    ...EMPTY,
    stuck: [stuckOne('S8', 'BACKUP')],
    running: [
      session('S2', 'A', { works: false, state: 'waiting' }), session('S3', 'B', { works: false, state: 'silent', task: null }),
      session('S4', 'C', { works: false, state: 'turn-unknown', task: null }), session('S5', 'D', { works: false, state: 'bewitched', task: null }),
      session('S6', 'E', { task: null, type: 'framing' }),
    ],
  };
  const list = entries(overview, NOW);
  assert.deepEqual(list.map((one) => [one.address, one.mark, one.open, one.text]), [
    ['S8', 'group.stuck', 'S8', 'failed twice, next: the session'],
    ['S6', 'group.working', 'S6', 'framing, working'],
    ['S2', 'session.waiting', 'S2', 'run, task running, prompt on its screen: go to its window'],
    ['S3', 'group.at-rest', 'S3', 'run, silent'],
    ['S4', 'group.at-rest', 'S4', 'run, turn unknown'],
    ['S5', 'group.at-rest', 'S5', 'run, bewitched'],
  ]);
  const lines = text(draw(live(overview), { choice: { key: 'session S2', index: 2 } }).lines);
  assert.ok(lines.some((line) => line.startsWith('> ◆  S2  A ')));
  assert.match(lines.join(' '), /press Enter and answer in its window/);
});

test('table: the detail of a question says a run of its plan for its run only', () => {
  const head = (running, more) => text(draw(live({ waiting: [gateOne('G3', 'S1', 'JORCH', { type: 'go', ...more })], running })).lines)
    .find((line) => line.startsWith('◆  S1'));
  assert.equal(head([session('S1', 'JORCH', { type: 'orchestrator' })]), '◆  S1  JORCH  plan export-csv, go G3, asked 11:23');
  assert.equal(head([session('S1', 'JORCH')], { type: 'arbitration' }), '◆  S1  JORCH  run of export-csv, G3, asked 11:23');
});

test('size: the answers of a question that is too high are cut where the detail ends, not left out', () => {
  const options = Array.from({ length: 12 }, (_, i) => ({ label: `answer ${i + 1}`, text: '' }));
  const lines = text(draw(live({ waiting: [gateOne('G1', 'S2', 'A', { options })] }), { cols: 60, rows: 20 }).lines);
  assert.ok(lines.includes('  1. answer 1'));
  assert.ok(!lines.includes('  12. answer 12'));
  assert.ok(lines.includes(MORE));
});

test('size: a sentence of the state that is too long ends with …', () => {
  const message = { status: 'unreadable', readAt: NOW, overview: null, error: 'long '.repeat(200), received: NOW };
  const lines = text(draw(message, { cols: 60, rows: 20 }).lines);
  assert.equal(lines.filter((line) => line.includes('long')).length, 5);
  // The last of the 5 lines, above the two of the keys and of the state.
  assert.equal(lines.at(-3), `${'long '.repeat(11)}lon…`);
});

test('table: every cause of a stuck session, and who moves', () => {
  const causes = {
    'failed-start': 'start failed', interrupted: 'interrupted', decision: 'decision to apply', 'failed-twice': 'failed twice',
    blocked: 'report blocked', question: 'report question', drowned: 'drowned',
  };
  const movers = {
    orchestrator: 'the orchestrator', restart: 'you: restart the orchestrator', go: 'you: its plan needs a new go', session: 'the session',
  };
  for (const [cause, word] of Object.entries(causes)) {
    for (const [next, mover] of Object.entries(movers)) {
      const [entry] = entries({ ...EMPTY, stuck: [stuckOne('S2', 'A', { cause, next, text: 'Yes.' })] }, NOW);
      assert.equal(entry.text, `${word}, next: ${mover}`);
      assert.equal(entry.texts[0], `Next: ${mover}.`);
    }
  }
  const [entry] = entries({ ...EMPTY, stuck: [stuckOne('S2', 'A', { cause: 'decision', text: 'Cleft.' })] }, NOW);
  assert.ok(entry.texts.includes('Answer to apply: Cleft.'));
});

test('table: every wait of a plan of the queue, which opens nothing', () => {
  const waits = [
    [null, 'can start'], ['repository', 'waits for its repository'], ['changed', 'waits for a new go: its file has changed'],
    ['refused', 'jorch refuses to start it'], ['prerequisite', 'waits for the plan weeding'], ['instruction', 'held by instruction I3'],
    ['setting', 'waits for the setting of the slots'], ['no-slot', 'waits for a free slot'],
    ['over-quota', 'waits for your go-ahead: ceiling of the day passed'], ['unreadable', 'waits for git, to read its file'],
    ['frost', 'waits for: frost'],
  ];
  const movers = { nobody: 'nobody', orchestrator: 'the orchestrator', restart: 'you: restart the orchestrator', human: 'you', tomorrow: 'nobody' };
  for (const [wait, line] of waits) {
    const one = queuedOne('sowing', { wait, held: { instruction: 'I3', ends: null }, requires: [{ name: 'weeding', state: null }] });
    const [entry] = entries({ ...EMPTY, queue: [one] }, NOW);
    assert.deepEqual([entry.section, entry.open, entry.text, entry.since], ['QUEUE', null, line, null], String(wait));
    assert.equal(entry.texts[0], `In the queue: ${line}.`);
  }
  for (const [next, mover] of Object.entries(movers)) {
    assert.ok(entries({ ...EMPTY, queue: [queuedOne('sowing', { next })] }, NOW)[0].texts.includes(`Next: ${mover}.`), next);
  }
  const declined = entries({ ...EMPTY, queue: [queuedOne('sowing', { wait: 'over-quota', declined: 'G4', next: 'tomorrow' })] }, NOW)[0];
  assert.equal(declined.text, 'waits for tomorrow');
});

test('table: a plan is taken out of the queue by its repository and its name', () => {
  const overview = {
    ...EMPTY,
    waiting: [{ kind: 'plan', repo: 'web', name: 'sowing', path: 'p', cause: 'changed', requires: [], since: T, problem: null, ...asks },
      { kind: 'ceiling', plans: ['liming'], tell, since: null }],
    queue: [queuedOne('sowing', { repo: 'web' }), queuedOne('sowing', { repo: 'api' }), queuedOne('liming')],
  };
  assert.deepEqual(entries(overview, NOW).filter((one) => one.section === 'QUEUE').map((one) => one.key),
    ['queue api\nsowing', 'queue orchard\nliming']);
});

test('table: only an address of a session is opened', () => {
  for (const address of ['S1; rm -rf /', '--help', 'S', 's1', 'S1 ', '', null, undefined, 3]) {
    const [entry] = entries({ ...EMPTY, running: [session(address, 'A')] }, NOW);
    assert.equal(entry.open, null, String(address));
  }
});

test('table: an entry without a time of its own has the last sign of life of its session', () => {
  const overview = {
    ...EMPTY,
    waiting: [gateOne('G1', 'S2', 'A', { since: null }), { kind: 'no-go', address: 'S3', name: 'B', plan: 'p', repo: 'r', ...asks }],
    stuck: [stuckOne('S3', 'B', { sign: ago(40) })],
    running: [session('S2', 'A', { sign: ago(7) })],
  };
  assert.deepEqual(entries(overview, NOW).map((one) => one.since), [ago(7), ago(40)]);
});

const forYou = (wait) => ({ waiting: [wait] });
const sowing = (cause, more) => forYou({
  kind: 'plan', repo: 'orchard', name: 'sowing', path: 'p', cause, requires: [], since: T, problem: null, ...asks, ...more,
});
const notNow = 'The answer “Not now” withdraws the go already given.';

test('table: the sentences of the detail that only some states of an entry call for', () => {
  // The overview, what the first detail says, then its line and its commands where they matter.
  const cases = [
    [sowing('prerequisite', { requires: ['weeding', 'liming'] }), [
      'Abandoned, so never to be done: weeding, liming. You: take it out of the requires of the plan on the trunk, by a commit of yours, then have a new go asked. To give this plan up too, have its go asked as it is, and answer “Not now”.',
      notNow,
    ], 'a prerequisite is abandoned'],
    [sowing('unreadable'), ['You: end what stops the read.'], 'it cannot be read'],
    [sowing('refused', { problem: 'the file is gone' }), ['What is wrong: the file is gone.'], 'jorch refuses to start it',
      [['Only if the file is gone for good, withdraw the go:', 'jorch gate withdraw sowing']]],
    [forYou(gateOne('G1', 'S2', 'A', { commit: 'a1b2', options: [] })),
      ['Commit to try: a1b2', 'Its answers cannot be read: see its window.']],
    [{ stuck: [stuckOne('S2', 'A', { gateOpen: true, held: { instruction: 'I3', ends: null }, handover: { role: 'outgoing', other: 'S9', goesOn: true } })] }, [
      'Your instruction I3 is in force: jorch refuses to let the orchestrator resume it, until you lift it: say so in any session of jorch.',
      'Its question cannot be answered until it is resumed.',
      'Handover in progress: S9 is to relieve S2, which keeps its job until then.',
    ]],
    [{ running: [session('S2', 'A', { plan: 'backup', over: true, integration: 'merged', report: { version: 2, verdict: 'done', stale: true } })] },
      ['The run of backup is over.', 'Integration: merged.', 'Last report: version 2, done, which no longer counts.']],
    [{ queue: [queuedOne('sowing', { wait: 'over-quota', declined: 'G4' })] }, ['As you said to wait (G4): nothing is asked of you.']],
    [forYou({ kind: 'request', request: 'Q1', type: 'question', text: { text: 'Which row?', left: 12 }, address: 'S1', name: 'JORCH', notice: 4, since: T }),
      ['12 characters more are left out.']],
    [forYou({ kind: 'unacknowledged', address: 'S1', name: 'JORCH', orchestrator: true, instructions: ['I1'], notice: 5, since: T }),
      ['It is the orchestrator: the notice may be about something else as well. Read jorch status first.']],
    [{ announced: [{ gate: 'G9', type: 'closure', question: 'Close it?', address: 'S1', name: 'JORCH', since: T }] },
      ['No question is on screen. To close, write “yes to G9” in its window: a bare yes counts only for the last message there.']],
  ];
  for (const [overview, said, line, commands] of cases) {
    const [entry] = entries({ ...EMPTY, ...overview }, NOW);
    for (const sentence of said) assert.ok(entry.texts.includes(sentence), `${sentence} in: ${entry.texts.filter(Boolean).join('\n')}`);
    if (line) assert.equal(entry.text, line);
    if (commands) assert.deepEqual(entry.commands, commands);
  }
  // A plan that cannot be read is not answered: there is nothing to withdraw by “Not now”.
  assert.ok(!entries({ ...EMPTY, ...sowing('unreadable') }, NOW)[0].texts.includes(notNow));
});

// --- On registries, as the server reads them -----------------------------------------------------------------------------

function read(t, registry) {
  const reader = openRegistry({ dir: registry.dir });
  t.after(() => reader.close());
  const { status, value } = readOverview(reader);
  assert.equal(status, 'ok');
  return value;
}
const linesOf = (overview) => entries(overview, Date.now()).map((entry) => `${entry.section}|${entry.key}|${entry.open}|${entry.text}`);
const detailOf = (overview, key) => {
  const frame = render({ message: live(overview), choice: { key, index: 0 }, cols: 200, rows: 60, now: NOW });
  return text(frame.lines).join('\n');
};

function reading(t, situation, ...options) {
  const registry = makeRegistry(t);
  situation(registry, ...options);
  return read(t, registry);
}

test('registry: a question, then a new go without and with its orchestrator', (t) => {
  assert.deepEqual(linesOf(reading(t, made.gateAsked)), [
    'FOR YOU|gate G1|S2|Which graft for the old trees?', 'WORKING|session S1|S1|orchestrator, turn unknown',
  ].map((line) => line.replace(', turn unknown', '')));
  const there = reading(t, made.interrupted, { noGo: true });
  assert.deepEqual(linesOf(there), ['FOR YOU|no-go S2|S1|the plan pruning needs a new go', 'WORKING|session S1|S1|orchestrator']);
  const gone = reading(t, made.interrupted, { noGo: true, gone: true });
  assert.deepEqual(linesOf(gone), [
    'FOR YOU|orchestrator|null|Restart the orchestrator', 'FOR YOU|no-go S2|null|the plan pruning needs a new go',
  ]);
  assert.match(detailOf(gone, 'orchestrator'), /\n {2}jorch resume S1\n/);
  assert.match(detailOf(there, 'no-go S2'), /\n {2}jorch abandon S2\n[\s\S]*ask a new go for pruning\./);
});

test('registry: the stuck sessions say their cause and who moves', (t) => {
  const cases = [
    [made.startFailed, 'start failed, next: the orchestrator'], [made.interrupted, 'interrupted, next: the orchestrator'],
    [made.decisionToApply, 'decision to apply, next: the orchestrator'], [made.failedTwice, 'failed twice, next: the session'],
    [made.reportBlocked, 'report blocked, next: the orchestrator'], [made.reportQuestion, 'report question, next: the orchestrator'],
  ];
  for (const [situation, said] of cases) {
    assert.ok(linesOf(reading(t, situation)).includes(`WORKING|session S2|S2|${said}`), said);
  }
  assert.match(detailOf(reading(t, made.reportQuestion), 'session S2'), /which of the two rows first\?/);
});

test('registry: a prompt on screen, a given up handover, a request, an instruction and what is announced', (t) => {
  const dialog = reading(t, made.liveRun, { session: { dialog: '{"tool":"Bash","since":1}' } });
  assert.ok(linesOf(dialog).includes('WORKING|session S2|S2|run, task running, prompt on its screen: go to its window'));

  assert.ok(linesOf(reading(t, made.handoverGivenUp)).includes('FOR YOU|handover S2|S2|handover given up 2 times in a row'));

  const registry = makeRegistry(t);
  made.liveRun(registry);
  addRequest(registry, 1, { deadline: T });
  addNotice(registry, 'H', 'request-overdue', 'Q1');
  addInstruction(registry, 1);
  addNotice(registry, 'S2', 'instruction', 'I1', { signalled: 1 });
  addNotice(registry, 'H', 'late', 'S2');
  addGate(registry, 'S1', { asks: 0, type: 'go', plan: 1, subject: '', revision: 'a1b2c3', question: 'Go for pruning?' });
  const list = linesOf(read(t, registry));
  assert.ok(list.includes('FOR YOU|request Q1|S1|Q1 overdue: Which row is cut first?'), list.join('\n'));
  assert.ok(list.includes('FOR YOU|late S2|S2|has not acknowledged I1'), list.join('\n'));
  assert.ok(list.includes('FOR YOU|announced G1|S1|announced: Go for pruning?'), list.join('\n'));
  assert.ok(list.includes('WORKING|session S2|S2|run, task running'), 'its own work goes on');
});

test('registry: the setting, a repository that is gone, and the queue', (t) => {
  const registry = makeRegistry(t);
  made.orchestrator(registry);
  writeFileSync(join(registry.dir, 'config.json'), 'no');
  addQueued(registry, 1, 'sowing', { repo: made.REPO, revision: 'a1' });
  const list = linesOf(read(t, registry));
  assert.ok(list.includes('FOR YOU|setting|null|The setting of the slots cannot be read'), list.join('\n'));
  assert.ok(list.some((line) => line.startsWith('FOR YOU|repository ') && line.includes('|null|jorch cannot work in this repository: ')), list.join('\n'));
  assert.ok(list.includes(`QUEUE|queue ${made.REPO}\nsowing|null|waits for its repository`), list.join('\n'));
});

test('registry: a plan whose file has changed has one line, in FOR YOU', (t) => {
  const repo = makeRepo(t);
  repo.write('jorch.json', '{}');
  repo.plan('sowing');
  const registry = makeRegistry(t);
  made.orchestrator(registry, { repo: repo.dir });
  addQueued(registry, 1, 'sowing', { repo: repo.dir, revision: 'a1' });
  registry.exec(`DELETE FROM repo WHERE path = '${made.REPO}'`);
  made.follow(registry, repo, { from: repo.dir });
  const overview = read(t, registry);
  const about = linesOf(overview).filter((line) => line.includes('sowing'));
  const wait = overview.waiting.find((one) => one.kind === 'plan' || one.kind === 'repository');
  // Where the repository itself cannot be used, the plan waits for it, and keeps its line in the queue.
  if (wait.kind === 'plan') {
    assert.equal(about.length, 1, about.join('\n'));
    assert.equal(about[0], `FOR YOU|plan ${repo.dir}\nsowing|S1|its file has changed: it needs a new go`);
  } else assert.fail(`the repository is refused: ${wait.problem}`);
});

// --- The choice and the keys ---------------------------------------------------------------------------------------------

test('choice: it stays on its entry, and takes the line in its place when the entry goes', () => {
  const list = (...gates) => entries({ ...EMPTY, waiting: gates.map((gate) => gateOne(gate, 'S2', 'A')) }, NOW);
  const two = list('G1', 'G2', 'G3');
  const second = move(two, { key: null, index: 0 }, 1);
  assert.deepEqual(second, { key: 'gate G2', index: 1 });
  // Another entry of the same session comes above: the choice stays on its gate.
  assert.deepEqual(choose(list('G0', 'G1', 'G2', 'G3'), second), { key: 'gate G2', index: 2 });
  assert.deepEqual(choose(list('G1', 'G3'), second), { key: 'gate G3', index: 1 });
  assert.deepEqual(choose(list('G1'), second), { key: 'gate G1', index: 0 });
  assert.deepEqual(choose([], second), second);
  assert.deepEqual(move(two, second, 5), { key: 'gate G3', index: 2 });
  assert.deepEqual(move(two, second, -5), { key: 'gate G1', index: 0 });
});

test('choice: two entries alike are two places', () => {
  const wait = { kind: 'weather' };
  const list = entries({ ...EMPTY, waiting: [wait, wait] }, NOW);
  assert.notEqual(list[0].key, list[1].key);
  assert.equal(move(list, { key: null, index: 0 }, 1).index, 1);
});

test('keys: several at once all count', () => {
  assert.deepEqual(keysIn('', 'jjk\x1b[A\x1b[B\x1bOA\x1bOB\rx\n\x1bOMq\x03'), {
    keys: ['down', 'down', 'up', 'up', 'down', 'up', 'down', 'enter', 'enter', 'enter', 'quit', 'quit'], pending: '',
  });
});

test('keys: a sequence cut between two chunks is one key, and a lone Escape hides none', () => {
  for (const sequence of ['\x1b[A', '\x1bOA', '\x1b[1;5A']) {
    for (let at = 1; at < sequence.length; at += 1) {
      const first = keysIn('', `j${sequence.slice(0, at)}`);
      assert.deepEqual(first.keys, ['down'], JSON.stringify(sequence.slice(0, at)));
      assert.deepEqual(keysIn(first.pending, sequence.slice(at)), { keys: ['up'], pending: '' });
    }
  }
  const lone = keysIn('', '\x1b');
  assert.deepEqual(lone.keys, []);
  assert.deepEqual(keysIn(lone.pending, 'q').keys, ['quit']);
  assert.deepEqual(keysIn(lone.pending, '\x1b[B').keys, ['down']);
  assert.deepEqual(keysIn('', '\x1bj').keys, ['down']);
  // The letters of a sequence of another key are no keys.
  assert.deepEqual(keysIn('', '\x1b[15~\x1b[3~').keys, []);
});

// --- Sizes ---------------------------------------------------------------------------------------------------------------

test('width: a wide character takes two columns, a mark none, and a cut never splits one', () => {
  assert.deepEqual(['a', '漢', '✅', 'é', '❤️', '🇫🇷', 'ｱ', 'Ａ', '‖', '◆', '▶', '≡'].map(widthOf), [1, 2, 2, 1, 2, 4, 1, 2, 1, 1, 1, 1]);
  // A terminal that does not join the parts of an emoji shows each of them: none is left out of the count.
  assert.equal(widthOf('👨‍👩‍👧'), 6);
  assert.equal(cut('漢字漢字', 6), '漢字…');
  assert.equal(cut('ab👨‍👩‍👧', 5), 'ab…');
  assert.equal(cut('abcd', 4), 'abcd');
  assert.deepEqual(wrap('one two three', 8), ['one two ', 'three']);
  assert.deepEqual(wrap('漢字漢字漢', 5), ['漢字', '漢字', '漢']);
});

const LONG = 'A 漢字 question ✅ with 👨‍👩‍👧 and é, and ' + 'much more '.repeat(30);
const crowd = () => ({
  ...EMPTY,
  waiting: Array.from({ length: 10 }, (_, i) => gateOne(`G${i}`, `S${i}`, '漢字漢字漢字漢字漢字', { question: LONG })),
  stuck: Array.from({ length: 10 }, (_, i) => stuckOne(`S${100 + i}`, 'é✅'.repeat(9))),
  running: Array.from({ length: 10 }, (_, i) => session(`S${200 + i}`, 'N'.repeat(30))),
  queue: Array.from({ length: 10 }, (_, i) => queuedOne(`plan-${i}-${'漢'.repeat(i * 6)}`)),
});

test('size: nothing overflows, and the chosen line is always in sight, with 40 entries and with none', () => {
  for (const [cols, rows] of [[60, 20], [80, 24], [140, 50]]) {
    for (const overview of [EMPTY, crowd()]) {
      const list = entries(overview, NOW);
      assert.equal(list.length, overview === EMPTY ? 0 : 40);
      let top = 0;
      // Down to the last one, then up again: the lists scroll both ways.
      const indexes = [...list.keys()];
      for (const index of [...indexes, ...indexes.toReversed(), ...(list.length ? [] : [0])]) {
        const choice = { key: list[index]?.key ?? null, index };
        const frame = render({ message: live(overview), choice, top, notice: LONG, cols, rows, now: NOW, color: true });
        ({ top } = frame);
        const lines = text(frame.lines);
        assert.equal(lines.length, rows, `${cols}x${rows}`);
        for (const line of lines) assert.ok(widthOf(line) <= cols - 1, `${cols}x${rows}: ${line}`);
        if (!list.length) continue;
        const chosen = lines.filter((line) => line.startsWith('> '));
        assert.equal(chosen.length, 1, `${cols}x${rows} at ${index}`);
        assert.ok(chosen[0].includes(list[index].address ?? list[index].plan.slice(0, 7)), `${cols}x${rows} at ${index}: ${chosen[0]}`);
      }
    }
  }
});

test('size: the title of a section comes back into sight with its first line', () => {
  const overview = crowd();
  const list = entries(overview, NOW);
  const bottom = render({ message: live(overview), choice: { key: list[39].key, index: 39 }, cols: 80, rows: 24, now: NOW });
  const first = render({ message: live(overview), choice: { key: list[0].key, index: 0 }, top: bottom.top, cols: 80, rows: 24, now: NOW });
  assert.equal(first.top, 0);
  assert.equal(text(first.lines)[2], 'FOR YOU');
});

test('size: a line of the lists is cut with …, while the detail wraps it all', () => {
  const lines = text(draw(live({ waiting: [gateOne('G1', 'S2', 'A', { question: `${'word '.repeat(30)}end` })] })).lines);
  assert.ok(lines.find((line) => line.startsWith('> ')).includes('…'));
  assert.ok(lines.some((line) => line.endsWith('end')));
});

test('size: a command is whole and comes before the texts, and a detail too high says that there is more', () => {
  const command = `jorch start /made/up/${'orchard/'.repeat(12)}end --permission-mode auto --api-key-file "a  b" --replace`;
  const wait = { kind: 'repository', name: 'web', problem: 'x '.repeat(600), act: 'put it back', command, since: null };
  const lines = text(draw(live({ waiting: [wait] }), { cols: 60, rows: 20 }).lines);
  const start = lines.findIndex((line) => line.startsWith('  jorch start'));
  const after = lines.findIndex((line, index) => index > start && !line.startsWith('  '));
  // Every character of the command is there, with the two spaces between its quotes.
  assert.equal(lines.slice(start, after).map((line) => line.slice(2)).join(' ').replaceAll(/\/ /g, '/'), command);
  assert.ok(start < lines.findIndex((line) => line.startsWith('You: put it back')));
  assert.ok(lines.includes(MORE));
  assert.equal(lines.indexOf(MORE), lines.length - 4);
});

test('size: a command that does not fit is left out whole, and the detail takes half of the height at most', () => {
  const overview = { waiting: [{ kind: 'handover', address: 'S6', name: 'D', times: 9, reason: 'y '.repeat(900), notices: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], since: T }] };
  for (const rows of [20, 24, 30]) {
    const lines = text(draw(live(overview), { rows, cols: 60 }).lines);
    const rules = lines.flatMap((line, index) => (line.startsWith('───') ? [index] : []));
    assert.ok(rules[2] - rules[1] - 1 <= rows / 2, `${rows}: ${rules}`);
    assert.ok(lines.includes(MORE));
    for (const line of lines.filter((one) => one.startsWith('  jorch'))) assert.match(line, /^ {2}jorch ack \d+$/);
  }
});

test('size: a command of several lines that does not fit is not shown in part', () => {
  const long = `jorch start /made/up/${'x'.repeat(400)} --replace`;
  const wait = { kind: 'orchestrator', former: 'S1', resume: 'jorch resume S1', keyed: null, command: long };
  const lines = text(draw(live({ waiting: [wait] }), { cols: 60, rows: 20 }).lines);
  assert.ok(lines.includes('  jorch resume S1'));
  assert.ok(!lines.some((line) => line.includes('jorch start') || line.includes('xxxx')), lines.join('\n'));
  assert.ok(lines.includes(MORE));
});

test('size: the numbers, and the keys with the state of the read, take two lines rather than being cut', () => {
  const lines = text(draw(live(DRAWING), { cols: 60, rows: 20 }).lines);
  assert.deepEqual(lines.slice(0, 2), ['◆ 2 for you   !! 1 stuck   ▶ 2 working   ‖ 1 at rest', '≡ 2 queued']);
  assert.deepEqual(lines.slice(-2), ['↑↓ choose  Enter open its window  q quit  m mouse: on', '● live, read 11:27:43']);
});

test('size: below 60x20, one line asks for a larger terminal, and fits', () => {
  for (const [cols, rows] of [[59, 20], [60, 19], [12, 3], [1, 1]]) {
    const { lines } = draw(live(DRAWING), { cols, rows });
    assert.equal(lines.length, 1);
    assert.ok(widthOf(lines[0]) <= Math.max(0, cols - 1), `${cols}: ${lines[0]}`);
  }
  assert.equal(draw(live(DRAWING), { cols: 59 }).lines[0], 'Needs a terminal of 60x20, q quits');
  assert.equal(draw(live(DRAWING), { cols: 60, rows: 20 }).lines.length, 20);
});

// --- Texts and colours ---------------------------------------------------------------------------------------------------

const HOSTILE = 'a\x1b]0;owned\x07\x1b[2J\x9b31m\x7f\u202e\u2066\u200f\u061c\u2028\u2029\u200b\u00ad\ufeff\u{e0041}\ud800\r\x00\u200d\u115f\u3164z';
const FORBIDDEN = /[\x00-\x1f\x7f-\x9f\u00ad\u061c\u115f\u200b-\u200f\u2028-\u202e\u2060-\u2069\u3164\ufeff\u{e0000}-\u{e007f}\ud800-\udfff]/u;
// Every text of a value, the words that choose a form excepted unless asked for.
const poison = (value, keep) => (typeof value === 'string' ? HOSTILE
  : Array.isArray(value) ? value.map((one) => poison(one, keep))
    : value && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).map(([key, one]) => [key, keep.includes(key) ? one : poison(one, keep)])) : value);

test('texts: none of the registry can drive the terminal, wherever it is shown', () => {
  const full = {
    ...EMPTY,
    waiting: [...EVERY.map(([wait]) => wait), gateOne('G2', 'S2', 'A', { commit: 'abc', repo: 'web' }),
      { kind: 'no-go', address: 'S3', name: 'B', plan: 'p', repo: 'r', tell: null, keyed: 'S1', command: 'c', announced: 'G9' }],
    announced: [{ gate: 'G9', type: 'go', question: 'Go?', plan: 'p', address: 'S1', name: 'J', since: T, repo: 'web' }],
    stuck: [stuckOne('S8', 'B', { cause: 'blocked', text: 't', held: { instruction: 'I1', ends: null }, handover: { role: 'outgoing', other: 'S9', goesOn: true } })],
    running: [session('S9', 'R', { works: false, state: 'odd', integration: 'refused', report: { version: 1, verdict: 'done', stale: true } })],
    queue: [queuedOne('q', { wait: 'repository', problem: 'p', requires: [{ name: 'n', state: 's' }], level: 'l', declined: 'G1', held: { instruction: 'I', ends: null } })],
    slots: { total: 'x', holders: [] },
  };
  // With the kinds as they are, so that each form is drawn, then with every word unknown.
  for (const overview of [poison(full, ['kind', 'cause', 'wait', 'next', 'left']), poison(full, [])]) {
    for (const { key } of entries(overview, NOW)) {
      const { lines } = render({ message: live(overview), choice: { key, index: 0 }, notice: HOSTILE, cols: 140, rows: 60, now: NOW });
      for (const line of text(lines)) assert.doesNotMatch(line, FORBIDDEN, JSON.stringify(line));
    }
  }
  for (const status of ['unreadable', 'no-registry']) {
    const { lines } = draw({ status, readAt: NOW, overview: null, folder: HOSTILE, error: HOSTILE, received: NOW });
    for (const line of text(lines)) assert.doesNotMatch(line, FORBIDDEN, JSON.stringify(line));
  }
  assert.match(clean(HOSTILE), /^a\ufffd\]0;owned\ufffd/);
});

test('texts: a new line is a space in the lists and a line in the detail, and an emoji stays one', () => {
  const lines = text(draw(live({ waiting: [gateOne('G1', 'S2', 'A', { question: 'First row?\r\nOr the\tsecond? 👨‍👩‍👧 ❤️' })] })).lines);
  assert.ok(lines.find((line) => line.startsWith('> ')).includes('First row? Or the second? 👨‍👩‍👧 ❤️'));
  assert.ok(lines.includes('First row?'));
  assert.ok(lines.includes('Or the second? 👨‍👩‍👧 ❤️'));
});

test('colours: a state is a sign and a word, the 16 colours only, and none without them', () => {
  const choice = { key: 'session S3', index: 3 };
  const coloured = draw(live(DRAWING), { color: true, choice }).lines.join('\n');
  const codes = [...coloured.matchAll(/\x1b\[([\d;]*)m/g)].flatMap((match) => match[1].split(';').map(Number));
  assert.deepEqual([...new Set(codes)].filter((code) => ![0, 1, 7, 31, 32, 33, 34, 35, 36].includes(code)), []);
  assert.ok(coloured.includes('\x1b[31m!!\x1b[0m'), 'the sign of the stuck one is red');
  // The chosen line has none: inverted, a colour would become that of its background.
  const chosen = coloured.split('\n').find((line) => text([line])[0].startsWith('> '));
  assert.doesNotMatch(chosen, /\x1b\[[\d;]*3\d[\d;]*m/);
  const plain = draw(live(DRAWING), { color: false, choice }).lines.join('\n');
  assert.doesNotMatch(plain, /\x1b\[[\d;]*3\d[\d;]*m/);
  // The chosen line is inverted all the same, and the words are those of the coloured screen.
  assert.match(plain, /\x1b\[7m> /);
  assert.deepEqual(text(plain.split('\n')), text(coloured.split('\n')));
});

// --- The mouse, and the detail that is scrolled --------------------------------------------------------------------------

const press = (y, button = 0) => ({ button, y, up: false });
const release = (y, button = 0) => ({ button, y, up: true });
const WHEEL_UP = 64;
const WHEEL_DOWN = 65;
// Lines 0 and 1 hold nothing, 2 a title, 3 and 4 entries, 5 an empty line, 6 nothing, 7 and 8 the detail.
const AT = [
  undefined, undefined, { on: 'lists' }, { on: 'lists', key: 'a' }, { on: 'lists', key: 'b' }, { on: 'lists' }, undefined,
  { on: 'detail' }, { on: 'detail' },
];
// Events given one after the other, each `[event, time, what is drawn]`: what each one asks.
const LISTED = [{ key: 'a' }, { key: 'b' }, { key: 'c' }];
function acts(events, chosen = 'a', list = LISTED) {
  let state = {};
  return events.map(([event, now = 0, at = AT]) => {
    const answer = mouseIn(state, event, { at, list: typeof list === 'function' ? list(now) : list, choice: { key: chosen, index: 0 } }, now);
    state = answer.state;
    return answer.act || null;
  });
}
const chosenAt = (key, list = LISTED) => ({ key, index: list.findIndex((entry) => entry.key === key) });
const click = (y, time, at) => [[press(y), time, at], [release(y), time, at]];

test('mouse: a click chooses a line, and on the chosen one does what Enter does, at the release', () => {
  assert.deepEqual(acts(click(4, 0)), [null, { choose: chosenAt('b') }]);
  assert.deepEqual(acts(click(3, 0)), [null, { open: chosenAt('a') }]);
  // Titles, empty lines, the detail and what is around: nothing, nor outside the screen.
  for (const y of [0, 1, 2, 5, 6, 7, 40, -1]) assert.deepEqual(acts(click(y, 0)), [null, null], String(y));
  // Released on another line, or without a press.
  assert.deepEqual(acts([[press(4)], [release(3)]]), [null, null]);
  // Even when the lines have moved, and the same entry is there.
  assert.deepEqual(acts([[press(4)], [release(3), 0, AT.with(3, AT[4])]]), [null, null]);
  assert.deepEqual(acts([[release(4)]]), [null]);
  assert.deepEqual(acts([[press(4)], [release(4)], [release(4), 9000]]), [null, { choose: chosenAt('b') }, null]);
  // Another entry is drawn there at the release, or none any more.
  const moved = AT.with(4, { on: 'lists', key: 'c' });
  assert.deepEqual(acts([[press(4), 0, AT], [release(4), 0, moved]]), [null, null]);
  assert.deepEqual(acts([[press(4), 0, AT], [release(4), 0, []]]), [null, null]);
  // Nothing was there at the press: what has come since is not clicked.
  assert.deepEqual(acts([[press(2), 0, AT], [release(2), 0, AT.with(2, { on: 'lists', key: 'c' })]]), [null, null]);
});

test('mouse: another button or a modifier key does nothing', () => {
  for (const button of [1, 2, 4, 8, 16, 32]) {
    assert.deepEqual(acts([[press(4, button)], [release(4, button)]]), [null, null], String(button));
    // Nor does one that is pressed or released during a left click.
    assert.deepEqual(acts([[press(4)], [release(4, button)], [release(4)]]), [null, null, null], String(button));
    assert.deepEqual(acts([[press(4, button)], [release(4)]]), [null, null], String(button));
  }
});

test('mouse: two clicks of one line in less than half a second open what the first one chose', () => {
  // The first one has moved the lines: another entry is there, or nothing, and the second one still opens the first.
  for (const there of [{ on: 'lists', key: 'c' }, { on: 'lists' }, { on: 'detail' }, undefined]) {
    const moved = AT.with(4, there);
    assert.deepEqual(acts([...click(4, 1000), ...click(4, 1499, moved)], 'b').slice(1), [{ open: chosenAt('b') }, null, { open: chosenAt('b') }]);
    assert.deepEqual(acts([...click(4, 1000), ...click(4, 1499, moved)]).at(-1), { open: chosenAt('b') });
  }
  // From release to release.
  assert.deepEqual(acts([[press(4), 0], [release(4), 1000], [press(4), 1001], [release(4), 1499]]).at(-1), { open: chosenAt('b') });
  const moved = AT.with(4, { on: 'lists', key: 'c' });
  assert.deepEqual(acts([...click(4, 1000), ...click(4, 1500, moved)]).at(-1), { choose: chosenAt('c') });
  // On another line, it is a first click.
  assert.deepEqual(acts([...click(4, 0), ...click(3, 100)], 'b').at(-1), { choose: chosenAt('a') });
  // A third click is a first one again.
  assert.deepEqual(acts([...click(4, 0), ...click(4, 100), ...click(4, 200, moved)]).at(-1), { choose: chosenAt('c') });
  // A click that chose nothing is not the first of two.
  assert.deepEqual(acts([...click(2, 0), ...click(2, 100, AT.with(2, { on: 'lists', key: 'c' }))]).at(-1), { choose: chosenAt('c') });
});

test('mouse: an entry that has left the list is neither chosen nor opened, nor another in its place', () => {
  const gone = [{ key: 'a' }, { key: 'c' }];
  // It has left since it was drawn.
  assert.deepEqual(acts(click(4, 0), 'a', gone), [null, null]);
  // It has left since the first click.
  assert.deepEqual(acts([...click(4, 0), ...click(4, 100)], 'a', (now) => (now ? gone : LISTED)), [null, { choose: chosenAt('b') }, null, null]);
  // Its place is that of the list of now.
  assert.deepEqual(acts(click(4, 0), 'a', [{ key: 'z' }, { key: 'a' }, { key: 'b' }]).at(-1), { choose: { key: 'b', index: 2 } });
});

test('mouse: the wheel moves what is under it, and quick steps all act where the first one did', () => {
  const step = (y, button, time, at) => [press(y, button), time, at];
  for (const y of [2, 3, 4, 5]) assert.deepEqual(acts([step(y, WHEEL_DOWN, 0)]), [{ step: 1, on: 'lists' }], String(y));
  assert.deepEqual(acts([step(3, WHEEL_UP, 0)]), [{ step: -1, on: 'lists' }]);
  assert.deepEqual(acts([step(8, WHEEL_DOWN, 0)]), [{ step: 1, on: 'detail' }]);
  for (const y of [0, 6, 40]) assert.deepEqual(acts([step(y, WHEEL_DOWN, 0)]), [null], String(y));
  // Shift, Alt and Ctrl change nothing.
  for (const modifier of [4, 8, 16, 28]) {
    assert.deepEqual(acts([step(8, WHEEL_UP + modifier, 0)]), [{ step: -1, on: 'detail' }], String(modifier));
  }
  // Never released: an `m` does nothing. The wheel to a side, 66 and 67, neither.
  assert.deepEqual(acts([[release(3, WHEEL_DOWN)], [press(3, 66)], [press(3, 67)]]), [null, null, null]);
  // The detail has come under the pointer, or has left it: each step less than half a second after the former one stays.
  const on = (place) => AT.map(() => place);
  const lists = on({ on: 'lists' });
  const under = on({ on: 'detail' });
  assert.deepEqual(acts([step(3, WHEEL_DOWN, 1000, lists), step(3, WHEEL_DOWN, 1499, under), step(3, WHEEL_UP, 1998, under),
    step(3, WHEEL_DOWN, 2498, under)]).map((act) => act.on), ['lists', 'lists', 'lists', 'detail']);
  assert.deepEqual(acts([step(7, WHEEL_DOWN, 0, under), step(7, WHEEL_DOWN, 100, lists)]).map((act) => act.on), ['detail', 'detail']);
  // Started on nothing, they do nothing.
  assert.deepEqual(acts([step(6, WHEEL_DOWN, 0), step(3, WHEEL_DOWN, 499)]), [null, null]);
});

test('keys: m, d and u, and the events of the mouse in their place among the keys', () => {
  assert.deepEqual(keysIn('', 'md\x1b[<0;12;4Mu\x1b[<0;12;4m\x1b[<65;300;70M'), {
    keys: ['mouse', 'scroll-down', { button: 0, y: 3, up: false }, 'scroll-up', { button: 0, y: 3, up: true }, { button: 65, y: 69, up: false }],
    pending: '',
  });
});

test('keys: no event of the mouse is read as a key', () => {
  // In both forms, cut anywhere. In the old one, a column can be the letter q, and a line a k.
  for (const [event, read] of [
    ['\x1b[<0;113;13M', [{ button: 0, y: 12, up: false }]], ['\x1b[<64;1;1m', [{ button: 64, y: 0, up: true }]],
    ['\x1b[M qk', []], ['\x1b[Mjm\r', []], ['\x1b[M\x1b[q', []], ['\x1b[M \xc3\xa9', []],
  ]) {
    assert.deepEqual(keysIn('', `j${event}j`), { keys: ['down', ...read, 'down'], pending: '' }, JSON.stringify(event));
    for (let at = 1; at < event.length; at += 1) {
      const first = keysIn('', `j${event.slice(0, at)}`);
      const second = keysIn(first.pending, `${event.slice(at)}k`);
      assert.deepEqual([...first.keys, ...second.keys], ['down', ...read, 'up'], `${JSON.stringify(event)} cut at ${at}`);
    }
  }
  assert.deepEqual(keysIn('', '\x1b[M q!\x1b[M#q!').keys, []);
  // Outside the screen, or no event that is known.
  assert.deepEqual(keysIn('', '\x1b[<0;9999;9999M').keys, [{ button: 0, y: 9998, up: false }]);
  assert.deepEqual(keysIn('', '\x1b[<0;1M\x1b[<q').keys, []);
});

// An entry whose detail is far higher than the screen.
const long = (more) => gateOne('G1', 'S2', 'A', { options: Array.from({ length: 60 }, (_, i) => ({ label: `answer ${i + 1}`, text: '' })), ...more });
const detailLines = (frame) => text(frame.lines).filter((line, index) => frame.at[index]?.on === 'detail');

test('screen: what each line holds', () => {
  const overview = { waiting: [gateOne('G1', 'S2', 'A')], running: [session('S3', 'B')] };
  const frame = draw(live(overview), { rows: 24 });
  const lines = text(frame.lines);
  const held = lines.map((line, index) => (frame.at[index] ? `${frame.at[index].on} ${frame.at[index].key ?? ''}`.trim() : null));
  const rules = lines.flatMap((line, index) => (line.startsWith('───') ? [index] : []));
  assert.equal(rules.length, 3);
  assert.deepEqual(held.slice(0, rules[0] + 1), [null, null]);
  assert.deepEqual(held.slice(rules[0] + 1, rules[1]), [
    'lists', 'lists gate G1', 'lists', 'lists session S3', 'lists', 'lists',
    ...Array(rules[1] - rules[0] - 7).fill('lists'),
  ]);
  assert.equal(held[rules[1]], null);
  assert.deepEqual([...new Set(held.slice(rules[1] + 1, rules[2]))], ['detail']);
  assert.deepEqual(held.slice(rules[2]), Array(lines.length - rules[2]).fill(null));
  // Below 60x20, nothing.
  assert.deepEqual(draw(live(overview), { cols: 59 }).at, []);
  // When the lists have scrolled, each line holds the entry that it shows.
  const many = { running: Array.from({ length: 30 }, (_, i) => session(`S${i + 10}`, 'B')) };
  const scrolledDown = draw(live(many), { rows: 24, choice: { key: 'session S39', index: 29 } });
  assert.ok(scrolledDown.top > 0);
  const shownAt = text(scrolledDown.lines).flatMap((line, index) => (/^. ▶ {2}S\d+ /.test(line)
    ? [[line.match(/S\d+/)[0], scrolledDown.at[index]?.key]] : []));
  assert.ok(shownAt.length > 3);
  for (const [address, key] of shownAt) assert.equal(key, `session ${address}`);
});

test('screen: a detail that is too high says where there is more, and its last line can be reached', () => {
  for (const [cols, rows] of [[60, 20], [80, 24], [140, 50]]) {
    const message = live({ waiting: [long()] });
    const see = (scroll, more) => render({ message, scroll, cols, rows, now: NOW, ...more });
    let frame = see();
    const key = 'gate G1';
    assert.deepEqual([frame.scroll.key, frame.scroll.from], [key, 0]);
    assert.equal(detailLines(frame).at(-1), MORE);
    // One line at a time.
    const second = see({ key, from: 1 });
    assert.deepEqual(detailLines(second).slice(0, -2), detailLines(frame).slice(1, -1));
    assert.equal(detailLines(second).at(-1), '… more above and below: d, u or the wheel');
    assert.equal(detailLines(see({ key, from: 1 }, { mouse: false })).at(-1), '… more above and below: d, u');
    assert.equal(detailLines(see(undefined, { mouse: false })).at(-1), '… more below: d');
    for (let steps = 0; steps < 100; steps += 1) frame = see({ key, from: frame.scroll.from + 1 });
    assert.equal(detailLines(frame).at(-2), '  60. answer 60', `${cols}x${rows}`);
    assert.equal(detailLines(frame).at(-1), '… more above: u or the wheel');
    assert.equal(detailLines(see(frame.scroll, { mouse: false })).at(-1), '… more above: u');
    // Past the ends, it stays at them: one step back counts at once.
    assert.equal(see({ key, from: 1000 }).scroll.from, frame.scroll.from);
    assert.equal(see({ key, from: -3 }).scroll.from, 0);
  }
});

test('screen: the detail goes back to its top with another entry, and stays where it is with the same one', () => {
  const overview = { waiting: [long(), long({ gate: 'G2' })] };
  const scroll = { key: 'gate G1', from: 5 };
  const place = (more) => {
    const { key, from } = draw(live(overview), { scroll, ...more }).scroll;
    return { key, from };
  };
  assert.deepEqual(place(), scroll);
  // The same one, read again, with a line more in the lists.
  assert.equal(draw(live({ ...overview, running: [session('S3', 'B')] }), { scroll }).scroll.from, 5);
  const other = draw(live(overview), { scroll, choice: { key: 'gate G2', index: 1 } });
  assert.deepEqual([other.scroll.key, other.scroll.from], ['gate G2', 0]);
  assert.match(detailLines(other)[0], /G2/);
  // Nothing to show yet: the place is kept for it.
  assert.deepEqual(draw({ status: 'connecting', readAt: null, overview: null, received: NOW }, { scroll }).scroll, scroll);
  // Too small to show it: kept too.
  assert.deepEqual(draw(live(overview), { scroll, cols: 50 }).scroll, scroll);
});

test('screen: several steps between two drawings count as given, and stop at both ends', () => {
  const after = (scroll, steps, key = 'a') => steps.reduce((held, by) => scrolled(held, key, by), scroll).from;
  const held = { key: 'a', from: 0, last: 3 };
  assert.equal(after(held, [-1, -1, 1, 1]), 2);
  assert.equal(after(held, [1, 1, 1, 1, 1, -1]), 2);
  // Those of another entry start from its top, whatever its end.
  assert.equal(after(held, [1], 'b'), 1);
  assert.equal(after({ key: 'a', from: 3, last: 3 }, [1, 1, 1, 1, 1], 'b'), 5);
  const frame = draw(live({ waiting: [long()] }), { rows: 24 });
  assert.equal(after(frame.scroll, Array(100).fill(1), 'gate G1'), frame.scroll.last);
  assert.equal(draw(live({ waiting: [long()] }), { rows: 24, scroll: { key: 'gate G1', from: frame.scroll.last } }).scroll.from, frame.scroll.last);
});

test('screen: a command partly out of sight is left blank, unless it is higher than the detail', () => {
  // Three rows at 60 columns, between a lead and texts.
  const command = `jorch start /made/up/${'orchard/'.repeat(17)}end --replace`;
  const wait = { kind: 'repository', name: 'web', problem: 'x '.repeat(600), act: 'put it back', command, since: null };
  const message = live({ waiting: [wait] });
  for (const mouse of [true, false]) {
    const see = (from) => render({ message, scroll: { key: 'repository web', from }, cols: 60, rows: 20, now: NOW, mouse });
    const all = detailLines(see(0));
    const start = all.findIndex((line) => line.includes('jorch start'));
    const count = all.findIndex((line) => line.startsWith('You: put it back')) - start;
    assert.ok(start > 0 && count >= 2, `${start} ${count}`);
    // One of its rows above the detail: the others are blank, and nothing is written in one go.
    const above = see(start + 1);
    assert.deepEqual(detailLines(above).slice(0, count - 1), Array(count - 1).fill(''), String(mouse));
    assert.deepEqual(above.wraps, []);
    assert.ok(detailLines(above)[count - 1].startsWith('You: put it back'));
    // Whole in sight: at the first line of the detail.
    assert.ok(detailLines(see(start))[0].includes('jorch start'));
  }
  // One of its rows below the detail.
  const low = { kind: 'orchestrator', former: 'S1', resume: null, keyed: null, command: `jorch start /${'y/'.repeat(120)}` };
  const high = draw(live({ waiting: [{ ...low, command: `jorch start /${'y/'.repeat(230)}` }] }), { cols: 60, rows: 20 });
  // Higher than the detail: shown, and scrolled.
  assert.ok(detailLines(high).some((line) => line.includes('y/y/')));
});

// What an xterm shows of `out`: after a character of the last column, its cursor stays there, and clearing to the end of the
// line takes that character away. `soft` is a row that the terminal has wrapped by itself, so that a copy joins it.
function xterm(out, cols, grid = [], soft = []) {
  let [row, column, pending, wraps] = [0, 0, false, false];
  const at = (index) => (grid[index] ??= Array(cols).fill(' '));
  for (const [token, argument, end] of out.matchAll(/\x1b\[([?\d;]*)([A-Za-z])|[^\x1b]/gu)) {
    if (end === 'H') [row, column, pending] = [Number(argument.split(';')[0]) - 1, 0, false];
    else if (end === 'K') {
      at(row).fill(' ', column);
      soft[row] = false;
      pending = false;
    } else if (argument === '?7') wraps = end === 'h';
    else if (end) continue;
    else {
      const size = widthOf(token);
      if (wraps && (pending || column + size > cols)) {
        // A cell left empty before a wide character is no space of the text.
        if (!pending) at(row).fill('', column);
        [row, column, pending] = [row + 1, 0, false];
        soft[row] = true;
      }
      at(row).splice(column, size, token, ...Array(size - 1).fill(''));
      column += size;
      if (column >= cols) [column, pending] = [cols - 1, true];
    }
  }
  // The logical lines, as a selection copies them.
  const lines = [];
  grid.forEach((cells, index) => {
    if (soft[index]) lines[lines.length - 1] += cells.join('');
    else lines.push(cells.join(''));
  });
  return lines.map((line) => line.trimEnd());
}
const repository = (command) => live({ waiting: [{ kind: 'repository', name: 'web', problem: 'p', act: 'a', command, since: null }] });

test('mouse off: a command is written in one go from the first column, and a copy gives it whole', () => {
  const sized = (length) => `jorch start /made/up/${'x'.repeat(length - 'jorch start /made/up/ end'.length)} end`;
  const commands = [
    ['jorch repo add /made/up/web', 1], [sized(79), 1], [sized(80), 1], [sized(81), 2], [sized(160), 2], [sized(161), 3],
    // A character of two columns that does not fit in the last one goes to the next row.
    [`jorch ${'a'.repeat(73)}漢${'b'.repeat(78)}c`, 3],
  ];
  for (const [command, count] of commands) {
    const frame = draw(repository(command), { rows: 30, mouse: false });
    assert.deepEqual(frame.wraps.map((one) => [one.count, one.text]), [[count, command]], `${command.length}`);
    const [{ at }] = frame.wraps;
    assert.equal(frame.at[at].on, 'detail');
    const shown = xterm(changes([], frame, 80, 30).out, 80);
    assert.ok(shown.includes(command), `${command.length} in:\n${shown.join('\n')}`);
    // The line that follows is the one that the screen has there.
    assert.equal(shown[shown.indexOf(command) + 1], 'You: a.');
  }
  // With the mouse, it keeps its indent, and is cut by the console.
  const frame = draw(repository(sized(100)), { rows: 30 });
  assert.deepEqual(frame.wraps, []);
  assert.ok(text(frame.lines).some((line) => line.startsWith('  jorch start')));
});

test('mouse off: a command higher than the detail stays cut, and only as high a detail as shows it whole writes it', () => {
  // At 60x20, the detail has 10 lines at most, 9 with the line that says that there is more.
  const sized = (rows) => `jorch ${'z'.repeat(rows * 60 - 6)}`;
  const see = (rows) => render({ message: repository(sized(rows)), cols: 60, rows: 20, now: NOW, mouse: false, scroll: { key: 'repository web', from: 2 } });
  assert.deepEqual(see(9).wraps.map((one) => one.count), [9]);
  const higher = see(10);
  assert.deepEqual(higher.wraps, []);
  assert.ok(detailLines(higher).some((line) => line.startsWith('  zzz')));
  for (const rows of [9, 10]) for (const line of text(see(rows).lines)) assert.ok(widthOf(line) <= 60);
});

test('screen: what has not changed is not written again, and a command is cleared before it is written', () => {
  const command = `jorch start /made/up/${'x'.repeat(120)}`;
  const state = (more, choice) => draw(repository(command), { rows: 30, mouse: false, choice, ...more });
  const first = changes([], state(), 80, 30);
  const at0 = state().wraps[0].at;
  assert.equal(first.out.split(command).length, 2);
  assert.equal(changes(first.drawn, state(), 80, 30).out, '');
  // The time of the read goes on: its line alone is written.
  const later = changes(first.drawn, state({ message: { ...repository(command), readAt: NOW + 1000 } }), 80, 30);
  assert.match(later.out, /^\x1b\[30;1H[^\x1b]*↑↓|^\x1b\[30;1H/);
  assert.ok(later.out.includes('11:27:44') && !later.out.includes('jorch start'));
  // A screen of fewer lines leaves nothing of the former one, and one of a terminal that says no size is written.
  const small = changes(first.drawn, { lines: ['Needs'], wraps: [] }, 80, 30);
  assert.ok(small.out.startsWith('\x1b[1;1HNeeds\x1b[K') && small.out.includes(`\x1b[${at0 + 1};1H\x1b[K`));
  assert.equal(changes([], { lines: ['Needs'], wraps: [] }, 0, 0).out, '\x1b[1;1HNeeds\x1b[K');
  // Another command in the same place, then the same one a line lower: written again, its rows cleared first and not after.
  const frame = state();
  const [{ at }] = frame.wraps;
  const clear = (row) => `\x1b[${row + 1};1H\x1b[K`;
  assert.ok(first.out.includes(`${clear(at)}${clear(at + 1)}\x1b[${at + 1};1H\x1b[?7h${command}\x1b[?7l`));
  assert.ok(changes(first.drawn, draw(repository(`${command}y`), { rows: 30, mouse: false }), 80, 30).out.includes(`${command}y`));
  const lower = draw(repository(command), { rows: 30, mouse: false, notice: 'A notice.' });
  assert.notEqual(lower.wraps[0].at, at);
  assert.ok(changes(first.drawn, lower, 80, 30).out.includes(command));
  // A wider terminal wraps it elsewhere.
  assert.ok(changes(first.drawn, state(), 81, 30).out.includes(command));
});

test('screen: the line of the keys says whether the mouse is on, from 60x20', () => {
  for (const [cols, rows] of [[60, 20], [80, 24], [140, 50]]) {
    for (const [mouse, said] of [[true, 'm mouse: on'], [false, 'm mouse: off']]) {
      const lines = text(draw(live(DRAWING), { cols, rows, mouse }).lines);
      assert.ok(lines.some((line) => line.includes(`q quit  ${said}`)), `${cols}x${rows}`);
    }
  }
});

// --- The state of the reads ----------------------------------------------------------------------------------------------

test('status: each has its words, and the lists last read are not shown as live', () => {
  const statuses = [
    ['needs-recovery', '↻ needs recovery', 'Run a jorch command: it repairs the registry.'],
    ['busy', '⊠ registry busy', 'Close the other program that keeps the registry locked, such as'],
    ['unreadable', '▲ unreadable registry', 'What stops the read: not a database. Repair the registry or'],
    ['connecting', '… connecting', ''],
  ];
  for (const [status, word, sentence] of statuses) {
    const lines = text(draw({ ...live(DRAWING), status, error: 'not a database' }).lines);
    assert.ok(lines.at(-1).endsWith(`${word}, read 11:27:43`), lines.at(-1));
    assert.ok(lines.join('\n').includes(sentence), status);
    assert.ok(lines.includes('FOR YOU (as last read)'));
    assert.ok(lines.some((line) => line.startsWith('WORKING (as last read)')));
    assert.ok(lines.includes('QUEUE (as last read)'));
  }
  const none = text(draw({ status: 'no-registry', readAt: null, overview: null, folder: '/made/up/state', received: NOW }).lines);
  assert.ok(none.at(-1).endsWith('○ no registry, read unknown'));
  assert.match(none.join(' '), /Folder read: \/made\/up\/state\. Start jorch on a repository/);
  assert.equal(none[0], '◆ ? for you   !! ? stuck   ▶ ? working   ‖ ? at rest   ≡ ? queued');
  assert.equal(none.filter((line) => line === '  Unknown: the registry has not been read.').length, 3);
  const schema = (found) => text(draw({ status: 'other-schema', readAt: NOW, overview: null, schema: { found, known: [7, 8] }, received: NOW }).lines).join(' ');
  assert.match(schema(9), /schema 9 and the console reads schemas 7 and 8: update the one that is behind/);
  assert.match(schema(8), /yet a table or a column is missing/);
  assert.match(schema(null), /schema unknown .*start the console on another one/);
  assert.match(schema(9), /cannot be read now/);
});

test('status: what is empty is known so at a live read only, and a silence of the reads is told', () => {
  const empty = text(draw(live({})).lines);
  assert.equal(empty[0], '◆ 0 for you   !! 0 stuck   ▶ 0 working   ‖ 0 at rest   ≡ 0 queued');
  assert.deepEqual(empty.filter((line) => line.startsWith('  ')), [
    '  Nothing waits for you.', '  No session is stuck, working or at rest.', '  No plan waits in the queue.',
  ]);
  const old = text(draw({ ...live({}), status: 'busy' }).lines);
  assert.match(old[0], /^◆ \? for you/);
  assert.equal(old.filter((line) => line === '  Unknown now: nothing was here at the last read.').length, 3);
  // A group that has lines keeps its number.
  assert.match(text(draw({ ...live(DRAWING), status: 'busy' }).lines)[0], /^◆ 2 for you/);

  assert.ok(text(draw(live({}), { now: NOW + 20_000 }).lines).at(-1).includes('● live'));
  // Nor does a first read that does not come.
  const starting = { status: 'connecting', readAt: null, overview: null, received: NOW };
  assert.ok(text(draw(starting, { now: NOW + 20_000 }).lines).at(-1).includes('… connecting'));
  assert.ok(text(draw(starting, { now: NOW + 20_001 }).lines).at(-1).includes('✕ disconnected'));
  const silent = text(draw(live({}), { now: NOW + 20_001 }).lines);
  assert.ok(silent.at(-1).includes('✕ disconnected'), silent.at(-1));
  assert.match(silent.join(' '), /The read does not answer/);
});

test('status: with sessions and plans taken to FOR YOU, the empty sections say that there is no other', () => {
  const overview = {
    waiting: [gateOne('G1', 'S2', 'A'),
      { kind: 'plan', repo: 'orchard', name: 'sowing', path: 'p', cause: 'changed', requires: [], since: T, problem: null, ...asks }],
    running: [session('S2', 'A')], queue: [queuedOne('sowing')],
  };
  const lines = text(draw(live(overview)).lines);
  assert.ok(lines.includes('  No other session is stuck, working or at rest.'));
  assert.ok(lines.includes('  No other plan waits in the queue.'));
});

test('reads: looked at every second, read when the registry has changed and every 5 seconds in any case', () => {
  let changed = false;
  let reads = 0;
  const posted = [];
  const feed = makeFeed({
    registry: { changed: () => changed }, post: (message) => posted.push(message), clock: () => NOW,
    read: () => { reads += 1; return { status: 'ok', value: { waiting: [], reads } }; },
  });
  const after = (ticks) => {
    for (let tick = 0; tick < ticks; tick += 1) feed.tick();
    return reads;
  };
  assert.equal(after(4), 0);
  assert.equal(after(1), 1);
  assert.equal(after(4), 1);
  changed = true;
  assert.equal(after(1), 2);
  changed = false;
  assert.equal(after(4), 2);
  assert.equal(after(1), 3);
  assert.equal(posted.length, 3);
});

test('reads: each status as the server treats it', () => {
  let answer;
  let at = NOW;
  let said;
  const feed = makeFeed({
    registry: { dir: '/made/up/state', changed: () => true }, post: (message) => (said = message), clock: () => at,
    read: () => {
      if (answer instanceof Error) throw answer;
      return answer;
    },
  });
  const look = (next) => {
    answer = next;
    feed.look();
    return said && [said.status, said.readAt, said.overview];
  };
  // Busy before any read is said at once.
  assert.deepEqual(look({ status: 'busy' }), ['busy', null, null]);
  assert.deepEqual(look({ status: 'ok', value: 'first' }), ['live', NOW, 'first']);
  at = NOW + 14_999;
  // Sent again: a screen that hears nothing takes the reads for silent.
  said = null;
  assert.deepEqual(look({ status: 'busy' }), ['live', NOW, 'first']);
  at = NOW + 15_000;
  assert.deepEqual(look({ status: 'busy' }), ['busy', NOW, 'first']);
  assert.deepEqual(look({ status: 'needs-recovery' }), ['needs-recovery', NOW, 'first']);
  assert.deepEqual(look(new Error('not a database')), ['unreadable', NOW, 'first']);
  assert.equal(said.error, 'not a database');
  assert.deepEqual(look({ status: 'no-registry' }), ['no-registry', NOW, null]);
  assert.equal(said.folder, '/made/up/state');
  assert.deepEqual(look({ status: 'other-schema', found: 9, known: [8] }), ['other-schema', NOW, null]);
  assert.deepEqual([said.schema, said.folder], [{ found: 9, known: [8] }, undefined]);
  assert.deepEqual(look({ status: 'ok', value: 'again' }), ['live', NOW + 15_000, 'again']);
});

test('reads: a registry that cannot be looked at is unreadable, and the lists are kept', () => {
  let said;
  const feed = makeFeed({
    registry: { changed: () => { throw new Error('gone'); } }, post: (message) => (said = message),
    message: { status: 'live', readAt: NOW, schema: null, overview: 'kept' }, read: () => assert.fail('not read'),
  });
  feed.tick();
  assert.deepEqual([said.status, said.overview, said.error], ['unreadable', 'kept', 'gone']);
});

// --- In a pseudo-terminal ------------------------------------------------------------------------------------------------

// By its path: a test may give the console a `PATH` without it.
const SCRIPT = spawnSync('sh', ['-c', 'command -v script'], { encoding: 'utf8' }).stdout.trim() || 'script';
const TERMINAL = fileURLToPath(new URL('../server/terminal.mjs', import.meta.url));
const quoted = (value) => `'${value.replaceAll("'", "'\\''")}'`;
const running = (pid) => {
  try {
    // A zombie has ended: only its parent has still to take note.
    return !/^\d+ \(.*\) Z/s.test(readFileSync(`/proc/${pid}/stat`, 'utf8'));
  } catch {
    return false;
  }
};

async function until(probe, what, ms = 30_000) {
  const end = Date.now() + ms;
  for (;;) {
    const found = probe();
    if (found) return found;
    if (Date.now() > end) assert.fail(`not seen in ${ms} ms: ${typeof what === 'function' ? what() : what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

// What a terminal shows of what the console and the shell write: the screen of the shell, and the other one.
function screens(out) {
  const shell = [];
  let other = null;
  let row = 0;
  for (const [token, sequence, argument, end] of out.matchAll(/(\x1b\[([?\d;]*)([A-Za-z]))|\r?\n|[^\x1b\r\n]+|[^]/g)) {
    const lines = other ?? shell;
    if (!sequence) {
      if (token.endsWith('\n')) row += 1;
      else if (token !== '\r') lines[row] = (lines[row] ?? '') + token;
    } else if (end === 'H') {
      row = Number(argument.split(';')[0]) - 1;
      lines[row] = '';
    } else if (end === 'J' && argument === '') lines.length = row;
    else if (end === 'J' && argument === '2') lines.length = 0;
    else if (argument === '?1049' && end === 'h') [other, row] = [[], 0];
    else if (argument === '?1049' && end === 'l') [other, row] = [null, shell.length];
  }
  return { shell: Array.from(shell, (line) => line ?? ''), other: other && Array.from(other, (line) => line ?? '') };
}

/**
 * The console in a pseudo-terminal of 80x24, over a made registry: `script` types what is written to it, and the shell around
 * the console tells how it has left the terminal. `jorch` is a false one, whose behaviour is in the file `mode`.
 */
function terminal(t, registry, { env = {}, node = [], bin, cols = 80, rows = 24, detached = false } = {}) {
  const dir = temporary(t);
  const file = (name) => join(dir, name);
  const contents = (name) => (existsSync(file(name)) ? readFileSync(file(name), 'utf8') : '');
  if (!bin) {
    bin = dir;
    writeFileSync(file('jorch'), `#!/bin/sh
here=${quoted(dir)}
echo "$*" >> "$here/args"
case "$(cat "$here/mode" 2>/dev/null)" in
  breaks) stty raw -echo;;
  polite) sh -c 'trap "echo told > \"$0/told\"; exit 0" TERM; echo $$ >> "$0/pids"; while :; do sleep 0.05; done' "$here" &
    echo $$ >> "$here/pids"; echo "WINDOW of $2"; wait;;
  refuse) echo "jorch: $2 has no window any more" >&2; exit 3;;
  quiet) exit 3;;
  stays) sleep 60 & echo $! >> "$here/pids"; echo "jorch: refused all the same" >&2; exit 3;;
  tree) sleep 60 & echo $! >> "$here/pids"; echo $$ >> "$here/pids"; echo "WINDOW of $2"; wait;;
  deafchild) (trap '' TERM HUP; exec sleep 60) & echo $! >> "$here/pids"; echo $$ >> "$here/pids"; echo "WINDOW of $2"; wait;;
  deaf) trap '' TERM HUP; sleep 60 & echo $! >> "$here/pids"; echo $$ >> "$here/pids"; echo "WINDOW of $2"; wait;;
  *)
    sleep 1.5
    ls -l /proc/$PPID/fd 2>/dev/null | grep -c registry.db > "$here/open"
    stty -a > "$here/stty"
    echo "WINDOW of $2"
    read -r line
    printf '%s\\n' "$line" >> "$here/typed";;
esac
`);
    chmodSync(file('jorch'), 0o755);
  }
  // `detached`: in a session of its own, so that no SIGHUP tells it that the terminal has gone away.
  const command = [...(detached ? ['setsid'] : []), process.execPath, ...node, TERMINAL].map(quoted).join(' ');
  // The shells around the console outlive a Ctrl+C typed in a window, as the shell of a human does.
  const shell = `trap : INT QUIT; stty cols ${cols} rows ${rows}; tty > ${quoted(file('tty'))}; stty -g > ${quoted(file('before'))}
    sh -c ${quoted(`echo $$ > ${quoted(file('pid'))}; exec ${command}`)}
    echo "status=$?"; stty -g > ${quoted(file('after'))}; echo ENDED; exec sleep 60`;
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !['NO_COLOR', 'NODE_OPTIONS'].includes(name)));
  const script = spawn(SCRIPT, ['-q', '-f', '-c', shell, '/dev/null'], {
    env: { ...clean, SHELL: '/bin/sh', TERM: 'xterm', HOME: dir, JORCH_STATE_DIR: registry.dir, PATH: `${bin}:${process.env.PATH}`, ...env },
  });
  let out = '';
  script.stdout.setEncoding('utf8').on('data', (data) => (out += data));
  script.stderr.resume();
  const ended = new Promise((resolve) => script.on('close', resolve));
  t.after(async () => {
    const left = [contents('pid'), ...contents('pids').split('\n')].map(Number).filter(Boolean);
    script.kill('SIGKILL');
    for (const pid of left) if (running(pid)) process.kill(pid, 'SIGKILL');
    await ended;
  });
  const screen = () => screens(out);
  const shown = () => (screen().other ?? screen().shell).join('\n');
  return {
    file, contents, screen, shown, script, ended,
    out: () => out,
    pid: () => Number(contents('pid')),
    mode: (mode) => writeFileSync(file('mode'), mode),
    type: (keys) => script.stdin.write(keys),
    see: (pattern, ms) => until(() => (typeof pattern === 'string' ? shown().includes(pattern) : pattern.test(shown())), () => `${pattern} in:\n${shown()}`, ms),
    chosen: () => shown().split('\n').find((line) => line.includes('> '))?.replace(/\x1b\[[\d;]*m/g, ''),
    // The terminal as it was: the former screen, the cursor, the echo and the settings.
    async gone(status) {
      await until(() => out.includes('ENDED') && contents('after'), () => `the end of the console in:\n${shown()}`);
      assert.equal(screen().other, null, 'the former screen is back');
      assert.ok(out.lastIndexOf('\x1b[?25h') > out.lastIndexOf('\x1b[?25l'), 'the cursor is back');
      assert.ok(out.lastIndexOf('\x1b[?7h') > out.lastIndexOf('\x1b[?7l'));
      for (const mode of ['1000', '1006']) assert.ok(out.lastIndexOf(`\x1b[?${mode}l`) > out.lastIndexOf(`\x1b[?${mode}h`), `mouse ${mode}`);
      assert.equal(contents('after'), contents('before'), 'the settings of the terminal are back');
      assert.ok(screen().shell.includes(`status=${status}`), screen().shell.join('\n'));
    },
  };
}

// A question of S2, and the orchestrator S1.
function asked(t) {
  const registry = makeRegistry(t, { timeout: 2000 });
  made.gateAsked(registry);
  return registry;
}
const QUESTION = 'Which graft for the old trees?';

test('terminal: the screen of the registry, the keys, a resize, a change of the registry, and q', async (t) => {
  const registry = asked(t);
  const pty = terminal(t, registry);
  await pty.see('● live');
  await pty.see(QUESTION);
  assert.match(pty.chosen(), /> ◆ {2}S2 /);
  assert.ok(pty.out().includes('\x1b[33m◆'), 'in colour');
  pty.type('j');
  await until(() => /> ▶|> ‖/.test(pty.chosen()), 'the choice on the orchestrator');
  pty.type('\x1b[A');
  await until(() => pty.chosen().includes('> ◆'), 'the choice back');

  const device = pty.contents('tty').trim();
  assert.equal(spawnSync('stty', ['-F', device, 'cols', '50', 'rows', '20']).status, 0);
  await pty.see('Needs a terminal of 60x20, q quits');
  assert.equal(pty.screen().other.filter(Boolean).length, 1);
  assert.equal(spawnSync('stty', ['-F', device, 'cols', '100', 'rows', '30']).status, 0);
  await until(() => pty.screen().other?.length === 30 && pty.shown().includes(QUESTION), 'the screen at 100x30');
  // Cleared at once, since a terminal may have moved its lines: nothing else clears the screen.
  assert.ok(pty.out().includes('\x1b[2J'), 'drawn again on the resize');
  // All of it is written again, the lines that are as before included.
  assert.equal(spawnSync('stty', ['-F', device, 'rows', '31']).status, 0);
  await until(() => pty.screen().other?.length === 31 && pty.shown().includes('1 for you') && pty.shown().includes('FOR YOU'), () => `at 100x31:\n${pty.shown()}`);

  registry.exec("UPDATE gate SET question = 'Which ladder?'");
  await pty.see('Which ladder?');
  pty.type('q');
  await pty.gone(0);
  assert.equal(pty.contents('args'), '', 'jorch is not run without Enter');
});

test('terminal: a death, which changes no file, is seen; NO_COLOR takes the colours away; Ctrl+C leaves', async (t) => {
  const sleeper = spawn('sleep', ['60']);
  t.after(() => sleeper.kill('SIGKILL'));
  const registry = makeRegistry(t, { timeout: 2000 });
  made.liveRun(registry, { session: { process: made.identity(sleeper.pid, readFileSync(`/proc/${sleeper.pid}/stat`, 'utf8')) } });
  const pty = terminal(t, registry, { env: { NO_COLOR: '1' } });
  await pty.see('run, task running');
  sleeper.kill('SIGKILL');
  await pty.see('interrupted, next: the orchestrator');
  assert.doesNotMatch(pty.out(), /\x1b\[[\d;]*3\dm/);
  pty.type('\x03');
  await pty.gone(0);
});

test('terminal: Enter gives the window of the entry, then the screen comes back, read again', async (t) => {
  const registry = asked(t);
  const pty = terminal(t, registry);
  await pty.see(QUESTION);
  pty.type('\r');
  await pty.see('WINDOW of S2');
  assert.equal(pty.screen().other, null, 'the console has left its screen');
  assert.equal(pty.contents('args'), 'show S2\n');
  assert.equal(pty.contents('open').trim(), '0', 'the registry is closed');
  assert.match(pty.contents('stty'), /(^|\s)icanon/);
  assert.match(pty.contents('stty'), /(^|\s)echo(\s|$)/);
  const window = pty.out().length;
  // Changed while the window is open, and every key is for the window.
  registry.exec("UPDATE gate SET question = 'Which ladder?'");
  pty.type('jjjq and the rest\r');
  await until(() => pty.contents('typed') === 'jjjq and the rest\n', () => `the keys in the window: ${pty.contents('typed')}`);
  await pty.see('Which ladder?');
  await pty.see('● live');
  // Until that read, the former one was not shown as live.
  assert.match(pty.out().slice(window).replace(/\x1b\[[\d;]*m/g, ''), /connecting, read \d[^]*live, read/);
  pty.type('j');
  await until(() => /> ▶|> ‖/.test(pty.chosen()), 'the keys are read again');
  pty.type('\r');
  await pty.see('WINDOW of S1');
  pty.type('\r');
  await pty.see('● live');
  pty.type('q');
  await pty.gone(0);
  assert.equal(pty.contents('args'), 'show S2\nshow S1\n');
});

test('terminal: a refusal of jorch is said in its words, also when it leaves something behind', async (t) => {
  const pty = terminal(t, asked(t));
  await pty.see(QUESTION);
  pty.mode('refuse');
  pty.type('\r');
  await pty.see('jorch: S2 has no window any more');
  await pty.see(QUESTION);
  pty.type('j');
  await until(() => !pty.shown().includes('has no window any more'), 'the next key takes the line away');
  pty.mode('quiet');
  pty.type('\r');
  await pty.see('jorch show S1 ended with status 3 and said nothing.');
  pty.mode('stays');
  // What follows an Enter in the same keys was typed before the window: neither leaves nor moves.
  const before = pty.chosen();
  pty.type('\r\x1b[Aq');
  await pty.see('jorch: refused all the same');
  assert.equal(pty.chosen(), before);
  assert.ok(!pty.out().includes('ENDED'));
  pty.type('q');
  await pty.gone(0);
});

test('terminal: without jorch, and on an entry without a window', async (t) => {
  const registry = makeRegistry(t);
  made.interrupted(registry, { gone: true, noGo: true });
  const bin = temporary(t);
  // Nothing but the shell that the test needs: no `jorch` at all, and the console needs no other program.
  for (const tool of ['sh', 'stty', 'sleep']) symlinkSync(spawnSync('sh', ['-c', `command -v ${tool}`], { encoding: 'utf8' }).stdout.trim(), join(bin, tool));
  const pty = terminal(t, registry, { bin, env: { PATH: bin } });
  await pty.see('Restart the orchestrator');
  pty.type('\r');
  await pty.see('This entry has no window: the command to type is in its detail.');
  await pty.see('jorch resume S1');
  pty.type('q');
  await pty.gone(0);

  const known = terminal(t, asked(t), { bin, env: { PATH: bin } });
  await known.see(QUESTION);
  known.type('\r');
  await known.see('jorch is not found on your PATH: the window of S2 is not opened.');
  known.type('q');
  await known.gone(0);
});

test('terminal: no Enter opens a window in a terminal too small to show the choice', async (t) => {
  const pty = terminal(t, asked(t));
  await pty.see(QUESTION);
  assert.equal(spawnSync('stty', ['-F', pty.contents('tty').trim(), 'cols', '50']).status, 0);
  await pty.see('Needs a terminal of 60x20');
  pty.type('\r');
  pty.type('q');
  await pty.gone(0);
  assert.equal(pty.contents('args'), '');
});

test('terminal: given back on SIGTERM, SIGHUP, SIGINT and SIGQUIT', async (t) => {
  for (const [signal, status] of [['SIGTERM', 143], ['SIGHUP', 129], ['SIGINT', 130], ['SIGQUIT', 131]]) {
    const pty = terminal(t, asked(t));
    await pty.see(QUESTION);
    process.kill(pty.pid(), signal);
    await pty.gone(status);
  }
});

test('terminal: given back on an error, a rejection, and the end of the thread of the reads', async (t) => {
  const failures = [
    ['main', 'setTimeout(() => { throw new Error("boom in main"); }, 1500)', 'jorch console: Error: boom in main'],
    ['main', 'setTimeout(() => Promise.reject(new Error("never caught")), 1500)', 'jorch console: Error: never caught'],
    ['reads', 'setTimeout(() => { throw new Error("boom in the reads"); }, 1500)', 'jorch console: Error: boom in the reads'],
    ['reads', 'setTimeout(() => process.exit(0), 1500)', 'jorch console: Error: the reads have stopped'],
  ];
  for (const [where, code, said] of failures) {
    const dir = temporary(t);
    const hook = join(dir, 'hook.mjs');
    // The thread that runs git has no flag of its process: only the console and its reads load this.
    writeFileSync(hook, `import { isMainThread } from 'node:worker_threads';\nif (${where === 'main' ? '' : '!'}isMainThread) ${code};\n`);
    const pty = terminal(t, asked(t), { node: ['--import', hook] });
    await pty.gone(1);
    assert.ok(pty.screen().shell.join('\n').includes(said), pty.screen().shell.join('\n'));
  }
});

test('terminal: Ctrl+C in the window is for jorch alone', async (t) => {
  const pty = terminal(t, asked(t));
  await pty.see(QUESTION);
  pty.mode('tree');
  pty.type('\r');
  await pty.see('WINDOW of S2');
  pty.type('\x03');
  await pty.see(QUESTION);
  await pty.see('jorch show S2 was stopped by SIGINT and said nothing.');
  pty.type('q');
  await pty.gone(0);
});

test('terminal: a signal while a window is open ends what jorch runs, then gives the terminal back', async (t) => {
  // The last two ignore the signal: what jorch has started, then jorch too.
  for (const [signal, status, mode] of [
    ['SIGTERM', 143, 'tree'], ['SIGHUP', 129, 'tree'], ['SIGTERM', 143, 'deafchild'], ['SIGTERM', 143, 'deaf'], ['SIGTERM', 143, 'polite'],
  ]) {
    const pty = terminal(t, asked(t));
    await pty.see(QUESTION);
    pty.mode(mode);
    pty.type('\r');
    await pty.see('WINDOW of S2');
    const pids = await until(() => pty.contents('pids').trim().split('\n').length === 2 && pty.contents('pids').trim().split('\n').map(Number), 'jorch and its child');
    process.kill(pty.pid(), signal);
    await pty.gone(status);
    await until(() => pids.every((pid) => !running(pid)), `the end of ${pids}`, 5000);
    // What jorch runs is sent the signal too, to give the terminal back by itself.
    if (mode === 'polite') assert.equal(pty.contents('told'), 'told\n');
  }
});

test('terminal: the settings that a window leaves wrong are put back', async (t) => {
  const pty = terminal(t, asked(t));
  await pty.see(QUESTION);
  pty.mode('breaks');
  pty.type('\r');
  await until(() => pty.contents('args') === 'show S2\n', 'the window');
  await until(() => /connecting, read \d[^]*live, read/.test(pty.out()), 'the screen again');
  pty.type('q');
  await pty.gone(0);
});

test('terminal: a read that never returns is told, holds neither Enter nor q, and nothing stays', async (t) => {
  const dir = temporary(t);
  const hook = join(dir, 'hook.mjs');
  // The thread of the reads hangs after its first ones: it is not in a call of git, and cannot say that it has closed.
  writeFileSync(hook, `import { isMainThread } from 'node:worker_threads';
if (!isMainThread) setTimeout(() => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0), 1500);\n`);
  const pty = terminal(t, asked(t), { node: ['--import', hook] });
  await pty.see(QUESTION);
  await pty.see('✕ disconnected', 40_000);
  await pty.see('The read does not answer');
  pty.mode('refuse');
  pty.type('\r');
  await pty.see('jorch: S2 has no window any more');
  pty.type('q');
  await pty.gone(0);
});

test('terminal: when the terminal goes away, with a window open or not, no process is left', async (t) => {
  // Detached, no signal comes: the end of its input tells it.
  for (const [open, detached] of [[false, false], [true, false], [false, true]]) {
    const pty = terminal(t, asked(t), { detached });
    await pty.see(QUESTION);
    if (open) {
      pty.mode('tree');
      pty.type('\r');
      await pty.see('WINDOW of S2');
    }
    const pids = [pty.pid(), ...pty.contents('pids').split('\n').map(Number).filter(Boolean)];
    assert.equal(pids.length, open ? 3 : 1);
    pty.script.kill('SIGKILL');
    await until(() => pids.every((pid) => !running(pid)), `the end of ${pids}`);
  }
});

test('terminal: what follows a q in the same keys opens nothing', async (t) => {
  const pty = terminal(t, asked(t));
  await pty.see(QUESTION);
  pty.type('q\r');
  await pty.gone(0);
  assert.equal(pty.contents('args'), '');
});

test('terminal: without a terminal, one line and status 1', () => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [TERMINAL], { encoding: 'utf8', input: '', timeout: 30_000 });
  assert.deepEqual([status, stdout, stderr], [1, '', 'jorch console: the terminal screen needs a terminal on its input and its output.\n']);
});

// A `git` that answers until the file `hang` is there, then never.
function hangingGit(t) {
  const dir = temporary(t);
  writeFileSync(join(dir, 'git'), `#!/bin/sh
[ -e ${quoted(join(dir, 'hang'))} ] || exit 1
echo $$ >> ${quoted(join(dir, 'gits'))}
exec sleep 60
`);
  chmodSync(join(dir, 'git'), 0o755);
  const gits = () => (existsSync(join(dir, 'gits')) ? readFileSync(join(dir, 'gits'), 'utf8').trim().split('\n').map(Number) : []);
  t.after(() => gits().filter(running).forEach((pid) => process.kill(pid, 'SIGKILL')));
  return { dir, gits, hang: () => writeFileSync(join(dir, 'hang'), ''), answer: () => rmSync(join(dir, 'hang')) };
}

test('terminal: while git never answers, the arrows move the choice and q leaves, each in less than half a second', async (t) => {
  const git = hangingGit(t);
  const jorch = temporary(t);
  writeFileSync(join(jorch, 'jorch'), `#!/bin/sh\nls -l /proc/$PPID/fd 2>/dev/null | grep -c registry.db > ${quoted(join(jorch, 'open'))}\necho "jorch: not now" >&2\nexit 1\n`);
  chmodSync(join(jorch, 'jorch'), 0o755);
  // A new registry folder in each pass: the plan of the queue makes each read call git.
  for (const then of ['q', 'enter']) {
    const registry = makeRegistry(t, { timeout: 2000 });
    made.gateAsked(registry);
    addQueued(registry, 2, 'sowing', { repo: makeRepo(t).dir, revision: 'a1' });
    const pty = terminal(t, registry, { bin: `${git.dir}:${jorch}` });
    await pty.see(QUESTION);
    const before = git.gits().filter(running).length;
    git.hang();
    registry.exec("UPDATE session SET name = 'RUN-X' WHERE address = 'S2'");
    await until(() => git.gits().filter(running).length > before, 'a read that waits for git');
    const quick = async (keys, seen, what) => {
      const start = performance.now();
      pty.type(keys);
      await until(seen, () => `${what} in:\n${pty.shown()}`, 5000);
      assert.ok(performance.now() - start < 500, `${what}: ${Math.round(performance.now() - start)} ms`);
    };
    const first = pty.chosen();
    await quick('j', () => pty.chosen() !== first, 'the choice moves');
    await quick('\x1b[A', () => pty.chosen() === first, 'the choice moves back');
    if (then === 'enter') {
      // Below the two repositories that the answering git has found in lack, which have no window.
      await quick('jj', () => pty.chosen().includes(' S2 '), 'the choice on the question');
      // Nor does Enter wait for the read: its git is ended, and the registry closed, before jorch is run.
      await quick('\r', () => existsSync(join(jorch, 'open')), 'jorch is run');
      await pty.see('jorch: not now');
      assert.equal(readFileSync(join(jorch, 'open'), 'utf8').trim(), '0');
      await until(() => git.gits().filter(running).length > 0, 'the next read waits for git');
    }
    await quick('q', () => pty.out().includes('ENDED'), 'q leaves');
    await pty.gone(0);
    await until(() => git.gits().every((pid) => !running(pid)), 'no git left behind', 5000);
    git.answer();
  }
});

// --- The mouse in the pseudo-terminal ------------------------------------------------------------------------------------

const MOUSE_ON = '\x1b[?1000h\x1b[?1006h';
const MOUSE_OFF = '\x1b[?1006l\x1b[?1000l';
const sgr = (line, button = 0, column = 5) => `\x1b[<${button};${column};${line}M${button >= 64 ? '' : `\x1b[<${button};${column};${line}m`}`;
const times = (out, what) => out.split(what).length - 1;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
// The line of the terminal, from 1, that holds `pattern`.
const lineOf = (pty, pattern) => {
  const index = pty.screen().other?.findIndex((line) => pattern.test(line.replace(/\x1b\[[\d;]*m/g, ''))) ?? -1;
  assert.ok(index >= 0, `${pattern} in:\n${pty.shown()}`);
  return index + 1;
};
const QUESTION_LINE = /^> .{3}S2 |^ {2}.{3}S2 /;
const MAIN_LINE = /S1 +MAIN/;
const chosenIs = (pty, address) => until(() => pty.chosen()?.includes(` ${address} `), () => `${address} chosen in:\n${pty.shown()}`, 5000);

test('terminal: a click chooses a line, a second one opens it, and what follows reaches neither the window nor the lists', async (t) => {
  const pty = terminal(t, asked(t));
  await pty.see(QUESTION);
  assert.equal(times(pty.out(), MOUSE_ON), 1, 'the mouse is on at the start');
  assert.doesNotMatch(pty.out(), /\x1b\[\?100[23]h/, 'no movement is asked for');
  pty.type(sgr(lineOf(pty, MAIN_LINE)));
  await chosenIs(pty, 'S1');
  await wait(600);
  pty.type(sgr(lineOf(pty, QUESTION_LINE)));
  await chosenIs(pty, 'S2');
  await wait(600);
  const before = pty.out().length;
  // A click on the chosen line, with more in the same chunk.
  pty.type(`${sgr(lineOf(pty, QUESTION_LINE))}j${sgr(lineOf(pty, MAIN_LINE))}`);
  await until(() => pty.out().slice(before).includes(MOUSE_OFF), 'the mouse off');
  // What is on its way when the mouse is turned off.
  pty.type(`jj\r${sgr(4, 65)}${sgr(lineOf(pty, MAIN_LINE))}`);
  await pty.see('WINDOW of S2');
  const opened = pty.out();
  assert.ok(opened.lastIndexOf(MOUSE_OFF) > opened.lastIndexOf(MOUSE_ON) && opened.lastIndexOf(MOUSE_OFF) < opened.lastIndexOf('WINDOW of S2'));
  pty.type('only this\r');
  await until(() => pty.contents('typed'), 'the line typed in the window');
  assert.equal(pty.contents('typed'), 'only this\n');
  await pty.see('● live');
  await chosenIs(pty, 'S2');
  assert.equal(times(pty.out(), MOUSE_ON), 2, 'on again after the window');
  assert.equal(pty.contents('args'), 'show S2\n');
  // An event of the old form, whose bytes are no UTF-8, takes nothing of the key that follows it.
  await wait(200);
  pty.type(Buffer.from([0x1b, 0x5b, 0x4d, 0x20, 0xc3, 0xa9]));
  pty.type('j');
  await chosenIs(pty, 'S1');
  pty.type('q');
  await pty.gone(0);
});

test('terminal: two quick clicks open the entry of the first one; a press counts for the line as it was drawn', async (t) => {
  const registry = asked(t);
  const pty = terminal(t, registry);
  await pty.see(QUESTION);
  const line = lineOf(pty, MAIN_LINE);
  // The lines move between the press and the release: nothing is chosen.
  pty.type(`\x1b[<0;5;${line}M`);
  await wait(100);
  registry.exec("UPDATE gate SET question = 'Which ladder?'");
  addGate(registry, 'S1', { asks: 1, question: 'Which spade?' });
  await pty.see('Which spade?');
  pty.type(`\x1b[<0;5;${line}m`);
  await wait(200);
  await chosenIs(pty, 'S2');
  await wait(600);
  pty.mode('refuse');
  const question = lineOf(pty, /S1 .*Which spade/);
  pty.type(sgr(question));
  await chosenIs(pty, 'S1');
  pty.type(sgr(question, 0, 60));
  await pty.see('jorch: S1 has no window any more');
  assert.equal(pty.contents('args'), 'show S1\n');
  pty.type('q');
  await pty.gone(0);
});

test('terminal: a press is for the line as it is drawn, not as the keys before it in the same chunk will draw it', async (t) => {
  const registry = asked(t);
  for (let i = 10; i < 40; i += 1) addSession(registry, `S${i}`);
  const pty = terminal(t, registry);
  await pty.see(QUESTION);
  const line = lineOf(pty, /S10 +RUN-S10/);
  // These take the choice far enough down for the lists to scroll.
  pty.type(`${'j'.repeat(25)}${sgr(line)}`);
  await chosenIs(pty, 'S10');
  pty.type('q');
  await pty.gone(0);
});

test('terminal: the wheel, d and u move and scroll, and take away what the last key had to say', async (t) => {
  const registry = makeRegistry(t, { timeout: 2000 });
  made.gateAsked(registry);
  const options = JSON.stringify(Array.from({ length: 30 }, (_, i) => [`answer ${i + 1}`, null, '']));
  registry.exec(`UPDATE gate SET options = '${options}'`);
  const pty = terminal(t, registry);
  await pty.see('1. answer 1');
  const detail = () => lineOf(pty, /^Which graft/);
  pty.type(sgr(detail(), 65));
  await pty.see('more above and below');
  assert.ok(!pty.shown().includes('run of pruning'), 'one line down');
  pty.type(sgr(6, 64));
  await wait(600);
  pty.type('u');
  await pty.see('run of pruning');
  pty.type('dd');
  await until(() => !pty.shown().includes('Which graft for the old trees?\n'), 'two lines down');
  pty.type('uu');
  await pty.see('run of pruning');
  pty.type('d');
  await pty.see('more above and below');
  // Read again: it stays where it is.
  registry.exec("UPDATE session SET name = 'HEAD' WHERE address = 'S1'");
  await pty.see('HEAD');
  assert.ok(pty.shown().includes('more above and below'));
  // Over the lists, one step is one line, and the detail of the next one is at its top.
  await wait(600);
  pty.type(sgr(lineOf(pty, /^FOR YOU/), 65));
  await chosenIs(pty, 'S1');
  pty.type(sgr(lineOf(pty, /^FOR YOU/), 64));
  await chosenIs(pty, 'S2');
  assert.ok(pty.shown().includes('run of pruning'));
  // Each of them takes away what a refusal has said.
  pty.mode('refuse');
  for (const event of ['d', 'u', () => sgr(detail(), 65), () => sgr(lineOf(pty, /^FOR YOU/), 64), () => sgr(lineOf(pty, /S1 +HEAD/)), 'm']) {
    await wait(600);
    pty.type('\r');
    await pty.see('has no window any more');
    await pty.see('● live');
    pty.type(typeof event === 'function' ? event() : event);
    await until(() => !pty.shown().includes('has no window any more'), () => `the notice after ${JSON.stringify(String(event))}:\n${pty.shown()}`, 4000);
    pty.type('k');
    await chosenIs(pty, 'S2');
  }
  pty.type('q');
  await pty.gone(0);
});

test('terminal: m turns the mouse off and on, and the state is kept when a window is left', async (t) => {
  const pty = terminal(t, asked(t));
  await pty.see(QUESTION);
  await pty.see('m mouse: on');
  pty.type('m');
  await pty.see('m mouse: off');
  assert.ok(pty.out().lastIndexOf(MOUSE_OFF) > pty.out().lastIndexOf(MOUSE_ON));
  // An event sent before the terminal has heard it does nothing.
  pty.type(`${sgr(lineOf(pty, MAIN_LINE))}${sgr(4, 65)}`);
  await wait(300);
  await chosenIs(pty, 'S2');
  pty.mode('refuse');
  pty.type('\r');
  await pty.see('has no window any more');
  await pty.see('● live');
  await pty.see('m mouse: off');
  assert.equal(times(pty.out(), MOUSE_ON), 1, 'still off after the window');
  pty.type('m');
  await pty.see('m mouse: on');
  assert.equal(times(pty.out(), MOUSE_ON), 2);
  pty.type('q');
  await pty.gone(0);
});

// The question of S2 with far more answers than the screen holds, and one of S1 alike.
function longAsked(t) {
  const registry = asked(t);
  const options = JSON.stringify(Array.from({ length: 30 }, (_, i) => [`answer ${i + 1}`, null, '']));
  registry.exec(`UPDATE gate SET options = '${options}'`);
  return { registry, options };
}

test('terminal: the detail of an entry chosen in the same keys as a d is scrolled from its top', async (t) => {
  const { registry, options } = longAsked(t);
  addGate(registry, 'S1', { asks: 1, question: 'Which spade?', options });
  const pty = terminal(t, registry);
  await pty.see('1. answer 1');
  pty.type('ddddd');
  await until(() => !pty.shown().includes('Which graft for the old trees?\n'), 'scrolled');
  pty.type('jd');
  await chosenIs(pty, 'S1');
  // One line down from the top of its own detail: its head is gone, its question is not.
  await until(() => pty.shown().includes('Which spade?\n') && !pty.shown().includes('G2, asked'), () => `one line down:\n${pty.shown()}`);
  pty.type('q');
  await pty.gone(0);
});

test('terminal: below 60x20, the mouse, m, d and u do nothing', async (t) => {
  const pty = terminal(t, longAsked(t).registry);
  await pty.see(QUESTION);
  const line = lineOf(pty, MAIN_LINE);
  const device = pty.contents('tty').trim();
  assert.equal(spawnSync('stty', ['-F', device, 'cols', '50']).status, 0);
  await pty.see('Needs a terminal of 60x20');
  const before = pty.out().length;
  pty.type(`mud${sgr(line)}${sgr(line, 65)}d`);
  await wait(300);
  assert.doesNotMatch(pty.out().slice(before), /\x1b\[\?100\d/);
  assert.equal(spawnSync('stty', ['-F', device, 'cols', '80']).status, 0);
  await pty.see('m mouse: on');
  await chosenIs(pty, 'S2');
  assert.ok(pty.shown().includes('run of pruning'), 'the detail has not moved');
  pty.type('q');
  await pty.gone(0);
});

test('terminal: the mouse is given back by q and by a signal, on or off; q drops what is on its way', async (t) => {
  for (const off of [false, true]) {
    for (const [end, status] of [['q', 0], ['SIGTERM', 143], ['SIGHUP', 129]]) {
      const pty = terminal(t, asked(t));
      await pty.see(QUESTION);
      if (off) {
        pty.type('m');
        await pty.see('m mouse: off');
      }
      const before = times(pty.out(), MOUSE_OFF);
      if (end === 'q') {
        pty.type('q');
        await until(() => times(pty.out(), MOUSE_OFF) > before, 'the mouse off');
        pty.type(`${sgr(4)}xyz\r`);
      } else process.kill(pty.pid(), end);
      await pty.gone(status);
      // q turns it off, waits, then gives the terminal back; a signal gives it back at once.
      assert.equal(times(pty.out(), MOUSE_OFF) - before, end === 'q' ? 2 : 1, `${end}, off: ${off}`);
      assert.doesNotMatch(pty.out(), /\[<0;|xyz/, 'nothing is echoed');
      assert.equal(pty.contents('args'), '', 'and nothing is opened');
    }
  }
});

test('terminal: the mouse is given back on an error, on or off', async (t) => {
  for (const off of [false, true]) {
    const dir = temporary(t);
    const hook = join(dir, 'hook.mjs');
    writeFileSync(hook, `import { isMainThread } from 'node:worker_threads';
if (isMainThread) setTimeout(() => { throw new Error('boom'); }, 1500);\n`);
    const pty = terminal(t, asked(t), { node: ['--import', hook] });
    if (off) {
      await pty.see('m mouse: on');
      pty.type('m');
    }
    // `gone` looks for it.
    await pty.gone(1);
    assert.equal(times(pty.out(), MOUSE_ON), 1);
  }
});

test('terminal: with the mouse off, a long command is written whole, and a read does not write it again', async (t) => {
  const registry = makeRegistry(t, { timeout: 2000 });
  made.orchestrator(registry, { gone: true, repo: `/made/up/${'orchard-'.repeat(12)}end` });
  const pty = terminal(t, registry);
  await pty.see('Restart the orchestrator');
  const command = `jorch start /made/up/${'orchard-'.repeat(12)}end --permission-mode auto --replace`;
  assert.ok(command.length > 80);
  assert.ok(!pty.out().includes(command));
  pty.type('m');
  await until(() => pty.out().includes(`\x1b[?7h${command}\x1b[?7l`), () => `the command in ${JSON.stringify(pty.out().slice(-1500))}`, 5000);
  const before = pty.out().length;
  registry.exec("UPDATE session SET name = 'HEAD' WHERE address = 'S1'");
  await until(() => pty.out().slice(before).includes('● live') || pty.out().slice(before).includes('read'), 'the next read', 10_000);
  await wait(1500);
  assert.ok(pty.out().length > before, 'something has changed');
  assert.ok(!pty.out().slice(before).includes(command), JSON.stringify(pty.out().slice(before)));
  pty.type('q');
  await pty.gone(0);
});

test('terminal: a second signal forgets nothing of what the first one was sent to', async (t) => {
  // At once, then once jorch has ended: its child ignores both.
  for (const pause of [0, 500]) {
    const pty = terminal(t, asked(t));
    await pty.see(QUESTION);
    pty.mode('deafchild');
    pty.type('\r');
    await pty.see('WINDOW of S2');
    const [child, jorch] = await until(() => pty.contents('pids').trim().split('\n').length === 2
      && pty.contents('pids').trim().split('\n').map(Number), 'jorch and its child');
    process.kill(pty.pid(), 'SIGTERM');
    await until(() => !running(jorch), 'the end of jorch', 2000);
    await wait(pause);
    process.kill(pty.pid(), 'SIGTERM');
    await pty.gone(143);
    await until(() => !running(child), `the end of ${child} after ${pause} ms`, 5000);
  }
});
