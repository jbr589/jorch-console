// The row of Plans that a link from Sessions or from the page of a run leads to, and the key that tells two rows apart.
import assert from 'node:assert/strict';
import test from 'node:test';
import { rowKey, rowOf } from '../app/plans/rows.ts';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import * as made from './support/registry.mjs';

const { addPlan, addRun, addSession, makeRegistry } = made;

/**
 * The rows of Plans, as the server gives them, for two repositories: each has a plan `pruning`, with its run in S2 for `web` and
 * in S3 for `api`, and `web` alone has a plan `sowing`, never run.
 */
function plans(t, schema) {
  const registry = makeRegistry(t, { schema });
  for (const label of ['web', 'api']) {
    registry.insert('repo', { path: `/made/up/${label}`, trunk: 'dev', ...(schema >= 6 && { label }) });
  }
  for (const [id, label] of [[1, 'web'], [2, 'api']]) {
    addPlan(registry, id, 'pruning', { repo: `/made/up/${label}` });
    addSession(registry, `S${id + 1}`, { repo: `/made/up/${label}` });
    addRun(registry, `S${id + 1}`, id);
  }
  addPlan(registry, 3, 'sowing', { repo: '/made/up/web', state: 'queued' });
  const reader = openRegistry({ dir: registry.dir });
  t.after(() => reader.close());
  const { status, value } = readOverview(reader);
  assert.equal(status, 'ok');
  return value.plans;
}

/** What tells a row in an assertion, or nothing when there is no row. */
const told = (row) => row && [row.repo, row.name];

test('with schema 6, the full name alone tells the row of two plans of one name', (t) => {
  const rows = plans(t, 6);
  // S9 has run neither: the name is enough.
  assert.deepEqual(['web:pruning', 'api:pruning'].map((name) => told(rowOf(rows, name, 'S9'))),
    [['web: /made/up/web', 'web:pruning'], ['api: /made/up/api', 'api:pruning']]);
});

test('before schema 6, a bare name of two rows leads to the one whose last run is this session, else to none', (t) => {
  const rows = plans(t, 5);
  assert.deepEqual(['S2', 'S3', 'S9'].map((address) => told(rowOf(rows, 'pruning', address))),
    [['/made/up/web', 'pruning'], ['/made/up/api', 'pruning'], undefined]);
});

test('before schema 6, a bare name of one row leads to it, whatever the session, and an unknown name to none', (t) => {
  const rows = plans(t, 5);
  // S2 is the last run of a plan of another name, which is not the one asked for.
  assert.deepEqual(['S2', 'S9'].map((address) => told(rowOf(rows, 'sowing', address))),
    [['/made/up/web', 'sowing'], ['/made/up/web', 'sowing']]);
  assert.equal(rowOf(rows, 'liming', 'S2'), undefined);
});

test('no two rows have the same key, of one name or of one repository, with either schema', (t) => {
  for (const schema of [5, 6]) {
    const rows = plans(t, schema);
    assert.equal(rows.length, 3);
    assert.equal(new Set(rows.map(rowKey)).size, 3, `schema ${schema}`);
  }
});
