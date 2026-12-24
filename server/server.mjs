// The server of the console, on the loopback address only: the built site, the overview of the registry, pushed as it
// changes, and one run when it is asked for. node server/server.mjs (PORT, 4174 by default).
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import lock from '../content/registry.lock.json' with { type: 'json' };
import { answer, listen, reply, ROOT } from '../scripts/serve.mjs';
import { readOverview } from './overview.mjs';
import { openRegistry } from './registry.mjs';
import { readRun } from './run.mjs';

// The addresses of the sessions have no page of their own.
const SESSION = /^\/sessions\/S\d+\/?$/;

// The words of each state, from the SQL of the lock, and those that are observed and not stored.
const words = (table) => lock.sql.table[table].match(/state IN \(([^)]*)\)/)[1].match(/[^']+(?='(?:,|$))/g);
const STATES = {
  session: [...words('session'), 'failed-start', 'interrupted', 'waiting', 'handing-over'],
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

// One loop for all the clients, which runs only while there is one.
function overviewFeed() {
  const registry = openRegistry();
  const clients = new Map(); // by connection, the response of its feed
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
      // A busy registry tells nothing: what was known stays.
      if (status === 'busy') return;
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

  // When it is not due, a message goes out only if it says something new.
  function send(due) {
    const data = `data: ${JSON.stringify(message)}\n\n`;
    if (!due && data === sent) return;
    sent = data;
    // Each message is whole: a client that has not taken the last one does without this one, rather than have them pile up.
    for (const client of clients.values()) if (!client.writableNeedDrain) client.write(data);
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
    clients.set(socket, response);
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

// Its own connection, closed before the answer goes out: between two requests there is nobody to keep it open for.
function replyRun(response, address, failures) {
  const send = (status, body) => reply(response, status, JSON.stringify(body), 'application/json; charset=utf-8');
  const registry = openRegistry();
  let result = { status: 'unreadable' }; // what stays of a read that throws
  try {
    result = readRun(registry, address);
    // As for the feed: a busy registry tells nothing.
    if (result.status !== 'busy') failures.clear();
  } catch (error) {
    failures.tell(error);
  } finally {
    registry.close();
  }
  const { status, value } = result;
  if (status !== 'ok') return send(503, { status });
  return value ? send(200, value) : reply(response, 404, 'not found');
}

// No handler of SIGINT and SIGTERM: by default they end the process at once, whoever is connected.
async function start() {
  // A reader of the output may leave, as `less` does: what is written to it after that is lost, and the server goes on.
  for (const output of [process.stdout, process.stderr]) output.on('error', () => {});
  const subscribe = overviewFeed();
  const runFailures = failureLog();
  const server = createServer((request, response) => {
    const { host, origin } = request.headers;
    const { port } = server.address();
    // Any page of the browser can reach this port, also by a name of its own that now resolves here.
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(host)) return reply(response, 403, 'forbidden');
    if (origin !== undefined && origin !== `http://${host}`) return reply(response, 403, 'forbidden');
    if (request.method !== 'GET') {
      response.setHeader('allow', 'GET');
      return reply(response, 405, 'method not allowed');
    }
    const path = request.url.split('?')[0];
    if (path === '/api/overview') return subscribe(response);
    // Whatever follows is for the registry, never for the files of the site.
    if (path.startsWith('/api/runs/')) {
      const address = path.match(/^\/api\/runs\/(S\d+)$/)?.[1];
      return address ? replyRun(response, address, runFailures) : reply(response, 404, 'not found');
    }
    return answer(request, response, SESSION);
  });
  await listen(server, 'console', 4174, 'npm start');
  if (!existsSync(join(ROOT, 'index.html'))) console.log('console: there is no built site: run `npm run build`');
}

if (import.meta.main) start();
