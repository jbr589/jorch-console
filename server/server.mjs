// The server of the console, on the loopback address only: the built site, the overview of the registry, pushed as it
// changes, one run, the costs and the ideas of the trunks when they are asked for. What a client already has is not sent again.
// node server/server.mjs (PORT, 4174 by default).
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import lock from '../content/registry.lock.json' with { type: 'json' };
import { answer, listen, reply, ROOT } from '../scripts/serve.mjs';
import { estimatesReader, readCosts } from './costs.mjs';
import { ideasReader, readRepos } from './ideas.mjs';
import { readOverview } from './overview.mjs';
import { openRegistry } from './registry.mjs';
import { readRun } from './run.mjs';

// The addresses of the sessions have no page of their own.
const SESSION = /^\/sessions\/S\d+\/?$/;
// A name of this machine with another port or none: what a tunnel with two ports sends.
const OWN_NAME = /^(127\.0\.0\.1|localhost)(:\d+)?$/;

// The words of each state, from the SQL of the lock, and those that are observed and not stored.
const words = (table) => lock.sql.table[table].match(/state IN \(([^)]*)\)/)[1].match(/[^']+(?='(?:,|$))/g);
const STATES = {
  session: [...words('session'), 'failed-start', 'interrupted', 'waiting', 'handing-over', 'at-rest', 'silent', 'turn-unknown'],
  plan: words('plan'), task: words('task'), integration: words('integration'),
};
const states = ({ running, plans }) => [
  ...running.flatMap((one) => [['session', one.state], ['task', one.task?.state], ['integration', one.integration]]),
  ...plans.flatMap((plan) => [['plan', plan.state], ['session', plan.run?.state]]),
];

// Writes each failure of a read once; `clear` is for a read that did not fail.
function failureLog() {
  const told = new Set(); // those written since the last read that did not fail
  return {
    clear: () => told.clear(),
    tell(error) {
      const text = String(error);
      if (!told.has(text)) console.error(`jorch console: the registry cannot be read: ${text}`);
      told.add(text);
    },
  };
}

// The name of the script of the built site, as it is at this moment: the site may be built under a server that runs.
function siteName() {
  try {
    return readFileSync(join(ROOT, 'index.html'), 'utf8').match(/<script[^>]*\ssrc="(main-[^"]+\.js)"/)?.[1] ?? null;
  } catch {
    return null; // no built site, or a build that is writing it
  }
}

// One loop for all the clients, which runs only while there is one.
function overviewFeed() {
  const registry = openRegistry();
  // By connection: the response of its feed, whether it asks for the changes only, and the text of the overview last written to it.
  const clients = new Map();
  const unknown = new Set(); // the words told
  const failures = failureLog();
  let message = { status: 'live', readAt: null, schema: null, overview: null };
  let sent;
  let timer;
  let beat;

  function fail(error) {
    failures.tell(error);
    message = { ...message, status: 'unreadable', schema: null };
  }

  function look() {
    try {
      const { status, value, found, known } = readOverview(registry);
      // A busy registry tells nothing: what was known stays. Said once a `live` is too old to be believed, or never was read.
      if (status === 'busy') {
        if (message.status === 'live' && Date.now() - message.readAt >= 15_000) message = { ...message, status };
        return;
      }
      failures.clear();
      if (status === 'needs-recovery') message = { ...message, status, schema: null };
      else if (status !== 'ok') {
        message = { status, readAt: message.readAt, schema: status === 'other-schema' ? { found, known } : null, overview: null };
      } else {
        message = { status: 'live', readAt: Date.now(), schema: null, overview: value };
        for (const [kind, word] of states(value)) {
          const text = `unknown ${kind} state ${JSON.stringify(word)}`;
          if (!word || STATES[kind].includes(word) || unknown.has(text)) continue;
          unknown.add(text);
          console.error(`jorch console: ${text}`);
        }
      }
    } catch (error) {
      fail(error);
    }
  }

  // When it is not due, a message goes out only if it says something new: its time, which is always new, says nothing.
  function send(due) {
    const said = { site: siteName(), ...message, ...(message.status === 'no-registry' && { folder: registry.dir }) };
    const unchanged = JSON.stringify(said);
    if (!due && unchanged === sent) return;
    sent = unchanged;
    const whole = { ...said, now: Date.now() };
    const text = (value) => `data: ${JSON.stringify(value)}\n\n`;
    const data = text(whole);
    const overview = JSON.stringify(whole.overview);
    let short; // the same without the overview, for a client that has it
    // A client that has not taken the last one does without this one, rather than have them pile up: what it is next sent is
    // compared with what was last written to it.
    for (const client of clients.values()) {
      if (client.response.writableNeedDrain) continue;
      const had = client.changes && client.overview === overview;
      client.overview = overview;
      client.response.write(had ? (short ??= text({ ...whole, overview: undefined })) : data);
    }
  }

  function tick() {
    beat += 1;
    const due = beat % 5 === 0; // a death changes no file: the processes are looked at again
    try {
      if (!due && !registry.changed()) return;
      look();
    } catch (error) {
      fail(error);
    }
    send(due);
  }

  return (response) => {
    const { socket } = response.req;
    // Another request of the same connection waits for the feed to end, which it never does: it would get nothing.
    if (clients.has(socket)) return;
    response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
    const changes = new URLSearchParams(response.req.url.split('?')[1]).has('changes');
    clients.set(socket, { response, changes });
    if (clients.size === 1) {
      beat = 0;
      timer = setInterval(tick, 1000);
    }
    // Of the connection: a response that waits behind another one of it is never told `close`.
    socket.on('close', () => {
      clients.delete(socket);
      if (clients.size) return;
      clearInterval(timer);
      registry.close();
    });
    look();
    // To all: this read may have taken a change that the next look would have told them.
    send(true);
  };
}

const JSON_TYPE = 'application/json; charset=utf-8';
const sendJson = (response, status, body) => reply(response, status, JSON.stringify(body), JSON_TYPE);

// A read that a page asks again at each message: without its body for the one who has the same, and says so.
function sendRead(response, value) {
  const body = JSON.stringify(value);
  const etag = `"${createHash('sha256').update(body).digest('base64url')}"`;
  response.setHeader('etag', etag);
  if (response.req.headers['if-none-match'] !== etag) return reply(response, 200, body, JSON_TYPE);
  response.writeHead(304).end();
}

// Its own connection, closed before the answer goes out: between two requests there is nobody to keep it open for.
function readOnce(failures, read) {
  const registry = openRegistry();
  try {
    const result = read(registry);
    // As for the feed: a busy registry tells nothing.
    if (result.status !== 'busy') failures.clear();
    return result;
  } catch (error) {
    failures.tell(error);
    return { status: 'unreadable' };
  } finally {
    registry.close();
  }
}

function replyRun(response, address, failures) {
  const { status, value } = readOnce(failures, (registry) => readRun(registry, address));
  if (status !== 'ok') return sendJson(response, 503, { status });
  return value ? sendRead(response, value) : reply(response, 404, 'not found');
}

// git is read once the registry is closed, and nobody waits for it but the one who asks.
async function replyIdeas(response, ideas, failures) {
  const { status, value } = readOnce(failures, readRepos);
  if (status !== 'ok') return sendJson(response, 503, { status });
  const repos = await ideas.read(value.repos);
  sendRead(response, {
    repos: repos.map((repo, index) => {
      const { key, title, name, acts } = value.repos[index];
      return { ...repo, key, title, name, acts };
    }),
  });
}

// As the ideas: nobody waits for git but the one who asks, and what it does not give leaves the amounts.
async function replyCosts(response, estimates, failures) {
  const { status, value } = readOnce(failures, readCosts);
  if (status !== 'ok') return sendJson(response, 503, { status });
  sendRead(response, { kept: value.kept, sessions: await estimates(value.sessions) });
}

// No handler of SIGINT and SIGTERM: by default they end the process at once, whoever is connected.
async function start() {
  // A reader of the output may leave, as `less` does: what is written to it after that is lost, and the server goes on.
  for (const output of [process.stdout, process.stderr]) output.on('error', () => {});
  const subscribe = overviewFeed();
  const readFailures = failureLog();
  const ideas = ideasReader();
  const estimates = estimatesReader();
  const server = createServer((request, response) => {
    const { host, origin, 'sec-fetch-site': from } = request.headers;
    const { port } = server.address();
    const path = request.url.split('?')[0];
    const api = path.startsWith('/api/');
    // Set before any refusal: every answer has them. In a frame, another page could hold the connections or show the console.
    response.setHeader('x-frame-options', 'DENY');
    // No text of the registry or of an idea on the disk of the browser.
    if (api) response.setHeader('cache-control', 'no-store');
    // Any page of the browser can reach this port, also by a name of its own that now resolves here.
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(host)) {
      // The words name the port of the server, and nothing of the request.
      return reply(response, 403, OWN_NAME.test(host) ? `forbidden: the console answers on its own port only, ${port}. `
        + `Through a tunnel, use ${port} on your side too, then open http://localhost:${port}/sessions` : 'forbidden');
    }
    if (origin !== undefined && origin !== `http://${host}`) return reply(response, 403, 'forbidden');
    // A `prefetch` of another page sends no `Origin`, and would still tell a run that exists from one that does not.
    if (api && from !== undefined && from !== 'same-origin' && from !== 'none') return reply(response, 403, 'forbidden');
    if (request.method !== 'GET') {
      response.setHeader('allow', 'GET');
      return reply(response, 405, 'method not allowed');
    }
    if (path === '/api/overview') return subscribe(response);
    // Whatever follows is for the registry, never for the files of the site.
    if (path.startsWith('/api/runs/')) {
      const address = path.match(/^\/api\/runs\/(S\d+)$/)?.[1];
      return address ? replyRun(response, address, readFailures) : reply(response, 404, 'not found');
    }
    if (path === '/api/costs') return replyCosts(response, estimates, readFailures);
    if (path === '/api/ideas') return replyIdeas(response, ideas, readFailures);
    // Only the revision of an idea is answered: no other file of a repository can be asked for.
    if (path.startsWith('/api/ideas/')) {
      const revision = path.slice('/api/ideas/'.length);
      const text = ideas.text(revision);
      return text === null ? reply(response, 404, 'not found') : reply(response, 200, text);
    }
    return answer(request, response, SESSION);
  });
  await listen(server, 'console', 4174, 'npm start');
  console.log(`console: Sessions: http://127.0.0.1:${server.address().port}/sessions`);
  console.log(`console: reads the registry in ${openRegistry().dir}`);
  if (!existsSync(join(ROOT, 'index.html'))) console.log('console: there is no built site: run `npm run build`');
}

if (import.meta.main) start();
