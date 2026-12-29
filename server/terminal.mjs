// The console in the terminal: the keys, the drawing, the window that Enter opens and the thread of the reads. It reads the
// registry as the server does, and runs one command of jorch only, `jorch show`, on the key of the human.
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync, writeSync } from 'node:fs';
import { constants } from 'node:os';
import { Worker } from 'node:worker_threads';
import { MIN_COLS, MIN_ROWS, choose, entries, keysIn, move, render } from './screen.mjs';

// The other screen of the terminal, without cursor nor wrap: what was there comes back as it was.
const TAKE = '\x1b[?1049h\x1b[?25l\x1b[?7l';
const GIVE = '\x1b[0m\x1b[?7h\x1b[?25h\x1b[?1049l';

const { stdin, stdout } = process;
if (!stdin.isTTY || !stdout.isTTY) {
  console.error('jorch console: the terminal screen needs a terminal on its input and its output.');
  process.exit(1);
}

const color = !process.env.NO_COLOR;

let message = null; // the last one of the reads
let stale = true; // no message of the reads that run has come yet
let started = 0; // when these reads have started
let choice = { key: null, index: 0 };
let top = 0;
let notice = '';
let pending = ''; // the start of an escape sequence
let drawn = '';
let reads = null; // the thread whose messages count
let thread = null; // the last one started
let onScreen = false;
let child = null; // `jorch show`
let stopped = null; // the signal to leave with, and what it was sent to, once the window has ended
let leaving = false;

// What the screen is drawn from. Until a message of the reads that run, the former one is not shown as live.
const shown = () => (stale
  ? { overview: null, readAt: null, ...message, status: 'connecting', received: started }
  : message);

function draw() {
  if (!onScreen || leaving) return;
  const { columns: cols, rows } = stdout;
  const frame = render({ message: shown(), choice, top, notice, cols, rows, now: Date.now(), color });
  ({ choice, top } = frame);
  const rest = frame.lines.length < rows ? `\x1b[${frame.lines.length + 1};1H\x1b[J` : '';
  // Each line at its place, and no new line: the screen cannot scroll.
  const out = frame.lines.map((line, index) => `\x1b[${index + 1};1H${line}\x1b[K`).join('') + rest;
  if (out !== drawn) stdout.write(drawn = out);
}

function take() {
  stdin.setRawMode(true);
  stdin.resume();
  stdout.write(TAKE);
  onScreen = true;
  drawn = '';
}

// To the shell, or to the window: never fails, the terminal may be gone. At its end, Node puts back the settings that it has found
// at its start, whatever a window has made of them.
function give() {
  if (onScreen) {
    onScreen = false;
    try {
      writeSync(1, GIVE);
    } catch {
      // nobody to give it back to
    }
  }
  try {
    stdin.setRawMode(false);
  } catch {
    // as above
  }
}

// The processes that this one has started, and theirs, the deepest first.
function descendants(pid) {
  try {
    return readdirSync(`/proc/${pid}/task`)
      .flatMap((task) => readFileSync(`/proc/${pid}/task/${task}/children`, 'utf8').split(' ').filter(Boolean).map(Number))
      .flatMap((one) => [...descendants(one), one]);
  } catch {
    return []; // gone since
  }
}

function signalAll(pids, signal) {
  for (const pid of pids) {
    try {
      process.kill(pid, signal);
    } catch {
      // gone since
    }
  }
}

async function leave(code, error) {
  if (leaving) return;
  leaving = true;
  give();
  stdin.pause();
  // A git that does not answer would outlive the console. The reads may start another one while the first are ended: their
  // thread is ended, then what it has started meanwhile.
  signalAll(descendants(process.pid), 'SIGKILL');
  if (thread) await within(thread.terminate(), 300);
  signalAll(descendants(process.pid), 'SIGKILL');
  if (error) {
    try {
      writeSync(2, `jorch console: ${error.stack ?? error}\n`);
    } catch {
      // as above
    }
  }
  process.exit(code);
}

function startReads() {
  // Its output is not let through: it would be written over the screen.
  const worker = new Worker(new URL('./terminal-reads.mjs', import.meta.url), { workerData: { reads: true, message }, stdout: true, stderr: true });
  worker.stdout.resume();
  worker.stderr.resume();
  worker.on('message', (said) => {
    if (worker !== reads || !said.message) return;
    message = { ...said.message, received: Date.now() };
    stale = false;
    draw();
  });
  worker.on('error', (error) => worker === reads && leave(1, error));
  worker.on('exit', () => worker === reads && leave(1, new Error('the reads have stopped')));
  reads = thread = worker;
  stale = true;
  started = Date.now();
}

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const alive = (pid) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const within = (promise, ms) => new Promise((resolve) => {
  const timer = setTimeout(resolve, ms, false);
  promise.then(() => {
    clearTimeout(timer);
    resolve(true);
  });
});

// The registry is closed once the thread says so. A read that waits for git is not waited for: the git is ended. One that waits
// for something else is given up with its thread, so that the window always opens.
async function stopReads() {
  const worker = reads;
  reads = null;
  const closed = new Promise((resolve) => {
    worker.on('message', (said) => said.closed && resolve());
    worker.on('exit', resolve);
  });
  worker.postMessage('close');
  for (let waited = 0; waited < 2000; waited += 100) {
    if (await within(closed, 100)) return;
    if (waited >= 100) signalAll(descendants(process.pid), 'SIGKILL');
  }
  worker.unref();
  worker.terminate();
}

// What `jorch show` has to say when it has not opened the window, else nothing.
function show(address) {
  return new Promise((resolve) => {
    const failed = (error) => resolve(error.code === 'ENOENT' ? `jorch is not found on your PATH: the window of ${address} is not opened.`
      : `jorch cannot be run (${error.code}).`);
    try {
      // No shell. It has the terminal, and its error stream is kept.
      child = spawn('jorch', ['show', address], { stdio: ['inherit', 'inherit', 'pipe'] });
    } catch (error) {
      failed(error);
      return;
    }
    let said = '';
    child.on('error', failed);
    child.stderr.setEncoding('utf8').on('data', (data) => (said = (said + data).slice(0, 4000)));
    child.stderr.on('error', () => {});
    const ended = new Promise((done) => child.stderr.once('close', done));
    child.on('exit', async (status, signal) => {
      // What it has left behind may hold its error stream open: not waited for.
      await within(ended, 200);
      child.stderr.destroy();
      resolve(status === 0 ? '' : said.trim()
        || `jorch show ${address} ${signal ? `was stopped by ${signal}` : `ended with status ${status}`} and said nothing.`);
    });
  });
}

async function openWindow(address) {
  // The keys are no longer read: else some of those of the window would be taken from it.
  stdin.pause();
  pending = '';
  notice = `Opening the window of ${address}…`;
  draw();
  await stopReads();
  if (leaving) return; // a signal has come meanwhile
  give();
  const refused = await show(address);
  child = null;
  if (stopped) {
    // What jorch ran has the terminal until it has ended: a moment to give it back by itself.
    for (let left = 20; left && stopped.tree.some(alive); left -= 1) await pause(50);
    signalAll(stopped.tree, 'SIGKILL');
    await leave(stopped.code);
  }
  if (leaving) return;
  notice = refused;
  take();
  startReads();
  draw();
}

// True once the console leaves or a window is being opened: the keys that follow are not for it.
function press(key, list) {
  if (key === 'quit') {
    leave(0);
    return true;
  }
  if (key === 'up' || key === 'down') {
    notice = '';
    choice = move(list, choice, key === 'up' ? -1 : 1);
  }
  // Nothing is opened that cannot be seen to be chosen.
  if (key !== 'enter' || stdout.columns < MIN_COLS || stdout.rows < MIN_ROWS) return false;
  const entry = list[choose(list, choice).index];
  if (!entry) return false;
  if (entry.open) {
    openWindow(entry.open);
    return true;
  }
  notice = entry.commands?.length ? 'This entry has no window: the command to type is in its detail.' : 'This entry has no window.';
  return false;
}

// A rejection that nothing catches comes here too.
process.on('uncaughtException', (error) => leave(1, error));
process.on('exit', give);
for (const signal of ['SIGINT', 'SIGQUIT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    const code = 128 + constants.signals[signal];
    if (!child) {
      leave(code);
      return;
    }
    // Ctrl+C in the window, before it takes the keys, is for jorch alone.
    if (signal === 'SIGINT' || signal === 'SIGQUIT') return;
    // jorch, and what it runs in the terminal, end before the terminal is given back.
    const tree = [...descendants(child.pid), child.pid];
    stopped = { code, tree };
    signalAll(tree, signal);
    setTimeout(() => signalAll(tree, 'SIGKILL'), 2000);
  });
}
// The terminal has gone away.
stdout.on('error', () => {
  onScreen = false;
  leave(1);
});
stdin.on('error', () => leave(1));
stdin.on('end', () => leave(1));
stdout.on('resize', () => {
  if (!onScreen) return;
  drawn = '';
  stdout.write('\x1b[2J');
  draw();
});

stdin.setEncoding('utf8');
stdin.on('data', (chunk) => {
  const read = keysIn(pending, chunk);
  pending = read.pending;
  const list = entries(shown()?.overview, Date.now());
  for (const key of read.keys) if (press(key, list)) return;
  draw();
});

take();
startReads();
draw();
// The durations go on without a read, and a silence of the reads is told.
setInterval(draw, 5000);
