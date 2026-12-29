// The reader of the registry and the observed states, on registries made for each test.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import fs, { chmodSync, existsSync, readdirSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setImmediate as turn } from 'node:timers/promises';
import lock from '../content/registry.lock.json' with { type: 'json' };
import { isAlive, observedState } from '../server/observed.mjs';
import { openRegistry, registryDir } from '../server/registry.mjs';
import { alive, dead, identity, makeRegistry, temporary } from './support/registry.mjs';

const OTHER = { status: 'other-schema', known: [2, 3, 4, 5, 6, 7, 8, 9, 10] };
const repos = ({ all }) => all('SELECT path FROM repo ORDER BY path').map((row) => row.path);
const ok = (...paths) => ({ status: 'ok', value: paths });

function reader(t, options) {
  const registry = openRegistry(options);
  t.after(() => registry.close());
  return registry;
}

/** A registry and its reader. */
function setup(t) {
  const registry = makeRegistry(t);
  return { ...registry, read: reader(t, { dir: registry.dir }) };
}

const addRepo = (registry, path = '/a') => registry.insert('repo', { path, trunk: 'main' });

/** Another connection that holds the file against every reader, until `end`. */
function lockOut(t, file) {
  const db = new DatabaseSync(file);
  t.after(() => db.close());
  db.exec('BEGIN EXCLUSIVE');
  return () => db.exec('ROLLBACK');
}

/** Runs `before` and `then` around the reader's next execution of `sql`: what another process may do at those very moments. */
function around(t, sql, { before, then }) {
  const { exec } = DatabaseSync.prototype;
  const mock = t.mock.method(DatabaseSync.prototype, 'exec', function (text) {
    if (text !== sql) return exec.call(this, text);
    mock.mock.restore();
    before?.();
    exec.call(this, text);
    then?.();
  });
}

/** Runs `before` and `then` around each stat of `file`, with its number: what another process may do around the reader's look. */
function aroundStat(t, file, { before, then }) {
  const real = fs.statSync;
  let calls = 0;
  const mock = t.mock.method(fs, 'statSync', (path, options) => {
    if (path !== file) return real(path, options);
    calls += 1;
    before?.(calls);
    const stat = real(path, options);
    then?.(calls);
    return stat;
  });
  const restore = () => {
    mock.mock.restore();
    syncBuiltinESMExports();
  };
  syncBuiltinESMExports();
  t.after(restore);
  return restore;
}

/** A writer killed in the middle of its transaction: it leaves its journal. */
function killWriter(file) {
  const script = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1]);
    db.exec('PRAGMA cache_size = 1; BEGIN IMMEDIATE');
    const insert = db.prepare('INSERT INTO repo (path, trunk) VALUES (?, ?)');
    for (let i = 0; i < 2000; i += 1) insert.run(String(i).padEnd(500, 'x'), 'main');
    process.kill(process.pid, 'SIGKILL');`;
  assert.equal(spawnSync(process.execPath, ['-e', script, file], { timeout: 60_000 }).signal, 'SIGKILL');
  assert.ok(existsSync(`${file}-journal`));
}

test('read: gives the plain rows of the function, with all and get and their values', (t) => {
  const registry = setup(t);
  addRepo(registry, '/a');
  addRepo(registry, '/b');
  assert.deepEqual(registry.read.read(repos), ok('/a', '/b'));
  const result = registry.read.read(({ all, get }) => [
    get('SELECT trunk FROM repo WHERE path = ?', '/b').trunk, all('SELECT path FROM repo WHERE path > ?', '/a').length,
    get('SELECT 1 FROM repo WHERE path = ?', '/absent'),
  ]);
  assert.deepEqual(result, { status: 'ok', value: ['main', 1, undefined] });
});

test('outcome: no folder, no file and no table meta yet are no-registry', (t) => {
  const dir = temporary(t);
  const never = () => assert.fail('nothing is read');
  assert.deepEqual(reader(t, { dir: join(dir, 'absent') }).read(never), { status: 'no-registry' });
  const empty = reader(t, { dir });
  assert.deepEqual(empty.read(never), { status: 'no-registry' });
  const db = new DatabaseSync(join(dir, 'registry.db'));
  t.after(() => db.close());
  assert.deepEqual(empty.read(never), { status: 'no-registry' });
  db.exec('CREATE TABLE repo (path TEXT)');
  assert.deepEqual(empty.read(never), { status: 'no-registry' });
});

for (const [name, sql, found] of [
  ['a number without a lock', 'UPDATE meta SET schema = 11', 11],
  ['a missing column', 'ALTER TABLE session DROP COLUMN kept', lock.schema],
  ['a missing table', 'DROP TABLE sent_prompt', lock.schema],
  ['meta without a row', 'DELETE FROM meta', null],
  ['meta without the column schema', 'ALTER TABLE meta DROP COLUMN schema', null],
]) {
  test(`outcome: ${name} is other-schema, and nothing else is read`, (t) => {
    const registry = setup(t);
    registry.exec(sql);
    assert.deepEqual(registry.read.read(() => assert.fail('nothing is read')), { ...OTHER, found });
  });
}

test('outcome: an extra table or column is ignored', (t) => {
  const registry = setup(t);
  registry.exec('ALTER TABLE session ADD COLUMN later TEXT; CREATE TABLE later (id TEXT)');
  assert.deepEqual(registry.read.read(repos), ok());
});

test('outcome: a writer that died leaves needs-recovery, until a write repairs the file', (t) => {
  const registry = setup(t);
  assert.deepEqual(registry.read.read(repos), ok());
  killWriter(registry.file);
  assert.equal(registry.read.changed(), true);
  for (const one of [registry.read, reader(t, { dir: registry.dir })]) {
    assert.deepEqual(one.read(repos), { status: 'needs-recovery' });
    assert.equal(one.changed(), true);
  }
  addRepo(registry);
  assert.deepEqual(registry.read.read(repos), ok('/a'));
});

test('outcome: a journal that is gone at the second look is not needs-recovery', (t) => {
  const registry = setup(t);
  assert.deepEqual(registry.read.read(repos), ok());
  killWriter(registry.file);
  // As with a living writer that rolls back: the journal that stops the first look is gone at the second.
  const restore = aroundStat(t, registry.file, { before: (call) => { if (call === 2) addRepo(registry); } });
  assert.deepEqual(registry.read.read(repos), ok('/a'));
  restore();
  assert.equal(registry.read.changed(), false);
});

test('outcome: a file gone between the look and the opening is no-registry', (t) => {
  const registry = setup(t);
  const away = `${registry.file}-away`;
  const goes = () => aroundStat(t, registry.file, { then: (call) => { if (call === 1) renameSync(registry.file, away); } });
  let restore = goes();
  assert.deepEqual(registry.read.read(() => assert.fail('nothing is read')), { status: 'no-registry' });
  restore();
  assert.equal(registry.read.changed(), false);
  renameSync(away, registry.file);
  assert.equal(registry.read.changed(), true);

  // The same under the question, on a new file that it has to open.
  assert.deepEqual(registry.read.read(repos), ok());
  renameSync(makeRegistry(t).file, registry.file);
  restore = goes();
  assert.equal(registry.read.changed(), true);
  restore();
});

test('outcome: a file renamed away and back around the opening is read', (t) => {
  const registry = setup(t);
  addRepo(registry);
  const away = `${registry.file}-away`;
  aroundStat(t, registry.file, {
    before: (call) => { if (call === 2) renameSync(away, registry.file); },
    then: (call) => { if (call === 1) renameSync(registry.file, away); },
  });
  assert.deepEqual(registry.read.read(repos), ok('/a'));
});

test('read: a file that is there and cannot be opened is not no-registry', { skip: process.getuid() === 0 }, (t) => {
  const registry = setup(t);
  chmodSync(registry.file, 0);
  assert.throws(() => registry.read.read(repos), { errcode: 14 });
  assert.equal(registry.read.changed(), true);
});

test('outcome: a writer that holds the file is busy, and nothing stays open', (t) => {
  const registry = setup(t);
  assert.deepEqual(registry.read.read(repos), ok());
  const end = lockOut(t, registry.file);
  assert.equal(registry.read.changed(), true);
  const start = performance.now();
  assert.deepEqual(registry.read.read(repos), { status: 'busy' });
  const waited = performance.now() - start;
  // The 250 ms of the specification: the room above is for a loaded machine.
  assert.ok(waited >= 240 && waited < 2500, `waited ${waited} ms`);
  assert.equal(registry.read.changed(), true);
  end();
  assert.equal(registry.read.changed(), true, 'the last read gave nothing, even if nothing was committed');
  addRepo(registry);
  assert.deepEqual(registry.read.read(repos), ok('/a'));
});

test('outcome: busy in the middle of the transaction ends it', (t) => {
  const registry = setup(t);
  let end;
  around(t, 'BEGIN', { then: () => { end = lockOut(t, registry.file); } });
  assert.deepEqual(registry.read.read(repos), { status: 'busy' });
  end();
  addRepo(registry);
  assert.deepEqual(registry.read.read(repos), ok('/a'));
});

test('read: every read ends its transaction, also when the function throws', (t) => {
  const registry = setup(t);
  registry.read.read(repos);
  addRepo(registry, '/a');
  assert.throws(() => registry.read.read(({ all }) => {
    all('SELECT * FROM repo');
    throw new Error('of the caller');
  }), /of the caller/);
  assert.equal(registry.read.changed(), true);
  addRepo(registry, '/b');
  assert.deepEqual(registry.read.read(repos), ok('/a', '/b'));
});

test('read: one transaction holds the file from the first line of the function to its last query', (t) => {
  const registry = setup(t);
  addRepo(registry);
  const other = new DatabaseSync(registry.file, { timeout: 0 });
  t.after(() => other.close());
  const write = () => assert.throws(() => other.exec("INSERT INTO repo (path, trunk) VALUES ('/b', 'main')"), { errcode: 5 });
  const { exec } = DatabaseSync.prototype;
  const result = registry.read.read(({ all, get }) => {
    write();
    // Whatever the reader would execute between two queries: the other connection tries again right after it.
    const mock = t.mock.method(DatabaseSync.prototype, 'exec', function (text) {
      exec.call(this, text);
      if (this !== other) write();
    });
    const first = all('SELECT path FROM repo');
    write();
    const second = get('SELECT count(*) AS count FROM repo');
    mock.mock.restore();
    return [first.length, second.count];
  });
  assert.deepEqual(result, { status: 'ok', value: [1, 1] });
});

test('read: a schema changed just before the transaction is told, the check is inside it', (t) => {
  const registry = setup(t);
  around(t, 'BEGIN', { before: () => registry.exec('ALTER TABLE session DROP COLUMN kept') });
  assert.deepEqual(registry.read.read(() => assert.fail('nothing is read')), { ...OTHER, found: lock.schema });
});

test('read: the connection cannot write', (t) => {
  const registry = setup(t);
  assert.throws(() => registry.read.read(({ all }) => all('DELETE FROM meta')), /readonly/);
});

test('read: 200 writes of another process all succeed with a timeout of 1 second', { timeout: 120_000 }, async (t) => {
  const registry = setup(t);
  // A short pause between two writes: back to back, their commits hold the file almost all the time, and no read gets in.
  const script = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1], { timeout: 1000 });
    const insert = db.prepare('INSERT INTO repo (path, trunk) VALUES (?, ?)');
    const pause = new Int32Array(new SharedArrayBuffer(4));
    for (let i = 0; i < 200; i += 1) {
      insert.run(String(i), 'main');
      Atomics.wait(pause, 0, 0, 5);
    }`;
  const writer = spawn(process.execPath, ['-e', script, registry.file], { stdio: ['ignore', 'ignore', 'pipe'] });
  t.after(() => writer.kill('SIGKILL'));
  let errors = '';
  writer.stderr.on('data', (chunk) => { errors += chunk; });
  let status;
  const closed = once(writer, 'close').then(([code]) => { status = code; });
  const counts = new Set();
  while (status === undefined) {
    const result = registry.read.read(repos);
    if (result.status === 'ok') counts.add(result.value.length);
    else assert.equal(result.status, 'busy');
    await turn();
  }
  await closed;
  assert.equal(status, 0, errors);
  assert.ok(counts.size > 2, 'the reads and the writes overlapped');
  assert.equal(registry.read.read(repos).value.length, 200);
});

// The list, the hashes and the modification times.
const snapshot = (dir) => readdirSync(dir).sort().map((name) => {
  const hash = createHash('sha256').update(readFileSync(join(dir, name))).digest('hex');
  return `${name} ${statSync(join(dir, name)).mtimeMs} ${hash}`;
});

test('read: 100 reads leave the files as they were, and create no file nor folder', (t) => {
  const registry = setup(t);
  addRepo(registry);
  const [empty, absent] = [temporary(t), join(temporary(t), 'absent')];
  const before = [snapshot(registry.dir), statSync(registry.dir).mtimeMs];
  for (const one of [registry.read, reader(t, { dir: empty }), reader(t, { dir: absent })]) {
    for (let i = 0; i < 100; i += 1) {
      one.read(repos);
      one.changed();
    }
  }
  assert.deepEqual([snapshot(registry.dir), statSync(registry.dir).mtimeMs], before);
  assert.deepEqual(readdirSync(empty), []);
  assert.equal(existsSync(absent), false);
});

test('changed: true before any read, then only after a commit of another connection', (t) => {
  const registry = setup(t);
  assert.equal(registry.read.changed(), true);
  registry.read.read(repos);
  assert.equal(registry.read.changed(), false);
  addRepo(registry);
  assert.equal(registry.read.changed(), true);
  assert.equal(registry.read.changed(), true, 'until it is read');
  registry.read.read(repos);
  const { prepare } = DatabaseSync.prototype;
  const asked = t.mock.method(DatabaseSync.prototype, 'prepare', function (sql) { return prepare.call(this, sql); });
  assert.equal(registry.read.changed(), false);
  assert.deepEqual(asked.mock.calls.map((call) => call.arguments[0]), ['PRAGMA data_version'], 'no table is read');
});

// Asked before the transaction, data_version would wait for the lock on its own, and the first query could wait again.
test('changed: the number is asked inside the transaction, so a commit just before it is read and not told again', (t) => {
  const registry = setup(t);
  around(t, 'BEGIN', { before: () => addRepo(registry) });
  assert.deepEqual(registry.read.read(repos), ok('/a'));
  assert.equal(registry.read.changed(), false);
});

test('changed: a commit right after the transaction of the read is not missed', (t) => {
  const registry = setup(t);
  around(t, 'ROLLBACK', { then: () => addRepo(registry) });
  assert.deepEqual(registry.read.read(repos), ok());
  assert.equal(registry.read.changed(), true);
});

test('changed: a file replaced, removed or made again is seen, and the new one is read', (t) => {
  const registry = setup(t);
  const other = makeRegistry(t);
  addRepo(other, '/other');
  registry.read.read(repos);
  renameSync(other.file, registry.file);
  assert.equal(registry.read.changed(), true);
  assert.deepEqual(registry.read.read(repos), ok('/other'));
  assert.equal(registry.read.changed(), false);

  // Replaced between two reads, without the question.
  const third = makeRegistry(t);
  addRepo(third, '/third');
  renameSync(third.file, registry.file);
  assert.deepEqual(registry.read.read(repos), ok('/third'));

  rmSync(registry.file);
  assert.equal(registry.read.changed(), true);
  assert.deepEqual(registry.read.read(repos), { status: 'no-registry' });
  assert.equal(registry.read.changed(), false);
  renameSync(makeRegistry(t).file, registry.file);
  assert.equal(registry.read.changed(), true);
  assert.deepEqual(registry.read.read(repos), ok());
});

test('changed: the connection to a replaced file is closed', (t) => {
  const registry = setup(t);
  const file = join(realpathSync(registry.dir), 'registry.db');
  // What the descriptors of this process are open on: a file that was replaced is told "(deleted)".
  const held = () => readdirSync('/proc/self/fd').flatMap((fd) => {
    try {
      const target = readlinkSync(`/proc/self/fd/${fd}`);
      return target.startsWith(file) ? [target] : [];
    } catch {
      return []; // the descriptor that listed the folder is closed by now
    }
  });
  registry.read.read(repos);
  assert.deepEqual(held(), [file]);
  renameSync(makeRegistry(t).file, registry.file);
  registry.read.read(repos);
  assert.deepEqual(held(), [file]);
});

test('close: closes the connection, and the next read opens it again', (t) => {
  const registry = setup(t);
  registry.read.read(repos);
  const closed = t.mock.method(DatabaseSync.prototype, 'close');
  registry.read.close();
  assert.equal(closed.mock.callCount(), 1);
  closed.mock.restore();
  assert.equal(registry.read.changed(), true);
  assert.deepEqual(registry.read.read(repos), ok());
});

test('folder: JORCH_STATE_DIR, else XDG_STATE_HOME, else the home; the option wins', (t) => {
  const [home, state] = [temporary(t), temporary(t)];
  const registry = makeRegistry(t);
  addRepo(registry);
  assert.equal(registryDir({ HOME: home }), join(home, '.local', 'state', 'jorch'));
  assert.equal(registryDir({ HOME: home, XDG_STATE_HOME: state }), join(state, 'jorch'));
  assert.equal(registryDir({ HOME: home, XDG_STATE_HOME: state, JORCH_STATE_DIR: registry.dir }), registry.dir);
  assert.deepEqual(reader(t, { env: { JORCH_STATE_DIR: registry.dir } }).read(repos), ok('/a'));
  assert.deepEqual(reader(t, { dir: registry.dir, env: { JORCH_STATE_DIR: home } }).read(repos), ok('/a'));
});

test('observed: the answer of the lock for each of its cases', () => {
  const now = 1000;
  const reservations = { none: [null, null], held: ['alive', now + 1], past: ['alive', now], dead: ['dead', now + 1] };
  const cases = Object.entries(lock.states);
  assert.equal(cases.length, 240);
  for (const [name, expected] of cases) {
    const [state, reservation, harness, gate, dialog] = name.split('/');
    const [holder, deadline] = reservations[reservation];
    const session = { state, holder, deadline, process: harness === 'none' ? null : harness, dialog: dialog === 'dialog' ? '{}' : null };
    const given = { asked: gate === 'asked', alive: (known) => known === 'alive', now };
    assert.equal(observedState(session, given), expected, name);
  }
});

test('observed: the rows of a registry, with the processes of the system', (t) => {
  const registry = setup(t);
  const session = { repo: '/a', type: 'run', state: 'active' };
  registry.insert('session', { ...session, address: 'S1', name: 'one', process: alive() });
  registry.insert('session', { ...session, address: 'S2', name: 'two', process: dead() });
  const { value } = registry.read.read(({ all }) => all('SELECT * FROM session ORDER BY address'));
  const states = value.map((row) => observedState(row, { asked: false, alive: isAlive, now: Date.now() }));
  assert.deepEqual(states, [null, 'interrupted']);
});

test('alive: its own process, not a child that has ended, a pid used again or another boot', () => {
  const own = JSON.parse(alive());
  assert.equal(isAlive(alive()), true);
  assert.equal(isAlive(null), false);
  assert.equal(isAlive(dead()), false);
  assert.equal(isAlive(JSON.stringify({ ...own, starttime: own.starttime - 1 })), false);
  assert.equal(isAlive(JSON.stringify({ ...own, boot_id: 'another' })), false);
});

test('alive: a command name with spaces and brackets', (t) => {
  const { title } = process;
  t.after(() => { process.title = title; });
  process.title = 'a) Z (b';
  assert.match(readFileSync('/proc/self/stat', 'utf8'), /\(a\) Z \(b\)/);
  assert.equal(isAlive(alive()), true);
});

test('alive: a zombie is dead', (t) => {
  // Not reaped before this test gives the hand back to the event loop.
  const child = spawn('true');
  t.after(() => child.kill('SIGKILL'));
  const stat = () => readFileSync(`/proc/${child.pid}/stat`, 'utf8');
  const limit = Date.now() + 30_000;
  while (!stat().includes(') Z ') && Date.now() < limit);
  assert.match(stat(), /\) Z /);
  assert.equal(isAlive(identity(child.pid, stat())), false);
});
