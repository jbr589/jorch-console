// What the queue needs that the registry does not hold: the setting of the slots, and the two reads of git of a waiting plan,
// as jorch makes them, the second one also for the level that the text of the plan of a run asks; the three calls on each
// repository that tell what it lacks; and, for the page of a run that was accepted, where its worktree and its plan are. This
// file runs git for nothing else, and writes nothing; `server/ideas.mjs` makes its own calls. A thread runs it, for all the
// plans at once, while the main thread waits: a read stays synchronous, and the calls without an answer are waited for
// together. The main thread alone says how long a call is waited for: so a read ends whatever becomes of git, which may outlive
// SIGKILL, and of the thread.
import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { MessageChannel, Worker, receiveMessageOnPort } from 'node:worker_threads';
import { levelInText } from './level.mjs';
import { isAside, lackCalls } from './repositories.mjs';

const LIMIT = 3000;
const textOf = new Map(); // by `textKey`, what is kept of a text read: it never changes
const textKey = (repo, revision) => `${repo}\n${revision}`;
const silent = new Map(); // by repository: when git may be called again there, after a call given up
const count = new Int32Array(new SharedArrayBuffer(4)); // of the answers sent: what the main thread sleeps on
let sent = 0; // the calls made: each has a number of its own, by which a late answer is known
let port = startThread(); // to the thread that runs git, started before the first read

// `config.json`, empty without one: { config }, or { problem } when it cannot be read.
export function readConfig(file) {
  let config;
  try {
    // Before the reading: a FIFO would hang it. A folder is told by the read itself.
    const stat = statSync(file);
    if (!stat.isFile() && !stat.isDirectory()) return { problem: 'it is not a file' };
    config = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return { config: {} };
    return { problem: error.code ? `it cannot be read (${error.code})` : 'it is not valid JSON' };
  }
  const object = config !== null && typeof config === 'object' && !Array.isArray(config);
  return object ? { config } : { problem: 'it does not hold a JSON object' };
}

/** The number of slots, from `config.json` in the folder of the registry; null, with what is wrong, when it cannot be read. */
export function readSlots(dir) {
  const file = join(dir, 'config.json');
  const unknown = (problem) => ({ total: null, file, problem });
  const { config, problem } = readConfig(file);
  if (problem) return unknown(problem);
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

// `level`: what the text asks, null when it has not been read.
const read = (more) => ({ changed: false, problem: null, requires: [], level: null, ...more });
const unanswered = (repo) => read({ problem: `git did not answer within 3 s in ${repo}: it is not called there again for one minute` });
const failed = ({ status, cause }, problem) => read({ problem: status === null ? `git cannot be run (${cause})` : problem });

// The ids of the line `requires` of the header, or null without that line.
function requires(text) {
  const line = text.replaceAll('\r\n', '\n').match(/^---\n([\s\S]*?)\n---(\n|$)/)?.[1].match(/^requires:(.*)$/m);
  return line ? line[1].split(',').map((id) => id.trim()).filter(Boolean) : null;
}

// What is kept of the text of a plan at `revision`, read once; else the answer of the call of git that has failed.
function* textAt(repo, revision) {
  const key = textKey(repo, revision);
  if (!textOf.has(key)) {
    const answer = yield ['cat-file', 'blob', revision];
    if (answer.status !== 0) return answer;
    textOf.set(key, { requires: requires(answer.stdout), level: levelInText(answer.stdout) });
  }
  return { status: 0, ...textOf.get(key) };
}

function* readPlan({ repo, trunk, path, revision }) {
  const first = yield ['rev-parse', '--verify', '--quiet', `refs/heads/${trunk}:${path}`];
  if (first.status === 1) return read({ changed: true, problem: `there is no ${path} on ${trunk}, or no branch ${trunk}` });
  if (first.status !== 0) return failed(first, `git finds no repository that it can read at ${repo}`);
  if (first.stdout.trim() !== revision) return read({ changed: true });
  const text = yield* textAt(repo, revision);
  if (text.status !== 0) return failed(text, `git cannot read the revision ${revision} in ${repo}`);
  const { requires: ids, level } = text;
  return ids ? read({ requires: ids, level }) : read({ problem: `the revision ${revision} has no line "requires" in its header`, level });
}

// None of the `GIT_*` of the server, which could name another repository; no lock of its own, and no network.
export const gitEnv = () => ({
  ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('GIT_'))),
  GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1',
});

// What each `{ repo, calls }` gives at its end, `calls` being a generator of the calls of git to make in `repo`; `lost(repo)`
// for the one of which a call is not made or is given up. From schema 6, git is never called in a folder that is not one (`isAside`).
function ask(jobs, lost, schema) {
  const env = gitEnv();
  const held = (repo) => performance.now() < (silent.get(repo) ?? 0);
  const answers = jobs.map((job) => lost(job.repo, job));
  const pending = new Map(); // by number, the calls sent and not answered, so in the order of their limits
  // The next call of a job, or its answer.
  const step = (job, result) => {
    const { value, done } = job.calls.next(result);
    if (done) answers[job.index] = value;
    if (done || held(job.repo) || (schema >= 6 && isAside(job.repo))) return;
    port ??= startThread();
    sent += 1;
    port?.postMessage({ id: sent, args: ['-C', job.repo, ...value], env });
    pending.set(sent, { job, until: performance.now() + LIMIT });
  };
  jobs.forEach(({ repo, calls }, index) => step({ repo, index, calls }));
  while (pending.size) {
    const seen = Atomics.load(count, 0);
    const got = port && receiveMessageOnPort(port)?.message;
    if (got) {
      const call = pending.get(got.id);
      // Else that of a call given up.
      if (pending.delete(got.id)) step(call.job, got);
      continue;
    }
    const [id, { job, until }] = pending.entries().next().value;
    const left = until - performance.now();
    if (left > 0) Atomics.wait(count, 0, seen, left);
    else {
      pending.delete(id);
      silent.set(job.repo, performance.now() + 60_000);
    }
  }
  // Also those read before the call that was given up.
  return answers.map((answer, index) => (held(jobs[index].repo) ? lost(jobs[index].repo, jobs[index]) : answer));
}

// One call, or none, whose answer is that of git.
function* once(args) {
  return args ? yield args : null;
}

/**
 * What git says of each plan `{ repo, trunk, path, revision }`: whether its file has changed, what stops the read, its `requires`;
 * and of each repository `{ path, trunk, root }`, its answers to `lackCalls`, null for one without. All are asked side by side.
 * `schema` is that of the registry.
 */
export function readQueue(plans, repositories, schema) {
  const jobs = [
    ...plans.map((plan) => ({ repo: plan.repo, calls: readPlan(plan) })),
    ...repositories.flatMap((one) => lackCalls(one).map((args) => ({ repo: one.path, calls: once(args), bare: true }))),
  ];
  const lost = (repo, job) => (job.bare ? null : unanswered(repo));
  const answers = ask(jobs, lost, schema);
  return {
    plans: answers.slice(0, plans.length),
    repositories: repositories.map((one, index) => answers.slice(plans.length + 3 * index, plans.length + 3 * index + 3)),
  };
}

/**
 * What the text of a plan at `revision` asks as a level, null when git cannot read it; no call for one that has been read.
 * `schema` is that of the registry.
 */
export function readLevel({ repo, revision, schema }) {
  // What is in memory needs no call: `ask` would lose it for a repository where git is not called for now.
  const text = textOf.get(textKey(repo, revision)) ?? ask([{ repo, calls: textAt(repo, revision) }], () => null, schema)[0];
  return text?.level ?? null;
}

/** The plans alone. */
export const readPlans = (plans) => readQueue(plans, []).plans;

// The commit that a worktree is at, then the branch checked out there, `HEAD` for none; null when git cannot say.
function* checkedOut() {
  const answer = yield ['rev-parse', 'HEAD', '--symbolic-full-name', 'HEAD'];
  if (answer.status !== 0) return null;
  const [head, branch] = answer.stdout.split('\n');
  return { head, branch };
}

// The revision of the file of a plan on the trunk; '' when the trunk has none, null when git cannot say.
function* onTrunk(trunk, file) {
  const answer = yield ['rev-parse', '--verify', '--quiet', `refs/heads/${trunk}:${file}`];
  if (answer.status === 1) return '';
  return answer.status === 0 ? answer.stdout.trim() : null;
}

/**
 * What jorch looks at before it merges on a yes: `at`, the commit and the branch of the worktree at `path`, and `revision`, that of
 * the plan `file` on the `trunk` of `repo`. `schema` is that of the registry.
 */
export function readMergeable({ path, repo, trunk, file, schema }) {
  const [at, revision] = ask([{ repo: path, calls: checkedOut() }, { repo, calls: onTrunk(trunk, file) }], () => null, schema);
  return { at, revision };
}
