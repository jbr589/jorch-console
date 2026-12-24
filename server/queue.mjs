// What the queue needs that the registry does not hold: the setting of the slots, and the two reads of git of a waiting plan,
// as jorch makes them. git is run for nothing else, and writes nothing. A thread runs it, for all the plans at once, while the main
// thread waits: a read stays synchronous, and the calls without an answer are waited for together. The main thread alone says how
// long a call is waited for: so a read ends whatever becomes of git, which may outlive SIGKILL, and of the thread.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads';

const LIMIT = 3000;
const requiresOf = new Map(); // by repository and revision: a text that has been read never changes
const silent = new Map(); // by repository: when git may be called again there, after a call given up
const count = new Int32Array(new SharedArrayBuffer(4)); // of the answers sent: what the main thread sleeps on
let sent = 0; // the calls made: each has a number of its own, by which a late answer is known
let port = startThread(); // to the thread that runs git, started before the first read

/** The number of slots, from `config.json` in the folder of the registry; null, with what is wrong, when it cannot be read. */
export function readSlots(dir) {
  const file = join(dir, 'config.json');
  const unknown = (problem) => ({ total: null, file, problem });
  let config;
  try {
    config = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { total: 3, file, problem: null };
    return unknown(error.code ? `it cannot be read (${error.code})` : 'it is not valid JSON');
  }
  if (config === null || typeof config !== 'object' || Array.isArray(config)) return unknown('it does not hold a JSON object');
  const { slots = 3 } = config;
  return Number.isInteger(slots) && slots > 0 ? { total: slots, file, problem: null } : unknown('its "slots" is not a whole number above 0');
}

// What the thread runs, given to it as a text: it needs no file, which may be another one hours after the start of the server.
// Each call is answered, also the one that cannot be made, as with a null byte in its text; not the one that it ends itself,
// which is only to leave no process behind: the main thread has given it up.
function runGit(limit) {
  const { execFile } = process.getBuiltinModule('node:child_process');
  const { port, count } = process.getBuiltinModule('node:worker_threads').workerData;
  port.on('message', ({ id, args, env }) => {
    const answer = (result) => {
      port.postMessage({ id, ...result });
      Atomics.add(count, 0, 1);
      Atomics.notify(count, 0);
    };
    const options = { env, encoding: 'utf8', timeout: limit, killSignal: 'SIGKILL', maxBuffer: 2 ** 24 };
    try {
      execFile('git', args, options, (error, stdout) => {
        if (!error || typeof error.code === 'number') return answer({ status: error?.code ?? 0, stdout });
        // A call that git has not ended by itself has no status.
        if (error.code || !error.killed) answer({ status: null, cause: error.code ?? error.signal });
      }).stdin?.end();
    } catch (error) {
      answer({ status: null, cause: error.code });
    }
  });
}

// Nothing without a thread: its calls are given up, as those of a git that does not answer.
function startThread() {
  try {
    const { port1, port2 } = new MessageChannel();
    // With none of the flags of this process, of which some, as `--input-type`, stop a thread from starting.
    const options = { eval: true, execArgv: [], workerData: { port: port2, count }, transferList: [port2] };
    const thread = new Worker(`(${runGit})(${LIMIT})`, options);
    // Without a listener, its failure would end the process.
    thread.on('error', () => {});
    // The next call starts another one.
    thread.on('exit', () => (port = undefined));
    thread.unref();
    return port1;
  } catch {
    return undefined;
  }
}

const read = (more) => ({ changed: false, problem: null, requires: [], ...more });
const unanswered = (repo) => read({ problem: `git did not answer within 3 s in ${repo}: it is not called there again for one minute` });
const failed = ({ status, cause }, problem) => read({ problem: status === null ? `git cannot be run (${cause})` : problem });

// The ids of the line `requires` of the header, or null without that line.
function requires(text) {
  const line = text.replaceAll('\r\n', '\n').match(/^---\n([\s\S]*?)\n---(\n|$)/)?.[1].match(/^requires:(.*)$/m);
  return line ? line[1].split(',').map((id) => id.trim()).filter(Boolean) : null;
}

function* readPlan({ repo, trunk, path, revision }) {
  const first = yield ['rev-parse', '--verify', '--quiet', `refs/heads/${trunk}:${path}`];
  if (first.status === 1) return read({ changed: true, problem: `there is no ${path} on ${trunk}, or no branch ${trunk}` });
  if (first.status !== 0) return failed(first, `git finds no repository that it can read at ${repo}`);
  if (first.stdout.trim() !== revision) return read({ changed: true });
  const key = `${repo}\n${revision}`;
  if (!requiresOf.has(key)) {
    const second = yield ['cat-file', 'blob', revision];
    if (second.status !== 0) return failed(second, `git cannot read the revision ${revision} in ${repo}`);
    requiresOf.set(key, requires(second.stdout));
  }
  const ids = requiresOf.get(key);
  return ids ? read({ requires: ids }) : read({ problem: `the revision ${revision} has no line "requires" in its header` });
}

/** What git says of each plan `{ repo, trunk, path, revision }`: whether its file has changed, what stops the read, its `requires`. */
export function readPlans(plans) {
  // None of the `GIT_*` of the server, which could name another repository; no lock of its own, and no network.
  const env = {
    ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
    GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1',
  };
  const held = (repo) => performance.now() < (silent.get(repo) ?? 0);
  const answers = plans.map(({ repo }) => unanswered(repo)); // what stays of a plan of which a call is not made or is given up
  const pending = new Map(); // by number, the calls sent and not answered, so in the order of their limits
  // The next call of a plan, or its answer.
  const step = (plan, result) => {
    const { value, done } = plan.calls.next(result);
    if (done) answers[plan.index] = value;
    if (done || held(plan.repo)) return;
    port ??= startThread();
    sent += 1;
    port?.postMessage({ id: sent, args: ['-C', plan.repo, ...value], env });
    pending.set(sent, { plan, until: performance.now() + LIMIT });
  };
  plans.forEach((plan, index) => step({ repo: plan.repo, index, calls: readPlan(plan) }));
  while (pending.size) {
    const seen = Atomics.load(count, 0);
    const got = port && receiveMessageOnPort(port)?.message;
    if (got) {
      const call = pending.get(got.id);
      // Else that of a call given up.
      if (pending.delete(got.id)) step(call.plan, got);
      continue;
    }
    const [id, { plan, until }] = pending.entries().next().value;
    const left = until - performance.now();
    if (left > 0) Atomics.wait(count, 0, seen, left);
    else {
      pending.delete(id);
      silent.set(plan.repo, performance.now() + 60_000);
    }
  }
  // Also those read before the call that was given up.
  return answers.map((answer, index) => (held(plans[index].repo) ? unanswered(plans[index].repo) : answer));
}
