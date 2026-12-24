// The overview of the console, from one read of the registry: what waits for the human, what is stuck, what runs, what is queued,
// what is closed, the plans, the instructions in force, the requests between sessions, the handovers.
import { endedBy, handoverOf, handoverRows, handoverWaits, observedIn, relievedRow } from './handover.mjs';
import { described, holding, inForce, late } from './instructions.mjs';
import { isAlive, observedState } from './observed.mjs';
import { readPlans, readSlots } from './queue.mjs';
import { payerOf } from './registry.mjs';
import { notesOf, openRequests, requestRows, requestWaits } from './requests.mjs';

// The events are only ever added, and without an index: what is looked for in them is looked for among the newest. Older is unknown.
const RECENT = 20_000;
// The start of a session that has just closed is its first event: a closure whose time is known is to have its duration.
const STARTS = 500_000;
// Whose lease it is: the holder keeps the role while it hands it over.
const HELD = ['active', 'handing-over'];

// The rows, in the transaction of the reader: nothing is worked out here.
function rows({ all, get, schema }) {
  const payer = payerOf(schema);
  const SESSION = `SELECT *, EXISTS (SELECT 1 FROM gate WHERE gate.session = session.address AND gate.state = 'asked') AS asked,
    ${payer} AS payer FROM session`;
  const events = (key, pick, where, newest = RECENT) => new Map(all(`SELECT ${key} AS key, act, at, ${pick}(id) FROM event
    WHERE id > (SELECT max(id) FROM event) - ${newest} AND ${where} GROUP BY ${key}`).map((row) => [row.key, row]));
  // The last report that counts; with `upTo` at 1, the last one filed, stale or not.
  const report = (address, upTo = 0) =>
    get('SELECT version, verdict, fields, stale FROM report WHERE session = ? AND stale <= ? ORDER BY version DESC LIMIT 1', address, upTo);
  const facts = (session) => ({
    ...session,
    run: get(`SELECT plan.id AS planId, plan.name AS plan, plan.state AS planState, run.live, task.state, task.failures
      FROM run JOIN plan ON plan.id = run.plan JOIN task ON task.run = run.id WHERE run.session = ?`, session.address),
    report: report(session.address),
    filed: report(session.address, 1),
    integration: get('SELECT state FROM integration WHERE session = ? ORDER BY id DESC LIMIT 1', session.address)?.state,
    decision: get(`SELECT answer FROM gate WHERE session = ? AND type = 'arbitration' AND state = 'decided' AND executed = 0
      AND decision IS NOT NULL ORDER BY id DESC LIMIT 1`, session.address),
    arbitrated: get(`SELECT 1 FROM gate WHERE session = ? AND type = 'arbitration' AND subject = '' AND state IN ('asked', 'decided')`,
      session.address) !== undefined,
  });
  // Tables that schema 2 has not, and the notices that go with them.
  const version2b = schema >= 3 ? {
    instructions: all('SELECT * FROM instruction ORDER BY id'),
    acknowledgements: all('SELECT instruction, session, acknowledged_at FROM acknowledgement WHERE acknowledged_at IS NOT NULL'),
    notices: all(`SELECT id, recipient, kind, object, at, signalled FROM notice
      WHERE handled = 0 AND kind IN ('instruction', 'late', 'request-overdue', 'handover-failed') ORDER BY id`),
    ...requestRows({ all, get }),
  } : { instructions: [], acknowledgements: [], notices: [], requests: [], notes: [], parties: new Map() };
  return {
    ...version2b,
    handovers: handoverRows({ all, schema }),
    // Before schema 5, jorch refuses to resume an orchestrator.
    resumes: schema >= 5,
    open: all(`${SESSION} WHERE session.state <> 'closed' ORDER BY session.rowid`).map(facts),
    // The holder of the lease, else the last one there was.
    lease: get(`SELECT session.address, session.repo, session.permission_mode AS mode, lease.state
      FROM lease JOIN session ON session.address = lease.session
      ORDER BY lease.state IN ('active', 'handing-over') DESC, lease.id DESC LIMIT 1`),
    // The one whose payer the new sessions have, as jorch takes it, and the next one: a start that failed changes nothing, unless
    // there was no other.
    paying: all(`SELECT session.address, session.harness_id AS started, ${payer} AS payer
      FROM lease JOIN session ON session.address = lease.session
      ORDER BY session.harness_id IS NULL AND lease.state = 'closed', lease.id DESC LIMIT 2`),
    gates: all(`SELECT gate.id, gate.session, gate.type, gate.question, gate.asked_at, plan.name AS plan, gate.plan AS planId
      FROM gate LEFT JOIN plan ON plan.id = gate.plan WHERE gate.state = 'asked' AND gate.tool_use IS NULL ORDER BY gate.id`),
    // The plans whose new go has its answer, which jorch has not judged yet.
    answered: all(`SELECT plan FROM gate WHERE type = 'go' AND state = 'asked' AND tool_use IS NOT NULL`),
    // Each live run holds a slot, whatever becomes of its session.
    holders: all(`SELECT run.session AS address, plan.name AS plan, plan.id AS planId FROM run JOIN plan ON plan.id = run.plan
      WHERE run.live = 1 ORDER BY run.id`),
    queued: all(`SELECT plan.id, plan.repo, plan.name, plan.path, plan.revision, repo.trunk,
      (SELECT max(gate.decided_at) FROM gate WHERE gate.plan = plan.id AND gate.type = 'go' AND gate.decision = 'go') AS since
      FROM plan LEFT JOIN repo ON repo.path = plan.repo WHERE plan.state = 'queued' ORDER BY since, plan.id`),
    slotFree: get(`SELECT object, at FROM notice WHERE kind = 'slot-free' ORDER BY id DESC LIMIT 1`),
    inbox: get(`SELECT count(*) AS count FROM notice WHERE recipient = 'S0' AND handled = 0`).count,
    turns: events('actor', 'max', `act = 'UserPromptSubmit'`),
    acts: events('actor', 'max', `act NOT IN ('listen', 'deliver')`),
    starts: events('object', 'min', `act IN ('launch', 'talk', 'frame', 'handover')`, STARTS),
    // A closure without its time, from before the registry kept it, comes last.
    closed: all(`SELECT address, name, closed_at FROM session WHERE state = 'closed' AND type <> 'orchestrator'
      ORDER BY closed_at DESC, rowid DESC LIMIT 5`).map((session) => ({
      ...session,
      run: get('SELECT 1 FROM run WHERE session = ?', session.address) !== undefined,
      report: report(session.address),
      merged: get(`SELECT expected, "merge" FROM integration WHERE session = ? AND state = 'integrated' ORDER BY id DESC LIMIT 1`,
        session.address),
    })),
    plans: all('SELECT * FROM plan ORDER BY name, repo')
      .map((plan) => {
        const run = get(`${SESSION} WHERE session.address =
          (SELECT run.session FROM run WHERE run.plan = ? ORDER BY run.id DESC LIMIT 1)`, plan.id);
        return { ...plan, run: run && { ...run, report: report(run.address) } };
      }),
  };
}

// A JSON text of the registry, or null when it cannot be read.
function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function openPoints(report) {
  const text = parsed(report?.fields)?.['Open points'];
  return typeof text === 'string' ? text.trim() : null;
}

// The first cause that is true, or nothing: `next` is who moves when the orchestrator is there.
function cause({ observed, asked, run, decision, arbitrated, report }) {
  if (observed === 'handing-over') return null; // the next one takes over what there is
  if (observed === 'failed-start') return { cause: observed, next: 'orchestrator' };
  if (observed === 'interrupted') {
    return { cause: observed, gateOpen: Boolean(asked), next: run?.live && run.planState === 'no go' ? 'go' : 'orchestrator' };
  }
  if (decision) return { cause: 'decision', text: decision.answer, next: 'orchestrator' };
  if (run?.live && run.state === 'failed' && run.failures > 1 && !arbitrated) return { cause: 'failed-twice', next: 'session' };
  if (!asked && ['blocked', 'question'].includes(report?.verdict)) {
    return { cause: report.verdict, text: openPoints(report), next: 'orchestrator' };
  }
  return null;
}

// A repository is quoted when the shell would not take it as one word.
const word = (text) => (/^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'\\''`)}'`);

// `lease` is the last holder, whose mode is taken, and whom the new one replaces. When a key pays for the new sessions, `keyed` is
// the orchestrator that has it, and the command a place for the path of its file, which never leaves the server: without this
// option, the payer would change.
function start(repository, { lease, paying }) {
  const keyed = paying?.payer === 'key' ? paying.address : null;
  const command = ['jorch start', repository, '--permission-mode', lease?.mode ?? '<mode>',
    ...(keyed ? ['--api-key-file <the same key file>'] : []), ...(lease ? ['--replace'] : [])].join(' ');
  return { keyed, command };
}
// `dead`: the holder ran and is gone. Its resume keeps its conversation and its payer, which a new one loses.
const restart = (read, dead) => ({
  kind: 'orchestrator', former: read.lease?.address ?? null, resume: dead && read.resumes ? `jorch resume ${read.lease.address}` : null,
  ...start(read.lease ? word(read.lease.repo) : '<repository>', read),
});

// The plans of the queue, each with the first thing that it waits for and who moves.
function queued(read, { total, holders }, living, instructions) {
  const states = new Map(read.plans.map((plan) => [`${plan.repo}\n${plan.name}`, plan.state]));
  const named = new Set(read.slotFree?.object.split(' ').map((one) => one.split(':')[0]));
  const answers = readPlans(read.queued);
  return read.queued.map(({ id, repo, name, path, since }, index) => {
    const { changed, problem, requires } = answers[index];
    const pending = requires.map((one) => ({ name: one, state: states.get(`${repo}\n${one}`) ?? null })).filter((one) => one.state !== 'done');
    const held = holding(instructions, { repo, plan: id }, living);
    const wait = changed ? 'changed' : problem ? 'unreadable' : pending.length ? 'prerequisite' : held ? 'instruction'
      : total === null ? 'setting' : holders.length >= total ? 'no-slot' : null;
    const alone = wait === 'instruction' || wait === 'no-slot' || (wait === 'prerequisite' && !pending.some((one) => one.state === 'abandoned'));
    const next = wait === null ? (living ? 'orchestrator' : 'restart') : alone ? 'nobody' : 'human';
    const told = named.has(`${id}`) ? read.slotFree.at : null;
    return { id, repo, name, path, since, wait, problem, requires: pending, held: wait === 'instruction' ? held : null, next, told };
  });
}

// What only the human can start. A new go that is asked or answered is enough, unless git cannot be read to take it.
function planWaits(queue, read, gates) {
  const asked = new Set([...gates.filter((gate) => gate.type === 'go').map((gate) => gate.planId), ...read.answered.map((one) => one.plan)]);
  // A plan that waits for the setting has its entry: that of the setting.
  return queue.filter(({ id, wait, next }) => next === 'human' && wait !== 'setting' && (wait === 'unreadable' || !asked.has(id)))
    .map(({ repo, name, path, wait, requires, since, problem }) => ({
      kind: 'plan', repo, name, path, cause: wait, since, problem, ...start(word(repo), read),
      requires: wait === 'prerequisite' ? requires.filter((one) => one.state === 'abandoned').map((one) => one.name) : [],
    }));
}

const running = (session, { turns, acts, inbox }) => {
  const { address, name, type, run, filed, handover } = session;
  const background = parsed(session.background);
  const last = acts.get(address);
  return {
    address, name, type, state: session.observed ?? session.state, payer: session.payer, interactive: session.interactive === 1,
    turn: session.turn === null ? null : session.turn === 1, turnSince: turns.get(address)?.at ?? null,
    background: Array.isArray(background) ? background.length : null, inbox: type === 'orchestrator' && handover?.role !== 'incoming' ? inbox : null,
    plan: run?.plan ?? null, task: run ? { state: run.state, failures: run.failures } : null,
    integration: run ? (session.integration ?? null) : null,
    report: run && filed ? { version: filed.version, verdict: filed.verdict, stale: filed.stale === 1 } : null,
    last: last ? { act: last.act, at: last.at } : null, handover,
  };
};

function closure({ address, name, closed_at: at, run, report, merged }, { starts, handovers }) {
  const points = openPoints(report);
  const start = starts.get(address)?.at;
  return {
    address, name, run, verdict: report?.verdict ?? null,
    openPoints: report?.verdict === 'done' && Boolean(points) && !/^(none|n\/a)\.?$/i.test(points),
    range: merged?.expected && merged.merge ? { from: merged.expected, to: merged.merge } : null,
    duration: at !== null && start !== undefined ? at - start : null, handover: endedBy(handovers, address),
  };
}

function overview(read, dir) {
  const now = Date.now();
  const observe = (session) => ({ ...session, observed: observedState(session, { asked: Boolean(session.asked), alive: isAlive, now }) });
  const open = new Map(read.open.map((session) => [session.address, observe(session)]));
  const handovers = new Map([...open.keys()].map((address) => [address, handoverOf(read.handovers, open, address, now)]));
  for (const [address, handover] of handovers) {
    const session = open.get(address);
    open.set(address, { ...session, handover, observed: observedIn(handover, session.observed) });
  }
  // A lease stays active when its harness dies: the state of its session tells whether the orchestrator is there. One that is dead
  // while another relieves it is as good as there.
  const holder = HELD.includes(read.lease?.state) ? open.get(read.lease.address) : undefined;
  const living = holder && !['interrupted', 'failed-start'].includes(holder.observed) ? holder : null;
  const asked = read.gates.filter((gate) => open.get(gate.session)?.observed === 'waiting');
  const gates = asked.map((gate) => ({
    kind: 'gate', gate: `G${gate.id}`, type: gate.type, question: gate.question, plan: gate.plan,
    address: gate.session, name: open.get(gate.session).name, since: gate.asked_at,
  }));
  // jorch clears a start that was cut before it makes another one: that one has no say on who pays either.
  const [last, before] = read.paying;
  const known = { ...read, paying: holder?.observed === 'failed-start' && before?.started ? before : last };
  const setting = readSlots(dir);
  const slots = { total: setting.total, holders: read.holders.map(({ address, plan }) => ({ address, plan })) };
  const instructions = inForce(read.instructions, now);
  const queue = queued(read, slots, living, instructions);
  const requests = openRequests(read, living, now);
  const reachable = living?.observed === 'handing-over' ? null : living; // else its window is gone
  const waiting = [
    ...(setting.total === null ? [{ kind: 'setting', file: setting.file, problem: setting.problem }] : []),
    ...(living ? [] : [restart(known, holder?.observed === 'interrupted')]), ...gates, ...planWaits(queue, known, asked),
    ...requestWaits(requests, read.notices, reachable), ...late(instructions, read.notices, open),
    ...handoverWaits(read.handovers, read.notices, open),
  ];
  const result = {
    waiting, instructions: described(instructions, read.acknowledgements, [...open.values()], read.plans), requests, stuck: [], slots,
    running: [], relieved: [],
  };
  for (const session of open.values()) {
    if (session.state === 'relieved') {
      result.relieved.push(relievedRow(read.handovers, session));
      continue;
    }
    // It has no job yet, or never will: whatever becomes of it, nobody resumes it.
    const incoming = session.handover?.role === 'incoming';
    // An orchestrator that is gone is in no group.
    if (session.type === 'orchestrator' && session !== living && !incoming) continue;
    const found = session === living || incoming ? null : cause(session);
    if (!found) {
      result.running.push(running(session, read));
      continue;
    }
    const { address, name, payer, handover } = session;
    const next = found.next === 'orchestrator' && !living ? 'restart' : found.next;
    const held = found.cause === 'interrupted' ? holding(instructions, session, living) : null;
    result.stuck.push({ address, name, payer, run: Boolean(session.run), text: null, handover, gateOpen: false, held, ...found, next });
  }
  // The live runs first, then the queue in its order, then the others: the sort keeps the order by name within each.
  const live = new Set(read.holders.map((one) => one.planId));
  const places = new Map(queue.map((one, index) => [one.id, index + 1]));
  const place = ({ id }) => (live.has(id) ? 0 : (places.get(id) ?? queue.length + 1));
  return {
    ...result,
    queue: queue.map(({ id, ...one }) => one),
    closed: read.closed.map((session) => closure(session, read)),
    plans: read.plans.toSorted((a, b) => place(a) - place(b)).map(({ id, repo, name, path, state, revision, attempts, ceiling, run }) => {
      const last = run && (open.get(run.address) ?? observe(run));
      return {
        repo, name, path, state, revision, starts: attempts, ceiling,
        run: last ? { address: last.address, name: last.name, state: last.observed ?? last.state, verdict: last.report?.verdict ?? null } : null,
        notes: notesOf(read, id),
      };
    }),
  };
}

/** The outcome of one read of `registry`; with `ok`, its value is the `Overview`. */
export function readOverview(registry) {
  const result = registry.read(rows);
  // The processes, the setting and git are looked at, and all is sorted, once the transaction is over.
  return result.status === 'ok' ? { status: 'ok', value: overview(result.value, registry.dir) } : result;
}
