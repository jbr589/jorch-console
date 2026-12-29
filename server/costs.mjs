// What each closed session has cost, for the page Costs, as `jorch cost --json` says it (src/cost.mjs of jorch): the tables are
// read once and grouped in memory. The estimate of a run is that of the text that ran, read from git apart, as docs/live-views.md
// says: what git does not give takes nothing from the amounts.
import { handoverRows, lineOf } from './handover.mjs';
import { git, texts } from './ideas.mjs';
import { taskFields } from './level.mjs';
import { isAside } from './repositories.mjs';

const MINUTE = 60_000;

// The rows, in the transaction of the reader. Nothing of a table or a column that came after schema 2 is asked before 7.
function rows({ all, schema }) {
  if (schema < 7) return null;
  return {
    sessions: all('SELECT address, name, repo, type, state, cost, closed_at FROM session ORDER BY closed_at DESC, rowid DESC'),
    handovers: handoverRows({ all, schema }),
    runs: all('SELECT session, revision FROM run'),
    repos: all('SELECT path, label FROM repo'),
    talked: all('SELECT DISTINCT session FROM transcript'),
    done: all("SELECT session, max(at) AS at FROM report WHERE verdict = 'done' GROUP BY session"),
    // One scan: `event` has no index. An event without an object, as a claim, is of its actor, and does not start a session.
    events: all(`SELECT ifnull(object, actor) AS address, min(iif(object IS NULL, NULL, at)) AS since,
      group_concat(iif(act IN ('resume', 'reopen', 'claim'), act, NULL), ' ' ORDER BY id) AS acts FROM event GROUP BY 1`),
  };
}

// As the column has it: null when it is not read yet, `{}` when it cannot be known, also for a text that is no such thing.
function parsed(text) {
  if (text === null) return null;
  try {
    const cost = JSON.parse(text);
    return cost && typeof cost === 'object' ? cost : {};
  } catch {
    return {};
  }
}

// The costs of several sessions as one, as `sum` of jorch: null as long as none is read, `{}` when none can be.
function sum(costs) {
  const known = costs.filter((cost) => cost?.models && typeof cost.models === 'object');
  if (!known.length) return costs.includes(null) ? null : {};
  const add = (key) => known.reduce((all, cost) => all + (Number.isFinite(cost[key]) ? cost[key] : 0), 0);
  const models = {};
  for (const [model, usd] of known.flatMap((cost) => Object.entries(cost.models))) models[model] = (models[model] ?? 0) + usd;
  const usd = known.some((cost) => Number.isFinite(cost.usd)) ? add('usd') : null;
  const whole = known.length === costs.length && known.every((cost) => cost.whole === true);
  return { usd, models, whole, ...(known.every((cost) => 'read' in cost) && { read: add('read'), written: add('written') }) };
}

// The closed sessions that have a conversation, the last closed first; a run that was handed over is one, at its last session.
// `text`, of a run: where the text that ran is; it does not go out.
function entries({ sessions, handovers, runs, repos, talked, done, events }) {
  const byAddress = new Map(sessions.map((one) => [one.address, one]));
  const spoke = new Set(talked.map((one) => one.session));
  const revisions = new Map(runs.map((one) => [one.session, one.revision]));
  const labels = new Map(repos.map((one) => [one.path, one.label]));
  const reported = new Map(done.map((one) => [one.session, one.at]));
  const seen = new Map(events.map((one) => [one.address, one]));
  const relieved = new Set(handovers.filter((one) => one.state === 'transferred').map((one) => one.outgoing));
  const listed = sessions.filter((one) => one.state === 'closed' && spoke.has(one.address)
    && !(one.type === 'run' && relieved.has(one.address)));
  return listed.map(({ address, name, type, repo, closed_at: closedAt }) => {
    const revision = type === 'run' ? revisions.get(address) : undefined; // one that never took over has no run
    const line = revision === undefined ? [address] : lineOf(handovers, address);
    // In the order of their addresses, as jorch puts their acts side by side.
    const acts = line.toSorted().map((one) => seen.get(one)?.acts).filter(Boolean).join(' ');
    const reopened = acts.includes('reopen claim');
    const starts = line.map((one) => seen.get(one)?.since).filter((at) => at != null);
    const ends = line.map((one) => reported.get(one)).filter((at) => at != null);
    const end = ends.length ? Math.max(...ends) : closedAt;
    const minutes = reopened || !starts.length || !end ? null : Math.round((end - Math.min(...starts)) / MINUTE);
    const costs = line.filter((one) => spoke.has(one) && byAddress.has(one)).map((one) => parsed(byAddress.get(one).cost));
    return {
      address, name, type, repo: labels.get(repo) ?? null, closedAt, minutes, reopened, cost: sum(costs),
      page: revision !== undefined, ...(revision !== undefined && { text: { repo, revision } }),
    };
  });
}

/** The outcome of one read of `registry`; with `ok`, its value is `{ kept, sessions }`: before schema 7, no cost is kept. */
export function readCosts(registry) {
  const result = registry.read(rows);
  if (result.status !== 'ok') return result;
  return { status: 'ok', value: result.value ? { kept: true, sessions: entries(result.value) } : { kept: false, sessions: [] } };
}

// `40 min, 3 $` as { minutes, usd }; null when there is none; what cannot be read, as it is: as `estimateOf` of jorch.
function estimateOf(text) {
  const [, minutes, usd] = /^(\d{1,9}) min, (\d{1,9}(?:\.\d{1,6})?) \$$/.exec(text ?? '') ?? [];
  return minutes ? { minutes: Number(minutes), usd: Number(usd) } : text;
}

/**
 * Gives to each run of `sessions` the `estimate` of the text that ran, none when that text cannot be had. A text is read once for
 * the life of the server, also when git no longer has it. A call given up is not made again in that repository for one minute.
 */
export function estimatesReader() {
  const known = new Map(); // by repository and revision: `{ estimate }`, or `{}` for a text that git does not have
  const repos = new Map(); // by repository: the call on its way, and until when there is none
  const told = new Set();
  const tell = (text) => {
    if (!told.has(text)) console.error(`jorch console: ${text}`);
    told.add(text);
  };

  async function call(state, repo, revisions) {
    const result = await git(repo, ['cat-file', '--batch'], revisions.map((revision) => `${revision}\n`).join(''));
    const found = result.status === 0 ? texts(result.stdout, revisions) : null;
    if (result.late) state.silent = performance.now() + MINUTE;
    if (!found) return tell(`the estimates of the plans cannot be read: git ${result.late ? 'did not answer' : 'fails'} in ${repo}`);
    for (const revision of revisions) {
      const text = found.get(revision);
      if (text === undefined) tell(`the estimate of a plan cannot be read: ${repo} has no text ${revision}`);
      const field = text === undefined ? null : taskFields(text);
      known.set(`${repo}\n${revision}`, field ? { estimate: estimateOf(field('estimate')) } : {});
    }
  }

  async function read(repo, revisions) {
    if (!repos.has(repo)) repos.set(repo, { pending: null, silent: 0 });
    const state = repos.get(repo);
    while (state.pending) await state.pending; // two requests at once read a text once
    if (performance.now() < state.silent) return;
    // What goes to git is a line: anything else than a name of an object would shift the answers.
    const unread = revisions.filter((revision) => !known.has(`${repo}\n${revision}`)).filter((revision) => {
      if (/^[0-9a-f]+$/.test(revision)) return true;
      tell(`the estimate of a plan cannot be read: ${JSON.stringify(revision)} is no revision, in ${repo}`);
      return false;
    });
    if (!unread.length) return;
    state.pending = call(state, repo, unread).finally(() => (state.pending = null));
    await state.pending;
  }

  return async (sessions) => {
    const wanted = new Map();
    for (const { text } of sessions) {
      // git is never called where another repository stands.
      if (!text || isAside(text.repo)) continue;
      wanted.set(text.repo, (wanted.get(text.repo) ?? new Set()).add(text.revision));
    }
    await Promise.all([...wanted].map(([repo, revisions]) => read(repo, [...revisions])));
    return sessions.map(({ text, ...session }) => ({ ...session, ...(text && known.get(`${text.repo}\n${text.revision}`)) }));
  };
}
