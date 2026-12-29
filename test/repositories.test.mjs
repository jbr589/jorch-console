// Several repositories under one orchestrator, from schema 6: the names, what becomes of a new go and of an instruction, what a
// repository lacks, what jorch holds, and their ideas. On true git repositories.
import assert from 'node:assert/strict';
import { chmodSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { test } from 'node:test';
import { captureLine, dropLine, hasBox } from '../app/ideas/ideas.ts';
import { ideasReader, readRepos } from '../server/ideas.mjs';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import { readRun } from '../server/run.mjs';
import * as made from './support/registry.mjs';

const {
  REPO, T, addAcknowledgement, addGate, addGo, addInstruction, addNote, addNotice, addPlan, addRequest, addRun, addSession, close,
  dead, follow, makeRegistry, makeRepo, temporary,
} = made;

process.env.HOME = process.env.XDG_CONFIG_HOME = '/made/up/home'; // nothing of the git configuration of the machine counts
const PATH = process.env.PATH;
const limit = { timeout: 60_000 };

function reader(t, { dir }) {
  const open = openRegistry({ dir });
  t.after(() => open.close());
  return open;
}

/** The overview of a registry, read once. */
function overview(t, registry) {
  const { status, value } = readOverview(reader(t, registry));
  assert.equal(status, 'ok');
  return value;
}

/** A true repository with the plans `pruning` and `sowing` on its trunk; `plans` gives the revision of each. */
function trueRepo(t, name, requires = {}) {
  const repo = makeRepo(t, name);
  const plans = Object.fromEntries(['pruning', 'sowing'].map((plan) => [plan, repo.plan(plan, requires[plan])]));
  return { ...repo, plans, root: repo.git('rev-list', '--first-parent', '--max-parents=0', 'refs/heads/dev') };
}

/** The row of the table `repo` of a repository, as jorch 6 writes it; a former schema has its path and its trunk only. */
function record(registry, repo, label, { schema = 6, path = repo.dir, root = repo.root } = {}) {
  registry.insert('repo', { path, trunk: 'dev', ...(schema >= 6 && { label, root }) });
}

function orchestrator(registry, repo, { gone = false } = {}) {
  addSession(registry, 'S1', { name: 'MAIN', type: 'orchestrator', repo, ...(gone && { process: dead() }) });
  registry.insert('lease', { session: 'S1' });
}

/** A plan of the queue of `repo`, at its revision on the trunk, with its go. */
function queue(registry, id, repo, name, row = {}) {
  addPlan(registry, id, name, { repo: repo.dir, revision: repo.plans[name], state: 'queued', attempts: 0, ...row });
  addGo(registry, id, T + id);
}

/** The last `slot-free`, with its tokens `<id>` or `<id>:<code>`. */
const slotFree = (registry, object) => addNotice(registry, 'S0', 'slot-free', object);

/** The repositories `web` and `api`, each with its row, and the orchestrator in that of `web`. */
function both(t, { schema = 6, requires, gone } = {}) {
  const registry = makeRegistry(t, { schema });
  const web = trueRepo(t, 'web', requires);
  const api = trueRepo(t, 'api', requires);
  record(registry, web, 'web', { schema });
  record(registry, api, 'api', { schema });
  orchestrator(registry, web.dir, { gone });
  return { registry, web, api };
}

const kinds = (value) => value.waiting.map((one) => one.kind);
const of = (value, kind) => value.waiting.filter((one) => one.kind === kind);

// D1: one repository.

const SITUATIONS = Object.keys(made).filter((name) => typeof made[name] === 'function' && !made.PARTS.includes(name));
const VARIANTS = {
  orchestrator: [{ gone: true }],
  interrupted: [{ gate: true }, { noGo: true }, { over: true }, { gone: true }],
  closedWithReport: ['{"Open points":"the far row is left"}', 'not json'],
  mainHandingOver: [{ gone: true }],
  runHandingOver: [{ gone: true }],
};

test('D1: with one repository, every situation gives the same overview, runs and ideas on schema 6 as on schema 5', limit, async (t) => {
  const repo = trueRepo(t, 'orchard');
  repo.idea('pears');
  repo.commit();
  const pages = async (schema, write) => {
    const registry = makeRegistry(t, { schema });
    write(registry);
    follow(registry, repo);
    const open = reader(t, registry);
    const results = [readOverview(open), ...Array.from({ length: 9 }, (_, index) => readRun(open, `S${index + 1}`))];
    assert.deepEqual(results.map((one) => one.status), results.map(() => 'ok'));
    const { repos } = readRepos(open).value;
    assert.equal(repos.length, 1, 'one repository');
    const [ideas] = await ideasReader().read(repos);
    assert.deepEqual(ideas.ideas.map((idea) => idea.name), ['pears']);
    // The level is left aside: the revisions of the situations are made up, so on schema 6 that of a run is unknown.
    const written = JSON.stringify(results, (key, value) => (key === 'level' ? undefined : value));
    return { ideas, pages: JSON.parse(written.replaceAll(registry.dir, '<registry>')) };
  };
  let situations = 0;
  for (const name of SITUATIONS) {
    const variants = name === 'closedWithReport' ? VARIANTS[name] : [undefined, ...(VARIANTS[name] ?? [])];
    for (const option of variants) {
      const write = (registry) => made[name](registry, option);
      assert.deepEqual(await pages(6, write), await pages(5, write), `${name} ${JSON.stringify(option)}`);
      situations += 1;
    }
  }
  assert.ok(situations > 30, `${situations}`);
});

test('D2: with two repositories, schemas 7 to 10 give what schema 6 gives, ideas included', limit, async (t) => {
  const [web, api] = ['web', 'api'].map((name) => trueRepo(t, name));
  for (const [repo, idea] of [[web, 'plums'], [api, 'quinces']]) {
    repo.idea(idea);
    repo.commit();
  }
  const [sixth, ...later] = await Promise.all([6, 7, 8, 9, 10].map(async (schema) => {
    const registry = makeRegistry(t, { schema });
    record(registry, web, 'web', { schema });
    record(registry, api, 'api', { schema });
    orchestrator(registry, web.dir);
    queue(registry, 1, web, 'pruning');
    addPlan(registry, 2, 'sowing', { repo: api.dir, revision: api.plans.sowing });
    addSession(registry, 'S2', { repo: api.dir });
    addRun(registry, 'S2', 2);
    addGate(registry, 'S2', { plan: 2, repo: api.dir });
    const open = reader(t, registry);
    const results = [readOverview(open), readRun(open, 'S2')];
    assert.deepEqual(results.map((one) => one.status), ['ok', 'ok']);
    const { repos } = readRepos(open).value;
    const ideas = await ideasReader().read(repos);
    return { repos, ideas, pages: JSON.parse(JSON.stringify(results).replaceAll(registry.dir, '<registry>')) };
  }));
  // Both repositories are there, by their names, with what each holds.
  const [{ value: overviewed }, { value: run }] = sixth.pages;
  assert.deepEqual([overviewed.queue.map((one) => one.name), run.plan.name], [['web:pruning'], 'api:sowing']);
  assert.deepEqual(sixth.ideas.flatMap((one) => one.ideas.map((idea) => idea.name)).toSorted(), ['plums', 'quinces']);
  for (const one of later) assert.deepEqual(one, sixth);
});

test('D1: with one repository, only the title, the name, `acts` and `key` of an IdeaRepo differ', limit, (t) => {
  const repo = trueRepo(t, 'orchard');
  const rows = [5, 6].map((schema) => {
    const registry = makeRegistry(t, { schema });
    record(registry, repo, 'orchard', { schema });
    return readRepos(reader(t, registry)).value.repos;
  });
  // A registry that never had an orchestrator gains its boxes.
  assert.deepEqual(rows.map(([one]) => [one.title, one.name, one.acts, one.root, JSON.parse(one.key)]),
    [[repo.dir, null, null, null, [repo.dir]], [repo.dir, null, repo.dir, null, [repo.dir, 'orchard', repo.root]]]);
});

test('D1: with several repositories, a former schema gives the bare names, the paths and no word of a repository', (t) => {
  const { registry, web, api } = both(t, { schema: 5 });
  queue(registry, 1, web, 'pruning');
  queue(registry, 2, api, 'pruning');
  rmSync(api.dir, { recursive: true });
  const value = overview(t, registry);
  assert.deepEqual(value.queue.map((one) => [one.repo, one.name, one.wait]),
    [[web.dir, 'pruning', null], [api.dir, 'pruning', 'unreadable']]);
  assert.deepEqual(kinds(value), ['plan']);
});

// D2: the names.

/** In `web` and in `api`, a plan `pruning` with its live run, in S2 and S3, and one `sowing` in the queue. */
function twins(t, options) {
  const fixture = both(t, options);
  const { registry, web, api } = fixture;
  for (const [id, repo] of [[1, web], [2, api]]) {
    addPlan(registry, id, 'pruning', { repo: repo.dir });
    addSession(registry, `S${id + 1}`, { name: 'pruning', repo: repo.dir });
    addRun(registry, `S${id + 1}`, id);
  }
  queue(registry, 3, web, 'sowing');
  queue(registry, 4, api, 'sowing');
  return fixture;
}

test('D2: gates, running sessions and slots give the full name of a plan and of a session; an orchestrator stays bare', (t) => {
  const { registry } = twins(t);
  addGate(registry, 'S2', { plan: 1 });
  addGate(registry, 'S3', { plan: 2, subject: 'shed' });
  addGate(registry, 'S1', { plan: 3, subject: 'other' });
  registry.exec("UPDATE session SET dialog = '{}' WHERE address = 'S1'");
  const { waiting, running, slots, stuck } = overview(t, registry);
  assert.deepEqual(waiting.map((one) => [one.name, one.plan, one.repo]),
    [['pruning (web)', 'web:pruning', undefined], ['pruning (api)', 'api:pruning', undefined], ['MAIN', 'web:sowing', undefined]]);
  assert.deepEqual(running.map((one) => [one.name, one.plan]),
    [['MAIN', null], ['pruning (web)', 'web:pruning'], ['pruning (api)', 'api:pruning']]);
  assert.deepEqual(slots.holders, [{ address: 'S2', plan: 'web:pruning' }, { address: 'S3', plan: 'api:pruning' }]);
  assert.deepEqual(stuck, []);
});

test('D2: Queue and Plans give the full names, the repository with its short name, and Plans sorts by the name shown', (t) => {
  const { registry, web, api } = twins(t);
  addPlan(registry, 5, 'liming', { repo: web.dir, state: 'done' });
  addPlan(registry, 6, 'weeding', { repo: api.dir, state: 'done' });
  const { queue: queued, plans } = overview(t, registry);
  assert.deepEqual(queued.map((one) => [one.name, one.repo]), [['web:sowing', `web: ${web.dir}`], ['api:sowing', `api: ${api.dir}`]]);
  // The live runs by the name shown, then the queue in its order, then the others by the name shown.
  assert.deepEqual(plans.map((one) => one.name), ['api:pruning', 'web:pruning', 'web:sowing', 'api:sowing', 'api:weeding', 'web:liming']);
  assert.deepEqual(plans.slice(0, 2).map((one) => [one.repo, one.run.name]),
    [[`api: ${api.dir}`, 'pruning (api)'], [`web: ${web.dir}`, 'pruning (web)']]);
});

test('D2: the prerequisites, abandoned ones included, have their full name in Queue and in Waiting for you', (t) => {
  const fixture = both(t, { requires: { sowing: 'pruning, liming' } });
  const { registry, web, api } = fixture;
  for (const [id, repo] of [[1, web], [2, api]]) addPlan(registry, id, 'pruning', { repo: repo.dir, state: 'abandoned' });
  queue(registry, 3, web, 'sowing');
  queue(registry, 4, api, 'sowing');
  const value = overview(t, registry);
  assert.deepEqual(value.queue.map((one) => one.requires.map((before) => [before.name, before.state])),
    ['web', 'api'].map((label) => [[`${label}:pruning`, 'abandoned'], [`${label}:liming`, null]]));
  assert.deepEqual(of(value, 'plan').map((one) => [one.name, one.repo, one.requires]),
    [['web:sowing', `web: ${web.dir}`, ['web:pruning']], ['api:sowing', `api: ${api.dir}`, ['api:pruning']]]);
});

test('D2: the entry of a run that needs a new go, a stuck session and a closed one', (t) => {
  const { registry, api } = twins(t);
  registry.exec(`UPDATE plan SET state = 'no go' WHERE id = 2; UPDATE session SET process = '${dead()}' WHERE address = 'S3'`);
  close(registry, 'S2', T);
  const value = overview(t, registry);
  assert.deepEqual(of(value, 'no-go').map((one) => [one.name, one.plan, one.repo]), [['pruning (api)', 'api:pruning', `api: ${api.dir}`]]);
  assert.deepEqual(value.stuck.map((one) => one.name), ['pruning (api)']);
  assert.deepEqual(value.closed.map((one) => one.name), ['pruning (web)']);
});

test('D2: an instruction gives its repositories with their short name, and the full name of a plan alone', (t) => {
  const { registry, web, api } = twins(t);
  addInstruction(registry, 1, { scope: 'repo', targets: JSON.stringify([web.dir, api.dir, '/made/up/pear']), blocks: 'none' });
  addInstruction(registry, 2, { scope: 'plans', targets: '[1,2,9]', blocks: 'none' });
  addAcknowledgement(registry, 1, 'S2');
  const [repo, plans] = overview(t, registry).instructions;
  assert.deepEqual(repo.targets, [`web: ${web.dir}`, `api: ${api.dir}`, '/made/up/pear']);
  assert.deepEqual(plans.targets, ['web:pruning', 'api:pruning', '9']);
  assert.deepEqual(plans.sessions.map((one) => one.name), ['pruning (web)', 'pruning (api)']);
  assert.deepEqual(repo.sessions.map((one) => one.name), ['MAIN', 'pruning (web)', 'pruning (api)']);
});

test('D2: requests and notes give the full names of their parties, and the file of a request with a revision', (t) => {
  const { registry, api } = twins(t);
  addRequest(registry, 1, { sender: 'S3', addressee: 'S2', repo: api.dir, object: 'docs/plans/pruning.md', revision: 'a1' });
  addRequest(registry, 2, { sender: 'S1', addressee: 'S0', repo: api.dir, object: 'the shed', deadline: T + 1 });
  addNotice(registry, 'H', 'request-overdue', 'Q2');
  addNotice(registry, 'S3', 'instruction', 'I1', { signalled: 1 });
  addNotice(registry, 'H', 'late', 'S3');
  addInstruction(registry, 1, { blocks: 'none' });
  addNote(registry, 1, [1], { author: 'S3' });
  const value = overview(t, registry);
  const [first, second] = value.requests;
  assert.deepEqual([first.object, second.object], ['api:docs/plans/pruning.md', 'the shed']);
  assert.deepEqual([first.from.name, first.from.plan, first.to.name, first.to.plan],
    ['pruning (api)', 'api:pruning', 'pruning (web)', 'web:pruning']);
  assert.deepEqual([second.from.name, second.from.plan], ['MAIN', null]);
  const note = value.plans.find((one) => one.name === 'web:pruning').notes.last[0];
  assert.deepEqual([note.from.name, note.from.plan], ['pruning (api)', 'api:pruning']);
  assert.deepEqual(of(value, 'request').map((one) => [one.name, one.from.name]), [['MAIN', 'MAIN']]);
  assert.deepEqual(of(value, 'unacknowledged').map((one) => one.name), ['pruning (api)']);
});

test('D2: the failed handover of a session gives its full name', (t) => {
  const { registry, api } = both(t);
  addSession(registry, 'S2', { name: 'pruning', repo: api.dir });
  addNotice(registry, 'H', 'handover-failed', 'S2');
  assert.deepEqual(of(overview(t, registry), 'handover').map((one) => one.name), ['pruning (api)']);
});

test('D2: the page of a run gives the full name of its session and of its plan', (t) => {
  const { registry } = twins(t);
  const { value } = readRun(reader(t, registry), 'S3');
  assert.deepEqual([value.name, value.plan.name], ['pruning (api)', 'api:pruning']);
});

test('D2: a repository without a label keeps its bare names, and one taken says its former folder', (t) => {
  const { registry, web, api } = twins(t);
  const aside = `${api.dir}//(api)`;
  registry.exec(`UPDATE repo SET path = '${aside}' WHERE label = 'api'; UPDATE plan SET repo = '${aside}' WHERE repo = '${api.dir}';
    UPDATE session SET repo = '${aside}' WHERE repo = '${api.dir}'; UPDATE repo SET label = NULL WHERE path = '${web.dir}'`);
  addInstruction(registry, 1, { scope: 'repo', targets: JSON.stringify([aside]), blocks: 'none' });
  const value = overview(t, registry);
  assert.deepEqual(value.plans.map((one) => one.name).sort(), ['api:pruning', 'api:sowing', 'pruning', 'sowing']);
  assert.deepEqual([...new Set(value.plans.map((one) => one.repo))].sort(), [web.dir, `api: gone from ${api.dir}`].sort());
  assert.deepEqual(value.instructions[0].targets, [`api: gone from ${api.dir}`]);
  // In the scope of an instruction, a bare name keeps its repository between brackets.
  addInstruction(registry, 2, { scope: 'plans', targets: '[1,2]', blocks: 'none' });
  assert.deepEqual(overview(t, registry).instructions[1].targets, [`pruning (${web.dir})`, 'api:pruning']);
  assert.deepEqual(value.running.map((one) => one.name), ['MAIN', 'pruning', 'pruning (api)']);
  assert.ok(!JSON.stringify(value).includes('//'), 'no page shows the path of a repository that is taken');
});

test('D2: a go without a plan says its repository, with several repositories only', (t) => {
  const { registry, api } = both(t);
  const go = { type: 'go', target: 'ladder', subject: '', question: 'A go for a talk?' };
  addGate(registry, 'S1', { ...go, repo: api.dir });
  addGate(registry, 'S1', { ...go, type: 'arbitration', target: 'shed', repo: api.dir });
  const repos = () => overview(t, registry).waiting.map((one) => one.repo);
  assert.deepEqual(repos(), [`api: ${api.dir}`, undefined]);
  // The go of a plan says its repository in the name of the plan.
  queue(registry, 1, api, 'pruning');
  addGate(registry, 'S1', { ...go, target: 'pruning', plan: 1, repo: api.dir });
  assert.deepEqual(repos(), [`api: ${api.dir}`, undefined, undefined]);
  registry.exec(`DELETE FROM repo WHERE label = 'web'`);
  assert.deepEqual(repos(), [undefined, undefined, undefined]);
});

// D3: a new go, and an instruction.

test('D3: from schema 6, no new go is asked with `jorch start` once there has been an orchestrator', (t) => {
  for (const schema of [5, 6]) {
    for (const [same, gone, folderGone] of [true, false].flatMap((same) =>
      [true, false].flatMap((gone) => [[same, gone, false], [same, gone, true]]))) {
      const { registry, web, api } = both(t, { schema, gone });
      const plan = same ? web : api;
      queue(registry, 1, plan, 'pruning', { revision: 'a1' });
      addPlan(registry, 2, 'sowing', { repo: plan.dir, state: 'no go' });
      addSession(registry, 'S2', { repo: plan.dir, process: dead() });
      addRun(registry, 'S2', 2);
      if (folderGone) {
        // The orchestrator runs in a folder that is gone.
        record(registry, web, 'shed', { schema, path: '/made/up/shed' });
        registry.exec("UPDATE session SET repo = '/made/up/shed' WHERE address = 'S1'");
      }
      const value = overview(t, registry);
      const where = `${schema}, same ${same}, gone ${gone}, folder ${folderGone}`;
      const elsewhere = schema === 5 && (!same || folderGone);
      const command = elsewhere ? `jorch start ${plan.dir} --permission-mode auto --replace` : null;
      const tell = !elsewhere && !gone ? { address: 'S1', name: 'MAIN' } : null;
      const entries = value.waiting.filter((one) => ['no-go', 'plan'].includes(one.kind));
      assert.deepEqual(entries.map((one) => [one.kind, one.tell, one.command]),
        [['no-go', tell, command], ['plan', tell, command]], where);
      // To restart the orchestrator, the command stays.
      assert.equal(of(value, 'orchestrator').length, gone ? 1 : 0, where);
      if (gone) assert.match(of(value, 'orchestrator')[0].command, /^jorch start .+ --replace$/, where);
    }
  }
});

test('D3: without any orchestrator, a plan of a registry of schema 6 keeps its command, which closes none', (t) => {
  const registry = makeRegistry(t);
  const web = trueRepo(t, 'web');
  record(registry, web, 'web');
  addPlan(registry, 1, 'pruning', { repo: web.dir, revision: 'a1', state: 'queued' });
  assert.deepEqual(of(overview(t, registry), 'plan').map((one) => [one.tell, one.command]),
    [[null, `jorch start ${web.dir} --permission-mode <mode>`]]);
});

test('D3: an instruction on the repository of the orchestrator holds nothing of another one, from schema 6', (t) => {
  for (const schema of [5, 6]) {
    const { registry, web, api } = both(t, { schema });
    queue(registry, 1, api, 'pruning');
    addPlan(registry, 2, 'sowing', { repo: api.dir });
    addSession(registry, 'S2', { repo: api.dir, process: dead() });
    addRun(registry, 'S2', 2);
    addInstruction(registry, 1, { scope: 'repo', targets: JSON.stringify([web.dir]) });
    const value = overview(t, registry);
    const held = schema === 5 ? 'I1' : null;
    assert.deepEqual([value.queue[0].wait, value.queue[0].held?.instruction ?? null], [held && 'instruction', held], `${schema}`);
    assert.equal(value.stuck[0].held?.instruction ?? null, held, `${schema}`);
    // The orchestrator still owes its acknowledgement.
    assert.deepEqual(value.instructions[0].sessions.map((one) => [one.address, one.owes]), [['S1', true]], `${schema}`);
    // On their own repository, both are held.
    addInstruction(registry, 2, { scope: 'repo', targets: JSON.stringify([api.dir]) });
    const own = overview(t, registry);
    assert.deepEqual([own.queue[0].held.instruction, own.stuck[0].held.instruction], [schema === 5 ? 'I1' : 'I2', schema === 5 ? 'I1' : 'I2']);
  }
});

// D4: what a repository lacks.

/**
 * Two plans in the queue of `web`, whose folder has a space in its name, and one in that of `api`, which lacks nothing. `breaks`
 * makes `web` lack something; `codes` are those of jorch for its two plans.
 */
function lacking(t, breaks = () => {}, { codes = ['', ''], root } = {}) {
  const registry = makeRegistry(t);
  const web = trueRepo(t, 'my web');
  const api = trueRepo(t, 'api');
  record(registry, web, 'web', { ...(root !== undefined && { root }) });
  record(registry, api, 'api');
  orchestrator(registry, api.dir);
  queue(registry, 1, web, 'pruning');
  queue(registry, 2, web, 'sowing');
  queue(registry, 3, api, 'pruning');
  slotFree(registry, ['1', '2'].map((id, index) => `${id}${codes[index] && `:${codes[index]}`}`).concat('3').join(' '));
  breaks(web, registry);
  return { registry, web, api };
}

/** The one entry, its two plans in Queue, and nothing of the other repository. */
function lacks(t, { registry, api }, { problem, act, command }) {
  const value = overview(t, registry);
  assert.deepEqual(value.waiting, [{ kind: 'repository', name: 'web', problem, act, command, since: null }]);
  assert.deepEqual(value.queue.map((one) => [one.name, one.wait, one.next, one.problem]), [
    ['web:pruning', 'repository', 'human', problem], ['web:sowing', 'repository', 'human', problem], ['api:pruning', null, 'orchestrator', null],
  ]);
  assert.equal(value.queue[2].repo, `api: ${api.dir}`);
}

const MOVE = 'jorch repo move web <its new path>';
const MOVED = 'give its new folder, with this command';

test('D4: a repository whose folder another one has taken', (t) => {
  const fixture = lacking(t, (web, registry) => {
    const aside = `${web.dir}//(web)`;
    registry.exec(`UPDATE repo SET path = '${aside}' WHERE path = '${web.dir}'; UPDATE plan SET repo = '${aside}' WHERE repo = '${web.dir}'`);
  });
  lacks(t, fixture, { problem: `it is gone from ${fixture.web.dir}, where another repository stands`, act: MOVED, command: MOVE });
});

const GONE = [
  ['its folder is not there', (web) => rmSync(web.dir, { recursive: true })],
  ['its folder holds no repository', (web) => rmSync(join(web.dir, '.git'), { recursive: true })],
  ['its path is a folder inside a checkout', (web, registry) => {
    const inside = join(web.dir, 'docs');
    registry.exec(`UPDATE repo SET path = '${inside}' WHERE path = '${web.dir}'; UPDATE plan SET repo = '${inside}' WHERE repo = '${web.dir}'`);
  }],
  ['its path is a linked worktree', (web, registry) => {
    const tree = `${web.dir} tree`;
    web.git('worktree', 'add', '--quiet', tree, '-b', 'side');
    registry.exec(`UPDATE repo SET path = '${tree}' WHERE path = '${web.dir}'; UPDATE plan SET repo = '${tree}' WHERE repo = '${web.dir}'`);
  }],
];

for (const [name, breaks] of GONE) {
  test(`D4: gone, since ${name}`, (t) => {
    let path;
    const fixture = lacking(t, (web, registry) => {
      breaks(web, registry);
      path = registry;
    });
    const gone = overview(t, path).waiting[0].problem.replace('it is no longer in ', '');
    assert.ok(gone.startsWith(fixture.web.dir), gone);
    lacks(t, fixture, { problem: `it is no longer in ${gone}`, act: MOVED, command: MOVE });
  });
}

test('D4: gone without a first commit noted has no command, and its path is quoted in the sentence', (t) => {
  const fixture = lacking(t, (web) => rmSync(web.dir, { recursive: true }), { root: null });
  const { dir } = fixture.web;
  const act = `put its folder back in ${dir}, run jorch repo add '${dir}', then move it again and run ${MOVE}`;
  lacks(t, fixture, { problem: `it is no longer in ${dir}`, act, command: null });
});

test('D4: another repository stands there', (t) => {
  const fixture = lacking(t, (web) => {
    rmSync(join(web.dir, '.git'), { recursive: true });
    web.git('init', '--quiet', '--initial-branch=dev', '--template=');
    web.plan('pruning', 'other');
  });
  const { dir } = fixture.web;
  const act = `if it has moved, ${MOVED}. If its history was made again there, end its work first, then run \
jorch repo add '${dir}' --name web`;
  const problem = `${dir} does not hold its first commit: another repository stands there, or its history was made again`;
  lacks(t, fixture, { problem, act, command: MOVE });
});

test('D4: it has no trunk', (t) => {
  const fixture = lacking(t, (web) => web.git('branch', '--quiet', '--move', 'main'), { codes: ['no-trunk', 'not-trusted'] });
  const command = `jorch repo add '${fixture.web.dir}' --trunk <its branch>`;
  lacks(t, fixture, { problem: 'it has no branch dev', act: 'put the branch back, or give another one with this command', command });
});

for (const code of ['no-project-file', 'bad-project-file']) {
  test(`D4: no jorch.json that jorch can use, by the code ${code}`, (t) => {
    const fixture = lacking(t, () => {}, { codes: ['', code] });
    const act = 'jorch repo list says what is wrong: correct it there, by a commit of yours. Then run jorch status, for jorch to look again';
    lacks(t, fixture, { problem: 'jorch finds no jorch.json that it can use on dev', act, command: null });
  });
}

test('D4: not approved in Claude Code, by the code of jorch', (t) => {
  const fixture = lacking(t, () => {}, { codes: ['not-trusted', 'not-trusted'] });
  const act = `start claude once in ${fixture.web.dir}, and accept its trust question. Then run jorch status, for jorch to look again`;
  lacks(t, fixture, { problem: 'it is not approved in Claude Code', act, command: null });
});

test('D4: in Waiting for you, a repository comes after the setting and before the orchestrator and the gates', (t) => {
  const { registry, web, api } = both(t, { gone: true });
  writeFileSync(join(registry.dir, 'config.json'), 'not json');
  addSession(registry, 'S2', { repo: web.dir });
  addSession(registry, 'S3', { repo: api.dir });
  addGate(registry, 'S3');
  rmSync(web.dir, { recursive: true });
  assert.deepEqual(kinds(overview(t, registry)), ['setting', 'repository', 'orchestrator', 'gate']);
});

/** `web`, gone from its folder, beside `api`; `open` writes the work that is open there, if any. */
function goneOne(t, open, { alone = false } = {}) {
  const registry = makeRegistry(t);
  const web = trueRepo(t, 'web');
  const api = trueRepo(t, 'api');
  record(registry, web, 'web');
  if (!alone) record(registry, api, 'api');
  orchestrator(registry, alone ? web.dir : api.dir);
  // Work that is over is none.
  addPlan(registry, 9, 'liming', { repo: web.dir, state: 'done' });
  addSession(registry, 'S9', { repo: web.dir });
  close(registry, 'S9', T);
  addGo(registry, 9, T, { plan: null, target: 'ladder', repo: web.dir, executed: 1 });
  open(registry, web);
  rmSync(web.dir, { recursive: true });
  return of(overview(t, registry), 'repository').map((one) => one.name);
}

test('D4: no entry without open work, and one for each kind of open work, with two repositories', (t) => {
  assert.deepEqual(goneOne(t, () => {}), []);
  for (const [kind, open] of [
    ['a session not closed', (registry, web) => addSession(registry, 'S2', { repo: web.dir })],
    ['a plan queued', (registry, web) => queue(registry, 1, web, 'pruning')],
    ['a plan running', (registry, web) => addPlan(registry, 1, 'pruning', { repo: web.dir })],
    ['the go of a need not used yet', (registry, web) => addGo(registry, 1, T, { plan: null, target: 'shed', repo: web.dir })],
  ]) assert.deepEqual(goneOne(t, open), ['web'], kind);
});

test('D4: with one repository, an entry for a plan in the queue only, under its short name', (t) => {
  assert.deepEqual(goneOne(t, (registry, web) => queue(registry, 1, web, 'pruning'), { alone: true }), ['web']);
  for (const open of [
    (registry, web) => addSession(registry, 'S2', { repo: web.dir }),
    (registry, web) => addPlan(registry, 1, 'pruning', { repo: web.dir }),
  ]) assert.deepEqual(goneOne(t, open, { alone: true }), []);
});

/** A `git` that runs `script` in the place of that of the machine, until the end of the test. */
function fakeGit(t, script) {
  const dir = temporary(t);
  writeFileSync(join(dir, 'git'), script);
  chmodSync(join(dir, 'git'), 0o755);
  process.env.PATH = `${dir}:${PATH}`;
  t.after(() => (process.env.PATH = PATH));
  return dir;
}

test('D4: no entry when git does not answer, and the calls on a repository are waited for side by side', limit, (t) => {
  const { registry, web } = lacking(t);
  fakeGit(t, `#!/bin/sh\ncase "$2" in '${web.dir}') exec sleep 20;; esac\nPATH='${PATH}' exec git "$@"\n`);
  const from = performance.now();
  const value = overview(t, registry);
  // One limit of 3 seconds, not one for each call one after the other.
  assert.ok(performance.now() - from < 4500, `${performance.now() - from} ms`);
  assert.deepEqual([of(value, 'repository'), value.queue.map((one) => one.wait)], [[], ['unreadable', 'unreadable', null]]);
});

test('D3: a repository with open work and no plan in the queue, where git does not answer, holds one read, not the next one', limit, (t) => {
  const { registry, web } = both(t);
  addSession(registry, 'S2', { repo: web.dir });
  fakeGit(t, `#!/bin/sh\n[ "$2" = '${web.dir}' ] && exec sleep 20\nPATH='${PATH}' exec git "$@"\n`);
  const open = reader(t, registry);
  const took = () => {
    const from = performance.now();
    assert.equal(readOverview(open).status, 'ok');
    return performance.now() - from;
  };
  const [first, second] = [took(), took()];
  assert.ok(first > 2900, `${first} ms`);
  assert.ok(second < 1500, `${second} ms`);
});

test('D4: the three calls on a repository are made side by side, not one after the other', limit, (t) => {
  const { registry, web } = both(t);
  addSession(registry, 'S2', { repo: web.dir });
  // Each call takes 2 seconds, under the limit.
  fakeGit(t, `#!/bin/sh\n[ "$2" = '${web.dir}' ] && sleep 2\nPATH='${PATH}' exec git "$@"\n`);
  const from = performance.now();
  assert.deepEqual(of(overview(t, registry), 'repository'), []);
  const took = performance.now() - from;
  assert.ok(took > 1900 && took < 4500, `${took} ms`);
});

test('D4: a call that git ends with another exit code than that of its line is passed over', limit, (t) => {
  const { registry, web } = both(t);
  addSession(registry, 'S2', { repo: web.dir });
  const log = join(temporary(t), 'log');
  // Each of the three calls on `web` ends with the code that says a lack on the line of another one.
  fakeGit(t, `#!/bin/sh
if [ "$2" = '${web.dir}' ]; then
  echo "$4 $6" >> ${log}
  case "$4 $6" in --path-format*) exit 1;; *) exit 128;; esac
fi
PATH='${PATH}' exec git "$@"
`);
  assert.deepEqual(of(overview(t, registry), 'repository'), []);
  assert.equal(readFileSync(log, 'utf8').trim().split('\n').length, 3);
});

test('D4: git is never called on a path with `//`, by the overview, the page of a run or the ideas', limit, async (t) => {
  const { registry, web } = lacking(t);
  const aside = `${web.dir}//(web)`;
  registry.exec(`UPDATE repo SET path = '${aside}' WHERE path = '${web.dir}'; UPDATE plan SET repo = '${aside}' WHERE repo = '${web.dir}'`);
  // A run of this repository with a yes that stands: its page asks git about the plan on the trunk.
  addPlan(registry, 4, 'liming', { repo: aside });
  addSession(registry, 'S4', { repo: aside });
  addRun(registry, 'S4', 4);
  addGate(registry, 'S4', { plan: 4, type: 'acceptance', revision: 'a1b2c3', subject: 'c3', state: 'decided', decision: 'accept', decided_at: T });
  const log = join(temporary(t), 'log');
  writeFileSync(log, '');
  fakeGit(t, `#!/bin/sh\necho "$2" >> ${log}\nPATH='${PATH}' exec git "$@"\n`);
  overview(t, registry);
  assert.equal(readRun(reader(t, registry), 'S4').value.acceptance.unread, true);
  await ideasReader().read(readRepos(reader(t, registry)).value.repos);
  const called = readFileSync(log, 'utf8').split('\n').filter(Boolean);
  assert.ok(called.length > 3);
  assert.deepEqual(called.filter((path) => path.includes('//')), []);
});

test('D4: before schema 6, git reads a path with `//` as any other, for the overview, the page of a run and the ideas', limit, async (t) => {
  const registry = makeRegistry(t, { schema: 5 });
  const web = trueRepo(t, 'web');
  web.idea('pears');
  web.commit();
  const path = `${dirname(web.dir)}//${basename(web.dir)}`;
  record(registry, web, 'web', { schema: 5, path });
  orchestrator(registry, path);
  queue(registry, 1, { ...web, dir: path }, 'pruning');
  // A yes that stands, on a plan of which the trunk has no file: once git has said so, its page has nothing to say of it.
  addPlan(registry, 4, 'liming', { repo: path });
  addSession(registry, 'S4', { repo: path });
  addRun(registry, 'S4', 4);
  addGate(registry, 'S4', { plan: 4, type: 'acceptance', revision: 'a1b2c3', subject: 'c3', state: 'decided', decision: 'accept', decided_at: T });
  assert.equal(overview(t, registry).queue[0].wait, null);
  assert.equal(readRun(reader(t, registry), 'S4').value.acceptance, undefined);
  const [ideas] = await ideasReader().read(readRepos(reader(t, registry)).value.repos);
  assert.deepEqual([ideas.problem, ideas.ideas.map((idea) => idea.name)], [null, ['pears']]);
});

// D5: held by jorch.

const REFUSED = {
  'plan-tier': ['the level that it asks has no model in the policy of jorch',
    'give this tier a model in setup/model-policy.toml of jorch, then run jorch status; or have a new go asked with another level'],
  'not-a-code-yet': ['jorch refuses it, with the code not-a-code-yet',
    'read jorch status, which says why. If its text is to change, correct it on the trunk by a commit of yours, then have a new go asked'],
};

for (const [code, [problem, act]] of Object.entries(REFUSED)) {
  test(`D5: a plan whose code is ${code} is held by jorch, until a new go is asked`, (t) => {
    const { registry, web } = both(t, { requires: { pruning: 'liming' } });
    queue(registry, 1, web, 'pruning');
    slotFree(registry, `1:${code}`);
    const value = overview(t, registry);
    assert.deepEqual(value.queue.map((one) => [one.wait, one.next, one.problem, one.act]), [['refused', 'human', problem, undefined]]);
    assert.deepEqual(value.waiting, [{
      kind: 'plan', repo: `web: ${web.dir}`, name: 'web:pruning', path: 'docs/plans/pruning.md', cause: 'refused', since: T + 1, problem,
      act, tell: { address: 'S1', name: 'MAIN' }, keyed: null, command: null, requires: [],
    }]);
    addGate(registry, 'S1', { plan: 1, type: 'go', subject: '', question: 'Go?' });
    assert.deepEqual(overview(t, registry).waiting.map((one) => one.kind), ['gate']);
    registry.exec("UPDATE gate SET tool_use = 'call-1' WHERE state = 'asked'");
    assert.deepEqual(overview(t, registry).waiting, []);
  });
}

test('D5: a code that the page works out by itself, and that is not true any more, changes nothing', (t) => {
  const { registry, web } = both(t);
  queue(registry, 1, web, 'pruning');
  slotFree(registry, '1');
  const before = overview(t, registry);
  for (const code of ['revision-changed', 'unreadable', 'no-plan', 'prerequisite', 'bad-config', 'moved', 'no-trunk']) {
    registry.exec(`UPDATE notice SET object = '1:${code}'`);
    assert.deepEqual(overview(t, registry), before, code);
  }
});

test('D5: the wait comes after changed and unreadable, and before the prerequisites; a former schema has none', (t) => {
  const waits = (schema, change) => {
    const { registry, web } = both(t, { schema, requires: { pruning: 'liming' } });
    queue(registry, 1, web, 'pruning');
    slotFree(registry, '1:plan-tier');
    change?.(registry, web);
    return overview(t, registry).queue[0].wait;
  };
  assert.equal(waits(6), 'refused');
  assert.equal(waits(6, (registry) => registry.exec("UPDATE plan SET revision = 'a1'")), 'changed');
  assert.equal(waits(6, (registry, web) => rmSync(join(web.dir, '.git/objects', web.plans.pruning.slice(0, 2), web.plans.pruning.slice(2)))),
    'unreadable');
  assert.equal(waits(5), 'prerequisite');
});

// D6: the ideas.

/** `web` and `api`, each with the idea `pears`, and what the reader says of them. */
async function ideas(t) {
  const { registry, web, api } = both(t);
  for (const [repo, more] of [[web, 'plums'], [api, 'quinces']]) {
    for (const name of ['pears', more]) repo.idea(name, { body: `of ${repo.dir}\n` });
    repo.commit();
  }
  const read = ideasReader();
  const repos = async () => {
    const rows = readRepos(reader(t, registry)).value.repos;
    const found = await read.read(rows);
    return rows.map((row) => ({ ...row, ...found.find((one) => one.path === row.path) }));
  };
  return { registry, web, api, read, repos };
}

test('D6: two repositories have boxes, and each line names its own', limit, async (t) => {
  const { web, api, repos } = await ideas(t);
  const found = (await repos()).toSorted((a, b) => a.name.localeCompare(b.name));
  assert.deepEqual(found.map((one) => [one.title, one.name, one.acts]),
    [[`api: ${api.dir}`, 'api', api.dir], [`web: ${web.dir}`, 'web', web.dir]]);
  for (const repo of found) assert.ok(repo.ideas.every((idea) => hasBox(idea, repo)));
  assert.deepEqual(found.map((repo) => [dropLine(['pears'], repo.name), captureLine(repo.name)]),
    ['api', 'web'].map((name) => [`jorch idea --drop --repo ${name} pears`, `jorch idea --repo ${name} "<title>"`]));
  assert.deepEqual([dropLine(['pears']), captureLine(null)], ['jorch idea --drop pears', 'jorch idea "<title>"']);
});

for (const [name, breaks, problem] of [
  ['taken', (registry, web) => registry.exec(`UPDATE repo SET path = '${web.dir}//(web)' WHERE label = 'web'`),
    (dir) => `it is gone from ${dir}, where another repository stands`],
  ['with another first commit', (registry, web) => {
    rmSync(join(web.dir, '.git'), { recursive: true });
    web.git('init', '--quiet', '--initial-branch=dev', '--template=');
    web.idea('medlars');
    web.commit();
  }, (dir) => `${dir} does not hold its first commit: another repository stands there, or its history was made again`],
]) {
  test(`D6: a repository ${name} shows its problem and none of the ideas, also once they have been read`, limit, async (t) => {
    const { registry, web, read, repos } = await ideas(t);
    const before = (await repos()).find((one) => one.name === 'web');
    const [{ revision }] = before.ideas;
    assert.equal(read.text(revision), `of ${web.dir}\n`);
    breaks(registry, web);
    const [api, after] = (await repos()).toSorted((a, b) => a.title.localeCompare(b.title));
    assert.deepEqual([after.problem, after.ideas, after.read, after.days], [problem(web.dir), [], false, null]);
    assert.deepEqual(api.ideas.map((idea) => idea.name), ['pears', 'quinces']);
    // Its own idea of this revision is gone, that of the same text elsewhere is not.
    assert.notEqual(read.text(revision), `of ${web.dir}\n`);
  });
}

test('D6: once jorch has recorded the repository that stands in a folder, its ideas are read', limit, async (t) => {
  const { registry, web, repos } = await ideas(t);
  await repos();
  rmSync(join(web.dir, '.git'), { recursive: true });
  rmSync(join(web.dir, 'docs/ideas'), { recursive: true });
  web.git('init', '--quiet', '--initial-branch=dev', '--template=');
  web.idea('medlars');
  web.commit();
  registry.exec(`UPDATE repo SET root = '${web.git('rev-parse', 'dev')}' WHERE label = 'web'`);
  const after = (await repos()).find((one) => one.name === 'web');
  assert.deepEqual([after.problem, after.ideas.map((idea) => idea.name)], [null, ['medlars']]);
});

test('D6: what was read of a folder is not kept for another repository with the same files, committed on another day', limit, async (t) => {
  const { registry, web, repos } = await ideas(t);
  await repos();
  rmSync(join(web.dir, '.git'), { recursive: true });
  web.git('init', '--quiet', '--initial-branch=dev', '--template=');
  web.commit(1_300_000_000);
  registry.exec(`UPDATE repo SET root = '${web.git('rev-parse', 'dev')}' WHERE label = 'web'`);
  const after = (await repos()).find((one) => one.name === 'web');
  assert.deepEqual(after.ideas.map((idea) => idea.at), [1_300_000_000_000, 1_300_000_000_000]);
});

for (const [name, script, problem] of [
  ['ends with another exit code than 1', 'exit 128', () => null],
  ['does not answer', 'exec sleep 20', (dir) => `git did not answer within 3 s in ${dir}: it is not called there again for one minute`],
]) {
  test(`D6: a first commit that git ${name} is not said to be missing`, limit, async (t) => {
    const { web, repos } = await ideas(t);
    fakeGit(t, `#!/bin/sh\n[ "$2" = '${web.dir}' ] && [ "$3" = rev-parse ] && ${script}\nPATH='${PATH}' exec git "$@"\n`);
    const found = (await repos()).find((one) => one.name === 'web');
    assert.deepEqual([found.problem, found.ideas.map((idea) => idea.name)], [problem(web.dir), found.problem ? [] : ['pears', 'plums']]);
  });
}

test('D6: with one repository too, what was read is kept by its first commit, which git is not asked for', limit, async (t) => {
  const registry = makeRegistry(t);
  const web = trueRepo(t, 'web');
  web.idea('pears');
  web.commit();
  record(registry, web, 'web');
  const read = ideasReader();
  const days = async () => (await read.read(readRepos(reader(t, registry)).value.repos))[0].ideas.map((idea) => idea.at);
  const [before] = await days();
  // Another history with the same files, which jorch has recorded in the place of the former one.
  rmSync(join(web.dir, '.git'), { recursive: true });
  web.git('init', '--quiet', '--initial-branch=dev', '--template=');
  web.commit(1_300_000_000);
  registry.exec(`UPDATE repo SET root = '${web.git('rev-parse', 'dev')}'`);
  const log = join(temporary(t), 'log');
  fakeGit(t, `#!/bin/sh\necho "$3" >> ${log}\nPATH='${PATH}' exec git "$@"\n`);
  assert.notEqual(before, 1_300_000_000_000);
  assert.deepEqual(await days(), [1_300_000_000_000]);
  assert.ok(!readFileSync(log, 'utf8').includes('rev-parse'));
});

test('D6: without a registry of schema 6, the line is that of before and the first commit is not asked', limit, async (t) => {
  const registry = makeRegistry(t, { schema: 5 });
  const web = trueRepo(t, 'web');
  record(registry, web, 'web', { schema: 5 });
  addSession(registry, 'S1', { name: 'MAIN', type: 'orchestrator', repo: REPO });
  registry.insert('lease', { session: 'S1' });
  assert.deepEqual(readRepos(reader(t, registry)).value.repos,
    [{ path: web.dir, trunk: 'dev', title: web.dir, name: null, acts: REPO, root: null, key: JSON.stringify([web.dir]) }]);
});
