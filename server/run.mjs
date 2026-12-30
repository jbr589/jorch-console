// One run for its page: what the registry keeps of it, from its go to its closure, in one read. A handover gives the run to another
// session: the page is at the address of the one that has it now, with what the former ones have left.
import { acceptanceOf, standingYeses } from './acceptance.mjs';
import { SETTLED, decided, isClosing, orchestratorOf } from './closing.mjs';
import { questionOf } from './gates.mjs';
import { handoverOf, handoverRows, heirOf, lineOf, observedIn } from './handover.mjs';
import { LAST_GO, levelSaid } from './level.mjs';
import { doing, isAlive, observedState } from './observed.mjs';
import { readLevel } from './queue.mjs';
import { payerOf } from './registry.mjs';
import { namesOf } from './repositories.mjs';

// The rows, in the transaction of the reader; for a session whose run another one has now, the address of that one; or nothing for
// an address without a run.
function rows({ all, get, schema }, address) {
  const handovers = handoverRows({ all, schema });
  // An extra column of `session` with one of these names comes first in the row: the one named after it wins.
  const run = get(`SELECT session.*, run.id AS run, run.revision, run.version, run.live, plan.id AS planId, plan.name AS plan, plan.path,
      plan.state AS planState, plan.revision AS authorized, plan.repo AS planRepo, repo.trunk AS trunk,
      task.state AS taskState, task.failures, task.start_commit, task.checked_commit, task.results, task.started_at, task.ended_at,
      EXISTS (SELECT 1 FROM gate
        WHERE gate.session = session.address AND gate.state = 'asked' AND gate.asks > 0 AND gate.tool_use IS NULL) AS asked,
      ${SETTLED},
      ${payerOf(schema)} AS payer
    FROM run JOIN session ON session.address = run.session JOIN plan ON plan.id = run.plan JOIN task ON task.run = run.id
      LEFT JOIN repo ON repo.path = plan.repo
    WHERE session.address = ?`, address);
  if (!run) {
    const heir = heirOf(handovers, address);
    return heir !== address && get('SELECT 1 FROM run WHERE session = ?', heir) ? { movedTo: heir } : undefined;
  }
  // The gates, the reports and the events stay with the session of their time, and the launch is that of the first one.
  const line = lineOf(handovers, address);
  const sessions = JSON.stringify(line);
  const launched = get(`SELECT at FROM event WHERE act = 'launch' AND object = ? ORDER BY id LIMIT 1`, line[0])?.at ?? null;
  // Without the time of the launch, none is known to come before it.
  const go = get(`SELECT * FROM gate WHERE type = 'go' AND decision = 'go' AND plan = ? AND revision = ? AND decided_at < ?
    ORDER BY decided_at DESC, id DESC LIMIT 1`, run.planId, run.revision, launched);
  const gates = all('SELECT * FROM gate WHERE session IN (SELECT value FROM json_each(?)) ORDER BY id', sessions);
  const names = JSON.stringify([...gates, ...(go ? [go] : [])].map((gate) => `G${gate.id}`));
  // The go whose level counts: while the run is live, that of its next start, so none once the plan is `no go`; once it is over,
  // the last one until its session closed.
  const over = run.live !== 1;
  const asked = schema >= 6 && (over || run.planState !== 'no go')
    ? get(LAST_GO, run.planId, run.revision, over ? run.closed_at : null) : undefined;
  // Whether the orchestrator is there, as the overview tells it: its session, and the one that is to relieve it.
  const lease = get(`SELECT session.address, lease.state FROM lease JOIN session ON session.address = lease.session
    ORDER BY lease.state IN ('active', 'handing-over') DESC, lease.id DESC LIMIT 1`);
  const heads = [lease?.address, ...handovers.filter((one) => one.outgoing === lease?.address)
    .map((one) => one.incoming)].flatMap((one) => get('SELECT * FROM session WHERE address = ?', one ?? null) ?? []);
  return {
    schema, run, launched, go, asked, gates, line, handovers, lease, heads,
    repos: schema >= 6 ? all('SELECT path, label FROM repo') : [],
    yeses: standingYeses(all, run),
    incoming: handovers.filter((one) => one.outgoing === address && one.state === 'open')
      .map((one) => get('SELECT * FROM session WHERE address = ?', one.incoming)),
    worktree: get('SELECT path, branch, base, state FROM worktree WHERE session = ?', address),
    integrations: all('SELECT state, head, expected, "merge", evidence, at FROM integration WHERE run = ? ORDER BY id', run.run),
    // Each session counts its versions from 1.
    reports: all(`SELECT session, version, verdict, stale, precheck, acknowledged, fields, anomalies, detail, at FROM report
      WHERE session IN (SELECT value FROM json_each(?)) ORDER BY id`, sessions),
    // The whole table is scanned, without an index: an object of one word is looked up, and only one that can name several gates,
    // between spaces, has its words looked at: G1 is not in G12.
    events: all(`SELECT at, actor, act, object FROM event
      WHERE actor IN (SELECT json_each.value FROM json_each(?)) OR object IN (SELECT json_each.value FROM json_each(?))
        OR object IN (SELECT json_each.value FROM json_each(?))
        OR (instr(object, ' ') AND instr(object, 'G')
          AND EXISTS (SELECT 1 FROM json_each(?) WHERE instr(' ' || event.object || ' ', ' ' || json_each.value || ' ')))
      ORDER BY id DESC LIMIT 200`, sessions, sessions, names, names),
  };
}

// Of an acceptance, the subject is the commit that the human is to try.
// `waiter` is the session whose questions can be answered now, or null.
const gateRow = (gate, waiter) => {
  const { id, session, type, subject, state, question, answer, note, decided_at: at, tool_use: answered, asks, source } = gate;
  const untried = type === 'acceptance' && gate.decision === 'merge-untried';
  return {
    gate: `G${id}`, session, type, state, question, answer, note, at, ...(type === 'acceptance' && { commit: subject }),
    ...(untried && { untried }),
    // Given in writing, without a question on screen: the answer is then the words of the human.
    ...(source === 'free' && { free: true }),
    ...questionOf(gate, session === waiter && state === 'asked' && asks > 0 && answered === null),
  };
};

function detail({
  schema, run, launched, go, asked, gates, line, handovers, lease, heads, repos, yeses, incoming, worktree, integrations, reports, events,
}) {
  const now = Date.now();
  const names = namesOf(repos);
  const observe = (session) => ({ ...session, observed: observedState(session, { asked: Boolean(session.asked), alive: isAlive, now }) });
  // What the human has decided of a failure, and that nobody has carried out yet: `pendingArbitration` in src/gates.mjs of jorch.
  // A choice, a yes to deliver findings or what is said of the ceiling is no such decision.
  const decision = gates.find((one) => one.session === run.address && one.type === 'arbitration' && one.state === 'decided'
    && one.executed === 0 && ['withdraw', 'abandon'].includes(one.decision));
  const sessions = new Map([{ ...run, decision }, ...incoming].map((one) => [one.address, observe(one)]));
  const handover = handoverOf(handovers, sessions, run.address, now);
  const found = observedIn(handover, sessions.get(run.address).observed);
  const main = new Map(heads.map((one) => [one.address, observe(one)]));
  for (const [address, one] of main) main.set(address, { ...one, observed: observedIn(handoverOf(handovers, main, address, now), one.observed) });
  // As on Sessions: a run that jorch is closing has its stored state.
  const closing = isClosing({ ...run, observed: found }, orchestratorOf(lease, main).living, now);
  const observed = closing ? null : found;
  const noGo = run.live === 1 && run.planState === 'no go' && {
    decided: Boolean(decided({
      decision, observed, state: run.state, turn: run.turn,
      closeAgreed: gates.filter((one) => one.session === run.address && one.type === 'closure')
        .slice(-1).some((one) => one.state === 'decided' && one.decision === 'close' && one.executed === 0),
      report: reports.find((one) => one.session === run.address && one.stale === 0),
    })),
  };
  const plan = { repo: run.planRepo, trunk: run.trunk, file: run.path, revision: run.revision, schema };
  const acceptance = acceptanceOf({ observed, gates, yeses, worktree, plan });
  // git is asked once the transaction is over.
  const level = schema >= 6 ? levelSaid(asked, readLevel({ repo: run.planRepo, revision: run.revision, schema }), 'unknown') : null;
  const waiter = observed === 'waiting' ? run.address : null;
  return {
    address: run.address, name: names.session(run), stored: run.state, observed,
    shown: doing({ ...run, observed }, { alive: isAlive, now }).state, ...(acceptance && { acceptance }), ...(noGo && { noGo }),
    former: line.slice(0, -1), handover,
    attempt: run.attempt, permissionMode: run.permission_mode, payer: run.payer, interactive: run.interactive === 1,
    plan: { name: names.plan(run.planRepo, run.plan), path: run.path }, revision: run.revision, level, version: run.version,
    live: run.live === 1,
    go: go ? gateRow(go, null) : null, launchedAt: launched, closedAt: run.closed_at, worktree: worktree ?? null,
    task: {
      state: run.taskState, failures: run.failures, start: run.start_commit, checked: run.checked_commit, results: run.results,
      at: run.ended_at ?? run.started_at,
    },
    gates: gates.map((gate) => gateRow(gate, waiter)), integrations,
    reports: reports.map((report) => ({ ...report, stale: report.stale === 1, acknowledged: report.acknowledged === 1 })),
    events,
  };
}

/**
 * The outcome of one read of `registry`; with `ok`, its value is the `RunDetail` of `address`, or `{ movedTo }` when another session
 * has its run now, or nothing when it has none.
 */
export function readRun(registry, address) {
  const result = registry.read((reader) => rows(reader, address));
  // The processes are looked at once the transaction is over.
  return result.status === 'ok' && result.value?.run ? { status: 'ok', value: detail(result.value) } : result;
}
