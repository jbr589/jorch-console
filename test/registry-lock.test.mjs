// The lock of the registry, and the two scripts that read jorch, run as commands on a small repository that stands for it.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

const ROOT = join(import.meta.dirname, '..');
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(?:GIT_|CI_|CI$|JORCH_)/.test(name)));
const json = (file) => JSON.parse(readFileSync(file, 'utf8'));
const LOCK = json(join(ROOT, 'content/registry.lock.json'));
const FORMER = [2, 3, 4, 5, 6, 7, 8, 9].map((schema) => json(join(ROOT, `content/registry-${schema}.lock.json`)));

// The 240 names of the cases, whatever order the lock holds them in.
const names = ['launched', 'active', 'reported', 'relieved', 'closed'].flatMap((state) =>
  ['none', 'held', 'past', 'dead'].flatMap((reservation) => ['none', 'alive', 'dead'].flatMap((harness) =>
    ['unasked', 'asked'].flatMap((gate) => ['no-dialog', 'dialog'].map((dialog) =>
      [state, reservation, harness, gate, dialog].join('/'))))));

// A jorch of a few lines. Its observedState answers with the name of the case it was given, as it finds it, so that the lock
// shows whether each case is what its name says. It refuses to open a registry if the environment holds more than it should.
const fake = {
  'package.json': '{ "type": "module" }\n',
  'src/registry.mjs': `import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

export function openRegistry({ dir }) {
  const extra = Object.keys(process.env).filter((name) => !['PATH', 'JORCH_STATE_DIR'].includes(name));
  if (extra.length || dir !== process.env.JORCH_STATE_DIR) throw new Error('environment: ' + extra.join());
  mkdirSync(dir);
  const db = new DatabaseSync(dir + '/registry.db');
  db.exec(\`
CREATE TABLE meta (schema INTEGER NOT NULL);
INSERT INTO meta VALUES (7);
CREATE TABLE session (address TEXT, state TEXT CHECK (state IN ('launched', 'active', 'reported', 'relieved', 'closed')));
CREATE INDEX by_state ON session (state);
CREATE TRIGGER none_leaves BEFORE DELETE ON session BEGIN SELECT RAISE(ABORT, 'kept'); END;\`);
  return {
    get: (sql, ...values) => db.prepare(sql).get(...values),
    all: (sql, ...values) => db.prepare(sql).all(...values),
    close: () => db.close(),
  };
}
`,
  'src/hold.mjs': `import { existsSync } from 'node:fs';

export const identity = (pid = process.pid) => (existsSync('/proc/' + pid) ? String(pid) : null);
`,
  'src/launch.mjs': `import { identity } from './hold.mjs';

const alive = (known) => identity(Number(known)) === known;

export function observedState(tx, { address, state, holder, deadline, process, dialog }) {
  // As jorch from schema 10, which asks for the trials of a session: the probe has none.
  if (tx.all('SELECT * FROM trial WHERE session = ?', address).length) return 'waiting';
  const reservation = holder === null ? 'none' : !alive(holder) ? 'dead' : Date.now() < deadline ? 'held' : 'past';
  const harness = process === null ? 'none' : alive(process) ? 'alive' : 'dead';
  const gate = tx.get('SELECT 1 FROM gate WHERE session = ?', address) ? 'asked' : 'unasked';
  return [state, reservation, harness, gate, dialog ? 'dialog' : 'no-dialog'].join('/');
}
`,
};

// The layout of a later jorch: observedState in a module of its own, which launch.mjs imports and does not export.
const { 'src/launch.mjs': observed, ...base } = fake;
const moved = {
  ...base,
  'src/observed.mjs': observed,
  'src/launch.mjs': "import { observedState } from './observed.mjs';\n",
};

function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'jorch-console-registry-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** A repository whose origin/main holds `files`, as a checkout of jorch after a fetch. */
function jorch(t, files) {
  const dir = temporary(t);
  const git = (...args) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { env });
  git('init', '-q');
  const commit = (next) => {
    for (const [name, content] of Object.entries(next)) {
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), content);
    }
    git('add', '-A');
    git('commit', '-q', '--allow-empty', '-m', 'sources');
    return String(git('rev-parse', 'HEAD')).trim();
  };
  const publish = (next) => {
    const head = commit(next);
    git('update-ref', 'refs/remotes/origin/main', head);
    return head;
  };
  return { dir, commit, publish, head: publish(files) };
}

/** A directory with what the scripts read and write, out of this repository. */
function workspace(t) {
  const dir = temporary(t);
  cpSync(join(ROOT, 'content'), join(dir, 'content'), { recursive: true });
  return dir;
}

function run(script, cwd, args, extra = {}) {
  const command = [join(ROOT, 'scripts', script), ...args];
  const { status, stdout, stderr } = spawnSync(process.execPath, command, { cwd, env: { ...env, ...extra }, encoding: 'utf8' });
  return { status, output: stdout + stderr };
}

// Every file of a folder, `.git` included, with its content and its time of change.
const snapshot = (dir) => readdirSync(dir, { recursive: true }).sort().map((name) => {
  const stat = statSync(join(dir, name));
  const hash = stat.isFile() ? createHash('sha256').update(readFileSync(join(dir, name))).digest('hex') : '';
  return `${name} ${stat.mtimeMs} ${hash}`;
});

test('sync: writes the schema and the answers of the code at the commit, twice the same, and leaves the checkout as it was', (t) => {
  const source = jorch(t, fake);
  // The commit asked for is not the last one, whose schema differs.
  publishChanges(source, [schemaChange]);
  writeFileSync(join(source.dir, 'src/launch.mjs'), 'not committed');
  const before = snapshot(source.dir);
  const dir = workspace(t);
  const file = join(dir, 'content/registry.lock.json');
  const former = () => [2, 3, 4, 5, 6, 7, 8, 9].map((schema) => readFileSync(join(dir, `content/registry-${schema}.lock.json`), 'utf8'));
  const kept = former();
  const outside = { JORCH_STATE_DIR: join(dir, 'real'), JORCH_SESSION: 'S9', HOME: dir };
  const written = [source.head.slice(0, 10), source.head].map((commit) => {
    const { status, output } = run('sync-registry.mjs', dir, ['--from', source.dir, '--at', commit], outside);
    assert.equal(status, 0, output);
    return readFileSync(file, 'utf8');
  });
  assert.equal(written[0], written[1]);
  assert.deepEqual(snapshot(source.dir), before);
  assert.deepEqual(former(), kept, 'the lock of a former schema is written by no script');

  const lock = json(file);
  assert.equal(lock.commit, source.head);
  assert.equal(lock.schema, 7);
  assert.deepEqual(Object.keys(lock.sql.table), ['meta', 'session']);
  assert.deepEqual(Object.keys(lock.sql.index), ['by_state']);
  assert.deepEqual(Object.keys(lock.sql.trigger), ['none_leaves']);
  assert.deepEqual(lock.columns, { meta: ['schema'], session: ['address', 'state'] });
  assert.deepEqual(Object.keys(lock.states).sort(), [...names].sort());
  for (const name of names) assert.equal(lock.states[name], name);
});

test('lock: nine schemas, 2, 3, 4, 5, 6, 7, 8, 9 and 10, whose answers are the same', () => {
  assert.deepEqual([...FORMER, LOCK].map((one) => one.schema), [2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(LOCK.columns.session.includes('cost'));
  for (const table of ['gate', 'session']) assert.ok(LOCK.columns[table].includes('chrome'), table);
  for (const table of ['gate', 'task']) assert.ok(LOCK.columns[table].includes('writer'), table);
  assert.ok(LOCK.columns.gate.includes('trial'));
  assert.ok(LOCK.columns.trial.includes('words'));
  for (const one of FORMER) assert.deepEqual(LOCK.states, one.states);
});

test('lock: 240 cases, answered with a state or nothing', () => {
  assert.match(LOCK.commit, /^[0-9a-f]{40}$/);
  assert.deepEqual(Object.keys(LOCK.states).sort(), [...names].sort());
  assert.deepEqual([...new Set(Object.values(LOCK.states))].sort(), ['failed-start', 'interrupted', null, 'waiting']);
});

for (const lock of [...FORMER, LOCK]) {
  test(`lock: an empty file made from the SQL of schema ${lock.schema} holds exactly its tables and columns`, (t) => {
    const db = new DatabaseSync(join(temporary(t), 'registry.db'));
    t.after(() => db.close());
    for (const objects of [lock.sql.table, lock.sql.index, lock.sql.trigger]) {
      for (const sql of Object.values(objects)) db.exec(sql);
    }
    const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table'").all().map((row) => row.name);
    assert.deepEqual(tables.sort(), Object.keys(lock.columns).sort());
    for (const table of tables) {
      const columns = db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map((row) => row.name);
      assert.deepEqual(columns, lock.columns[table], table);
    }
  });
}

for (const [where, files] of [['src/launch.mjs', fake], ['src/observed.mjs', moved]]) {
  test(`sync and drift: observedState is found in ${where}`, (t) => {
    const source = jorch(t, files);
    const dir = locked(t, source);
    const lock = json(join(dir, 'content/registry.lock.json'));
    assert.deepEqual(Object.keys(lock.states).sort(), [...names].sort());
    for (const name of names) assert.equal(lock.states[name], name);
    const { status, output } = run('concepts-drift.mjs', dir, ['--from', source.dir]);
    assert.equal(status, 0, output);
    assert.match(output, /the schema lock matches main of jorch/);
  });
}

test('drift: a lock made before observedState has moved is compared with a main where it has', (t) => {
  const source = jorch(t, fake);
  const dir = locked(t, source);
  source.publish(moved);
  const { status, output } = run('concepts-drift.mjs', dir, ['--from', source.dir]);
  assert.equal(status, 0, output);
  assert.match(output, /the schema lock matches main of jorch/);
});

test('sync: --from a folder of the checkout takes the whole tree, and leaves no temporary folder', (t) => {
  const source = jorch(t, { ...fake, 'docs/notes.md': 'notes\n' });
  const dir = workspace(t);
  const temporaries = temporary(t);
  const args = ['--from', join(source.dir, 'docs'), '--at', source.head];
  const { status, output } = run('sync-registry.mjs', dir, args, { TMPDIR: temporaries });
  assert.equal(status, 0, output);
  assert.equal(json(join(dir, 'content/registry.lock.json')).schema, 7);
  assert.deepEqual(readdirSync(temporaries), []);
});

test('sync: --probe run by hand keeps its registry under the sources, whatever the environment names', (t) => {
  const sources = temporary(t);
  // The stand-in without its refusal of a larger environment, which a run by hand has.
  const files = { ...fake, 'src/registry.mjs': fake['src/registry.mjs'].replace(/ *if \(extra\.length.*\n/, '') };
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(sources, name)), { recursive: true });
    writeFileSync(join(sources, name), content);
  }
  const real = join(temporary(t), 'real');
  const { status, output } = run('sync-registry.mjs', sources, ['--probe', sources], { JORCH_STATE_DIR: real });
  assert.equal(status, 0, output);
  assert.equal(existsSync(real), false);
  assert.equal(existsSync(join(sources, '.state/registry.db')), true);
});

/** A workspace whose two locks are those of `source`, which holds no concept page. */
function locked(t, source) {
  const dir = workspace(t);
  writeFileSync(join(dir, 'content/concepts.lock.json'), '{ "files": {} }\n');
  const { status, output } = run('sync-registry.mjs', dir, ['--from', source.dir, '--at', source.head]);
  assert.equal(status, 0, output);
  return dir;
}

test('drift: a newer commit with the same schema and the same answers is no difference', (t) => {
  const source = jorch(t, fake);
  const dir = locked(t, source);
  const head = source.publish({ 'src/other.mjs': '// new\n' });
  const { status, output } = run('concepts-drift.mjs', dir, ['--from', source.dir]);
  assert.equal(status, 0, output);
  assert.match(output, new RegExp(`copy matches main of jorch \\(${head}\\)`));
  assert.match(output, /the schema lock matches main of jorch/);
});

test('drift: the locks of the former schemas are not compared', (t) => {
  const source = jorch(t, fake);
  const dir = locked(t, source);
  for (const one of FORMER) {
    writeFileSync(join(dir, `content/registry-${one.schema}.lock.json`), JSON.stringify({ ...one, schema: 1, states: {} }));
  }
  const { status, output } = run('concepts-drift.mjs', dir, ['--from', source.dir]);
  assert.equal(status, 0, output);
  assert.match(output, /the schema lock matches main of jorch/);
});

const schemaChange = ['src/registry.mjs', [['VALUES (7)', 'VALUES (8)'], ['address TEXT,', 'address TEXT, need TEXT,'],
  ['CREATE INDEX by_state', 'CREATE TABLE brandnew (id);\nCREATE INDEX by_need'], ["'kept'", "'stays'"]]];
const answerChange = ['src/launch.mjs', [["dialog ? 'dialog'", "dialog ? 'waiting'"]]];
const schemaTold = 'changed: columns of session, schema number, table session, trigger none_leaves; '
  + 'added: columns of brandnew, index by_need, table brandnew; removed: index by_state';
const answersTold = /answers changed: active\/dead\/alive\/asked\/dialog, .* and 108 more\./;

// `source` with the replacements of each change made in its files, and more files added.
function publishChanges(source, changes, more = {}) {
  const files = changes.map(([file, replacements]) => [file, replacements.reduce((text, [from, to]) => text.replace(from, to), fake[file])]);
  source.publish({ ...Object.fromEntries(files), ...more });
}

const cases = [
  ['the schema differs', [schemaChange], [`${schemaTold}.`]],
  ['the answers differ', [answerChange], [answersTold]],
  ['both differ at once', [schemaChange, answerChange], [`${schemaTold}; answers changed: `, answersTold]],
];
for (const [what, changes, messages] of cases) {
  test(`drift: red when ${what}, and names what`, (t) => {
    const source = jorch(t, fake);
    const dir = locked(t, source);
    publishChanges(source, changes);
    const { status, output } = run('concepts-drift.mjs', dir, ['--from', source.dir]);
    assert.equal(status, 1, output);
    assert.match(output, /schema lock differs from main of jorch/);
    for (const message of messages) {
      if (typeof message === 'string') assert.ok(output.includes(message), output);
      else assert.match(output, message);
    }
  });
}

test('drift: names every concept page that differs', (t) => {
  const source = jorch(t, fake);
  const dir = locked(t, source);
  const pages = Array.from({ length: 14 }, (_, index) => `page-${index + 10}.md`);
  source.publish(Object.fromEntries(pages.map((page) => [`docs/concepts/${page}`, `${page}\n`])));
  const { status, output } = run('concepts-drift.mjs', dir, ['--from', source.dir]);
  assert.equal(status, 1, output);
  assert.ok(output.includes(`added: ${pages.join(', ')}.`), output);
});

test('drift: --from a folder of the checkout compares the schema too', (t) => {
  const source = jorch(t, { ...fake, 'docs/notes.md': 'notes\n' });
  const dir = locked(t, source);
  publishChanges(source, [answerChange]);
  const { status, output } = run('concepts-drift.mjs', dir, ['--from', join(source.dir, 'docs')]);
  assert.equal(status, 1, output);
  assert.match(output, answersTold);
});

test('drift: compares with origin/main, not with the HEAD of the checkout', (t) => {
  const source = jorch(t, fake);
  const dir = locked(t, source);
  source.commit({ 'src/registry.mjs': fake['src/registry.mjs'].replace('VALUES (7)', 'VALUES (8)'), 'docs/concepts/local.md': 'local\n' });
  const { status, output } = run('concepts-drift.mjs', dir, ['--from', source.dir]);
  assert.equal(status, 0, output);
  assert.match(output, new RegExp(`the schema lock matches main of jorch \\(${source.head}\\)`));
});

test('drift: a constraint on the states that is only spelled another way is a schema that differs', (t) => {
  const source = jorch(t, fake);
  const dir = locked(t, source);
  publishChanges(source, [['src/registry.mjs', [['state IN (', 'state in\\n(']]]]);
  const { status, output } = run('concepts-drift.mjs', dir, ['--from', source.dir]);
  assert.equal(status, 1, output);
  assert.match(output, /schema lock differs from main of jorch \(\w+\); changed: table session\./);
  assert.doesNotMatch(output, /cannot be run|answers/);
});

test('drift: states that cannot be found in the SQL of session are told in plain words', (t) => {
  const source = jorch(t, fake);
  const dir = locked(t, source);
  publishChanges(source, [['src/registry.mjs', [[/ CHECK \(state IN \([^)]*\)\)/, '']]]]);
  const { status, output } = run('concepts-drift.mjs', dir, ['--from', source.dir]);
  assert.equal(status, 2, output);
  assert.match(output, /schema was not compared[^]*the stored states cannot be found/);
});

// A jorch whose probe is killed, without a word on stderr or after one that does not tell of it.
const killed = [['without a word', ''], ['after a warning', "process.stderr.write('a warning\\n');\n"]];
for (const [how, said] of killed) {
  test(`drift and sync: a probe killed ${how} is told as such`, (t) => {
    const source = jorch(t, fake);
    const dir = locked(t, source);
    const head = source.publish({ 'src/launch.mjs': `${said}process.kill(process.pid, 'SIGKILL');\n` });
    const told = /cannot be run, so the schema was not compared\.\nkilled by SIGKILL/;
    const alone = run('concepts-drift.mjs', dir, ['--from', source.dir]);
    assert.equal(alone.status, 2, alone.output);
    assert.match(alone.output, told);
    assert.doesNotMatch(alone.output, /differs/);
    const sync = run('sync-registry.mjs', dir, ['--from', source.dir, '--at', head]);
    assert.equal(sync.status, 1, sync.output);
    assert.match(sync.output, /^sync-registry: killed by SIGKILL/);
    source.publish({ 'docs/concepts/new.md': 'new\n' });
    const both = run('concepts-drift.mjs', dir, ['--from', source.dir]);
    assert.equal(both.status, 1, both.output);
    assert.match(both.output, /added: new\.md/);
    assert.match(both.output, told);
  });
}

test('drift: code of jorch that cannot be run is no difference, and is told as such', (t) => {
  const source = jorch(t, fake);
  const dir = locked(t, source);
  source.publish({ 'src/launch.mjs': "import './absent.mjs';\n" });
  const { status, output } = run('concepts-drift.mjs', dir, ['--from', source.dir]);
  assert.equal(status, 2, output);
  assert.match(output, /cannot be run, so the schema was not compared[^]*absent\.mjs/);
  assert.doesNotMatch(output, /differs/);
});
