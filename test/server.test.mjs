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
import { test } from 'node:test';
import { setTimeout as pause } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import lock from '../content/registry.lock.json' with { type: 'json' };
import * as made from './support/registry.mjs';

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
const makeRegistry = (t) => made.makeRegistry(t, { timeout: 5000 });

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
async function connect(t, { port }) {
  const call = request({ host: '127.0.0.1', port, path: '/api/overview', agent: false }).end();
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
const names = (message) => message.overview.running.map((one) => one.name);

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
  assert.deepEqual(Object.keys(first), ['status', 'readAt', 'schema', 'overview']);
  assert.deepEqual([first.status, first.schema, Object.keys(first.overview)], ['live', null, ['waiting', 'instructions', 'requests', 'stuck', 'slots', 'running', 'relieved', 'queue', 'closed', 'plans']]);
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
  const registry = makeRegistry(t);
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
  registry.exec(`INSERT INTO repo VALUES ('/made/up/pear', 'dev')`);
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
  assert.deepEqual(gone, { status: 'no-registry', readAt, schema: null, overview: null });
  renameSync(saved, registry.file);
  assert.deepEqual((await client.next(status('live'))).overview, first.overview);
  registry.exec('UPDATE meta SET schema = 1');
  const other = await client.next(status('other-schema'));
  const last = client.messages.slice(0, client.messages.indexOf(other)).findLast(status('live'));
  assert.deepEqual(other, { status: 'other-schema', readAt: last.readAt, schema: { found: 1, known: [2, 3, 4, 5] }, overview: null });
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
    const insert = db.prepare('INSERT INTO repo VALUES (?, ?)');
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
  assert.deepEqual(message, { ...last, status: 'needs-recovery' });
  assert.deepEqual([message.overview, message.readAt >= first.readAt], [first.overview, true]);
  registry.exec(`INSERT INTO repo VALUES ('/made/up/pear', 'dev')`);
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
  await client.next((message) => isDeepStrictEqual(message, busy));
  assert.deepEqual(await client.next(), busy);
  release();
  assert.ok((await second.next((message) => message.readAt > busy.readAt)).overview);
});

test('outcomes: busy before any whole read is live without an overview', limit, async (t) => {
  const registry = makeRegistry(t);
  const server = await launch(t, { dir: registry.dir });
  const release = lockOut(t, registry.file);
  const client = await connect(t, server);
  assert.deepEqual(await client.next(), { status: 'live', readAt: null, schema: null, overview: null });
  release();
  assert.ok((await client.next((message) => message.overview)).readAt);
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
    assert.deepEqual(message, { ...last, status: 'unreadable' });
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
