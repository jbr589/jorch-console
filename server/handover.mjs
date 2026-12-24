// The handovers, from the rows of schema 5: a new session relieves another one. The outgoing session keeps its job until the transfer,
// and the incoming one has none before it. What an agent wrote in `note` is for that one: it is not even read here.
const GONE = ['interrupted', 'failed-start'];

/** The rows, in the transaction of the reader: none before schema 5. */
export const handoverRows = ({ all, schema }) => (schema < 5 ? [] : all(`SELECT outgoing, outgoing_attempt AS attempt, incoming, state,
  reason, deadline FROM handover ORDER BY id`));

const relieving = (rows, address) => rows.find((row) => row.outgoing === address && row.state === 'transferred')?.incoming;
const relieved = (rows, address) => rows.find((row) => row.incoming === address && row.state === 'transferred')?.outgoing;

// From `address`, itself included, by `next`. An address met twice ends it: only a damaged registry has one.
function follow(rows, address, next) {
  const line = [address];
  for (let one = next(rows, address); one && !line.includes(one); one = next(rows, one)) line.push(one);
  return line;
}
/** The sessions that have had the job of `address`, one after the other: the first one first, itself last. */
export const lineOf = (rows, address) => follow(rows, address, relieved).reverse();
/** Who has the job of `address` now: itself, when nobody has relieved it. */
export const heirOf = (rows, address) => follow(rows, address, relieving).at(-1);

// Whether an open handover can still be made, as `lost` in src/handover.mjs of jorch, which gives up the others at its next look. That
// the outgoing session is dead is no reason: it is at rest, and the one of a run is stopped before the transfer.
const possible = ({ attempt, deadline }, outgoing, incoming, now) => outgoing?.state === 'active' && outgoing.attempt === attempt
  && incoming !== undefined && incoming.state !== 'closed' && !GONE.includes(incoming.observed)
  && !outgoing.decision && now < deadline;

/**
 * The side of `address`, an open session, in a handover that is not transferred, or null. `sessions` has both, observed, by address;
 * `decision` is there for a run whose failure the human has decided on.
 */
export function handoverOf(rows, sessions, address, now) {
  const row = rows.find((one) => one.state === 'open' && one.outgoing === address)
    ?? rows.find((one) => one.state !== 'transferred' && one.incoming === address);
  if (!row) return null;
  const goesOn = row.state === 'open' && possible(row, sessions.get(row.outgoing), sessions.get(row.incoming), now);
  return row.outgoing === address ? { role: 'outgoing', other: row.incoming, goesOn } : { role: 'incoming', other: row.outgoing, goesOn };
}

/** The observed state of a session with its `handover`: a dead one that is still to be relieved is not to be resumed. */
export const observedIn = (handover, observed) =>
  (observed === 'interrupted' && handover?.role === 'outgoing' && handover.goesOn ? 'handing-over' : observed);

/** What a handover has made of a closed session: `outgoing`, relieved by the other one, or `incoming`, which never relieved it. */
export function endedBy(rows, address) {
  const by = relieving(rows, address);
  if (by) return { role: 'outgoing', other: by, reason: null };
  const row = rows.find((one) => one.incoming === address && one.state !== 'transferred');
  return row ? { role: 'incoming', other: row.outgoing, reason: row.reason } : null;
}

/** A former orchestrator, relieved and still open, as the page shows it. */
export const relievedRow = (rows, { address, name }) =>
  ({ address, name, by: relieving(rows, address) ?? null, command: `jorch close ${address}` });

/**
 * The open sessions whose handover was given up again, of which jorch has told the human. `notices` are those not handled: one more at
 * each failure, none of which closes another.
 */
export function handoverWaits(rows, notices, open) {
  const told = notices.filter((one) => one.kind === 'handover-failed' && one.recipient === 'H' && open.has(one.object));
  return [...new Set(told.map((one) => one.object))].map((address) => {
    const own = told.filter((one) => one.object === address);
    const failed = rows.filter((row) => row.outgoing === address && row.state === 'given-up');
    return {
      kind: 'handover', address, name: open.get(address).name, times: failed.length, reason: failed.at(-1)?.reason ?? null,
      notices: own.map((one) => one.id), since: own[0].at,
    };
  });
}
