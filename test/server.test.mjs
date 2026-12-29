// The server of the console, run as a command on made registries and on a made built site.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import {
  chmodSync, closeSync, cpSync, existsSync, linkSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, renameSync,
  rmSync, symlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { request } from 'node:http';
import { connect as socket, createServer } from 'node:net';
import { dirname, join } from 'node:path';
import { describe, test as one } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import lock from '../content/registry.lock.json' with { type: 'json' };
import * as made from './support/registry.mjs';

// The tests of this file run side by side: nearly all their time is waiting. Those at the top of a file would run one after the
// other, so `test` only lists them, and the group at the end of the file starts them. Each one makes its own registry, server
// and folders, and changes nothing that another one reads.
const cases = [];
const test = (...args) => cases.push(args);

const { alive, identity, temporary } = made;
const ROOT = join(import.meta.dirname, '..');
const SERVER = join(ROOT, 'server', 'server.mjs');
const PREVIEW = join(ROOT, 'scripts', 'serve.mjs');
const SITE = { 'index.html': 'home', 'index.csr.html': 'shell', 'main.js': 'code' };
// Never the real registry: what jorch told this very session is taken away.
const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('JORCH_')));
// A test that waits for a message that never comes ends here.
const limit = { timeout: 60_000 };
// The server may be reading when a test writes: the write waits for it, as those of jorch do.
const makeRegistry = (t, options) => made.makeRegistry(t, { timeout: 5000, ...options });

/** A process of the server, in a folder that holds `site` as its built site. */
async function launch(t, { dir = temporary(t), site = SITE, script = SERVER, preload, port = '0', own = {} } = {}) {
  const cwd = temporary(t);
  for (const [name, content] of Object.entries(site)) {
    mkdirSync(dirname(join(cwd, 'dist/browser', name)), { recursive: true });
    writeFileSync(join(cwd, 'dist/browser', name), content);
  }
  const hook = preload ? ['--import', `data:text/javascript,${encodeURIComponent(preload)}`] : [];
  const child = spawn(process.execPath, [...hook, script], { cwd, env: { ...env, PORT: port, JORCH_STATE_DIR: dir, ...own } });
  t.after(() => child.kill('SIGKILL'));
  const output = { out: '', err: '' };
  child.stdout.on('data', (chunk) => { output.out += chunk; });
  child.stderr.on('data', (chunk) => { output.err += chunk; });
  const closed = once(child, 'close');
  const until = async (stream, pattern) => {
    while (!pattern.test(output[stream])) {
      // A server ended, by itself or by a test out of time, writes nothing more: the loop must not outlive it.
      assert.equal(child.exitCode ?? child.signalCode, null, output.err);
      await Promise.race([once(child[`std${stream}`], 'data'), closed]);
    }
    return output[stream].match(pattern);
  };
  const [, address, bound] = await until('out', /^\w+: http:\/\/([\d.]+):(\d+)\/\n/);
  // All that was written is there once the process is closed.
  const end = async () => {
    child.kill();
    await closed;
    return output;
  };
  return { cwd, child, output, until, end, closed, address, port: Number(bound), site: join(cwd, 'dist/browser') };
}

/** One request, sent as written; a stream is not waited for. */
function ask({ port }, path, { method = 'GET', headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    request({ host: '127.0.0.1', port, path, method, headers, agent: false }, (response) => {
      const done = (body) => resolve({ status: response.statusCode, headers: response.headers, body });
      if (response.headers['content-type'] === 'text/event-stream') {
        done();
        response.destroy();
        return;
      }
      let body = '';
      response.on('data', (chunk) => { body += chunk; }).on('end', () => done(body));
    }).on('error', reject).end();
  });
}

/** A client of the overview: `next` gives the first message not yet read that satisfies `wanted`. */
async function connect(t, { port }, query = '') {
  const call = request({ host: '127.0.0.1', port, path: `/api/overview${query}`, agent: false }).end();
  t.after(() => call.destroy());
  const [response] = await once(call, 'response');
  assert.equal(response.statusCode, 200);
  response.on('error', () => {}); // the server is killed at the end of a test
  const messages = [];
  let text = '';
  let wake = () => {};
  response.setEncoding('utf8').on('data', (chunk) => {
    // A message holds no newline: a long one, which comes in many chunks, is cut only once its end is there.
    if (!chunk.includes('\n')) {
      text += chunk;
      return;
    }
    const parts = (text + chunk).split('\n\n');
    text = parts.pop();
    messages.push(...parts.map((part) => JSON.parse(part.replace(/^data: /, ''))));
    wake();
  });
  let seen = 0;
  const next = async (wanted = () => true) => {
    for (;;) {
      while (seen < messages.length) {
        const message = messages[seen++];
        if (wanted(message)) return message;
      }
      await new Promise((resolve) => { wake = resolve; });
    }
  };
  return { next, messages, leave: () => call.destroy(), stop: () => response.pause(), resume: () => response.resume() };
}

const status = (wanted) => (message) => message.status === wanted;
/** A message without its time, which is that of its writing: what it says. */
const said = ({ now, ...message }) => message;
const names = (message) => message.overview.running.map((one) => one.name);

test('writer and trial: neither `gate.writer`, `task.writer`, `gate.trial` nor a row of `trial` is in any message of the feed, any answer or any line of the server', limit, async (t) => {
  const registry = makeRegistry(t);
  made.orchard(registry);
  // A go of the live run and one of the closed one: the page of each shows it.
  for (const plan of [1, 2]) made.addGo(registry, plan, made.T, { revision: 'a1b2c3' });
  made.addEvent(registry, made.T + 100, 'S1', 'launch', 'S3'); // a go is told only before the launch of its run
  registry.insert('transcript', { session: 'S2', harness_id: 'h2', path: '/made/up/transcript' });
  const repo = made.makeRepo(t);
  repo.idea('pears');
  repo.commit();
  made.follow(registry, repo);
  const server = await launch(t, { dir: registry.dir });
  const client = await connect(t, server);
  const paths = ['/api/runs/S1', '/api/runs/S2', '/api/runs/S3', '/api/costs', '/api/ideas'];
  const answers = async () => {
    const found = [];
    for (const path of paths) found.push(await ask(server, path));
    const [idea] = JSON.parse(found.at(-1).body).repos[0].ideas;
    found.push(await ask(server, `/api/ideas/${idea.revision}`));
    return found.map(({ status, body }) => ({ status, body }));
  };
  const before = { message: await client.next(status('live')), answers: await answers() };
  const [first, second, third, costs] = before.answers.map((one) => one.body);
  assert.deepEqual(before.answers.map((one) => one.status), [404, 200, 200, 200, 200, 200]);
  // There is something to say it of: a go on each run, a closed session with a cost to tell, a question that waits.
  assert.deepEqual([first, JSON.parse(second).go.type, JSON.parse(third).go.type], ['not found', 'go', 'go']);
  assert.deepEqual(JSON.parse(costs).sessions.map((one) => one.address), ['S2']);
  assert.deepEqual(before.message.overview.waiting.map((one) => one.gate), ['G1']);

  const text = 'Sloeberry: prune the damson before the frost.';
  const kept = JSON.stringify({ conversation: { id: 'ses_sloeberry', model: 'madeup-provider/sloeberry-9', try: 1, begun: true }, text });
  // The notice is in the same write: the message that counts it has read the values.
  const [what, tried, later] = ['what', 'tried', 'later'].map((column) => JSON.stringify({ [column]: `Greengage ${column}.` }));
  registry.exec(`BEGIN; UPDATE gate SET writer = 'madeup-provider/sloeberry-9#damson', trial = 'before'; UPDATE task SET writer = '${kept}';
    INSERT INTO trial (session, plan, head, what, state, at, tried_at, tried, later_at, later, merge, words)
      VALUES ('S3', 2, 'greengage0', '${what}', 'open', ${made.T}, ${made.T}, '${tried}', ${made.T}, '${later}', NULL, 'Greengage words.'),
        ('S2', 1, 'greengage1', '${what}', 'good', ${made.T}, ${made.T}, '${tried}', ${made.T}, '${later}', 'greengage2', 'Greengage words.');
    INSERT INTO notice (recipient, kind, object, text, at) VALUES ('S0', 'report', 'S2', 'made up', ${made.T}); COMMIT`);
  const inbox = (message) => message.overview.running.find((one) => one.address === 'S1').inbox;
  const after = await client.next((message) => inbox(message) === inbox(before.message) + 1);
  assert.deepEqual(await answers(), before.answers);
  // But for the inbox and the times of the read, the overview is the one of before.
  const same = ({ overview }) => JSON.stringify(overview).replace(/"inbox":\d+/, '');
  assert.equal(same(after), same(before.message));
  const log = await server.end();
  for (const said of [JSON.stringify(client.messages), JSON.stringify(before.answers), log.out, log.err]) {
    assert.doesNotMatch(said, /writer|sloeberry|damson|greengage|"trial"/i);
  }
});

/** A registry with a live run, its server, one client and its first message. */
async function served(t, options) {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  const server = await launch(t, { dir: registry.dir, ...options });
  const client = await connect(t, server);
  return { registry, server, client, first: await client.next() };
}

test('start: the loopback address only, and no word of a build when the site is there', limit, async (t) => {
  assert.equal(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts.start, 'exec node server/server.mjs');
  const server = await launch(t);
  assert.equal(server.address, '127.0.0.1');
  // Another address of the loopback: a server on every address would take the call.
  const call = socket(server.port, '127.0.0.2');
  t.after(() => call.destroy());
  await assert.rejects(once(call, 'connect'), { code: 'ECONNREFUSED' });
  assert.deepEqual(await ask(server, '/').then(({ status: code, body }) => [code, body]), [200, 'home']);
  assert.equal((await ask(server, '/main.js')).headers['content-type'], 'text/javascript; charset=utf-8');
  assert.equal((await ask(server, '/%2e%2e%2f%2e%2e%2fsecret')).status, 403);
  assert.doesNotMatch((await server.end()).out, /npm run build/);
});

test('start: without a built site, says to run the build', limit, async (t) => {
  const server = await launch(t, { site: {} });
  await server.until('out', /run `npm run build`/);
});

test('start: the port is 4174 without PORT', limit, async (t) => {
  // The port asked for is told, and a free one taken in its place.
  const preload = `import { Server } from 'node:net';
    const { listen } = Server.prototype;
    Server.prototype.listen = function (port, ...rest) { console.error('asked ' + port); return listen.call(this, 0, ...rest); };`;
  const cwd = temporary(t);
  const { PORT, ...rest } = env;
  const hook = `data:text/javascript,${encodeURIComponent(preload)}`;
  const child = spawn(process.execPath, ['--import', hook, SERVER], { cwd, env: { ...rest, JORCH_STATE_DIR: cwd } });
  t.after(() => child.kill('SIGKILL'));
  const [line] = await once(child.stderr, 'data');
  assert.equal(String(line), 'asked 4174\n');
});

test('start: a port that cannot be had is said in one line, with the way out when it is taken, and the status is 1', limit, async (t) => {
  const holder = createServer().listen(0, '127.0.0.1');
  t.after(() => holder.close());
  await once(holder, 'listening');
  const { port } = holder.address();
  for (const [script, name, command] of [[SERVER, 'console', 'npm start'], [PREVIEW, 'preview', 'npm run preview']]) {
    const start = (PORT) => {
      const cwd = temporary(t);
      const own = { ...env, PORT, JORCH_STATE_DIR: cwd };
      const child = spawnSync(process.execPath, [script], { cwd, env: own, encoding: 'utf8', timeout: 30_000 });
      return [child.status, child.stdout, child.stderr];
    };
    assert.deepEqual(start(String(port)), [1, '', `${name}: the port ${port} is already in use. Choose another one, as in: PORT=${port + 1} ${command}\n`]);
    const [status, out, err] = start('65536'); // no port at all: refused before anything listens
    assert.deepEqual([status, out], [1, '']);
    assert.match(err, new RegExp(`^${name}: .*65536.*\n$`));
  }
});

test('start: importing the modules starts no server', limit, (t) => {
  const code = [SERVER, PREVIEW].map((file) => `await import(${JSON.stringify(pathToFileURL(file))});`).join('');
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', code], {
    cwd: temporary(t), env: { ...env, PORT: '0' }, encoding: 'utf8', timeout: 30_000,
  });
  assert.deepEqual([child.status, child.stdout, child.stderr], [0, '', '']);
});

test('overview: a whole message at the connection, after a write, and every 5 seconds', limit, async (t) => {
  const { registry, client, first } = await served(t);
  assert.deepEqual(Object.keys(first), WHOLE);
  assert.deepEqual([first.status, first.schema, Object.keys(first.overview)], ['live', null, ['waiting', 'announced', 'instructions', 'requests', 'stuck', 'slots', 'quota', 'running', 'relieved', 'ahead', 'queue', 'closed', 'closedTotal', 'plans']]);
  assert.deepEqual(names(first), ['MAIN', 'RUN-S2']);
  registry.exec(`UPDATE session SET name = 'PRUNE' WHERE address = 'S2'`);
  let from = performance.now(); // not the wall clock, which may jump
  // A message that was due may come before the one of the write.
  const written = await client.next((message) => names(message)[1] === 'PRUNE');
  assert.ok(performance.now() - from < 2000, `after a write: ${performance.now() - from} ms`);
  assert.deepEqual(names(written), ['MAIN', 'PRUNE']);
  await client.next(); // the next one due may follow it closely
  from = performance.now();
  const again = [await client.next(), await client.next()];
  // Both waits together: one message late on a slow machine shortens one wait and lengthens the other.
  const wait = performance.now() - from;
  assert.ok(wait > 7000 && wait < 14_000, `two waits when nothing changes: ${wait} ms`);
  for (const message of again) {
    assert.deepEqual(message.overview, written.overview);
    assert.ok(message.readAt > written.readAt);
  }
});

test('overview: with a repository that is gone and a git that does not answer, the feed stays live', limit, async (t) => {
  const registry = makeRegistry(t, { schema: 5 });
  made.liveRun(registry);
  const repo = made.makeRepo(t);
  made.addQueued(registry, 2, 'sowing', { repo: repo.dir, revision: repo.plan('sowing') });
  made.addQueued(registry, 3, 'weeding', { repo: '/made/up/pear', revision: 'a1' });
  // Also enough repositories that do not answer to pass the silence of the page, were they waited for one after the other.
  for (const id of [4, 5, 6, 7, 8]) made.addQueued(registry, id, `hung-${id}`, { repo: `/made/up/hung-${id}`, revision: 'a1' });
  // A git that never answers for those and the first one, and is that of the machine for the others.
  const bin = temporary(t);
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase "$2" in '${repo.dir}'|/made/up/hung-*) exec sleep 30;; esac\nPATH='${env.PATH}' exec git "$@"\n`);
  chmodSync(join(bin, 'git'), 0o755);
  const own = { PATH: `${bin}:${env.PATH}`, HOME: bin, XDG_CONFIG_HOME: bin };
  const server = await launch(t, { dir: registry.dir, own });
  const asked = performance.now();
  const client = await connect(t, server);
  const first = await client.next();
  assert.ok(performance.now() - asked < 10_000, `the first message: ${performance.now() - asked} ms`);
  assert.deepEqual([first.status, first.overview.queue.map((one) => [one.name, one.wait])],
    ['live', ['sowing', 'weeding', 'hung-4', 'hung-5', 'hung-6', 'hung-7', 'hung-8'].map((name) => [name, 'unreadable'])]);
  assert.match(first.overview.queue[0].problem, /did not answer within 3 s/);
  assert.match(first.overview.queue[1].problem, /no repository that it can read at \/made\/up\/pear/);
  assert.deepEqual(names(first), ['MAIN', 'RUN-S2']);
  registry.exec(`UPDATE session SET name = 'PRUNE' WHERE address = 'S2'`);
  const from = performance.now();
  assert.equal((await client.next((message) => names(message)[1] === 'PRUNE')).status, 'live');
  // Not called again, so no more waiting for it.
  assert.ok(performance.now() - from < 2500, `${performance.now() - from} ms`);
});

test('overview: with a thread that gives no answer, the feed stays live, and only the plans that wait are unreadable', limit, async (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  const repo = made.makeRepo(t);
  made.addQueued(registry, 2, 'sowing', { repo: repo.dir, revision: repo.plan('sowing') });
  // What the server sends to its thread is lost, as with a git that SIGKILL cannot end.
  const preload = `import { MessagePort } from 'node:worker_threads'; MessagePort.prototype.postMessage = () => {};`;
  const client = await connect(t, await launch(t, { dir: registry.dir, preload }));
  const first = await client.next();
  assert.deepEqual([first.status, first.overview.queue.map((one) => one.wait), names(first)], ['live', ['unreadable'], ['MAIN', 'RUN-S2']]);
  registry.exec(`UPDATE session SET name = 'PRUNE' WHERE address = 'S2'`);
  assert.equal((await client.next((message) => names(message)[1] === 'PRUNE')).status, 'live');
});

test('overview: the thread that runs git needs no file of the server, which may have changed since its start', limit, async (t) => {
  const copy = temporary(t);
  for (const name of ['server', 'scripts', 'content']) cpSync(join(ROOT, name), join(copy, name), { recursive: true });
  const registry = makeRegistry(t);
  made.liveRun(registry);
  const server = await launch(t, { dir: registry.dir, script: join(copy, 'server', 'server.mjs') });
  rmSync(join(copy, 'server', 'queue.mjs'));
  const repo = made.makeRepo(t);
  made.addQueued(registry, 2, 'sowing', { repo: repo.dir, revision: repo.plan('sowing') });
  const first = await (await connect(t, server)).next();
  assert.deepEqual([first.status, first.overview.queue.map((one) => one.wait)], ['live', [null]]);
});

test('overview: the death of a process of a session is told within 6 seconds', limit, async (t) => {
  const registry = makeRegistry(t);
  const child = spawn('cat', { stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => child.kill());
  await once(child, 'spawn');
  made.liveRun(registry, { session: { process: identity(child.pid, readFileSync(`/proc/${child.pid}/stat`, 'utf8')) } });
  const client = await connect(t, await launch(t, { dir: registry.dir }));
  assert.deepEqual((await client.next()).overview.stuck, []);
  child.kill();
  await once(child, 'exit');
  const from = performance.now();
  const message = await client.next((one) => one.overview.stuck.length);
  assert.ok(performance.now() - from < 6000, `after a death: ${performance.now() - from} ms`);
  assert.equal(message.overview.stuck[0].cause, 'interrupted');
});

test('overview: a second client gets a message, and the first one the change that its read has seen', limit, async (t) => {
  const { registry, server, client } = await served(t);
  registry.exec(`UPDATE session SET name = 'PRUNE' WHERE address = 'S2'`);
  const second = await connect(t, server);
  assert.deepEqual(names(await second.next()), ['MAIN', 'PRUNE']);
  const from = performance.now();
  await client.next((message) => names(message)[1] === 'PRUNE');
  assert.ok(performance.now() - from < 2000);
});

/** Says on the standard error of the server that its loop has stopped. */
const STOPPED = `const clear = globalThis.clearInterval;
  globalThis.clearInterval = (timer) => { console.error('loop stopped'); clear(timer); };`;

const isOpen = ({ child }, file) => readdirSync(`/proc/${child.pid}/fd`).some((fd) => {
  try {
    return readlinkSync(`/proc/${child.pid}/fd/${fd}`) === file;
  } catch {
    return false; // closed since it was listed
  }
});

/** The server closes the file after it has stopped the loop: waited for, until the test is out of time. */
async function left(t, server, file) {
  await server.until('err', /loop stopped/);
  while (isOpen(server, file)) await pause(20, undefined, { signal: t.signal });
}

test('overview: the registry is left when the last client leaves, and read again for the next', limit, async (t) => {
  const registry = makeRegistry(t);
  const server = await launch(t, { dir: registry.dir, preload: STOPPED });
  const open = () => isOpen(server, registry.file);
  assert.ok(!open(), 'nothing is read before a client');
  const [one, two] = [await connect(t, server), await connect(t, server)];
  await two.next();
  assert.ok(open());
  one.leave();
  // The other one is still served.
  const before = two.messages.length;
  registry.exec(`INSERT INTO repo (path, trunk) VALUES ('/made/up/pear', 'dev')`);
  await two.next((message) => two.messages.indexOf(message) >= before);
  assert.doesNotMatch(server.output.err, /loop stopped/);
  two.leave();
  await left(t, server, registry.file);
  const three = await connect(t, server);
  assert.equal((await three.next()).status, 'live');
});

test('overview: a client that sends many requests without waiting frees all as it leaves', limit, async (t) => {
  const registry = makeRegistry(t);
  const server = await launch(t, { dir: registry.dir, preload: STOPPED });
  const call = socket(server.port, '127.0.0.1');
  t.after(() => call.destroy());
  // More than the 10 listeners of one event that Node takes without a warning.
  call.write(`GET /api/overview HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\n\r\n`.repeat(20));
  await once(call, 'data');
  call.destroy();
  await left(t, server, registry.file);
  assert.equal((await server.end()).err, 'loop stopped\n');
});

test('overview: a client that leaves while its request still waits behind another one frees all', limit, async (t) => {
  // The answer to `/` is never ended, so that the request that follows it waits for as long as the client is there.
  const preload = `${STOPPED}
    import { ServerResponse } from 'node:http';
    const { end } = ServerResponse.prototype;
    ServerResponse.prototype.end = function (...rest) { return this.req.url === '/' ? this : end.apply(this, rest); };`;
  const registry = makeRegistry(t);
  const server = await launch(t, { dir: registry.dir, preload });
  const call = socket(server.port, '127.0.0.1');
  t.after(() => call.destroy());
  call.write(['/', '/api/overview'].map((path) => `GET ${path} HTTP/1.1\r\nHost: 127.0.0.1:${server.port}\r\n\r\n`).join(''));
  // The registry is opened for the request of the overview: the server has it.
  while (!isOpen(server, registry.file)) await pause(20, undefined, { signal: t.signal });
  call.destroy();
  await left(t, server, registry.file);
});

test('overview: a client that does not read misses messages, and gets the present state once it reads', limit, async (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  // A message far larger than what the buffers of a connection take.
  registry.exec(`UPDATE session SET name = printf('%.*c', 8000000, 'x') WHERE address = 'S2'`);
  const server = await launch(t, { dir: registry.dir });
  const slow = await connect(t, server);
  slow.stop();
  const reader = await connect(t, server);
  const main = (name) => (message) => names(message)[0] === name;
  await reader.next(main('MAIN'));
  // Once the reader has a message, the server has had it for the other one too.
  for (const name of ['PRUNE', 'THIRD']) {
    registry.exec(`UPDATE session SET name = '${name}' WHERE name = '${name === 'PRUNE' ? 'MAIN' : 'PRUNE'}'`);
    await reader.next(main(name));
  }
  slow.resume();
  await slow.next(main('THIRD'));
  assert.ok(!slow.messages.some(main('PRUNE')), 'a message was kept for a client that had not taken the one before');
});

const WHOLE = ['site', 'status', 'readAt', 'schema', 'overview', 'now'];
const SHORT = ['site', 'status', 'readAt', 'schema', 'now']; // without the overview, which is that of the message before

test('changes: with nothing changed the messages after the first have no overview, a change has it whole once', limit, async (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  const server = await launch(t, { dir: registry.dir });
  const client = await connect(t, server, '?changes');
  const first = await client.next();
  assert.deepEqual([Object.keys(first), names(first)], [WHOLE, ['MAIN', 'RUN-S2']]);
  const due = await client.next();
  assert.deepEqual([Object.keys(due), due.site, due.status, due.schema], [SHORT, first.site, 'live', null]);
  assert.ok(due.readAt > first.readAt);
  registry.exec(`UPDATE session SET name = 'PRUNE' WHERE address = 'S2'`);
  const written = await client.next((message) => 'overview' in message);
  assert.deepEqual([Object.keys(written), names(written)], [WHOLE, ['MAIN', 'PRUNE']]);
  assert.deepEqual(Object.keys(await client.next()), SHORT);
  // Without `?changes`, every message is whole, also the next one, with nothing changed.
  const former = await connect(t, server);
  for (const message of [await former.next(), await former.next()]) assert.deepEqual([Object.keys(message), names(message)], [WHOLE, ['MAIN', 'PRUNE']]);
});

test('changes: a message whose status alone changes leaves out an overview that stays, and has null when it goes', limit, async (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  const client = await connect(t, await launch(t, { dir: registry.dir }), '?changes');
  await client.next();
  killWriter(registry.file);
  assert.deepEqual(Object.keys(await client.next(status('needs-recovery'))), SHORT);
  registry.exec(`INSERT INTO repo (path, trunk) VALUES ('/made/up/pear', 'dev')`);
  await client.next(status('live'));
  registry.exec('UPDATE meta SET schema = 1');
  const gone = await client.next(status('other-schema'));
  assert.deepEqual([Object.keys(gone), gone.overview], [WHOLE, null]);
  // `null` is a value as any other: not sent again either.
  assert.deepEqual(Object.keys(await client.next()), SHORT);
});

test('changes: a second client has the overview in its first message, whatever the first one has', limit, async (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  const server = await launch(t, { dir: registry.dir });
  const client = await connect(t, server, '?changes');
  const first = await client.next();
  const second = await (await connect(t, server, '?changes')).next();
  assert.deepEqual([Object.keys(second), second.overview], [WHOLE, first.overview]);
  // Sent at the same time as that one.
  assert.deepEqual(Object.keys(await client.next()), SHORT);
});

test('changes: a client that has missed a change because it was not reading has the present overview once it reads', limit, async (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  // A message far larger than what the buffers of a connection take.
  registry.exec(`UPDATE session SET name = printf('%.*c', 8000000, 'x') WHERE address = 'S2'`);
  const server = await launch(t, { dir: registry.dir });
  const slow = await connect(t, server, '?changes');
  slow.stop();
  const reader = await connect(t, server, '?changes');
  await reader.next();
  registry.exec(`UPDATE session SET name = 'THIRD' WHERE name = 'MAIN'`);
  await reader.next((message) => message.overview && names(message)[0] === 'THIRD');
  slow.resume();
  assert.equal(names(await slow.next())[0], 'MAIN'); // that of its connection
  const next = await slow.next();
  assert.deepEqual([Object.keys(next), next.overview && names(next)[0]], [WHOLE, 'THIRD']);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`stop: ${signal} ends the process at once, with a client connected`, limit, async (t) => {
    const { server } = await served(t);
    const from = performance.now();
    server.child.kill(signal);
    await server.closed;
    // The time of the stop alone: a slow start of the server is not counted.
    assert.ok(performance.now() - from < 10_000, `after ${signal}: ${performance.now() - from} ms`);
    assert.equal(server.child.signalCode, signal);
  });
}

test('outcomes: no registry and another schema keep the time of the last read, then live again', limit, async (t) => {
  const { registry, client, first } = await served(t);
  const saved = `${registry.file}.saved`;
  renameSync(registry.file, saved);
  const gone = await client.next(status('no-registry'));
  const { readAt } = client.messages[client.messages.indexOf(gone) - 1];
  assert.ok(readAt >= first.readAt);
  assert.deepEqual(said(gone), { site: null, status: 'no-registry', readAt, schema: null, overview: null, folder: registry.dir });
  renameSync(saved, registry.file);
  assert.deepEqual((await client.next(status('live'))).overview, first.overview);
  registry.exec('UPDATE meta SET schema = 1');
  const other = await client.next(status('other-schema'));
  const last = client.messages.slice(0, client.messages.indexOf(other)).findLast(status('live'));
  assert.deepEqual(said(other), { site: null, status: 'other-schema', readAt: last.readAt, schema: { found: 1, known: [2, 3, 4, 5, 6, 7, 8, 9, 10] }, overview: null });
  registry.exec(`UPDATE meta SET schema = ${lock.schema}`);
  const back = await client.next(status('live'));
  assert.deepEqual([back.schema, back.overview], [null, first.overview]);
});

/** A writer killed in the middle of its transaction: it leaves its journal. */
function killWriter(file) {
  const script = `
    const { DatabaseSync } = require('node:sqlite');
    const db = new DatabaseSync(process.argv[1], { timeout: 5000 });
    db.exec('PRAGMA cache_size = 1; BEGIN IMMEDIATE');
    const insert = db.prepare('INSERT INTO repo (path, trunk) VALUES (?, ?)');
    for (let i = 0; i < 2000; i += 1) insert.run(String(i).padEnd(500, 'x'), 'main');
    process.kill(process.pid, 'SIGKILL');`;
  assert.equal(spawnSync(process.execPath, ['-e', script, file], { timeout: 60_000 }).signal, 'SIGKILL');
  assert.ok(existsSync(`${file}-journal`));
}

test('outcomes: needs-recovery keeps the last overview and its time, until a write repairs the file', limit, async (t) => {
  const { registry, client, first } = await served(t);
  killWriter(registry.file);
  const message = await client.next(status('needs-recovery'));
  const last = client.messages[client.messages.indexOf(message) - 1];
  assert.deepEqual(said(message), said({ ...last, status: 'needs-recovery' }));
  assert.deepEqual([message.overview, message.readAt >= first.readAt], [first.overview, true]);
  registry.exec(`INSERT INTO repo (path, trunk) VALUES ('/made/up/pear', 'dev')`);
  assert.ok((await client.next(status('live'))).readAt > message.readAt);
});

/** Another connection that holds the file against every reader, until the call of what is returned. */
function lockOut(t, file) {
  const db = new DatabaseSync(file, { timeout: 5000 });
  t.after(() => db.close());
  db.exec('BEGIN EXCLUSIVE');
  return () => db.exec('ROLLBACK');
}

test('outcomes: a busy registry changes nothing', limit, async (t) => {
  const { registry, server, client, first } = await served(t);
  const release = lockOut(t, registry.file);
  const second = await connect(t, server);
  const busy = await second.next();
  assert.deepEqual([busy.status, names(busy), busy.overview], ['live', ['MAIN', 'RUN-S2'], first.overview]);
  // As it was, the time of the read included. A message that was due may have renewed that time before the lock, so `first` is
  // not the measure: the one already there is told the same as the newcomer, and the same again while the lock is held.
  await client.next((message) => isDeepStrictEqual(said(message), said(busy)));
  assert.deepEqual(said(await client.next()), said(busy));
  release();
  assert.ok((await second.next((message) => message.readAt > busy.readAt)).overview);
});

test('D2: the time of the server alone makes no message go out: locked, a change sends nothing between two beats', limit, async (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  const page = '<script src="main-ABCDEFGH.js" type="module"></script>';
  const server = await launch(t, { dir: registry.dir, site: { 'index.html': page } });
  const asked = Date.now();
  const client = await connect(t, server, '?changes');
  const first = await client.next();
  assert.ok(first.now >= asked && first.now <= Date.now(), `the time of the writing: ${first.now - asked} ms`);
  // While it is locked, the file is looked at every second, and each look is told that it is busy.
  const release = lockOut(t, registry.file);
  const from = performance.now();
  const next = await client.next();
  assert.ok(performance.now() - from > 3500, `the next message is that of the beat: ${performance.now() - from} ms`);
  assert.ok(next.now > first.now);
  // Released right after a beat: the good read is that of the next look, a second later, and it changes nothing but its time.
  // The next beat is 5 seconds after the last one, so only a message that the new `readAt` made go out comes well before it.
  // Measured by the times of the server: a slow receipt of the test does not count.
  release();
  const back = await client.next((message) => message.readAt > next.readAt);
  assert.ok(back.now - next.now < 4000, `the message of the good read does not wait for the beat: ${back.now - next.now} ms`);
  assert.equal(back.status, 'live');
  assert.deepEqual(Object.keys(back), SHORT);
  const bytes = Buffer.byteLength(`data: ${JSON.stringify(back)}\n\n`);
  assert.ok(bytes < 200, `${bytes} bytes`);
});

test('D5: npm start says the address of Sessions and the folder of the registry, with a registry or not', limit, async (t) => {
  const registry = makeRegistry(t);
  for (const dir of [registry.dir, '/made/up/state/jorch']) {
    const server = await launch(t, { dir });
    await server.until('out', /reads the registry.*\n/);
    assert.equal((await server.end()).out, `console: http://127.0.0.1:${server.port}/\n`
      + `console: Sessions: http://127.0.0.1:${server.port}/sessions\n`
      + `console: reads the registry in ${dir}\n`);
  }
  // The preview has no registry.
  const preview = await launch(t, { script: PREVIEW });
  await preview.until('out', /\n/);
  assert.equal((await preview.end()).out, `preview: http://127.0.0.1:${preview.port}/\n`);
});

test('D6, D7: the folder is in a message only without a registry, and a live one has no path but of its repository', limit, async (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry, { session: { key_file: made.KEY_FILE } });
  const client = await connect(t, await launch(t, { dir: registry.dir }));
  const first = await client.next();
  assert.deepEqual(Object.keys(first), WHOLE);
  // Every absolute path of the whole message, wherever it is: not that of the folder, of the worktree of the run or of the file of its key.
  assert.deepEqual([...new Set(JSON.stringify(first).match(/(?<![\w.<-])\/[\w.-][^"\s\\]*/g))], ['/made/up/orchard']);
  const saved = `${registry.file}.saved`;
  renameSync(registry.file, saved);
  const gone = await client.next(status('no-registry'));
  assert.deepEqual(gone, {
    site: null, status: 'no-registry', readAt: gone.readAt, schema: null, overview: null, folder: registry.dir, now: gone.now,
  });
  mkdirSync(registry.file);
  assert.deepEqual(Object.keys(await client.next(status('unreadable'))), WHOLE);
});

test('outcomes: busy before any whole read is said at once, without an overview', limit, async (t) => {
  const registry = makeRegistry(t);
  const server = await launch(t, { dir: registry.dir });
  const release = lockOut(t, registry.file);
  const client = await connect(t, server);
  assert.deepEqual(said(await client.next()), { site: null, status: 'busy', readAt: null, schema: null, overview: null });
  release();
  const back = await client.next((message) => message.overview);
  assert.deepEqual([back.status, back.readAt > 0], ['live', true]);
});

/** A clock of the server that a test moves on: by the seconds asked at each SIGUSR2, which the server says once done. */
const CLOCK = (seconds) => `const now = Date.now; let skew = 0; Date.now = () => now() + skew;
  process.on('SIGUSR2', () => { skew += ${seconds * 1000}; console.error('clock moved ' + skew); });`;
async function later({ child, until }, total) {
  child.kill('SIGUSR2');
  await until('err', new RegExp(`clock moved ${total * 1000}\n`));
}

test('outcomes: a registry busy for 15 seconds is said so, with the last read, then live again', limit, async (t) => {
  const { registry, server, client } = await served(t, { preload: CLOCK(8) });
  const release = lockOut(t, registry.file);
  await later(server, 8);
  // A newcomer has a look taken at once: 8 to 13 seconds after the last whole read, the status is still `live`.
  const early = await (await connect(t, server)).next();
  assert.equal(early.status, 'live');
  await later(server, 16);
  // Past 15 seconds, at once.
  const busy = await (await connect(t, server)).next();
  assert.deepEqual(said(busy), said({ ...early, status: 'busy' }));
  assert.deepEqual(said(await client.next(status('busy'))), said(busy));
  assert.deepEqual(names(busy), ['MAIN', 'RUN-S2']);
  release();
  const back = await client.next(status('live'));
  assert.ok(back.readAt > busy.readAt);
});

test('outcomes: a client that comes after a long time without any is told busy in its first message', limit, async (t) => {
  const { registry, server, client, first } = await served(t, { preload: CLOCK(60) });
  client.leave();
  const release = lockOut(t, registry.file);
  await later(server, 60);
  const message = await (await connect(t, server)).next();
  release();
  assert.equal(message.status, 'busy');
  assert.ok(message.readAt >= first.readAt);
  assert.deepEqual(message.overview, first.overview);
});

test('outcomes: the statuses other than live do not become busy', limit, async (t) => {
  const spoilers = {
    'no-registry': ({ exec }) => exec('ALTER TABLE meta RENAME TO elsewhere'),
    'other-schema': ({ exec }) => exec('UPDATE meta SET schema = 1'),
    unreadable: (registry) => failures['a process text that is not JSON'](registry),
    'needs-recovery': ({ file }) => spawnSync(process.execPath, ['-e', `
      const { DatabaseSync } = require('node:sqlite');
      const db = new DatabaseSync(process.argv[1]);
      db.exec('PRAGMA cache_size = 1; BEGIN IMMEDIATE');
      const insert = db.prepare('INSERT INTO repo (path, trunk) VALUES (?, ?)');
      for (let i = 0; i < 2000; i += 1) insert.run(String(i).padEnd(500, 'x'), 'main');
      process.kill(process.pid, 'SIGKILL');`, file], { timeout: 30_000 }),
  };
  for (const [wanted, spoil] of Object.entries(spoilers)) {
    const { registry, server, client } = await served(t, { preload: CLOCK(60) });
    spoil(registry);
    await client.next(status(wanted));
    const release = lockOut(t, registry.file); // which also rolls back the journal of a dead writer
    await later(server, 60);
    assert.equal((await (await connect(t, server)).next()).status, wanted);
    release();
    await server.end();
  }
});

test('overview: each message names the script that the built site loads at that moment, null without one', limit, async (t) => {
  const page = (name) => `<script src="polyfill.js"></script><script src="${name}" type="module"></script>`;
  const { registry, server, client, first } = await served(t, { site: { 'index.html': page('main-AAAA.js') } });
  assert.equal(first.site, 'main-AAAA.js');
  writeFileSync(join(server.site, 'index.html'), page('main-BB_b-2.js'));
  registry.exec(`UPDATE session SET name = 'PRUNE' WHERE address = 'S2'`);
  assert.equal((await client.next((message) => names(message)[1] === 'PRUNE')).site, 'main-BB_b-2.js');
  rmSync(join(server.site, 'index.html'));
  assert.equal((await (await connect(t, server)).next()).site, null);
});

/** Writes over the file, in place and in one write: the same inode, so the server keeps its connection. */
function overwrite(file, bytes) {
  const fd = openSync(file, 'r+');
  writeSync(fd, bytes, 0, bytes.length, 0);
  closeSync(fd);
}

// Each breaks the registry in one go, so that no look sees it half done, and gives back what repairs it.
const failures = {
  'a damaged file': ({ file }) => {
    const whole = readFileSync(file);
    const bad = Buffer.alloc(whole.length, 0xff);
    whole.copy(bad, 0, 0, 100);
    bad.writeUInt32BE(whole.readUInt32BE(24) + 1, 24); // the change counter: what is cached is read again
    overwrite(file, bad);
    return () => overwrite(file, whole);
  },
  'a file that is not a database': ({ file }) => {
    const whole = readFileSync(file);
    overwrite(file, Buffer.alloc(whole.length, 'not a database. '));
    return () => overwrite(file, whole);
  },
  'a folder in its place': ({ dir, file }) => {
    const [saved, folder, link] = ['saved', 'folder', 'link'].map((name) => join(dir, name));
    linkSync(file, saved);
    mkdirSync(folder);
    symlinkSync(folder, link);
    renameSync(link, file);
    return () => renameSync(saved, file);
  },
  'no permission': ({ dir }, undo) => {
    chmodSync(dir, 0o000);
    undo.push(() => chmodSync(dir, 0o700));
    return () => chmodSync(dir, 0o700);
  },
  'a process text that is not JSON': ({ exec }) => {
    const set = (text) => exec(`UPDATE session SET process = '${text}' WHERE address = 'S2'`);
    set('not json');
    return () => set(alive());
  },
};

for (const [name, spoil] of Object.entries(failures)) {
  const skip = name === 'no permission' && process.getuid() === 0;
  test(`unreadable: ${name} is told once, and the server reads again once it is gone`, { ...limit, skip }, async (t) => {
    // Also for a test that fails: registered first, so that the folder can be removed by the hooks that follow.
    const undo = [];
    t.after(() => undo.forEach((one) => one()));
    const { registry, server, client, first } = await served(t);
    const repair = spoil(registry, undo);
    const message = await client.next(status('unreadable'));
    const last = client.messages[client.messages.indexOf(message) - 1];
    assert.deepEqual(said(message), said({ ...last, status: 'unreadable' }));
    assert.deepEqual([message.overview, message.readAt >= first.readAt], [first.overview, true]);
    // Each connection is one more look at the same failure. The third message after two of them is one of the loop.
    for (let i = 0; i < 2; i += 1) assert.equal((await (await connect(t, server)).next()).status, 'unreadable');
    for (let i = 0; i < 3; i += 1) assert.equal((await client.next()).status, 'unreadable');
    repair();
    const back = await client.next(status('live'));
    assert.ok(back.readAt > message.readAt);
    assert.deepEqual(back.overview, first.overview);
    const { err } = await server.end();
    assert.equal(err.match(/the registry cannot be read/g).length, 1, err);
  });
}

test('unreadable: a failure that comes back after a whole read is written again', limit, async (t) => {
  const { registry, server, client } = await served(t);
  for (let i = 0; i < 2; i += 1) {
    const repair = failures['a process text that is not JSON'](registry);
    await client.next(status('unreadable'));
    repair();
    await client.next(status('live'));
  }
  assert.equal((await server.end()).err.match(/the registry cannot be read/g).length, 2);
});

test('refusals: a foreign Host, a foreign Origin and every method but GET, on the site and on the reads', limit, async (t) => {
  const server = await launch(t);
  const { port } = server;
  const own = `127.0.0.1:${port}`;
  const local = `localhost:${port}`;
  const code = async (path, options) => (await ask(server, path, options)).status;
  for (const path of ['/', '/api/overview']) {
    for (const headers of [{}, { host: local }, { origin: `http://${own}` }, { host: local, origin: `http://${local}` }]) {
      assert.equal(await code(path, { headers }), 200, JSON.stringify([path, headers]));
    }
    const hosts = [`evil.test:${port}`, `localhost.evil.test:${port}`, '127.0.0.1:1', '127.0.0.1', 'localhost'];
    const origins = ['null', 'http://evil.test', 'http://127.0.0.1:1', `https://${own}`, `http://${own}.evil.test`];
    for (const headers of [...hosts.map((host) => ({ host })), ...origins.map((origin) => ({ origin }))]) {
      assert.equal(await code(path, { headers }), 403, JSON.stringify([path, headers]));
    }
    for (const method of ['POST', 'PUT', 'DELETE', 'HEAD', 'OPTIONS']) {
      const answer = await ask(server, path, { method });
      assert.deepEqual([answer.status, answer.headers.allow], [405, 'GET'], `${method} ${path}`);
    }
  }
});

/**
 * One request of each kind of answer, on a server that has a run, S2, an idea and the page of unknown addresses:
 * [what it is, the status due, the path, the options]. The ideas come before the text of one, which is of the last read.
 */
async function answers(t) {
  const { registry, acts } = ideasRegistry(t);
  made.addPlan(registry, 1, 'pruning');
  made.addSession(registry, 'S2');
  made.addRun(registry, 'S2', 1);
  const own = { HOME: registry.dir, XDG_CONFIG_HOME: registry.dir };
  const server = await launch(t, { dir: registry.dir, own, site: { ...SITE, '404/index.html': 'lost' } });
  const idea = `/api/ideas/${acts.git('rev-parse', 'dev:docs/ideas/pears.md')}`;
  const host = { headers: { host: 'evil.test' } };
  const origin = { headers: { origin: 'http://evil.test' } };
  const foreign = { headers: { 'sec-fetch-site': 'cross-site' } };
  const post = { method: 'POST' };
  return {
    registry, server,
    site: [
      ['a page', 200, '/'], ['a file', 200, '/main.js'], ['the shell of a session', 200, '/sessions/S2'], ['a 404 of the site', 404, '/absent'],
      ['a 403 for the Host', 403, '/', host], ['a 403 for the Origin', 403, '/', origin], ['a 405', 405, '/', post],
    ],
    api: [
      ['the feed', 200, '/api/overview'], ['a run', 200, '/api/runs/S2'], ['no such run', 404, '/api/runs/S999'],
      ['no address of a run', 404, '/api/runs/other'], ['no such read', 404, '/api/other'], ['the ideas', 200, '/api/ideas'],
      ['the text of an idea', 200, idea], ['no such idea', 404, '/api/ideas/a1b2c3'], ['the costs', 200, '/api/costs'],
      ...['/api/overview', '/api/runs/S2', '/api/ideas', '/api/costs', idea].flatMap((path) => [
        ['a 403 for the Host', 403, path, host], ['a 403 for the Origin', 403, path, origin],
        ['a 403 for another page', 403, path, foreign], ['a 405', 405, path, post],
      ]),
    ],
  };
}

test('doors: every answer is for no frame, of the site and of the reads, refusals included', limit, async (t) => {
  const { server, site, api } = await answers(t);
  for (const [what, status, path, options] of [...site, ...api]) {
    const answer = await ask(server, path, options);
    assert.deepEqual([answer.status, answer.headers['x-frame-options']], [status, 'DENY'], `${what}: ${path}`);
  }
});

test('doors: every answer under /api/ is kept by nobody, whatever its status', limit, async (t) => {
  const { registry, server, api } = await answers(t);
  const kept = async (what, status, path, options) => {
    const answer = await ask(server, path, options);
    assert.deepEqual([answer.status, answer.headers['cache-control']], [status, 'no-store'], `${what}: ${path}`);
  };
  for (const one of api) await kept(...one);
  registry.exec('UPDATE meta SET schema = schema + 1');
  await kept('a run that cannot be read', 503, '/api/runs/S2');
  await kept('ideas that cannot be read', 503, '/api/ideas');
  await kept('costs that cannot be read', 503, '/api/costs');
});

test('doors: a read asked by another page is refused, one of its own or without the header is not, nor is a page of the site', limit, async (t) => {
  const { server, site, api } = await answers(t);
  const from = (value, options = {}) => ({ ...options, headers: { ...options.headers, ...(value !== undefined && { 'sec-fetch-site': value }) } });
  // Those that no other guard refuses; the run that exists and the one that does not are among them.
  const reads = api.filter(([, , , options]) => !options);
  for (const value of ['cross-site', 'same-site', 'other', '']) {
    for (const [what, , path] of reads) {
      const answer = await ask(server, path, from(value));
      assert.deepEqual([answer.status, answer.body ?? 'a feed'], [403, 'forbidden'], `${value} ${what}: ${path}`);
    }
    assert.equal((await ask(server, '/api/overview', from(value, { method: 'POST' }))).status, 403, value);
  }
  for (const value of ['same-origin', 'none', undefined]) {
    for (const [what, status, path] of reads) assert.equal((await ask(server, path, from(value))).status, status, `${value} ${what}: ${path}`);
  }
  for (const value of ['cross-site', 'same-site']) {
    for (const [what, status, path, options] of site.filter(([, status]) => status !== 403 && status !== 405)) {
      assert.equal((await ask(server, path, from(value, options))).status, status, `${value} ${what}: ${path}`);
    }
  }
});

test('doors: a name of this machine with another port is told the port of the server, any other refusal is one word', limit, async (t) => {
  const server = await launch(t);
  const { port } = server;
  const words = `forbidden: the console answers on its own port only, ${port}. Through a tunnel, use ${port} on your side too, `
    + `then open http://localhost:${port}/sessions`;
  const hosts = ['127.0.0.1', 'localhost'].flatMap((name) => [name, `${name}:1`, `${name}:${port}0`]);
  const others = [`localhost.evil.test:${port}`, `127.0.0.1.evil.test:${port}`, `evil-localhost:${port}`, 'evil.test', 'localhost:1x', `[::1]:${port}`];
  for (const path of ['/', '/api/runs/S2']) {
    const said = async (headers) => ask(server, path, { headers }).then(({ status: code, body }) => [code, body]);
    for (const host of hosts) assert.deepEqual(await said({ host }), [403, words], `${path} ${host}`);
    for (const host of others) assert.deepEqual(await said({ host }), [403, 'forbidden'], `${path} ${host}`);
    for (const origin of ['http://evil.test', 'http://127.0.0.1:1', 'null']) {
      assert.deepEqual(await said({ origin }), [403, 'forbidden'], `${path} ${origin}`);
    }
  }
});

/** A registry with its orchestrator on a repository of its own, which holds one idea, and a second repository. */
function ideasRegistry(t, { schema } = {}) {
  const registry = makeRegistry(t, { schema });
  const [acts, other] = [made.makeRepo(t), made.makeRepo(t)];
  acts.idea('pears', { title: 'Pears', body: '<b>Not yet ripe.</b>\n' });
  acts.plan('pruning');
  other.commit();
  made.addSession(registry, 'S1', { name: 'MAIN', type: 'orchestrator', repo: acts.dir });
  made.addSession(registry, 'S9', { name: 'MAIN', type: 'orchestrator', repo: other.dir, state: 'closed' });
  for (const repo of [acts, other]) registry.insert('repo', { path: repo.dir, trunk: 'dev' });
  // The greatest `lease.id`, whatever the state of its session, tells the repository on which `jorch idea` acts.
  registry.insert('lease', { id: 1, session: 'S9', state: 'closed' });
  registry.insert('lease', { id: 2, session: 'S1' });
  return { registry, acts, other };
}

test('ideas: each repository with those of its trunk, and the text of an idea of the last read, nothing else', limit, async (t) => {
  // Before schema 6, `jorch idea` acts on the repository of the last orchestrator alone.
  const { registry, acts, other } = ideasRegistry(t, { schema: 5 });
  const server = await launch(t, { dir: registry.dir, own: { HOME: registry.dir, XDG_CONFIG_HOME: registry.dir } });
  const revision = acts.git('rev-parse', 'dev:docs/ideas/pears.md');
  // Before any read of the ideas, there is none.
  assert.equal((await ask(server, `/api/ideas/${revision}`)).status, 404);
  const answer = await ask(server, '/api/ideas?fresh');
  assert.equal(answer.headers['content-type'], 'application/json; charset=utf-8');
  const { repos } = JSON.parse(answer.body);
  assert.deepEqual(repos.map((repo) => repo.path), [acts.dir, other.dir].toSorted());
  const [own, second] = [acts, other].map(({ dir }) => repos.find((repo) => repo.path === dir));
  assert.equal(typeof own.ideas[0].at, 'number');
  assert.deepEqual(own, {
    path: acts.dir, key: JSON.stringify([acts.dir]), title: acts.dir, name: null, acts: acts.dir, problem: null, days: null, read: true,
    ideas: [{ name: 'pears', revision, title: 'Pears', source: 'human', state: 'open', at: own.ideas[0].at }],
  });
  assert.deepEqual([second.acts, second.ideas], [acts.dir, []]);
  const text = await ask(server, `/api/ideas/${revision}`);
  assert.deepEqual([text.status, text.headers['content-type'], text.headers['x-content-type-options'], text.body],
    [200, 'text/plain; charset=utf-8', 'nosniff', '<b>Not yet ripe.</b>\n']);
  // A revision of the repository that is no idea, and any other text.
  const paths = [acts.git('rev-parse', 'dev:docs/plans/pruning.md'), acts.git('rev-parse', 'dev'), '', 'HEAD', revision.slice(0, 12),
    revision.toUpperCase(), `${revision}/`, `${revision}/x`, '..%2F..%2Findex.html', '__proto__'];
  for (const path of paths) assert.equal((await ask(server, `/api/ideas/${path}`)).status, 404, path);
  assert.equal((await ask(server, '/api/ideas/')).body, 'not found');
  for (const path of ['/api/ideas', `/api/ideas/${revision}`]) {
    for (const headers of [{ host: `evil.test:${server.port}` }, { origin: 'http://evil.test' }]) {
      assert.equal((await ask(server, path, { headers })).status, 403, path);
    }
    assert.equal((await ask(server, path, { method: 'POST' })).status, 405, path);
  }
  // A registry that cannot be read is told as it is for a run; one without a repository has no idea.
  registry.exec('UPDATE meta SET schema = schema + 1');
  const refused = await ask(server, '/api/ideas');
  assert.deepEqual([refused.status, JSON.parse(refused.body)], [503, { status: 'other-schema' }]);
  registry.exec('UPDATE meta SET schema = schema - 1; DELETE FROM repo');
  assert.deepEqual(JSON.parse((await ask(server, '/api/ideas')).body), { repos: [] });
});

test('schema 6: a repository set aside makes its plan wait for it, and hides nothing of the others', limit, async (t) => {
  const { registry, acts, other } = ideasRegistry(t);
  const revision = acts.git('rev-parse', 'dev:docs/plans/pruning.md');
  // As jorch keeps a repository whose folder another one has taken: a path that is no folder. The folder before it has the
  // same plan and an idea, which are not to be read for the one set aside.
  const aside = `${acts.dir}//(orchard)`;
  registry.insert('repo', { path: aside, trunk: 'dev', label: 'orchard' });
  other.plan('pruning');
  other.idea('plums');
  other.commit();
  made.addQueued(registry, 1, 'pruning', { repo: aside, revision });
  made.addQueued(registry, 2, 'pruning', { repo: other.dir, revision: other.git('rev-parse', 'dev:docs/plans/pruning.md') });
  const server = await launch(t, { dir: registry.dir, own: { HOME: registry.dir, XDG_CONFIG_HOME: registry.dir } });
  const message = await (await connect(t, server)).next();
  assert.equal(message.status, 'live');
  assert.deepEqual(message.overview.queue.map((one) => [one.repo, one.wait]),
    [[`orchard: gone from ${acts.dir}`, 'repository'], [other.dir, null]]);
  const answer = await ask(server, '/api/ideas');
  assert.equal(answer.status, 200);
  const found = Object.fromEntries(JSON.parse(answer.body).repos.map((repo) => [repo.path, repo]));
  assert.deepEqual(Object.keys(found).sort(), [acts.dir, aside, other.dir].toSorted());
  assert.deepEqual([found[aside].read, found[aside].ideas], [false, []]);
  assert.equal(found[aside].problem, `it is gone from ${acts.dir}, where another repository stands`);
  const names = (path) => [found[path].problem, found[path].ideas.map((idea) => idea.name)];
  assert.deepEqual([names(acts.dir), names(other.dir)], [[null, ['pears']], [null, ['plums']]]);
});

test('ideas: a git that does not answer for them holds neither the overview nor the plans of the repository', limit, async (t) => {
  const { registry, acts } = ideasRegistry(t);
  made.addQueued(registry, 1, 'pruning', { repo: acts.dir, revision: acts.git('rev-parse', 'dev:docs/plans/pruning.md') });
  const bin = temporary(t);
  const called = join(bin, 'called');
  writeFileSync(join(bin, 'git'), `#!/bin/sh
[ "$3" = ls-tree ] && : > ${called} && exec sleep 20
PATH='${process.env.PATH}' exec git "$@"
`);
  chmodSync(join(bin, 'git'), 0o755);
  const own = { HOME: registry.dir, XDG_CONFIG_HOME: registry.dir, PATH: `${bin}:${process.env.PATH}` };
  const server = await launch(t, { dir: registry.dir, own });
  let answered = false;
  const ideas = ask(server, '/api/ideas').then((answer) => {
    answered = true;
    return JSON.parse(answer.body);
  });
  // The git of the ideas is running, and will not answer.
  while (!existsSync(called)) await pause(10);
  const from = performance.now();
  const client = await connect(t, server);
  const first = await client.next();
  // Far less than the 3 seconds after which the call is given up.
  assert.ok(performance.now() - from < 2500, `the overview waits for the ideas: ${performance.now() - from} ms`);
  assert.equal(answered, false);
  assert.deepEqual(first.overview.queue.map((one) => [one.name, one.wait]), [['pruning', null]]);
  assert.match((await ideas).repos.find((repo) => repo.path === acts.dir).problem, /^git did not answer within 3 s/);
  registry.exec('UPDATE plan SET attempts = 1');
  const next = await client.next((message) => message.overview.plans[0].starts === 1);
  assert.deepEqual(next.overview.queue.map((one) => one.wait), [null]);
});

/** The status, the `ETag` and the body of a read, asked with `value` in `If-None-Match` when there is one. */
async function reading(server, path, value) {
  const { status: code, headers, body } = await ask(server, path, { headers: value ? { 'if-none-match': value } : {} });
  return { status: code, etag: headers.etag, body };
}
/** The same read again: 304 without a body to its value, and whole to another one. */
async function unchanged(server, path) {
  const first = await reading(server, path);
  assert.equal(first.status, 200, path);
  assert.match(first.etag, /^"[^"]+"$/, path);
  assert.deepEqual(await reading(server, path, first.etag), { status: 304, etag: first.etag, body: '' }, path);
  assert.deepEqual(await reading(server, path, '"another"'), first, path);
  return first;
}
/** After a change: the former value gets the whole answer, with another one. */
async function changed(server, path, before) {
  const after = await reading(server, path, before.etag);
  assert.equal(after.status, 200, path);
  assert.notEqual(after.etag, before.etag, path);
  assert.notEqual(after.body, before.body, path);
  return after;
}

test('etag: a run is answered 304 to its value, and whole after a change in the registry or the death of a process', limit, async (t) => {
  const registry = makeRegistry(t);
  const child = spawn('cat', { stdio: ['pipe', 'ignore', 'ignore'] });
  t.after(() => child.kill());
  await once(child, 'spawn');
  made.liveRun(registry, { session: { process: identity(child.pid, readFileSync(`/proc/${child.pid}/stat`, 'utf8')) } });
  const server = await launch(t, { dir: registry.dir });
  const first = await unchanged(server, '/api/runs/S2');
  registry.exec(`UPDATE session SET name = 'PRUNE' WHERE address = 'S2'`);
  const written = await changed(server, '/api/runs/S2', first);
  child.kill();
  await once(child, 'exit');
  const dead = await changed(server, '/api/runs/S2', written);
  assert.equal(JSON.parse(dead.body).observed, 'interrupted');
});

test('etag: the ideas are answered 304 to their value, and whole after a new idea on the trunk', limit, async (t) => {
  const { registry, acts } = ideasRegistry(t);
  const server = await launch(t, { dir: registry.dir, own: { HOME: registry.dir, XDG_CONFIG_HOME: registry.dir } });
  const first = await unchanged(server, '/api/ideas');
  acts.idea('plums', { title: 'Plums' });
  acts.commit();
  assert.match((await changed(server, '/api/ideas', first)).body, /Plums/);
});

/**
 * A registry with two closed runs, each with the estimate of its text, in the repository of `acts`; and a server whose git is the
 * script of `fake`, which writes each call of `cat-file` in `calls`.
 */
async function costed(t, fake = '') {
  const { registry, acts } = ideasRegistry(t);
  const text = (usd) => `---\nid: made-up\n---\n\n## Task\n\n- estimate: 40 min, ${usd} $\n\nDo it.\n`;
  for (const [id, revision] of [[2, acts.plan('a', '', text(3))], [3, acts.plan('b', '', text(4))]]) {
    made.addSession(registry, `S${id}`, { repo: acts.dir, state: 'closed', closed_at: id, cost: '{"usd":2,"models":{},"whole":true}' });
    registry.insert('transcript', { session: `S${id}`, harness_id: `S${id}`, path: `/made/up/S${id}` });
    registry.insert('run', { id, plan: 1, session: `S${id}`, revision, version: 'test', live: 0 });
  }
  const bin = temporary(t);
  const calls = join(bin, 'calls');
  writeFileSync(calls, '');
  writeFileSync(join(bin, 'git'), `#!/bin/sh
[ "$3" = cat-file ] && echo "$3" >> ${calls} && { ${fake || ':'}; }
PATH='${process.env.PATH}' exec git "$@"
`);
  chmodSync(join(bin, 'git'), 0o755);
  const own = { HOME: registry.dir, XDG_CONFIG_HOME: registry.dir, PATH: `${bin}:${process.env.PATH}` };
  const server = await launch(t, { dir: registry.dir, own });
  const count = () => readFileSync(calls, 'utf8').split('\n').filter(Boolean).length;
  const given = (answer) => JSON.parse(answer.body).sessions.map((one) => [one.address, one.cost.usd, one.estimate?.usd ?? null]);
  return { registry, acts, server, count, given };
}

test('costs: two requests at once, and those after them, read each text once; the answer has the amounts and the estimates', limit, async (t) => {
  const { server, count, given } = await costed(t, 'sleep .5');
  const both = await Promise.all([ask(server, '/api/costs'), ask(server, '/api/costs?again')]);
  for (const answer of [...both, await ask(server, '/api/costs')]) {
    assert.equal(answer.headers['content-type'], 'application/json; charset=utf-8');
    assert.deepEqual([JSON.parse(answer.body).kept, given(answer)], [true, [['S3', 2, 4], ['S2', 2, 3]]]);
  }
  assert.equal(count(), 1);
});

test('costs: a git that does not answer gives the amounts, holds nothing else, and is not called again for a minute', limit, async (t) => {
  const { server, count, given } = await costed(t, 'exec sleep 20');
  let answered = false;
  const costs = ask(server, '/api/costs').then((answer) => {
    answered = true;
    return answer;
  });
  while (!count()) await pause(10);
  const from = performance.now();
  const client = await connect(t, server);
  assert.equal((await client.next()).status, 'live');
  assert.ok(performance.now() - from < 2500, `the overview waits for the costs: ${performance.now() - from} ms`);
  assert.equal(answered, false);
  assert.deepEqual(given(await costs), [['S3', 2, null], ['S2', 2, null]]);
  const again = performance.now();
  assert.deepEqual(given(await ask(server, '/api/costs')), [['S3', 2, null], ['S2', 2, null]]);
  assert.ok(performance.now() - again < 2500, `asked again: ${performance.now() - again} ms`);
  assert.equal(count(), 1);
  assert.equal((await server.end()).err.match(/the estimates of the plans cannot be read: git did not answer/g).length, 1);
});

test('costs: without git at all, the amounts are there', limit, async (t) => {
  const { registry, server: other, given } = await costed(t);
  await other.end();
  const server = await launch(t, { dir: registry.dir, own: { PATH: temporary(t) } });
  assert.deepEqual(given(await ask(server, '/api/costs')), [['S3', 2, null], ['S2', 2, null]]);
});

test('etag: the costs are answered 304 to their value, and whole after a change in the registry', limit, async (t) => {
  const { registry, server } = await costed(t);
  const first = await unchanged(server, '/api/costs');
  registry.exec(`UPDATE session SET cost = '{"usd":9,"models":{},"whole":true}' WHERE address = 'S2'`);
  await changed(server, '/api/costs', first);
});

test('etag: a 404 and a 503 have none', limit, async (t) => {
  const registry = makeRegistry(t);
  made.liveRun(registry);
  const server = await launch(t, { dir: registry.dir });
  const none = async (status, path) => {
    const answer = await reading(server, path, '*');
    assert.deepEqual([answer.status, answer.etag], [status, undefined], path);
  };
  await none(404, '/api/runs/S999');
  registry.exec('UPDATE meta SET schema = schema + 1');
  await none(503, '/api/runs/S2');
  await none(503, '/api/ideas');
  await none(503, '/api/costs');
});

test('sessions: the address of a session gives the shell, other unknown addresses are not found', limit, async (t) => {
  const server = await launch(t, { site: { ...SITE, '404/index.html': 'lost' } });
  const get = async (path) => ask(server, path).then(({ status: code, body }) => [code, body]);
  assert.deepEqual(await get('/sessions/S2'), [200, 'shell']);
  assert.deepEqual(await get('/sessions/S12/?q=1'), [200, 'shell']);
  for (const path of ['/sessions', '/sessions/', '/sessions/S2/more', '/sessions/other', '/sessions/S2.js', '/absent', '/api/other']) {
    assert.deepEqual(await get(path), [404, 'lost'], path);
  }
  rmSync(join(server.site, 'index.csr.html'));
  assert.deepEqual(await get('/sessions/S2'), [200, 'home']);
});

test('preview: loads neither the registry nor its reader, and has no shell of sessions', limit, async (t) => {
  assert.equal(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).scripts.preview, 'node scripts/serve.mjs');
  const preload = `import { registerHooks } from 'node:module';
    registerHooks({ resolve(specifier, context, next) {
      const found = next(specifier, context);
      // By the last folder: the checkout may be anywhere.
      if (/sqlite|\\/(server|content)\\/[^/]*$/.test(found.url)) throw new Error('the preview reads no registry: ' + found.url);
      return found;
    } });`;
  const server = await launch(t, { script: PREVIEW, preload });
  assert.equal((await ask(server, '/')).body, 'home');
  assert.equal((await ask(server, '/sessions/S2')).status, 404);
  assert.equal((await ask(server, '/api/overview')).status, 404);
});

test('states: an unknown word is kept as it is, and said once', limit, async (t) => {
  const { registry, server, client, first } = await served(t);
  assert.equal(first.overview.plans[0].state, 'running');
  // A known word, though it is two: nothing is to be said of it.
  registry.exec(`UPDATE plan SET state = 'no go'`);
  await client.next((message) => message.overview.plans[0].state === 'no go');
  // Nor of a dead session that is being relieved, which is observed and stored nowhere.
  made.addSession(registry, 'S3');
  made.addHandover(registry, 'S2', 'S3');
  registry.exec(`UPDATE session SET process = '${made.dead()}' WHERE address = 'S2'`);
  await client.next((message) => message.overview.running.some((one) => one.state === 'handing-over'));
  registry.exec(`PRAGMA ignore_check_constraints = ON;
    UPDATE plan SET state = 'paused'; UPDATE task SET state = 'parked'; UPDATE session SET state = 'napping' WHERE address = 'S2'`);
  made.addIntegration(registry, 'S2', 'requested');
  registry.exec(`PRAGMA ignore_check_constraints = ON; UPDATE integration SET state = 'stalled'`);
  const { overview } = await client.next((message) => message.overview.running.some((one) => one.integration === 'stalled'));
  const run = overview.running.find((one) => one.address === 'S2');
  assert.deepEqual([run.state, run.task.state, overview.plans[0].state, overview.plans[0].run.state], ['napping', 'parked', 'paused', 'napping']);
  // Read again, by another connection.
  await (await connect(t, server)).next();
  const { err } = await server.end();
  assert.deepEqual(err.trim().split('\n').sort(), ['integration state "stalled"', 'plan state "paused"', 'session state "napping"', 'task state "parked"']
    .map((text) => `jorch console: unknown ${text}`));
});

test('states: the three that are shown in the place of active are known', limit, async (t) => {
  const { registry, server, client } = await served(t);
  for (const [state, set] of [['at-rest', 'turn = 0'], ['silent', 'turn = 1, turn_at = 0'], ['turn-unknown', 'turn = NULL']]) {
    registry.exec(`UPDATE session SET ${set} WHERE address = 'S2'`);
    await client.next((message) => message.overview.running[1].state === state && message.overview.plans[0].run.state === state);
  }
  assert.equal((await server.end()).err, '');
});

// As in `npm start 2>&1 | less` once `less` is quit. The server writes to its standard output at its start only: with both gone,
// what it tells is written to that one too.
const BOTH = `const { error } = console;
  console.error = (...told) => { error(...told); console.log(...told); };`;
for (const [name, gone, preload] of [['its error output', ['stderr']], ['both outputs', ['stdout', 'stderr'], BOTH]]) {
  test(`output: with ${name} on a pipe whose reader is gone, the server goes on`, limit, async (t) => {
    const { registry, server, client } = await served(t, { preload });
    for (const stream of gone) server.child[stream].destroy();
    // A server that has ended sends nothing more: said at once, not once the test is out of time.
    const next = (wanted) => Promise.race([client.next(wanted), server.closed.then(([code]) => assert.fail(`the server ended: ${code}`))]);
    const aside = `${registry.file}.aside`;
    const replaced = (make, undo) => [
      () => { renameSync(registry.file, aside); make(); },
      () => { undo(); renameSync(aside, registry.file); },
    ];
    // Three failures of three kinds, each told once.
    for (const [break_, repair] of [
      [
        () => registry.exec(`UPDATE session SET process = 'not json' WHERE address = 'S2'`),
        () => registry.exec(`UPDATE session SET process = '${alive()}' WHERE address = 'S2'`),
      ],
      replaced(() => writeFileSync(registry.file, 'not a database, '.repeat(100)), () => rmSync(registry.file)),
      replaced(() => mkdirSync(registry.file), () => rmSync(registry.file, { recursive: true })),
    ]) {
      break_();
      await next(status('unreadable'));
      repair();
      await next(status('live'));
    }
    registry.exec(`UPDATE session SET name = 'PRUNE' WHERE address = 'S2'`);
    await next((message) => message.status === 'live' && names(message)[1] === 'PRUNE');
    assert.equal((await ask(server, '/')).status, 200);
  });
}

for (const signal of ['SIGINT', 'SIGTERM']) {
  test(`npm start: a ${signal} sent to its process alone leaves no server`, limit, async (t) => {
    const registry = makeRegistry(t);
    made.liveRun(registry);
    // A group of its own, so that whatever stays of it can be ended.
    const child = spawn('npm', ['start'], {
      cwd: ROOT, detached: true, stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...env, PORT: '0', JORCH_STATE_DIR: registry.dir, npm_config_update_notifier: 'false' },
    });
    // Whether a process of the group is still there.
    const signalled = (name) => {
      try {
        return process.kill(-child.pid, name);
      } catch (error) {
        if (error.code === 'ESRCH') return false;
        throw error;
      }
    };
    t.after(() => signalled('SIGKILL'));
    // A signal that ends this process, as Ctrl+C does, skips `t.after` and does not reach the group: end it first.
    for (const name of ['SIGINT', 'SIGTERM']) {
      const interrupted = () => {
        signalled('SIGKILL');
        process.kill(process.pid, name);
      };
      process.once(name, interrupted);
      t.after(() => process.off(name, interrupted));
    }
    let out = '';
    let err = '';
    child.stderr.on('data', (chunk) => { err += chunk; });
    for await (const chunk of child.stdout.iterator({ destroyOnReturn: false })) {
      out += chunk;
      if (/console: http:\S+\/\n/.test(out)) break;
    }
    const port = Number(out.match(/console: http:\/\/[\d.]+:(\d+)\//)?.[1]);
    assert.ok(port, out + err);
    assert.equal((await ask({ port }, '/api/runs/S2')).status, 200);
    child.kill(signal);
    const until = performance.now() + 10_000;
    while (signalled(0) && performance.now() < until) await pause(50);
    assert.equal(signalled(0), false, 'a process of npm start is still there');
    await assert.rejects(ask({ port }, '/'), { code: 'ECONNREFUSED' });
  });
}

// The last lines of the file: the list is frozen, so that a test written below them throws, rather than never run.
describe('server', { concurrency: 16 }, () => Object.freeze(cases).forEach((args) => one(...args)));
