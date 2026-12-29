// The ideas of the repositories, read from git when the page asks, as docs/live-views.md says. Unlike the plans, they make nobody
// wait: the calls are asynchronous, and their memory is apart, so that a git that does not answer here changes nothing for the plans.
import { spawn } from 'node:child_process';
import { gitEnv } from './queue.mjs';
import { isAside, namesOf, otherProblem, takenProblem } from './repositories.mjs';

const LIMIT = 3000;
const GRACE = 100; // the end of the limit, in which an answer that has come is taken
const MINUTE = 60_000;
const FOLDER = 'docs/ideas/';
const FORM = /^---\ntitle: ([^\n]*)\nsource: ([a-z]+)\nstate: (open|framed|abandoned)(?=\n|$)/;
const DAYS = ['log', '--first-parent', '--diff-merges=first-parent', '--root', '--no-renames', '--no-show-signature',
  '--diff-filter=A', '--name-only', '-z', '--format=%ct'];

/**
 * The repositories that jorch knows, each with how the page says it: its `title`, its `name` for `--repo`, and `acts`, the one on
 * which `jorch idea` acts. Before schema 6, that of the last orchestrator alone; from schema 6, each one, named when there are several.
 */
export const readRepos = (registry) => registry.read(({ all, get, schema }) => {
  const rows = all(`SELECT path, trunk${schema >= 6 ? ', label, root' : ''} FROM repo ORDER BY path`);
  const names = namesOf(schema >= 6 ? rows : []);
  const last = get('SELECT session.repo FROM lease JOIN session ON session.address = lease.session ORDER BY lease.id DESC LIMIT 1')?.repo;
  return {
    repos: rows.map(({ path, trunk, label, root }) => ({
      path, trunk, title: names.repository(path), name: names.several ? label : null, acts: schema >= 6 ? path : (last ?? null),
      // With several, a folder may hold another repository than the one of the row: its ideas are not those of this one.
      root: names.several ? root : null,
      // By which its ideas are kept from one read to the next, however many repositories there are: a folder may hold another one.
      ...(schema >= 6 && { first: root }),
      // By which the page keeps what its reader has ticked or opened: none of it changes when a second repository comes. The short
      // name is in it for a clone, which has the same first commit and may take the path.
      key: JSON.stringify(schema >= 6 ? [path, label, root] : [path]),
      // From schema 6, a path with `//` is no folder. It stays on the server.
      ...(schema >= 6 && isAside(path) && { aside: true }),
    })),
  };
});

// One call. `status` is null when git cannot be run, for the reason `cause`, or with `late` when the call is given up: the limit is
// that of the server, whatever becomes of the process, which may outlive SIGKILL.
export function git(repo, args, input) {
  return new Promise((resolve) => {
    let timer;
    const done = (result) => {
      clearTimeout(timer);
      resolve(result);
    };
    let child;
    const out = [];
    try {
      child = spawn('git', ['-C', repo, ...args], { env: gitEnv(), stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'ignore'] });
    } catch (error) {
      return done({ status: null, cause: error.code });
    }
    child.on('error', (error) => done({ status: null, cause: error.code }));
    child.on('close', (status, signal) => done({ status, cause: signal, stdout: Buffer.concat(out) }));
    child.stdout?.on('data', (chunk) => out.push(chunk));
    child.stdin?.on('error', () => {}); // a git that ends before it has read all
    child.stdin?.end(input);
    timer = setTimeout(() => {
      // `readPlans` may have held the server all this time: what has come meanwhile is taken before the call is given up.
      timer = setTimeout(() => {
        child.kill('SIGKILL');
        child.stdin?.destroy();
        child.stdout?.destroy();
        child.unref();
        done({ status: null, late: true });
      }, GRACE);
    }, LIMIT - GRACE);
  });
}

// The texts of an answer of `cat-file --batch`, cut by their sizes in bytes, without the revisions that are `missing` or no blob;
// null when the answer is cut short.
export function texts(stdout, revisions) {
  const found = new Map();
  let at = 0;
  for (const revision of revisions) {
    const line = stdout.indexOf('\n', at);
    if (line < 0) return null;
    const head = stdout.toString('latin1', at, line);
    at = line + 1;
    if (/ (missing|ambiguous)$/.test(head)) continue;
    const [, type, size] = head.match(/^[0-9a-f]+ (\w+) (\d+)$/) ?? [];
    const end = at + Number(size);
    if (!(end < stdout.length)) return null;
    if (type === 'blob') found.set(revision, stdout.toString('utf8', at, end));
    at = end + 1;
  }
  return found;
}

// What a file holds. One of another form is an open idea all the same, without a title.
function idea(text) {
  const head = text.match(FORM);
  if (!head) return { title: null, source: null, state: 'open', body: text };
  const fifth = text.slice(head[0].length).match(/^\n---(\n|$)/);
  return { title: head[1], source: head[2], state: head[3], body: fifth ? text.slice(head[0].length + fifth[0].length) : text };
}

const files = (tree) => tree.split('\0').flatMap((line) => {
  const [, revision, path] = line.match(/^\d+ blob ([0-9a-f]+)\t(.*)$/s) ?? [];
  return path?.endsWith('.md') ? [{ name: path.slice(FOLDER.length, -3), path, revision }] : [];
});

// By path, the time when each file last came to the trunk: the latest commit comes first, each time before its files.
function arrivals(log) {
  const found = new Map();
  let at;
  for (const token of log.split('\0')) {
    if (/^\d+$/.test(token)) at = token * 1000;
    else {
      const path = token.replace(/^\n/, '');
      if (path && !found.has(path)) found.set(path, at);
    }
  }
  return found;
}

export function ideasReader() {
  const known = new Map(); // by repository, trunk and first commit, what is kept from one read to the next
  let last = []; // those of the last read

  // Null when the call has an answer, else the words on what failed.
  function wrong(result, repo, refused) {
    if (result.status === 0) return null;
    if (result.late) return `git did not answer within 3 s in ${repo}: it is not called there again for one minute`;
    return result.status === null ? `git cannot be run (${result.cause})` : refused;
  }

  // The three reads. What fails leaves what was read before. `tree`, the answer of `ls-tree` at the last whole success, is forgotten
  // when one of the two other reads fails, so that they are made again.
  async function look(state, repo, trunk, root) {
    const failed = (problem) => Object.assign(state, { problem, days: null });
    if (performance.now() < state.silent) return failed(wrong({ late: true }, repo));
    const quiet = (result) => {
      if (result.late) state.silent = performance.now() + MINUTE;
      return result;
    };
    // The first commit is asked for beside the files, at each request: only its absence says that another repository stands there.
    const [first, tree] = await Promise.all([
      root ? git(repo, ['rev-parse', '--verify', '--quiet', `${root}^{commit}`]).then(quiet) : null,
      git(repo, ['ls-tree', '-r', '-z', `refs/heads/${trunk}`, FOLDER]).then(quiet),
    ]);
    // Nothing of what the other one holds, nor of what was read before it came.
    if (first?.status === 1) {
      return Object.assign(state, { tree: null, texts: new Map(), arrived: new Map(), ideas: [], read: false, days: null, problem: otherProblem(repo) });
    }
    const refused = wrong(first?.late ? first : tree, repo, `git finds no branch ${trunk} that it can read in ${repo}`);
    if (refused) return failed(refused);
    const listed = tree.stdout.toString();
    if (listed === state.tree) return Object.assign(state, { problem: null, days: null });
    state.tree = null;
    const found = files(listed);
    const unread = [...new Set(found.map((file) => file.revision))].filter((revision) => !state.texts.has(revision));
    const [cat, log] = await Promise.all([
      unread.length ? git(repo, ['cat-file', '--batch'], unread.map((revision) => `${revision}\n`).join('')).then(quiet) : null,
      performance.now() < state.silentLog ? null : git(repo, [...DAYS, `refs/heads/${trunk}`, '--', FOLDER]),
    ]);
    if (log?.late) state.silentLog = performance.now() + MINUTE;
    const read = cat?.status === 0 ? texts(cat.stdout, unread) : null;
    // Here one text that is not there fails the whole read.
    if (cat && !(read && read.size === unread.length)) return failed(wrong(cat, repo) ?? `git cannot read the ideas in ${repo}`);
    for (const [revision, text] of read ?? []) state.texts.set(revision, idea(text));
    const whole = log?.status === 0;
    const days = whole ? arrivals(log.stdout.toString()) : state.arrived;
    state.arrived = new Map(found.flatMap(({ path }) => (days.has(path) ? [[path, days.get(path)]] : [])));
    state.texts = new Map(found.map(({ revision }) => [revision, state.texts.get(revision)]));
    state.ideas = found.map(({ name, path, revision }) => {
      const { title, source, state: its } = state.texts.get(revision);
      return { name, revision, title, source, state: its, at: state.arrived.get(path) ?? null };
    }).sort((a, b) => (a.at ?? Number.MAX_VALUE) - (b.at ?? Number.MAX_VALUE));
    state.read = true;
    state.problem = null;
    state.tree = whole ? listed : null;
    state.days = whole ? null : !log || log.late ? 'git did not answer within 3 s: it is asked for them again in one minute'
      : log.status === null ? `git cannot be run (${log.cause})` : 'git fails';
  }

  // Two requests at once read a repository once.
  async function one(state, { path, trunk, root }) {
    state.pending ??= look(state, path, trunk, root).finally(() => (state.pending = null));
    await state.pending;
    const { problem, days, read, ideas } = state;
    return { path, problem, days, read, ideas };
  }

  return {
    /**
     * For each `{ path, trunk, root, first, aside }`, its ideas as the page gets them; `root`, the first commit that the folder
     * has to hold, to be asked of git; `first`, that of the row, by which its ideas are kept; `aside`, that its path is no folder.
     */
    read(repos) {
      last = repos.map(({ path, trunk, first }) => {
        const key = `${path}\n${trunk}\n${first ?? ''}`;
        if (!known.has(key)) {
          known.set(key, { tree: null, texts: new Map(), arrived: new Map(), ideas: [], read: false, problem: null, days: null, silent: 0, silentLog: 0 });
        }
        return known.get(key);
      });
      // git is never called where another repository stands: its row has no folder.
      return Promise.all(repos.map((repo, index) => (repo.aside
        ? { path: repo.path, problem: takenProblem(repo.path), days: null, read: false, ideas: [] } : one(last[index], repo))));
    },
    /** The text of an idea of the last read, without the five lines of its form; null for any other revision. */
    text(revision) {
      return last.find((state) => state.texts.has(revision))?.texts.get(revision).body ?? null;
    },
  };
}
