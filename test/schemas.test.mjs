// The schemas that the console reads: the same rows give the same pages, and jorch may upgrade a registry that is open.
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { ideasReader, readRepos } from '../server/ideas.mjs';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import { readRun } from '../server/run.mjs';
import * as made from './support/registry.mjs';

const { LOCKS, T, follow, makeRegistry, makeRepo, upgrade } = made;
const SCHEMAS = [2, 3, 4, 5, 6, 7, 8, 9, 10];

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

/** The commands that resume a dead orchestrator, taken out of its pages: only schemas 5 and later give one. */
function resumes([overview]) {
  const waits = overview.value.waiting.filter((wait) => wait.kind === 'orchestrator');
  return waits.map((wait) => [wait.resume, delete wait.resume][0]);
}

/** A repository with one commit. */
function trueRepo(t) {
  const repo = makeRepo(t);
  repo.commit();
  return repo;
}

/**
 * The pages of the same rows, written by `write`, on a registry of each of `schemas`. The made-up folder of the fixture, where it
 * is, is a true repository, the same one on each: from schema 6, a folder that does not exist is a repository that is gone.
 */
function onEach(t, write, schemas = SCHEMAS) {
  const repo = trueRepo(t);
  return schemas.map((schema) => {
    const registry = makeRegistry(t, { schema });
    write(registry);
    follow(registry, repo);
    const db = new DatabaseSync(registry.file, { readOnly: true });
    assert.equal(db.prepare('SELECT schema FROM meta').get().schema, schema);
    db.close();
    const made = pages(t, registry);
    // Its own field from schema 6: the revisions are made up, so the level of a run is unknown there, and no former schema has one.
    for (const { value } of made.slice(1)) {
      if (!value || value.movedTo) continue; // no page of a run
      assert.equal(value.level, schema < 6 ? null : 'tier unknown, effort unknown');
      delete value.level;
    }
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

// The handovers, which a registry before schema 5 cannot hold.
const HANDOVER_VARIANTS = { mainHandingOver: [{ gone: true }], runHandingOver: [{ gone: true }] };
for (const name of made.HANDOVERS) {
  for (const option of [undefined, ...(HANDOVER_VARIANTS[name] ?? [])]) {
    test(`D1: ${name}${option ? ` ${JSON.stringify(option)}` : ''} gives the same overview and runs on schemas 5 to 10`, (t) => {
      const [fifth, ...later] = onEach(t, (registry) => made[name](registry, option), [5, 6, 7, 8, 9, 10]);
      for (const one of later) assert.deepEqual(one, fifth);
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

// What a registry of each schema cannot do without: also all that it adds to the one before. SQLite drops no column that an
// index names: the index goes first.
const INDEXED = { 'gate.repo': 'DROP INDEX one_open_gate; ', 'repo.label': 'DROP INDEX one_label; ' };
const added = (schema) => {
  const [before, own] = [LOCKS[schema - 1].columns, LOCKS[schema].columns];
  return [
    ...Object.keys(own).filter((table) => !(table in before)).map((table) => `DROP TABLE ${table}`),
    ...Object.entries(before).flatMap(([table, names]) =>
      own[table].filter((name) => !names.includes(name))
        .map((name) => `${INDEXED[`${table}.${name}`] ?? ''}ALTER TABLE ${table} DROP COLUMN ${name}`)),
  ];
};
const shared = ['DROP TABLE sent_prompt', 'ALTER TABLE session DROP COLUMN kept'];
const WITHOUT = [
  ...shared.map((sql) => [2, sql]),
  ...[3, 4, 5, 6, 7, 8, 9, 10].flatMap((schema) => [...shared, ...added(schema)].map((sql) => [schema, sql])),
  // A column of a table that a schema adds.
  [10, 'ALTER TABLE trial DROP COLUMN words'],
];

/** What the reader says of a registry of `schema` after `sql`. */
function outcome(t, schema, sql) {
  const registry = makeRegistry(t, { schema });
  registry.exec(sql);
  return reader(t, registry).read(() => 'read');
}

test('D2: what each schema adds to the one before, the columns of schemas 6 to 10 included', () => {
  assert.deepEqual([3, 4, 5, 6, 7, 8, 9, 10].map((schema) => added(schema).map((sql) => sql.split(' ').at(-1)).sort()), [
    ['acknowledgement', 'instruction', 'note', 'note_plan', 'noted', 'request'], ['key_file'], ['handover'],
    ['effort', 'effort', 'label', 'repo', 'root', 'tier', 'tier'], ['cost'], ['chrome', 'chrome'],
    ['writer', 'writer'], ['trial', 'trial'],
  ]);
});

for (const [schema, sql] of WITHOUT) {
  test(`D2: schema ${schema} after "${sql}" is other-schema`, (t) => {
    assert.deepEqual(outcome(t, schema, sql), { status: 'other-schema', found: schema, known: SCHEMAS });
  });
}

test('D2: a number without a lock is other-schema, with those that are read', (t) => {
  for (const found of [0, 1, 11]) {
    assert.deepEqual(outcome(t, 10, `UPDATE meta SET schema = ${found}`), { status: 'other-schema', found, known: SCHEMAS });
  }
});

test('D2: the number says which lock a registry is held against', (t) => {
  for (const schema of [2, 3, 4, 5, 6, 7, 8, 9]) {
    assert.equal(outcome(t, schema, `UPDATE meta SET schema = ${schema + 1}`).status, 'other-schema');
    // All that a schema adds is extra for the lock of the one before.
    assert.equal(outcome(t, schema + 1, `UPDATE meta SET schema = ${schema}`).status, 'ok');
  }
});

/** The rows of a query on the file of a registry. */
function rows({ file }, sql) {
  const db = new DatabaseSync(file, { readOnly: true });
  const found = db.prepare(sql).all();
  db.close();
  return found.map((row) => ({ ...row }));
}

// Every object of a registry with its SQL.
const objects = (registry) => rows(registry, 'SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY name');

/** A value of a page with several repositories as it reads with one: without the short names that `upgrade` of the tests gives. */
const unnamed = (value) => JSON.parse(JSON.stringify(value).replace(/repository-\d+: ?| \(repository-\d+\)/g, ''));

for (const from of [2, 3, 4, 5, 6, 7, 8, 9]) test(`D3: the upgrade of the tests from schema ${from} gives the SQL of schema 10, and an open reader reads it next, with the same rows`, (t) => {
  const registry = makeRegistry(t, { schema: from });
  made.orchard(registry);
  // Two true repositories: from schema 6, a folder that does not exist is a repository that is gone.
  const [orchard, pear] = [trueRepo(t), trueRepo(t)];
  follow(registry, orchard, from < 6 ? undefined : { label: 'repository-1' });
  registry.insert('repo', { path: pear.dir, trunk: 'dev', ...(from >= 6 && { label: 'repository-2' }) });
  // Two gates of no plan, whose repository is that of their session.
  made.addSession(registry, 'S4', { repo: pear.dir });
  made.addGate(registry, 'S1', { target: 'ladder', ...made.CHOSEN });
  made.addGate(registry, 'S4', { target: 'shed', ...made.CHOSEN });
  // A registry of schema 6 has these already: jorch has written them.
  if (from >= 6) {
    registry.exec('UPDATE gate SET repo = ifnull((SELECT repo FROM plan WHERE id = gate.plan), (SELECT repo FROM session WHERE address = gate.session))');
  }
  const open = reader(t, registry);
  const before = readOverview(open);
  assert.equal(before.status, 'ok');
  upgrade(registry, from);
  assert.deepEqual(objects(registry), objects(makeRegistry(t)));
  const labels = rows(registry, 'SELECT label FROM repo').map((row) => row.label);
  assert.deepEqual([labels.length, new Set(labels).size, labels.every(Boolean)], [2, 2, true]);
  // The first one is of the plan `pruning`, in a session of the orchard.
  assert.deepEqual(rows(registry, 'SELECT session, repo FROM gate ORDER BY id').map((row) => [row.session, row.repo]),
    [['S3', orchard.dir], ['S1', orchard.dir], ['S4', pear.dir]]);
  assert.equal(open.changed(), true);
  const after = readOverview(open);
  assert.equal(after.status, 'ok');
  // The same rows, but that with two repositories schema 6 and later give full names; from 6, they were there already.
  const named = (name) => (from < 6 ? `repository-1:${name}` : name);
  assert.deepEqual(after.value.plans.map((one) => one.name), before.value.plans.map((one) => named(one.name)));
  assert.deepEqual(from < 6 ? unnamed(after.value) : after.value, before.value);
});

test('D5: a cost stays on the server: with an amount, with {} and with null, the answers are the same, and none has it', async (t) => {
  const registry = makeRegistry(t);
  made.orchard(registry);
  const repo = makeRepo(t);
  repo.idea('pears');
  repo.commit();
  follow(registry, repo);
  const answers = async (cost) => {
    registry.exec(`UPDATE session SET cost = ${cost === null ? 'NULL' : `'${cost}'`} WHERE address = 'S2'`);
    const [overview, , run] = pages(t, registry);
    // S2 is closed, and both answers are about it.
    assert.deepEqual([overview.value.closed.map((one) => one.address), run.value.address, run.value.stored], [['S2'], 'S2', 'closed']);
    const { status, value } = readRepos(reader(t, registry));
    assert.equal(status, 'ok');
    const ideas = await ideasReader().read(value.repos);
    assert.deepEqual(ideas[0].ideas.map((idea) => idea.name), ['pears']);
    return JSON.stringify([pages(t, registry), value, ideas]);
  };
  const none = await answers(null);
  for (const cost of ['{"usd":4321.0987,"models":{"made-up-model":4321.0987},"whole":true,"read":8765,"written":6789}', '{}']) {
    const given = await answers(cost);
    assert.doesNotMatch(given, /4321|8765|6789|made-up-model/);
    assert.equal(given, none);
  }
});

// The columns that stay on the server, each with what a test puts in them, in SQL, and what must then be in no answer.
const UNSENT = {
  chrome: { tables: { gate: '1', session: '1' }, never: /chrome/i },
  // As jorch writes them: the model that a go names, and what it keeps of the calls of OpenCode for a task, `text` included.
  writer: {
    tables: {
      gate: "'madeup-provider/sloeberry-9#damson'",
      task: `'${JSON.stringify({
        conversation: { id: 'ses_sloeberry', model: 'madeup-provider/sloeberry-9', try: 7, begun: true }, last: 'cut', cuts: { try: 7, n: 2 },
        commits: 3, text: 'Sloeberry: prune the damson before the frost.', over: 1,
      })}'`,
    },
    never: /writer|sloeberry|damson/i,
  },
};

for (const [column, { tables, never }] of Object.entries(UNSENT)) test(`D3: \`${column}\` does not reach the browser: with and without a value, every situation gives the same answers, which never name it`, async (t) => {
  const repo = trueRepo(t);
  repo.idea('pears');
  repo.commit();
  const set = Object.fromEntries(Object.keys(tables).map((table) => [table, 0]));
  for (const name of [...SITUATIONS, ...made.HANDOVERS]) {
    // `closedWithReport` cannot be made without its text.
    const variants = name === 'closedWithReport' ? VARIANTS[name]
      : [undefined, ...(VARIANTS[name] ?? []), ...(HANDOVER_VARIANTS[name] ?? [])];
    for (const option of variants) {
      const registry = makeRegistry(t);
      made[name](registry, option);
      follow(registry, repo);
      // What the server sends: the overview, the runs, and the ideas with their repositories.
      const answers = async () => {
        const { status, value } = readRepos(reader(t, registry));
        assert.equal(status, 'ok');
        return JSON.stringify([pages(t, registry), value, await ideasReader().read(value.repos)]);
      };
      const without = await answers();
      for (const [table, value] of Object.entries(tables)) {
        registry.exec(`UPDATE ${table} SET ${column} = ${value}`);
        const found = rows(registry, `SELECT count(*) AS count FROM ${table} WHERE ${column} = ${value}`);
        set[table] += found[0].count;
      }
      const given = await answers();
      assert.equal(given, without, `${name} ${JSON.stringify(option)}`);
      assert.doesNotMatch(given, never, `${name} ${JSON.stringify(option)}`);
    }
  }
  // Both columns had rows to say it of.
  assert.ok(Object.values(set).every((count) => count > 0), JSON.stringify(set));
});

/**
 * Trials of every state and, on every gate, the trial that it names, as jorch keeps them. Their words are nowhere else: any piece
 * of them can be looked for. Returns how many rows each has.
 */
function addTrials(registry, value) {
  const sessions = rows(registry, 'SELECT address FROM session').map((row) => row.address);
  const [plan] = rows(registry, 'SELECT id FROM plan ORDER BY id');
  const said = (column) => JSON.stringify({ [column]: `Sloeberry ${column}: prune the damson.` });
  for (const session of sessions) {
    for (const state of ['open', 'good', 'bad', 'dropped']) {
      registry.insert('trial', {
        session, plan: plan?.id ?? 1, head: 'sloeberry0', what: said('what'), state, at: T, tried_at: state === 'open' ? null : T + 1,
        tried: state === 'open' ? null : said('tried'), later_at: T + 2, later: said('later'), merge: state === 'open' ? null : 'damson0',
        words: 'Sloeberry words: the damson is fine.', ended_at: T + 3,
      });
    }
  }
  registry.exec(`UPDATE gate SET trial = '${value}'`);
  const count = (from) => rows(registry, `SELECT count(*) AS count FROM ${from}`)[0].count;
  return { trial: count('trial'), gate: count(`gate WHERE trial = '${value}'`) };
}

test('D3: neither a row of `trial` nor `gate.trial` reaches the browser: every situation gives the same answers with them', async (t) => {
  const repo = trueRepo(t);
  repo.idea('pears');
  repo.commit();
  const set = { trial: 0, gate: 0 };
  for (const name of [...SITUATIONS, ...made.HANDOVERS]) {
    const variants = name === 'closedWithReport' ? VARIANTS[name]
      : [undefined, ...(VARIANTS[name] ?? []), ...(HANDOVER_VARIANTS[name] ?? [])];
    for (const option of variants) {
      const registry = makeRegistry(t);
      made[name](registry, option);
      follow(registry, repo);
      const answers = async () => {
        const { status, value } = readRepos(reader(t, registry));
        assert.equal(status, 'ok');
        return JSON.stringify([pages(t, registry), value, await ideasReader().read(value.repos)]);
      };
      const without = await answers();
      const added = addTrials(registry, name.length % 2 ? 'before' : 'after');
      set.trial += added.trial;
      set.gate += added.gate;
      const given = await answers();
      assert.equal(given, without, `${name} ${JSON.stringify(option)}`);
      assert.doesNotMatch(given, /sloeberry|damson|"trial"/i, `${name} ${JSON.stringify(option)}`);
    }
  }
  // Both had rows to say it of.
  assert.ok(set.trial > 0 && set.gate > 0, JSON.stringify(set));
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
    {
      kind: 'gate', gate: 'G1', type: 'instruction', question, plan: null, address: 'S1', name: 'MAIN', since: T, byJorch: false,
      options: [{ label: 'Whip', text: 'One cut.' }, { label: 'Cleft', text: 'Two cuts.' }],
    },
  ]);
  assert.equal(running[0].inbox, 1);
  registry.exec("UPDATE gate SET answer = 'Confirm', tool_use = 'call-1'");
  assert.deepEqual(read().waiting, []);
});
