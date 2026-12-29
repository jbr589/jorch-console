// Registries for the tests, made from the SQL of the lock, and processes told apart without the module under test.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import second from '../../content/registry-2.lock.json' with { type: 'json' };
import third from '../../content/registry-3.lock.json' with { type: 'json' };
import fourth from '../../content/registry-4.lock.json' with { type: 'json' };
import fifth from '../../content/registry-5.lock.json' with { type: 'json' };
import sixth from '../../content/registry-6.lock.json' with { type: 'json' };
import seventh from '../../content/registry-7.lock.json' with { type: 'json' };
import eighth from '../../content/registry-8.lock.json' with { type: 'json' };
import ninth from '../../content/registry-9.lock.json' with { type: 'json' };
import lock from '../../content/registry.lock.json' with { type: 'json' };

/** By its number, the lock of each schema that the console reads. */
export const LOCKS = { [second.schema]: second, [third.schema]: third, [fourth.schema]: fourth, [fifth.schema]: fifth,
  [sixth.schema]: sixth, [seventh.schema]: seventh, [eighth.schema]: eighth, [ninth.schema]: ninth,
  [lock.schema]: lock };

export function temporary(t) {
  const dir = mkdtempSync(join(tmpdir(), 'jorch-console-reader-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * An empty registry in a temporary folder. `exec` and `insert` write as another program would: without waiting for a lock, unless
 * `timeout` gives the milliseconds to wait, as a test needs whose server may be reading at that moment. It is of the last schema,
 * unless `schema` asks for a former one.
 */
export function makeRegistry(t, { timeout = 0, schema = lock.schema } = {}) {
  const dir = temporary(t);
  const file = join(dir, 'registry.db');
  const write = (work) => {
    const db = new DatabaseSync(file, { enableForeignKeyConstraints: false, timeout });
    try {
      db.exec('PRAGMA synchronous = OFF'); // no wait for the disk: a made-up registry has no power cut to survive
      work(db);
    } finally {
      db.close();
    }
  };
  const exec = (sql) => write((db) => db.exec(sql));
  const insert = (table, row) => write((db) => {
    const names = Object.keys(row);
    db.prepare(`INSERT INTO ${table} (${names.join()}) VALUES (${names.map(() => '?').join()})`).run(...Object.values(row));
  });
  for (const objects of Object.values(LOCKS[schema].sql)) exec(Object.values(objects).join(';\n'));
  insert('meta', { id: 'meta', schema, tool: 'test' });
  return { dir, file, exec, insert };
}

/** Takes away every row but `meta`: the registry of a jorch that has done nothing yet. */
export function empty({ file, exec }) {
  // The tables of the file: a registry of a former schema has not all those of the last one.
  const db = new DatabaseSync(file, { readOnly: true });
  const tables = db.prepare("SELECT name FROM sqlite_schema WHERE type = 'table' AND name <> 'meta'").all();
  db.close();
  exec(tables.map(({ name }) => `DELETE FROM "${name}"`).join(';'));
}

/**
 * To schema 3: `gate` takes a new type, so it is built again under another name, takes its place, and gets back its index and the
 * triggers that name it. All its SQL comes from the two locks.
 */
function toThird() {
  const [old, next] = [second.sql, third.sql];
  const added = (kind) => Object.keys(next[kind]).filter((name) => !(name in old[kind])).map((name) => next[kind][name]);
  const triggers = Object.keys(old.trigger).filter((name) => old.trigger[name].includes('gate'));
  return [
    ...triggers.map((name) => `DROP TRIGGER ${name}`),
    next.table.gate.replace('"gate"', 'gate_next'),
    'INSERT INTO gate_next SELECT * FROM gate',
    'DROP TABLE gate',
    'ALTER TABLE gate_next RENAME TO gate',
    next.index.one_open_gate,
    'ALTER TABLE session ADD noted INTEGER',
    ...added('table'), ...added('index'), ...added('trigger'),
    ...triggers.map((name) => next.trigger[name]),
  ];
}

/** To schema 5: a new table, and an index and a trigger made again beside the new ones. */
function toFifth() {
  const [old, next] = [fourth.sql, fifth.sql];
  const added = (kind) => Object.keys(next[kind]).filter((name) => !(name in old[kind]));
  const changed = (kind) => Object.keys(old[kind]).filter((name) => old[kind][name] !== next[kind][name]);
  return ['table', 'index', 'trigger'].flatMap((kind) => [
    ...changed(kind).map((name) => `DROP ${kind} ${name}`), ...[...changed(kind), ...added(kind)].map((name) => next[kind][name]),
  ]);
}

/**
 * To schema 6: seven columns, in the order that gives the SQL of the lock, a name for each repository, the repository of each
 * gate, from its plan or else from its session, and the index of the open gates made again with it. A name is here made from the
 * row, not from the folder as jorch makes it.
 */
function toSixth() {
  const level = (table) => [`ALTER TABLE ${table} ADD tier TEXT`,
    `ALTER TABLE ${table} ADD effort TEXT CHECK (effort IN ('low', 'medium', 'high', 'xhigh', 'max'))`];
  return [
    'ALTER TABLE repo ADD label TEXT',
    'ALTER TABLE repo ADD root TEXT',
    "UPDATE repo SET label = 'repository-' || rowid",
    sixth.sql.index.one_label,
    'ALTER TABLE gate ADD repo TEXT REFERENCES repo',
    'UPDATE gate SET repo = ifnull((SELECT repo FROM plan WHERE id = gate.plan), (SELECT repo FROM session WHERE address = gate.session))',
    'DROP INDEX one_open_gate',
    sixth.sql.index.one_open_gate,
    ...level('gate'), ...level('session'),
  ];
}

/** To schema 8: one column, in two tables. */
const toEighth = () => ['gate', 'session'].map((table) =>
  `ALTER TABLE ${table} ADD chrome INTEGER NOT NULL DEFAULT 0 CHECK (chrome IN (0, 1))`);

/** To schema 9: one column, in two tables, which are not those of schema 8. */
const toNinth = () => ['gate', 'task'].map((table) => `ALTER TABLE ${table} ADD writer TEXT`);

/** To schema 10: a new table, with its index and its triggers, and one column of `gate`, all from the SQL of its lock. */
function toTenth() {
  const { table, index, trigger } = lock.sql;
  return [
    table.trial,
    index.one_open_trial,
    "ALTER TABLE gate ADD trial TEXT CHECK (trial IN ('before', 'after', 'none'))",
    trigger.trial_at,
    trigger.trial_ended,
  ];
}

/** Upgrades a registry of the schema `from` to the last one as jorch does, in one transaction. */
export function upgrade({ exec }, from) {
  const steps = [
    ...(from < 3 ? toThird() : []), ...(from < 4 ? ['ALTER TABLE session ADD key_file TEXT'] : []), ...(from < 5 ? toFifth() : []),
    ...(from < 6 ? toSixth() : []), ...(from < 7 ? ['ALTER TABLE session ADD cost TEXT'] : []), ...(from < 8 ? toEighth() : []),
    ...(from < 9 ? toNinth() : []), ...toTenth(),
  ];
  exec(['BEGIN IMMEDIATE', ...steps, `UPDATE meta SET schema = ${lock.schema}`, 'COMMIT'].join(';\n'));
}

/** The text of a process, from its pid and its /proc stat: the start time is the 20th field after the command name. */
export function identity(pid, stat) {
  const starttime = Number(stat.match(/^.*\)((?: \S+){20})/s)[1].split(' ').at(-1));
  return JSON.stringify({ pid, starttime, boot_id: readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() });
}

export const alive = () => identity(process.pid, readFileSync('/proc/self/stat', 'utf8'));

/** A child that told its own stat, then ended and was reaped. */
export function dead() {
  const child = spawnSync('cat', ['/proc/self/stat'], { encoding: 'utf8' });
  return identity(child.pid, child.stdout);
}

// Situations of a registry, all with made-up names, as jorch could have written them. Each takes a registry of `makeRegistry`
// and writes in it. The orchestrator is S1, alive unless `gone`: its harness is dead and its lease still active.

/** What of this file writes a part of a situation, or none: every other function of it is a situation. */
export const PARTS = ['temporary', 'makeRegistry', 'empty', 'upgrade', 'identity', 'alive', 'dead', 'addSession', 'addEvent', 'addGate',
  'addReport', 'addPlan', 'addRun', 'addIntegration', 'close', 'makeRepo', 'addGo', 'addQueued', 'addInstruction', 'addAcknowledgement',
  'addNotice', 'addRequest', 'addNote', 'addHandover', 'transfer', 'follow'];
/** The situations that need schema 5. */
export const HANDOVERS = ['mainHandingOver', 'mainRelieved', 'runHandingOver', 'runRelieved', 'handoverGivenUp'];

/** The time, in milliseconds, from which the situations count. */
export const T = 1_700_000_000_000;
export const REPO = '/made/up/orchard';
const FAR = 9_000_000_000_000; // the deadline of a reservation that holds
/** The path of the file of an API key, as jorch keeps it. Its words are nowhere else: any piece of it can be looked for. */
export const KEY_FILE = "/made/up/quince/medlar's key";

/** The last sign of life of a session at work: the same for all, so that two registries of one situation are alike. */
export const SIGN = Date.now();

/** At work, unless `row` says otherwise: its last sign of life is recent by the clock of the machine, and not by `T`. */
export function addSession({ insert }, address, row = {}) {
  insert('session', {
    address, name: `RUN-${address}`, repo: REPO, type: 'run', state: 'active', permission_mode: 'auto', process: alive(),
    turn: 1, turn_at: SIGN, background: '[]', ...row,
  });
}

export const addEvent = ({ insert }, at, actor, act, object = null, id = undefined) =>
  insert('event', { ...(id && { id }), at, actor, act, object });

/** A gate asked at `T`; `row` may decide it. */
export function addGate({ insert }, session, row = {}) {
  insert('gate', {
    session, type: 'arbitration', target: 'pruning', subject: 'graft', question: 'Which graft for the old trees?',
    options: '[["Whip",null,"One cut."],["Cleft",null,"Two cuts."]]', asked_at: T, ...row,
  });
}

/** The question of a run that failed twice, and the decision of the human on it, to be carried out. */
export const FAILURE = {
  subject: '', question: 'The task failed twice. What now?',
  options: '[["Rewrite the plan","withdraw","The go is withdrawn."],["Abandon the plan","abandon","The plan is given up."]]',
};
export const DECIDED = { ...FAILURE, state: 'decided', answer: 'Abandon the plan', decision: 'abandon', decided_at: T + 10 };
/** A choice of design, decided: it allows no act, so there is nothing to carry out, and it is asked no longer. */
export const CHOSEN = { state: 'decided', answer: 'Whip', decided_at: T + 10 };
/** The question of the closure of S2, decided. */
export const CLOSURE = {
  type: 'closure', target: 'S2', subject: '', question: 'Close session S2 (plan pruning)?', state: 'decided',
  options: '[["Close it (Recommended)","close","Its work is removed."],["Keep it open",null,"It goes on."]]',
};

export function addReport({ insert }, session, verdict, open = 'the shed key is missing', row = {}) {
  const fields = JSON.stringify({ Verdict: verdict, 'Open points': open });
  insert('report', { session, version: 1, verdict, fields, detail: 'made up', precheck: 'OK', at: T + 50, ...row });
}

/** A plan of the repository; its number is its id. */
export function addPlan({ insert }, id, name, row = {}) {
  insert('plan', { id, repo: REPO, name, path: `docs/plans/${name}.md`, revision: 'a1b2c3', state: 'running', attempts: 1, ...row });
}

/** The run of a session on a plan, with its task and its worktree; its number is the one of the session. */
export function addRun({ insert }, session, plan, { task = 'running', failures = 0, live = 1 } = {}) {
  const id = Number(session.slice(1));
  insert('worktree', { session, path: `/made/up/worktrees/${session}`, branch: session, base: 'a0', state: 'owned' });
  insert('run', { id, plan, session, revision: 'a1b2c3', version: 'test', live });
  insert('task', { run: id, state: task, failures, started_at: T });
}

export function addIntegration({ insert }, session, state, row = {}) {
  insert('integration', { session, run: Number(session.slice(1)), state, head: 'c3', at: T + 40, ...row });
}

/** An instruction of the human on every session, in force and without an end; its number is `id`. `targets` is what the JSON holds. */
export function addInstruction({ insert }, id, row = {}) {
  insert('instruction', {
    id, words: 'Nothing is cut until the frost is over.', scope: 'all', targets: '[]', blocks: 'launch', gate: id, session: 'S1', at: T, ...row,
  });
}

export const addAcknowledgement = ({ insert }, instruction, session, row = { acknowledged_at: T + 10 }) =>
  insert('acknowledgement', { instruction, session, ...row });

export const addNotice = ({ insert }, recipient, kind, object, row = {}) =>
  insert('notice', { recipient, kind, object, text: 'made up', at: T, ...row });

/** An open question of S2 to the orchestrator, asked at `T`, whose deadline is far; its number is `id`. */
export function addRequest({ insert }, id, row = {}) {
  insert('request', {
    id, sender: 'S2', addressee: 'S0', type: 'question', text: 'Which row is cut first?', repo: REPO, deadline: FAR, at: T, ...row,
  });
}

/** A note pinned to each plan of `plans`, written by the human unless `row` says otherwise; its number is `id`. */
export function addNote({ insert }, id, plans, row = {}) {
  insert('note', { id, author: 'H', text: 'The ladder is in the far shed.', at: T, ...row });
  for (const plan of plans) insert('note_plan', { note: id, plan });
}

/** Closes a session as jorch does: the triggers end its run, its lease and its gates. A null time is filled by one of them. */
export function close({ exec }, address, at) {
  exec(`UPDATE session SET closed_at = ${at ?? 'NULL'}, state = 'closed' WHERE address = '${address}'`);
}

/** A repository and nothing else: no session, so no lease. */
export function repository(registry) {
  registry.insert('repo', { path: REPO, trunk: 'dev' });
}

/** A repository and its orchestrator. */
export function orchestrator(registry, { gone = false, ...row } = {}) {
  repository(registry);
  addSession(registry, 'S1', { name: 'MAIN', type: 'orchestrator', process: gone ? dead() : alive(), ...row });
  registry.insert('lease', { session: 'S1' });
}

/** The orchestrator S1 was replaced by S2, which has closed, and none has been started since. */
export function orchestratorClosed(registry) {
  orchestrator(registry, { permission_mode: 'plan' });
  close(registry, 'S1', T);
  addSession(registry, 'S2', { name: 'MAIN', type: 'orchestrator' });
  registry.insert('lease', { session: 'S2' });
  close(registry, 'S2', T + 10);
}

/** The orchestrator and the live run of the plan `pruning`, in S2. */
export function liveRun(registry, { gone, session, plan, run } = {}) {
  orchestrator(registry, { gone });
  addPlan(registry, 1, 'pruning', plan);
  addSession(registry, 'S2', session);
  addRun(registry, 'S2', 1, run);
}

export function gateAsked(registry, options) {
  liveRun(registry, options);
  addGate(registry, 'S2', { plan: 1 });
}

/** The same gate, once its session is dead. */
export const gateOfADeadSession = (registry, options) => gateAsked(registry, { ...options, session: { process: dead() } });

/** The human has answered, and jorch has not judged the answer yet. */
export function gateAnswered(registry) {
  liveRun(registry);
  addGate(registry, 'S2', { plan: 1, answer: 'Whip', tool_use: 'call-1', decided_at: T + 10 });
}

/** A decided gate beside a dialog of the harness: the session waits, and no gate does. */
export function gateDecided(registry) {
  liveRun(registry, { session: { dialog: '{"tool":"Bash","since":1}' } });
  addGate(registry, 'S2', { plan: 1, state: 'decided', answer: 'Whip', decided_at: T + 10 });
}

// The causes of a stuck session, S2.

export function startFailed(registry, options) {
  liveRun(registry, { ...options, session: { state: 'launched', holder: dead(), deadline: FAR, process: null }, run: { task: 'todo' } });
}

/** `over`: its run was closed early, which withdrew the go, and the session was reopened since. */
export function interrupted(registry, { gone, noGo = false, gate = false, over = false } = {}) {
  liveRun(registry, { gone, session: { process: dead() }, plan: noGo || over ? { state: 'no go' } : {}, run: { live: over ? 0 : 1 } });
  if (gate) addGate(registry, 'S2', { plan: 1 });
}

export function decisionToApply(registry, options) {
  liveRun(registry, { ...options, run: { task: 'failed', failures: 2 } });
  addGate(registry, 'S2', { plan: 1, ...DECIDED });
}

export function failedTwice(registry, options) {
  liveRun(registry, { ...options, run: { task: 'failed', failures: 2 } });
  addGate(registry, 'S2', { plan: 1, ...CHOSEN });
  // And the human has refused to close it, which set its report aside: neither gate is about the failure.
  addReport(registry, 'S2', 'blocked', undefined, { stale: 1 });
  addGate(registry, 'S2', {
    plan: 1, ...CLOSURE, answer: 'Keep it open', decided_at: T + 60,
  });
}

export function reportBlocked(registry, options) {
  liveRun(registry, { ...options, session: { state: 'reported' } });
  addGate(registry, 'S2', { plan: 1, ...CHOSEN });
  addReport(registry, 'S2', 'blocked');
}

export function reportQuestion(registry, options) {
  liveRun(registry, { ...options, session: { state: 'reported' } });
  addReport(registry, 'S2', 'question', 'which of the two rows first?');
}

// Ordinary work, which leaves nothing stuck.

export function goGiven(registry) {
  liveRun(registry, { session: { state: 'launched', holder: alive(), deadline: FAR, process: null }, run: { task: 'todo' } });
  const go = {
    type: 'go', revision: 'a1b2c3', subject: '', state: 'decided', answer: 'Give the go', decision: 'go', executed: 0, decided_at: T,
  };
  addGate(registry, 'S1', { plan: 1, ...go });
}

export function firstFailure(registry) {
  liveRun(registry, { run: { task: 'failed', failures: 1 } });
}

export function integrationRefused(registry) {
  liveRun(registry, { run: { task: 'done' } });
  addIntegration(registry, 'S2', 'refused', { evidence: '{"code":"not-green","reason":"made up"}' });
}

/** The human has agreed to the closure, which is not carried out yet. */
export function reportToRead(registry) {
  liveRun(registry, { session: { state: 'reported' }, plan: { state: 'done' }, run: { task: 'done' } });
  addReport(registry, 'S2', 'done', 'none');
  addGate(registry, 'S2', {
    plan: 1, ...CLOSURE, answer: 'Close it (Recommended)', decision: 'close', decided_at: T + 60,
  });
}

/** As jorch has it done: the question is asked, then the session reports blocked, and its gate is still asked. */
export function gateAfterSecondFailure(registry) {
  liveRun(registry, { session: { state: 'reported' }, run: { task: 'failed', failures: 2 } });
  addGate(registry, 'S2', { plan: 1, ...FAILURE });
  addReport(registry, 'S2', 'blocked');
}

/** A closed run (S2), a living orchestrator (S1) with mail to read, and a live run (S3) that asks a question. */
export function orchard(registry) {
  // Its harness has not said what it does.
  orchestrator(registry, { turn: null, turn_at: null, background: null });
  addPlan(registry, 1, 'mulching', { state: 'done' });
  addSession(registry, 'S2', { name: 'MULCH', state: 'reported', harness_id: 'h2' });
  addRun(registry, 'S2', 1, { task: 'done' });
  addEvent(registry, T + 100, 'S1', 'launch', 'S2');
  // Landed twice, then a third merge was refused.
  addIntegration(registry, 'S2', 'integrated', { expected: 'a0', merge: 'b0' });
  addIntegration(registry, 'S2', 'integrated', { expected: 'b0', merge: 'b1' });
  addIntegration(registry, 'S2', 'refused', { expected: 'b1', merge: 'b2' });
  addReport(registry, 'S2', 'done', 'the far row is left');
  close(registry, 'S2', T + 900);
  addPlan(registry, 2, 'pruning', { revision: 'd4e5f6', attempts: 2 });
  addSession(registry, 'S3', { name: 'PRUNE', turn: 1, interactive: 1, background: '["a","b"]' });
  addRun(registry, 'S3', 2, { failures: 1 });
  addIntegration(registry, 'S3', 'refused');
  addEvent(registry, T + 150, 'S3', 'UserPromptSubmit');
  addEvent(registry, T + 200, 'S3', 'UserPromptSubmit');
  addEvent(registry, T + 300, 'S3', 'task-check');
  addEvent(registry, T + 400, 'S3', 'listen');
  addEvent(registry, T + 500, 'S3', 'deliver');
  addGate(registry, 'S3', { plan: 2, asked_at: T + 600 });
  const notice = { recipient: 'S0', kind: 'report', object: 'S2', text: 'made up', at: T };
  registry.insert('notice', notice);
  registry.insert('notice', { ...notice, object: 'S3' });
  registry.insert('notice', { ...notice, handled: 1 });
  registry.insert('notice', { ...notice, recipient: 'S3' });
}

/** Seven closed sessions, closed in another order than their addresses, one of them before the registry kept the time, and an orchestrator closed last. */
export function closures(registry) {
  orchestrator(registry, { name: 'MAIN' });
  close(registry, 'S1', T + 99_000);
  const times = { S2: 300, S3: 600, S4: 100, S5: 500, S6: 200, S7: 400 };
  for (const [address, at] of Object.entries(times)) {
    addSession(registry, address, { type: 'talk' });
    close(registry, address, T + at);
  }
  // As an older jorch left it: closed, without a time.
  addSession(registry, 'S8', { type: 'talk', state: 'closed', process: null });
}

/** Two closures with their time, a talk and a framing, and one without, older, whose address is the highest. */
export function oldClosure(registry) {
  repository(registry);
  for (const [address, type, act, at] of [['S1', 'talk', 'talk', 20], ['S2', 'framing', 'frame', 10]]) {
    addSession(registry, address, { type, harness_id: `h-${address}` });
    addEvent(registry, T, 'human', act, address);
    close(registry, address, T + at);
  }
  addSession(registry, 'S3', { type: 'talk', state: 'closed', process: null, harness_id: 'h-S3' });
}

/** A closed talk (S1) whose done report has `fields` as its text. */
export function closedWithReport(registry, fields) {
  repository(registry);
  addSession(registry, 'S1', { type: 'talk', state: 'reported', harness_id: 'h1' });
  addReport(registry, 'S1', 'done', 'made up', { fields });
  close(registry, 'S1', T);
}

/** Plans in every order but the one shown: two with a live run, one done after two runs, one queued without any. */
export function severalPlans(registry) {
  repository(registry);
  addPlan(registry, 1, 'weeding', { state: 'queued', attempts: 0 });
  addPlan(registry, 2, 'sowing');
  addPlan(registry, 3, 'mulching', { state: 'done', attempts: 2 });
  addPlan(registry, 4, 'grafting');
  for (const [address, plan, live] of [['S1', 3, 0], ['S2', 3, 0], ['S3', 2, 1], ['S4', 4, 1]]) {
    addSession(registry, address);
    addRun(registry, address, plan, { live, task: live ? 'running' : 'done' });
    if (!live) {
      addReport(registry, address, address === 'S1' ? 'blocked' : 'done', 'none');
      close(registry, address, T);
    }
  }
}

/**
 * A closed run (S2) that went through every step: its go, its launch, a red check then a green one, a question, a refused
 * integration then a landed one, a report sent back then the one that counts, and its closure. No two gaps between steps are
 * the same: 2 min from the go to the launch, then 1 min more at each step.
 */
export function fullRun(registry) {
  const at = (step) => T + (step * (step + 3)) / 2 * 60_000; // 0, 2, 5, 9, 14, 20, 27, 35 and 44 min
  orchestrator(registry);
  addPlan(registry, 1, 'pruning', { state: 'done' });
  addSession(registry, 'S2', { name: 'PRUNE', state: 'reported', attempt: 2, interactive: 1 });
  addRun(registry, 'S2', 1, { task: 'done', failures: 1 });
  registry.exec(`UPDATE task SET start_commit = 'a0', checked_commit = 'c3', ended_at = ${at(2)},
    results = '{"c2":{"green":false,"why":"the far row is not cut"},"c3":{"green":true}}'; UPDATE worktree SET state = 'removed'`);
  addGate(registry, 'S1', {
    plan: 1, type: 'go', revision: 'a1b2c3', subject: '', question: 'Go for pruning?', state: 'decided', answer: 'Give the go',
    decision: 'go', executed: 0, decided_at: at(0),
  });
  addEvent(registry, at(1), 'S1', 'launch', 'S2');
  addGate(registry, 'S2', { plan: 1, ...CHOSEN, note: 'the short one', decided_at: at(3) });
  addIntegration(registry, 'S2', 'refused', { evidence: '{"code":"not-green","reason":"one test is red"}', at: at(4) });
  addIntegration(registry, 'S2', 'integrated', {
    expected: 'a0', merge: 'b0', at: at(5),
    evidence: '{"review":{"file":"/made/up/review.md","verdict":"Verdict: no finding"},"tests":{"files":["shears.test.mjs"],"ran":3}}',
  });
  addReport(registry, 'S2', 'blocked', 'the shears are blunt', { stale: 1, precheck: 'ANOMALY', anomalies: '["verdict: blocked"]', at: at(6) });
  const fields = { Verdict: 'done', 'Open points': 'the far row is left', Tests: 'three of them' };
  addReport(registry, 'S2', 'done', '', {
    version: 2, acknowledged: 1, precheck: 'ANOMALY', fields: JSON.stringify(fields), detail: 'D1: every tree is pruned.',
    anomalies: '["open points: the far row is left"]', at: at(7),
  });
  addEvent(registry, at(7), 'S2', 'report', 'S2');
  close(registry, 'S2', at(8));
}

// Handovers, of schema 5: a new session relieves another one.

/** `incoming` is there to relieve `outgoing`, since `T`, and the deadline is far. */
export const addHandover = ({ insert }, outgoing, incoming, row = {}) =>
  insert('handover', { outgoing, outgoing_attempt: 0, incoming, note: 'The far row first.', deadline: FAR, at: T, ...row });

/** The transfer, as jorch makes it: the job and what waits for its holder. The former session of a run is closed at `at`. */
export function transfer(registry, outgoing, incoming, at = T + 20) {
  const moved = ['run.session', 'worktree.session', 'integration.session', 'request.sender', 'request.addressee'].map((name) => name.split('.'));
  registry.exec(`
    UPDATE gate SET state = 'lapsed' WHERE session = '${outgoing}' AND state = 'asked';
    UPDATE notice SET handled = 1 WHERE recipient = '${outgoing}'
        AND kind IN ('context', 'gate-unanswered', 'closure-needed', 'instruction', 'instruction-again')
      OR kind IN ('turn-failed', 'handover-failed') AND object = '${outgoing}';
    UPDATE notice SET recipient = '${incoming}' WHERE recipient = '${outgoing}' AND handled = 0;
    ${moved.map(([table, column]) => `UPDATE ${table} SET ${column} = '${incoming}' WHERE ${column} = '${outgoing}'`).join(';')};
    UPDATE session SET state = 'relieved' WHERE address = '${outgoing}';
    UPDATE lease SET state = 'relieved' WHERE session = '${outgoing}';
    INSERT INTO lease (session) SELECT address FROM session WHERE address = '${incoming}' AND type = 'orchestrator';
    UPDATE handover SET state = 'transferred', ended_at = ${at} WHERE incoming = '${incoming}'`);
  registry.exec(`UPDATE session SET state = 'closed', closed_at = ${at} WHERE address = '${outgoing}' AND type = 'run'`);
}

/** S2 is there to relieve the orchestrator S1, which is dead with `gone`; `incoming` and `handover` are other values of the rows. */
export function mainHandingOver(registry, { gone, incoming, handover } = {}) {
  orchestrator(registry, { gone });
  addSession(registry, 'S2', { name: 'MAIN', type: 'orchestrator', ...incoming });
  addHandover(registry, 'S1', 'S2', handover);
  registry.exec("UPDATE lease SET state = 'handing-over'");
}

/** S2 is the orchestrator now, and S1, relieved, is still open. */
export function mainRelieved(registry) {
  mainHandingOver(registry);
  transfer(registry, 'S1', 'S2');
}

/** S3 is there to relieve S2, the run of `pruning`; `session` and `run` are those of S2. */
export function runHandingOver(registry, { gone, session, run, incoming, handover } = {}) {
  liveRun(registry, { gone, session, run });
  addSession(registry, 'S3', { name: 'RUN-S2', ...incoming });
  addHandover(registry, 'S2', 'S3', handover);
}

/** The run of `pruning` went from S2 to S3, then to S4, which has it: each of them has left a gate, and the first two a report. */
export function runRelieved(registry) {
  runHandingOver(registry, { run: { task: 'done', failures: 1 } });
  addGo(registry, 1, T, { revision: 'a1b2c3', question: 'Go for pruning?' });
  addEvent(registry, T + 5, 'S1', 'launch', 'S2');
  addGate(registry, 'S2', { plan: 1, ...CHOSEN });
  addReport(registry, 'S2', 'blocked', 'the shears are blunt', { stale: 1, at: T + 12 });
  addReport(registry, 'S2', 'question', 'which row first?', { stale: 1, version: 2, at: T + 14 });
  addIntegration(registry, 'S2', 'integrated', { expected: 'a0', merge: 'b0', at: T + 13 });
  addEvent(registry, T + 15, 'S2', 'handover', 'S3');
  addEvent(registry, T + 20, 'S3', 'takeover', 'S2');
  transfer(registry, 'S2', 'S3', T + 20);
  addGate(registry, 'S3', { plan: 1, ...CHOSEN, subject: 'row', question: 'Which row first?', decided_at: T + 25 });
  addReport(registry, 'S3', 'blocked', 'the ladder is short', { stale: 1, at: T + 30 });
  addSession(registry, 'S4', { name: 'RUN-S2' });
  addHandover(registry, 'S3', 'S4', { at: T + 35 });
  addEvent(registry, T + 35, 'S3', 'handover', 'S4');
  transfer(registry, 'S3', 'S4', T + 40);
  addGate(registry, 'S4', { plan: 1, subject: 'shed', question: 'Which shed?', asked_at: T + 50 });
}

/** Neither S3 nor S4 could relieve S2, which goes on: jorch has told the human the second time. */
export function handoverGivenUp(registry) {
  runHandingOver(registry);
  addSession(registry, 'S4', { name: 'RUN-S2' });
  registry.exec("UPDATE handover SET state = 'given-up', reason = 'S3 has not started, or no longer runs'");
  addHandover(registry, 'S2', 'S4', { state: 'given-up', reason: 'S4 has not taken over in time' });
  for (const [address, at] of [['S3', 10], ['S4', 20]]) {
    close(registry, address, T + at);
    addNotice(registry, 'S2', 'handover-failed', 'S2', { at: T + at });
  }
  addNotice(registry, 'H', 'handover-failed', 'S2', { id: 7, at: T + 20 });
}

/**
 * A git repository of a test, on the branch `dev`, with an author and a configuration of its own: nothing of that of the machine
 * counts. `plan` commits the file of a plan and gives its revision; `idea` and `write` leave the commit to `commit`.
 */
export function makeRepo(t, name = '') {
  const dir = join(temporary(t), name); // `name`: of its folder, when a test needs one
  if (name) mkdirSync(dir);
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
    HOME: dir, XDG_CONFIG_HOME: dir, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'Made Up', GIT_AUTHOR_EMAIL: 'made.up', GIT_COMMITTER_NAME: 'Made Up', GIT_COMMITTER_EMAIL: 'made.up',
  };
  const run = (args, more) => execFileSync('git', ['-C', dir, ...args], { env: { ...env, ...more }, encoding: 'utf8' }).trim();
  const git = (...args) => run(args);
  git('init', '--quiet', '--initial-branch=dev', '--template=');
  // `at`: the time of the commit, in seconds, when a test needs it.
  const commit = (at) => {
    git('add', '--all');
    run(['commit', '--quiet', '--allow-empty', '--message=made up'], at && { GIT_COMMITTER_DATE: `@${at} +0000` });
  };
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const plan = (name, requires = '', text = `---\nstatus: ready\nrequires: ${requires}\n---\n\n# ${name}\n`) => {
    const path = `docs/plans/${name}.md`;
    write(path, text);
    commit();
    return git('rev-parse', `dev:${path}`);
  };
  // The file of an idea, in the form that `jorch idea` writes, not committed; `body` follows its five lines.
  const idea = (name, { title = name, source = 'human', state = 'open', body = '' } = {}) =>
    write(`docs/ideas/${name}.md`, `---\ntitle: ${title}\nsource: ${source}\nstate: ${state}\n---\n${body}`);
  return { dir, git, commit, write, plan, idea };
}

/**
 * Gives the repository at `from` the folder of `repo`, a repository of `makeRepo` with a commit, in every table that names it, as
 * `follow` in src/repo.mjs of jorch does. From schema 6, its row has a `label` and its first commit as `root` too.
 */
export function follow({ exec, file }, repo, { from = REPO, label = 'orchard' } = {}) {
  const db = new DatabaseSync(file, { readOnly: true });
  const { schema } = db.prepare('SELECT schema FROM meta').get();
  db.close();
  const text = (value) => `'${value.replaceAll("'", "''")}'`;
  const [was, is] = [text(from), text(repo.dir)];
  const moved = ['plan', 'session', ...(schema >= 3 ? ['request'] : []), ...(schema >= 6 ? ['gate'] : [])];
  exec([
    `UPDATE repo SET path = ${is} WHERE path = ${was}`,
    ...moved.map((table) => `UPDATE ${table} SET repo = ${is} WHERE repo = ${was}`),
    ...(schema >= 3 ? [`UPDATE instruction SET targets = ${text(JSON.stringify([repo.dir]))}
      WHERE scope = 'repo' AND targets = ${text(JSON.stringify([from]))}`] : []),
    ...(schema >= 6 ? [`UPDATE repo SET label = ${text(label)},
      root = ${text(repo.git('rev-list', '--first-parent', '--max-parents=0', 'refs/heads/dev'))} WHERE path = ${is}`] : []),
  ].join(';\n'));
}

/** A go given at `at` for the plan `plan`, by the orchestrator. */
export function addGo(registry, plan, at, row = {}) {
  addGate(registry, 'S1', {
    plan, type: 'go', subject: '', state: 'decided', answer: 'Give the go', decision: 'go', executed: 0, decided_at: at, ...row,
  });
}

/** A plan of the queue, in the repository `repo`, on its branch `dev`, with its go given at `at`. */
export function addQueued(registry, id, name, { repo, revision, at = T + id, ...row }) {
  registry.exec(`INSERT OR IGNORE INTO repo (path, trunk) VALUES ('${repo}', 'dev')`);
  addPlan(registry, id, name, { repo, revision, state: 'queued', attempts: 0, ...row });
  addGo(registry, id, at);
}
