// The requests between sessions and the notes of the plans, from the rows of schema 3.
const KEPT = 4000; // characters: a text of a request or of a note has no greatest length, and a message may carry each one
const NOTES = 5;

/** The rows, in the transaction of the reader, with the sessions that they name, closed ones included. */
export function requestRows({ all, get }) {
  const requests = all(`SELECT * FROM request WHERE state = 'open' ORDER BY id`);
  const notes = all(`SELECT note.*, last.plan, last.total FROM (SELECT plan, note, count(*) OVER (PARTITION BY plan) AS total,
    row_number() OVER (PARTITION BY plan ORDER BY note DESC) AS place FROM note_plan) AS last
    JOIN note ON note.id = last.note WHERE last.place <= ${NOTES} ORDER BY note.id DESC`);
  const named = new Set([...requests.flatMap((one) => [one.sender, one.addressee]), ...notes.map((one) => one.author)]);
  // A session has one run at most, which is so its last one.
  const parties = new Map([...named].map((address) => [address, get(`SELECT session.name, session.state, session.repo, session.type,
    plan.name AS plan, plan.repo AS planRepo
    FROM session LEFT JOIN run ON run.session = session.address LEFT JOIN plan ON plan.id = run.plan
    WHERE session.address = ?`, address)]));
  return { requests, notes, parties };
}

// `S0` is the role of the orchestrator, not a session: it has no row.
function party(parties, address, names) {
  if (address === 'S0') return { address: null, name: null, plan: null, closed: false };
  const session = parties.get(address);
  return {
    address, name: session ? names.session(session) : null, closed: session?.state === 'closed',
    plan: session?.plan == null ? null : names.plan(session.planRepo, session.plan),
  };
}

// By characters, so that none is cut in two.
function cut(text) {
  const characters = [...text];
  return { text: characters.slice(0, KEPT).join(''), left: Math.max(0, characters.length - KEPT) };
}

/** As the page shows them; `living` is the orchestrator, when it is there. */
export const openRequests = ({ requests, parties }, living, now, names) => requests.map((one) => ({
  id: `Q${one.id}`, type: one.type, text: cut(one.text),
  // With a revision, the object is the file of a repository.
  object: one.object !== null && one.revision !== null ? names.plan(one.repo, one.object) : one.object,
  from: party(parties, one.sender, names), to: party(parties, one.addressee, names), since: one.at, deadline: one.deadline, overdue: now >= one.deadline,
  next: one.addressee !== 'S0' ? 'addressee' : living ? 'orchestrator' : 'restart',
}));

/** The overdue requests of which jorch has told the human, who is to tell the orchestrator; `notices` are those not handled. */
export const requestWaits = (requests, notices, living) => requests.flatMap(({ id, type, text, from, since }) => {
  const notice = living && notices.find((one) => one.kind === 'request-overdue' && one.recipient === 'H' && one.object === id);
  if (!notice) return [];
  return [{ kind: 'request', request: id, type, text, from, address: living.address, name: living.name, notice: notice.id, since }];
});

/** The number of notes of the plan `id`, and its last ones, the latest first. */
export function notesOf({ notes, parties }, id, names) {
  const last = notes.filter((one) => one.plan === id);
  return {
    count: last[0]?.total ?? 0,
    last: last.map((one) => ({ id: one.id, from: one.author === 'H' ? null : party(parties, one.author, names), at: one.at, text: cut(one.text) })),
  };
}
