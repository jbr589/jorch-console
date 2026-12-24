// The schemas that the console reads: the same rows give the same pages, and jorch may upgrade a registry that is open.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import { readRun } from '../server/run.mjs';
import * as made from './support/registry.mjs';

const { LOCKS, T, makeRegistry, makeRepo, upgrade } = made;
const SCHEMAS = [2, 3, 4, 5];

const SITUATIONS = Object.keys(made).filter((name) => typeof made[name] === 'function' && ![...made.PARTS, ...made.HANDOVERS].includes(name));
// What some of them take, to reach their other rows.
const VARIANTS = {
  orchestrator: [{ gone: true }],
  interrupted: [{ gate: true }, { noGo: true }, { over: true }, { gone: true }],
  closedWithReport: ['{"Open points":"the far row is left"}', 'not json'],
};

/** A reader of the registry, closed at the end of the test. */
function reader(t, { dir }) {
  const open = openRegistry({ dir });
  t.after(() => open.close());
  return open;
}

/** The overview and every run, as they go out; the folder of the registry is not the same from one making to the next. */
function pages(t, registry) {
  const open = reader(t, registry);
  const results = [readOverview(open), ...Array.from({ length: 9 }, (_, index) => readRun(open, `S${index + 1}`))];
  assert.deepEqual(results.map((one) => one.status), results.map(() => 'ok'));
  return JSON.parse(JSON.stringify(results).replaceAll(registry.dir, '<registry>'));
}

/** The commands that resume a dead orchestrator, taken out of its pages: schema 5 alone gives one. */
function resumes([overview]) {
  const waits = overview.value.waiting.filter((wait) => wait.kind === 'orchestrator');
  return waits.map((wait) => [wait.resume, delete wait.resume][0]);
}

/** The pages of the same rows, written by `write`, on a registry of each schema. */
function onEach(t, write) {
  return SCHEMAS.map((schema) => {
    const registry = makeRegistry(t, { schema });
    write(registry);
    const db = new DatabaseSync(registry.file, { readOnly: true });
    assert.equal(db.prepare('SELECT schema FROM meta').get().schema, schema);
    db.close();
    const made = pages(t, registry);
    const commands = resumes(made);
    if (schema < 5) assert.deepEqual(commands, commands.map(() => null));
    return made;
  });
}

for (const name of SITUATIONS) {
  // `closedWithReport` cannot be made without its text.
  const variants = name === 'closedWithReport' ? VARIANTS[name] : [undefined, ...(VARIANTS[name] ?? [])];
  for (const option of variants) {
    test(`D1: ${name}${option ? ` ${JSON.stringify(option)}` : ''} gives the same overview and runs on every schema`, (t) => {
      const [second, ...later] = onEach(t, (registry) => made[name](registry, option));
      for (const one of later) assert.deepEqual(one, second);
    });
  }
}

for (const config of ['{"slots": 1}', 'not json']) {
  test(`D1: a queue with the setting ${config} gives the same overview on every schema`, (t) => {
    const repo = makeRepo(t);
    const revision = repo.plan('grafting');
    const [second, ...later] = onEach(t, (registry) => {
      writeFileSync(join(registry.dir, 'config.json'), config);
      made.orchestrator(registry);
      made.addQueued(registry, 1, 'grafting', { repo: repo.dir, revision });
    });
    assert.equal(second[0].value.queue.length, 1);
    for (const one of later) assert.deepEqual(one, second);
  });
}

// What a registry of each schema cannot do without: also all that it adds to the one before.
const added = (schema) => {
  const [before, own] = [LOCKS[schema - 1].columns, LOCKS[schema].columns];
  return [
    ...Object.keys(own).filter((table) => !(table in before)).map((table) => `DROP TABLE ${table}`),
    ...Object.entries(before).flatMap(([table, names]) =>
      own[table].filter((name) => !names.includes(name)).map((name) => `ALTER TABLE ${table} DROP COLUMN ${name}`)),
  ];
};
const shared = ['DROP TABLE sent_prompt', 'ALTER TABLE session DROP COLUMN kept'];
const WITHOUT = [
  ...shared.map((sql) => [2, sql]),
  ...[3, 4, 5].flatMap((schema) => [...shared, ...added(schema)].map((sql) => [schema, sql])),
];

/** What the reader says of a registry of `schema` after `sql`. */
function outcome(t, schema, sql) {
  const registry = makeRegistry(t, { schema });
  registry.exec(sql);
  return reader(t, registry).read(() => 'read');
}

test('D2: schema 3 adds tables and a column to schema 2, schema 4 a column to schema 3, and schema 5 a table to schema 4', () => {
  assert.deepEqual([3, 4, 5].map((schema) => added(schema).map((sql) => sql.split(' ').at(-1)).sort()),
    [['acknowledgement', 'instruction', 'note', 'note_plan', 'noted', 'request'], ['key_file'], ['handover']]);
});

for (const [schema, sql] of WITHOUT) {
  test(`D2: schema ${schema} after "${sql}" is other-schema`, (t) => {
    assert.deepEqual(outcome(t, schema, sql), { status: 'other-schema', found: schema, known: SCHEMAS });
  });
}

test('D2: a number without a lock is other-schema, with those that are read', (t) => {
  for (const found of [0, 1, 6]) {
    assert.deepEqual(outcome(t, 5, `UPDATE meta SET schema = ${found}`), { status: 'other-schema', found, known: SCHEMAS });
  }
});

test('D2: the number says which lock a registry is held against', (t) => {
  for (const schema of [2, 3, 4]) {
    assert.equal(outcome(t, schema, `UPDATE meta SET schema = ${schema + 1}`).status, 'other-schema');
    // All that a schema adds is extra for the lock of the one before.
    assert.equal(outcome(t, schema + 1, `UPDATE meta SET schema = ${schema}`).status, 'ok');
  }
});

// Every object of a registry with its SQL.
function objects({ file }) {
  const db = new DatabaseSync(file, { readOnly: true });
  const rows = db.prepare('SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name').all();
  db.close();
  return rows.map((row) => ({ ...row }));
}

for (const from of [2, 3, 4]) test(`D3: the upgrade of the tests from schema ${from} gives the SQL of schema 5, and an open reader reads it next, with the same rows`, (t) => {
  const registry = makeRegistry(t, { schema: from });
  made.orchard(registry);
  const open = reader(t, registry);
  const before = readOverview(open);
  assert.equal(before.status, 'ok');
  upgrade(registry, from);
  assert.deepEqual(objects(registry), objects(makeRegistry(t)));
  assert.equal(open.changed(), true);
  assert.deepEqual(readOverview(open), before);
});

test('D6: a gate of the type instruction waits with all its lines until answered, and a notice of a new kind is in the inbox', (t) => {
  const registry = makeRegistry(t);
  made.orchestrator(registry);
  const question = 'Hold every merge of the orchard until Friday?\nThe press is being cleaned.\nNothing else changes.';
  made.addGate(registry, 'S1', { type: 'instruction', target: 'all', question });
  registry.insert('notice', { recipient: 'S0', kind: 'request-overdue', object: 'Q1', text: 'made up', at: T });
  const open = reader(t, registry);
  const read = () => readOverview(open).value;
  const { waiting, running } = read();
  assert.deepEqual(waiting, [
    { kind: 'gate', gate: 'G1', type: 'instruction', question, plan: null, address: 'S1', name: 'MAIN', since: T },
  ]);
  assert.equal(running[0].inbox, 1);
  registry.exec("UPDATE gate SET answer = 'Confirm', tool_use = 'call-1'");
  assert.deepEqual(read().waiting, []);
});
