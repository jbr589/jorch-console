// How a run ends, for the overview and for the page of a run alike: what the human has decided of its session, and whether jorch is
// closing it by itself.

// The holder of the lease keeps the role while it hands it over.
const HELD = ['active', 'handing-over'];

/**
 * What the human has decided of a session and nothing has applied yet. A yes to its closure counts only while jorch can close on
 * it: the session has a current report, and did not die in its turn.
 */
export const decided = ({ decision, closeAgreed, state, report, observed, turn }) => Boolean(decision)
  || (closeAgreed && state === 'reported' && Boolean(report) && !(observed === 'interrupted' && turn === 1));

/**
 * `holder`: the holder of the lease among `sessions`, the open ones observed, by address. `living`: the same when it is there. A
 * lease stays active when its harness dies, and one that is dead while another relieves it is as good as there.
 */
export function orchestratorOf(lease, sessions) {
  const holder = HELD.includes(lease?.state) ? sessions.get(lease.address) : undefined;
  return { holder, living: holder && !['interrupted', 'failed-start'].includes(holder.observed) ? holder : null };
}

/**
 * For a query of `session`, its column `settled`: the work of its live run is over and only its closure is left, which stops the
 * harness before it writes `closed`. `SETTLED` in src/pending.mjs of jorch, and the states of the plan for which `unseen` there
 * gives the closure its time.
 */
export const SETTLED = `(session.state = 'reported' AND session.turn = 0
  AND EXISTS (SELECT 1 FROM run JOIN plan ON plan.id = run.plan
    WHERE run.session = session.address AND run.live = 1 AND plan.state IN ('running', 'done')
      AND (EXISTS (SELECT 1 FROM gate
          WHERE gate.session = session.address AND gate.type = 'closure' AND gate.decision = 'close' AND gate.executed = 0)
        OR plan.state = 'done'
          AND (SELECT report.verdict = 'done' AND report.acknowledged = 1 FROM report
            WHERE report.session = session.address AND report.stale = 0 ORDER BY report.version DESC LIMIT 1)
          AND NOT EXISTS (SELECT 1 FROM gate WHERE gate.session = session.address AND gate.state = 'asked')))
  AND NOT EXISTS (SELECT 1 FROM notice
    WHERE notice.kind = 'closure-needed' AND notice.object = session.address AND notice.handled = 0)) AS settled`;

/**
 * Whether jorch is closing a settled session whose process is dead: until the end of the time that it has set for that, and before
 * it has set one while an orchestrator is there, whose `jorch wait` sets it.
 */
export const isClosing = ({ settled, observed, deadline }, living, now) =>
  settled === 1 && observed === 'interrupted' && (deadline === null ? Boolean(living) : now < deadline);
