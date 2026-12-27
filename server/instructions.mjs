// The instructions of the human, restrictions on several sessions, from the rows of schema 3, as jorch works them out: which are
// in force, whom each covers, who has not acknowledged, what holds a start, who is late.
const SCOPES = ['all', 'repo', 'plans'];
const STARTS = ['launch', 'all']; // the words of `blocks` that hold a start

// The targets, or null when they are no list.
function listOf(text) {
  try {
    const list = JSON.parse(text);
    return Array.isArray(list) ? list : null;
  } catch {
    return null;
  }
}

/** Those in force at `now`, in the order of `rows`; `list` is null when what one covers cannot be read. */
export const inForce = (rows, now) => rows.filter((one) => one.state === 'active' && (one.ends === null || one.ends > now))
  .map((one) => ({ ...one, list: SCOPES.includes(one.scope) ? listOf(one.targets) : null }));

// What an instruction covers: a repository and, with a live run or in the queue, the number of a plan.
const of = ({ repo, run }) => ({ repo, plan: run?.live ? run.planId : undefined });
const covers = ({ scope, list }, { repo, plan }) =>
  list !== null && (scope === 'all' || list.includes(scope === 'repo' ? repo : plan));

/**
 * The first instruction that holds a start: of `what`, a plan `{ repo, plan }` or a session, or by the living orchestrator, to
 * which jorch refuses it.
 */
export function holding(instructions, what, living) {
  const touched = [what.address ? of(what) : what, ...(living ? [of(living)] : [])];
  const held = instructions.find((one) => STARTS.includes(one.blocks) && touched.some((target) => covers(one, target)));
  return held ? { instruction: `I${held.id}`, ends: held.ends } : null;
}

/** As the page shows them, each with the open sessions of its scope. */
export function described(instructions, acknowledgements, sessions, plans, names) {
  const when = new Map(acknowledgements.map((row) => [`${row.instruction} ${row.session}`, row.acknowledged_at]));
  // A full name says its repository by itself; a bare one has it between brackets.
  const named = new Map(plans.map((plan) => {
    const full = names.plan(plan.repo, plan.name);
    return [plan.id, full === plan.name ? `${plan.name} (${plan.repo})` : full];
  }));
  const target = (one, scope) => (scope === 'repo' ? names.repository(String(one)) : (scope === 'plans' && named.get(one)) || String(one));
  return instructions.map((one) => ({
    id: `I${one.id}`, words: one.words, scope: one.scope, blocks: one.blocks, since: one.at, ends: one.ends,
    readable: one.list !== null,
    targets: one.list === null ? [one.targets]
      : one.scope === 'all' ? [] : one.list.map((each) => target(each, one.scope)),
    sessions: sessions.filter((session) => covers(one, of(session))).map((session) => {
      const acknowledged = when.get(`${one.id} ${session.address}`) ?? null;
      // `report` is the last one that counts: a session that is done has nothing to acknowledge. Nor has one that is relieved, and one
      // that is to relieve another cannot before it has.
      const free = session.report?.verdict === 'done' || session.state === 'relieved' || session.handover?.role === 'incoming';
      const owes = acknowledged === null && !free;
      return { address: session.address, name: session.name, acknowledged, owes };
    }),
  }));
}

/**
 * The sessions late to acknowledge of which jorch has told the human, by the number of the notice that told it. `notices` are
 * those not handled, by number; `sessions`, the open ones by address.
 */
export function late(instructions, notices, sessions) {
  const told = new Set();
  return notices.filter((notice) => notice.kind === 'late' && notice.recipient === 'H').flatMap(({ id, object }) => {
    const session = sessions.get(object);
    // One that jorch is closing is given without an observed state, and is as dead as an interrupted one.
    if (!session || told.has(object) || session.closing || ['interrupted', 'failed-start', 'handing-over'].includes(session.observed)) {
      return [];
    }
    const open = instructions.map((one) => ({
      id: `I${one.id}`,
      notice: notices.find((notice) => notice.kind === 'instruction' && notice.signalled === 1 && notice.recipient === object
        && notice.object === `I${one.id}`),
    })).filter((one) => one.notice);
    if (!open.length) return [];
    told.add(object);
    const times = open.map((one) => one.notice.at).filter((at) => at !== null);
    return [{
      kind: 'unacknowledged', address: object, name: session.name, orchestrator: session.type === 'orchestrator',
      instructions: open.map((one) => one.id), notice: id, since: times.length ? Math.min(...times) : null,
    }];
  });
}
