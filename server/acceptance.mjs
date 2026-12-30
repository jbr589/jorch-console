// The yes of the human to the work of a run before it is merged, as `checkAccepted` in src/gates.mjs of jorch judges it: the last
// question about the very commit counts, for this plan at this revision, and a go given since ends it. The console says "accepted"
// only when jorch would merge on that yes.
import { readMergeable } from './queue.mjs';

/** For a query of `session`: whether a question of acceptance of it has no answer yet. */
export const YES_ASKED = `EXISTS (SELECT 1 FROM gate WHERE gate.session = session.address AND gate.type = 'acceptance'
  AND gate.state = 'asked' AND gate.tool_use IS NULL)`;

/**
 * The yeses that can still be merged on, each with its commit, in the transaction of the reader. A run that is over or has reported
 * lands nothing, nor does one without the go of its revision, and a merged commit is told by its integration.
 */
export function standingYeses(all, { run, live, state, planId, planState, revision, authorized }) {
  if (live !== 1 || state === 'reported' || planState !== 'running' || authorized !== revision) return [];
  return all(`SELECT gate.id, gate.subject AS head, gate.decision FROM gate
    WHERE gate.id IN (SELECT max(gate.id) FROM gate WHERE gate.type = 'acceptance' AND gate.plan = ? AND gate.revision = ?
        GROUP BY gate.subject)
      AND gate.decision IN ('accept', 'merge-untried')
      AND gate.decided_at > ifnull((SELECT max(gate.decided_at) FROM gate
        WHERE gate.type = 'go' AND gate.decision = 'go' AND gate.plan = ?), 0)
      AND NOT EXISTS (SELECT 1 FROM integration WHERE integration.run = ? AND integration.head = gate.subject
        AND integration.state IN ('integrated', 'pushed', 'reverted'))`, planId, revision, planId, run);
}

// Which of the standing yeses jorch would merge on now, by what git says: that of the commit of the worktree, on its own branch,
// while the plan on the trunk is still the text of the run. When git cannot say, a yes is neither claimed nor denied.
function held(yeses, worktree, plan) {
  const none = { accepted: null, unread: false };
  if (!yeses.length) return none;
  const unread = { accepted: null, unread: true };
  if (worktree?.state !== 'owned') return unread;
  const { at, revision } = readMergeable({ path: worktree.path, ...plan });
  if (revision !== null && revision !== plan.revision) return none;
  if (at === null) return unread;
  const yes = at.branch === `refs/heads/${worktree.branch}` && yeses.find((one) => one.head === at.head);
  if (!yes) return none;
  if (revision === null) return unread;
  return { accepted: `G${yes.id}`, ...(yes.decision === 'merge-untried' && { untried: true }), unread: false };
}

/**
 * What the page of a run says of the acceptance, once the transaction is over; nothing when it has nothing to say. git is asked only
 * when a yes stands. `plan`: its `repo`, `trunk` and `file`, the `revision` of the run and the `schema` of the registry. `gates` are
 * those of the sessions that have had the run: only the present one can have a question open, as jorch ends the others when it relieves one.
 */
export function acceptanceOf({ observed, gates, yeses, worktree, plan }) {
  const waiting = observed === 'waiting' && gates.some((one) => one.type === 'acceptance' && one.state === 'asked' && one.tool_use === null);
  const yes = held(yeses, worktree, plan);
  return waiting || yes.accepted || yes.unread ? { waiting, ...yes } : undefined;
}
