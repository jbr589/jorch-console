// One run for its page: what the registry keeps of it, from its go to its closure, in one read. A handover gives the run to another
// session: the page is at the address of the one that has it now, with what the former ones have left.
import { handoverOf, handoverRows, heirOf, lineOf, observedIn } from './handover.mjs';
import { isAlive, observedState } from './observed.mjs';
import { payerOf } from './registry.mjs';

// The rows, in the transaction of the reader; for a session whose run another one has now, the address of that one; or nothing for
// an address without a run.
function rows({ all, get, schema }, address) {
  const handovers = handoverRows({ all, schema });
  // An extra column of `session` with one of these names comes first in the row: the one named after it wins.
  const run = get(`SELECT session.*, run.id AS run, run.revision, run.version, run.live, plan.id AS planId, plan.name AS plan, plan.path,
      task.state AS taskState, task.failures, task.start_commit, task.checked_commit, task.results, task.started_at, task.ended_at,
      EXISTS (SELECT 1 FROM gate WHERE gate.session = session.address AND gate.state = 'asked') AS asked,
      ${payerOf(schema)} AS payer
    FROM run JOIN session ON session.address = run.session JOIN plan ON plan.id = run.plan JOIN task ON task.run = run.id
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
  return {
    run, launched, go, gates, line, handovers,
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

const gateRow = ({ id, session, type, state, question, answer, note, decided_at: at }) =>
  ({ gate: `G${id}`, session, type, state, question, answer, note, at });

function detail({ run, launched, go, gates, line, handovers, incoming, worktree, integrations, reports, events }) {
  const now = Date.now();
  const observe = (session) => ({ ...session, observed: observedState(session, { asked: Boolean(session.asked), alive: isAlive, now }) });
  // What the human has decided of a failure, and that nobody has carried out yet.
  const decision = gates.find((one) => one.session === run.address && one.type === 'arbitration' && one.state === 'decided'
    && one.executed === 0 && one.decision !== null);
  const sessions = new Map([{ ...run, decision }, ...incoming].map((one) => [one.address, observe(one)]));
  const handover = handoverOf(handovers, sessions, run.address, now);
  return {
    address: run.address, name: run.name, stored: run.state, observed: observedIn(handover, sessions.get(run.address).observed),
    former: line.slice(0, -1), handover,
    attempt: run.attempt, permissionMode: run.permission_mode, payer: run.payer, interactive: run.interactive === 1,
    plan: { name: run.plan, path: run.path }, revision: run.revision, version: run.version, live: run.live === 1,
    go: go ? gateRow(go) : null, launchedAt: launched, closedAt: run.closed_at, worktree: worktree ?? null,
    task: {
      state: run.taskState, failures: run.failures, start: run.start_commit, checked: run.checked_commit, results: run.results,
      at: run.ended_at ?? run.started_at,
    },
    gates: gates.map(gateRow), integrations,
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
