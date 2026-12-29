// The page Costs: the read of the server on made registries and repositories, and what the page works out, without Angular.
import assert from 'node:assert/strict';
import { renameSync } from 'node:fs';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import {
  ROWS, amountOf, atLeast, bars, money, paramsOf, reposOf, selected, sorted, sortedBy, sum, viewIn, viewOf,
} from '../app/costs/costs.ts';
import { estimatesReader, readCosts } from '../server/costs.mjs';
import { openRegistry } from '../server/registry.mjs';
import * as made from './support/registry.mjs';

// The days of the page are those of the time zone: one with a change of hour, whatever the machine.
process.env.TZ = 'Europe/Paris';

const { T, addEvent, addReport, addSession, makeRegistry, makeRepo } = made;
const MINUTE = 60_000;
const usd = (amount, more = {}) => JSON.stringify({ usd: amount, models: { 'made-up-model': amount }, whole: true, ...more });

/** A closed session with a conversation, unless `talked` is false; its start is at `T`. */
function closed(registry, address, { cost = null, talked = true, start = T, end, ...row } = {}) {
  addSession(registry, address, {
    type: 'talk', repo: '/made/up/web', state: 'closed', cost, closed_at: end === undefined ? T + 10 * MINUTE : end, ...row,
  });
  if (talked) registry.insert('transcript', { session: address, harness_id: address, path: `/made/up/${address}.jsonl` });
  if (start !== null) addEvent(registry, start, 'S0', 'launch', address);
}

const addRunRow = (registry, session, revision = 'a1b2c3') => registry.insert('run',
  { id: Number(session.slice(1)), plan: 1, session, revision, version: 'test', live: 0 });

const handOver = (registry, outgoing, incoming, state = 'transferred') => registry.insert('handover',
  { outgoing, outgoing_attempt: 0, incoming, note: 'made up', state, deadline: T });

function repositories(registry, { web = '/made/up/web', tools = '/made/up/tools' } = {}) {
  registry.insert('repo', { path: web, trunk: 'dev', label: 'web' });
  registry.insert('repo', { path: tools, trunk: 'dev', label: 'tools' });
}

/** What the server reads of `registry`, without the estimates. */
function read({ dir }) {
  const registry = openRegistry({ dir });
  try {
    return readCosts(registry);
  } finally {
    registry.close();
  }
}
const byAddress = ({ value }) => Object.fromEntries(value.sessions.map((one) => [one.address, one]));

test('D1: each closed session with its facts, the last closed first; orchestrators in, open and silent ones left out', (t) => {
  const registry = makeRegistry(t);
  repositories(registry);
  closed(registry, 'S1', { name: 'MAIN', type: 'orchestrator', cost: usd(1.5), end: T + 90 * MINUTE });
  closed(registry, 'S2', { name: 'PRUNE', type: 'run', repo: '/made/up/tools', cost: usd(3), end: T + 60 * MINUTE });
  addRunRow(registry, 'S2');
  // The last report done ends the time, whatever the closure and another report say.
  addReport(registry, 'S2', 'done', '', { at: T + 15 * MINUTE });
  addReport(registry, 'S2', 'done', '', { version: 2, at: T + 20 * MINUTE });
  addReport(registry, 'S2', 'blocked', '', { version: 3, at: T + 30 * MINUTE });
  closed(registry, 'S3', { talked: false, cost: usd(100) });
  closed(registry, 'S4', { state: 'active', cost: usd(100) });
  closed(registry, 'S5', { name: 'EARLY', type: 'framing', end: null, cost: usd(2) });
  assert.deepEqual(read(registry), { status: 'ok', value: { kept: true, sessions: [
    { address: 'S1', name: 'MAIN', type: 'orchestrator', repo: 'web', closedAt: T + 90 * MINUTE, minutes: 90, reopened: false,
      cost: { usd: 1.5, models: { 'made-up-model': 1.5 }, whole: true }, page: false },
    { address: 'S2', name: 'PRUNE', type: 'run', repo: 'tools', closedAt: T + 60 * MINUTE, minutes: 20, reopened: false,
      cost: { usd: 3, models: { 'made-up-model': 3 }, whole: true }, page: true, text: { repo: '/made/up/tools', revision: 'a1b2c3' } },
    { address: 'S5', name: 'EARLY', type: 'framing', repo: 'web', closedAt: null, minutes: null, reopened: false,
      cost: { usd: 2, models: { 'made-up-model': 2 }, whole: true }, page: false },
  ] } });
});

test('D1: a run handed over is one entry, at its last session, with the costs and the times of all its sessions', (t) => {
  const registry = makeRegistry(t);
  repositories(registry);
  closed(registry, 'S1', { type: 'run', cost: usd(2, { read: 10, written: 1 }), start: T, end: T + MINUTE });
  closed(registry, 'S2', { type: 'run', cost: usd(3, { read: 20, written: 2 }), start: T + 30 * MINUTE, end: T + 45 * MINUTE });
  closed(registry, 'S3', { type: 'run', cost: usd(4, { read: 40, written: 4 }), start: T + 40 * MINUTE, end: T + 50 * MINUTE });
  handOver(registry, 'S1', 'S2');
  handOver(registry, 'S2', 'S3');
  addRunRow(registry, 'S3');
  // The last report done of the whole line, which is not that of its last session.
  addReport(registry, 'S2', 'done', '', { at: T + 48 * MINUTE });
  addReport(registry, 'S3', 'done', '', { at: T + 46 * MINUTE });
  // A handover given up relieves nobody: the run that never took its run over is an entry of its own, without a page.
  closed(registry, 'S4', { type: 'run', cost: usd(7), end: T + 2 * MINUTE });
  handOver(registry, 'S3', 'S4', 'given-up');
  const { value } = read(registry);
  assert.deepEqual(value.sessions.map((one) => [one.address, one.cost.usd, one.minutes, one.page]), [['S3', 9, 48, true], ['S4', 7, 2, false]]);
  assert.deepEqual(value.sessions[0].cost, { usd: 9, models: { 'made-up-model': 9 }, whole: true, read: 70, written: 7 });
});

test('D1: a relieved orchestrator stays an entry beside the one that relieved it', (t) => {
  const registry = makeRegistry(t);
  repositories(registry);
  closed(registry, 'S1', { type: 'orchestrator', cost: usd(2), end: T + MINUTE });
  closed(registry, 'S2', { type: 'orchestrator', cost: usd(3), end: T + 2 * MINUTE });
  handOver(registry, 'S1', 'S2');
  assert.deepEqual(read(registry).value.sessions.map((one) => [one.address, one.cost.usd]), [['S2', 3], ['S1', 2]]);
});

test('D1: a cost that is not read, unknown, not whole, of tokens only, or a text that is none', (t) => {
  const registry = makeRegistry(t);
  repositories(registry);
  const tokens = JSON.stringify({ usd: null, models: {}, whole: false, read: 10, written: 5 });
  closed(registry, 'S1', { cost: null });
  closed(registry, 'S2', { cost: '{}' });
  closed(registry, 'S3', { cost: usd(4, { whole: false, read: 10, written: 5 }) });
  closed(registry, 'S4', { cost: tokens });
  closed(registry, 'S5', { cost: 'not json' });
  closed(registry, 'S6', { cost: '7' });
  closed(registry, 'S7', { cost: JSON.stringify({ usd: '7', models: {}, whole: true }) });
  closed(registry, 'S8', { cost: 'null' });
  const found = byAddress(read(registry));
  assert.deepEqual(Object.values(found).map((one) => one.address).sort(), ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8']);
  assert.equal(found.S1.cost, null);
  assert.deepEqual(found.S2.cost, {});
  assert.deepEqual(found.S3.cost, { usd: 4, models: { 'made-up-model': 4 }, whole: false, read: 10, written: 5 });
  assert.deepEqual(found.S4.cost, { usd: null, models: {}, whole: false, read: 10, written: 5 });
  assert.deepEqual([found.S5.cost, found.S6.cost, found.S8.cost], [{}, {}, {}]);
  assert.equal(found.S7.cost.usd, null);
});

for (const [what, first, second, cost] of [
  ['one not read and one known is not whole', null, usd(3), { usd: 3, models: { 'made-up-model': 3 }, whole: false }],
  ['one unknown and one known is not whole', '{}', usd(3), { usd: 3, models: { 'made-up-model': 3 }, whole: false }],
  ['one not read and one unknown is not read', '{}', null, null],
  ['two unknown are unknown', '{}', '{}', {}],
  ['one not whole makes it not whole', usd(1, { whole: false }), usd(3), { usd: 4, models: { 'made-up-model': 4 }, whole: false }],
]) {
  test(`D1: of the costs of a run of two sessions, ${what}`, (t) => {
    const registry = makeRegistry(t);
    repositories(registry);
    closed(registry, 'S1', { type: 'run', cost: first });
    closed(registry, 'S2', { type: 'run', cost: second });
    handOver(registry, 'S1', 'S2');
    addRunRow(registry, 'S2');
    assert.deepEqual(read(registry).value.sessions.map((one) => [one.address, one.cost]), [['S2', cost]]);
  });
}

test('D1: reopened when a claim has followed a reopening, in any session of the run: it then has no time', (t) => {
  const registry = makeRegistry(t);
  repositories(registry);
  closed(registry, 'S1', { end: T + 9 * MINUTE });
  addEvent(registry, T + 1, 'S0', 'reopen', 'S1');
  addEvent(registry, T + 2, 'S1', 'claim');
  // A reopening whose window never ran, and a resume.
  closed(registry, 'S2', { end: T + 8 * MINUTE });
  addEvent(registry, T + 1, 'S0', 'reopen', 'S2');
  closed(registry, 'S3', { end: T + 7 * MINUTE });
  addEvent(registry, T + 1, 'S0', 'resume', 'S3');
  addEvent(registry, T + 2, 'S3', 'claim');
  closed(registry, 'S4', { type: 'run', end: T + 6 * MINUTE });
  closed(registry, 'S5', { type: 'run', end: T + 6 * MINUTE });
  handOver(registry, 'S4', 'S5');
  addRunRow(registry, 'S5');
  addEvent(registry, T + 1, 'S0', 'reopen', 'S4');
  addEvent(registry, T + 2, 'S4', 'claim');
  // Without any event, its start is not known: an event of its own without an object is none.
  closed(registry, 'S6', { start: null, end: T + MINUTE });
  addEvent(registry, T - 60 * MINUTE, 'S6', 'claim');
  assert.deepEqual(read(registry).value.sessions.map((one) => [one.address, one.reopened, one.minutes]),
    [['S1', true, null], ['S2', false, 8], ['S3', false, 7], ['S5', true, null], ['S6', false, null]]);
});

for (const schema of [2, 6]) {
  test(`D1: a registry of schema ${schema} keeps no cost, and is told so`, (t) => {
    const registry = makeRegistry(t, { schema });
    addSession(registry, 'S1', { type: 'talk', state: 'closed' });
    registry.insert('transcript', { session: 'S1', harness_id: 'S1', path: '/made/up/S1.jsonl' });
    assert.deepEqual(read(registry), { status: 'ok', value: { kept: false, sessions: [] } });
  });
}

/** The text of a plan with this line of estimate, or none. */
const plan = (estimate) => `---\nid: made-up\n---\n\n## Task\n\n- role: implement\n${estimate ?? ''}- scope: ["**"]\n\nDo it.\n`;

/** Runs `S1`, `S2`... closed one after the other, the first one last, each with the text `[repo, revision]` that ran. */
function runs(registry, ...texts) {
  texts.forEach(([repo, revision], index) => {
    const address = `S${index + 1}`;
    closed(registry, address, { type: 'run', repo: repo.dir ?? repo, cost: usd(index + 1), end: T + (100 - index) * MINUTE });
    addRunRow(registry, address, revision);
  });
}

/** The estimates of a read, by address: `absent` for a session without the key; its amounts are all there. */
async function estimated(registry, estimates) {
  const sessions = await estimates(read(registry).value.sessions);
  assert.deepEqual(sessions.map((one) => one.cost.usd), sessions.map((one) => Number(one.address.slice(1))));
  assert.ok(sessions.every((one) => !('text' in one)), 'where the text is stays on the server');
  return Object.fromEntries(sessions.map((one) => [one.address, 'estimate' in one ? one.estimate : 'absent']));
}

test('D1: the estimate of the text that ran, of two repositories; none without a line, the text itself when it is no figure', async (t) => {
  const registry = makeRegistry(t);
  const [web, tools] = [makeRepo(t), makeRepo(t)];
  repositories(registry, { web: web.dir, tools: tools.dir });
  const ran = web.plan('a', '', plan('- estimate: 40 min, 3 $\n'));
  web.plan('a', '', plan('- estimate: 999 min, 999 $\n'));
  runs(registry, [web, ran], [tools, tools.plan('b', '', plan('- estimate: 110 min,\n  11.5 $\n'))],
    [web, web.plan('c', '', plan())], [tools, tools.plan('d', '', plan('- estimate: about an hour\n'))],
    [web, web.plan('e', '', 'no task here\n')]);
  assert.deepEqual(await estimated(registry, estimatesReader()), {
    S1: { minutes: 40, usd: 3 }, S2: { minutes: 110, usd: 11.5 }, S3: null, S4: 'about an hour', S5: 'absent',
  });
});

test('D1: a text that git no longer has takes away its own estimate only, and is not asked for again', async (t) => {
  const registry = makeRegistry(t);
  const web = makeRepo(t);
  repositories(registry, { web: web.dir });
  const kept = web.plan('a', '', plan('- estimate: 40 min, 3 $\n'));
  // The revision of a text that is not yet in the repository, and one that is no revision.
  web.write('later.md', plan('- estimate: 5 min, 1 $\n'));
  const lost = web.git('hash-object', 'later.md');
  const commit = web.git('rev-parse', 'dev');
  runs(registry, [web, 'x\ny'], [web, kept], [web, commit], [web, lost], ['/made/up/web//(tools)', kept]);
  const estimates = estimatesReader();
  const told = [];
  t.mock.method(console, 'error', (text) => told.push(text));
  const wanted = { S1: 'absent', S2: { minutes: 40, usd: 3 }, S3: 'absent', S4: 'absent', S5: 'absent' };
  assert.deepEqual(await estimated(registry, estimates), wanted);
  assert.equal(told.length, 3, told.join('\n'));
  web.git('hash-object', '-w', 'later.md');
  assert.deepEqual(await estimated(registry, estimates), wanted);
  assert.equal(told.length, 3, 'and said once');
});

test('D2: each revision is read once; a git that fails leaves the amounts, is told once, and is asked again', async (t) => {
  const registry = makeRegistry(t);
  const web = makeRepo(t);
  repositories(registry, { web: web.dir });
  runs(registry, [web, web.plan('a', '', plan('- estimate: 40 min, 3 $\n'))]);
  const estimates = estimatesReader();
  const told = [];
  t.mock.method(console, 'error', (text) => told.push(text));
  const away = `${web.dir}-away`;
  renameSync(web.dir, away);
  assert.deepEqual(await estimated(registry, estimates), { S1: 'absent' });
  assert.deepEqual(await estimated(registry, estimates), { S1: 'absent' });
  assert.deepEqual(told, [`jorch console: the estimates of the plans cannot be read: git fails in ${web.dir}`]);
  renameSync(away, web.dir);
  assert.deepEqual(await estimated(registry, estimates), { S1: { minutes: 40, usd: 3 } });
  renameSync(web.dir, away);
  assert.deepEqual(await estimated(registry, estimates), { S1: { minutes: 40, usd: 3 } });
  renameSync(away, web.dir);
});

test('D2: the registry read takes less than 100 ms with 1,000 closed sessions and 50,000 events', (t) => {
  const registry = makeRegistry(t);
  repositories(registry);
  const db = new DatabaseSync(registry.file, { enableForeignKeyConstraints: false });
  const series = (count) => `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ${count})`;
  db.exec(`BEGIN;
    ${series(1000)} INSERT INTO session (address, name, repo, type, state, permission_mode, cost, closed_at)
      SELECT 'S' || i, 'RUN-' || i, '/made/up/web', 'run', 'closed', 'auto', '${usd(1.25)}', ${T} + i * 60000 FROM n;
    INSERT INTO transcript (session, harness_id, path) SELECT address, address, '/made/up/' || address FROM session;
    INSERT INTO run (session, plan, revision, version, live) SELECT address, 1, 'a1b2c3', 'test', 0 FROM session;
    INSERT INTO report (session, version, verdict, fields, detail, precheck, at) SELECT address, 1, 'done', '{}', '', 'OK', closed_at FROM session;
    ${series(50000)} INSERT INTO event (at, actor, act, object)
      SELECT ${T} + i, 'S' || (i % 1000 + 1), iif(i % 10 = 0, 'resume', 'Stop'), iif(i % 7 = 0, NULL, 'S' || (i % 1000 + 1)) FROM n;
    COMMIT`);
  db.close();
  const open = openRegistry({ dir: registry.dir });
  t.after(() => open.close());
  const times = Array.from({ length: 5 }, () => {
    const from = performance.now();
    assert.equal(readCosts(open).value.sessions.length, 1000);
    return performance.now() - from;
  }).sort((a, b) => a - b);
  t.diagnostic(`median of 5 reads: ${times[2].toFixed(1)} ms, the longest ${times[4].toFixed(1)} ms`);
  assert.ok(times[2] < 100, `${times[2]} ms`);
});

// What the page works out.

/** A time of 2026, in the zone of the tests. */
const at = (month, day, hour = 12, minute = 0) => new Date(2026, month - 1, day, hour, minute).getTime();
const NOW = at(12, 28, 15); // a Monday
const session = (address, day, amount = 1, more = {}) => ({
  address, name: `RUN-${address}`, type: 'run', repo: 'web', closedAt: day === null ? null : at(...day), minutes: 10, reopened: false,
  cost: amount === null ? null : { usd: amount, whole: true }, page: true, ...more,
});
const holds = (filter, ...texts) => filter.split(/\s+/).every((word) => texts.join('\n').toLowerCase().includes(word.toLowerCase()));
const DEFAULT = { period: '14', repo: '', type: '', q: '', sort: 'closed', order: 'desc', all: false };
const view = (more) => ({ ...DEFAULT, ...more });
const addresses = (list) => list.map((one) => one.address);
const asked = (params) => viewOf((name) => params[name] ?? null);

test('D5: the address says what is not the default, and reads back the same', () => {
  assert.deepEqual(asked({}), DEFAULT);
  assert.deepEqual(paramsOf(DEFAULT), {});
  const one = { period: '7', repo: 'web', type: 'talk', q: 'two words', sort: 'cost', order: 'asc', all: true };
  assert.deepEqual(paramsOf(one), { period: '7', repo: 'web', type: 'talk', q: 'two words', sort: 'cost', order: 'asc', show: 'all' });
  assert.deepEqual(asked(paramsOf(one)), one);
  // The first way of a column is its default one.
  for (const [sort, order] of [['session', 'asc'], ['closed', 'desc'], ['time', 'desc'], ['cost', 'desc']]) {
    assert.deepEqual(paramsOf(view({ sort, order })), sort === 'closed' ? {} : { sort });
    assert.equal(asked({ sort }).order, order);
    const other = order === 'asc' ? 'desc' : 'asc';
    assert.equal(paramsOf(view({ sort, order: other })).order, other);
  }
});

test('D5: a value that means nothing there is ignored', () => {
  assert.deepEqual(asked({ period: '30', type: 'robot', sort: 'name', order: 'up', show: '10', other: '1' }), DEFAULT);
  assert.equal(viewIn(view({ repo: 'none' }), ['tools', 'web']).repo, '');
  assert.equal(viewIn(view({ repo: 'web' }), ['tools', 'web']).repo, 'web');
  // With one repository, there is no choice of it.
  assert.equal(viewIn(view({ repo: 'web' }), ['web']).repo, '');
  assert.deepEqual(reposOf([session('S1', null, 1), session('S2', null, 1, { repo: null }), session('S3', null, 1, { repo: 'a' })]), ['a', 'web']);
});

test('D4: a click sorts by its column, a second one the other way', () => {
  assert.deepEqual(sortedBy(DEFAULT, 'closed'), view({ order: 'asc' }));
  assert.deepEqual(sortedBy(view({ order: 'asc' }), 'closed'), DEFAULT);
  assert.deepEqual(sortedBy(DEFAULT, 'session'), view({ sort: 'session', order: 'asc' }));
  assert.deepEqual(sortedBy(view({ sort: 'session', order: 'asc' }), 'session'), view({ sort: 'session', order: 'desc' }));
  assert.deepEqual(sortedBy(view({ sort: 'session', order: 'asc' }), 'cost'), view({ sort: 'cost', order: 'desc' }));
});

test('D4: each column sorts both ways, an unknown value last both ways, equal ones in the order of the answer', () => {
  const list = [
    session('S1', [12, 20], 5, { name: 'b-10', minutes: null }),
    session('S2', null, null, { name: 'b-9', minutes: 30 }),
    session('S3', [12, 22], 2, { name: 'a', minutes: 20, cost: { usd: 2 } }),
    session('S4', [12, 21], 9, { name: 'c', minutes: 40 }),
    session('S5', null, null, { name: 'a', minutes: null, cost: {} }),
  ];
  const order = (sort, way) => addresses(sorted(list, view({ sort, order: way })));
  assert.deepEqual(order('session', 'asc'), ['S3', 'S5', 'S2', 'S1', 'S4']);
  assert.deepEqual(order('session', 'desc'), ['S4', 'S1', 'S2', 'S3', 'S5']);
  assert.deepEqual(order('closed', 'desc'), ['S3', 'S4', 'S1', 'S2', 'S5']);
  assert.deepEqual(order('closed', 'asc'), ['S1', 'S4', 'S3', 'S2', 'S5']);
  assert.deepEqual(order('time', 'desc'), ['S4', 'S2', 'S3', 'S1', 'S5']);
  assert.deepEqual(order('time', 'asc'), ['S3', 'S2', 'S4', 'S1', 'S5']);
  assert.deepEqual(order('cost', 'desc'), ['S4', 'S1', 'S3', 'S2', 'S5']);
  assert.deepEqual(order('cost', 'asc'), ['S3', 'S1', 'S4', 'S2', 'S5']);
  assert.deepEqual(addresses(list), ['S1', 'S2', 'S3', 'S4', 'S5'], 'the answer keeps its order');
  assert.equal(ROWS, 10);
});

test('D3, D5: 7 days are today and the six days before, from their midnight; a closure without a date is in All only', () => {
  const list = [
    session('S1', [12, 28]), session('S2', null), { ...session('S3', [12, 22]), closedAt: at(12, 22, 0, 0) },
    { ...session('S4', [12, 21]), closedAt: at(12, 21, 23, 59) }, { ...session('S5', [12, 15]), closedAt: at(12, 15, 0, 0) },
    { ...session('S6', [12, 14]), closedAt: at(12, 14, 23, 59) },
  ];
  const of = (period) => addresses(selected(list, view({ period }), NOW, holds));
  assert.deepEqual(of('7'), ['S1', 'S3']);
  assert.deepEqual(of('14'), ['S1', 'S3', 'S4', 'S5']);
  assert.deepEqual(of('all'), ['S1', 'S2', 'S3', 'S4', 'S5', 'S6']);
});

test('D5: the repository, the type and the words on the name or the address filter together', () => {
  const list = [
    session('S1', [12, 28], 1, { name: 'plum' }),
    session('S2', [12, 28], 1, { name: 'plum', repo: 'tools' }),
    session('S3', [12, 28], 1, { name: 'plum', type: 'talk' }),
    session('S4', [12, 28], 1, { name: 'pear' }),
  ];
  const of = (more) => addresses(selected(list, view(more), NOW, holds));
  assert.deepEqual(of({ repo: 'web' }), ['S1', 'S3', 'S4']);
  assert.deepEqual(of({ type: 'talk' }), ['S3']);
  assert.deepEqual(of({ q: 'plum' }), ['S1', 'S2', 'S3']);
  assert.deepEqual(of({ q: 's4' }), ['S4']);
  assert.deepEqual(of({ repo: 'web', type: 'run', q: 'plum' }), ['S1']);
});

test('D6: unknown is cost null or {}, or usd null, whatever whole says; not whole says at least', () => {
  const unknown = [null, {}, { usd: null, whole: true }, { usd: null, whole: false }].map((cost) => ({ ...session('S1', null), cost }));
  for (const one of unknown) assert.deepEqual([amountOf(one), atLeast(one)], [null, false]);
  assert.deepEqual(sum(unknown), { count: 4, usd: null, atLeast: false });
  const part = { ...session('S2', null), cost: { usd: 0, whole: false } };
  assert.deepEqual([amountOf(part), atLeast(part)], [0, true]);
  assert.deepEqual(sum([...unknown, part, session('S3', null, 2)]), { count: 6, usd: 2, atLeast: true });
  assert.deepEqual(sum([session('S3', null, 2)]), { count: 1, usd: 2, atLeast: false });
  assert.deepEqual(sum([]), { count: 0, usd: null, atLeast: false });
});

test('D3: an amount has two decimals, a total none from 10 $; added first, rounded last', () => {
  assert.equal(money(18.754), '18.75 $');
  assert.equal(money(0, false, true), 'at least 0.00 $');
  assert.equal(money(9.5, true), '9.50 $');
  assert.equal(money(10, true), '10 $');
  assert.equal(money(544.4, true, true), 'at least 544 $');
  assert.equal(money(sum([session('S1', null, 10.4), session('S2', null, 10.4)]).usd, true), '21 $');
});

const shape = ({ weekly, list }) => [weekly, list.map((bar) => [new Date(bar.from).toDateString().slice(4, 10), bar.count, bar.usd])];

test('D3: one bar for each day of the period, empty ones included, each from its midnight', () => {
  const list = [session('S1', [12, 28], 2), session('S2', [12, 28], 3), session('S3', [12, 26], null),
    { ...session('S4', [12, 22], 4), closedAt: at(12, 22, 0, 0) }, { ...session('S5', [12, 23], 6), closedAt: at(12, 23, 23, 59) }];
  assert.deepEqual(shape(bars(list, list, '7', NOW)), [false, [
    ['Dec 22', 1, 4], ['Dec 23', 1, 6], ['Dec 24', 0, null], ['Dec 25', 0, null], ['Dec 26', 1, null], ['Dec 27', 0, null], ['Dec 28', 2, 5],
  ]]);
  assert.equal(bars(list, list, '14', NOW).list.length, 14);
  // Only those of the filters are counted.
  assert.deepEqual(bars(list, [list[0]], '7', NOW).list.at(-1), { from: at(12, 28, 0, 0), count: 1, usd: 2, atLeast: false });
});

test('D3: the days are those of the time zone, also over a change of hour', () => {
  const { list } = bars([], [], '7', at(10, 28, 0, 30));
  assert.deepEqual(list.map((bar) => [new Date(bar.from).getDate(), new Date(bar.from).getHours()]), [22, 23, 24, 25, 26, 27, 28].map((day) => [day, 0]));
});

test('D3: All has a bar for each day from the first closure, then, once it is more than 31 days old, for each week from Monday', () => {
  const DAY = 86_400_000;
  const old = (age) => [{ ...session('S1', [12, 28], 1), closedAt: NOW - age }, session('S2', [12, 28], 2), session('S3', null, 5)];
  const daily = bars(old(31 * DAY), old(31 * DAY), 'all', NOW);
  assert.equal(daily.weekly, false);
  assert.equal(daily.list.length, 32);
  assert.deepEqual([daily.list[0].from, daily.list[0].usd, daily.list.at(-1).usd], [at(11, 27, 0, 0), 1, 2]);
  const weeks = old(31 * DAY + 1);
  // Whatever the filters leave: the first closure of all decides.
  assert.deepEqual(shape(bars(weeks, [weeks[1]], 'all', NOW)), [true, [
    ['Nov 23', 0, null], ['Nov 30', 0, null], ['Dec 07', 0, null], ['Dec 14', 0, null], ['Dec 21', 0, null], ['Dec 28', 1, 2],
  ]]);
  // A closure of a Sunday evening is in the week of the Monday before.
  const sunday = [{ ...session('S1', [11, 1], 3), closedAt: at(11, 1, 23, 59) }];
  assert.deepEqual(shape(bars(sunday, sunday, 'all', NOW))[1][0], ['Oct 26', 1, 3]);
  assert.deepEqual(bars([session('S3', null, 5)], [], 'all', NOW), { weekly: false, list: [] });
});

