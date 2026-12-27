// One run: its steps, their times and its last events, from registries made here, and its address in the server.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { join } from 'node:path';
import { test } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { openRegistry } from '../server/registry.mjs';
import { readRun } from '../server/run.mjs';
import * as made from './support/registry.mjs';

const { T, alive, temporary, addEvent, addGate, addIntegration, addPlan, addReport, addRun, addSession } = made;
const SERVER = join(import.meta.dirname, '..', 'server', 'server.mjs');
const FAR = 9_000_000_000_000;
// The server may be reading when a test writes: the write waits for it.
const makeRegistry = (t) => made.makeRegistry(t, { timeout: 5000 });

function read(t, registry, address = 'S2') {
  const reader = openRegistry({ dir: registry.dir });
  t.after(() => reader.close());
  const result = readRun(reader, address);
  assert.equal(result.status, 'ok');
  // As it goes out: the rows of SQLite have no prototype.
  return JSON.parse(JSON.stringify(result.value));
}

/** A go of the plan 1 for the revision of its run, asked and decided by the orchestrator. */
const addGo = (registry, row = {}) => addGate(registry, 'S1', {
  type: 'go', plan: 1, revision: 'a1b2c3', target: 'pruning', subject: '', question: 'Go for pruning?', state: 'decided',
  answer: 'Give the go', decision: 'go', executed: 0, decided_at: T + 10, ...row,
});
const GO = {
  type: 'go', state: 'decided', question: 'Go for pruning?', answer: 'Give the go', note: null, session: 'S1', options: null, byJorch: true,
};
const event = (at, actor, act, object = null) => ({ at, actor, act, object });
const record = (registry, events) => events.forEach((one) => addEvent(registry, one.at, one.actor, one.act, one.object));

test('run: a closed run with a report sent back, then a second one', (t) => {
  const registry = makeRegistry(t);
  made.orchestrator(registry);
  addPlan(registry, 1, 'pruning', { state: 'done' });
  addSession(registry, 'S2', { name: 'PRUNE', state: 'reported', attempt: 2, interactive: 1 });
  addRun(registry, 'S2', 1, { task: 'done', failures: 1 });
  registry.exec(`UPDATE task SET start_commit = 'a0', checked_commit = 'c3', results = '{"c3":{"green":true}}', ended_at = ${T + 70};
    UPDATE worktree SET state = 'removed'`);
  addGo(registry, { id: 1, note: 'made up' });
  addGate(registry, 'S2', { id: 2, plan: 1, ...made.CHOSEN, note: 'the short one', decided_at: T + 30 });
  addIntegration(registry, 'S2', 'refused', { evidence: 'not json', at: T + 80 });
  addIntegration(registry, 'S2', 'integrated', { expected: 'a0', merge: 'b0', evidence: '{"tests":{}}', at: T + 90 });
  // Of the session and of no run: it is not one of the run.
  addIntegration(registry, 'S2', 'integrated', { run: null });
  addReport(registry, 'S2', 'done', 'none', { stale: 1, precheck: 'ANOMALY', anomalies: '["no test"]', fields: '{"a":1}', at: T + 85 });
  addReport(registry, 'S2', 'done', 'none', { version: 2, acknowledged: 1, fields: '{"b":2}', detail: 'again', at: T + 95 });
  const events = [
    event(T + 5, 'S1', 'gate-ask', 'G1'), event(T + 10, 'human', 'gate-answer', 'G1'), event(T + 20, 'S1', 'launch', 'S2'),
    event(T + 25, 'S2', 'task-check'), event(T + 100, 'S1', 'close', 'S2'),
  ];
  record(registry, events);
  made.close(registry, 'S2', T + 100);
  assert.deepEqual(read(t, registry), {
    address: 'S2', name: 'PRUNE', stored: 'closed', observed: null, shown: 'closed', attempt: 2, permissionMode: 'auto', payer: 'claude', interactive: true,
    plan: { name: 'pruning', path: 'docs/plans/pruning.md' }, revision: 'a1b2c3', level: 'tier unknown, effort unknown',
    version: 'test', live: false, former: [], handover: null,
    go: { ...GO, gate: 'G1', note: 'made up', at: T + 10 }, launchedAt: T + 20, closedAt: T + 100,
    worktree: { path: '/made/up/worktrees/S2', branch: 'S2', base: 'a0', state: 'removed' },
    task: { state: 'done', failures: 1, start: 'a0', checked: 'c3', results: '{"c3":{"green":true}}', at: T + 70 },
    gates: [{
      gate: 'G2', type: 'arbitration', state: 'decided', question: 'Which graft for the old trees?', answer: 'Whip',
      note: 'the short one', at: T + 30, session: 'S2', options: null, byJorch: false,
    }],
    integrations: [
      { state: 'refused', head: 'c3', expected: null, merge: null, evidence: 'not json', at: T + 80 },
      { state: 'integrated', head: 'c3', expected: 'a0', merge: 'b0', evidence: '{"tests":{}}', at: T + 90 },
    ],
    reports: [
      {
        session: 'S2', version: 1, verdict: 'done', stale: true, precheck: 'ANOMALY', acknowledged: false, fields: '{"a":1}',
        anomalies: '["no test"]', detail: 'made up', at: T + 85,
      },
      {
        session: 'S2', version: 2, verdict: 'done', stale: false, precheck: 'OK', acknowledged: true, fields: '{"b":2}', anomalies: null,
        detail: 'again', at: T + 95,
      },
    ],
    events: events.toReversed(),
  });
});

test('run: a run that has only started', (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry, { session: { state: 'launched', holder: alive(), deadline: FAR, process: null }, run: { task: 'todo' } });
  registry.exec('UPDATE task SET started_at = NULL; UPDATE worktree SET state = \'wanted\'');
  addGo(registry);
  addEvent(registry, T + 20, 'S1', 'launch', 'S2');
  assert.deepEqual(read(t, registry), {
    address: 'S2', name: 'RUN-S2', stored: 'launched', observed: null, shown: 'launched', attempt: 0, permissionMode: 'auto', payer: 'claude', interactive: false,
    plan: { name: 'pruning', path: 'docs/plans/pruning.md' }, revision: 'a1b2c3', level: 'tier unknown, effort unknown',
    version: 'test', live: true, former: [], handover: null,
    go: { ...GO, gate: 'G1', at: T + 10 }, launchedAt: T + 20, closedAt: null,
    worktree: { path: '/made/up/worktrees/S2', branch: 'S2', base: 'a0', state: 'wanted' },
    task: { state: 'todo', failures: 0, start: null, checked: null, results: '{}', at: null },
    gates: [], integrations: [], reports: [],
    events: [event(T + 20, 'S1', 'launch', 'S2')],
  });
});

test('run: the state is observed beside the stored one', (t) => {
  const waiting = makeRegistry(t);
  made.gateAsked(waiting);
  const { stored, observed } = read(t, waiting);
  assert.deepEqual([stored, observed], ['active', 'waiting']);
  const gone = makeRegistry(t);
  made.interrupted(gone);
  assert.equal(read(t, gone).observed, 'interrupted');
});

test('run: it waits for a gate only when one of its own is asked', (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  addGate(registry, 'S2', { plan: 1, ...made.CHOSEN });
  addSession(registry, 'S20');
  addGate(registry, 'S20');
  assert.equal(read(t, registry).observed, null);
});

test('run: its gates in the order in which they were asked', (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  addGate(registry, 'S2', { id: 3, plan: 1, ...made.CHOSEN });
  addGate(registry, 'S2', { id: 7, plan: 1 });
  assert.deepEqual(read(t, registry).gates.map(({ gate }) => gate), ['G3', 'G7']);
});

test('go: the one given before the launch for the plan and the revision of the run', (t) => {
  const registry = makeRegistry(t);
  // The plan has since been authorized again, at another revision than the one of the run.
  made.liveRun(registry, { plan: { revision: 'd4e5f6' } });
  addPlan(registry, 2, 'mulching');
  // An earlier event of another act on the address is not the launch.
  addEvent(registry, T + 5, 'S1', 'tell', 'S2');
  addEvent(registry, T + 100, 'S1', 'launch', 'S2');
  // A later launch of the same address does not move the first one.
  addEvent(registry, T + 500, 'S1', 'launch', 'S2');
  addGo(registry, { id: 1, decided_at: T + 10 });
  addGo(registry, { id: 2, decided_at: T + 20 });
  // Each of these is nearer to the launch, or after it.
  addGo(registry, { id: 3, decided_at: T + 200 });
  addGo(registry, { id: 4, decided_at: T + 30, revision: 'd4e5f6' });
  addGo(registry, { id: 5, decided_at: T + 40, plan: 2 });
  addGo(registry, { id: 6, decided_at: T + 50, decision: null, answer: 'Not now' });
  addGo(registry, { id: 7, decided_at: T + 60, type: 'green-light' });
  const { go, launchedAt } = read(t, registry);
  assert.deepEqual([go, launchedAt], [{ ...GO, gate: 'G2', at: T + 20 }, T + 100]);
});

test('go: the one that goGiven makes, as jorch writes it, is that of its run', (t) => {
  const registry = makeRegistry(t);
  made.goGiven(registry);
  addEvent(registry, T + 20, 'S1', 'launch', 'S2');
  const { go } = read(t, registry);
  assert.deepEqual([go?.gate, go?.state, go?.answer, go?.at], ['G1', 'decided', 'Give the go', T]);
});

test('go: none when the launch has no event, or no go comes before it', (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  addGo(registry);
  assert.deepEqual([read(t, registry).go, read(t, registry).launchedAt], [null, null]);
  addEvent(registry, T + 5, 'S1', 'launch', 'S2');
  assert.equal(read(t, registry).go, null);
});

test('times: each is the one of the registry, or null', (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  addGate(registry, 'S2', { plan: 1 });
  addIntegration(registry, 'S2', 'refused');
  addReport(registry, 'S2', 'blocked');
  // The triggers have filled them: as an older jorch left them.
  registry.exec('UPDATE integration SET at = NULL; UPDATE report SET at = NULL; DELETE FROM worktree');
  const times = () => {
    const run = read(t, registry);
    return [run.launchedAt, run.task.at, run.gates[0].at, run.integrations[0].at, run.reports[0].at, run.closedAt, run.worktree];
  };
  // The task has only started.
  assert.deepEqual(times(), [null, T, null, null, null, null, null]);
  registry.exec(`UPDATE task SET ended_at = ${T + 5}`);
  assert.equal(times()[1], T + 5);
  registry.exec('UPDATE task SET started_at = NULL, ended_at = NULL');
  assert.equal(times()[1], null);
});

test('events: those of the address, of its gates and of its go, and of no other', (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  addSession(registry, 'S20');
  addGo(registry, { id: 2 });
  addGate(registry, 'S2', { id: 1, plan: 1 });
  addGate(registry, 'S20', { id: 12 });
  const ours = [
    event(1, 'S1', 'gate-ask', 'G2'), event(2, 'human', 'gate-answer', 'G2'), event(T + 20, 'S1', 'launch', 'S2'),
    event(4, 'S2', 'gate-ask', 'G1'), event(5, 'human', 'gate-answer', 'G12 G1'), event(6, 'human', 'gate-answer', 'G1 G12'),
    event(7, 'S2', 'listen'),
  ];
  const others = [
    event(8, 'S20', 'gate-ask', 'G12'), event(9, 'human', 'gate-answer', 'G12 G21'), event(10, 'S1', 'launch', 'S20'),
    event(11, 'S12', 'task-check'), event(12, 'S20', 'UserPromptSubmit', 'S22'), event(13, 'S1', 'close', 'S21'),
  ];
  record(registry, [...ours, ...others]);
  assert.deepEqual(read(t, registry).events, ours.toReversed());
});

test('events: the last 200, the last one first', (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  registry.exec(`WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 500)
    INSERT INTO event (at, actor, act) SELECT i, iif(i % 2, 'S2', 'S3'), 'task-check' FROM n`);
  assert.deepEqual(read(t, registry).events.map(({ at }) => at), Array.from({ length: 200 }, (_, i) => 499 - 2 * i));
});

test('events: the launch, the go and the events of a run are found however many came since', (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  addGo(registry);
  addEvent(registry, T + 20, 'S1', 'launch', 'S2', 1);
  addEvent(registry, T + 30, 'S3', 'task-check', null, 10_000_000);
  const { launchedAt, go, events } = read(t, registry);
  assert.deepEqual([launchedAt, go?.gate, events.length], [T + 20, 'G1', 1]);
});

/** The server as a command on the registry of `dir`, in a folder whose built site holds a file at an address of a run. */
async function serve(t, dir) {
  const cwd = temporary(t);
  mkdirSync(join(cwd, 'dist/browser/api/runs'), { recursive: true });
  writeFileSync(join(cwd, 'dist/browser/api/runs/notes'), 'a file of the site');
  // Never the real registry: what jorch told this very session is taken away.
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('JORCH_')));
  const child = spawn(process.execPath, [SERVER], { cwd, env: { ...env, PORT: '0', JORCH_STATE_DIR: dir } });
  t.after(() => child.kill('SIGKILL'));
  const output = { err: '' };
  child.stderr.on('data', (chunk) => { output.err += chunk; });
  const [line] = await once(child.stdout, 'data');
  const port = Number(String(line).match(/:(\d+)\//)[1]);
  const ask = (path, { method = 'GET', headers = {} } = {}) => new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, method, headers, agent: false }, (response) => {
      let body = '';
      response.on('data', (chunk) => { body += chunk; })
        .on('end', () => resolve({ status: response.statusCode, headers: response.headers, body }));
    }).on('error', reject).end();
  });
  // The files of the registry that the server holds open.
  const held = () => readdirSync(`/proc/${child.pid}/fd`).filter((fd) => {
    try {
      return readlinkSync(`/proc/${child.pid}/fd/${fd}`).startsWith(dir);
    } catch {
      return false; // closed since the listing
    }
  });
  return { ask, held, output, child, port };
}

const limit = { timeout: 60_000 };

test('server: a run is answered as JSON, and an address without a run with 404', limit, async (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  const server = await serve(t, registry.dir);
  const { status, headers, body } = await server.ask('/api/runs/S2?fresh');
  assert.deepEqual([status, headers['content-type']], [200, 'application/json; charset=utf-8']);
  assert.deepEqual(JSON.parse(body), read(t, registry));
  assert.deepEqual(server.held(), []);
  // The orchestrator has no run, and S3 is no session.
  for (const address of ['S1', 'S3']) assert.equal((await server.ask(`/api/runs/${address}`)).status, 404, address);
  assert.deepEqual(server.held(), []);
  assert.equal(server.output.err, '');
});

test('server: what is not S and digits is 404 without a read, and reaches no file', limit, async (t) => {
  const registry = makeRegistry(t);
  registry.exec('UPDATE meta SET schema = 1'); // a read would answer 503
  const server = await serve(t, registry.dir);
  for (const rest of ['', 'notes', 's2', 'S', 'S2x', 'xS2', 'S2/', 'S2/x', '%53%32', '../S2', "S2'--"]) {
    const { status, body } = await server.ask(`/api/runs/${rest}`);
    assert.deepEqual([status, body], [404, 'not found'], rest);
  }
});

test('server: another outcome than ok is 503 with its status, and the server stays up', limit, async (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  const server = await serve(t, registry.dir);
  const expect = async (status) => {
    const answer = await server.ask('/api/runs/S2');
    assert.deepEqual([answer.status, JSON.parse(answer.body)], [503, { status }]);
    assert.deepEqual(server.held(), []);
  };

  const holder = new DatabaseSync(registry.file);
  holder.exec('BEGIN EXCLUSIVE');
  await expect('busy');
  holder.close();

  // A writer killed in the middle of its transaction leaves its journal.
  const script = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1]);
    db.exec('PRAGMA cache_size = 1; BEGIN IMMEDIATE');
    const insert = db.prepare("INSERT INTO repo (path, trunk) VALUES (?, 'dev')");
    for (let i = 0; i < 2000; i += 1) insert.run(String(i).padEnd(500, 'x'));
    process.kill(process.pid, 'SIGKILL');`;
  spawnSync(process.execPath, ['-e', script, registry.file], { timeout: 60_000 });
  assert.ok(existsSync(`${registry.file}-journal`));
  await expect('needs-recovery');
  addEvent(registry, T, 'human', 'repair');
  assert.equal((await server.ask('/api/runs/S2')).status, 200);

  registry.exec('UPDATE meta SET schema = 1');
  await expect('other-schema');
  registry.exec('UPDATE meta SET schema = 2');
  assert.equal(server.output.err, '');

  // A process text that is not JSON is found once the read is over.
  registry.exec("UPDATE session SET process = 'not json'");
  await expect('unreadable');
  writeFileSync(registry.file, 'not a database, '.repeat(100));
  await expect('unreadable');

  rmSync(registry.file);
  await expect('no-registry');
  // All that the server wrote is here once it is gone.
  server.child.kill();
  await once(server.child, 'close');
  assert.match(server.output.err, /^jorch console: the registry cannot be read: SyntaxError.*\njorch console: .*not a database/);
});

test('server: a failing read of a run is said once, until a read that did not fail', limit, async (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  const server = await serve(t, registry.dir);
  // The process text is read once the transaction is over.
  const spoil = () => registry.exec("UPDATE session SET process = 'not json'");
  const statuses = async (...expected) => {
    for (const status of expected) assert.equal((await server.ask('/api/runs/S2')).status, status);
  };
  spoil();
  await statuses(503, 503, 503);
  registry.exec('UPDATE session SET process = NULL');
  await statuses(200);
  spoil();
  await statuses(503, 503);
  // All that the server wrote is here once it is gone.
  server.child.kill();
  await once(server.child, 'close');
  assert.equal(server.output.err.match(/the registry cannot be read/g).length, 2);
});

test('server: Host, Origin and method are checked before a run is read', limit, async (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  const server = await serve(t, registry.dir);
  const own = `127.0.0.1:${server.port}`;
  for (const [options, status] of [
    [{ headers: { host: 'orchard.example' } }, 403],
    [{ headers: { origin: 'http://orchard.example' } }, 403],
    [{ method: 'POST' }, 405],
    [{ headers: { host: own, origin: `http://${own}` } }, 200],
  ]) {
    for (const path of ['/api/runs/S2', '/api/runs/notes']) {
      const expected = status === 200 && path.endsWith('notes') ? 404 : status;
      assert.equal((await server.ask(path, options)).status, expected, `${path} ${JSON.stringify(options)}`);
    }
  }
});
