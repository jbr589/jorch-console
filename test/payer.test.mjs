// Who pays each session, the command that starts the orchestrator again without changing it, and the path of the key file, which
// never leaves the server.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { readOverview } from '../server/overview.mjs';
import { openRegistry } from '../server/registry.mjs';
import { readRun } from '../server/run.mjs';
import * as made from './support/registry.mjs';

const { KEY_FILE, REPO, T, dead } = made;
const SERVER = join(import.meta.dirname, '..', 'server', 'server.mjs');
const PLACE = '--api-key-file <the same key file>';
// The server may be reading when a test writes: the write waits for it.
const makeRegistry = (t, options) => made.makeRegistry(t, { timeout: 5000, ...options });
const quoted = KEY_FILE.replaceAll("'", "''");
/** A key pays the sessions of `where`, a condition of SQL, and them alone. */
const pay = ({ exec }, where = 'true') => exec(`UPDATE session SET key_file = iif(${where}, '${quoted}', NULL)`);

function reader(t, { dir }) {
  const open = openRegistry({ dir });
  t.after(() => open.close());
  return open;
}

function overview(t, registry) {
  const { status, value } = readOverview(reader(t, registry));
  assert.equal(status, 'ok');
  return value;
}

// A word of the path, or of a piece of it, also quoted or escaped, is enough to be found.
const absent = (text, message) => assert.doesNotMatch(text, /quince|medlar/i, message);

test('payer: of each session of the overview and of a run, a key or Claude Code, as the session began', (t) => {
  const registry = makeRegistry(t);
  made.orchard(registry); // S1 the orchestrator, S2 a closed run, S3 a live one
  made.addSession(registry, 'S4', { type: 'talk', process: dead() });
  made.addSession(registry, 'S5', { type: 'framing' });
  const payers = () => {
    const { running, stuck } = overview(t, registry);
    const runs = ['S2', 'S3'].map((address) => readRun(reader(t, registry), address).value);
    return Object.fromEntries([...running, ...stuck, ...runs].map((one) => [one.address, one.payer]));
  };
  assert.deepEqual(payers(), { S1: 'claude', S2: 'claude', S3: 'claude', S4: 'claude', S5: 'claude' });
  // The payer of a session is its own, whoever the orchestrator is.
  pay(registry, "address IN ('S2', 'S4')");
  assert.deepEqual(payers(), { S1: 'claude', S2: 'key', S3: 'claude', S4: 'key', S5: 'claude' });
  pay(registry, "address IN ('S1', 'S3')");
  assert.deepEqual(payers(), { S1: 'key', S2: 'claude', S3: 'key', S4: 'claude', S5: 'claude' });
  // As jorch takes it: an empty path is none.
  registry.exec("UPDATE session SET key_file = ''");
  assert.deepEqual(payers(), { S1: 'claude', S2: 'claude', S3: 'claude', S4: 'claude', S5: 'claude' });
});

test('payer: before schema 4, Claude Code pays every session', (t) => {
  for (const schema of [2, 3]) {
    const registry = makeRegistry(t, { schema });
    made.interrupted(registry, { gone: true });
    const { waiting: [orchestrator], stuck } = overview(t, registry);
    assert.deepEqual([orchestrator.keyed, stuck[0].payer], [null, 'claude'], `schema ${schema}`);
    assert.equal(orchestrator.command, `jorch start ${REPO} --permission-mode auto --replace`);
    assert.equal(readRun(reader(t, registry), 'S2').value.payer, 'claude');
  }
});

test('command: the one that starts the orchestrator again has a place for the key file when a key pays for the new sessions', (t) => {
  const registry = makeRegistry(t);
  made.orchestratorClosed(registry); // S1, then S2, the last one
  registry.exec("UPDATE session SET harness_id = 'made-up-' || address"); // both had started
  const entry = () => overview(t, registry).waiting[0];
  const expected = (keyed) => ({
    kind: 'orchestrator', former: 'S2', resume: null, keyed, command: `jorch start ${REPO} --permission-mode auto ${keyed ? `${PLACE} ` : ''}--replace`,
  });
  assert.deepEqual(entry(), expected(null));
  pay(registry, "address = 'S2'");
  assert.deepEqual(entry(), expected('S2'));
  // A key that paid only the one before is none of its own.
  pay(registry, "address = 'S1'");
  assert.deepEqual(entry(), expected(null));
  // As jorch takes it: S2 never started, so it has no say on who pays, with a key or without one.
  registry.exec("UPDATE session SET harness_id = NULL WHERE address = 'S2'");
  assert.deepEqual(entry(), expected('S1'));
  pay(registry, "address = 'S2'");
  assert.deepEqual(entry(), expected(null));
  // Unless there was no other.
  registry.exec("UPDATE session SET harness_id = NULL");
  assert.deepEqual(entry(), expected('S2'));
  // One whose lease is active counts, whatever became of it since.
  registry.exec("UPDATE session SET harness_id = 'made-up-' || address");
  made.addSession(registry, 'S3', { name: 'MAIN', type: 'orchestrator', process: dead() });
  registry.insert('lease', { session: 'S3' });
  assert.deepEqual(entry(), { ...expected(null), former: 'S3', resume: 'jorch resume S3' });
  // But not a start that was cut, whose lease stays active until jorch clears it, before the next start.
  registry.exec(`UPDATE session SET state = 'launched', holder = '${dead()}', deadline = 9000000000000, process = NULL WHERE address = 'S3'`);
  assert.deepEqual(entry(), { ...expected('S2'), former: 'S3' });
  pay(registry, "address = 'S3'");
  assert.deepEqual(entry(), { ...expected(null), former: 'S3' });
  registry.exec('UPDATE session SET harness_id = NULL');
  assert.deepEqual(entry(), { ...expected('S3'), former: 'S3' });
});

// Before schema 6, a new go is asked by an orchestrator of the repository of the plan alone.
test('command: the same for the one of a plan that waits for a new go, with the orchestrator alive', (t) => {
  const registry = makeRegistry(t, { schema: 5 });
  const repo = made.makeRepo(t);
  made.orchestrator(registry);
  made.addQueued(registry, 1, 'pruning', { repo: repo.dir, revision: repo.plan('pruning') });
  repo.plan('pruning', 'other');
  const entry = () => overview(t, registry).waiting.map((one) => [one.kind, one.keyed, one.command]);
  assert.deepEqual(entry(), [['plan', null, `jorch start ${repo.dir} --permission-mode auto --replace`]]);
  pay(registry);
  assert.deepEqual(entry(), [['plan', 'S1', `jorch start ${repo.dir} --permission-mode auto ${PLACE} --replace`]]);
});

test('command: the same in the entry of a run that needs a new go, and no key is named without a command', (t) => {
  const registry = makeRegistry(t, { schema: 5 });
  made.interrupted(registry, { noGo: true });
  pay(registry);
  const entry = () => overview(t, registry).waiting.map((one) => [one.kind, one.keyed, one.command]);
  assert.deepEqual(entry(), [['no-go', null, null]]);
  registry.exec(`UPDATE plan SET repo = '/made/up/pear'`);
  assert.deepEqual(entry(), [['no-go', 'S1', `jorch start /made/up/pear --permission-mode auto ${PLACE} --replace`]]);
});

const SITUATIONS = Object.keys(made).filter((name) => typeof made[name] === 'function' && !made.PARTS.includes(name));

test('path: in no overview and no run of any situation, with the orchestrator there or gone', (t) => {
  const process = dead();
  for (const name of SITUATIONS) {
    const registry = makeRegistry(t);
    made[name](registry, name === 'closedWithReport' ? '{"Open points":"the far row is left"}' : undefined);
    pay(registry);
    const open = reader(t, registry);
    for (const gone of [false, true]) {
      if (gone) registry.exec(`UPDATE session SET process = '${process}' WHERE type = 'orchestrator' AND state <> 'closed'`);
      const results = [readOverview(open), ...Array.from({ length: 9 }, (_, index) => readRun(open, `S${index + 1}`))];
      assert.deepEqual(results.map((one) => one.status), results.map(() => 'ok'), name);
      absent(JSON.stringify(results), `${name}, ${gone}`);
    }
  }
});

/** Waits for the server to have said something; a wait without an end would outlive the test. */
async function until(said, what) {
  for (let left = 200; !said(); left -= 1) {
    assert.ok(left, `the server has not said it in 20 seconds: ${what}`);
    await pause(100);
  }
}

// The server, with all that it answers and all that it writes.
async function serve(t, dir) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('JORCH_')));
  const child = spawn(process.execPath, [SERVER], { env: { ...env, PORT: '0', JORCH_STATE_DIR: dir, HOME: dir } });
  t.after(() => child.kill('SIGKILL'));
  let log = '';
  for (const output of [child.stdout, child.stderr]) output.on('data', (chunk) => { log += chunk; });
  while (!/console: http.*\n/.test(log)) await once(child.stdout, 'data');
  const url = log.match(/http:\S+(?=\/\n)/)[0];
  const end = async () => {
    const closed = once(child, 'close');
    child.kill();
    await closed;
    return log;
  };
  return { url, end };
}

test('path: in no message of the feed, no answer, no error and no line of the server, whatever becomes of the registry', { timeout: 60_000 }, async (t) => {
  const registry = makeRegistry(t);
  const [repo, orchard] = [made.makeRepo(t), made.makeRepo(t)];
  repo.commit();
  orchard.commit();
  made.orchard(registry);
  made.follow(registry, orchard);
  made.addSession(registry, 'S4', { type: 'talk', process: dead() });
  made.addQueued(registry, 7, 'grafting', { repo: repo.dir, revision: 'a1' });
  // jorch writes the path here too: the console reads the notices, and never their text.
  const text = `a turn of S3 ended on an error, paid by the key of ${KEY_FILE}`;
  for (const [recipient, kind, object] of [['H', 'turn-failed', 'S1'], ['S0', 'turn-failed', 'S3'], ['H', 'late', 'S3'], ['S0', 'slot-free', '7']]) {
    made.addNotice(registry, recipient, kind, object, { text });
  }
  made.addInstruction(registry, 1);
  made.addNotice(registry, 'S3', 'instruction', 'I1', { signalled: 1, text });
  made.addRequest(registry, 1, { sender: 'S3', deadline: T + 1 });
  made.addNotice(registry, 'H', 'request-overdue', 'Q1', { text });
  made.addNote(registry, 1, [2, 7], { author: 'S3' });
  // The note of a handover is what an agent wrote for the next one: the console never reads it.
  made.addSession(registry, 'S5', { state: 'closed', process: null });
  made.addHandover(registry, 'S3', 'S5', { state: 'given-up', reason: 'S5 has not taken over in time', note: text });
  made.addNotice(registry, 'H', 'handover-failed', 'S3', { text });
  made.addSession(registry, 'S6');
  made.addHandover(registry, 'S3', 'S6', { note: text });
  pay(registry);
  assert.match(readFileSync(registry.file, 'latin1'), /quince/, 'the registry has the path');
  const { waiting, requests, instructions, plans, running } = overview(t, registry);
  assert.deepEqual([...new Set(waiting.map((one) => one.kind))], ['gate', 'plan', 'request', 'unacknowledged', 'handover'], 'every kind of wait but two');
  assert.deepEqual([requests.length, instructions.length, plans[0].notes.count], [1, 1, 1]);
  assert.deepEqual(running.map((one) => one.handover?.role), [undefined, 'outgoing', 'incoming']);

  const server = await serve(t, registry.dir);
  const feed = await fetch(`${server.url}/api/overview`);
  let messages = '';
  const reading = (async () => {
    for await (const chunk of feed.body.pipeThrough(new TextDecoderStream())) messages += chunk;
  })().catch(() => {}); // the server is stopped before its feed ends
  const answers = [];
  const ask = async (status) => {
    const seen = messages.split('\n\n').length - 1;
    for (const path of ['/api/runs/S2', '/api/runs/S3', '/api/runs/S1', '/api/runs/S99', '/api/runs/x', '/api/other', '/sessions']) {
      const response = await fetch(server.url + path);
      answers.push(JSON.stringify([...response.headers]), await response.text());
    }
    // A whole message that came after those already there, in the status that the change gives.
    const whole = () => messages.split('\n\n').slice(seen, -1).some((one) => one.includes(`"status":"${status}"`));
    await until(whole, status);
  };
  await ask('live');
  // The orchestrator goes: its command has the place of the path.
  registry.exec(`UPDATE session SET process = '${dead()}' WHERE address = 'S1'`);
  await until(() => messages.includes(PLACE), 'the command');
  registry.exec('UPDATE meta SET schema = 11');
  await ask('other-schema');
  registry.exec("UPDATE meta SET schema = 10; UPDATE session SET process = 'not json'");
  await ask('unreadable');
  registry.exec('UPDATE session SET process = NULL; ALTER TABLE session RENAME COLUMN key_file TO other');
  await ask('other-schema');
  writeFileSync(registry.file, `not a database, ${KEY_FILE} `.repeat(100));
  await ask('unreadable');
  const log = await server.end();
  await reading;
  assert.match(log, /the registry cannot be read/);
  assert.ok(answers.some((one) => one.includes('"payer":"key"')) && messages.includes('"payer":"key"'), 'the payer is told');
  for (const said of [messages, log, ...answers]) absent(said);
});
